import {
  Scene,
  type SceneFrame,
  getPlatform,
  isMobile,
  isTouchscreenAvailable,
} from "@threenative/core";
import { PLAYTEST_RUNNER_EXPECTED_GLOBAL } from "@threenative/core/playtest";
import { type IEnvironmentSample, sampleEnvironment } from "@threenative/core/render/environment";
import { type PerspectiveCamera, Vector3 } from "three";
import { CRAWLER_TOUCH, Crawler } from "../entities/Crawler.js";
import { type GameCtx, Hero, type IMannequin } from "../entities/Hero.js";
import { CAPTURE_RADIUS } from "../entities/LaunchPad.js";
import {
  BEACON,
  CRAWLERS,
  type IPlanetoid,
  PLANETOIDS,
  SHARDS,
  SPAWN_PLANETOID,
  VOID,
  planetoidById,
} from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { createPlanetCamera } from "../render/camera.js";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { setupPost } from "../render/postprocessing.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { setupSky } from "../render/sky.js";
import { TouchControls } from "../render/touch-controls.js";
import { ADRIFT_LIMIT, TOP_SPEED } from "../sim/tuning.js";
import type { GameState } from "../state.js";
import { buildWorld } from "../world.js";
import { STATION_NAMES, createStations } from "./stations.js";

/** A shard is taken when the hero's chest comes this close, metres: the kit's own number. */
const SHARD_REACH = 1;
const CHEST = 0.9;
const MESSAGE_TIME = 2.5;

/**
 * Playtest-only keys answer only when a playtest runner launched the page (the runner sets this
 * global before any game code runs). A player pressing them in a real build gets nothing.
 */
const UNDER_PLAYTEST =
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;

function round(value: number, scale = 100): number {
  return Math.round(value * scale) / scale;
}

const _wish = new Vector3();
const _forward = new Vector3();
const _right = new Vector3();
const _chest = new Vector3();

export class Play extends Scene<GameState> {
  static override readonly initialState: GameState = {
    paused: false,
    uiReady: false,
    phase: "playing",
    health: 3,
    lives: 3,
    shards: 0,
    shardsTotal: SHARDS.length,
    motion: "ground",
    ground: SPAWN_PLANETOID,
    gravity: SPAWN_PLANETOID,
    checkpoint: SPAWN_PLANETOID,
    clip: "Idle_Loop",
    walkRatio: 0,
    speed: 0,
    orbit: 0,
    cameraUpDot: 1,
    positionZ: 0,
    facingZ: 1,
    jumps: 0,
    jumpKind: 0,
    peak: 0,
    altitude: 0,
    spins: 0,
    airSpins: 0,
    spinRefused: 0,
    spinning: 0,
    knockouts: 0,
    hurts: 0,
    invulnerable: 0,
    adrift: 0,
    fallOuts: 0,
    pad: "ready",
    launches: 0,
    beaconRefusals: 0,
    prompt: "",
    message: "",
    time: 0,
    live: 0,
  };

  #mannequin: IMannequin | undefined;
  #post: ReturnType<typeof setupPost> | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    // One rig: the hero is the combat mannequin (Quaternius' Universal Animation Library, CC0).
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

