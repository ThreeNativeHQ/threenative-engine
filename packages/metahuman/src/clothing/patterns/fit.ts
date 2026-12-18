/**
 * Pattern-to-body fitting (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/pattern-fit.js` (MIT): horizontal sections of the posed body,
 * cylindrical front/back panel wrapping with auto-sizing and clearance, and pin anchors bound to the
 * nearest skin triangle. The nearest-point query replaces upstream's BVH with a plain triangle sweep,
 * which is enough for the synthetic and headless bodies this wave ships (ponytail: O(triangles) per
 * query; swap in a BVH when a full MHR body makes the cost visible).
 */
import { Matrix4, Vector3 } from "three";
import type { ILapState, IPatternAnchor, IPatternMesh } from "./mesh-types.js";
import type { IPattern, IPatternPanel } from "./pattern.js";
import { constrainLap, followLap } from "./seated-pleats.js";

export interface IPatternBodyRegions {
  readonly bicep?: ArrayLike<number>;
  readonly forearm?: ArrayLike<number>;
  readonly hand?: ArrayLike<number>;
  readonly arms?: ArrayLike<number>;
}

/** A posed or synthetic body surface: triangles over posed positions, plus the neutral anchors. */
export interface IPatternBody {
  readonly positions?: Float32Array;
  readonly triangles?: Uint32Array;
  readonly anchor?: Float32Array;
  readonly jointNames?: readonly string[];
  readonly regions?: IPatternBodyRegions;
}

export interface IPatternFrame {
  readonly stature?: number;
  readonly positions?: Float32Array;
  readonly restPositions?: Float32Array;
  readonly joints?: Float32Array;
  readonly values?: readonly number[];
  readonly samples?: readonly (readonly (readonly number[])[])[];
  readonly seated?: boolean;
}

export interface IPatternFitSettings {
  readonly autoSize?: boolean;
  readonly ease?: number;
  readonly length?: number;
  readonly offset?: number;
}

export interface IPatternFitItem {
  readonly regions?: Readonly<Record<string, { readonly fit?: IPatternFitSettings } | undefined>>;
}

export interface IPatternMeshOptions {
  readonly body?: IPatternBody;
  readonly frame?: IPatternFrame;
  readonly item?: IPatternFitItem;
  readonly layer?: number;
}

/** Nearest-point result on a body surface. */
export interface ISurfaceQuery {
  /** Start index of the closest triangle in the triangle index array. */
  face: number;
  /** Barycentric coordinates of the closest point; `w = 1 - u - v`. */
  u: number;
  v: number;
  /** Query point minus the closest surface point. */
  dx: number;
  dy: number;
  dz: number;
  /** Outward unit surface normal at the closest point. */
  nx: number;
  ny: number;
  nz: number;
  /** Find the closest triangle to `(x, y, z)`; false when none is within `reach`. */
  closest(x: number, y: number, z: number, reach?: number): boolean;
}

