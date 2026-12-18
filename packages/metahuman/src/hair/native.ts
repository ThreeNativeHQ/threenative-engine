import type { IPortraitPose } from "./groom/portrait-pose.js";

export * from "./index.js";
export { solveNativeMeshToGroom as solveMeshToGroom } from "./mesh-native.js";

// The game LOD bake needs meshoptimizer's WebAssembly, which the native target must not carry.
// Bake on the web or in a build step, then ship the baked GLB to the native host.
function gameBakeUnavailable(): never {
  throw new Error("TN_NATIVE_GAME_HAIR_BAKE: bake game hair LODs on the web or at build time");
}
export const bakeGameHairLods = async (..._args: unknown[]) => gameBakeUnavailable();
export const packageGameHair = async (..._args: unknown[]) => gameBakeUnavailable();

export async function createPortraitPaletteCompute(
  _device: GPUDevice,
  _pose: IPortraitPose,
): Promise<never> {
  throw new Error("TN_NATIVE_UHP1_PALETTE_MISSING: use expandPortraitPalette on the CPU");
}
