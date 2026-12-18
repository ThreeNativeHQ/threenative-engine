import { N } from "./curves.js";
import {
  type IPortraitPose,
  portraitKeyframe,
  validatePortraitPose,
} from "./groom/portrait-pose.js";

interface INativeHairPalette {
  writePalette(
    data: Uint16Array,
    index: Uint32Array,
    bounds: Float32Array,
    stride: number,
    key: number,
    next: number,
    mix: number,
  ): Float32Array<ArrayBuffer>;
}

export * from "./index.js";
export { solveNativeMeshToGroom as solveMeshToGroom } from "./mesh-native.js";

// The game LOD bake needs meshoptimizer's WebAssembly, which the native target must not carry.
// Bake on the web or in a build step, then ship the baked GLB to the native host.
function gameBakeUnavailable(): never {
  throw new Error("TN_NATIVE_GAME_HAIR_BAKE: bake game hair LODs on the web or at build time");
}
export const bakeGameHairLods = async (..._args: unknown[]) => gameBakeUnavailable();
export const packageGameHair = async (..._args: unknown[]) => gameBakeUnavailable();

/**
 * Expand a UHP1 pose on the desktop host and upload an RGBA32F palette.
 * @situation sample baked portrait animation with the optional native MetaHuman bindings
 * @example const palette = await createPortraitPaletteCompute(device, pose); palette.dispatch(0);
 */
export async function createPortraitPaletteCompute(device: GPUDevice, pose: IPortraitPose) {
  validatePortraitPose(pose);
  const binding = (
    globalThis as { __THREENATIVE_NATIVE__?: { metahuman?: { hair?: INativeHairPalette } } }
  ).__THREENATIVE_NATIVE__?.metahuman?.hair;
  if (typeof binding?.writePalette !== "function") {
    throw new Error("TN_NATIVE_UHP1_PALETTE_MISSING: enable the native MetaHuman bindings");
  }

  const { fps, keys, loop, locks, stride, samples } = pose;
  const width = 3 * N;
  if (Math.max(width, locks) > device.limits.maxTextureDimension2D) {
    throw new Error("UHP1 pose exceeds WebGPU device limits.");
  }

  // Own the compact pose, as the browser implementation does after uploading it.
  const data = pose.data.slice(0, samples * 8);
  const index = pose.index.slice();
  const bounds = Float32Array.of(...pose.origin, ...pose.step);
  const size: [number, number] = [width, locks];
  // COPY_SRC | COPY_DST | TEXTURE_BINDING
  const texture = device.createTexture({ size, format: "rgba32float", usage: 0x07 });
  let disposed = false;
  return {
    texture,
    dispatch(seconds: number) {
      if (disposed) throw new Error("UHP1 palette compute is disposed.");
      const { key, next, mix } = portraitKeyframe({ fps, keys, loop }, seconds);
      const texels = binding.writePalette(data, index, bounds, stride, key, next, mix);
      device.queue.writeTexture({ texture }, texels, { bytesPerRow: width * 16 }, size);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      texture.destroy();
    },
  };
}