/** Brute-force closest-point query over a triangle surface, with outward winding normals. */
export function createSurfaceQuery(
  triangles: ArrayLike<number>,
  positions: ArrayLike<number>,
): ISurfaceQuery {
  const query: ISurfaceQuery = {
    face: 0,
    u: 0,
    v: 0,
    dx: 0,
    dy: 0,
    dz: 0,
    nx: 0,
    ny: 0,
    nz: 0,
    closest(x: number, y: number, z: number, reach = Number.POSITIVE_INFINITY): boolean {
      let best = reach;
      let found = false;
      for (let face = 0; face + 2 < triangles.length; face += 3) {
        const a = (triangles[face] as number) * 3;
        const b = (triangles[face + 1] as number) * 3;
        const c = (triangles[face + 2] as number) * 3;
        const ax = positions[a] as number;
        const ay = positions[a + 1] as number;
        const az = positions[a + 2] as number;
        const abx = (positions[b] as number) - ax;
        const aby = (positions[b + 1] as number) - ay;
        const abz = (positions[b + 2] as number) - az;
        const acx = (positions[c] as number) - ax;
        const acy = (positions[c + 1] as number) - ay;
        const acz = (positions[c + 2] as number) - az;
        const apx = x - ax;
        const apy = y - ay;
        const apz = z - az;
        const d1 = abx * apx + aby * apy + abz * apz;
        const d2 = acx * apx + acy * apy + acz * apz;
        let px: number;
        let py: number;
        let pz: number;
        let u: number;
        let v: number;
        if (d1 <= 0 && d2 <= 0) {
          px = ax;
          py = ay;
          pz = az;
          u = 0;
          v = 0;
        } else {
          const bpx = x - (ax + abx);
          const bpy = y - (ay + aby);
          const bpz = z - (az + abz);
          const d3 = abx * bpx + aby * bpy + abz * bpz;
          const d4 = acx * bpx + acy * bpy + acz * bpz;
          if (d3 >= 0 && d4 <= d3) {
            px = ax + abx;
            py = ay + aby;
            pz = az + abz;
            u = 1;
            v = 0;
          } else {
            const vc = d1 * d4 - d3 * d2;
            if (vc <= 0 && d1 >= 0 && d3 <= 0) {
              const t = d1 / (d1 - d3);
              px = ax + t * abx;
              py = ay + t * aby;
              pz = az + t * abz;
              u = t;
              v = 0;
            } else {
              const cpx = x - (ax + acx);
              const cpy = y - (ay + acy);
              const cpz = z - (az + acz);
              const d5 = abx * cpx + aby * cpy + abz * cpz;
              const d6 = acx * cpx + acy * cpy + acz * cpz;
              if (d6 >= 0 && d5 <= d6) {
                px = ax + acx;
                py = ay + acy;
                pz = az + acz;
                u = 0;
                v = 1;
              } else {
                const vb = d5 * d2 - d1 * d6;
                if (vb <= 0 && d2 >= 0 && d6 <= 0) {
                  const t = d2 / (d2 - d6);
                  px = ax + t * acx;
                  py = ay + t * acy;
                  pz = az + t * acz;
                  u = 0;
                  v = t;
                } else {
                  const va = d3 * d6 - d5 * d4;
                  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
                    const t = (d4 - d3) / (d4 - d3 + (d5 - d6));
                    px = ax + abx + t * (acx - abx);
                    py = ay + aby + t * (acy - aby);
                    pz = az + abz + t * (acz - abz);
                    u = 1 - t;
                    v = t;
                  } else {
                    const denom = 1 / (va + vb + vc);
                    u = vb * denom;
                    v = vc * denom;
                    px = ax + abx * u + acx * v;
                    py = ay + aby * u + acy * v;
                    pz = az + abz * u + acz * v;
                  }
                }
              }
            }
          }
        }
        const dx = x - px;
        const dy = y - py;
        const dz = z - pz;
        const distance = Math.hypot(dx, dy, dz);
        if (distance >= best) continue;
        best = distance;
        found = true;
        let nx = aby * acz - abz * acy;
        let ny = abz * acx - abx * acz;
        let nz = abx * acy - aby * acx;
        const length = Math.hypot(nx, ny, nz);
        if (length > 1e-12) {
          nx /= length;
          ny /= length;
          nz /= length;
        } else {
          nx = 0;
          ny = 1;
          nz = 0;
        }
        query.face = face;
        query.u = u;
        query.v = v;
        query.dx = dx;
        query.dy = dy;
        query.dz = dz;
        query.nx = nx;
        query.ny = ny;
        query.nz = nz;
      }
      return found;
    },
  };
  return query;
}

export const clampValue = (n: number, a: number, b: number): number => Math.min(b, Math.max(a, n));
export const mixValue = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothValue = (v: number): number => {
  const t = clampValue(v, 0, 1);
  return t * t * (3 - 2 * t);
};
export const frameSize = (frame: IPatternFrame | undefined): number =>
  clampValue((frame?.stature || 170) / 170, 0.65, 1.45);

