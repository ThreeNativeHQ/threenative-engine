/**
 * Seated-lap pleat laying (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/seated-pleats.js` (MIT): horizontal slices through bent legs
 * include the knees, which would turn a short pattern into a knee-length one. Instead each warp is
 * measured in the neutral cut and laid over the lap by arc length along Catmull-Rom guides, then
 * projected onto the lap constraints in 151 passes (`constrainLap`) while keeping shared seams equal.
 */
import { CatmullRomCurve3, Vector3 } from "three";
import type { ILapState, IPatternMesh } from "./mesh-types.js";
import type { IPatternPanel } from "./pattern.js";

const clamp = (t: number): number => Math.max(0, Math.min(1, t));
const smooth = (t: number): number => clamp(t) ** 2 * (3 - 2 * clamp(t));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const point = (p: Float32Array, k: number): Vector3 => new Vector3().fromArray(p, k * 3);

/** A frame whose joints place the thighs and calves, and whether the pose is seated. */
export interface ISeatedFrame {
  readonly joints?: Float32Array;
  readonly seated?: boolean;
}

/** Body data the lap guide reads: the joint names for the thigh and calf bones. */
export interface ISeatedBody {
  readonly jointNames?: readonly string[];
}

/** Closest-point query surface used by the seated-lap and clearance projections. */
export interface ISurfaceClosest {
  dx: number;
  dy: number;
  dz: number;
  nx: number;
  ny: number;
  nz: number;
  closest(x: number, y: number, z: number, reach?: number): boolean;
}

export interface ISeatPleatsOptions {
  readonly width: number;
  readonly rows: number;
  readonly waist: number;
  readonly at: (y: number, u: number, side: number) => { x: number; z: number };
  readonly size: number;
  readonly depth: number;
  readonly heights: readonly number[];
  readonly panels: readonly IPatternPanel[];
}

type ISeatedMesh = IPatternMesh & { lap?: ILapState };

export function seatPleats(
  mesh: IPatternMesh,
  body: ISeatedBody,
  frame: ISeatedFrame,
  options: ISeatPleatsOptions,
): void {
  const { width, rows, waist, at, size, depth, heights, panels } = options;
  const jointNames = body.jointNames ?? [];
  const bones = ["r", "l"].map((s) =>
    ["thigh", "calf"].map((name) => 3 * jointNames.indexOf(`${name}_${s}`)),
  ) as [number[], number[]];
  const j = frame.joints as Float32Array;
  const [r, l] = bones.map(([i]) => new Vector3().fromArray(j, i as number)) as [Vector3, Vector3];
  const hip = l.lerp(r, 0.5);
  // Fan the lower part of the cut toward the knee centres. The waist
  // stays in its own frame while the lap shifts with the angled thighs.
  const lean =
    bones.reduce(
      (sum, [i, k]) =>
        sum +
        ((j[k as number] as number) - (j[i as number] as number)) /
          Math.max(0.15, (j[(k as number) + 2] as number) - (j[(i as number) + 2] as number)),
      0,
    ) * 0.5;
  const p = mesh.positions;
  const neutral = p.slice();
  const waistEdge = at(waist, 1, 0);
  const span = Math.max(0.85 * size, Math.abs(waistEdge.x - hip.x) / 0.127);
  for (let index = 0; index < mesh.groups.length; index += 1) {
    const back = panels[index]?.placement === "back";
    const base = index * width * rows;
    for (let i = 0; i < width; i += 1) {
      const col = base + i;
      const edge = at(waist, i / (width - 1), Number(back));
      const angle = Math.PI * (i / (width - 1) - 0.5);
      const x = Math.sin(angle);
      const f = Math.cos(angle);
      const side = smooth((Math.abs(x) - 0.61) / 0.39);
      const start = new Vector3(edge.x, waist, edge.z);
      const guide = (guideWidth: number, height: number, length: number): Vector3 => {
        const shift = lean * smooth(length / 0.2);
        return new Vector3(
          hip.x + x * guideWidth * span + shift * length * size,
          hip.y + height * size,
          hip.z + length * size,
        );
      };
      const seam = guide(0.207, -0.075, 0.205);
      const path = back
        ? [
            start,
            guide(0.164, 0.064, -0.113 * f + 0.017),
            guide(0.195, -0.028, -0.121 * f + 0.058),
            guide(0.207, -0.107, -0.088 * f + 0.114).lerp(seam, side * 0.38),
            guide(0.224, -0.115, 0.085).lerp(guide(0.228, -0.135, 0.315), 1 - f),
          ]
        : [
            start,
            guide(0.16, 0.119, 0.142 - 0.104 * (1 - f)),
            guide(0.19, 0.115 - 0.103 * side, 0.224 - 0.131 * (1 - f)),
            guide(0.197, 0.066 - 0.142 * side, 0.304 - 0.099 * (1 - f)).lerp(seam, side * 0.5),
            guide(0.188, 0.035 - 0.038 * f ** 10 - 0.163 * side, 0.467 - 0.15 * (1 - f)),
          ];
      const curve = new CatmullRomCurve3(path);
      curve.arcLengthDivisions = 64;
      const end = curve.getLength();
      const normal = new Vector3(x, back ? 0 : f, back ? -f : 0);
      let distance = 0;
      for (let row = 0; row < rows; row += 1) {
        const id = col + row * width;
        const v = point(neutral, id);
        if (row) distance += v.distanceTo(point(neutral, id - width));
        const pos = curve.getPointAt(Math.min(1, distance / end));
        if (distance > end) pos.y -= distance - end;
        const weight = mesh.grain?.[3 * id + 2] ?? 0;
        pos.addScaledVector(normal, ((heights[i % 5] as number) - 0.4) * depth * 0.55 * weight);
        pos.toArray(p, 3 * id);
      }
    }
  }
  // The guide has a five-degree falling thigh. Seat it in the actual
  // initial pose before body contact, even if playback began mid-lift.
  const lap: ILapState = {
    bones,
    hip,
    lean,
    neutral,
    reference: [-0.09, -0.09],
    size,
    span,
  };
  mesh.lap = lap;
  followLap(mesh as ISeatedMesh & { lap: ILapState }, frame, p);
  lap.reference = thighAngles(bones, j);
}

