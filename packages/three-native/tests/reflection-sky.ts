// PRD-1047: the Wasm engine's reflection sky kernel. The values and texels are those of `reflection_sky` in
// runtime-native/tests/native-engine/abi_test.cpp, so the native and the Wasm build are held to one picture.
import assert from "node:assert/strict";

import { type IBrowserRuntime, engineRef } from "../src/browser-backend.js";

// prettier-ignore
const values = [
  0.6, 0.3, -0.74, 1, 0.5647115056965487, 0.3515325994898463, 1, 0.508881320845802,
  0.4232676699760063, 0.3967552307153359, 0.4178850708380236, 0.4232676699760063,
  0.4793201830913402, 0.06847816983662762, 0.051269458367115384, 0.03954623527052923, 0, 9, 11, 23,
  27, 0.4, 1.6, 0.28, 1.75, 0.5, 0.62, 0.2, 1.4, 0.8, 11, 1.1, 9, 31, 40, 0.35, 0.95, 0.75, 8, 0.4,
  1.6, 5, 60, 2.2, 60, 90, 0.02, 0.9, 14, 3, 90, 6, 420,
];
// column, row, then the red, green and blue half bits.
const golden = [
  [0, 0, 9950, 9508, 9198],
  [255, 40, 10530, 10173, 9742],
  [37, 63, 13741, 13492, 13410],
  [37, 64, 15238, 14914, 14814],
  [200, 70, 14861, 14652, 14623],
  [91, 75, 18619, 17779, 17158],
  [91, 60, 16377, 15544, 14919],
  [128, 127, 12807, 12826, 13033],
] as const;

export function checkReflectionSky(runtime: IBrowserRuntime, DataTexture: unknown): void {
  const Native = DataTexture as new (...args: unknown[]) => object;
  const texture = new Native(undefined, 256, 128, 1023, 1016); // RGBAFormat, HalfFloatType
  const ref = engineRef(texture) as Parameters<IBrowserRuntime["get"]>[0];
  runtime.invoke(ref, "__tnFillReflectionSky", [values]);
  const bytes = Uint8Array.from(runtime.get(ref, "image.data") as ArrayLike<number>);
  const texels = new Uint16Array(bytes.buffer);
  assert.equal(texels.length, 256 * 128 * 4);
  for (const [column, row, ...rgb] of golden)
    for (const [k, half] of rgb.entries())
      assert.ok(
        Math.abs((texels[(row * 256 + column) * 4 + k] as number) - half) <= 1,
        `reflection sky: texel ${column},${row} channel ${k}`,
      );
}
