import {
  Scene,
  type SceneFrame,
  afterPhysics,
  getPlatform,
  isMobile,
  isTouchscreenAvailable,
} from "@threenative/core";
import { type IEnvironmentSample, sampleEnvironment } from "@threenative/core/render/environment";
import { type IPhysicsContext, buildStaticColliders } from "@threenative/physics";
import { type PerspectiveCamera, Vector2, Vector3 } from "three";
import { CUBE_MASS, CUBE_SIZE, Cube, PICKUP_REACH, canCarry } from "../entities/Cube.js";
import { Door } from "../entities/Door.js";
import type { GameCtx, IMannequin } from "../entities/Fighter.js";
import {
  CUBE_LAYER,
  GRAVITY,
  HALF_EXTENT,
  PLAYER_LAYER,
  Player,
  RADIUS,
  WORLD_LAYER,
} from "../entities/Player.js";
import { BUTTON, DOOR, EXIT_Z, KILL_Y, MARKED_PANELS, SPAWN } from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { CLOSE_LENS, ShoulderCamera } from "../render/camera.js";
import { createChamber } from "../render/chamber.js";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { setupPost } from "../render/postprocessing.js";
import { createPortal } from "../render/props.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { setupSky } from "../render/sky.js";
import { TouchControls } from "../render/touch-controls.js";
import {
  type IPortalFrame,
  PASS_COOLDOWN,
  PORTAL,
  type PortalSlot,
  entering,
  fitPortal,
  openScale,
  panelAt,
  throughDirection,
  throughPosition,
} from "../rules/portals.js";
import type { GameState } from "../state.js";
import { STATIONS, STATION_NAMES, UNDER_PLAYTEST } from "../stations.js";

/** How long a HUD message stays up, seconds. */
const MESSAGE_TIME = 2.5;
const CUBE_HALF = CUBE_SIZE / 2;

function round(value: number, scale = 100): number {
  return Math.round(value * scale) / scale;
}

/** One end of the pair: its frame once placed, how long it has been open, and its mesh. */
interface IPortalEnd {
  frame: IPortalFrame | undefined;
  age: number;
  readonly view: ReturnType<typeof createPortal>;
}

export class Play extends Scene<GameState, IPhysicsContext> {
  static override readonly initialState: GameState = {
    paused: false,
    uiReady: false,
    phase: "playing",
    portal1: 0,
    portal2: 0,
    portal1Panel: "",
    portal2Panel: "",
    placedShots: 0,
    refusedShots: 0,
    passes: 0,
    cubePasses: 0,
    lastEntrySpeed: 0,
    lastExitSpeed: 0,
    lastExitVy: 0,
    carrying: 0,
    refusedPickups: 0,
    buttonPressed: 0,
    doorOpen: 0,
    resets: 0,
    cubeResets: 0,
    prompt: "",
    message: "",
    playerX: SPAWN.x,
    playerY: SPAWN.y,
    playerZ: SPAWN.z,
    time: 0,
  };

