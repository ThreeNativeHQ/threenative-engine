/**
 * Pure math for the cloth bake scene (PRD-1016 Phase 3, AC-2): the pullover and pleated skirt cuts
 * as welded single-wall sheets, the two capsules each wearer is made of, the wearer frame recovered
 * from a solved key's pinned vertices, and the wearer contact audit that `bakeClothMotion` runs at
 * every stored key.
 *
 * The capsules are the ones the skinned `SoftBody3D` solver collides with, so the audit measures the
 * solver's own obstacle, exactly: the signed vertex gap, and every cloth triangle whose edges or face
 * pass inside a capsule (the triangle-to-axis distance is below the radius) while not lying wholly
 * inside it. The offline CLI runs the same gate against an arbitrary wearer mesh with the C++/CUDA
 * BVH.
 */
import {
  type IPleatItem,
  applyKnifePleats,
  bakeTailoredGarment,
  pleatedMesh,
} from "@threenative/metahuman/clothing";
import { Box3, Ray, Triangle, Vector3 } from "three";

type V3 = readonly [number, number, number];

/** A wearer capsule in garment-cut space: the axis segment and its radius. */
export interface IWearerCapsule {
  start: V3;
  end: V3;
  radius: number;
}

export interface IClothCut {
  positions: Float32Array;
  triangles: Uint32Array;
  /** Vertex indices that follow the wearer; the rest is cloth. */
  pinned: number[];
  capsules: IWearerCapsule[];
}

/** Shell vertices at and above this height follow the wearer; below it the hem is cloth. */
const PULLOVER_PIN_Y = 1.2;
/** Rest clearance between the cut and its wearer capsules (above the solver's 1 cm thickness). */
const CLEARANCE = 0.015;
/** Touching is contact: a crossing must reach this far inside the capsule. */
const TOUCH = 1e-6;

const scratch = {
  a: new Vector3(),
  b: new Vector3(),
  c: new Vector3(),
  d1: new Vector3(),
  d2: new Vector3(),
  r: new Vector3(),
  hit: new Vector3(),
  ray: new Ray(),
  triangle: new Triangle(),
};

/** Distance between segments p1-q1 and p2-q2 (Ericson, Real-Time Collision Detection 5.1.9). */
function segmentDistance(p1: Vector3, q1: Vector3, p2: Vector3, q2: Vector3): number {
  const { d1, d2, r, a: c1, b: c2 } = scratch;
  d1.subVectors(q1, p1);
  d2.subVectors(q2, p2);
  r.subVectors(p1, p2);
  const a = d1.lengthSq();
  const e = d2.lengthSq();
  const f = d2.dot(r);
  let s = 0;
  let t = 0;
  if (a <= 1e-18 && e <= 1e-18) return r.length();
  if (a <= 1e-18) t = Math.min(Math.max(f / e, 0), 1);
  else {
    const c = d1.dot(r);
    if (e <= 1e-18) s = Math.min(Math.max(-c / a, 0), 1);
    else {
      const b = d1.dot(d2);
      const denom = a * e - b * b;
      s = denom > 1e-18 ? Math.min(Math.max((b * f - c * e) / denom, 0), 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = Math.min(Math.max(-c / a, 0), 1);
      } else if (t > 1) {
        t = 1;
        s = Math.min(Math.max((b - c) / a, 0), 1);
      }
    }
  }
  c1.copy(p1).addScaledVector(d1, s);
  c2.copy(p2).addScaledVector(d2, t);
  return c1.distanceTo(c2);
}

/** Distance from point p to segment s-e. */
function pointDistance(p: Vector3, s: Vector3, e: Vector3): number {
  const { d1, r } = scratch;
  d1.subVectors(e, s);
  const length = d1.lengthSq();
  const t = length > 0 ? Math.min(Math.max(r.subVectors(p, s).dot(d1) / length, 0), 1) : 0;
  return r.copy(s).addScaledVector(d1, t).distanceTo(p);
}

/** Distance from triangle (a, b, c) to segment s-e: zero when the segment pierces the face. */
function triangleDistance(a: Vector3, b: Vector3, c: Vector3, s: Vector3, e: Vector3): number {
  const { ray, hit, triangle, d2 } = scratch;
  const length = d2.subVectors(e, s).length();
  if (length > 0) {
    ray.set(s, d2.divideScalar(length));
    if (ray.intersectTriangle(a, b, c, false, hit) !== null && hit.distanceTo(s) <= length)
      return 0;
  }
  triangle.set(a, b, c);
  return Math.min(
    segmentDistance(a, b, s, e),
    segmentDistance(b, c, s, e),
    segmentDistance(c, a, s, e),
    triangle.closestPointToPoint(s, hit).distanceTo(s),
    triangle.closestPointToPoint(e, hit).distanceTo(e),
  );
}

/**
 * Wearer contact for one cloth key: the smallest signed vertex gap to the capsules, and the number
 * of cloth triangles that pass through a capsule without lying wholly inside it.
 */
