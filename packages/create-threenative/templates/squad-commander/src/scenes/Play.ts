import {
  GroundSnap,
  type IGroundSnapRequest,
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
import { Cargo } from "../entities/Cargo.js";
import type { GameCtx, IMannequin } from "../entities/Fighter.js";
import { Follower } from "../entities/Follower.js";
import { LEADER_LAYER, Leader, WORLD_LAYER } from "../entities/Leader.js";
import { BODY_RADIUS, Predator } from "../entities/Predator.js";
import {
  BASE,
  CARGO,
  FIELD,
  FOLLOWER_POOL,
  IDLE_SPOTS,
  NEST,
  SPAWN,
  SQUAD_AT_START,
} from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { createSquadCamera } from "../render/camera.js";
import { createField } from "../render/field.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { setupPost } from "../render/postprocessing.js";
import { createCursor, createWhistleRing } from "../render/props.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { prepareSky, setupSky } from "../render/sky.js";
import { TouchControls } from "../render/touch-controls.js";
import type { GamePhase, GameState } from "../state.js";
import { DayClock, START_HOUR } from "../systems/clock.js";
import { Squad } from "../systems/squad.js";

/** How long a HUD message stays up, seconds. */
const MESSAGE_TIME = 2.5;

/**
 * Playtest stations: each key sets up one mechanic in one tick, so a scenario proves it in seconds
 * instead of a scripted walk across the field. `place` puts the leader at x/z with the cursor at an
 * offset; the squad is snapped onto its slots. Delete them with the playtests that use them.
 */
type Station = { x: number; z: number; cursorX: number; cursorZ: number; hour?: number };
const STATIONS: Readonly<Record<string, Station>> = {
  // Cursor on the east three; the fourth stands outside the whistle's reach.
  station1: { x: 12.3, z: 6, cursorX: 0, cursorZ: -4 },
  // Open ground, cursor 4 m north: a throw that lands on nothing.
  station2: { x: 0, z: 0, cursorX: 0, cursorZ: -4 },
  // Cursor on the drum, which needs three carriers.
  station3: { x: 8.5, z: 3, cursorX: 0, cursorZ: -4 },
  // Cursor on the pellet, which one carrier lifts.
  station4: { x: -7, z: 10, cursorX: 0, cursorZ: -3.5 },
  // Facing away from the nest with the squad behind, between the leader and the predator.
  station5: { x: NEST.x, z: NEST.z + 4.2, cursorX: 0, cursorZ: 3 },
  // Cursor on the predator.
  station6: { x: NEST.x, z: NEST.z + 5, cursorX: 0, cursorZ: -5 },
  // Five seconds of daylight left, the squad far from the base.
  station7: { x: -6, z: -4, cursorX: 0, cursorZ: -3, hour: 18.9 },
  // The far corner: the squad, left by the base, is out of every follower's reach.
  station8: { x: -17, z: -17, cursorX: 0, cursorZ: 3 },
  // An attached follower is about to land the final strike.
  station9: { x: NEST.x, z: NEST.z + 5, cursorX: 0, cursorZ: -5 },
};
const STATION_NAMES = Object.keys(STATIONS);
/**
 * Playtest-only keys answer only when a playtest runner launched the page (the runner sets this
 * global before any game code runs). A player pressing them in a real build gets nothing.
 */
const UNDER_PLAYTEST =
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;

function round(value: number, scale = 100): number {
  return Math.round(value * scale) / scale;
}

export class Play extends Scene<GameState, IPhysicsContext> {
  static override readonly initialState: GameState = {
    paused: false,
    uiReady: false,
    phase: "playing",
    hour: START_HOUR,
    countdown: -1,
    squad: SQUAD_AT_START,
    field: SQUAD_AT_START + IDLE_SPOTS.length,
    idle: IDLE_SPOTS.length,
    carrying: 0,
    eaten: 0,
    stranded: 0,
    saved: 0,
    delivered: 0,
    objectives: 0,
    objectivesTotal: CARGO.filter((cargo) => cargo.objective).length,
    cargo: [],
    thrown: 0,
    emptyThrows: 0,
    strayed: 0,
    squadSpread: 0,
    landingError: -1,
    predator: "idle",
    predatorHealth: 100,
    prompt: "",
    message: "",
    dayTime: 0,
  };

  #mannequin: IMannequin | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    // One rig for everyone: the leader and every follower are the combat mannequin (Quaternius'
    // Universal Animation Library, CC0), told apart by size and a material swap.
    this.#mannequin = await ctx.assets.model<IMannequin>("mannequin-combat.glb");
    // Sky preparation stays behind the generated sky path, which knows which cloud data it needs.
    await prepareSky(ctx.assets.memo);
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
      { sceneResources: ctx.sceneResources },
    );
    const materialEnvironment = {
      web: getPlatform().runtime === "web",
      rendererKind: ctx.renderer.kind,
      webglFallback: isWebGLFallbackRenderer(ctx.renderer.raw),
      mobile: isMobile(),
      software: ctx.renderer.softwareAdapter !== undefined,
    };
    let materialTier: QualityTier = "low";
    setupPost(ctx.renderer, ctx.scene, camera, {
      sceneResources: ctx.sceneResources,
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
    const cameraRig = createSquadCamera(camera);
    ctx.viewport.resize();
    const touchControls =
      isMobile() && isTouchscreenAvailable()
        ? ctx.entities.add("touch-controls", new TouchControls(camera))
        : undefined;

    // The field: walls and rocks block the leader; the floor and the base do not.
    const field = createField();
    ctx.add(field.dressing);
    ctx.add(field.solid);
    const colliders = { collisionLayer: WORLD_LAYER, collisionMask: LEADER_LAYER };
    buildStaticColliders(ctx, field.solid, colliders);
    new RigidBody3D({
      ...colliders,
      physics: ctx.physics,
      position: { x: 0, y: -0.5, z: 0 },
      shape: CollisionShape3D.box(FIELD.half * 2, 1, FIELD.half * 2),
      type: "fixed",
    });

    const leader = ctx.entities.add(
      "leader",
      new Leader(ctx, mannequin, new Vector3(SPAWN.x, 0.9, SPAWN.z)),
    );
    const followers: Follower[] = [];
    for (let index = 0; index < FOLLOWER_POOL; index += 1) {
      const follower = new Follower(ctx, mannequin, String(index));
      followers.push(follower);
      ctx.entities.add(`follower.${index}`, follower);
    }
    const cargos = CARGO.map((spec) => {
      const cargo = new Cargo(ctx, spec);
      ctx.entities.add(`cargo.${spec.id}`, cargo);
      return cargo;
    });
    const predator = ctx.entities.add("predator", new Predator(ctx));
    let corpse: Cargo | undefined;

    let message = "";
    let messageTimer = 0;
    const say = (text: string): void => {
      message = text;
      messageTimer = MESSAGE_TIME;
    };
    let delivered = 0;
    let objectives = 0;
    // A delivery sprouts its value in new followers round the base, idle, waiting to be called.
    const squad = new Squad(followers, (cargo) => {
      delivered += 1;
      if (cargo.spec.objective) objectives += 1;
      let grown = 0;
      for (const follower of followers) {
        if (grown >= cargo.spec.value) break;
        if (follower.state !== "dormant") continue;
        const angle = (grown / cargo.spec.value) * Math.PI * 2 + delivered;
        const reach = BASE.radius + 0.8;
        follower.spawn(BASE.x + Math.sin(angle) * reach, BASE.z + Math.cos(angle) * reach);
        grown += 1;
      }
      say(`${cargo.id} delivered: ${grown} new followers`);
    });

    // Dawn: the squad behind the leader, the rest idle where the level puts them.
    for (const follower of followers.slice(0, SQUAD_AT_START)) {
      follower.spawn(SPAWN.x, SPAWN.z + 1);
      squad.join(follower, cargos);
    }
    IDLE_SPOTS.forEach(([x, z], index) => followers[SQUAD_AT_START + index]?.spawn(x, z));
    squad.snap(leader);

    const clock = new DayClock();
    let saved = 0;
    let stranded = 0;
    let dayTime = 0;

    const cursor = createCursor();
    const whistleRing = createWhistleRing();
    ctx.add(cursor);
    ctx.add(whistleRing);

    const followerPositions: Vector3[] = [];
    cameraRig.snap(leader.mesh.position);
    afterPhysics(ctx, (dt) => {
      followerPositions.length = 0;
      for (const follower of squad.members) followerPositions.push(follower.mesh.position);
      cameraRig.follow(leader.mesh.position, followerPositions, dt);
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

    let phase: GamePhase = "playing";
    ctx.state.set({ phase });
    const frame: Partial<GameState> = {};
    return (frameCtx, dt) => {
      loading.update();
      if (frameCtx.input.justPressed("restart")) {
        void frameCtx.goto("play");
        return;
      }
      const playing = phase === "playing";

      for (const name of UNDER_PLAYTEST ? STATION_NAMES : []) {
        if (!frameCtx.input.justPressed(name)) continue;
        const station = STATIONS[name];
        if (station === undefined) continue;
        leader.place(station.x, station.z, station.cursorX, station.cursorZ);
        if (station.hour !== undefined) clock.setHour(station.hour);
        // The far corner leaves the squad where it stood; every other station brings it along.
        if (name !== "station8") squad.snap(leader);
        if (name === "station5") {
          // Put one attached carrier in the bite path, below this load's minimum crew.
          const load = cargos.find(({ id }) => id === "drum");
          const carrier = followers[SQUAD_AT_START];
          if (load === undefined || carrier === undefined)
            throw new Error("The predator station needs a drum and one carrier.");
          load.root.position.set(NEST.x, 0, NEST.z + 0.6);
          const point = { x: 0, z: 0 };
          load.carryPoint(0, point);
          carrier.spawn(point.x, point.z);
          carrier.state = "carry";
          carrier.job = load.id;
          load.crew.push(carrier.id);
        }
        if (name === "station9") {
          const clinger = followers[SQUAD_AT_START];
          if (clinger === undefined) throw new Error("The final-strike station needs a follower.");
          clinger.spawn(NEST.x, NEST.z);
          predator.clingPoint(0, clinger.mesh.position);
          clinger.state = "attack";
          clinger.timer = 0;
          predator.health = 1;
          predator.state = "chase";
        }
        emitPlaytestEvent({ entity: "leader", name });
      }

      const touch = touchControls?.update(frameCtx.input.raw.pointers, frameCtx.viewport.size);
      if (playing) {
        dayTime += dt;
        const holding = squad.held !== undefined;
        leader.update(frameCtx, dt, holding, touch);
        // Touch contacts also report a primary button, so route the mouse only without touch controls.
        const throwPressed =
          frameCtx.input.pressed("throw") ||
          (touch === undefined ? frameCtx.input.pressed("mouseThrow") : touch.attackHeld);
        const throwJustPressed =
          frameCtx.input.justPressed("throw") ||
          (touch === undefined ? frameCtx.input.justPressed("mouseThrow") : touch.attackPressed);
        squad.update(dt, leader, throwPressed, throwJustPressed, cargos, predator);

        if (frameCtx.startup.compileSettled) {
          const swallowed = predator.update(dt, followers, () => squad.shakeOff(predator));
          for (const follower of swallowed) {
            squad.leave(follower, cargos);
            follower.remove("eaten");
            say("A follower was eaten");
            emitPlaytestEvent({ entity: `follower.${follower.id}`, name: "eaten" });
          }
        }
        if (!predator.alive && corpse === undefined) {
          // Beaten, the predator is a load like any other: three carry it home for five sprouts.
          corpse = new Cargo(
            frameCtx,
            {
              id: "predator",
              x: predator.position.x,
              z: predator.position.z,
              radius: BODY_RADIUS,
              min: 3,
              max: 6,
              value: 5,
              objective: false,
            },
            predator.mesh.root,
          );
          cargos.push(corpse);
          frameCtx.entities.add("cargo.predator", corpse);
          say("The predator is down: carry it home");
          emitPlaytestEvent({ entity: "predator", name: "down" });
        }

        const event = clock.update(dt);
        if (event === "warning") say("The sun is setting");
        if (objectives === Play.initialState.objectivesTotal) {
          phase = "won";
          say("Every load is home");
          emitPlaytestEvent({ entity: "leader", name: "won" });
        } else if (event === "sunset") {
          const result = squad.sunset();
          saved = result.saved;
          stranded = result.stranded;
          phase = "sunset";
          say(`Sunset: ${saved} safe, ${stranded} left behind`);
          emitPlaytestEvent({ entity: "leader", name: "sunset", saved, stranded });
        }
      } else {
        leader.freeze(dt);
        const grounded: IGroundSnapRequest[] = [];
        for (const follower of followers) follower.animate(dt, false, grounded);
        GroundSnap.applyAll(grounded);
      }

      cursor.position.set(leader.cursor.x, 0.03, leader.cursor.z);
      whistleRing.visible = leader.whistle !== "off";
      whistleRing.position.set(leader.cursor.x, 0.04, leader.cursor.z);
      whistleRing.scale.setScalar(Math.max(0.01, leader.whistleRadius));

      messageTimer = Math.max(0, messageTimer - dt);
      if (messageTimer === 0) message = "";
      let alive = 0;
      let idle = 0;
      let carrying = 0;
      let eaten = 0;
      for (const follower of followers) {
        if (follower.alive) alive += 1;
        if (follower.state === "idle") idle += 1;
        if (follower.state === "carry") carrying += 1;
        if (follower.state === "eaten") eaten += 1;
      }
      const held = squad.held !== undefined;
      frame.phase = phase;
      frame.prompt =
        phase !== "playing"
          ? "R  RESTART"
          : held
            ? "RELEASE F  THROW"
            : squad.members.length > 0
              ? "F  THROW   E  WHISTLE"
              : "E  WHISTLE";
      frame.hour = round(clock.hour);
      frame.countdown = clock.countingDown ? Math.ceil(clock.secondsLeft) : -1;
      frame.squad = squad.members.length;
      frame.field = alive;
      frame.idle = idle;
      frame.carrying = carrying;
      frame.eaten = eaten;
      frame.saved = saved;
      frame.stranded = stranded;
      frame.delivered = delivered;
      frame.objectives = objectives;
      frame.thrown = squad.thrown;
      frame.emptyThrows = squad.emptyThrows;
      frame.strayed = squad.strayed;
      frame.squadSpread = round(squad.spread);
      frame.landingError = round(squad.landingError);
      frame.cargo = cargos.map((cargo) => ({
        carriers: cargo.holders,
        delivered: cargo.state === "delivered" ? 1 : 0,
        id: cargo.id,
        min: cargo.spec.min,
      }));
      frame.predator = predator.state;
      frame.predatorHealth = predator.health;
      frame.message = message;
      frame.dayTime = round(dayTime, 10);
      frameCtx.state.set(frame);
    };
  }

  override exit(): void {
    this.#materialLighting?.dispose();
    this.#materialLighting = undefined;
    this.#environmentSample = undefined;
  }
}
