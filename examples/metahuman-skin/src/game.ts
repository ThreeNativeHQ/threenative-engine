import { type ICtx, Scene, type SceneFrame, WorldEnvironment, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { Mesh, type PerspectiveCamera } from "three";
import { buildSkinSubject } from "./anatomy.js";
import { createSkin } from "./render/skin.js";
import { POSES, createStudio } from "./render/studio.js";

interface ISkinState extends Record<string, unknown> {
  pose: number;
  opticsVertices: number;
  minThicknessMm: number;
  maxThicknessMm: number;
  lutTexels: number;
  microTexels: number;
  dermisLayers: number;
  autoExposure: number;
}

class SkinStudio extends Scene<ISkinState> {
  static override readonly initialState: ISkinState = {
    pose: -1,
    opticsVertices: 0,
    minThicknessMm: 0,
    maxThicknessMm: 0,
    lutTexels: 0,
    microTexels: 0,
    dermisLayers: 0,
    autoExposure: 0,
  };

  override enter(ctx: ICtx<ISkinState>): SceneFrame<ISkinState> {
    const skin = createSkin();
    let opticsVertices = 0;
    let minThicknessMm = Number.POSITIVE_INFINITY;
    let maxThicknessMm = 0;
    for (const { name, geometry } of buildSkinSubject()) {
      const optics = geometry.getAttribute("skinOptics");
      for (let i = 0; i < optics.count; i += 1) {
        minThicknessMm = Math.min(minThicknessMm, optics.getY(i));
        maxThicknessMm = Math.max(maxThicknessMm, optics.getY(i));
      }
      opticsVertices += optics.count;
      const mesh = new Mesh(geometry, skin.material);
      mesh.name = name;
      ctx.add(mesh);
    }
    const frame = createStudio(ctx.scene);
    // Stock Unreal 5.8.3 look: filmic tone curve and metered auto exposure, no overrides.
    const look = new WorldEnvironment().apply(ctx.renderer, ctx.scene, ctx.camera);
    console.info(`TN_SKIN_LOOK ${JSON.stringify({ stages: look.stages, dropped: look.dropped })}`);

    let pose = 0;
    const show = () => {
      const shot = POSES[pose];
      if (shot === undefined) throw new Error(`No studio pose ${pose}`);
      frame(ctx.camera as PerspectiveCamera, shot);
      skin.view.value = shot.view ?? 0;
      // Each pose is a camera cut: snap metered exposure to the new frame, as Unreal does on a cut.
      look.exposure?.reset();
      ctx.state.set({ pose });
    };
    ctx.state.set({
      opticsVertices,
      minThicknessMm,
      maxThicknessMm,
      lutTexels: skin.texels.lut,
      microTexels: skin.texels.micro,
      dermisLayers: skin.texels.dermisLayers,
      autoExposure: look.exposure === undefined ? 0 : 1,
    });
    show();
    return (frameCtx) => {
      if (!frameCtx.input.justPressed("next") || pose >= POSES.length - 1) return;
      pose += 1;
      show();
    };
  }
}

export default defineGame<ISkinState>({
  input: { next: { keys: ["Space"] } },
  plugins: [playtest()],
  renderer: { preferWebGPU: true },
  scenes: { skin: SkinStudio },
  start: "skin",
});
