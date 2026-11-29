import {
  Scene,
  type SceneFrame,
  afterPhysics,
  getPlatform,
  isMobile,
  isTouchscreenAvailable,
} from "@threenative/core";
import { PLAYTEST_RUNNER_EXPECTED_GLOBAL } from "@threenative/core/playtest";
import { type IEnvironmentSample, sampleEnvironment } from "@threenative/core/render/environment";
import {
  CollisionShape3D,
  type IPhysicsContext,
  RigidBody3D,
  buildStaticColliders,
} from "@threenative/physics";
import { type PerspectiveCamera, Vector3 } from "three";
import type { GameCtx, IMannequin } from "../entities/Fighter.js";
import { DEATH_SECONDS, FEET, PLAYER_LAYER, Player, WORLD_LAYER } from "../entities/Player.js";
import { ENGAGE_HALF_ANGLE, Sentry } from "../entities/Sentry.js";
import {
  ABILITY,
  GATE,
  PIT_DEPTH,
  SAVE_POINTS,
  SENTRY_PATROL,
  SPAWN,
  UPGRADE,
  zoneAt,
} from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { UNITS_PER_METRE, createFollowCamera } from "../render/camera.js";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { setupPost } from "../render/postprocessing.js";
import {
  createAbilityOrb,
  createGate,
  createHealthUpgrade,
  createSavePoint,
} from "../render/props.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { setupSky } from "../render/sky.js";
import { TouchControls } from "../render/touch-controls.js";
import { createWorld } from "../render/world.js";
import type { GameState } from "../state.js";

/** How long a HUD message stays up, seconds. */
const MESSAGE_TIME = 2.5;
/**
 * What the interact key can address. Reference: legacy-of-kain-soul-reaver `engagement-cone`
 * (src/Game/RAZIEL/SENSES.c). A collectible is in reach within 525 units across and 256 up or down
 * (SENSES.c:103); a switch-like object (a save point here) within 640 across and 16 up or down, at
 * the player's own height (SENSES.c:90). Both pass the 85 degree cone first.
 */
const PICKUP_REACH = 525 / UNITS_PER_METRE;
const PICKUP_HEIGHT = 256 / UNITS_PER_METRE;
const SAVE_REACH = 640 / UNITS_PER_METRE;
const SAVE_HEIGHT = 16 / UNITS_PER_METRE;
/** Seconds for the gate to sink once the ability opens it. */
const GATE_OPEN_SECONDS = 0.8;

/**
 * Playtest stations: each key puts the player at a fixed test spot, so one scenario proves one
 * mechanic in a few ticks instead of a scripted walk across the map. Delete them with the playtests.
 */
type Station = (sentry: Sentry) => { x: number; y: number; z: number; yaw: number };
const STATIONS: Readonly<Record<string, Station>> = {
  // North wing, facing the 2 m step up to the gallery.
  station1: () => ({ x: -27, y: 0, z: -6.5, yaw: Math.PI }),
  // The hub's east rim, facing the chasm.
  station2: () => ({ x: 5.6, y: 0, z: 0, yaw: Math.PI / 2 }),
  // On the gallery, facing the ability.
  station3: () => ({ x: ABILITY.x, y: ABILITY.y, z: ABILITY.z + 1.8, yaw: Math.PI }),
  // East ledge, facing the east save point.
  station4: () => ({ x: SAVE_POINTS[1].x, y: 0, z: SAVE_POINTS[1].z + 1.8, yaw: Math.PI }),
  // East ledge, facing the health upgrade.
  station5: () => ({ x: UPGRADE.x - 1.8, y: 0, z: UPGRADE.z, yaw: Math.PI / 2 }),
  // One metre east of the sentry, facing it.
  station6: (sentry) => ({
    x: sentry.mesh.position.x + 1,
    y: 0,
    z: sentry.mesh.position.z,
    yaw: -Math.PI / 2,
  }),
  // On the gallery at the gate, facing the drop to the shortcut.
  station7: () => ({ x: GATE.x, y: 2, z: GATE.z - 1.2, yaw: 0 }),
  // In the air over the chasm: a fall into the pit.
  station8: () => ({ x: 10, y: 0.5, z: 0, yaw: Math.PI / 2 }),
  // On the hub, facing the hub save point.
  station9: () => ({ x: SAVE_POINTS[0].x, y: 0, z: SAVE_POINTS[0].z + 1.8, yaw: Math.PI }),
};
const STATION_NAMES = Object.keys(STATIONS);
/**
 * Playtest-only keys answer only when a playtest runner launched the page (the runner sets this
 * global before any game code runs). A player pressing them in a real build gets nothing.
 */
