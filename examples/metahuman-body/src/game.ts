import { type ICtx, Scene, type SceneFrame, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { type IMomentumBody, loadMomentumBody } from "@threenative/metahuman/body";
import { bodyMesh } from "./render/body.js";

interface IBodyState extends Record<string, unknown> {
  readonly vertices: number;
  readonly deformationMetres: number;
}

class Momentum extends Scene<IBodyState> {
  static override readonly initialState: IBodyState = { vertices: 0, deformationMetres: 0 };
  #body?: IMomentumBody;

  override async load(): Promise<void> {
    this.#body = await loadMomentumBody({ url: "./assets/momentum.fmr" });
  }

  override enter(ctx: ICtx<IBodyState>): SceneFrame<IBodyState> {
    const body = this.#body;
    if (!body) throw new Error("Momentum body did not load");
    ctx.camera.position.set(0.8, 1.2, 3.1);
    ctx.camera.lookAt(0, 0.91, 0);
    const sculpt = { height: 182, muscle: 35, frame: -20 };
    const mesh = bodyMesh(body, body.evaluate(sculpt));
    ctx.add(mesh);
    ctx.entities.add("momentum", { mesh });

    return (frameCtx) => {
      if (!frameCtx.input.justPressed("stride")) return;
      const { positions, restPositions } = body.evaluate(sculpt, "stride");
      let deformationMetres = 0;
      for (let i = 0; i < positions.length; i += 1)
        deformationMetres = Math.max(
          deformationMetres,
          Math.abs(Number(positions[i]) - Number(restPositions[i])),
        );
      if (!Number.isFinite(deformationMetres)) throw new Error("Non-finite posed geometry");
      mesh.geometry.getAttribute("position").needsUpdate = true;
      mesh.geometry.getAttribute("normal").needsUpdate = true;
      mesh.geometry.computeBoundingSphere();
      frameCtx.state.set({ vertices: positions.length / 3, deformationMetres });
    };
  }
}

export default defineGame<IBodyState>({
  input: { stride: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true },
  scenes: { momentum: Momentum },
  start: "momentum",
});