  #mannequin: IMannequin | undefined;
  #post: ReturnType<typeof setupPost> | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    // The test subject is the combat mannequin (Quaternius' Universal Animation Library, CC0).
    this.#mannequin = await ctx.assets.model<IMannequin>("mannequin-combat.glb");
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
    const mannequin = this.#mannequin;
    if (mannequin === undefined)
      throw new Error("Play.enter ran before load() loaded mannequin-combat.glb.");
    ctx.state.set({ phase: "playing" });
    const camera = ctx.camera as PerspectiveCamera;
    setupSky(ctx.scene, ctx.renderer.softwareAdapter !== undefined);
    const lighting = setupLighting(
      ctx.scene,
      ctx.renderer.raw as Parameters<typeof setupLighting>[1],
      isMobile(),
    );
    const materialEnvironment = {
      web: getPlatform().runtime === "web",
      rendererKind: ctx.renderer.kind,
      webglFallback: isWebGLFallbackRenderer(ctx.renderer.raw),
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
    };
    let materialTier: QualityTier = "low";
    this.#post = setupPost(ctx.renderer, ctx.scene, camera, {
      onTierChanged: (tier) => {
        materialTier = tier;
        this.#materialLighting?.setEnabled(materialLightingEnabled(tier, materialEnvironment));
      },
      godraysLight: lighting.key,
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
      gpuClass: ctx.renderer.gpuClass?.class,
    });
    const loading = createLoadingScreen(ctx);
    ctx.add(camera);
    const lens = new ShoulderCamera(camera);
    ctx.viewport.resize();
    const touchControls =
      isMobile() && isTouchscreenAvailable()
        ? ctx.entities.add("touch-controls", new TouchControls(camera))
        : undefined;

    if (touchControls !== undefined) {
      ctx.input.setBinding("look", { pointerRelative: true, captureOnClick: false });
      ctx.input.setBinding("portal1", { buttons: [7], keys: ["KeyQ"] });
      ctx.input.setBinding("portal2", { buttons: [6], keys: ["KeyE"] });
    }

    // The chamber: floors and walls collide, the marked panels and the button are paint on them.
    const chamber = createChamber();
    ctx.add(chamber.dressing);
    ctx.add(chamber.solid);
    buildStaticColliders(ctx, chamber.solid, {
      collisionLayer: WORLD_LAYER,
      collisionMask: PLAYER_LAYER | CUBE_LAYER,
    });

    const player = ctx.entities.add("player", new Player(ctx, mannequin));
    const cube = ctx.entities.add("cube", new Cube(ctx));
    const door = ctx.entities.add("door", new Door(ctx));
    // The pair starts empty; the first shot into a slot creates that end, later shots move it
    // (glportal `portal-pair-slots`, source/WorldHelper.cpp:36 and :81).
    const ends: Record<PortalSlot, IPortalEnd> = {
      1: { age: 0, frame: undefined, view: createPortal(1) },
      2: { age: 0, frame: undefined, view: createPortal(2) },
    };
    ctx.add(ends[1].view.root);
    ctx.add(ends[2].view.root);

    const probe = (from: Vector3, to: Vector3): number | undefined =>
      ctx.physics.directSpaceState.intersectRay({ collisionMask: WORLD_LAYER, from, to })?.distance;
    lens.yaw = SPAWN.yaw;
    lens.update(player.mesh.position, probe);
    afterPhysics(ctx, () => {
      lens.update(player.mesh.position, probe);
      player.figure.visible = lens.reach >= CLOSE_LENS;
    });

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

    let placedShots = 0;
    let refusedShots = 0;
    let passes = 0;
    let cubePasses = 0;
    let refusedPickups = 0;
    let lastEntrySpeed = 0;
    let lastExitSpeed = 0;
    let lastExitVy = 0;
    let message = "";
    let messageTimer = 0;
    let time = 0;
    const say = (text: string): void => {
      message = text;
      messageTimer = text === "" ? 0 : MESSAGE_TIME;
    };

    const setPortal = (slot: PortalSlot, frame: IPortalFrame): void => {
      const end = ends[slot];
      end.frame = frame;
      end.age = 0;
      end.view.place(frame);
      end.view.open(0);
    };
    /** Both ends placed: only then does either one lead anywhere (glportal `portal-uncollider`). */
    const pairOpen = (): boolean => ends[1].frame !== undefined && ends[2].frame !== undefined;
    /** A point lies inside an open portal's opening: a carried cube may pass into the wall there. */
    const inOpening = (point: Vector3): boolean => {
      if (!pairOpen()) return false;
      for (const end of [ends[1], ends[2]]) {
        const frame = end.frame;
        if (frame === undefined) continue;
        const offset = point.clone().sub(frame.center);
        if (
          Math.abs(offset.dot(frame.n)) < 0.1 &&
          Math.abs(offset.dot(frame.r)) <= PORTAL.width / 2 &&
          Math.abs(offset.dot(frame.u)) <= PORTAL.height / 2
        )
          return true;
      }
      return false;
    };

    // One ray from the camera along the view: the first surface it meets takes the portal if it
    // is a marked panel, and refuses it otherwise (glportal `portal-shot-raycast`).
    const view = new Vector3();
    const shoot = (slot: PortalSlot): void => {
      lens.update(player.mesh.position, probe);
      // The shot fires on every press; only the arm clip waits for a running one to finish.
      player.tryShoot(lens.yaw);
      // The lens rig's own solved pose, not the drawn camera, which physics interpolation smooths.
      const from = lens.eye.clone();
      view.subVectors(lens.aim, from).normalize();
      const to = from.clone().addScaledVector(view, PORTAL.reach);
      const hit = ctx.physics.directSpaceState.intersectRay({
        collisionMask: WORLD_LAYER,
        from,
        to,
      });
      const point =
        hit === undefined ? undefined : new Vector3(hit.position.x, hit.position.y, hit.position.z);
      const panel =
        hit === undefined || point === undefined
          ? undefined
          : panelAt(MARKED_PANELS, point, hit.normal);
      const other = ends[slot === 1 ? 2 : 1].frame;
      const frame =
        panel === undefined || point === undefined
          ? undefined
          : fitPortal(slot, panel, point, player.mesh.position, other);
      if (frame === undefined) {
        refusedShots += 1;
        say(panel === undefined ? "A portal needs a light panel" : "Too close to the other portal");
        emitPlaytestEvent({ entity: "player", name: "portal-refused" });
        return;
      }
      placedShots += 1;
      say("");
      setPortal(slot, frame);
      emitPlaytestEvent({ entity: "player", name: `portal-${slot}` });
    };

    // A body inside one end, moving into it, leaves the other with its velocity carried through
    // the half turn (glportal `portal-teleport-destination` and `portal-camera-transform`).
    const pass = new Vector3();
    const passVelocity = new Vector3();
    const facing = new Vector3();
    const throughPlayer = (): boolean => {
      for (const slot of [1, 2] as const) {
        const from = ends[slot].frame;
        const to = ends[slot === 1 ? 2 : 1].frame;
        if (from === undefined || to === undefined) continue;
        if (!entering(from, player.mesh.position, player.intent, HALF_EXTENT, RADIUS)) continue;
        lastEntrySpeed = player.intent.length();
        throughPosition(from, to, player.mesh.position, HALF_EXTENT, RADIUS, pass);
        throughDirection(from, to, player.intent, passVelocity);
        // The lens turns with the body: the view through the pair keeps its heading.
        throughDirection(from, to, facing.set(-Math.sin(lens.yaw), 0, -Math.cos(lens.yaw)), facing);
        if (Math.hypot(facing.x, facing.z) < 0.3) facing.copy(to.n);
        if (Math.hypot(facing.x, facing.z) > 1e-3) lens.yaw = Math.atan2(-facing.x, -facing.z);
        player.place(pass, passVelocity);
        player.sincePass = 0;
        lastExitSpeed = passVelocity.length();
        lastExitVy = passVelocity.y;
        passes += 1;
        emitPlaytestEvent({ entity: "player", name: "portal-pass" });
        return true;
      }
      return false;
    };
    const throughCube = (): void => {
      for (const slot of [1, 2] as const) {
        const from = ends[slot].frame;
        const to = ends[slot === 1 ? 2 : 1].frame;
        if (from === undefined || to === undefined) continue;
        if (!entering(from, cube.mesh.position, cube.velocity, CUBE_HALF, CUBE_HALF)) continue;
        throughPosition(from, to, cube.mesh.position, CUBE_HALF, CUBE_HALF, pass);
        throughDirection(from, to, cube.velocity, passVelocity);
        cube.mesh.position.copy(pass);
        cube.velocity.copy(passVelocity);
        // A cube resting on a floor portal must resume falling at the exit.
        if (cube.resting) cube.velocity.y = -0.01;
        cube.sincePass = 0;
        cubePasses += 1;
        emitPlaytestEvent({ entity: "cube", name: "portal-pass" });
        return;
      }
    };

    const station = (name: string): void => {
      const spec = STATIONS[name];
      if (spec === undefined) return;
      const at = new Vector3(spec.x, spec.y ?? SPAWN.y, spec.z);
      let yaw = spec.yaw;
      const faced = spec.facePortal === undefined ? undefined : ends[spec.facePortal].frame;
      if (faced !== undefined) {
        at.set(faced.center.x + faced.n.x * 2, SPAWN.y, faced.center.z + faced.n.z * 2);
        yaw = Math.atan2(faced.n.x, faced.n.z);
      }
      if (spec.portals !== undefined) {
        spec.portals.forEach((id, index) => {
          const panel = MARKED_PANELS.find((candidate) => candidate.id === id);
          if (panel === undefined)
            throw new Error(`A playtest station names a panel that does not exist: ${id}.`);
          const slot = (index + 1) as PortalSlot;
          const frame = fitPortal(
            slot,
            panel,
            new Vector3(panel.x, panel.y, panel.z),
            at,
            ends[slot === 1 ? 2 : 1].frame,
          );
          if (frame === undefined)
            throw new Error(`A playtest station's portal on ${id} did not fit.`);
          setPortal(slot, frame);
          ends[slot].age = PORTAL.openSeconds;
        });
      }
      player.place(at, new Vector3());
      player.figure.rotation.y = yaw + Math.PI;
      lens.yaw = yaw;
      lens.pitch = spec.pitch ?? -0.12;
      cube.held = false;
      cube.velocity.set(0, 0, 0);
      if (spec.cube === "held") cube.held = true;
      else if (spec.cube !== undefined) cube.mesh.position.set(spec.cube.x, CUBE_HALF, spec.cube.z);
      else cube.mesh.position.set(cube.home.x, CUBE_HALF, cube.home.z);
      player.carrying = cube.held;
      emitPlaytestEvent({ entity: "player", name });
    };

    const frame: Partial<GameState> = {};
    const toCube = new Vector2();
    return (frameCtx, dt) => {
      loading.update();
      if (frameCtx.input.justPressed("restart")) {
        void frameCtx.goto("play");
        return;
      }
      const playing = frameCtx.state.getState().phase === "playing";
      for (const name of UNDER_PLAYTEST ? STATION_NAMES : [])
        if (frameCtx.input.justPressed(name)) station(name);

      // Any press on the surface buys the pointer, which is what makes the mouse turn the lens.
      const pointer = frameCtx.input.raw.pointer;
      // A touch device has no pointer to capture: a captured pointer would stop the rings reading.
      if (touchControls === undefined && pointer.down && !pointer.captured)
        frameCtx.input.captureMouse();
      if (pointer.captured) lens.turn(frameCtx.input.vector("look"));
      const touch = touchControls?.update(frameCtx.input.raw.pointers, frameCtx.viewport.size);
      if (touch !== undefined) lens.turn(touch.look);

      toCube.set(
        cube.mesh.position.x - player.mesh.position.x,
        cube.mesh.position.z - player.mesh.position.z,
      );
      const cubeNear =
        !cube.held &&
        toCube.length() <= PICKUP_REACH &&
        Math.abs(cube.mesh.position.y - player.mesh.position.y) < 1.2;
      if (playing) {
        time += dt;
        if (frameCtx.input.justPressed("portal1") || touch?.attackPressed === true) shoot(1);
        if (frameCtx.input.justPressed("portal2") || touch?.abilityPressed === true) shoot(2);
        if (frameCtx.input.justPressed("use") || touch?.usePressed === true) {
          if (cube.held) cube.drop();
          else if (cubeNear && canCarry(CUBE_MASS, CUBE_SIZE)) {
            cube.held = true;
            say("");
            player.pickUp();
            emitPlaytestEvent({ entity: "player", name: "pickup" });
          } else {
            refusedPickups += 1;
            say("Nothing in reach");
          }
        }
      }
      player.carrying = cube.held;
      player.update(frameCtx, playing ? dt : 0, lens.yaw, touch?.move);
      if (pairOpen() && player.sincePass > PASS_COOLDOWN) throughPlayer();
      if (cube.held) {
        cube.carry(frameCtx, player, lens.yaw, inOpening);
        player.carrying = cube.held;
      } else {
        cube.fall(frameCtx, dt, GRAVITY);
        if (pairOpen() && cube.sincePass > PASS_COOLDOWN) throughCube();
      }
      for (const end of [ends[1], ends[2]]) {
        if (end.frame === undefined) continue;
        end.age += dt;
        end.view.open(openScale(end.age));
      }

      // A fall past the kill height resets the run; the cube in the hands goes back with it.
      if (player.mesh.position.y < KILL_Y) {
        if (cube.held) cube.respawn();
        player.respawn();
        lens.yaw = SPAWN.yaw;
        say("Fell. Back to the start");
        emitPlaytestEvent({ entity: "player", name: "reset" });
      }
      if (cube.mesh.position.y < KILL_Y) {
        cube.respawn();
        emitPlaytestEvent({ entity: "cube", name: "reset" });
      }

      // The button: held down by the resting cube, or by the player standing on it.
      const cubeOnButton =
        cube.resting &&
        Math.hypot(cube.mesh.position.x - BUTTON.x, cube.mesh.position.z - BUTTON.z) <=
          BUTTON.radius &&
        cube.mesh.position.y < CUBE_HALF + 0.2;
      const playerOnButton =
        player.grounded &&
        Math.hypot(player.mesh.position.x - BUTTON.x, player.mesh.position.z - BUTTON.z) <=
          BUTTON.radius &&
        player.mesh.position.y < HALF_EXTENT + 0.3;
      const pressed = cubeOnButton || playerOnButton;
      chamber.button.set(pressed);
      const underDoor = (x: number, z: number): boolean =>
        Math.abs(x - DOOR.x) < DOOR.width / 2 + 0.4 && Math.abs(z - DOOR.z) < 0.6;
      door.update(
        dt,
        pressed,
        underDoor(player.mesh.position.x, player.mesh.position.z) ||
          underDoor(cube.mesh.position.x, cube.mesh.position.z),
      );

      if (playing && player.mesh.position.z < EXIT_Z) {
        // The result panel says it; a second line would repeat it.
        frameCtx.state.set({ phase: "won" });
        say("");
        emitPlaytestEvent({ entity: "player", name: "exit" });
      }

      messageTimer = Math.max(0, messageTimer - dt);
      if (messageTimer === 0) message = "";
      frame.portal1 = ends[1].frame === undefined ? 0 : 1;
      frame.portal2 = ends[2].frame === undefined ? 0 : 1;
      frame.portal1Panel = ends[1].frame?.panel ?? "";
      frame.portal2Panel = ends[2].frame?.panel ?? "";
      frame.placedShots = placedShots;
      frame.refusedShots = refusedShots;
      frame.passes = passes;
      frame.cubePasses = cubePasses;
      frame.lastEntrySpeed = round(lastEntrySpeed);
      frame.lastExitSpeed = round(lastExitSpeed);
      frame.lastExitVy = round(lastExitVy);
      frame.carrying = cube.held ? 1 : 0;
      frame.refusedPickups = refusedPickups;
      frame.buttonPressed = pressed ? 1 : 0;
      frame.doorOpen = round(door.open, 1000);
      frame.resets = player.resets;
      frame.cubeResets = cube.resets;
      frame.prompt = !playing
        ? "R  RESTART"
        : cube.held
          ? "F  DROP CUBE"
          : cubeNear
            ? "F  PICK UP CUBE"
            : "";
      frame.message = message;
      frame.playerX = round(player.mesh.position.x);
      frame.playerY = round(player.mesh.position.y);
      frame.playerZ = round(player.mesh.position.z);
      frame.time = round(time, 10);
      frameCtx.state.set(frame);
    };
  }

  override exit(): void {
    this.#materialLighting?.dispose();
    this.#materialLighting = undefined;
    this.#post?.dispose();
    this.#post = undefined;
    this.#environmentSample = undefined;
  }
}
