import { Matrix4 } from "three";
import { N, stride } from "./curves.js";
import type { IHairHit } from "./lock-picker.js";
import type { IFiberProjection, IHairEdit } from "./types.js";

export interface IShapeHit
  extends Pick<IHairHit, "id" | "fiber" | "x" | "y" | "depth" | "station" | "segment" | "weight"> {}

export interface IShapeProjection
  extends Pick<IFiberProjection, "points" | "perspective" | "fibers" | "w" | "h"> {}

interface IPathPoint {
  x: number;
  y: number;
  distance: number;
  depth: number;
  station: number;
}

function append(path: IPathPoint[], x: number, y: number, depth: number, station: number): void {
  const p = path.at(-1);
  const distance = p ? p.distance + Math.hypot(x - p.x, y - p.y) : 0;
  path.push({ x, y, distance, depth, station });
}

// Points are equally far along the drawn and original paths, regardless of
// pointer speed or spacing between knots. Retain the original depth.
function sample(path: IPathPoint[], distance: number): IPathPoint {
  let a = 0;
  let b = path.length - 1;
  if (distance >= (path[b] as IPathPoint).distance) return path[b] as IPathPoint;
  while (b - a > 1) {
    const mid = (a + b) >> 1;
    if ((path[mid] as IPathPoint).distance <= distance) a = mid;
    else b = mid;
  }
  const p = path[a] as IPathPoint;
  const q = path[b] as IPathPoint;
  const t = (distance - p.distance) / (q.distance - p.distance);
  return { ...p, x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
}

// Trace the visible follower. Scissors redistribute points over the retained
// prefix while preserving each original integer station.
function suffix({ points, fibers, perspective }: IShapeProjection, hit: IShapeHit): IPathPoint[] {
  const path: IPathPoint[] = [];
  const start = hit.fiber * N;
  append(path, hit.x, hit.y, hit.depth, hit.station);
  for (let j = hit.segment + 1; j < N; j += 1) {
    const k = start + j;
    const i = k * 3;
    const station = fibers.times?.[k] ?? j;
    if (station <= hit.station) continue;
    if (perspective && (points[i + 2] ?? 0) <= 0) break;
    append(path, points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0, station);
  }
  return path;
}

// Freeze the camera basis and hit data once per stroke. Inverting the whole
// skull transform includes the actor's scale as well as its orientation.
export function shapeStroke(
  projection: IShapeProjection,
  hits: readonly IShapeHit[],
  camera: { matrixWorld: Matrix4; projectionMatrix: Matrix4 },
  root: { matrixWorld: Matrix4 },
): (points: readonly { x: number; y: number }[]) => IHairEdit | undefined {
  const local = new Matrix4().copy(root.matrixWorld).invert().multiply(camera.matrixWorld).elements;
  const m = camera.projectionMatrix.elements.slice();
  const { w, h } = projection;
  const sx = 2 / ((m[0] as number) * w);
  const sy = -2 / ((m[5] as number) * h);
  const locks = hits.map((hit) => ({ hit, path: suffix(projection, hit) }));
  return (points) => {
    // Pen jitter can accumulate arc length while staying inside a click.
    const first = points[0];
    if (!first || !points.some((p) => Math.hypot(p.x - first.x, p.y - first.y) >= 3))
      return undefined;
    const trace: IPathPoint[] = [];
    const changes: [number, number[]][] = [];
    for (const p of points) append(trace, p.x, p.y, 0, 0);
    const drawn = (trace.at(-1) as IPathPoint).distance;
    for (const { hit, path } of locks) {
      const end = path.at(-1) as IPathPoint;
      const length = end.distance;
      const tip = Math.ceil(end.station);
      if (!tip) continue;
      const endOnly = length < 3 || tip - hit.station <= 1;
      const start = endOnly ? Math.max(1, tip - 2) : Math.floor(hit.station) + 1;
      const raw = new Float64Array(stride);
      let index = 0;
      for (let j = start; j <= tip; j += 1) {
        while (index + 1 < path.length && (path[index] as IPathPoint).station < j) index += 1;
        const p = path[index] as IPathPoint;
        // Carry the untouched tail from the last traced point. Continuing
        // beyond the old tip lengthens the stroke. At the very tip, feather
        // the pull across its last knots to avoid a sharp hinge.
        const origin = endOnly || p.distance > drawn ? sample(path, drawn) : p;
        const target = endOnly
          ? (trace.at(-1) as IPathPoint)
          : sample(trace, p.distance * Math.max(1, drawn / length));
        const w = endOnly ? (j - start + 1) / (tip - start + 1) : 1;
        const scale = hit.weight * w * ((m[15] as number) - p.depth * (m[11] as number));
        const dx = (target.x - first.x - origin.x + hit.x) * sx * scale;
        const dy = (target.y - first.y - origin.y + hit.y) * sy * scale;
        for (let d = 0; d < 3; d += 1)
          raw[3 * j + d] = (local[d] as number) * dx + (local[d + 4] as number) * dy;
      }
      // Smooth the displacement, leaving the authored wave intact on a
      // retraced stroke. Keep the drawn tip and the unedited prefix fixed.
      for (let pass = 0; pass < 2; pass += 1) {
        const input = raw.slice();
        for (let k = start * 3; k < tip * 3; k += 1)
          raw[k] =
            (raw[k] ?? 0) +
            0.21 * ((input[k - 3] ?? 0) + (input[k + 3] ?? 0) - 2 * (input[k] ?? 0));
      }
      // A cut between knots displays a blend of two guide displacements.
      // Split its residual between the two by the least-squares solution,
      // leaving an anchored lower knot fixed even on a very short cut.
      if (end.station !== tip) {
        const b = end.station - (tip - 1);
        const a = start < tip ? 1 - b : 0;
        for (let k = 3 * tip; k < 3 * tip + 3; k += 1) {
          const correction = ((1 - b) * ((raw[k] ?? 0) - (raw[k - 3] ?? 0))) / (a * a + b * b);
          raw[k - 3] = (raw[k - 3] ?? 0) + a * correction;
          raw[k] = (raw[k] ?? 0) + b * correction;
        }
      }
      let maximum = 0;
      for (let k = start * 3; k <= tip * 3; k += 3)
        maximum = Math.max(maximum, Math.hypot(raw[k] ?? 0, raw[k + 1] ?? 0, raw[k + 2] ?? 0));
      if (!Number.isFinite(maximum) || maximum < 0.000005) continue;
      const gain = 1e5 * Math.min(1, 0.18 / maximum);
      const shift = [start];
      for (let j = start; j < N; j += 1)
        for (let d = 0; d < 3; d += 1)
          shift.push(Math.round((raw[3 * Math.min(j, tip) + d] ?? 0) * gain) || 0);
      if (shift.some((v, i) => i && v)) changes.push([hit.id, shift]);
    }
    if (changes.length) return { op: "Shape", hits: changes };
    return undefined;
  };
}

// These edits run before or after positional brushes in style() and children().
// They can stay in place when a new trace updates an earlier guide table.
const independent = new Set(["Tint", "Untint", "Refine", "Scissors", "Pin", "Cut", "Grow"]);

// Compact additive traces without crossing a positional brush like Smooth.
// Each stroke still gets its own editor checkpoint for undo.
export function commitShape(groom: { edits: IHairEdit[] }, stroke: IHairEdit): void {
  let index = groom.edits.length - 1;
  while (index >= 0) {
    const edit = groom.edits[index];
    if (!edit || !independent.has(edit.op)) break;
    index -= 1;
  }
  const last = groom.edits[index];
  if (last?.op !== "Shape") {
    groom.edits.push(stroke);
    return;
  }
  const changes = new Map<number, number[]>((last.hits as [number, number[]][] | undefined) ?? []);
  for (const [id, path] of (stroke.hits as [number, number[]][]) ?? []) {
    const old = changes.get(id);
    if (!old) {
      changes.set(id, path);
      continue;
    }
    const sum = [Math.min(old[0] as number, path[0] as number)];
    for (let j = 3 * (sum[0] as number); j < stride; j += 1) {
      const value =
        (j < (old[0] as number) * 3 ? 0 : (old[1 + j - (old[0] as number) * 3] as number)) +
        (j < (path[0] as number) * 3 ? 0 : (path[1 + j - (path[0] as number) * 3] as number));
      if (Math.abs(value) > 50000) {
        groom.edits.push(stroke);
        return;
      }
      sum.push(value);
    }
    if (sum.some((v, i) => i && v)) changes.set(id, sum);
    else changes.delete(id);
  }
  if (changes.size) groom.edits[index] = { op: "Shape", hits: [...changes] };
  else groom.edits.splice(index, 1);
}