/** Waist height in metres, from the frame's measured waist ring when it has one. */
export function waistHeight(
  frame: IPatternFrame | undefined,
  positions = frame?.positions,
): number {
  const samples = frame?.samples?.[4];
  if (!samples?.length || !positions) return (frame?.stature || 170) * 0.00615;
  let sum = 0;
  for (const sample of samples) {
    const i = sample[0] as number;
    const k = sample[1] as number;
    const l = sample[2] as number;
    const a = sample[3] as number;
    const b = sample[4] as number;
    const c = sample[5] as number;
    sum +=
      a * (positions[3 * i + 1] as number) +
      b * (positions[3 * k + 1] as number) +
      c * (positions[3 * l + 1] as number);
  }
  return sum / samples.length;
}

// Horizontal sections of the posed body. Walk each convex half-outline at
// constant arc speed, so the two side seams meet even on asymmetric bodies.
const LANES = 40;
const SECTION_STEP = 0.018;
const LOWER = 37;
const UPPER = 30;

interface ISectionPoint {
  x: number;
  z: number;
}

interface ISection {
  x: number;
  z: number;
  arc: [ISectionPoint[], ISectionPoint[]];
}

function section(points: ISectionPoint[], extra: number): ISection | undefined {
  if (points.length < 4) return undefined;
  points.sort((a, b) => a.x - b.x || a.z - b.z);
  const left = points[0] as ISectionPoint;
  const right = points[points.length - 1] as ISectionPoint;
  const x = (left.x + right.x) / 2;
  // A single extreme-X vertex can jump between the front and back of the
  // upper arm. Tie the cut to the mid-depth plane for a stable side seam.
  let near = Number.NEGATIVE_INFINITY;
  let far = Number.POSITIVE_INFINITY;
  for (const p of points) {
    near = Math.max(near, p.z);
    far = Math.min(far, p.z);
  }
  const z = (near + far) * 0.5;
  points.unshift({ x: left.x - 0.0001, z });
  points.push({ x: right.x + 0.0001, z });
  if (right.x - left.x < 0.08) return undefined;
  const arc: [ISectionPoint[], ISectionPoint[]] = [[], []];
  for (const sign of [1, -1] as const) {
    const path: ISectionPoint[] = [];
    for (const p of points) {
      while (path.length > 1) {
        const a = path[path.length - 2] as ISectionPoint;
        const b = path[path.length - 1] as ISectionPoint;
        if (sign * ((b.x - a.x) * (p.z - b.z) - (b.z - a.z) * (p.x - b.x)) < 0) break;
        path.pop();
      }
      path.push(p);
    }
    let len = 0;
    const lengths = path.map((v, i) => {
      if (i === 0) return 0;
      const previous = path[i - 1] as ISectionPoint;
      len += Math.hypot(v.x - previous.x, v.z - previous.z);
      return len;
    });
    let k = 1;
    const line: ISectionPoint[] = [];
    for (let i = 0; i <= LANES; i += 1) {
      const d = (i * len) / LANES;
      while (k < path.length - 1 && (lengths[k] as number) < d) k += 1;
      const a = path[k - 1] as ISectionPoint;
      const b = path[k] as ISectionPoint;
      const t =
        (d - (lengths[k - 1] as number)) /
        ((lengths[k] as number) - (lengths[k - 1] as number) || 1);
      const dx = mixValue(a.x, b.x, t) - x;
      const dz = mixValue(a.z, b.z, t) - z;
      const scale = 1 + extra / Math.max(0.035, Math.hypot(dx, dz));
      line.push({ x: x + dx * scale, z: z + dz * scale });
    }
    arc[sign === 1 ? 0 : 1] = line;
  }
  return { x, z, arc };
}

