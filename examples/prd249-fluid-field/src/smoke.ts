import { FluidField3D, type ICtx, Scene, type SceneFrame, defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { Color } from "three";
import { smokeRoom } from "./render/smoke.js";

const origin = { x: 0.5, y: 0.16, z: 0.5 };
/** Where the ember burns: on the floor under the conformance origin, so the plume leaves the coal. */
const ember = { x: 0.5, y: 0.04, z: 0.5 };

interface ISmokeState extends Record<string, unknown> {
  steps: number;
  sampleStep: number;
  ceilingDensity: number;
  floorDensity: number;
  ceilingDenser: boolean;
  divergencePass: boolean;
  wallsSealed: boolean;
}

function inspectFlux(velocity: Float32Array, n: number) {
  const count = n ** 3;
  const strides = [1, n, n ** 2];
  let sum = 0;
  let wallFlux = 0;
  for (let i = 0; i < count; i += 1) {
    let divergence = 0;
    for (const [axis, stride] of strides.entries()) {
      const coordinate = Math.floor(i / stride) % n;
      const out = velocity[i * 4 + axis] ?? Number.NaN;
      const incoming = coordinate === 0 ? 0 : (velocity[(i - stride) * 4 + axis] ?? Number.NaN);
      divergence += out - incoming;
      if (coordinate === n - 1) wallFlux += Math.abs(out);
    }
    sum += Math.abs(divergence);
  }
  return { divergence: sum / count, wallsSealed: wallFlux === 0 };
}

class SmokeScene extends Scene<ISmokeState> {
  static override readonly initialState: ISmokeState = {
    steps: 0,
    sampleStep: 0,
    ceilingDensity: 0,
    floorDensity: 0,
    ceilingDenser: false,
    divergencePass: false,
    wallsSealed: false,
  };

  override enter(ctx: ICtx<ISmokeState>): SceneFrame<ISmokeState> {
    const field = new FluidField3D({ resolution: 64, pressureIterations: 3, splatRadius: 0.07 });
    ctx.add(field);
    ctx.scene.background = new Color(0x05070e);
    ctx.camera.position.set(1.25, 0.3, 3.9);
    ctx.camera.lookAt(0, -0.08, 0);
    ctx.add(smokeRoom(field, ember));

    let startedAt: number | undefined;

    let requested = false;
    return (frame) => {
      if (startedAt === undefined && frame.input.justPressed("ignite")) {
        startedAt = field.steps;
        const probe = new FluidField3D({
          resolution: 32,
          pressureIterations: 12,
          splatRadius: 0.13,
        });
        probe.attachRenderer(ctx.renderer);
        probe.splat(origin, { x: 0.7, y: 0.15, z: -0.25 }, 1, 4);
        probe.splat({ x: 0.5, y: 1, z: 0.5 }, { x: 0, y: 0.8, z: 0 }, 1, 4);
        for (let i = 0; i < 4; i += 1) probe.process();
        void probe
          .readback()
          .then(({ velocity }) => {
            const { divergence, wallsSealed } = inspectFlux(velocity, probe.resolution);
            console.info("SMOKE_3D_CONFORMANCE", JSON.stringify({ divergence, wallsSealed }));
            ctx.state.set({ divergencePass: divergence < 0.0025, wallsSealed });
          })
          .catch((error: unknown) => console.error(error))
          .finally(() => probe.detach());
      }
      if (startedAt === undefined) return;
      const elapsed = field.steps - startedAt;
      // A steady burn for one second, not one dense burst, so the source reads as a rising plume.
      if (elapsed < 60) field.splat(ember, { x: 0, y: 1.4, z: 0 }, 0.07, 0.9);
      ctx.state.set({ steps: elapsed });
      if (elapsed !== 180 || requested) return;
      requested = true;
      void field
        .readback()
        .then(({ gas }) => {
          let ceiling = 0;
          let floor = 0;
          const n = field.resolution;
          for (let z = 0; z < n; z += 1) {
            for (let y = 0; y < n / 8; y += 1) {
              for (let x = 0; x < n; x += 1) {
                floor += gas[(x + y * n + z * n * n) * 4] ?? Number.NaN;
                ceiling += gas[(x + (n - y - 1) * n + z * n * n) * 4] ?? Number.NaN;
              }
            }
          }
          const cells = n ** 3 / 8;
          const ceilingDensity = ceiling / cells;
          const floorDensity = floor / cells;
          const sampleStep = 180;
          console.info(
            "SMOKE_3D_ROOM",
            JSON.stringify({ sampleStep, ceilingDensity, floorDensity }),
          );
          ctx.state.set({
            sampleStep,
            ceilingDensity,
            floorDensity,
            ceilingDenser:
              Number.isFinite(floorDensity) &&
              ceilingDensity > 0.0001 &&
              ceilingDensity > floorDensity,
          });
        })
        .catch((error: unknown) => console.error(error));
    };
  }
}

const game = defineGame<ISmokeState>({
  step: 1 / 60,
  input: { ignite: { keys: ["Space"] } },
  frameBudget: { reportEvery: 40, minFrames: 30 },
  plugins: [playtest()],
  renderer: { preferWebGPU: true },
  scenes: { smoke: SmokeScene },
  start: "smoke",
});
export default game;
