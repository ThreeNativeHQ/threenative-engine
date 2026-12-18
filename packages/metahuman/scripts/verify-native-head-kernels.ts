import { box, template } from "../__tests__/head-tissue-fixture.js";
import { HEAD, type IFaceArchive, JOINTS, LIDS } from "../src/head/archive.js";
import { browMuscles } from "../src/head/brow-muscles.js";
import { createHeadSculpt, createHeadTissue } from "../src/head/index.js";
import { headIndex } from "../src/head/indexed.js";
import { nativeHeadKernels } from "../src/head/native.js";
import { SKULL_BONES } from "../src/head/tissue/atlas.js";
import { folded } from "../src/head/tissue/folds.js";

export function verifyNativeHeadKernels() {
  const scope = globalThis as typeof globalThis & {
    __THREENATIVE_NATIVE__?: { metahuman?: { head?: Record<string, unknown> } };
  };
  const resident = scope.__THREENATIVE_NATIVE__;
  const kernels = nativeHeadKernels();
  if (!resident || !kernels) throw new Error("Missing native head tissue/RBF kernels");

  const geometry = template();
  const atlas = Object.fromEntries(SKULL_BONES.map((name) => [name, box()]));
  const activation = Object.fromEntries(browMuscles.map(([name]) => [name, 1]));
  const native = new Float32Array((LIDS + 2144) * 3);
  native.set(Float32Array.from(geometry.anchor, (v) => v * 100));
  const mean = new Float32Array(native.length + JOINTS * 3);
  mean.set(native, JOINTS * 3);
  const archive: IFaceArchive = {
    ...geometry,
    native,
    mean,
    mask: new Float32Array(HEAD).fill(1),
    fit: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0),
    patches: [],
    raw: [],
    bindOrigin: new Float32Array(JOINTS * 3),
    parents: new Int16Array(JOINTS).fill(-1),
    skinOffsets: new Uint32Array(native.length / 3 + 1),
    skinIds: new Uint16Array(),
    skinWeights: new Float32Array(),
  };
  const layout = Array.from({ length: 256 }, (_, i) => i);
  function evaluate() {
    const tissue = createHeadTissue(geometry, atlas).inspect(geometry.anchor, activation);
    const sculpt = createHeadSculpt(archive);
    const shapes = [1, -1].map(
      (sign) =>
        sculpt.fit({
          precision: {
            version: 1,
            points: Object.fromEntries(
              layout.map((i) => [i, [sign * Math.sin(i), Math.cos(i) * 0.3, 0, 10 + (i % 9)]]),
            ),
          },
        }).positions,
    );
    return { tissue, shapes };
  }

  const calls = { direction: 0, factor: 0, solve: 0 };
  scope.__THREENATIVE_NATIVE__ = {
    ...resident,
    metahuman: {
      ...resident.metahuman,
      head: {
        direction(...args: Parameters<typeof kernels.direction>) {
          calls.direction++;
          return kernels.direction(...args);
        },
        rbfFactor(...args: Parameters<typeof kernels.rbfFactor>) {
          calls.factor++;
          return kernels.rbfFactor(...args);
        },
        rbfSolve(...args: Parameters<typeof kernels.rbfSolve>) {
          calls.solve++;
          return kernels.rbfSolve(...args);
        },
      },
    },
  };
  let cpp: ReturnType<typeof evaluate>;
  let ts: ReturnType<typeof evaluate>;
  try {
    cpp = evaluate();
    scope.__THREENATIVE_NATIVE__ = undefined;
    ts = evaluate();
  } finally {
    scope.__THREENATIVE_NATIVE__ = resident;
  }
  if (calls.direction !== cpp.tissue.stats.iterations || calls.factor !== 1 || calls.solve !== 2)
    throw new Error(`Native head kernel routing failed: ${JSON.stringify(calls)}`);
  function maxDifference(a: Float32Array, b: Float32Array) {
    if (a.length !== b.length) throw new Error("Native head output length differs");
    let max = 0;
    for (let i = 0; i < a.length; i++)
      max = Math.max(max, Math.abs(headIndex(a, i) - headIndex(b, i)) * 1000);
    if (!Number.isFinite(max)) throw new Error("Nonfinite native head output");
    return max;
  }
  const tissue = cpp.tissue;
  const tissueErrorMm = maxDifference(tissue.skin, ts.tissue.skin);
  const rbfErrorMm = Math.max(
    ...cpp.shapes.map((shape, i) => maxDifference(shape, headIndex(ts.shapes, i))),
  );
  if (
    tissue.stats.iterations !== ts.tissue.stats.iterations ||
    tissue.stats.iterations === 0 ||
    !(tissue.stats.minJ > 0.2 && tissue.stats.energy < tissue.stats.initial) ||
    Math.abs(tissue.stats.energy - ts.tissue.stats.energy) > 1e-9 ||
    Math.abs(tissue.stats.minJ - ts.tissue.stats.minJ) > 1e-9 ||
    folded(geometry.triangles, geometry.anchor, tissue.skin) ||
    tissueErrorMm > 1e-5 ||
    rbfErrorMm > 1e-5
  )
    throw new Error(`Native head parity failed: tissue ${tissueErrorMm} mm, RBF ${rbfErrorMm} mm`);
  for (const [k, shape] of cpp.shapes.entries()) {
    for (const i of layout) {
      const x = 1000 * (headIndex(shape, i * 3) - headIndex(geometry.anchor, i * 3));
      const y = 1000 * (headIndex(shape, i * 3 + 1) - headIndex(geometry.anchor, i * 3 + 1));
      if (Math.hypot(x - (k ? -1 : 1) * Math.sin(i), y - Math.cos(i) * 0.3) >= 0.001)
        throw new Error("Native 256-pin RBF missed a target");
    }
  }
  return `head tissue/RBF parity passed (${tissue.stats.iterations} L-BFGS iterations, min J ${tissue.stats.minJ.toFixed(3)}, tissue ${tissueErrorMm} mm, RBF ${rbfErrorMm} mm)`;
}
