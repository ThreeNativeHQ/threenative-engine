import {
  CameraShake,
  GPUParticles3D,
  type ICtx,
  Scene,
  type SceneFrame,
  afterPhysics,
  getPlatform,
  isMobile,
  isTouchscreenAvailable,
} from "@threenative/core";
import { type IEnvironmentSample, sampleEnvironment } from "@threenative/core/render/environment";
import { type PerspectiveCamera, Vector3 } from "three";
import { HITBOX, type IRunnerModel, Runner } from "../entities/Runner.js";
import type { RunnerPhysics } from "../physics.js";
import { chaseRunner, setupCamera } from "../render/camera.js";
import { cloudTextures, primeCloudTextures } from "../render/clouds.js";
import { createDustTrail } from "../render/dust.js";
import { setupLighting } from "../render/lighting.js";
import { createLoadingScreen } from "../render/loading.js";
import { createMaterialLighting } from "../render/materialLighting.js";
import { setupPost } from "../render/postprocessing.js";
import {
  type QualityTier,
  isWebGLFallbackRenderer,
  materialLightingEnabled,
} from "../render/quality.js";
import { OBSTACLE_SIZE } from "../render/shapes.js";
import { setupSky } from "../render/sky.js";
import { TouchControls } from "../render/touch-controls.js";
import { type GameState, INITIAL_STATE } from "../state.js";
import { Track } from "../track.js";

export type GameCtx = ICtx<GameState, RunnerPhysics>;

// Run speed rises toward a cap: subway-surfers-unity speed-ramp-stretching-timer, Scripts/GameDifficultyManager.cs:7-12
// (10 to 27 m/s in stepped gains there). The kit ramps smoothly, and 11, 26 and 0.25 are kit tuning.
const START_SPEED = 11;
const TOP_SPEED = 26;
/** Metres per second gained per second run. Reach top speed at about a minute. */
const ACCELERATION = 0.25;
/** Metres either side of an obstacle's centre where the runner is level with it (its depth plus the hitbox's). */
const NEAR_MISS_REACH = (OBSTACLE_SIZE.depth + HITBOX.depth) / 2;

export class Run extends Scene<GameState, RunnerPhysics> {
  static override readonly initialState = INITIAL_STATE;

  #model: IRunnerModel | undefined;

  #post: ReturnType<typeof setupPost> | undefined;
  #environmentSample: IEnvironmentSample | undefined;
  #materialLighting: ReturnType<typeof createMaterialLighting> | undefined;

  override async load(ctx: GameCtx): Promise<void> {
    this.#model = await ctx.assets.model<IRunnerModel>("mannequin-combat.glb");
    // The cloud noise is the same every run of this build: generate it once, then read it back.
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

  override enter(ctx: GameCtx): SceneFrame<GameState, RunnerPhysics> {
    if (this.#model === undefined)
      throw new Error("Run.enter ran before load() loaded mannequin-combat.glb.");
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
    ctx.add(camera);
    const loading = createLoadingScreen(ctx);

    const showTouchControls = isMobile() && isTouchscreenAvailable();
    const touchControls = showTouchControls
      ? ctx.entities.add("touch-controls", new TouchControls(camera))
      : undefined;

    // `ctx.random` is the seeded source `defineGame({ seed })` installed, so the same seed builds
    // the same track — which is what makes a runner's scenario reproducible at all.
    const chunkContext = {
      add: (object: Parameters<typeof ctx.add>[0]) => {
        const added = ctx.add(object);
        this.#materialLighting?.enroll(object);
        return added;
      },
      physics: ctx.physics,
      random: () => ctx.random(),
    };
    const track = new Track(chunkContext);
    const runner = new Runner(ctx, this.#model);
    ctx.entities.add("player", runner);

    const dust = ctx.add(new GPUParticles3D(createDustTrail()));
    const shake = new CameraShake({
      amplitude: new Vector3(0.16, 0.1, 0),
      curve: (radians) => Math.sin(radians) * Math.sin(radians * 0.37),
      decay: 6.5,
      frequency: 17,
      rotationAmplitude: new Vector3(0, 0, 0.02),
    });

    let distance = 0;
    let speed = START_SPEED;
    let status = INITIAL_STATE.status;
    let nearMisses = 0;
    const scored = new Set<string>();

    // The camera reads the runner after the step, so a lane change and its shake land in the same
    // frame. Reading it in the frame function is one step of lag at 26 m/s, which is 0.4 m.
    afterPhysics(ctx, (dt) => {
      const offset = shake.update(dt);
      chaseRunner(camera, runner.mesh.position, dt, offset.position);
      lighting.follow(runner.mesh.position);
      dust.position.set(runner.mesh.position.x, 0.15, runner.mesh.position.z + 0.6);
    });

    // Collect only after the loaded character and scene receivers are attached.
    this.#materialLighting = ctx.entities.add(
      "material-lighting",
      createMaterialLighting(ctx.scene, ctx.camera, lighting.key, {
        ...materialEnvironment,
        enabled: materialLightingEnabled(materialTier, materialEnvironment),
        overrides: { fillGain: 0 },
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
        frameCtx.state.set(INITIAL_STATE);
        frameCtx.state.flush();
        void frameCtx.goto("run");
        return;
      }

      const touch = touchControls?.update(frameCtx.input.raw.pointers, frameCtx.viewport.size);
      if (status === "RUNNING") {
        speed = Math.min(TOP_SPEED, speed + ACCELERATION * dt);
        distance += speed * dt;
        runner.update(frameCtx, dt, distance, touch);
        track.advance(chunkContext, distance);
        // A head-on hit ends the run and stops forward motion: subway-surfers-unity end-of-run-lock, Scripts/GameManager.cs:51, Scripts/ForceReceiver.cs:91.
        if (runner.crashed) {
          status = "CRASHED";
          shake.trigger();
        } else {
          // A near miss is an obstacle the runner passed beside rather than through. Counting it
          // once per obstacle is what stops a single block shaking the camera for a whole second;
          // testing real obstacles, not every lane, is what stops an empty road scoring one.
          for (const chunk of track.chunks) {
            for (const [index, obstacle] of chunk.obstacles.entries()) {
              if (Math.abs(distance - obstacle.distance) > NEAR_MISS_REACH) continue;
              const key = `${chunk.start}:${index}`;
              if (scored.has(key) || !runner.isNearMiss(obstacle.x)) continue;
              scored.add(key);
              runner.recordNearMiss();
              nearMisses = runner.nearMisses;
              shake.trigger();
            }
          }
        }
      } else runner.updateCrashPose(dt);
      dust.visible = status === "RUNNING";

      const previous = frameCtx.state.getState();
      const next: GameState = {
        chunks: track.built,
        // Whole metres: the HUD shows the floor, and a fractional distance would republish every
        // frame. The store skips a key it already holds, so this is the only stillness it needs.
        distance: Math.floor(distance),
        lane: runner.lane,
        nearMisses,
        paused: previous.paused,
        speed,
        status,
        uiReady: previous.uiReady,
      };
      frameCtx.state.set(next);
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
