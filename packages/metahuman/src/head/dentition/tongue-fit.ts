import { type Matrix4, Vector3 } from "three";
import { headIndex } from "../indexed.js";
import type { DentalJawPose } from "./dental-frame.js";
import { checkDentalMatrix } from "./dental-identity.js";
import type { IDentition } from "./types.js";

export interface IOralTopology {
  readonly indices: Uint32Array;
  readonly toothUV: Float32Array;
}

interface ISupportPlane {
  x: number;
  z: number;
  bound: number;
  tip: number;
  slope: number;
}

const corridors = new WeakMap<IDentition, [ISupportPlane[], ISupportPlane[]]>();
function corridor(shape: IDentition) {
  const existing = corridors.get(shape);
  if (existing) return existing;
  const p = shape.positions;
  const row = (offset: number) =>
    shape.crowns.slice(offset, offset + 14).map(({ start, end }, i, crowns) => {
      const a = headIndex(crowns, Math.max(0, i - 1)).start * 3;
      const b = headIndex(crowns, Math.min(13, i + 1)).start * 3;
      const dx = headIndex(p, b) - headIndex(p, a);
      const dz = headIndex(p, b + 2) - headIndex(p, a + 2);
      const length = Math.hypot(dx, dz);
      const x = -dz / length;
      const z = dx / length;
      let bound = Number.POSITIVE_INFINITY;
      let tip = Number.POSITIVE_INFINITY;
      let slope = Number.POSITIVE_INFINITY;
      for (let k = 3 * start; k < 3 * end; k += 3) {
        const d = x * headIndex(p, k) + z * headIndex(p, k + 2);
        const h = (offset ? -1 : 1) * (headIndex(p, k + 1) - 1.536);
        bound = Math.min(bound, d);
        tip = Math.min(tip, h);
        slope = Math.min(slope, d + 0.43 * h);
      }
      return { x, z, bound, tip, slope };
    });
  const planes: [ISupportPlane[], ISupportPlane[]] = [row(0), row(14)];
  corridors.set(shape, planes);
  return planes;
}

function occupancy(planes: ISupportPlane[], centre: Vector3, point: Vector3, upper: boolean) {
  let ratio = 0;
  const y = (upper ? 1 : -1) * (point.y - 1.536);
  for (const { x, z, bound, tip, slope } of planes) {
    const release = Math.max(0, tip - y - 0.00085);
    const slack = (release ** 2 / (release + 0.002)) * (upper ? 1.78 : 0.62);
    const origin = centre.x * x + centre.z * z;
    const limit = Math.max(0.002, Math.max(bound, slope - 0.43 * y) + slack - origin - 0.00026);
    ratio = Math.max(ratio, (point.x * x + point.z * z - origin) / limit);
  }
  return ratio;
}

function smooth(value: number) {
  const x = Math.min(1, Math.max(0, value));
  return x * x * (3 - 2 * x);
}

interface IOralVertex {
  start: number;
  blend: number;
  weight: number;
  neighbors: number[];
}

const layers = new WeakMap<IOralTopology, IOralVertex[]>();
function connection(topology: IOralTopology) {
  const found = layers.get(topology);
  if (found) return found;
  const { indices, toothUV } = topology;
  if (indices.length % 3 || toothUV.length % 2) throw new Error("Invalid oral topology");
  const adjacent = new Map<number, Set<number>>();
  for (let j = 0; j < indices.length; j += 3) {
    const triangle = indices.subarray(j, j + 3);
    if (triangle.some((id) => !Number.isFinite(toothUV[id * 2 + 1])))
      throw new Error("Invalid oral vertex");
    if (triangle.some((id) => headIndex(toothUV, id * 2 + 1) >= 0.6)) continue;
    for (const id of triangle) {
      const group = adjacent.get(id) ?? new Set<number>();
      for (const other of triangle) if (other !== id) group.add(other * 3);
      adjacent.set(id, group);
    }
  }
  const ring = Array.from(adjacent, ([id, group]) => {
    const v = headIndex(toothUV, id * 2 + 1);
    return {
      start: id * 3,
      blend: smooth((v - 0.3) / 0.1),
      weight: 1 - 0.76 * smooth((v - 0.365) / 0.155),
      neighbors: [...group],
    };
  });
  layers.set(topology, ring);
  return ring;
}