export function capsuleContact(
  positions: Float32Array,
  triangles: Uint32Array,
  capsules: readonly IWearerCapsule[],
): { minGap: number; crossings: number } {
  const axes = capsules.map(({ start, end, radius }) => ({
    s: new Vector3(...start),
    e: new Vector3(...end),
    radius,
    bounds: new Box3(new Vector3(...start), new Vector3(...start))
      .expandByPoint(new Vector3(...end))
      .expandByScalar(radius),
  }));
  const p = new Vector3();
  const gap = new Float64Array(positions.length / 3);
  let minGap = Number.POSITIVE_INFINITY;
  for (let i = 0; i < gap.length; i++) {
    p.fromArray(positions, i * 3);
    let g = Number.POSITIVE_INFINITY;
    for (const axis of axes) g = Math.min(g, pointDistance(p, axis.s, axis.e) - axis.radius);
    gap[i] = g;
    minGap = Math.min(minGap, g);
  }
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const bounds = new Box3();
  let crossings = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const ia = triangles[t] as number;
    const ib = triangles[t + 1] as number;
    const ic = triangles[t + 2] as number;
    // A triangle wholly inside is already a negative gap, not a surface crossing.
    if (Math.max(gap[ia] as number, gap[ib] as number, gap[ic] as number) < -TOUCH) continue;
    a.fromArray(positions, ia * 3);
    b.fromArray(positions, ib * 3);
    c.fromArray(positions, ic * 3);
    bounds.setFromPoints([a, b, c]);
    for (const axis of axes) {
      if (!bounds.intersectsBox(axis.bounds)) continue;
      if (triangleDistance(a, b, c, axis.s, axis.e) < axis.radius - TOUCH) {
        crossings++;
        break;
      }
    }
  }
  return { minGap, crossings };
}

/**
 * Express a solved world-space key in the wearer's frame. The wearer turns about the vertical axis
 * and translates, so the frame is the closed-form 2D Procrustes fit of the pinned vertices to their
 * cut positions; `pinError` is the largest residual, zero when the pins rode the wearer rigidly.
 */
export function toWearer(
  rest: Float32Array,
  world: Float32Array,
  pinned: readonly number[],
): { positions: Float32Array; pinError: number } {
  const restCentre = new Vector3();
  const worldCentre = new Vector3();
  const p = new Vector3();
  for (const i of pinned) {
    restCentre.add(p.fromArray(rest, i * 3));
    worldCentre.add(p.fromArray(world, i * 3));
  }
  restCentre.divideScalar(pinned.length);
  worldCentre.divideScalar(pinned.length);
  let dot = 0;
  let cross = 0;
  for (const i of pinned) {
    const rx = (rest[i * 3] as number) - restCentre.x;
    const rz = (rest[i * 3 + 2] as number) - restCentre.z;
    const wx = (world[i * 3] as number) - worldCentre.x;
    const wz = (world[i * 3 + 2] as number) - worldCentre.z;
    dot += rx * wx + rz * wz;
    cross += rz * wx - rx * wz;
  }
  // Rotation about +y by `yaw` maps (x, z) to (x cos + z sin, -x sin + z cos).
  const yaw = Math.atan2(cross, dot);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const positions = new Float32Array(world.length);
  for (let i = 0; i < world.length; i += 3) {
    const x = (world[i] as number) - worldCentre.x;
    const z = (world[i + 2] as number) - worldCentre.z;
    positions[i] = restCentre.x + x * cos - z * sin;
    positions[i + 1] = (world[i + 1] as number) - worldCentre.y + restCentre.y;
    positions[i + 2] = restCentre.z + x * sin + z * cos;
  }
  let pinError = 0;
  for (const i of pinned)
    pinError = Math.max(
      pinError,
      p.fromArray(positions, i * 3).distanceTo(scratch.c.fromArray(rest, i * 3)),
    );
  return { positions, pinError };
}

