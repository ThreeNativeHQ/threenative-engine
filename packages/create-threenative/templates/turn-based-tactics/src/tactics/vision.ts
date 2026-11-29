// Sight. A unit sees another by tracing three rays from its eye to points down the other's body;
// walls and low cover block the rays, so cover works by geometry and a crouched unit hides behind
// a wall a standing one only half hides behind. Reference: `view-range-cone`, `line-of-sight`.
import { BOXES, cellX, cellZ } from "../level.js";
import {
  BODY_BOTTOM,
  EXPOSURE_BY_RAYS,
  HEAD_CROUCH,
  HEAD_STAND,
  ORIGIN_HEIGHT,
  RAY_SIDE,
  SPOT_DISTANCE,
  UNITS,
  VIEW_DOT,
} from "./rules.js";

export type Team = "squad" | "hostile";
export type Stance = "stand" | "crouch";

/** What sight needs to know about a unit: where it stands, how, and which way it faces. */
export interface IBody {
  readonly col: number;
  readonly row: number;
  readonly dir: number;
  readonly stance: Stance;
  readonly team: Team;
}

/** Eight facings: column step, row step. Direction 0 faces +z (south), then clockwise seen from above. */
export const DIRS: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 1],
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, -1],
  [-1, 0],
  [-1, 1],
];

/** three.js yaw of a facing (0 faces +z). */
export function yawOf(dir: number): number {
  const [dc, dr] = DIRS[dir] ?? [0, 1];
  return Math.atan2(dc, dr);
}

/** The facing nearest a bearing, so a turn toward a cell lands on one of the eight. */
export function dirToward(fromCol: number, fromRow: number, col: number, row: number): number {
  const angle = Math.atan2(col - fromCol, row - fromRow);
  return (((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8) as number;
}

export function headOffset(stance: Stance): number {
  return (stance === "stand" ? HEAD_STAND : HEAD_CROUCH) * UNITS;
}

/** Height of the top of a unit above the floor, metres. */
export function topOf(stance: Stance): number {
  return ORIGIN_HEIGHT + headOffset(stance);
}

/** Height of the lowest point of a unit above the floor, metres. */
export const FEET = ORIGIN_HEIGHT + BODY_BOTTOM * UNITS;

/**
 * Distance along a ray to the first blocking box, or Infinity. Direction need not be a unit vector;
 * the distance is in the same parameter as its length.
 */
export function rayBoxes(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxT: number,
): { readonly t: number; readonly kind: "wall" | "cover" | undefined } {
  let best = maxT;
  let kind: "wall" | "cover" | undefined;
  for (const box of BOXES) {
    let near = 0;
    let far = best;
    const slabs: readonly [number, number, number, number][] = [
      [ox, dx, box.x0, box.x1],
      [oy, dy, 0, box.height],
      [oz, dz, box.z0, box.z1],
    ];
    let miss = false;
    for (const [o, d, lo, hi] of slabs) {
      if (Math.abs(d) < 1e-12) {
        if (o < lo || o > hi) miss = true;
        continue;
      }
      let t0 = (lo - o) / d;
      let t1 = (hi - o) / d;
      if (t0 > t1) [t0, t1] = [t1, t0];
      near = Math.max(near, t0);
      far = Math.min(far, t1);
      if (near > far) miss = true;
    }
    if (miss) continue;
    best = near;
    kind = box.kind;
  }
  return { kind, t: kind === undefined ? Number.POSITIVE_INFINITY : best };
}

/** The three body points a viewer tests on a target, in world metres. Reference: `line-of-sight`. */
function bodyPoints(viewer: IBody, target: IBody): readonly (readonly [number, number, number])[] {
  const vx = cellX(viewer.col);
  const vz = cellZ(viewer.row);
  const tx = cellX(target.col);
  const tz = cellZ(target.row);
  const length = Math.hypot(tx - vx, tz - vz) || 1;
  // Unit vector across the line of sight on the floor plane.
  const sx = -(tz - vz) / length;
  const sz = (tx - vx) / length;
  const head = target.stance === "stand" ? HEAD_STAND : HEAD_CROUCH - 2;
  const step = (BODY_BOTTOM - head) / 2;
  return [-1, 0, 1].map((side, index) => {
    const lift = (head + step * index) * UNITS;
    const across = side * RAY_SIDE * UNITS;
    return [tx + sx * across, ORIGIN_HEIGHT + lift, tz + sz * across] as const;
  });
}

/** The three body rays from the viewer's eye: the point each one tests and whether it arrives. */
export function bodyRays(
  viewer: IBody,
  target: IBody,
): readonly { readonly clear: boolean; readonly point: readonly [number, number, number] }[] {
  const ox = cellX(viewer.col);
  const oy = ORIGIN_HEIGHT + headOffset(viewer.stance);
  const oz = cellZ(viewer.row);
  return bodyPoints(viewer, target).map((point) => ({
    clear: rayBoxes(ox, oy, oz, point[0] - ox, point[1] - oy, point[2] - oz, 1).t >= 1 - 1e-6,
    point,
  }));
}

/**
 * How much of the target the viewer can see through the walls and cover between them: the share of
 * three rays that arrive. 0 hidden, 0.1 one ray (a head over a low wall), 0.5 two, 1 all three.
 * Facing is not part of it; `canSee` adds the view cone.
 */
export function exposure(viewer: IBody, target: IBody): number {
  return EXPOSURE_BY_RAYS[bodyRays(viewer, target).filter((ray) => ray.clear).length] ?? 0;
}

/** Inside the viewer's 120 degree forward cone, measured on the floor plane. */
export function inCone(viewer: IBody, target: IBody): boolean {
  const dx = cellX(target.col) - cellX(viewer.col);
  const dz = cellZ(target.row) - cellZ(viewer.row);
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return true;
  const [fc, fr] = DIRS[viewer.dir] ?? [0, 1];
  const facing = Math.hypot(fc, fr);
  return (dx * fc + dz * fr) / (length * facing) >= VIEW_DOT - 1e-6;
}

/** Metres between two cells' centres. */
export function distance(a: IBody, b: IBody): number {
  return Math.hypot(cellX(a.col) - cellX(b.col), cellZ(a.row) - cellZ(b.row));
}

/**
 * Whether the viewer can see the target now: team mates always, otherwise within the spot distance,
 * inside the forward cone, and with at least one clear ray. Turning therefore changes who is seen.
 */
export function canSee(viewer: IBody, target: IBody): number {
  if (viewer.team === target.team) return 1;
  if (distance(viewer, target) > SPOT_DISTANCE) return 0;
  if (!inCone(viewer, target)) return 0;
  return exposure(viewer, target);
}