export interface ISections {
  at(y: number, u: number, side: number): { x: number; z: number; cx: number; cz: number };
  high: number;
}

/** Horizontal body sections used to wrap a garment panel around the posed body. */
export function sections(
  body: IPatternBody | undefined,
  frame: IPatternFrame | undefined,
  waist: number,
  extra: number,
): ISections {
  const rows: ISectionPoint[][] = Array.from({ length: LOWER + UPPER + 1 }, () => []);
  const p = frame?.positions;
  const anchor = body?.anchor;
  const r = body?.regions;
  const scale = frameSize(frame);
  let high = waist + 0.375 * scale;
  if (p && anchor) {
    high = waist;
    for (let i = 0; i < anchor.length / 3; i += 1) {
      const x = Math.abs(anchor[3 * i] as number);
      const y = anchor[3 * i + 1] as number;
      if (
        x > 0.225 ||
        y > 1.53 ||
        y < 0.19 ||
        (r?.bicep?.[i] ?? 0) + (r?.forearm?.[i] ?? 0) + (r?.hand?.[i] ?? 0) + (r?.arms?.[i] ?? 0) >
          0.35
      )
        continue;
      const py = p[3 * i + 1] as number;
      if (x > 0.086 && x < 0.146 && y > 1.28 && y < 1.51) high = Math.max(high, py);
      const row = LOWER + (py - waist) / SECTION_STEP;
      const a = { x: p[3 * i] as number, z: p[3 * i + 2] as number };
      for (
        let k = Math.max(0, Math.ceil(row - 1.3));
        k <= Math.min(rows.length - 1, row + 1.3);
        k += 1
      )
        (rows[k] as ISectionPoint[]).push(a);
    }
    high = clampValue(high, waist + 0.275 * scale, waist + 0.445 * scale);
  }
  const slices = rows.map((row) => section(row, extra));
  const fallback = section(
    Array.from({ length: 80 }, (_, i) => ({
      x: Math.sin((i * Math.PI) / 40) * 0.146 * scale,
      z: Math.cos((i * Math.PI) / 40) * 0.101 * scale,
    })),
    extra,
  ) as ISection;
  function read(index: number, u: number, side: number) {
    const s = slices[index] ?? fallback;
    const t = clampValue(u * LANES, 0, LANES);
    const i = Math.min(LANES - 1, Math.floor(t));
    const line = s.arc[side === 1 ? 1 : 0];
    const a = line[i] as ISectionPoint;
    const b = line[i + 1] as ISectionPoint;
    return {
      x: mixValue(a.x, b.x, t - i),
      z: mixValue(a.z, b.z, t - i),
      cx: s.x,
      cz: s.z,
    };
  }
  function at(y: number, u: number, side: number) {
    const k = clampValue(LOWER + (y - waist) / SECTION_STEP, 0, rows.length - 1.001);
    const i = Math.floor(k);
    const a = read(i, u, side);
    const b = read(i + 1, u, side);
    return {
      x: mixValue(a.x, b.x, k - i),
      z: mixValue(a.z, b.z, k - i),
      cx: mixValue(a.cx, b.cx, k - i),
      cz: mixValue(a.cz, b.cz, k - i),
    };
  }
  return { at, high: high + extra };
}

export interface IArrangedPoint {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
}

