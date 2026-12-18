import { Matrix4, Vector3 } from "three";
import { headIndex } from "../indexed.js";
import { checkDentalMatrix } from "./dental-identity.js";
import type { IDentalArch, IDentalCrown, IDentition } from "./types.js";

// In the bite plane the height difference of two triangles is affine.
// Its maximum over their common footprint is at a contained vertex or an
// edge crossing. Sampling just the centre of a cell can miss thin cusps.
function inside(
  p: Float64Array,
  i: number,
  a: number,
  b: number,
  c: number,
  sign: number,
  best: number,
) {
  const dx = headIndex(p, b) - headIndex(p, a);
  const dz = headIndex(p, b + 2) - headIndex(p, a + 2);
  const ex = headIndex(p, c) - headIndex(p, a);
  const ez = headIndex(p, c + 2) - headIndex(p, a + 2);
  const x = headIndex(p, i) - headIndex(p, a);
  const z = headIndex(p, i + 2) - headIndex(p, a + 2);
  const u = (x * ez - z * ex) * sign;
  const v = (z * dx - x * dz) * sign;
  if (u < 0 || v < 0) return best;
  const d = (dx * ez - dz * ex) * sign;
  if (u + v > d) return best;
  const y =
    headIndex(p, a + 1) +
    (u * (headIndex(p, b + 1) - headIndex(p, a + 1)) +
      v * (headIndex(p, c + 1) - headIndex(p, a + 1))) /
      d;
  return Math.max(best, (headIndex(p, i + 1) - y) * sign);
}
function crossing(p: Float64Array, a: number, b: number, i: number, j: number, best: number) {
  const ax = headIndex(p, a);
  const az = headIndex(p, a + 2);
  const dx = headIndex(p, b) - ax;
  const dz = headIndex(p, b + 2) - az;
  const ix = headIndex(p, i);
  const iz = headIndex(p, i + 2);
  const ex = headIndex(p, j) - ix;
  const ez = headIndex(p, j + 2) - iz;
  const det = ex * dz - ez * dx;
  if (Math.abs(det) < 1e-20) return best;
  const t = ((ax - ix) * dz - (az - iz) * dx) / det;
  if (t < 0 || t > 1) return best;
  const u = ((ax - ix) * ez - (az - iz) * ex) / det;
  if (u < 0 || u > 1) return best;
  const high = headIndex(p, a + 1) + u * (headIndex(p, b + 1) - headIndex(p, a + 1));
  const low = headIndex(p, i + 1) + t * (headIndex(p, j + 1) - headIndex(p, i + 1));
  return Math.max(best, low - high);
}
function overlap(
  p: Float64Array,
  a: number,
  b: number,
  c: number,
  i: number,
  j: number,
  k: number,
  previous: number,
) {
  let best = inside(p, i, a, b, c, 1, previous);
  best = inside(p, j, a, b, c, 1, best);
  best = inside(p, k, a, b, c, 1, best);
  best = inside(p, a, i, j, k, -1, best);
  best = inside(p, b, i, j, k, -1, best);
  best = inside(p, c, i, j, k, -1, best);
  best = crossing(p, a, b, i, j, best);
  best = crossing(p, a, b, j, k, best);
  best = crossing(p, a, b, k, i, best);
  best = crossing(p, b, c, i, j, best);
  best = crossing(p, b, c, j, k, best);
  best = crossing(p, b, c, k, i, best);
  best = crossing(p, c, a, i, j, best);
  best = crossing(p, c, a, j, k, best);
  return crossing(p, c, a, k, i, best);
}

