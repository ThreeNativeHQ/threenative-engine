import { type ICtx, Scene, type SceneFrame, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import {
  AmbientLight,
  ConeGeometry,
  DirectionalLight,
  InstancedMesh,
  MeshStandardMaterial,
  type PerspectiveCamera,
  Sphere,
  Vector3,
} from "three";
import config from "../threenative.config.js";
import { type IFlock, flockJs, seed } from "./flock.js";
import kernel from "./kernels/flock.cpp";

export interface IFlockState extends Record<string, unknown> {
  /** World X of the first drawn instance, under the arm that moved it. */
  firstX: { cpp?: number; js?: number };
}

const query = new URLSearchParams(globalThis.location?.search ?? "");
const arm = query.get("arm") === "js" ? "js" : "cpp";
const count = Number(query.get("agents") ?? 8000);
const flock: IFlock = arm === "js" ? flockJs : kernel;

class Flock extends Scene<IFlockState> {
  static override readonly initialState: IFlockState = { firstX: {} };

  override enter(ctx: ICtx<IFlockState>): SceneFrame<IFlockState> {
    const side = seed(flock, count);
    const camera = ctx.camera as PerspectiveCamera;
    camera.position.set(0, side * 0.7, side * 0.7);
    camera.lookAt(0, 0, 0);
    const mesh = new InstancedMesh(
      new ConeGeometry(0.35, 1.2, 6).rotateX(Math.PI / 2),
      new MeshStandardMaterial({ color: 0xffb060 }),
      count,
    );
    // The agents stay in the arena, so its bounds are the batch bounds for every tick.
    mesh.boundingSphere = new Sphere(new Vector3(), side);
    const sun = new DirectionalLight(0xffffff, 3);
    sun.position.set(3, 5, 4);
    ctx.scene.add(mesh, sun, new AmbientLight(0xffffff, 0.6));
    return (frameCtx, dt) => {
      flock.tick(count, side, dt);
      mesh.instanceMatrix.array.set(flock.matrices.subarray(0, count * 16));
      mesh.instanceMatrix.needsUpdate = true;
      frameCtx.state.set({ firstX: { [arm]: mesh.instanceMatrix.array[12] } });
    };
  }
}

const game = defineGame<IFlockState>({
  // A benchmark page has no runner: with the plugin it would hold its clock for one.
  plugins: query.has("bench") ? [] : [playtest()],
  display: config.display,
  frameBudget: { reportEvery: 120 },
  renderer: config.renderer,
  scenes: { flock: Flock },
  start: "flock",
});

export default game;