/** Build the 2D-to-3D projection for one panel of a pattern. */
export function arrangement(
  pattern: IPattern,
  options: {
    readonly body?: IPatternBody;
    readonly frame?: IPatternFrame;
    readonly item?: IPatternFitItem;
    readonly layer?: number;
  } = {},
): (panel: IPatternPanel) => (point: { x: number; y: number }) => IArrangedPoint {
  const { body, frame, item, layer = 0 } = options;
  const waist = waistHeight(frame);
  const scale = frameSize(frame);
  const fit = item?.regions?.whole?.fit ?? {};
  const autoSize = fit.autoSize ?? pattern.kind !== "custom";
  const ease = clampValue(1 + (fit.ease || 0) * 0.01, 0.25, 2.5);
  const length = clampValue((fit.length ?? 100) * 0.01, 0.1, 3);
  const extra = 0.001 * ((fit.offset ?? 3) + Math.max(0, layer) * 2.5 + 2);
  const { at, high } = sections(body, frame, waist, extra);
  const skirt = pattern.kind === "skirt";
  const custom = pattern.kind === "custom";
  // Scale the underlying cut with the avatar's waist and stature. Ease is
  // retained in rest lengths so the solver can redistribute fullness.
  const sx = autoSize
    ? clampValue(
        (frame?.values?.[4] ?? 0) > 35 ? ((frame?.values?.[4] as number) ?? 70) / 70 : scale,
        0.58,
        1.6,
      )
    : 1;
  const sy = (autoSize ? (skirt ? scale : (high - waist) / 0.363) : 1) * length;
  const top = skirt ? waist : high;
  const neck = body?.jointNames?.indexOf("neck_01") ?? -1;
  const centerZ =
    neck >= 0 && frame?.joints
      ? (frame.joints[neck * 3 + 2] as number)
      : at(high - 0.095, 0.5, 0).cz;
  // This is the wrap frame of the original block, independent from the
  // edited cut. Altering a panel's width must change its fit in the scene.
  function nominalWidth(dy: number): number {
    if (custom) return 225;
    const lerp = (a: number, b: number, start: number, end: number) =>
      mixValue(a, b, clampValue((dy - start) / (end - start), 0, 1));
    // Invert a monotone quadratic in the vertical coordinate.
    function curve(a: number, b: number, c: number, y0: number, y1: number, y2: number): number {
      const d = y1 - y0;
      const v = clampValue(dy - y0, 0, y2 - y0);
      const t = v / (d + Math.sqrt(Math.max(0, d * d + (y2 - 2 * y1 + y0) * v)));
      return mixValue(mixValue(a, b, t), mixValue(b, c, t), t);
    }
    if (skirt && pattern.block === "knife")
      return dy <= 180 ? curve(180, 238, 250, 0, 72, 180) : lerp(250, 366, 180, 342);
    if (skirt) return dy <= 195 ? curve(180, 243, 250, 0, 74, 195) : lerp(250, 331, 195, 488);
    if (dy < 198) return 225;
    if (dy < 363) return curve(225, 215, 184, 198, 275, 363);
    if (pattern.kind === "shirt") return curve(184, 235, 235, 363, 430, 519);
    return dy <= 555 ? curve(184, 235, 254, 363, 430, 555) : lerp(254, 342, 555, 905);
  }
  return (panel: IPatternPanel) => {
    const points = panel.points;
    const center =
      panel.layout?.x ??
      (Math.min(...points.map((p) => p.x)) + Math.max(...points.map((p) => p.x))) * 0.5;
    const origin = panel.layout?.y ?? Math.min(...points.map((p) => p.y));
    const side = Number(panel.placement === "back");
    const sign = side ? -1 : 1;
    const rotation = ((panel.rotation || 0) * Math.PI) / 180;
    const c = Math.cos(rotation);
    const s = Math.sin(rotation);
    const grain = ((panel.grain || 0) * Math.PI) / 180;
    const cg = Math.cos(grain);
    const sg = Math.sin(grain);
    return (p: { x: number; y: number }): IArrangedPoint => {
      const dx = p.x - center;
      const dy = p.y - origin;
      const localX = dx * sx * 0.001 * ease;
      const localY = dy * sy * 0.001;
      const vertical = top - localY;
      const below = waist - vertical;
      const lowerPart = smoothValue((below / scale - 0.155) / 0.35);
      const width = nominalWidth(dy);
      const u = 0.5 + dx / (2 * width);
      const pos = at(Math.min(high - 0.08, Math.max(waist - 0.205 * scale, vertical)), u, side);
      let x = pos.x;
      let z = pos.z;
      let y = vertical;
      let restY = localY;
      if (custom) {
        x = localX;
        z = at(vertical, 0.5, side).z + sign * 0.016;
      } else {
        const spread = (Math.max(0.9, ease) - 1) * 0.14 * scale;
        const angle = (clampValue(u, 0, 1) - 0.5) * Math.PI;
        const flute = 0.008 * Math.sin(10 * angle) * Math.sin(Math.PI * clampValue(u, 0, 1));
        const flare =
          (lowerPart * (0.045 + flute) + Math.max(0, below / scale - 0.5) * 0.08) * scale;
        // A cut wider than the standard half-circumference opens at the
        // sides. Avoid folding every excess vertex onto one seam point.
        const excess = (u - clampValue(u, 0, 1)) * width * 0.002 * sx;
        x += (spread + flare) * Math.sin(angle) + excess;
        z += sign * (spread + flare) * Math.cos(angle);
        if (!skirt) {
          // Shoulder seams bridge the front and back over the clavicles.
          const topEdge = clampValue((Math.abs(dx) - 79) / 63, 0, 1) * 18;
          const h = clampValue((dy - topEdge) / 100, 0, 1);
          x = mixValue(dx * scale * 0.001, x, smoothValue(h));
          z = mixValue(centerZ, z, 1 - (1 - h) ** 2);
          y += scale * (0.024 * Math.sin(Math.PI * h) + 0.003 * (1 - h));
          if (autoSize) restY += scale * 0.055 * Math.min(1, dy / 110);
        }
      }
      return {
        x: c * x + s * z + (panel.offsetX || 0) * 0.001,
        y: y + (panel.offsetY || 0) * 0.001,
        z: c * z - s * x + (panel.offsetZ || 0) * 0.001,
        u: cg * localX + sg * restY,
        v: sg * localX - cg * restY,
      };
    };
  };
}