// Index the lower envelope of the upper crowns and gum. Cells only reject
// distant triangles. Contacts are computed on the original 3D surfaces.
function contactIndex(
  p: Float64Array,
  indices: Uint32Array,
  crowns: readonly IDentalCrown[],
  top: IDentalArch,
  gap: number,
) {
  const side = 128;
  const units = 1250;
  const xCell = (t: number) => Math.max(0, Math.min(side - 1, Math.floor(t * units) + 64));
  const zCell = (t: number) =>
    Math.max(0, Math.min(side - 1, Math.floor((t - 0.092) * units) + 64));
  const grid = new Array<number[] | undefined>(side * side);
  // Lower bounds on the upper surface let an open jaw skip entire
  // regions. Only visit a cell that could improve the current contact.
  const floor = new Float64Array(grid.length).fill(Number.POSITIVE_INFINITY);
  let lowest = Number.POSITIVE_INFINITY;
  const upperEnd = headIndex(crowns, 14).first;
  const bounds = new Float64Array((upperEnd / 3) * 5);
  const seen = new Uint32Array(upperEnd / 3);
  for (let face = 0; face < upperEnd; face += 3) {
    const a = headIndex(indices, face) * 3;
    const b = headIndex(indices, face + 1) * 3;
    const c = headIndex(indices, face + 2) * 3;
    if (a >= top.wall * 3) break;
    const y = Math.min(headIndex(p, a + 1), headIndex(p, b + 1), headIndex(p, c + 1));
    const ax = headIndex(p, a);
    const az = headIndex(p, a + 2);
    const bx = headIndex(p, b);
    const bz = headIndex(p, b + 2);
    const cx = headIndex(p, c);
    const cz = headIndex(p, c + 2);
    if ((bx - ax) * (cz - az) <= (bz - az) * (cx - ax)) continue;
    const x0 = Math.min(ax, bx, cx);
    const x1 = Math.max(ax, bx, cx);
    const z0 = Math.min(az, bz, cz);
    const z1 = Math.max(az, bz, cz);
    lowest = Math.min(lowest, y);
    const id = face / 3;
    const o = id * 5;
    bounds[o] = x0;
    bounds[o + 1] = x1;
    bounds[o + 2] = z0;
    bounds[o + 3] = z1;
    bounds[o + 4] = y;
    const left = xCell(x0);
    const right = xCell(x1);
    const last = zCell(z1);
    for (let z = zCell(z0); z <= last; z++)
      for (let x = left; x <= right; x++) {
        const k = z * side + x;
        floor[k] = Math.min(headIndex(floor, k), y);
        grid[k] ??= [];
        grid[k].push(id);
      }
  }
  function intrusion({ first, last }: Pick<IDentalCrown, "first" | "last">) {
    let best = -gap;
    for (let f = first; f < last; f += 3) {
      const i = headIndex(indices, f) * 3;
      const j = headIndex(indices, f + 1) * 3;
      const k = headIndex(indices, f + 2) * 3;
      const y = Math.max(headIndex(p, i + 1), headIndex(p, j + 1), headIndex(p, k + 1));
      if (y - lowest <= best) continue;
      const xi = headIndex(p, i);
      const zi = headIndex(p, i + 2);
      const xj = headIndex(p, j);
      const zj = headIndex(p, j + 2);
      const xk = headIndex(p, k);
      const zk = headIndex(p, k + 2);
      if ((xj - xi) * (zk - zi) >= (zj - zi) * (xk - xi)) continue;
      const x0 = Math.min(xi, xj, xk);
      const x1 = Math.max(xi, xj, xk);
      const z0 = Math.min(zi, zj, zk);
      const z1 = Math.max(zi, zj, zk);
      const left = xCell(x0);
      const right = xCell(x1);
      const lastRow = zCell(z1);
      for (let z = zCell(z0); z <= lastRow; z++)
        for (let x = left; x <= right; x++) {
          const cell = z * side + x;
          if (y - headIndex(floor, cell) <= best) continue;
          const refs = grid[cell];
          if (!refs) continue;
          for (let n = 0; n < refs.length; n++) {
            const id = headIndex(refs, n);
            const o = id * 5;
            if (y - headIndex(bounds, o + 4) <= best || seen[id] === f + 1) continue;
            seen[id] = f + 1;
            if (
              x0 > headIndex(bounds, o + 1) ||
              x1 < headIndex(bounds, o) ||
              z0 > headIndex(bounds, o + 3) ||
              z1 < headIndex(bounds, o + 2)
            )
              continue;
            const a = id * 3;
            best = overlap(
              p,
              headIndex(indices, a) * 3,
              headIndex(indices, a + 1) * 3,
              headIndex(indices, a + 2) * 3,
              i,
              j,
              k,
              best,
            );
          }
        }
    }
    return best + gap;
  }

  return { intrusion, seen, lowest };
}