const UNDER_PLAYTEST =
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;

/** What a save point keeps, and what a death puts back. */
interface ISave {
  readonly point: (typeof SAVE_POINTS)[number];
  readonly glide: boolean;
  readonly upgrades: number;
}

function round(value: number, scale = 100): number {
  return Math.round(value * scale) / scale;
}

const _offset = new Vector3();
const _facing = new Vector3();

export class Play extends Scene<GameState, IPhysicsContext> {
  static override readonly initialState: GameState = {
    paused: false,
    uiReady: false,
    phase: "playing",
    health: 100,
    maxHealth: 100,
    upgrades: 0,
    glide: 0,
    gateOpen: 0,
    air: "ground",
    dead: 0,
    deaths: 0,
    savePoint: SAVE_POINTS[0].id,
    saves: 0,
    hitsTaken: 0,
    sentryDown: 0,
    prompt: "",
    message: "",
    zone: "hub",
    playerX: SPAWN.x,
    playerY: 0,
    playerZ: SPAWN.z,
    runTime: 0,
  };

  #mannequin: IMannequin | undefined;
  #post: ReturnType<typeof setupPost> | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    // One rig for everyone: the player and the sentry are the combat mannequin (Quaternius'
    // Universal Animation Library, CC0), dressed apart by a material swap.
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
    const cameraRig = createFollowCamera(camera);
    ctx.viewport.resize();
    const touchControls =
      isMobile() && isTouchscreenAvailable()
        ? ctx.entities.add("touch-controls", new TouchControls(camera))
        : undefined;

    if (touchControls !== undefined)
      ctx.input.setBinding("attack", { buttons: [2], keys: ["KeyF", "KeyJ"] });

    // The map: floors, walls and rails collide; the pit floor far below does not.
    const world = createWorld();
    ctx.add(world.dressing);
    ctx.add(world.solid);
    const colliders = { collisionLayer: WORLD_LAYER, collisionMask: PLAYER_LAYER };
    buildStaticColliders(ctx, world.solid, colliders);

    const gate = createGate(GATE.width, GATE.height);
    gate.position.set(GATE.x, GATE.height / 2, GATE.z);
    ctx.add(gate);
    let gateBody: RigidBody3D | undefined;
    let gateLift = 0;
    const closeGate = (): void => {
      gateLift = 0;
      gate.scale.y = 1;
      gate.position.y = GATE.height / 2;
      gateBody ??= new RigidBody3D({
        ...colliders,
        physics: ctx.physics,
        position: { x: GATE.x, y: GATE.height / 2, z: GATE.z },
        shape: CollisionShape3D.box(GATE.width, GATE.height, 0.3),
        type: "fixed",
      });
    };

    const ability = createAbilityOrb();
    ability.root.position.set(ABILITY.x, ABILITY.y, ABILITY.z);
    ctx.add(ability.root);
    const upgrade = createHealthUpgrade();
    upgrade.root.position.set(UPGRADE.x, UPGRADE.y, UPGRADE.z);
    ctx.add(upgrade.root);
    const pads = SAVE_POINTS.map((point) => {
      const pad = createSavePoint();
      pad.root.position.set(point.x, point.y, point.z);
      ctx.add(pad.root);
      return pad;
    });