function thighAngles(bones: readonly (readonly number[])[], j: Float32Array): [number, number] {
  return bones.map((bone) => {
    const a = bone[0] as number;
    const b = bone[1] as number;
    return Math.atan2(
      (j[b + 1] as number) - (j[a + 1] as number),
      (j[b + 2] as number) - (j[a + 2] as number),
    );
  }) as [number, number];
}

/** Follow the thighs' angle change around the hip, so the lap stays seated as the legs move. */
export function followLap(
  mesh: IPatternMesh & { lap: ILapState },
  frame: ISeatedFrame,
  out: Float32Array,
): void {
  const { bones, hip, lean, reference } = mesh.lap;
  const [right, left] = thighAngles(bones, frame.joints as Float32Array).map(
    (v, i) => v - (reference[i] as number),
  ) as [number, number];
  for (let i = 0; i < out.length; i += 3) {
    const z = (out[i + 2] as number) - hip.z;
    const y = (out[i + 1] as number) - hip.y - 0.086;
    const side = smooth(0.5 + ((out[i] as number) - hip.x - z * lean) / 0.205);
    const angle = mix(right, left, side) * smooth((z - 0.06) / 0.17);
    if (!angle) continue;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    out[i + 1] = hip.y + 0.086 + c * y + s * z;
    out[i + 2] = hip.z + c * z - s * y;
  }
}