// A pressed garment keeps a compliant rest frame attached to the pelvis.
// Save this frame once per fitting. Repose it rigidly first, then replace
// the actual pin positions with the more precise skin attachment solve.
function pelvisBasis(
  body: IPatternBody | undefined,
  frame: IPatternFrame | undefined,
): Matrix4 | null {
  if (!body?.jointNames || !frame?.joints) return null;
  const ids = ["pelvis", "thigh_l", "thigh_r", "spine_03"].map(
    (name) => body.jointNames?.indexOf(name) ?? -1,
  );
  if (ids.some((i) => i < 0)) return null;
  const [o, l, r, spine] = ids.map((i) =>
    new Vector3().fromArray(frame.joints as Float32Array, 3 * i),
  ) as [Vector3, Vector3, Vector3, Vector3];
  const x = l.sub(r).normalize();
  const z = x.clone().cross(spine.sub(o)).normalize();
  if (!x.lengthSq() || !z.lengthSq()) return null;
  return new Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(o);
}

// Bind each authored pin to the nearest skin triangle. Keep its offset in
// triangle coordinates so animated joints rotate the offset along with skin.
function axes(p: Float32Array, a: number, b: number, c: number): [Vector3, Vector3, Vector3] {
  const o = new Vector3().fromArray(p, 3 * a);
  const u = new Vector3()
    .fromArray(p, 3 * b)
    .sub(o)
    .normalize();
  const n = new Vector3()
    .fromArray(p, 3 * c)
    .sub(o)
    .cross(u)
    .normalize();
  return [u, n, new Vector3().crossVectors(n, u)];
}

type IAnchorMesh = IPatternMesh;

export type { IPatternAnchor };