    const spawn = new Vector3(SPAWN.x, FEET, SPAWN.z);
    const player = new Player(ctx, mannequin, spawn);
    ctx.entities.add("player", player);
    const sentry = ctx.entities.add("sentry", new Sentry(ctx, mannequin, SENTRY_PATROL));
    let hitsTaken = 0;
    const target = {
      get dead() {
        return player.dead;
      },
      get feetY() {
        return player.feetY;
      },
      position: player.mesh.position,
      takeHit: (power: number): boolean => {
        const landed = player.takeHit(power);
        if (landed) {
          hitsTaken += 1;
          emitPlaytestEvent({ entity: "player", name: "hit", amount: power });
        }
        return landed;
      },
    };
    /** `offset` (player to target, flat) is in reach and inside the cone of the player's facing. */
    const inCone = (offset: Vector3, reach: number): boolean => {
      const distance = offset.length();
      if (distance > reach) return false;
      // Point blank has no direction: angleTo would read 90 degrees and miss.
      if (distance < 0.05) return true;
      player.facingVector(_facing);
      return offset.angleTo(_facing) <= ENGAGE_HALF_ANGLE;
    };
    // A swing hits the sentry when it is in reach and inside the player's engagement cone.
    player.onStrike = () => {
      if (sentry.down || Math.abs(player.feetY) > 0.5) return;
      _offset.subVectors(sentry.mesh.position, player.mesh.position).setY(0);
      if (!inCone(_offset, 1.6)) return;
      sentry.takeHit();
      if (sentry.down) say("Sentry down");
      emitPlaytestEvent({ entity: "sentry", name: sentry.down ? "down" : "staggered" });
    };

