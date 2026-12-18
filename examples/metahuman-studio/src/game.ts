/// <reference types="vite/client" />
/**
 * Portrait studio verification scene (PRD-1019 Phase 3, AC-2): a skinned sitter in the template
 * portrait rig (key, fill, edge and back lights, key shadow) on a cyclorama with the 5-pass floor
 * contact shadow, framed by `@threenative/metahuman/studio` Super-35 crops, with the studio export
 * suite run and read back on the same runtime.
 *
 * The timeline starts on the `start` action (Space) or by itself after 2 s, so every host captures
 * the same crop at the same timeline tick: full body, head, then feet, `CROP_TICKS` each, looping. The
 * export suite runs when the timeline starts.
 * `GameState.budget` mirrors the 120 Hz studio controller (`studioBudget`) fed by every
 * `TN_FRAME_BUDGET` window's GPU mean.
 */
import { type ICtx, Scene, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { type StudioCrop, frameStudioCrop, studioBudget } from "@threenative/metahuman/studio";
import { Box3, Mesh, MeshBasicMaterial, type PerspectiveCamera, Scene as ThreeScene } from "three";
import type { Renderer } from "three/webgpu";
import { type IStudioExports, NO_EXPORTS, runStudioExports } from "./exports.js";
import { buildFigure } from "./figure.js";
import { STUDIO_FINISHES, studioStage } from "./render/studio.js";

const STEP = 1 / 60;
const AUTO_START_TICKS = 120;
const CROP_TICKS = 120;
const CROPS: readonly StudioCrop[] = ["full", "head", "feet"];
/** Camera yaw around the sitter: three-quarter from the side away from the key (short lighting). */
const YAW = 0.35;

interface IBudget {
  windows: number;
  gpuMs: number;
  scale: number;
}

interface IState extends Record<string, unknown> {
  tick: number;
  started: boolean;
  crop: StudioCrop;
  vertices: number;
  /** Lowest sole point in metres: 0 means the sitter stands on the floor. */
  soleY: number;
  floorReady: boolean;
  budget: IBudget;
  exports: IStudioExports;
}

const controller = studioBudget();
const budget: IBudget = { windows: 0, gpuMs: 0, scale: 1 };

class Studio extends Scene<IState> {
  static override readonly initialState: IState = {
    tick: 0,
    started: false,
    crop: "full",
    vertices: 0,
    soleY: -1,
    floorReady: false,
    budget: { ...budget },
    exports: { ...NO_EXPORTS },
  };

  override enter(ctx: ICtx<IState>) {
    ctx.renderer.shadowMap.enabled = true;
    const { floor } = studioStage(ctx.scene, (object) => ctx.add(object));
    const figure = buildFigure(STUDIO_FINISHES.skin, STUDIO_FINISHES.shoe);
    ctx.add(figure.root);
    const bounds = new Box3();
    for (const mesh of figure.meshes) bounds.expandByObject(mesh);
    const body = { min: bounds.min.toArray(), max: bounds.max.toArray() };
    const casters = new ThreeScene().add(
      ...figure.meshes.map((mesh) => new Mesh(mesh.geometry, new MeshBasicMaterial())),
    );

    let exports: IStudioExports = { ...NO_EXPORTS };
    // The export suite runs once the timeline starts, so a scenario sees it go from empty to done.
    const runExports = () =>
      runStudioExports(figure).then(
        (result) => {
          exports = result;
          console.log(`TN_STUDIO_EXPORTS:${JSON.stringify(result)}`);
        },
        (error: unknown) => {
          exports = { ...NO_EXPORTS, error: String(error) };
          console.error(
            `TN_STUDIO_EXPORTS failed: ${error instanceof Error ? error.stack : error}`,
          );
        },
      );

    const camera = ctx.camera as PerspectiveCamera;
    let tick = 0;
    let idle = 0;
    let started = false;
    let floorReady = false;
    return (frameCtx: ICtx<IState>) => {
      if (!floorReady) {
        floor.refresh(frameCtx.renderer.raw as Renderer, casters, bounds, 0);
        floorReady = true;
      }
      if (!started && (frameCtx.input.justPressed("start") || ++idle >= AUTO_START_TICKS)) {
        started = true;
        void runExports();
      }
      const crop = CROPS[Math.floor(tick / CROP_TICKS) % CROPS.length] as StudioCrop;
      const frame = frameStudioCrop(crop, body, camera.aspect);
      const [x, y, z] = frame.target;
      camera.fov = frame.verticalFov;
      camera.position.set(
        x + Math.sin(YAW) * frame.distance,
        y,
        z - (bounds.max.z - bounds.min.z) / 2 + Math.cos(YAW) * frame.distance,
      );
      camera.lookAt(x, y, z - (bounds.max.z - bounds.min.z) / 2);
      camera.updateProjectionMatrix();
      if (started) tick++;
      frameCtx.state.set({
        tick,
        started,
        crop,
        vertices: figure.vertices,
        soleY: Math.round(bounds.min.y * 1e4) / 1e4,
        floorReady,
        budget: { ...budget },
        exports,
      });
    };
  }
}

export default defineGame<IState>({
  camera: { projection: "perspective", fov: 20, near: 0.05, far: 60 },
  frameBudget: {
    reportEvery: 60,
    onWindow(window) {
      if (window.gpu === undefined) return;
      budget.windows++;
      budget.gpuMs = Math.round(window.gpu.mean * 1000) / 1000;
      budget.scale = controller.sample(window.gpu.mean) ?? 1;
    },
  },
  input: { start: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true, projection: false },
  scenes: { studio: Studio },
  start: "studio",
  step: STEP,
});
