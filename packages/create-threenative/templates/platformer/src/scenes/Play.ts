import {
  Scene,
  type SceneFrame,
  afterPhysics,
  getPlatform,
  isMobile,
  isTouchscreenAvailable,
  mergeByMaterial,
} from "@threenative/core";
import { PLAYTEST_RUNNER_EXPECTED_GLOBAL } from "@threenative/core/playtest";
import { type IEnvironmentSample, sampleEnvironment } from "@threenative/core/render/environment";
import { type IPhysicsContext, buildStaticColliders } from "@threenative/physics";
import { type Group, Mesh, type Object3D, type PerspectiveCamera, Vector3 } from "three";
import { Pickup } from "../entities/Pickup.js";
import {
  type GameCtx,
  type IMannequin,
  RUNNER_FEEL,
  Runner,
  type WorldRay,
} from "../entities/Runner.js";
import { Walker, type WalkerKind } from "../entities/Walker.js";
import { Checkpoints } from "../level/Checkpoints.js";
import { KICK_WALLS, STAGE_SPAWN, buildStage } from "../level/Stage.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { type LensObstruction, followCamera, setupCamera } from "../render/camera.js";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { burst, coinArc } from "../render/pickups.js";
import { setupPost } from "../render/postprocessing.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { setupSky } from "../render/sky.js";
import { TouchControls } from "../render/touch-controls.js";
import type { GameState } from "../state.js";

export type { GameCtx };

/** Where the five tokens sit along the route, and how many there are to find. */
const TOKENS: readonly (readonly [number, number, number])[] = [
  [16, 1.5, -1.5],
  [37.5, 3, 0],
  [50.5, 6.6, -1.4],
  [66, 4.5, 2.2],
  [90, 4.5, -2],
];

/** Three big bonus rings, well above the ground, so they are a target and not litter. */
const BONUSES: readonly (readonly [number, number, number])[] = [
  [24, 6, 2.6],
  [55, 9, 1],
  [94.5, 5, 0],
];

/**
 * The five walkers on the route: kind, x, y, z, and the two x values they turn around at.
 * Built in `load()` so a scenario can place one, and frozen on placement so the stomp lands on
 * the same target every run.
 */
const WALKERS: readonly (readonly [WalkerKind, number, number, number, number, number, number])[] =
  [
    ["crawler", 22, 0, 2.4, 18, 28, 1.2],
    ["hopper", 37, 1.5, 0, 34.8, 40.2, 2.4],
    ["hopper", 63, 3, -1.5, 60, 68, 2.6],
    ["hopper", 71, 3, 1.8, 67, 73.5, 2.2],
    ["crawler", 87, 3, 2.6, 83.5, 92, 1.1],
  ];

/** The stomp window: falling onto a walker from above, in metres. */
const STOMP = { drop: -1, rise: 0.45, below: -1.1, above: 1.5, near: 0.95 } as const;

/**
 * Playtest stations: each key puts the runner at a fixed test spot, or sets up one rule, so one
 * scenario proves one mechanic in a few ticks instead of a scripted walk across the route. They
 * answer only when a playtest runner launched the page (the runner sets this global before any
 * game code runs); a player pressing them in a real build gets nothing. Delete them with the
 * playtests.
 */
const underPlaytest = (): boolean =>
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;
/** `station1` stands in the kick shaft; `station2` leaves the runner one heart. */
const STATION_KEYS = ["station1", "station2"] as const;

export class Play extends Scene<GameState, IPhysicsContext> {
  static override readonly initialState: GameState = {
    bonuses: 0,
    checkpoint: 0,
    coins: 0,
    coyoteJumps: 0,
    dashes: 0,
    defeated: 0,
    finished: false,
    grounded: false,
    hearts: 3,
    jumps: 0,
    longJumps: 0,
    paused: false,
    peakRise: 0,
    playerX: -5,
    pounds: 0,
    respawns: 0,
    time: 0,
    toast: "",
    tokenTotal: TOKENS.length,
    tokens: 0,
    topSpeed: 0,
    triples: 0,
    uiReady: false,
    wallKicks: 0,
  };

  #walkers: Walker[] = [];
  #runner: Runner | undefined;