    cameraRig.snap(_offset.set(spawn.x, 0, spawn.z));
    const feet = new Vector3();
    afterPhysics(ctx, (dt) => {
      cameraRig.follow(feet.set(player.mesh.position.x, player.feetY, player.mesh.position.z), dt);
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

    // What the run holds now, and what the last save point holds. A death puts the second back.
    let glide = false;
    let save: ISave = { glide: false, point: SAVE_POINTS[0], upgrades: 0 };
    let saves = 0;
    let deaths = 0;
    let won = false;
    let message = "";
    let messageTimer = 0;
    let runTime = 0;
    const say = (text: string): void => {
      message = text;
      messageTimer = MESSAGE_TIME;
    };
    /** Show the world as a save holds it: pickups it lacks are back on their pedestals. */
    const restore = (state: ISave): void => {
      glide = state.glide;
      player.canGlide = glide;
      ability.root.visible = !glide;
      upgrade.root.visible = state.upgrades === 0;
      if (glide) {
        gateBody?.dispose();
        gateBody = undefined;
        gateLift = 1;
      } else closeGate();
      for (const [index, pad] of pads.entries()) pad.light(SAVE_POINTS[index] === state.point);
    };
    restore(save);
    /** Within reach, at the right height, and inside the cone of the player's facing. */
    const engaged = (x: number, y: number, z: number, reach: number, height: number): boolean => {
      _offset.set(x - player.mesh.position.x, 0, z - player.mesh.position.z);
      return Math.abs(y - player.feetY) <= height && inCone(_offset, reach);
    };
    const frame: Partial<GameState> = {};

    return (frameCtx, dt) => {
      loading.update();
      if (frameCtx.input.justPressed("restart")) {
        void frameCtx.goto("play");
        return;
      }
      runTime += dt;

      for (const name of UNDER_PLAYTEST ? STATION_NAMES : []) {
        if (!frameCtx.input.justPressed(name)) continue;
        const station = STATIONS[name]?.(sentry);
        if (station === undefined || player.dead) continue;
        player.place(_offset.set(station.x, station.y + FEET, station.z));
        player.figure.rotation.y = station.yaw;
        emitPlaytestEvent({ entity: "player", name });
      }

      const touch = touchControls?.update(frameCtx.input.raw.pointers, frameCtx.viewport.size);
      // The interact key: the nearest pickup in reach first, else a save point.
      const grounded = player.air === "ground" && !player.dead;
      const atAbility =
        grounded && !glide && engaged(ABILITY.x, ABILITY.y, ABILITY.z, PICKUP_REACH, PICKUP_HEIGHT);
      const atUpgrade =
        grounded &&
        upgrade.root.visible &&
        engaged(UPGRADE.x, UPGRADE.y, UPGRADE.z, PICKUP_REACH, PICKUP_HEIGHT);
      const atSave = grounded
        ? SAVE_POINTS.find((point) => engaged(point.x, point.y, point.z, SAVE_REACH, SAVE_HEIGHT))
        : undefined;
      if (
        grounded &&
        !player.busy &&
        (frameCtx.input.justPressed("interact") || touch?.interactPressed === true)
      ) {
        if (atAbility) {
          glide = true;
          player.canGlide = true;
          ability.root.visible = false;
          gateBody?.dispose();
          gateBody = undefined;
          player.take();
          say("Ability: glide. The gate below has opened");
          emitPlaytestEvent({ entity: "player", name: "ability" });
          emitPlaytestEvent({ entity: "gate", name: "open" });
        } else if (atUpgrade) {
          player.upgrade();
          upgrade.root.visible = false;
          player.take();
          say("Health upgrade");
          emitPlaytestEvent({ entity: "player", name: "upgrade" });
        } else if (atSave !== undefined) {
          save = { glide, point: atSave, upgrades: player.upgrades };
          saves += 1;
          player.save();
          for (const [index, pad] of pads.entries()) pad.light(SAVE_POINTS[index] === atSave);
          say("Saved");
          emitPlaytestEvent({ entity: "player", name: "save", point: atSave.id });
          if (!won && glide && player.upgrades > 0 && atSave.id === "east") {
            won = true;
            say("Map complete");
          }
        }
      }
      if (glide && gateLift < 1) {
        gateLift = Math.min(1, gateLift + dt / GATE_OPEN_SECONDS);
        gate.scale.y = Math.max(0.02, 1 - gateLift);
        gate.position.y = (GATE.height * gate.scale.y) / 2;
      }
      ability.root.children[1]?.rotateY(dt * 1.5);
      upgrade.root.children[1]?.rotateY(dt * 1.5);

      const wasAlive = !player.dead;
      player.update(frameCtx, dt, touch);
      if (!player.dead && player.feetY < PIT_DEPTH) player.die();
      // The sentry strikes after the player moves, so its killing blow counts this frame too.
      if (frameCtx.startup.compileSettled) sentry.update(dt, target);
      if (wasAlive && player.dead) {
        deaths += 1;
        say("Dead. Back to the last save point");
        emitPlaytestEvent({ entity: "player", name: "death" });
      }
      if (player.dead && player.deathTimer >= DEATH_SECONDS) {
        // The save point takes the player back with what it held: anything taken since is lost.
        restore(save);
        sentry.reset();
        player.respawn(
          _offset.set(save.point.x, save.point.y + FEET, save.point.z + 1.4),
          save.upgrades,
        );
        emitPlaytestEvent({ entity: "player", name: "respawn", point: save.point.id });
      }

      messageTimer = Math.max(0, messageTimer - dt);
      if (messageTimer === 0) message = "";
      frame.prompt = player.dead
        ? ""
        : atAbility
          ? "E  TAKE ABILITY"
          : atUpgrade
            ? "E  TAKE HEALTH UPGRADE"
            : atSave !== undefined
              ? "E  SAVE"
              : "";
      frame.phase = won ? "won" : "playing";
      frame.health = round(player.health, 10);
      frame.maxHealth = player.maxHealth;
      frame.upgrades = player.upgrades;
      frame.glide = glide ? 1 : 0;
      frame.gateOpen = gateBody === undefined ? 1 : 0;
      frame.air = player.air;
      frame.dead = player.dead ? 1 : 0;
      frame.deaths = deaths;
      frame.savePoint = save.point.id;
      frame.saves = saves;
      frame.hitsTaken = hitsTaken;
      frame.sentryDown = sentry.down ? 1 : 0;
      frame.message = message;
      frame.zone = zoneAt(player.mesh.position.x, player.feetY, player.mesh.position.z);
      frame.playerX = round(player.mesh.position.x);
      frame.playerY = round(player.feetY);
      frame.playerZ = round(player.mesh.position.z);
      frame.runTime = round(runTime, 10);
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