export function fitContacts(
  positions: Float64Array,
  indices: Uint32Array,
  crowns: readonly IDentalCrown[],
  relative: readonly number[] | undefined,
  arches: readonly [IDentalArch, IDentalArch],
) {
  const frame = new Matrix4();
  if (relative) frame.fromArray(relative);
  const [top, bottom] = arches;
  const inverse = frame.clone().invert().elements;
  const p = positions.slice(0, bottom.gums * 3);
  const v = new Vector3();
  for (let i = bottom.start * 3; i < p.length; i += 3)
    v.fromArray(p, i).applyMatrix4(frame).toArray(p, i);
  const gap = 0.000105;
  const { intrusion, seen } = contactIndex(p, indices, crowns, top, gap);
  const row = crowns.slice(14);
  // A protruding canine can force its opposite far below its neighbours.
  // Make room on the lingual side before lowering any single crown. Both
  // gum and teeth follow the same smooth deformation field, evaluated in
  // the lower arch's own frame. Recheck clearance on the actual triangles.
  let relief = row.map((c) => intrusion(c));
  for (let pass = 0; pass < 3; pass++) {
    const zones = [];
    for (let i = 3; i <= 10; i++) {
      const excess = headIndex(relief, i) - 0.00245;
      if (excess <= 0) continue;
      const o = headIndex(row, i).start * 3;
      const x = headIndex(positions, o);
      const z = headIndex(positions, o + 2);
      const nx = x * 1.16;
      const nz = Math.max(0.004, z - 0.092);
      const scale = (0.00105 * Math.tanh(excess / 0.0021)) / Math.hypot(nx, nz);
      zones.push({ x, z, dx: scale * nx, dz: scale * nz });
    }
    if (!zones.length) break;
    for (let i = bottom.start * 3; i < bottom.wall * 3; i += 3) {
      const x = headIndex(positions, i);
      const z = headIndex(positions, i + 2);
      let dx = 0;
      let dz = 0;
      let total = 0;
      for (const zone of zones) {
        const weight = Math.exp(-((x - zone.x) ** 2 + (z - zone.z) ** 2) / 0.000119);
        dx += weight * zone.dx;
        dz += weight * zone.dz;
        total += weight;
      }
      positions[i] = headIndex(positions, i) - dx / Math.max(1, total);
      positions[i + 2] = headIndex(positions, i + 2) - dz / Math.max(1, total);
      if (i < bottom.gums * 3) v.fromArray(positions, i).applyMatrix4(frame).toArray(p, i);
    }
    seen.fill(0);
    relief = row.map((c) => intrusion(c));
  }
  for (let i = 0; i < row.length; i++) {
    const move = headIndex(relief, i);
    if (move === 0) continue;
    const { start, end } = headIndex(row, i);
    for (let j = start * 3; j < end * 3; j += 3) {
      positions[j] = headIndex(positions, j) - headIndex(inverse, 4) * move;
      positions[j + 1] = headIndex(positions, j + 1) - headIndex(inverse, 5) * move;
      positions[j + 2] = headIndex(positions, j + 2) - headIndex(inverse, 6) * move;
    }
  }
  return relief;
}

// Sliding the lower jaw across or in front of the upper teeth can close
// the rest-pose clearance. Keep the entire moving arch rigid as it slides.
const sliding = new WeakMap<
  IDentition,
  ReturnType<typeof contactIndex> & { p: Float64Array; range: Pick<IDentalCrown, "first" | "last"> }
>();
const slidingGap = 0.000035;
/**
 * Measure the required downward clearance of the moving lower arch in upper-jaw metres.
 * @requires npm i @threenative/metahuman
 * @situation correct a lateral or forward jaw excursion before posing its rigid crown mesh
 * @example const metres = slidingContact(dentition, lowerInUpperSpace);
 */
export function slidingContact(shape: IDentition, relative: Matrix4) {
  checkDentalMatrix(relative);
  const { positions, indices, crowns, arches } = shape;
  const [top, bottom] = arches;
  let state = sliding.get(shape);
  if (!state) {
    const p = new Float64Array(positions);
    const index = contactIndex(p, indices, crowns, top, slidingGap);
    state = { ...index, p, range: { first: headIndex(crowns, 14).first, last: indices.length } };
    sliding.set(shape, state);
  }
  const { p, range, seen, intrusion, lowest } = state;
  const point = new Vector3();
  let highest = Number.NEGATIVE_INFINITY;
  for (let i = bottom.start * 3; i < bottom.wall * 3; i += 3) {
    point.fromArray(positions, i).applyMatrix4(relative).toArray(p, i);
    highest = Math.max(highest, point.y);
  }
  if (highest - lowest <= -slidingGap) return 0;
  seen.fill(0);
  return intrusion(range);
}