  /**
   * The walkers are built and registered here before the first `await`, because a scenario's
   * `setup.place` is applied between `load()` starting and `enter()` running, and an entity that
   * only appears in `enter()` cannot be placed. That is what makes a stomp reproducible: the
   * walker is where the scenario put it, not where boot time left it.
   */
  #post: ReturnType<typeof setupPost> | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    for (const [kind, x, y, z, from, to, speed] of WALKERS) {
      const walker = new Walker(kind, x, { from, speed, to, y, z });
      ctx.add(walker.mesh);
      ctx.entities.add(`walker.${this.#walkers.length}`, walker);
      this.#walkers.push(walker);
    }
    // The runner is the combat mannequin (Quaternius' Universal Animation Library, CC0), dressed
    // by a material swap: the kit ships no other model.
    const mannequin = await ctx.assets.model<IMannequin>("mannequin-combat.glb");
    // A ray against the static world: the wall probe's eyes. The runner's own capsule contains the
    // ray's origin, and a solid that contains the origin is ignored, so the first hit is a wall.
    const hit = { normal: new Vector3(), point: new Vector3() };
    const ray: WorldRay = (from, to) => {
      const found = ctx.physics.directSpaceState.intersectRay({ from, to });
      if (found === undefined) return undefined;
      hit.normal.set(found.normal.x, found.normal.y, found.normal.z);
      hit.point.set(found.position.x, found.position.y, found.position.z);
      return hit;
    };
    // Registered before `enter()`, so a scenario's `setup.place` can start it anywhere on the route.
    this.#runner = ctx.entities.add("player", new Runner(ctx, mannequin, STAGE_SPAWN.clone(), ray));
    primeCloudTextures(await ctx.assets.memo("clouds", () => cloudTextures()));
    setupSky(ctx.scene, ctx.renderer.softwareAdapter !== undefined);
    this.#environmentSample = await sampleEnvironment(ctx.renderer.raw, ctx.scene, {
      web: getPlatform().runtime === "web",
      rendererKind: ctx.renderer.kind,
      webglFallback: isWebGLFallbackRenderer(ctx.renderer.raw),
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
    });
  }

  override enter(ctx: GameCtx): SceneFrame<GameState, IPhysicsContext> {
    const stage = buildStage();
    // The whole route goes in as one root, and the predicate is the game's: `userData.solid` is
    // set on exactly the walkable meshes in `level/Stage.ts`, so the engine builds a fixed trimesh
    // body for those and leaves the far cliffs out of collision entirely.
    ctx.add(stage.group);
    buildStaticColliders(ctx, stage.group, {
      predicate: (object) => object.userData.solid === true,
    });
    collapseStage(stage.group);
    setupSky(ctx.scene, ctx.renderer.softwareAdapter !== undefined);
    const lighting = setupLighting(
      ctx.scene,
      ctx.renderer.raw as Parameters<typeof setupLighting>[1],
      isMobile(),
    );
    // isMobile() arrives as an argument because src/render/ imports no framework package: the
    // platform decision is made here, in portable game code.
    const materialEnvironment = {
      web: getPlatform().runtime === "web",
      rendererKind: ctx.renderer.kind,
      webglFallback: isWebGLFallbackRenderer(ctx.renderer.raw),
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
    };
    let materialTier: QualityTier = "low";
    this.#post = setupPost(ctx.renderer, ctx.scene, ctx.camera, {
      onTierChanged: (tier) => {
        materialTier = tier;
        this.#materialLighting?.setEnabled(materialLightingEnabled(tier, materialEnvironment));
      },
      godraysLight: lighting.key,
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
      gpuClass: ctx.renderer.gpuClass?.class,
    });
    const camera = ctx.camera as PerspectiveCamera;
    setupCamera(camera);
    const loading = createLoadingScreen(ctx);
    ctx.add(camera);
    const touchControls =
      isMobile() && isTouchscreenAvailable()
        ? ctx.entities.add("touch-controls", new TouchControls(camera))
        : undefined;

    // ------------------------------------------------------------------ actors
    const runner = this.#runner;
    if (runner === undefined) throw new Error("Play.enter ran before load() created the runner.");
    runner.attach(ctx);
    const checkpoints = new Checkpoints(stage.checkpoints, 3);
    const pickups: Pickup[] = [];
    const effects: ((dt: number) => boolean)[] = [];
    const spawnBurst = (position: Vector3, color: number, count: number): void => {
      effects.push(burst(ctx.scene, position, color, count));
    };
    const addPickup = (kind: "bonus" | "coin" | "token", x: number, y: number, z = 0): Pickup => {
      const pickup = new Pickup(kind, x, y, z);
      ctx.add(pickup.mesh);
      pickups.push(pickup);
      return pickup;
    };

    // The coin lines are the route's teaching: one along the floor, one arced over every jump.
    // The opening nine weave, but inside the reach a straight run actually collects: a coin the
    // player can see and cannot take is worse than no coin at all.
    // The line starts one step past the spawn: a coin under the spawn was collected on frame 1.
    for (let i = 1; i <= 9; i += 1) addPickup("coin", -5 + i * 1.6, 1.25, Math.sin(i * 0.9) * 0.6);
    for (let i = 0; i < 8; i += 1) addPickup("coin", 12 + i * 2, 1.25, i % 2 ? 1.6 : -1.4);
    for (const point of coinArc([30, 1.3, 0], [34, 2.8, 0], 6, 1.6))
      addPickup("coin", point.x, point.y, point.z);
    for (const point of coinArc([41, 3, 0], [45.5, 4.4, 1.2], 4, 1.2))
      addPickup("coin", point.x, point.y, point.z);
    for (const [x, y, z] of [
      [45.5, 4.6, 1.2],
      [48, 5.6, 0],
      [50.5, 6.2, -1.4],
      [52.8, 7, 0],
      [55, 7.6, 1],
    ] as const)
      addPickup("coin", x, y, z);
    for (let i = 0; i < 10; i += 1)
      addPickup("coin", 60 + i * 1.4, 4.25, -0.4 + Math.sin(i * 0.7) * 1.8);
    for (let i = 0; i < 6; i += 1)
      addPickup("coin", 75 + i * 1.3, 4.4 + Math.sin(i * 0.8) * 0.5, 0);
    for (let i = 0; i < 5; i += 1) addPickup("coin", 84 + i * 1.5, 4.25, i % 2 ? 1.5 : -1.5);
    // The kick shaft's prize: a coin above each wall, out of reach of any single jump.
    for (const side of [-1, 1])
      addPickup(
        "coin",
        KICK_WALLS.x + side * (KICK_WALLS.gap / 2 + 0.3),
        KICK_WALLS.height + 1.2,
        KICK_WALLS.z,
      );
    for (const [x, y, z] of TOKENS) addPickup("token", x, y, z);
    for (const [x, y, z] of BONUSES) addPickup("bonus", x, y, z);

    const walkers = this.#walkers;

    // ------------------------------------------------------------------- state
    let coins = 0;
    let tokens = 0;
    let bonuses = 0;
    let defeated = 0;
    let elapsed = 0;
    // The world's clock: the run clock (`elapsed`, the HUD's time) stops at the flag, but the
    // flag's sway, the walkers' hop, the pickups' spin, the blink and the toasts keep running.
    let clock = 0;
    let toastUntil = 0;
    let finished = false;
    const moves = { longJumps: 0, pounds: 0, triples: 0, wallKicks: 0 };
    const state = ctx.state.getState();
    // Where the scene put the runner; a `goto` keeps the run's last x.
    const spawn = runner.mesh.position.clone();
    if (Number.isFinite(state.playerX) && state.playerX !== Play.initialState.playerX)
      spawn.x = state.playerX;
    runner.teleport(spawn);
    const toast = (text: string, seconds = 1.6): void => {
      ctx.state.set({ toast: text });
      toastUntil = clock + seconds;
    };
    const statePatch: Partial<GameState> = {};

    // The camera and the sun both read the solved body, so they run in `afterPhysics` where the
    // physics step has already moved it and this frame has not drawn yet.
    const lensObstruction: LensObstruction = (origin, direction, far) =>
      ctx.raycast({ direction, far, origin, targets: stage.group })?.distance;
    afterPhysics(ctx, (dt) => {
      followCamera(camera, runner.mesh.position, runner.body.velocity.x, dt, lensObstruction);
      lighting.follow(runner.mesh.position);
    });

    // Collect only after the loaded character and scene receivers are attached.
    this.#materialLighting = ctx.entities.add(
      "material-lighting",
      createMaterialLighting(ctx.scene, ctx.camera, lighting.key, {
        ...materialEnvironment,
        enabled: materialLightingEnabled(materialTier, materialEnvironment),
      }),
    );
    if (this.#environmentSample !== undefined) {
      const sample = this.#environmentSample;
      this.#materialLighting.setEnvironmentMeasurement(
        sample.measurement,
        sample.source,
        sample.intensity,
        sample,
      );
    }

    return (frameCtx, dt) => {
      loading.update();
      if (frameCtx.input.justPressed("restart")) {
        frameCtx.state.set(Play.initialState);
        frameCtx.state.flush();
        void frameCtx.goto("play");
        return;
      }
      for (const name of underPlaytest() ? STATION_KEYS : []) {
        if (!frameCtx.input.justPressed(name)) continue;
        if (name === "station1") {
          // The floor of the kick shaft, beside its west wall.
          runner.teleport(new Vector3(KICK_WALLS.x - 0.8, 1.2, KICK_WALLS.z));
        } else checkpoints.hearts = 1;
        emitPlaytestEvent({ entity: "player", name });
      }
      runner.update(
        frameCtx,
        dt,
        touchControls?.update(frameCtx.input.raw.pointers, frameCtx.viewport.size),
      );
      checkpoints.update(dt);
      runner.setVisible(checkpoints.blinks(clock));
      for (const walker of walkers) walker.update(dt, clock);

      for (const pickup of pickups) {
        pickup.update(dt, clock);
        if (pickup.taken) continue;
        if (pickup.mesh.position.distanceToSquared(runner.centre) >= pickup.reach ** 2) continue;
        pickup.take();
        spawnBurst(pickup.mesh.position, pickup.burstColor, pickup.kind === "coin" ? 8 : 16);
        emitPlaytestEvent({ entity: "player", name: "collected" });
        if (pickup.kind === "coin") coins += 1;
        else if (pickup.kind === "token") {
          tokens += 1;
          toast(`TOKEN ${tokens}/${TOKENS.length}`);
        } else {
          bonuses += 1;
          toast("BONUS!", 2.4);
        }
      }

      for (const walker of walkers) {
        if (!walker.alive) continue;
        const dx = Math.abs(walker.mesh.position.x - runner.mesh.position.x);
        const dz = Math.abs(walker.mesh.position.z - runner.mesh.position.z);
        const dy = runner.mesh.position.y - walker.y;
        if (dx >= STOMP.near || dz >= STOMP.near || dy >= STOMP.above || dy <= STOMP.below)
          continue;
        if (runner.body.velocity.y < STOMP.drop && dy > STOMP.rise) {
          walker.kill();
          runner.bounce();
          defeated += 1;
          spawnBurst(
            new Vector3(walker.mesh.position.x, walker.y + 0.6, walker.mesh.position.z),
            walker.burstColor,
            14,
          );
          emitPlaytestEvent({ entity: "player", name: "stomped" });
          toast("NICE!", 0.9);
        } else if (checkpoints.hurt(runner, walker.mesh.position.x)) {
          runner.flinch();
          toast("OUCH!");
        }
      }

      // The ground pound's shock: every walker standing near the landing is defeated at once,
      // so the slam is a way to clear a crowd as well as a way down.
      if (runner.takeImpact()) {
        for (const walker of walkers) {
          if (!walker.alive) continue;
          const reach = Math.hypot(
            walker.mesh.position.x - runner.mesh.position.x,
            walker.mesh.position.z - runner.mesh.position.z,
          );
          if (reach > RUNNER_FEEL.poundRadius || Math.abs(walker.y - runner.groundY) > 1.5)
            continue;
          walker.kill();
          defeated += 1;
          spawnBurst(
            new Vector3(walker.mesh.position.x, walker.y + 0.6, walker.mesh.position.z),
            walker.burstColor,
            14,
          );
        }
        emitPlaytestEvent({ entity: "player", name: "pounded" });
      }
      for (const [name, label, count] of [
        ["triples", "TRIPLE JUMP!", runner.triples],
        ["longJumps", "LONG JUMP!", runner.longJumps],
        ["pounds", "GROUND POUND!", runner.pounds],
        ["wallKicks", "WALL KICK!", runner.wallKicks],
      ] as const) {
        if (count <= moves[name]) continue;
        moves[name] = count;
        toast(label, 1);
      }

      checkpoints.pass(runner.mesh.position);
      if (runner.mesh.position.y < RUNNER_FEEL.killPlane) {
        checkpoints.respawn(runner);
        runner.recover();
        emitPlaytestEvent({ entity: "player", name: "respawned" });
      }
      // Out of hearts is a fall, not a lose screen: the death clip plays out, then the runner is
      // put back at the last checkpoint with a full set.
      if (checkpoints.hearts <= 0 && !runner.dead) {
        runner.die();
        toast("OUT OF HEARTS", 2.4);
      }
      if (runner.dieDone) {
        checkpoints.restore();
        checkpoints.respawn(runner);
        runner.recover();
      }
      if (!finished && runner.mesh.position.x > stage.goalX - 0.8) {
        finished = true;
        emitPlaytestEvent({ entity: "game", name: "won" });
        toast("LEVEL CLEAR!", 6);
      }
      if (!finished) elapsed += dt;
      clock += dt;
      if (toastUntil !== 0 && clock > toastUntil) {
        toastUntil = 0;
        frameCtx.state.set({ toast: "" });
      }
      stage.update(dt, clock);
      for (let i = effects.length - 1; i >= 0; i -= 1) {
        const effect = effects[i];
        if (effect?.(dt) === true) effects.splice(i, 1);
      }

      const previous = frameCtx.state.getState();
      statePatch.bonuses = bonuses;
      statePatch.checkpoint = checkpoints.currentIndex;
      statePatch.coins = coins;
      statePatch.coyoteJumps = runner.coyoteJumps;
      statePatch.dashes = runner.dashes;
      statePatch.defeated = defeated;
      statePatch.finished = finished;
      statePatch.grounded = runner.body.grounded;
      statePatch.hearts = checkpoints.hearts;
      statePatch.jumps = runner.jumps;
      statePatch.longJumps = runner.longJumps;
      statePatch.peakRise = Math.max(
        previous.peakRise,
        runner.mesh.position.y - runner.groundY - 0.9,
      );
      statePatch.playerX = runner.mesh.position.x;
      statePatch.pounds = runner.pounds;
      statePatch.respawns = checkpoints.respawns;
      statePatch.time = elapsed;
      statePatch.tokens = tokens;
      statePatch.topSpeed = Math.max(
        previous.topSpeed,
        Math.hypot(runner.body.velocity.x, runner.body.velocity.z),
      );
      statePatch.triples = runner.triples;
      statePatch.wallKicks = runner.wallKicks;
      frameCtx.state.set(statePatch);
    };
  }

  override exit(ctx: GameCtx): void {
    this.#materialLighting?.dispose();
    this.#materialLighting = undefined;
    this.#post?.dispose();
    this.#post = undefined;
    this.#environmentSample = undefined;
    super.exit(ctx);
  }
}

/**
 * The route is authored out of primitives, which is exactly the shape `mergeByMaterial` exists
 * for: the static scenery is baked into one mesh per material, with the transforms already in the
 * vertices.
 *
 * Two kinds of mesh stay out. The walkable ones, because `buildStaticColliders` needs them as
 * trimesh sources and a baked buffer is no longer the surface the player stands on. And the ones
 * under a `userData.moving` subtree, because baking a transform that changes next frame freezes it.
 */
function collapseStage(root: Group): void {
  const keep = (object: Object3D): boolean => {
    for (let node = object; node !== root; node = node.parent as Object3D) {
      if (node === undefined || node.userData.moving === true) return true;
    }
    return object.userData.solid === true;
  };
  const sources = new Set<Mesh>();
  root.traverse((object) => {
    if (object instanceof Mesh && !keep(object)) sources.add(object);
  });
  if (sources.size === 0) return;
  const merged = mergeByMaterial(root, { label: "stage", skip: (mesh) => !sources.has(mesh) });
  for (const mesh of merged) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
  for (const source of sources) source.removeFromParent();
  console.info(
    `TN_STAGE_COLLAPSE:${JSON.stringify({ merged: merged.length, from: sources.size })}`,
  );
}
