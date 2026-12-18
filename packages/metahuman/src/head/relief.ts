import type { HeadControls, IFaceArchive } from "./archive.js";
import { headIndex } from "./indexed.js";
export interface IReliefSettings {
  readonly hfVariant?: number;
  readonly hfStrength?: number;
  readonly hfRegions?: HeadControls;
  readonly hfIterations?: number;
}
import { HEAD, JOINTS } from "./archive.js";

const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));

// The mesh smoother retains boundary rows, considers only original
// quad edges and interpolates with delta_mush after the final iteration.
export function createRelief(db: IFaceArchive) {
  const a = new Float32Array(HEAD * 3);
  const b = new Float32Array(HEAD * 3);
  const {
    reliefIds: ids,
    reliefBase: base,
    reliefVariants: modes,
    reliefUnit: unit,
    reliefMask: mask,
    reliefIndex: col,
    reliefRow: row,
  } = db;
  if (!ids || !base || !modes || !unit || !mask || !col || !row || !db.reliefCount)
    return (delta: Float32Array) => delta;
  const reliefRows = row;
  const neighbors = col;
  const count = db.reliefCount;
  function smooth(x: Float32Array, y: Float32Array) {
    for (let i = 0, k = 0; i < HEAD; i++, k += 3) {
      const end = headIndex(reliefRows, i + 1);
      const weight = 1 / (end - headIndex(reliefRows, i) + 0.44);
      let px = 0.44 * headIndex(x, k);
      let py = 0.44 * headIndex(x, k + 1);
      let pz = 0.44 * headIndex(x, k + 2);
      for (let j = headIndex(reliefRows, i); j < end; j++) {
        const id = 3 * headIndex(neighbors, j);
        px += headIndex(x, id);
        py += headIndex(x, id + 1);
        pz += headIndex(x, id + 2);
      }
      y[k] = px * weight;
      y[k + 1] = py * weight;
      y[k + 2] = pz * weight;
    }
  }
  let previous: Float32Array | undefined;
  let passes = -1;
  let result = a;
  return function apply(delta: Float32Array, settings: IReliefSettings) {
    const variant = Math.round(Number(settings.hfVariant) || 0) - 1;
    const strength = clamp(+(settings.hfStrength ?? 1), 0, 2);
    if (!modes || !strength || variant < 0 || variant >= count) return delta;
    const src = JOINTS * 3;
    const iterations = clamp(Math.round(+(settings.hfIterations ?? 10)), 0, 30);
    if (previous !== delta || passes !== iterations) {
      for (let k = 0; k < a.length; k++)
        a[k] = headIndex(db.mean, src + k) + headIndex(delta, src + k);
      let x = a;
      let y = b;
      for (let j = 0; j < iterations; j++) {
        smooth(x, y);
        const old = x;
        x = y;
        y = old;
      }
      result = x;
      previous = delta;
      passes = iterations;
    }
    const x = result;
    const local = settings.hfRegions;
    let factors: Float32Array | undefined;
    if (local && Object.keys(local).length) {
      factors = new Float32Array(HEAD);
      for (const patch of db.patches) {
        const w = clamp(+(local[patch.id] ?? 1), 0, 2);
        for (let i = 0; i < patch.ids.length; i++) {
          const id = headIndex(patch.ids, i) - JOINTS;
          if (id >= 0 && id < HEAD)
            factors[id] = headIndex(factors, id) + w * headIndex(patch.weights, i);
        }
      }
    }
    const off = variant * base.length;
    const out = delta.slice();
    for (let j = 0; j < ids.length; j++) {
      const v = headIndex(ids, j);
      const w = strength * (factors ? headIndex(factors, v) : 1);
      for (let axis = 0; axis < 3; axis++) {
        const k = 3 * v + axis;
        const t = 3 * j + axis;
        const i = src + k;
        const detail = headIndex(base, t) + headIndex(unit, t) * (headIndex(modes, off + t) - 128);
        out[i] =
          headIndex(out, i) +
          w *
            ((headIndex(x, k) - headIndex(db.mean, i) - headIndex(delta, i)) * headIndex(mask, j) +
              detail);
      }
    }
    return out;
  };
}