/** Resolve panel clearance against the body, bind pins to skin triangles and run the seated-lap pass. */
export function attachAnchors(
  mesh: IAnchorMesh,
  body: IPatternBody | undefined,
  frame: IPatternFrame | undefined,
): IPatternAnchor[] {
  if (!frame?.positions || !body?.triangles?.length) return [];
  const p = frame.positions;
  const t = body.triangles;
  const x = mesh.positions;
  const tree = createSurfaceQuery(t, p);
  const anchors: IPatternAnchor[] = [];
  if (mesh.pleats) {
    const basis = pelvisBasis(body, frame);
    if (basis) mesh.bindPelvis = basis.invert();
  }
  // The horizontal wrap misses some concave armhole and shoulder features.
  // Resolve those before pinning so a contact projection cannot stretch the
  // entire panel against an anchor buried underneath the surface.
  for (let k = 0; k < x.length; k += 3) {
    for (let pass = 0; pass < 6; pass += 1) {
      if (!tree.closest(x[k] as number, x[k + 1] as number, x[k + 2] as number, 0.075)) break;
      const gap = tree.dx * tree.nx + tree.dy * tree.ny + tree.dz * tree.nz;
      if (gap >= 0.00395) break;
      const d = 0.004 - gap;
      x[k] = (x[k] as number) + d * tree.nx;
      x[k + 1] = (x[k + 1] as number) + d * tree.ny;
      x[k + 2] = (x[k + 2] as number) + d * tree.nz;
    }
  }
  if (mesh.lap) constrainLap(mesh as IPatternMesh & { lap: ILapState }, tree);
  for (const id of mesh.pins) {
    const k = 3 * id;
    if (
      !tree.closest(
        x[k] as number,
        x[k + 1] as number,
        x[k + 2] as number,
        Number.POSITIVE_INFINITY,
      )
    )
      continue;
    const j = tree.face;
    const a = t[j] as number;
    const b = t[j + 1] as number;
    const c = t[j + 2] as number;
    const w: [number, number, number] = [1 - tree.u - tree.v, tree.u, tree.v];
    const delta = new Vector3(tree.dx, tree.dy, tree.dz);
    const basis = axes(p, a, b, c);
    anchors.push({
      id,
      a,
      b,
      c,
      w,
      d: [basis[0].dot(delta), basis[1].dot(delta), basis[2].dot(delta)] as const,
    });
  }
  return anchors;
}

/** Repose the pinned vertices on the animated skin, following the pelvis frame for pressed pleats. */
export function updateAnchors(
  mesh: IAnchorMesh,
  body: IPatternBody | undefined,
  frame: IPatternFrame | undefined,
  out: Float32Array = mesh.positions,
): Float32Array {
  const p = frame?.positions;
  if (mesh.pleats && out !== mesh.positions) {
    const basis = pelvisBasis(body, frame);
    const delta = mesh.bindPelvis && basis ? basis.multiply(mesh.bindPelvis) : undefined;
    if (delta) {
      const v = new Vector3();
      for (let i = 0; i < mesh.positions.length; i += 3)
        v.fromArray(mesh.positions, i).applyMatrix4(delta).toArray(out, i);
    } else out.set(mesh.positions);
    if (mesh.lap && frame?.seated) followLap(mesh as IPatternMesh & { lap: ILapState }, frame, out);
  }
  if (!p || !mesh.anchors?.length) {
    for (const id of mesh.pins)
      for (let k = 3 * id; k < 3 * id + 3; k += 1) out[k] = mesh.positions[k] as number;
    return out;
  }
  const q = new Vector3();
  for (const { id, a, b, c, w, d } of mesh.anchors) {
    const basis = axes(p, a, b, c);
    q.fromArray(p, 3 * a).multiplyScalar(w[0]);
    q.addScaledVector(new Vector3().fromArray(p, 3 * b), w[1]).addScaledVector(
      new Vector3().fromArray(p, 3 * c),
      w[2],
    );
    for (let k = 0; k < 3; k += 1) q.addScaledVector(basis[k] as Vector3, d[k] as number);
    q.toArray(out, 3 * id);
  }
  return out;
}
