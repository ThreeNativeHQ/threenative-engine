import type { IFaceArchive } from "@threenative/metahuman/head";

export function faceFixture(): IFaceArchive {
  const anchor = new Float32Array(24_049 * 3);
  const mask = new Float32Array(24_049);
  const triangles = [];
  for (let y = 0; y < 18; y++) {
    for (let x = 0; x < 18; x++) {
      const id = y * 18 + x;
      anchor.set([0.015 + x * 0.002, 1.604 + y * 0.003, 0.107 + (id === 279 ? 0.001 : 0)], id * 3);
      mask[id] = 1;
      if (x && y) triangles.push(id - 19, id - 18, id, id - 19, id, id - 1);
    }
  }
  const mean = new Float32Array((870 + 24_049 + 4246 + 1540 + 2144) * 3);
  for (let i = 0; i < anchor.length; i++) mean[870 * 3 + i] = (anchor[i] ?? 0) * 100;
  return {
    anchor,
    mask,
    mean,
    native: mean.slice(870 * 3),
    triangles: Uint32Array.from(triangles),
    fit: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]),
    patches: [
      {
        id: "forehead",
        ids: new Uint32Array([870 + 279]),
        weights: new Float32Array([1]),
        modes: 1,
        pca: new Int16Array([0, 0, 200]),
        quant: new Float32Array([0.001]),
      },
    ],
    raw: ["eyeBlinkL", "eyeBlinkR", "browInnerUp"],
    parents: new Int16Array(870).fill(-1),
    bindOrigin: mean.slice(0, 870 * 3),
    skinOffsets: new Uint32Array(24_049 + 4246 + 1540 + 2144 + 1),
    skinIds: new Uint16Array(),
    skinWeights: new Float32Array(),
  };
}
