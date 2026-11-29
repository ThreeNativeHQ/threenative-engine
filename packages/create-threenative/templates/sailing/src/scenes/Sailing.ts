import {
  type ICtx,
  Scene,
  type SceneFrame,
  WaterSurface3D,
  getPlatform,
  isMobile,
  isTouchscreenAvailable,
} from "@threenative/core";
import { PLAYTEST_RUNNER_EXPECTED_GLOBAL } from "@threenative/core/playtest";
import type { IPhysicsContext } from "@threenative/physics";
import { type Group, type PerspectiveCamera, Vector3 } from "three";
import { Ship } from "../entities/Ship.js";
import { WIND_HEADING, angleOffWind, pointOfSail } from "../entities/wind.js";
import { followShip, setupCamera } from "../render/camera.js";
import { loadedEnvironmentSample } from "../render/environmentSetup.js";
import { followSun, setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import {
  SEA_MIRROR,
  createOcean,
  createWaterMesh,
  markReflected,
  surfaceHeight,
} from "../render/ocean.js";
import { setupPost } from "../render/postprocessing.js";
import { createBuoy, createIsland } from "../render/props.js";
import { isWebGLFallbackRenderer, materialLightingEnabled } from "../render/quality.js";
import { setupSky } from "../render/sky.js";
import { TouchControls } from "../render/touch-controls.js";
import type { GameState } from "../state.js";
import { holdOceanHeight } from "./ocean-readiness.js";

export type GameCtx = ICtx<GameState, IPhysicsContext>;

/**
 * The passage: four marks to be rounded in order, laid out as a circuit around the headland.
 *
 * What this replaces was four buoys strung along the z axis between 5 and -1, two metres apart,
 * with the ship starting at z = 7 — a course shorter than the ship was long, sailed in under three
 * seconds without touching the helm once. There is no passage in that, and no reason for a rudder.
 * These four are about thirty metres apart and each one is on a different bearing from the last,
 * so every mark is a turn, and the headland at (-13, -17) has to be sailed around rather than
 * through.
 */
const COURSE = [
  { x: 12, z: -10 },
  { x: 2, z: -40 },
  { x: -30, z: -46 },
  { x: -34, z: -6 },
] as const;

/** How close the ship must pass to a mark for it to count as rounded, in metres. */
const ROUNDING_RADIUS = 7;
/**
 * How far a mark's origin sits below the surface it floats on, in metres.
 *
 * The buoy model is built about its own waterline, not its keel, so putting its origin *at* the
 * sea height floated the whole float clear of the water — a barrel hanging in the air with its
 * shadow on the sea beside it. This is the draught that puts the paint line where the water is.
 */
const BUOY_DRAUGHT = 0.32;
/** Half the hull's length: where the wake is born. */
const TRANSOM = 2.1;
/** The speed the wake is at its fullest, in metres per second. `Ship`'s own hull speed. */
const MAX_WAKE_SPEED = 4.6;
/**
 * Playtest stations: Digit1..5 put the ship on a named point of sail in one tick, so a scenario
 * proves the wind rule in seconds. Each is an angle off the wind (`wind.ts`), and the sign picks
 * the tack. They answer only when a playtest runner launched the page.
 */
const UNDER_PLAYTEST =
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;
const STATIONS: Record<string, number> = {
  station1: WIND_HEADING, // running, straight downwind
  station2: WIND_HEADING + Math.PI / 2, // beam reach
  station3: WIND_HEADING + (3 * Math.PI) / 4, // close-hauled, one tack
  station4: WIND_HEADING - (3 * Math.PI) / 4, // close-hauled, the other tack
  station5: WIND_HEADING + Math.PI, // head to wind: in irons
};

/** Seconds of fair wind. Run out of it before the last mark and the passage is lost. */
const WIND_DURATION = 120;

export class Sailing extends Scene<GameState, IPhysicsContext> {
  #observeRender: ((ctx: GameCtx) => void) | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;
  #post: ReturnType<typeof setupPost> | undefined;
  static override readonly initialState: GameState = {
    buoysRounded: 0,
    elapsed: 0,
    markBearing: 0,
    markDistance: 0,
    paused: false,
    shipZ: 7,
    speed: 0,
    status: "sailing",
    submergedFraction: 0,
    uiReady: false,
    wind: 1,
    windBearing: 0,
    pointOfSail: "beam reach",
    headingFactor: 1,
  };

  #sea: ReturnType<typeof createWaterMesh> | undefined;
  #stopOceanReadiness: (() => void) | undefined;

  // No `load()` here: the sky's cloud noise is generated in `Boot.load()`, so this scene's
  // `enter()` stays synchronous — a playtest runner reads the registry the instant it returns.
  override enter(ctx: GameCtx): SceneFrame<GameState, IPhysicsContext> {
    const software = ctx.renderer.softwareAdapter !== undefined;
    setupSky(ctx.scene, ctx.renderer.softwareAdapter !== undefined);
    const sun = setupLighting(ctx.scene, ctx.renderer.raw as Parameters<typeof setupLighting>[1]);
    const materialEnvironment = {
      web: getPlatform().runtime === "web",
      rendererKind: ctx.renderer.kind,
      webglFallback: isWebGLFallbackRenderer(ctx.renderer.raw),
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
    };
    this.#post = setupPost(ctx.renderer, ctx.scene, ctx.camera, {
      onTierChanged: (tier) =>
        this.#materialLighting?.setEnabled(materialLightingEnabled(tier, materialEnvironment)),
      godraysLight: sun,
      mobile: isMobile(),
      software,
      gpuClass: ctx.renderer.gpuClass?.class,
    });
    const loading = createLoadingScreen(ctx);
    const camera = ctx.camera as PerspectiveCamera;
    setupCamera(camera);
    ctx.add(camera);
    const showTouchControls = isMobile() && isTouchscreenAvailable();
    const touchControls = showTouchControls
      ? ctx.entities.add("touch-controls", new TouchControls(camera))
      : undefined;

    // `SpectralOcean` is a compute-driven node: `ctx.add` hands it the renderer and puts its
    // passes in the warmup set. It draws nothing — the mesh and its material are this game's, and
    // both live in `src/render/ocean.ts`.
    const ocean = ctx.add(createOcean());
    this.#stopOceanReadiness = holdOceanHeight(ctx, ocean);
    // The mirror is constructed here and handed to the material: `src/render/` reaches the engine
    // for the wave field it draws and nothing else, so the pass that draws the world a second time
    // is built in game code from the options that file authored.
    const sea = createWaterMesh(ocean, new WaterSurface3D(SEA_MIRROR), { software });
    this.#sea = sea;
    ctx.add(sea.mesh);

    // Everything the sea's mirror is allowed to draw, and nothing else. The mirrored pass is a
    // second draw of the world, and on this scene it is a draw-call bill rather than a pixel one,
    // so it is told what to draw: the silhouettes a player reads in the water. A layer, not a
    // second scene, because every one of these is also on layer 0 and the main camera is untouched.
    markReflected(ctx.add(createIsland()));
    const marks: Group[] = [];
    for (const mark of COURSE) {
      const buoy = createBuoy();
      buoy.position.set(mark.x, 0, mark.z);
      marks.push(buoy);
      markReflected(ctx.add(buoy));
      ctx.interpolate(buoy);
    }

    const ship = new Ship(ctx, ocean);
    // The ship is deliberately not in the sea's mirror: it is a second draw of the hull *and its
    // keel*, which the mirror sees from below as a black blot smeared under the stern.
    ctx.entities.add("player", ship);
    const projected = new Vector3();
    let previous: { time: number; x: number; y: number; vx?: number; vy?: number } | undefined;
    let sampleFrame = -1;
    let lowestY = Number.POSITIVE_INFINITY;
    let highestY = Number.NEGATIVE_INFINITY;
    this.#observeRender = (renderCtx) => {
      if (renderCtx.startup.phase !== "ready") return;
      projected.copy(ship.visual.position).project(camera);
      if (Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1 || projected.z > 1) {
        previous = undefined;
        return;
      }
      const motion = ship.renderMotion;
      lowestY = Math.min(lowestY, ship.visual.position.y);
      highestY = Math.max(highestY, ship.visual.position.y);
      motion.verticalRange = highestY - lowestY;
      motion.frames += 1;
      motion.fractionalFrames += Number(renderCtx.alpha > 0 && renderCtx.alpha < 1);
      const sample = ocean.sampleHeight(ship.visual.position.x, ship.visual.position.z);
      const frame = sample === undefined ? -1 : ocean.steps - sample.staleFrames;
      motion.readbacks += Number(frame >= 0 && frame !== sampleFrame);
      sampleFrame = frame;
      const time = renderCtx.frameTime / 1_000;
      const x = (projected.x * renderCtx.viewport.size.width) / 2;
      const y = (projected.y * renderCtx.viewport.size.height) / 2;
      const delta = time - (previous?.time ?? time);
      if (previous === undefined || delta <= 0) {
        previous = { time, x, y };
        return;
      }
      const vx = (x - previous.x) / delta;
      const vy = (y - previous.y) / delta;
      motion.maxJitterPixels = Math.max(
        motion.maxJitterPixels,
        Math.hypot(vx - (previous.vx ?? vx), vy - (previous.vy ?? vy)) / 60,
      );
      previous = { time, x, y, vx, vy };
    };
    this.#materialLighting = ctx.entities.add(
      "material-lighting",
      createMaterialLighting(ctx.scene, ctx.camera, sun, {
        ...materialEnvironment,
        enabled: materialLightingEnabled(this.#post.tier, materialEnvironment),
      }),
    );
    const sample = loadedEnvironmentSample();
    if (sample !== undefined)
      this.#materialLighting.setEnvironmentMeasurement(
        sample.measurement,
        sample.source,
        sample.intensity,
        sample,
      );
    let elapsed = 0;
    // What the HUD reads: the passage's clock and wind, held where they stood when it ended. The
    // sea keeps `elapsed`, so the swell and a finished ship's slowing go on under the banner.
    let runElapsed = 0;
    let runWind = 1;
    let buoysRounded = 0;
    let markBearing = 0;
    let markDistance = 0;
    let status: GameState["status"] = "sailing";

    const scoreCourse = (wind: number): void => {
      const next = COURSE[buoysRounded];
      if (next === undefined) return;
      // Bearing to the next mark **relative to the bow**, which is what the HUD arrow points
      // along: a compass bearing would be right and useless, because the player is looking down
      // the ship's centreline and not at a compass rose.
      const toMarkX = next.x - ship.mesh.position.x;
      const toMarkZ = next.z - ship.mesh.position.z;
      markDistance = Math.hypot(toMarkX, toMarkZ);
      const forward = ship.forward;
      const starboard = ship.starboard;
      markBearing = Math.atan2(
        toMarkX * starboard.x + toMarkZ * starboard.z,
        toMarkX * forward.x + toMarkZ * forward.z,
      );
      // Rounded by sailing close to it, not by crossing a line of latitude. The old test was
      // `position.z > mark`, which the ship passed by drifting sideways past a buoy it never came
      // near, and which no course that turns can even express.
      if (markDistance > ROUNDING_RADIUS) {
        if (wind <= 0) status = "lost";
        return;
      }
      buoysRounded += 1;
      if (buoysRounded === COURSE.length) status = "won";
      else if (wind <= 0) status = "lost";
    };

    return (frameCtx, deltaTime) => {
      loading.update();
      if (frameCtx.input.justPressed("restart")) {
        frameCtx.state.set(Sailing.initialState);
        frameCtx.state.flush();
        void frameCtx.goto("sailing");
        return;
      }

      elapsed += deltaTime;
      // The sea's clock. `SpectralOcean` dispatches its transform every frame regardless, but it
      // transforms the spectrum *at the time it was last given* — so an ocean that is never
      // advanced recomputes t = 0 forever: the compute passes run, the readback lands, and the
      // bytes that come back are identical to sixteen significant figures. That is what a still
      // photograph of a sea looks like from the inside, and it is why the hull sat at one constant
      // height with `oceanSteps` climbing past 400. The game owns this clock, so a paused game has
      // a paused sea.
      ocean.advance(elapsed);
      // The ripple normals run on the game's clock rather than the engine's, so a paused game
      // has a still sea and a capture is reproducible.
      sea.advance(elapsed);
      if (UNDER_PLAYTEST) {
        for (const [action, heading] of Object.entries(STATIONS))
          if (frameCtx.input.justPressed(action)) ship.setHeading(heading);
      }
      const wind = Math.max(0, 1 - elapsed / WIND_DURATION);
      const sailing = status === "sailing";
      if (sailing && frameCtx.input.justPressed("capsize")) {
        ship.capsize();
        status = "lost";
      }
      // The hull is updated whatever the outcome, and only the *scoring* stops.
      //
      // Skipping the whole update once the passage ended froze the ship where it stood while the
      // sea went on moving underneath it — the one thing in the frame that cannot happen, and the
      // frame the player is left looking at while they read "course complete". A finished ship
      // carries its way, rides the swell and slows; a capsized one has no wind in anything.
      ship.update(
        frameCtx,
        deltaTime,
        ship.capsized ? 0 : wind,
        touchControls?.update(frameCtx.input.raw.pointers, frameCtx.viewport.size),
      );
      if (status === "sailing") {
        scoreCourse(wind);
        runElapsed = elapsed;
        runWind = wind;
      }

      // The marks float. They are moored to the sea bed, not nailed to y = 0: left at a fixed
      // height they stood in a hole when the swell rose past them and hung in the air over every
      // trough, which reads as the buoys being the only things in the frame that are not in the
      // water they are floating in.
      for (const [index, mark] of COURSE.entries()) {
        const buoy = marks[index];
        if (buoy === undefined) continue;
        buoy.position.y = (surfaceHeight(ocean, mark.x, mark.z, deltaTime) ?? 0) - BUOY_DRAUGHT;
      }

      const state = frameCtx.state.getState();
      frameCtx.state.set({
        buoysRounded,
        elapsed: runElapsed,
        markBearing,
        markDistance,
        paused: state.paused,
        shipZ: ship.mesh.position.z,
        speed: ship.speed,
        status,
        submergedFraction: ship.immersion,
        uiReady: state.uiReady,
        wind: runWind,
        windBearing: ship.heading - WIND_HEADING,
        pointOfSail: pointOfSail(angleOffWind(ship.heading)),
        headingFactor: ship.headingFactor,
      });
      // The **visual**, not the body. `Ship` draws the hull from `ship.visual`, whose y is the sea
      // surface; `ship.mesh` is the physics body, whose y wanders on a throttled height copy and
      // is no longer what anything is drawn at. Following the body pointed the camera somewhere
      // the ship was not: the horizon slid up and down behind a hull that was itself steady, so
      // the ship read as bobbing out of the water and back into it.
      sea.follow(ship.visual.position.x, ship.visual.position.z);
      // The wake starts at the transom, not at the ship's centre, or the foam runs up under the
      // hull and the ship appears to be sitting in it rather than making it.
      const bow = ship.forward;
      sea.wake(
        ship.visual.position.x - bow.x * TRANSOM,
        ship.visual.position.z - bow.z * TRANSOM,
        bow.x,
        bow.z,
        ship.speed / MAX_WAKE_SPEED,
      );
      followShip(
        camera,
        ship.visual.position,
        ship.heading,
        deltaTime,
        (x, z) => surfaceHeight(ocean, x, z, deltaTime) ?? 0,
      );
      followSun(sun, ship.visual.position);
    };
  }

  override render(ctx: GameCtx): void {
    this.#observeRender?.(ctx);
  }

  override exit(ctx: GameCtx): void {
    this.#observeRender = undefined;
    this.#materialLighting?.dispose();
    this.#materialLighting = undefined;
    this.#post?.dispose();
    this.#post = undefined;
    this.#stopOceanReadiness?.();
    this.#stopOceanReadiness = undefined;
    // The mirror owns a render target and a pass. Nothing in the frame releases it, so a restart
    // — which is `goto("sailing")`, and this scene is entered again — would leak one every time.
    this.#sea?.dispose();
    this.#sea = undefined;
    super.exit(ctx);
  }
}