/** Weld exact duplicate positions and drop degenerate triangles, keeping first-seen order. */
function weld(
  positions: ArrayLike<number>,
  triangles: ArrayLike<number>,
  pinned: Iterable<number>,
) {
  const ids = new Map<string, number>();
  const remap = new Uint32Array(positions.length / 3);
  const unique: number[] = [];
  const p = new Vector3();
  for (let i = 0; i < remap.length; i++) {
    p.fromArray(positions, i * 3);
    const key = `${p.x},${p.y},${p.z}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = ids.size;
      ids.set(key, id);
      unique.push(p.x, p.y, p.z);
    }
    remap[i] = id;
  }
  const welded = Float32Array.from(unique);
  const faces: number[] = [];
  const triangle = new Triangle();
  for (let t = 0; t < triangles.length; t += 3) {
    const a = remap[triangles[t] as number] as number;
    const b = remap[triangles[t + 1] as number] as number;
    const c = remap[triangles[t + 2] as number] as number;
    triangle.a.fromArray(welded, a * 3);
    triangle.b.fromArray(welded, b * 3);
    triangle.c.fromArray(welded, c * 3);
    if (triangle.getArea() > 5e-11) faces.push(a, b, c);
  }
  return {
    positions: welded,
    triangles: Uint32Array.from(faces),
    pinned: [...new Set(Array.from(pinned, (i) => remap[i] as number))],
  };
}

/** Vertex bounds of the cut, optionally only of vertices with `bottom <= y <= top`. */
function bounds(
  positions: Float32Array,
  bottom = Number.NEGATIVE_INFINITY,
  top = Number.POSITIVE_INFINITY,
): Box3 {
  const box = new Box3();
  const p = new Vector3();
  for (let i = 0; i < positions.length; i += 3) {
    p.fromArray(positions, i);
    if (p.y >= bottom && p.y <= top) box.expandByPoint(p);
  }
  return box;
}

/**
 * Two vertical capsules side by side over `[bottom, top]` (caps included), centred on the cut, as
 * wide as the rest cut allows with `CLEARANCE` to every vertex.
 */
function wearerCapsules(positions: Float32Array, bottom: number, top: number): IWearerCapsule[] {
  const centre = bounds(positions, bottom, top).getCenter(new Vector3());
  let best: IWearerCapsule[] | undefined;
  let bestScore = 0;
  const p = new Vector3();
  const s = new Vector3();
  const e = new Vector3();
  for (let radius = 0.04; radius <= 0.2; radius += 0.0025)
    for (let offset = 0; offset <= 0.15; offset += 0.0025) {
      const score = radius * (radius + offset);
      if (score <= bestScore) continue;
      const capsules = [-offset, offset].map(
        (x): IWearerCapsule => ({
          start: [centre.x + x, bottom + radius, centre.z],
          end: [centre.x + x, top - radius, centre.z],
          radius,
        }),
      );
      let clear = top - bottom > 2 * radius;
      for (let i = 0; i < positions.length && clear; i += 3) {
        p.fromArray(positions, i);
        for (const capsule of capsules)
          clear &&=
            pointDistance(p, s.set(...capsule.start), e.set(...capsule.end)) - radius >= CLEARANCE;
      }
      if (clear) {
        best = capsules;
        bestScore = score;
      }
    }
  if (best) return best;
  throw new Error("CLOTH_BAKE_NO_WEARER_CAPSULES");
}

/** The tailored `knitCrew` pullover's outer walls: sleeves, collar, cuffs and yoke pinned. */
function pulloverCut(): IClothCut {
  const positions: number[] = [];
  const triangles: number[] = [];
  const pinned: number[] = [];
  const p = new Vector3();
  for (const part of bakeTailoredGarment("knitCrew").parts) {
    const layer = part.wallVertices ?? part.positions.length / 3;
    const centre = bounds(part.positions).getCenter(new Vector3());
    const mean = (from: number) => {
      let sum = 0;
      for (let i = from; i < from + layer; i++)
        sum += p.fromArray(part.positions, i * 3).distanceTo(centre);
      return sum / layer;
    };
    // A tailored part is a thick tube: two walls of `layer` vertices. The cloth is the outer one.
    const from = part.positions.length / 3 > layer && mean(layer) > mean(0) ? layer : 0;
    const base = positions.length / 3;
    for (let i = from; i < from + layer; i++) {
      p.fromArray(part.positions, i * 3);
      positions.push(p.x, p.y, p.z);
      if (part.slot !== "shell" || p.y >= PULLOVER_PIN_Y) pinned.push(base + i - from);
    }
    for (let t = 0; t < part.triangles.length; t += 3) {
      const face = Array.from(part.triangles.subarray(t, t + 3), (index) => index - from);
      if (face.every((index) => index >= 0 && index < layer))
        triangles.push(...face.map((index) => index + base));
    }
  }
  const cut = weld(positions, triangles, pinned);
  const bottom = bounds(cut.positions).min.y;
  return { ...cut, capsules: wearerCapsules(cut.positions, bottom - 0.12, PULLOVER_PIN_Y) };
}

/** The knife-pleated skirt, pinned along its waistband. */
function skirtCut(): IClothCut {
  const pattern = applyKnifePleats<IPleatItem>({ type: "skirt" }).pattern;
  if (!pattern) throw new Error("CLOTH_BAKE_NO_PLEATED_CUT");
  const mesh = pleatedMesh(pattern);
  const { min, max } = bounds(mesh.positions);
  const waist: number[] = [...mesh.pins];
  for (let i = 0; i < mesh.positions.length / 3; i++)
    if ((mesh.positions[i * 3 + 1] as number) >= max.y - 0.01) waist.push(i);
  const cut = weld(mesh.positions, mesh.indices, waist);
  return { ...cut, capsules: wearerCapsules(cut.positions, min.y - 0.15, max.y - 0.02) };
}

let cuts: { pullover: IClothCut; skirt: IClothCut } | undefined;

/** Both cuts, built once. */
export function clothCuts(): { pullover: IClothCut; skirt: IClothCut } {
  cuts ??= { pullover: pulloverCut(), skirt: skirtCut() };
  return cuts;
}