  override enter(ctx: GameCtx): SceneFrame<GameState> {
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
    const cameraRig = createPlanetCamera(camera);
    ctx.viewport.resize();
    const touchControls =
      isMobile() && isTouchscreenAvailable()
        ? ctx.entities.add("touch-controls", new TouchControls(camera))
        : undefined;

    // The level: planetoids, pads, shards, the beacon and the void, from the tables.
    const { beacon, beaconHost, beaconUp, centreOf, centres, pads, shards, voidCentre } =
      buildWorld(ctx);
    const start = planetoidById(SPAWN_PLANETOID);
    const hero = ctx.entities.add("player", new Hero(ctx, mannequin, PLANETOIDS, centres, start));
    const crawlers = CRAWLERS.map((spec) => {
      const host = planetoidById(spec.planetoid);
      const crawler = new Crawler(spec.id, host, centreOf(host), spec.up, spec.axis, spec.speed);
      ctx.add(crawler.mesh);
      return ctx.entities.add(spec.id, crawler);
    });
    cameraRig.snap(hero.mesh.position, hero.up, hero.facing);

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

    let collected = 0;
    let beaconRefusals = 0;
    let atBeacon = false;
    let orbit = 0;
    let orbitGround: IPlanetoid | undefined;
    const lastUp = new Vector3().copy(hero.up);
    const resetTracking = (): void => {
      orbit = 0;
      orbitGround = hero.ground;
      lastUp.copy(hero.up);
      cameraRig.snap(hero.mesh.position, hero.up, hero.facing);
    };
    let message = "";
    let messageTimer = 0;
    let time = 0;
    let phase: GameState["phase"] = "playing";
    const say = (text: string): void => {
      message = text;
      messageTimer = MESSAGE_TIME;
    };

    // Playtest stations: each key sets up one mechanic in one tick. Delete them with the playtests.
    const stations = createStations(
      { beaconHost, beaconUp, centreOf, crawlers, hero, shards, start },
      () => {
        collected += 1;
      },
    );

    return (frameCtx, dt) => {
      loading.update();
      if (frameCtx.input.justPressed("restart")) {
        void frameCtx.goto("play");
        return;
      }
      for (const name of UNDER_PLAYTEST ? STATION_NAMES : []) {
        if (!frameCtx.input.justPressed(name)) continue;
        stations[name]();
        resetTracking();
        emitPlaytestEvent({ entity: "player", name });
      }
      const playing = phase === "playing";
      const settled = frameCtx.startup.compileSettled;
      if (playing) time += dt;

      // The stick, in the camera's ground plane: forward is away from the lens.
      const touch = touchControls?.update(frameCtx.input.raw.pointers, frameCtx.viewport.size);
      const stick = frameCtx.input.vector("move");
      const moveX = stick.x + (touch?.move.x ?? 0);
      const moveY = stick.y + (touch?.move.y ?? 0);
      cameraRig.basis(_forward, _right, hero.up);
      _wish.copy(_forward).multiplyScalar(moveY).addScaledVector(_right, moveX);
      if (_wish.lengthSq() > 1) _wish.normalize();
      const spinPressed =
        playing && (frameCtx.input.justPressed("spin") || touch?.attackPressed === true);
      const jumpPressed =
        playing && (frameCtx.input.justPressed("jump") || touch?.abilityPressed === true);

      // A spin inside a ready pad's sensor is a capture, not an attack.
      let captured = false;
      if (spinPressed && hero.motion !== "launch" && hero.motion !== "dead") {
        for (const pad of pads) {
          if (!pad.tryCapture(hero)) continue;
          captured = true;
          break;
        }
      }
      hero.update(dt, playing ? _wish : _wish.set(0, 0, 0), {
        jumpHeld: playing && frameCtx.input.pressed("jump"),
        jumpPressed,
        spinPressed: spinPressed && !captured,
      });
      for (const pad of pads) pad.update(dt, hero);

      const livesBefore = hero.lives;
      if (playing && settled) for (const crawler of crawlers) crawler.update(dt, hero);

      // Shards: touch one with the chest.
      _chest.copy(hero.mesh.position).addScaledVector(hero.up, CHEST);
      for (const shard of shards) {
        if (shard.taken) continue;
        shard.mesh.rotation.y += dt * 2;
        if (playing && shard.mesh.position.distanceTo(_chest) <= SHARD_REACH) {
          shard.taken = true;
          shard.mesh.visible = false;
          collected += 1;
          emitPlaytestEvent({ entity: "player", count: collected, name: "shard" });
        }
      }
      beacon.setOpen(collected === shards.length);

      // The beacon: every shard finishes the run, a short count is refused once per approach.
      const nearBeacon = hero.mesh.position.distanceTo(beacon.root.position) <= BEACON.reach;
      if (playing && nearBeacon && !atBeacon) {
        if (collected === shards.length) {
          phase = "won";
          say("All shards home");
          emitPlaytestEvent({ entity: "player", name: "won" });
        } else {
          beaconRefusals += 1;
          say(`${shards.length - collected} shards missing`);
          emitPlaytestEvent({ entity: "player", name: "beacon-refused" });
        }
      }
      atBeacon = nearBeacon;

      // Fall-out: too long adrift, or into the void.
      if (playing && hero.motion !== "launch" && hero.motion !== "dead") {
        if (
          hero.adrift >= ADRIFT_LIMIT ||
          hero.mesh.position.distanceTo(voidCentre) <= VOID.sensor
        ) {
          hero.fallOut();
          say(hero.lives > 0 ? "Fell out" : "Out of lives");
        }
      }
      if (hero.lives < livesBefore && hero.lives > 0) resetTracking();
      if (playing && hero.motion === "dead") {
        phase = "lost";
        say("Out of lives");
      }

      // Radians walked round the planetoid under the feet.
      if (hero.motion === "ground" && hero.ground === orbitGround) orbit += lastUp.angleTo(hero.up);
      else if (hero.motion === "ground") {
        orbitGround = hero.ground;
        orbit = 0;
      }
      lastUp.copy(hero.up);

      cameraRig.follow(hero.mesh.position, hero.up, hero.facing, dt);
      messageTimer = Math.max(0, messageTimer - dt);
      if (messageTimer === 0) message = "";

      let nearest = pads[0];
      for (const pad of pads)
        if (
          nearest === undefined ||
          pad.centre.distanceToSquared(hero.mesh.position) <
            nearest.centre.distanceToSquared(hero.mesh.position)
        )
          nearest = pad;
      const nearPad =
        nearest !== undefined &&
        nearest.state === "ready" &&
        nearest.centre.distanceTo(hero.mesh.position) <= CAPTURE_RADIUS;
      const crawlerNear = crawlers.some(
        (crawler) =>
          crawler.state === "walk" &&
          crawler.position.distanceTo(hero.mesh.position) <= CRAWLER_TOUCH * 3,
      );
      const prompt = !playing
        ? "R  RESTART"
        : nearPad
          ? "F  LAUNCH"
          : hero.adrift > 0
            ? "ADRIFT"
            : crawlerNear
              ? "F  SPIN"
              : "";

      frameCtx.state.set({
        phase,
        health: hero.health,
        lives: hero.lives,
        shards: collected,
        shardsTotal: shards.length,
        motion: hero.motion,
        ground: hero.ground?.id ?? "",
        gravity: hero.gravity.dominant?.id ?? "",
        checkpoint: hero.checkpoint.id,
        clip: hero.clip,
        walkRatio: round(hero.walkRatio),
        speed: round(
          hero.motion === "ground" ? hero.walkRatio * TOP_SPEED : hero.velocity.length(),
        ),
        orbit: round(orbit),
        cameraUpDot: round(camera.up.dot(hero.up)),
        positionZ: round(hero.mesh.position.z),
        facingZ: round(hero.facing.z),
        jumps: hero.jumps,
        jumpKind: hero.jumpKind,
        peak: round(hero.peak),
        altitude:
          hero.ground === undefined
            ? 0
            : round(
                hero.mesh.position.distanceTo(centreOf(hero.ground)) - hero.ground.radius,
                1000,
              ),
        spins: hero.spins,
        airSpins: hero.airSpins,
        spinRefused: hero.spinRefused,
        spinning: hero.spinning ? 1 : 0,
        knockouts: crawlers.reduce((sum, crawler) => sum + crawler.knockouts, 0),
        hurts: hero.hurts,
        invulnerable: hero.invulnerable > 0 ? 1 : 0,
        adrift: round(hero.adrift),
        fallOuts: hero.fallOuts,
        pad: nearest?.state ?? "ready",
        launches: pads.reduce((sum, pad) => sum + pad.shots, 0),
        beaconRefusals,
        prompt,
        message,
        time: round(time, 10),
        live: settled ? 1 : 0,
      });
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