/**
 * Fit the animated tongue and adjoining lining with 22 pressure diffusion passes.
 * @requires npm i @threenative/metahuman
 * @situation keep the animated oral surface inside the lingual corridor during jaw opening and excursions
 * @example const fitted = fitTongue(dentition, topology, oralPositions, rawLower, solvedJaws);
 */
export function fitTongue(
  shape: IDentition,
  topology: IOralTopology,
  points: Float32Array,
  animatedLower: Matrix4,
  [upper, lower]: DentalJawPose,
) {
  if (points.length * 2 !== topology.toothUV.length * 3 || !points.every(Number.isFinite))
    throw new Error("Invalid animated oral positions");
  for (const matrix of [animatedLower, upper, lower]) checkDentalMatrix(matrix);
  const ring = connection(topology);
  const [roof, floor] = corridor(shape);
  const local = animatedLower.clone().invert();
  const toUpper = upper.clone().invert().multiply(lower);
  const centre = new Vector3(0, 1.536, 0.077);
  const top = centre.clone().applyMatrix4(toUpper.clone().invert());
  centre.x = top.x * 0.5;
  const at = new Vector3();
  const point = new Vector3();
  const raw = new Vector3();
  const motion = new Vector3(0, 1.536, 0.111).applyMatrix4(toUpper);
  const slide = Math.hypot(motion.x, Math.max(0, motion.z - 0.111));
  const pressure = smooth((slide - 0.0003) / 0.007);
  const opening = (1 - pressure) * smooth((1.536 - motion.y - 0.003) / 0.01);
  function limit(p: Vector3, band: number) {
    centre.y = p.y;
    top.copy(centre).applyMatrix4(toUpper);
    for (let pass = 0; pass < 4; pass++) {
      at.copy(p).applyMatrix4(toUpper);
      const ratio = Math.max(occupancy(floor, centre, p, false), occupancy(roof, top, at, true));
      const edge = ratio - (1 - band);
      if (edge <= 0 || (pass > 0 && ratio <= 1)) break;
      p.lerp(centre, 1 - (1 - band + (band * edge) / (band + edge)) / ratio);
    }
  }
  let src = points.slice();
  let dst = points.slice();
  for (const { start, blend } of ring) {
    if (!blend) continue;
    raw.fromArray(points, start);
    point.copy(raw).applyMatrix4(local);
    limit(point, 0.14);
    point
      .applyMatrix4(lower)
      .lerp(raw, 1 - blend)
      .toArray(src, start);
  }
  for (let pass = 0; pass < 22; pass++) {
    for (const { start, weight, blend, neighbors } of ring) {
      if (!blend || !neighbors.length) continue;
      const amount = 0.65 * (weight + pressure * (1 - weight)) * (1 - 0.28 * opening) * blend;
      for (let axis = 0; axis < 3; axis++) {
        let sum = 0;
        for (const j of neighbors) sum += headIndex(src, j + axis);
        dst[start + axis] =
          headIndex(src, start + axis) * (1 - amount) + (sum * amount) / neighbors.length;
      }
    }
    [src, dst] = [dst, src];
  }

  const inverse = lower.clone().invert();
  for (const { start, blend } of ring) {
    if (!blend) continue;
    point.fromArray(src, start).applyMatrix4(inverse);
    const height = smooth((point.y - 1.51) / 0.015);
    point.x =
      centre.x +
      (point.x - centre.x) * (1 + (0.05 + 0.125 * height) * (1 - pressure) * (1 - 0.58 * opening));
    point.z += (0.00155 + 0.00033 * height) * (1 - pressure);
    point.y -= 0.0007 * (1 - pressure);
    const back = 1 - smooth((point.z - 0.068) / 0.034);
    const flank = (point.x - centre.x) / 0.016;
    point.y += opening * back * (0.00046 - 0.00375 * flank * flank);
    limit(point, 0.1);
    point
      .applyMatrix4(lower)
      .lerp(raw.fromArray(points, start), 1 - blend)
      .toArray(src, start);
  }
  return src;
}