// Project the initial wrap onto the measured cut. This runs once when a
// cut is made, before the solver receives its initial conditions. Shared seams
// keep distinct UVs but must always have identical spatial coordinates.
export function constrainLap(mesh: IPatternMesh & { lap: ILapState }, tree: ISurfaceClosest): void {
  const p = mesh.positions;
  const r = mesh.lap.neutral;
  const ids = mesh.indices;
  const edges: Array<[number, number, number, number]> = [];
  const fixed = new Set(mesh.pins);
  const seen = new Set<number>();
  for (let k = 0; k < ids.length; k += 3)
    for (let d = 0; d < 3; d += 1) {
      const i = ids[k + d] as number;
      const j = ids[k + ((d + 1) % 3)] as number;
      const key = Math.min(i, j) * 65536 + Math.max(i, j);
      if (seen.has(key) || (fixed.has(i) && fixed.has(j))) continue;
      seen.add(key);
      const a = i * 3;
      const b = j * 3;
      const len = Math.hypot(
        (r[a] as number) - (r[b] as number),
        (r[a + 1] as number) - (r[b + 1] as number),
        (r[a + 2] as number) - (r[b + 2] as number),
      );
      edges.push([a, b, len, fixed.has(i) ? 0 : fixed.has(j) ? 1 : 0.5]);
    }
  const seams = mesh.seams.filter(([, , s]) => s.strength !== 0);
  const { hip, size, span, lean, reference } = mesh.lap;
  const lap: Array<[number, number, number]> = [];
  for (let k = 0; k < p.length; k += 3) {
    // Unloaded pleat ridges settle toward the lap. A slight centre sag
    // between the two supports keeps the hem from hovering above them.
    const z = ((p[k + 2] as number) - hip.z) / size;
    const across = (p[k] as number) - hip.x - z * size * lean;
    const x = Math.abs(across) / span;
    const weight = smooth((z - 0.19) / 0.165) * smooth((0.146 - x) / 0.046);
    if (!weight) continue;
    const top = 0.095 - 0.245 * (z - 0.19) - 0.02 * smooth((0.1 - x) / 0.083);
    const side = smooth(0.5 + across / 0.205);
    const tilt = mix(reference[0] as number, reference[1] as number, side) + 0.09;
    lap.push([k, hip.y + (top + Math.sin(tilt) * z) * size, weight]);
  }
  for (let pass = 0; pass < 151; pass += 1) {
    for (const [k, top, w] of lap)
      p[k + 1] =
        (p[k + 1] as number) +
        (top - (p[k + 1] as number)) * w * ((p[k + 1] as number) > top ? 0.35 : 0.12);
    for (const [a, b, len, weight] of edges) {
      const dx = (p[b] as number) - (p[a] as number);
      const dy = (p[b + 1] as number) - (p[a + 1] as number);
      const dz = (p[b + 2] as number) - (p[a + 2] as number);
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (length < 0.00001) continue;
      const delta = ((length - len) / length) * (length < len ? 0.48 : 0.97);
      const x = delta * weight;
      const y = delta * (1 - weight);
      p[a] = (p[a] as number) + dx * x;
      p[a + 1] = (p[a + 1] as number) + dy * x;
      p[a + 2] = (p[a + 2] as number) + dz * x;
      p[b] = (p[b] as number) - dx * y;
      p[b + 1] = (p[b + 1] as number) - dy * y;
      p[b + 2] = (p[b + 2] as number) - dz * y;
    }
    if (pass % 25 === 0)
      for (let k = 0; k < p.length; k += 3) {
        if (!tree.closest(p[k] as number, p[k + 1] as number, p[k + 2] as number, 0.022)) continue;
        const push = 0.005 - tree.dx * tree.nx - tree.dy * tree.ny - tree.dz * tree.nz;
        if (push <= 0) continue;
        p[k] = (p[k] as number) + push * tree.nx;
        p[k + 1] = (p[k + 1] as number) + push * tree.ny;
        p[k + 2] = (p[k + 2] as number) + push * tree.nz;
      }
    for (const [a, b] of seams)
      for (let i = 0; i < 3; i += 1) {
        const value = ((p[3 * a + i] as number) + (p[3 * b + i] as number)) * 0.5;
        p[3 * a + i] = value;
        p[3 * b + i] = value;
      }
  }
}

// Project the moving panel itself as well as the render-only midpoints.
// The latter alone cannot protect a whole triangle when a knee rises.
export function clearLap(p: Float32Array, tree: ISurfaceClosest, pinned: ArrayLike<number>): void {
  for (let k = 0; k < p.length; k += 3) {
    if (pinned[k / 3]) continue;
    for (let n = 0; n < 3; n += 1) {
      if (!tree.closest(p[k] as number, p[k + 1] as number, p[k + 2] as number, 0.027)) break;
      const push = 0.0055 - tree.dx * tree.nx - tree.dy * tree.ny - tree.dz * tree.nz;
      if (push <= 0.00001) break;
      p[k] = (p[k] as number) + push * tree.nx;
      p[k + 1] = (p[k + 1] as number) + push * tree.ny;
      p[k + 2] = (p[k + 2] as number) + push * tree.nz;
    }
  }
}
