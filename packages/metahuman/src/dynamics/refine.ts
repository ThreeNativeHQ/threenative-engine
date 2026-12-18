import { normals } from "../dna/mesh.js";
export interface IDynamicsMesh {
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
}
export interface IContactPatch extends IDynamicsMesh {
  readonly normals: Float32Array;
  readonly mask: Uint8Array;
  readonly weights: Float32Array;
}
export function patchLayout(triangles: Uint32Array, mask: Uint8Array, levels: 1 | 2) {
  const parents: number[] = [];
  const tail: number[] = [];
  const firstFaces = new Uint32Array(triangles.length);
  const edges = new Map<number, number>();
  function midpoint(a: number, b: number) {
    const key = Math.min(a, b) * 2 ** 32 + Math.max(a, b);
    let index = edges.get(key);
    if (index === undefined) {
      index = mask.length + parents.length / 2;
      parents.push(a, b);
      edges.set(key, index);
    }
    return index;
  }
  const active = (i: number) => i >= mask.length || (mask[i] as number) !== 0;
  for (let k = 0; k < triangles.length; k += 3) {
    let first = true;
    function split(a: number, b: number, c: number, depth: number) {
      const x = active(a);
      const y = active(b);
      const z = active(c);
      if (depth && x && y && z) {
        const d = midpoint(a, b);
        const e = midpoint(b, c);
        const f = midpoint(c, a);
        split(a, d, f, depth - 1);
        split(d, b, e, depth - 1);
        split(f, e, c, depth - 1);
        split(d, e, f, depth - 1);
      } else if (depth && Number(x) + Number(y) + Number(z) === 2) {
        const [left, right, outside] = !x ? [b, c, a] : !y ? [c, a, b] : [a, b, c];
        const d = midpoint(left, right);
        split(left, d, outside, depth - 1);
        split(d, right, outside, depth - 1);
      } else if (first) {
        firstFaces[k] = a;
        firstFaces[k + 1] = b;
        firstFaces[k + 2] = c;
        first = false;
      } else tail.push(a, b, c);
    }
    split(triangles[k] as number, triangles[k + 1] as number, triangles[k + 2] as number, levels);
  }
  const index = new Uint32Array(firstFaces.length + tail.length);
  index.set(firstFaces);
  index.set(tail, firstFaces.length);
  return { triangles: index, parents: Uint32Array.from(parents) };
}
export function patchWeights(base: Float32Array, parents: Uint32Array) {
  const weights = new Float32Array(base.length + parents.length / 2);
  weights.set(base);
  for (let i = base.length, j = 0; j < parents.length; i++, j += 2) {
    weights[i] = Math.min(
      weights[parents[j] as number] as number,
      weights[parents[j + 1] as number] as number,
    );
  }
  return weights;
}
export function reconstruct(
  layout: ReturnType<typeof patchLayout>,
  positions: Float32Array,
  norm: Float32Array,
  weights: Float32Array,
) {
  const p = new Float32Array(3 * weights.length);
  const n = new Float32Array(p.length);
  p.set(positions);
  n.set(norm);
  const { parents } = layout;
  for (let i = positions.length / 3, j = 0; j < parents.length; i++, j += 2) {
    const a = 3 * (parents[j] as number);
    const b = 3 * (parents[j + 1] as number);
    const k = 3 * i;
    let da = 0;
    let db = 0;
    for (let c = 0; c < 3; c++) {
      const delta = (p[b + c] as number) - (p[a + c] as number);
      da += delta * (n[a + c] as number);
      db += delta * (n[b + c] as number);
    }
    let length = 0;
    for (let c = 0; c < 3; c++) {
      p[k + c] =
        ((p[a + c] as number) + (p[b + c] as number)) * 0.5 +
        (db * (n[b + c] as number) - da * (n[a + c] as number)) * (weights[i] as number) * 0.125;
      n[k + c] = (n[a + c] as number) + (n[b + c] as number);
      length += (n[k + c] as number) ** 2;
    }
    for (let c = 0; c < 3; c++) n[k + c] = (n[k + c] as number) / (Math.sqrt(length) || 1);
  }
  return { positions: p, normals: n };
}
export function finishPatch(
  layout: ReturnType<typeof patchLayout>,
  positions: Float32Array,
  weights: Float32Array,
  mask: Uint8Array,
  coarseNormals: Float32Array,
): IContactPatch {
  const shade = normals(positions, layout.triangles);
  for (let i = 0; i < weights.length; i++) {
    const k = 3 * i;
    const w = weights[i] as number;
    const a = i < mask.length ? i * 3 : (layout.parents[2 * (i - mask.length)] as number) * 3;
    const b = i < mask.length ? a : (layout.parents[2 * (i - mask.length) + 1] as number) * 3;
    let length = 0;
    for (let c = 0; c < 3; c++) {
      const left =
        a < coarseNormals.length ? (coarseNormals[a + c] as number) : (shade[a + c] as number);
      const right =
        b < coarseNormals.length ? (coarseNormals[b + c] as number) : (shade[b + c] as number);
      shade[k + c] = w * (shade[k + c] as number) + (1 - w) * 0.5 * (left + right);
      length += (shade[k + c] as number) ** 2;
    }
    for (let c = 0; c < 3; c++) shade[k + c] = (shade[k + c] as number) / (Math.sqrt(length) || 1);
  }
  return { positions, triangles: layout.triangles, normals: shade, mask, weights };
}
