import { CatmullRomCurve3, Vector3 } from "three";
import { cascade } from "./cascade.js";
import { alignFlow } from "./line-field.js";
import { refineFollowers, refinementRows, validRefinement } from "./lock-refine.js";
import { hairline, random, smooth } from "./math.js";
import type {
  HairEditHit,
  HairShapeHit,
  HairWeightHit,
  IBaseGroom,
  IHairEdit,
  IHairRecipe,
  IStyledGroom,
} from "./types.js";

export const N = 24;
export const stride = N * 3;
export const guides = 480;
// Scalp solves store the surface first and the residual fill last.
export const surfaceCount = (count: number): number => Math.floor(count * 0.65);
export const cuts = {
  silk: "Silk",
  bob: "Bob",
  waves: "Waves",
  coils: "Curls",
  tail: "Ponytail",
  braid: "Braid",
  cascade: "Cascade",
} as const;
export type HairCut = keyof typeof cuts;
export const knownCut = (cut: string | undefined): boolean =>
  cut !== undefined && (Object.hasOwn(cuts, cut) || cut === "custom");
export const regions = ["All", "Fringe", "Sides", "Back"] as const;
const { sin, cos, PI, abs, max, min } = Math;

export function settings(cut = "waves"): IHairRecipe {
  return {
    cut,
    coverage: 100,
    renderMode: "hybrid",
    density: cut === "cascade" ? 8000 : 12000,
    width: cut === "cascade" ? 132 : 100,
    length: 100,
    volume: 0,
    part: 0,
    curl: 0,
    clump: 35,
    frizz: cut === "cascade" ? 7 : 14,
    gloss: cut === "cascade" ? 36 : 45,
    roots: 32,
    tips: 15,
    stiffness: 53,
    damping: 16,
    friction: 100,
    wind: 0,
    hold: cut === "cascade" ? 41 : cut === "braid" ? 60 : cut === "tail" ? 55 : 20,
    edits: [],
    zones: {},
  };
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export const validLockGroupName = (name: unknown): name is string =>
  typeof name === "string" &&
  name.length > 0 &&
  name.length <= 64 &&
  name.trim() === name &&
  !hasControlCharacter(name);

// Check archives and saved projects before allocating buffers or replacing a working style.
// These retired recipes only contain edits. Keep them in old projects
// without trying to fit those strand IDs to another hairstyle.
export const retiredCut = (cut: string | undefined): boolean =>
  cut === "Hair_M_BobStraight" || cut === "Hair_S_Casual";

export function validateGroom(
  g: IHairRecipe,
  hasWig: boolean,
  { project = false }: { project?: boolean } = {},
): void {
  const r: Record<string, unknown> = { ...g };
  if (!project && retiredCut(r.cut as string))
    throw new Error("This hairstyle is no longer available. Choose a different hairstyle.");
  const check = (ok: boolean): void => {
    if (!ok)
      throw new Error("Invalid hairstyle data. Open a complete .hair style or bundled project.");
  };
  const num = (v: unknown, a: number, b: number): v is number =>
    typeof v === "number" && Number.isFinite(v) && v >= a && v <= b;
  const limits: Record<string, [number, number]> = {
    length: [35, 160],
    curl: [0, 100],
    part: [-100, 100],
    volume: [-30, 100],
    hold: [0, 98],
  };
  check(typeof r.cut === "string" && (knownCut(r.cut) || (project && retiredCut(r.cut))));
  check(r.strandOnly === undefined || typeof r.strandOnly === "boolean");
  if (r.strandOnly) check(r.cut === "custom" && r.pending === false);
  for (const key of ["endHeight", "edgeHeight", "tipVariation"]) {
    if (r[key] !== undefined) {
      const value = r[key];
      check(
        Boolean(r.strandOnly) &&
          typeof value === "number" &&
          Number.isInteger(value) &&
          (key === "tipVariation" ? num(value, 0, 15) : num(value, 500, 1750)),
      );
    }
  }
  check(Number.isInteger(r.density) && num(r.density, 1, 20000));
  for (const [key, [lo, hi]] of Object.entries({
    ...limits,
    width: [30, 210],
    clump: [0, 100],
    frizz: [0, 100],
    gloss: [0, 100],
    roots: [0, 100],
    tips: [0, 100],
    stiffness: [0, 100],
    damping: [1, 100],
    wind: [-100, 100],
  } as Record<string, [number, number]>)) {
    check(num(r[key], lo, hi));
  }
  check(Boolean(r.zones) && typeof r.zones === "object" && !Array.isArray(r.zones));
  for (const [k, zone] of Object.entries(r.zones as Record<string, unknown>)) {
    check(["1", "2", "3"].includes(k) && Boolean(zone) && typeof zone === "object");
    for (const [field, v] of Object.entries(zone as Record<string, unknown>)) {
      const range = limits[field];
      check(Object.hasOwn(limits, field) && range !== undefined && num(v, range[0], range[1]));
    }
  }
  check(r.coverage === undefined || num(r.coverage, 0, 150));
  check(r.friction === undefined || num(r.friction, 0, 150));
  check(r.renderMode === undefined || r.renderMode === "hybrid" || r.renderMode === "strands");
  check(
    r.accent === undefined || (typeof r.accent === "string" && /^#[a-f0-9]{6}$/i.test(r.accent)),
  );
  check(r.strandDetail === undefined || typeof r.strandDetail === "boolean");
  check(r.adaptiveStrands === undefined || typeof r.adaptiveStrands === "boolean");
  check(
    r.rootColor === undefined ||
      (typeof r.rootColor === "string" && /^#[a-f0-9]{6}$/i.test(r.rootColor)),
  );
  check(r.rootLength === undefined || num(r.rootLength, 0, 120));
  check(r.rootFeather === undefined || num(r.rootFeather, 1, 80));
  if (r.rootOffsets !== undefined) {
    check(Array.isArray(r.rootOffsets) && r.rootOffsets.length === guides);
    for (const offset of r.rootOffsets as unknown[]) check(num(offset, -120, 120));
  }
  if (r.guideWidths !== undefined) {
    check(Array.isArray(r.guideWidths) && r.guideWidths.length === guides);
    for (const width of r.guideWidths as unknown[])
      check(typeof width === "number" && Number.isInteger(width) && num(width, 50, 180));
  }
  check(r.strandDepth === undefined || num(r.strandDepth, 0, 100));
  check(r.strandChroma === undefined || num(r.strandChroma, 0, 100));
  check(r.tipFullness === undefined || num(r.tipFullness, 0, 100));
  check(r.rootFade === undefined || num(r.rootFade, 0, 24));
  if (r.lockGroups !== undefined) {
    check(Array.isArray(r.lockGroups) && r.lockGroups.length <= 128);
    const names = new Set<string>();
    for (const group of r.lockGroups as { name?: unknown; guides?: unknown }[]) {
      const name = group?.name;
      const ids = group?.guides;
      check(validLockGroupName(name));
      check(typeof name === "string" && !names.has(name.toLowerCase()));
      if (typeof name === "string") names.add(name.toLowerCase());
      check(
        Array.isArray(ids) &&
          ids.length > 0 &&
          ids.length <= guides &&
          new Set(ids).size === ids.length,
      );
      for (const id of ids as unknown[])
        check(typeof id === "number" && Number.isInteger(id) && num(id, 0, guides - 1));
    }
  }
  check(Array.isArray(r.edits));
  let trimmed = false;
  let refined = false;
  for (const e of r.edits as IHairEdit[]) {
    if (e?.op === "Refine") {
      check(!refined && validRefinement(e.locks, guides));
      refined = true;
      continue;
    }
    if (e?.op === "Shape") {
      // Each selected guide stores its first changed station and XYZ
      // displacements in hundredths of a millimetre. Never move the root.
      check(Array.isArray(e.hits) && e.hits.length > 0 && e.hits.length <= guides);
      const seen = new Set<number>();
      for (const hit of e.hits as HairShapeHit[]) {
        check(Array.isArray(hit) && hit.length === 2);
        const [id, path] = hit;
        check(
          typeof id === "number" && Number.isInteger(id) && num(id, 0, guides - 1) && !seen.has(id),
        );
        seen.add(id);
        check(Array.isArray(path) && Number.isInteger(path[0]) && num(path[0], 1, N - 1));
        check(path.length === 1 + 3 * (N - (path[0] as number)));
        for (const v of path)
          check(typeof v === "number" && Number.isInteger(v) && num(v, -50000, 50000));
      }
      continue;
    }
    if (e?.op === "Scissors") {
      check(
        !trimmed &&
          Array.isArray(e.cuts) &&
          e.cuts.length > 0 &&
          e.cuts.length % 2 === 0 &&
          e.cuts.length <= 2 * (20000 + guides),
      );
      trimmed = true;
      const seen = new Set<number>();
      for (let i = 0; i < (e.cuts?.length ?? 0); i += 2) {
        const id = e.cuts?.[i] as number;
        const end = e.cuts?.[i + 1] as number;
        check(
          typeof id === "number" &&
            Number.isInteger(id) &&
            id >= 0 &&
            id < (r.cut === "cascade" ? 20000 + guides : 20000) &&
            !seen.has(id),
        );
        check(typeof end === "number" && Number.isFinite(end) && end > 0 && end < N - 1);
        seen.add(id);
      }
      continue;
    }
    check(
      Boolean(e) &&
        ["Comb", "Grab", "Cut", "Grow", "Smooth", "Puff", "Pin", "Tint", "Untint"].includes(e.op) &&
        num(e.t, 0, 1),
    );
    check(
      Array.isArray(e.delta) && e.delta.length === 3 && e.delta.every((x) => num(x, -0.19, 0.19)),
    );
    check(Array.isArray(e.hits) && e.hits.length <= guides);
    for (const h of e.hits as HairWeightHit[]) {
      check(
        Array.isArray(h) &&
          typeof h[0] === "number" &&
          Number.isInteger(h[0]) &&
          num(h[0], 0, guides - 1) &&
          num(h[1], 0, 1),
      );
    }
  }
  if (r.cut === "custom") {
    const fit = r.fit as Record<string, unknown> | undefined;
    check(hasWig && Boolean(fit) && typeof r.pending === "boolean");
    check(fit?.up === undefined || fit.up === "y" || fit.up === "z");
    for (const k of ["scale", "height", "depth"]) check(num(fit?.[k], 40, 220));
    for (const k of ["pitch", "yaw", "x", "y", "z"]) check(num(fit?.[k], -180, 180));
    for (const k of ["hairline", "drape", "sweep"])
      if (fit?.[k] != null) check(num(fit[k], -150, 150));
    for (const key of ["longLocks", "comb", "bangs", "follow"])
      if (fit?.[key] != null) check(typeof fit[key] === "boolean");
    check(fit !== undefined && Number.isInteger(fit.parting as number) && num(fit.parting, 0, 4));
  } else check(!r.pending);
}

export const region = (x: number, z: number): number =>
  z > 0.048 ? 1 : abs(x) > 0.05 && z > -0.052 ? 2 : 3;

// A longitude sweep sends the left and right of the hairline around opposite
// sides of the head. The two center locks must instead pass over the crown.
// Follow great circles on the scalp ellipsoid with a small lateral correction
// to even out the fan. Keep the original arc-length parameterization so guide
// IDs, root bindings and every point below the tie stay identical.
function gatherOverCrown(
  src: Float32Array,
  start: number,
  curve: CatmullRomCurve3,
  depth: number,
  azimuth: number,
): void {
  // Control point 6 is the last scalp point before the tie at point 7.
  const end = 6 / (curve.points.length - 1);
  const arc = curve.getLengths();
  const t = end * (arc.length - 1);
  const k = Math.floor(t);
  const count =
    ((N - 1) * ((arc[k] ?? 0) + ((arc[k + 1] ?? 0) - (arc[k] ?? 0)) * (t - k))) / (arc.at(-1) ?? 1);
  const root = curve.points[0] as Vector3;
  const x = root.x / 0.084;
  const y = (root.y - 1.61) / 0.111;
  const z = (root.z - 0.01) / 0.105;
  const radius = 1.05 + 0.055 * depth;
  const up = sin(0.48);
  const back = -cos(0.48);
  const angle = Math.acos(Math.min(1, Math.max(-1, (y * up + z * back) / radius)));
  // Roots behind the ears turn quickly around the lower hairline. Ease
  // their possibly uneven spacing into a regular fan around the tie.
  const from = Math.atan2(x, -back * y + up * z);
  const to = azimuth - 0.22 * sin(azimuth);
  for (let j = 1; j < count; j += 1) {
    const f = j / count;
    const lift = radius + 0.14 * sin(2.8) * f + 0.049 * sin(PI * f);
    const phi = from + (to - from) * smooth(0, 0.44, f) * 0.82;
    const r = lift * sin(angle * (1 - f));
    const a = r * cos(phi);
    const b = lift * cos(angle * (1 - f));
    const p = start + 3 * j;
    src[p] = 0.084 * r * sin(phi);
    src[p + 1] = 1.61 + 0.111 * (-back * a + up * b);
    src[p + 2] = 0.01 + 0.105 * (up * a + back * b);
  }
}

export interface IPresetResult extends IBaseGroom {
  cut?: string;
  wispStart?: number;
}

// Sweep from an off-center sagittal part over the crown, then fall toward the shoulders.
// A guide is a bundle. Children have deterministic individual offsets along its length.
export function preset(cut: string): IPresetResult {
  if (!Object.hasOwn(cuts, cut)) throw new Error("Unknown hair preset.");
  if (cut === "cascade") {
    return cascade(guides, N);
  }
  const src = new Float32Array(guides * stride);
  const rng = random(20261213);
  for (let i = 0; i < guides; i += 1) {
    const side = i % 2 ? 1 : -1;
    const u = ((i >> 1) + rng()) / (guides / 2);
    const depth = rng();
    const wave = cut === "waves";
    const coil = cut === "coils";
    const angle = 0.49 + u * (PI - 0.49) + 0.014 * sin(u * 83);
    const endY = (cut === "bob" ? -0.091 : -0.205) + rng() * 0.044 + 0.106 * max(0, 1 - u * 6);
    const start = 1.01 - 1.46 * u;
    const root = new Vector3(
      side * (0.002 + depth ** 3 * 0.021),
      1.61 + 0.108 * cos(start),
      0.01 + 0.101 * sin(start),
    );
    const x = side * (0.089 + depth * 0.018) * sin(angle);
    const z = 0.006 + (0.111 + depth * 0.016) * cos(angle);
    const knot = new Vector3(0, 1.666, -0.121);
    const points = [root];
    const tied = cut === "tail" || cut === "braid";
    const azimuth = side * (0.012 + u * 3.12);
    if (tied) {
      const b = hairline(azimuth, false) + depth * 0.42;
      for (let j = 0; j <= 6; j += 1) {
        const f = j / 6;
        const phi = azimuth * (1 - f) + side * PI * f;
        const lat = b * (1 - f) + 0.48 * f + 0.71 * sin(PI * f) * (1 - u);
        const r = 1.05 + 0.14 * sin(f * 2.8) + 0.055 * depth;
        const p = new Vector3(
          0.084 * sin(phi) * cos(lat) * r,
          1.61 + 0.111 * sin(lat) * r,
          0.01 + 0.105 * cos(phi) * cos(lat) * r,
        );
        if (!j) points[0] = p;
        else points.push(p);
      }
      points.push(knot.clone().add(new Vector3(x * 0.13, depth * 0.018, 0)));
      const t = (2 * PI * i) / 3;
      for (let j = 1; j <= 16; j += 1) {
        const f = j / 16;
        const braid = cut === "braid";
        const s = 1 - 0.7 * f;
        points.push(
          new Vector3(
            s * (braid ? 0.023 * sin(t + 18 * f) + x * 0.11 : x * 0.39),
            1.675 - 0.31 * f + 0.027 * sin(f * PI),
            -0.126 -
              0.066 * sin(f * 2.2) +
              s * (braid ? 0.014 * sin(2 * t + 36 * f) + z * 0.08 : z * 0.26),
          ),
        );
      }
    } else {
      const phase = angle * 6 + side * 0.3 + depth * 0.48;
      const top = new Vector3(
        root.x / 0.089,
        (root.y - 1.61) / 0.108,
        (root.z - 0.01) / 0.102,
      ).normalize();
      const edge = new Vector3(side * sin(angle), 0.035, cos(angle)).normalize();
      for (let j = 1; j <= 10; j += 1) {
        const f = j / 10;
        const g = f * f * (2 - f);
        const d = top.clone().lerp(edge, g).normalize();
        const lift = (0.009 + depth * 0.016) * smooth(0, 0.45, f) + 0.013 * sin(PI * f);
        const xx = (0.082 + lift) * d.x;
        const yy = 1.61 + (0.109 + lift) * d.y;
        const zz = 0.007 + (0.101 + lift) * d.z;
        points.push(new Vector3(xx, yy, zz));
      }
      for (let j = 1; j <= 12; j += 1) {
        const f = j / 12;
        const t = phase + f * (coil ? 18 : 7);
        const amp = coil ? 0.013 : wave ? 0.01 : 0.0015;
        const fall = smooth(0, 0.42, f);
        const sweep = fall * (1 - u) * 0.024;
        const xx = x + side * (sweep + 0.006 * sin(PI * f) - 0.009 * f ** 5);
        const zz = z - 0.022 * fall * max(0, 1 - u * 3) - 0.025 * fall * max(0, u - 0.4);
        points.push(
          new Vector3(
            xx + amp * sin(t) * fall,
            1.614 + (endY - 0.014) * f,
            zz + amp * cos(t) * fall,
          ),
        );
      }
    }
    const curve = new CatmullRomCurve3(points);
    for (let j = 0; j < N; j += 1) curve.getPointAt(j / (N - 1)).toArray(src, i * stride + j * 3);
    if (tied) gatherOverCrown(src, i * stride, curve, depth, azimuth);
  }
  return { src };
}

// Preserve the same source curve for geometry and any per-curve metadata.
const sourceIndex = (i: number, total: number, count: number): number =>
  Math.floor((i * total) / count);

export function resample(
  positions: Float32Array,
  offsets: Int32Array,
  count: number,
): Float32Array {
  const result = new Float32Array(count * stride);
  for (let i = 0; i < count; i += 1) {
    const k = sourceIndex(i, offsets.length - 1, count);
    const a = offsets[k] ?? 0;
    const b = offsets[k + 1] ?? 0;
    for (let j = 0; j < N; j += 1) {
      const t = a + ((b - a - 1) * j) / (N - 1);
      const l = Math.floor(t);
      const r = min(l + 1, b - 1);
      for (let d = 0; d < 3; d += 1) {
        const v =
          (positions[l * 3 + d] ?? 0) +
          ((positions[r * 3 + d] ?? 0) - (positions[l * 3 + d] ?? 0)) * (t - l);
        result[i * stride + 3 * j + d] = d === 1 ? -v : d === 2 ? v + 1.61 : v;
      }
      const p = i * stride + j * 3;
      const z = result[p + 1] ?? 0;
      result[p + 1] = result[p + 2] ?? 0;
      result[p + 2] = z;
      // Keep curves outside the skin as they rise from the part, fading out below the ears.
      const y = (result[p + 1] ?? 0) - 1.61;
      if (j && y > -0.025) {
        const depth = (result[p + 2] ?? 0) - 0.01;
        const d = Math.hypot((result[p] ?? 0) / 0.089, y / 0.12, depth / 0.111);
        if (d > 0 && d < 1) {
          const lift = (1 / d - 1) * smooth(-0.025, 0.023, y) * smooth(0, 3, j);
          result[p] = (result[p] ?? 0) + (result[p] ?? 0) * lift;
          result[p + 1] = (result[p + 1] ?? 0) + y * lift;
          result[p + 2] = (result[p + 2] ?? 0) + depth * lift;
        }
      }
    }
  }
  for (let i = 0; i < result.length; i += 1) {
    const x = result[i] ?? 0;
    if (!Number.isFinite(x) || abs(x) > 5) throw new Error("Invalid curve coordinates");
  }
  return result;
}

// Optional for long cuts. Short traces can end on a seam in the proxy.
// Follow a neighboring longer curve and retain a small independent spread.
export function smoothLongLocks(paths: Float32Array): void {
  const rng = random(971);
  const usable: number[] = [];
  const renew: number[] = [];
  for (let i = 0; i < paths.length; i += stride) {
    const tip = i + stride - 3;
    if ((paths[tip + 1] ?? 0) < 1.405) usable.push(i);
    if ((paths[tip + 1] ?? 0) > 1.674 || ((paths[tip + 1] ?? 0) > 1.5 && rng() < 0.33))
      renew.push(i);
  }
  if (usable.length < (paths.length / stride) * 0.14) return;
  for (const i of renew) {
    let best = Number.POSITIVE_INFINITY;
    let donor = 0;
    for (let j = 0; j < 128; j += 1) {
      const k = usable[Math.floor(rng() * usable.length)] ?? 0;
      const score =
        ((paths[i] ?? 0) - (paths[k] ?? 0)) ** 2 +
        ((paths[i + 1] ?? 0) - (paths[k + 1] ?? 0)) ** 2 +
        ((paths[i + 2] ?? 0) - (paths[k + 2] ?? 0)) ** 2;
      if (score < best) {
        best = score;
        donor = k;
      }
    }
    // A short trace may be an intentional temple wisp. Only extend it when
    // a long path starts nearby. Transfer the bend, never the follicle.
    if (best > 0.045 ** 2) continue;
    const dx = (rng() - 0.5) * 0.035;
    const dz = (rng() - 0.5) * 0.017;
    const dy = (rng() - 0.5) * 0.025;
    for (let j = 1; j < N; j += 1) {
      const k = i + j * 3;
      const l = donor + j * 3;
      const t = j / (N - 1);
      const fall = smooth(0.12, 0.86, t);
      const anchor = 1 - smooth(0.025, 0.31, t);
      for (let d = 0; d < 3; d += 1)
        paths[k + d] =
          (paths[l + d] ?? 0) + ((paths[i + d] ?? 0) - (paths[donor + d] ?? 0)) * anchor;
      paths[k] = (paths[k] ?? 0) + dx * fall;
      paths[k + 1] = (paths[k + 1] ?? 0) + dy * t * t;
      paths[k + 2] = (paths[k + 2] ?? 0) + dz * fall;
    }
  }
  for (let i = 0; i < paths.length; i += stride) {
    const copy = paths.slice(i, i + stride);
    for (let j = 1; j < N - 1; j += 1) {
      for (let d = 0; d < 3; d += 1) {
        const k = j * 3 + d;
        paths[i + k] = (copy[k] ?? 0) * 0.56 + 0.22 * ((copy[k - 3] ?? 0) + (copy[k + 3] ?? 0));
      }
    }
    // Low-frequency bends follow the lock's height, keeping adjacent fibers together.
    const phase = (paths[i + stride - 3] ?? 0) * 22;
    const front = (paths[i + stride - 1] ?? 0) > 0.04;
    for (let j = 1; j < N; j += 1) {
      const k = i + j * 3;
      const y = 1.61 - (paths[k + 1] ?? 0);
      const wave = smooth(0.06, 0.205, y);
      paths[k] = (paths[k] ?? 0) + wave * (0.01 * sin(y * 36 + phase) + (front ? 0.003 : 0));
      paths[k + 2] =
        (paths[k + 2] ?? 0) + wave * (0.006 * cos(y * 36 + phase) - (front ? 0.009 : 0));
    }
  }
}

// Repair short seam traces in continuous parted cuts. Sample the nearby
// longer paths on the same side, leaving the attachment of each hair fixed.
export function combCrown(paths: Float32Array, bangs = false): void {
  const rng = random(1281);
  const usable: number[] = [];
  for (let p = 0; p < paths.length; p += stride) {
    if ((paths[p + stride - 2] ?? 0) < 1.61) usable.push(p);
  }
  if (usable.length < (paths.length / stride) * 0.28) return;
  for (let p = 0; p < paths.length; p += stride) {
    const tip = p + stride - 3;
    const sweep =
      !bangs &&
      (paths[tip + 2] ?? 0) > 0.077 &&
      (paths[tip + 1] ?? 0) > 1.622 &&
      abs(paths[tip] ?? 0) < 0.052;
    if (!sweep && ((paths[tip + 1] ?? 0) < 1.67 || (paths[p + 1] ?? 0) < 1.68)) continue;
    let best = 0.054 ** 2;
    let donor: number | undefined;
    for (let j = 0; j < 160; j += 1) {
      const q = usable[Math.floor(rng() * usable.length)] ?? 0;
      if ((paths[p] ?? 0) * (paths[q + 15] ?? 0) < 0) continue;
      const score =
        ((paths[p] ?? 0) - (paths[q] ?? 0)) ** 2 +
        ((paths[p + 1] ?? 0) - (paths[q + 1] ?? 0)) ** 2 +
        ((paths[p + 2] ?? 0) - (paths[q + 2] ?? 0)) ** 2;
      if (score < best) {
        best = score;
        donor = q;
      }
    }
    if (donor === undefined) continue;
    for (let j = 1; j < N; j += 1) {
      const anchor = 1 - smooth(0, 0.44, j / (N - 1));
      for (let d = 0; d < 3; d += 1)
        paths[p + j * 3 + d] =
          (paths[donor + j * 3 + d] ?? 0) +
          ((paths[p + d] ?? 0) - (paths[donor + d] ?? 0)) * anchor;
    }
  }
  const tmp = new Float32Array(stride);
  for (let p = 0; p < paths.length; p += stride) {
    // Comb over an ellipsoid toward the point where the lock starts
    // falling freely. Preserve the lower waves and the shape at the tip.
    let end = 1;
    while (end < N - 1 && (paths[p + end * 3 + 1] ?? 0) > 1.617) end += 1;
    const q = p + end * 3;
    if (end >= 4 && (paths[p + 1] ?? 0) > 1.652) {
      const x0 = paths[p] ?? 0;
      const y0 = (paths[p + 1] ?? 0) - 1.61;
      const z0 = (paths[p + 2] ?? 0) - 0.01;
      const x1 = paths[q] ?? 0;
      const y1 = (paths[q + 1] ?? 0) - 1.61;
      const z1 = (paths[q + 2] ?? 0) - 0.01;
      const radius = 1.046 + 0.025 * rng();
      const partDrift =
        (0.006 * sin(p * 17) - 0.002 * Math.sign(x1)) * (1 - smooth(0.003, 0.018, abs(x0)));
      for (let j = 1; j < end; j += 1) {
        const k = p + j * 3;
        const t = j / end;
        const sweep = (!bangs && z1 > 0.06 ? 0.012 : 0) * Math.sign(x1) * sin(PI * t);
        const x = x0 + (x1 - x0) * t + sweep + partDrift * (1 - smooth(0.05, 0.42, t));
        const y = y0 + (y1 - y0) * t;
        const z = z0 + (z1 - z0) * t;
        const r = radius / max(0.55, Math.hypot(x / 0.091, y / 0.121, z / 0.112));
        const w = 0.96 * (1 - smooth(0.63, 1, t));
        paths[k] = (paths[k] ?? 0) + (x * r - (paths[k] ?? 0)) * w;
        paths[k + 1] = (paths[k + 1] ?? 0) + (1.61 + y * r - (paths[k + 1] ?? 0)) * w;
        paths[k + 2] = (paths[k + 2] ?? 0) + (0.01 + z * r - (paths[k + 2] ?? 0)) * w;
      }
    }
    // When a cut has bangs, comb their tips into small neighboring groups.
    // All distances are in head-local meters. Retain the solver's side,
    // width and approximate fringe length rather than clipping to a plane.
    const tip = p + stride - 3;
    if (
      bangs &&
      (paths[tip + 2] ?? 0) > 0.075 &&
      (paths[tip + 1] ?? 0) > 1.6 &&
      (paths[p + 1] ?? 0) > 1.651
    ) {
      const side = Math.sign(paths[p] ?? 0) || Math.sign(paths[tip] ?? 0) || 1;
      const u = min(0.069, abs(paths[tip] ?? 0) * 0.48 + abs(paths[p] ?? 0) * 0.52);
      const lock = 0.009 * Math.round(u / 0.009);
      const extent = 0.001 + 0.82 * u + 0.29 * lock + 0.005 * (rng() - 0.5);
      const x1 = side * extent;
      const y1 =
        0.029 +
        0.002 * cos(lock * 280) +
        0.006 * (rng() - 0.5) +
        0.105 * ((paths[tip + 1] ?? 0) - 1.635);
      const depth = 0.122 + 0.004 * rng() - 0.022 * (extent / 0.076) ** 2;
      const x0 = paths[p] ?? 0;
      const y0 = (paths[p + 1] ?? 0) - 1.61;
      const z0 = paths[p + 2] ?? 0;
      for (let j = 1; j < N; j += 1) {
        const t = j / (N - 1);
        const k = p + j * 3;
        const x = x0 + (x1 - x0) * t + side * 0.001 * sin(PI * t);
        const y = y0 + (y1 - y0) * t;
        const z = z0 + (depth - z0) * t;
        const r = 1 / max(0.6, Math.hypot(x / 0.095, y / 0.126, (z - 0.01) / 0.115));
        const lift = 1 + (r - 1) * (1 - smooth(0.62, 1, t));
        paths[k] = x * lift;
        paths[k + 1] = 1.61 + y * lift;
        paths[k + 2] = 0.01 + (z - 0.01) * lift;
      }
    }
    // Keep the back layers flowing toward the nape. Preserve the end
    // length and the section below the shoulders.
    if (
      (paths[p + 2] ?? 0) < 0.01 &&
      (paths[tip + 2] ?? 0) < -0.035 &&
      (paths[tip + 1] ?? 0) < 1.625
    ) {
      let end = 1;
      while (end < N - 1 && (paths[p + end * 3 + 1] ?? 0) > 1.535) end += 1;
      const q = p + end * 3;
      for (let j = 1; j < end; j += 1) {
        const k = p + j * 3;
        const t = j / end;
        const x = (paths[p] ?? 0) + ((paths[q] ?? 0) - (paths[p] ?? 0)) * t;
        const y = (paths[p + 1] ?? 0) - 1.61 + ((paths[q + 1] ?? 0) - (paths[p + 1] ?? 0)) * t;
        const z = (paths[p + 2] ?? 0) - 0.01 + ((paths[q + 2] ?? 0) - (paths[p + 2] ?? 0)) * t;
        const r = 1.063 / max(0.5, Math.hypot(x / 0.092, max(0, y) / 0.121, z / 0.115));
        const w = 0.83 * (1 - smooth(0.52, 1, t));
        paths[k] = (paths[k] ?? 0) + w * (x * r - (paths[k] ?? 0));
        paths[k + 1] = (paths[k + 1] ?? 0) + w * (1.61 + y * r - (paths[k + 1] ?? 0));
        paths[k + 2] = (paths[k + 2] ?? 0) + w * (0.01 + z * r - (paths[k + 2] ?? 0));
      }
    }
    for (let pass = 0; pass < 5; pass += 1) {
      tmp.set(paths.subarray(p, p + stride));
      for (let j = 3; j < stride - 3; j += 1)
        paths[p + j] = (tmp[j] ?? 0) * 0.5 + ((tmp[j - 3] ?? 0) + (tmp[j + 3] ?? 0)) * 0.25;
    }
  }
}

// AnyHair lock labels can be negative, sparse, or shared by multiple guides.
// Only links[] addresses the editable guide array.
export function hasLockIds(
  { guideLockId, renderLockId }: { guideLockId?: Int32Array; renderLockId?: Int32Array },
  guideCount: number,
  renderCount: number,
): boolean {
  if (guideLockId === undefined && renderLockId === undefined) return false;
  if (
    !(guideLockId instanceof Int32Array) ||
    !(renderLockId instanceof Int32Array) ||
    !guideCount ||
    !renderCount ||
    guideLockId.length !== guideCount ||
    renderLockId.length !== renderCount
  )
    throw new Error("Invalid hair lock IDs.");
  return true;
}

function sampleLockIds(ids: Int32Array, count: number): Int32Array {
  return Int32Array.from({ length: count }, (_, i) => ids[sourceIndex(i, ids.length, count)] ?? 0);
}

export interface ISampledGroom {
  renderCount: number;
  guideCount: number;
  renderOffsets: Int32Array;
  renderPositions: Float32Array;
  guideOffsets: Int32Array;
  guidePositions: Float32Array;
  guideLockId?: Int32Array;
  renderLockId?: Int32Array;
}

export function sampleFibers(groom: ISampledGroom): {
  fibers: Float32Array;
  renderLockId?: Int32Array;
} {
  if (!groom.renderCount || !groom.guideCount)
    throw new Error("No strands found. Check orientation and remove all non-hair geometry.");
  if (
    groom.guideOffsets.length !== groom.guideCount + 1 ||
    groom.renderOffsets.length !== groom.renderCount + 1
  )
    throw new Error("Invalid hair curve counts.");
  const locked = hasLockIds(groom, groom.guideCount, groom.renderCount);
  const m = min(20000, groom.renderCount);
  const fibers = resample(groom.renderPositions, groom.renderOffsets, m);
  return {
    fibers,
    renderLockId: locked && groom.renderLockId ? sampleLockIds(groom.renderLockId, m) : undefined,
  };
}

export function compressSolve(
  groom: ISampledGroom,
  {
    longLocks = false,
    comb = false,
    bangs = false,
  }: { longLocks?: boolean; comb?: boolean; bangs?: boolean } = {},
): {
  src: Float32Array;
  fibers: Float32Array;
  links: Uint16Array;
  guideLockId?: Int32Array;
  renderLockId?: Int32Array;
} {
  const { fibers, renderLockId } = sampleFibers(groom);
  const n = min(guides, groom.guideCount);
  const src = resample(groom.guidePositions, groom.guideOffsets, n);
  for (const paths of [src, fibers]) {
    if (longLocks) smoothLongLocks(paths);
    if (comb) combCrown(paths, bangs);
  }
  const result: {
    src: Float32Array;
    fibers: Float32Array;
    links: Uint16Array;
    guideLockId?: Int32Array;
    renderLockId?: Int32Array;
  } = { src, fibers, links: linkFibers(src, fibers) };
  if (renderLockId) {
    result.guideLockId = groom.guideLockId ? sampleLockIds(groom.guideLockId, n) : undefined;
    result.renderLockId = renderLockId;
  }
  return result;
}

export function linkFibers(src: Float32Array, fibers: Float32Array): Uint16Array {
  const n = src.length / stride;
  const links = new Uint16Array(fibers.length / stride);
  for (let i = 0; i < links.length; i += 1) {
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < n; k += 1) {
      let dist = 0;
      for (const j of [0, 33, stride - 3]) {
        const p = i * stride + j;
        const q = k * stride + j;
        dist +=
          ((fibers[p] ?? 0) - (src[q] ?? 0)) ** 2 +
          ((fibers[p + 1] ?? 0) - (src[q + 1] ?? 0)) ** 2 +
          ((fibers[p + 2] ?? 0) - (src[q + 2] ?? 0)) ** 2;
      }
      if (dist < best) {
        best = dist;
        links[i] = k;
      }
    }
  }
  return links;
}

// Reuse guide IDs for colour. The mask survives density changes and follows
// every follower of a lock in poses, offline exports and motion playback.
export const defaultAccent = "#bc6746";
export function accentMask(s: IHairRecipe): Float32Array {
  const weights = new Float32Array(guides);
  for (const edit of s.edits ?? []) {
    if (edit.op !== "Tint" && edit.op !== "Untint") continue;
    const goal = edit.op === "Tint" ? 1 : 0;
    for (const [id, w] of edit.hits as HairWeightHit[]) {
      weights[id] = (weights[id] ?? 0) + (goal - (weights[id] ?? 0)) * w;
    }
  }
  return weights;
}

export function guideRootPositions(src: Float32Array): Float32Array {
  const count = src.length / stride;
  const roots = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const p = i * stride;
    roots[i * 3] = src[p] ?? 0;
    roots[i * 3 + 1] = src[p + 1] ?? 0;
    roots[i * 3 + 2] = src[p + 2] ?? 0;
  }
  return roots;
}

export function style(
  base: IBaseGroom,
  s: IHairRecipe,
  roots: Float32Array = guideRootPositions(base.src),
): IStyledGroom {
  const { src } = base;
  const out = new Float32Array(src.length);
  const rng = random(3814);
  const holds = new Float32Array(src.length / stride);
  if (roots.length !== holds.length * 3) throw new Error("Invalid hair guide root positions.");
  const zones = new Uint8Array(holds.length);
  const edits = new Map<number, { e: IHairEdit; f: number | number[] }[]>();
  for (const e of s.edits ?? []) {
    if (e.op === "Scissors" || e.op === "Tint" || e.op === "Untint" || e.op === "Refine") continue;
    for (const hit of e.hits ?? []) {
      const i = hit[0] as number;
      const f = hit[1] as number | number[];
      if (!edits.has(i)) edits.set(i, []);
      edits.get(i)?.push({ e, f });
    }
  }
  for (let i = 0; i < holds.length; i += 1) {
    const p = i * stride;
    const side = Math.sign(src[p + 15] ?? 0) || 1;
    const zone = region(src[p + 15] ?? 0, src[p + 17] ?? 0);
    zones[i] = zone;
    const zoneOpts = s.zones?.[String(zone)] ?? {};
    const opts = { ...s, ...zoneOpts } as IHairRecipe;
    const phase = rng() * 6.28;
    holds[i] = opts.hold / 100;
    let length = opts.length / 100;
    for (const { e, f } of edits.get(i) ?? []) {
      const weight = f as number;
      if (e.op === "Cut") length *= 1 - 0.41 * weight;
      if (e.op === "Grow") length *= 1 + 0.22 * weight;
      if (e.op === "Pin") holds[i] = max(holds[i] ?? 0, weight * 0.96);
    }
    length = max(0.09, min(2, length));
    // Leave authored control points untouched on a neutral, unshifted guide.
    if (
      base.strandOnly &&
      length === 1 &&
      !opts.curl &&
      !opts.volume &&
      !opts.part &&
      !edits.has(i) &&
      roots[3 * i] === src[p] &&
      roots[3 * i + 1] === src[p + 1] &&
      roots[3 * i + 2] === src[p + 2]
    ) {
      out.set(src.subarray(p, p + stride), p);
      continue;
    }
    for (let j = 0; j < N; j += 1) {
      const t = j / (N - 1);
      const k = p + 3 * j;
      const u = max(0, t - 0.25) / 0.75;
      const v = max(0, t - min(0.25, t)) * (length - 1) + t;
      const l = max(0, min(N - 2, Math.floor(v * (N - 1))));
      const mix = v * (N - 1) - l;
      for (let d = 0; d < 3; d += 1) {
        const a = p + 3 * l + d;
        const point =
          base.strandOnly && length === 1
            ? (src[k + d] ?? 0)
            : (src[a] ?? 0) + ((src[a + 3] ?? 0) - (src[a] ?? 0)) * mix;
        out[k + d] =
          point + ((roots[3 * i + d] ?? 0) - (src[p + d] ?? 0)) * (1 - smooth(0, 0.29, t));
      }
      const r = opts.curl * 0.00022 * smooth(0, 0.44, t);
      const b = opts.volume * 0.00039 * smooth(0, 0.2, t);
      out[k] =
        (out[k] ?? 0) +
        b * side +
        sin(phase + u * 16) * r +
        opts.part * 0.00045 * sin(PI * t) ** 2 * (1 - u);
      out[k + 1] = (out[k + 1] ?? 0) + b * 0.8 * sin(PI * t);
      out[k + 2] =
        (out[k + 2] ?? 0) + cos(phase + u * 16) * r + b * Math.sign(out[k + 2] ?? 0) * 0.48;
      for (const { e, f } of edits.get(i) ?? []) {
        if (e.op === "Shape") {
          const path = f as number[];
          const first = path[0] as number;
          if (j >= first)
            for (let d = 0; d < 3; d += 1)
              out[k + d] = (out[k + d] ?? 0) + (path[1 + (j - first) * 3 + d] as number) * 0.00001;
          continue;
        }
        const weight = f as number;
        const fall = weight * smooth(0, 0.24, t) * Math.exp(-((t - (e.t ?? 0)) ** 2) / 0.16);
        if (e.op === "Comb" || e.op === "Grab") {
          for (let d = 0; d < 3; d += 1)
            out[k + d] = (out[k + d] ?? 0) + (e.delta?.[d] ?? 0) * fall * (e.op === "Comb" ? t : 1);
        }
        if (e.op === "Puff") {
          out[k] = (out[k] ?? 0) + side * 0.019 * fall;
          out[k + 1] = (out[k + 1] ?? 0) + 0.017 * fall;
        }
        if (e.op === "Smooth" && j > 1) {
          for (let d = 0; d < 3; d += 1)
            out[k + d] =
              (out[k + d] ?? 0) +
              (2 * (out[k + d - 3] ?? 0) - (out[k + d - 6] ?? 0) - (out[k + d] ?? 0)) * 0.42 * fall;
        }
      }
    }
  }
  return { out, holds, zones };
}

export interface IChildrenResult {
  out: Float32Array;
  ids: Uint16Array;
  shade: Float32Array;
  inner: Uint8Array | null;
  widths?: Uint8Array;
}

interface ILayer {
  out: Float32Array;
  inner: Uint8Array;
  phase: Float64Array;
  fly: Uint8Array;
  shade: Float32Array;
  surface: boolean;
}

// The same generator feeds the viewport, card bake and Alembic.
export function children(
  base: IBaseGroom,
  styled: IStyledGroom,
  s: IHairRecipe,
  count: number = s.density,
): IChildrenResult {
  const { src, fibers, links } = base;
  const n = src.length / stride;
  const authored = Boolean(base.strandOnly);
  const follow = !authored && Boolean(fibers && s.fit?.follow);
  const combed = !authored && Boolean(fibers && s.fit?.comb);
  const layer = follow && fibers ? fillLayer(fibers, Boolean(base.widths)) : null;
  const paths = layer?.out ?? fibers;
  const widths = (layer || authored) && base.widths ? new Uint8Array(count * N) : undefined;
  let inner: Uint8Array | null = layer || widths ? new Uint8Array(count) : null;
  const variation = combed ? 0.004 : base.cut === "cascade" ? 0.018 : 0.038;
  const rng = random(746);
  const out = new Float32Array(count * stride);
  const ids = new Uint16Array(count);
  const shade = new Float32Array(count);
  let nextId = 0;
  for (let i = 0; i < count; i += 1) {
    const id = fibers && links ? Math.floor((i * links.length) / count) : 0;
    const g =
      fibers && links
        ? (links[id] ?? 0)
        : base.cut === "cascade"
          ? Math.floor((i * n) / count)
          : i % n;
    ids[i] = g;
    const p = g * stride;
    const narrow = g >= (base.wispStart ?? Number.POSITIVE_INFINITY);
    let phase = 0;
    let fly = 1;
    let a = 0;
    let b = 0;
    let drop = 0;
    if (authored) {
      // Preserve the authored part, length and taper. User edits still move
      // all followers of the selected guide.
      if (widths && base.widths) widths.set(base.widths.subarray(id * N, id * N + N), i * N);
      // Keep phase and shade attached to the same strand at lower density.
      for (; nextId < id; nextId += 1) {
        rng();
        rng();
      }
      nextId = id + 1;
      phase = rng() * 6.28;
      fly = 1;
      shade[i] = 0.72 + rng() * 0.56;
    } else if (layer) {
      phase = layer.phase[id] ?? 0;
      fly = layer.fly[id] ?? 0;
      shade[i] = layer.shade[id] ?? 0;
      if (inner) inner[i] = layer.inner[id] ?? 0;
      if (widths && base.widths) widths.set(base.widths.subarray(id * N, id * N + N), i * N);
    } else {
      const rad = rng() ** 0.55;
      const theta = rng() * 6.283;
      const w = (fibers ? 0.001 : narrow ? 0.0022 : base.cut === "cascade" ? 0.006 : 0.008) * rad;
      phase = rng() * 6.28;
      fly = rng() < 0.026 ? 3 : 1;
      a = w * cos(theta);
      b = w * sin(theta);
      drop = (rng() - 0.5) * variation;
      shade[i] = (0.58 + rng() * 0.9) * (fly > 1 ? 1.23 : 1);
    }
    for (let j = 0; j < N; j += 1) {
      const t = j / (N - 1);
      const k = i * stride + j * 3;
      const l = p + j * 3;
      const lock =
        base.cut === "cascade" ? smooth(0, 0.15, t) * (1 - 0.55 * smooth(0.77, 1, t)) : 1;
      const r = (1 - s.clump * 0.009 * t) * (0.48 + 0.52 * smooth(0, 0.3, t)) * lock;
      const f = (narrow ? 0.000055 : 0.00012) * s.frizz * (t + 0.24) * fly;
      const rootBlend = 1 - smooth(0, 0.29, t);
      for (let d = 0; d < 3; d += 1) {
        let v = styled.out[l + d] ?? 0;
        if (fibers && paths) {
          const original = paths[id * stride + j * 3 + d] ?? 0;
          const off = original - (src[l + d] ?? 0);
          const snap =
            (base.fiberRoots?.[id * 3 + d] ?? fibers[id * stride + d] ?? 0) -
            (fibers[id * stride + d] ?? 0);
          const guideSnap = (styled.out[p + d] ?? 0) - (src[p + d] ?? 0);
          if (base.strandOnly) {
            // Subtract the projected guide at the same precision as style().
            // Transfer only the edit, then apply the follower's own binding.
            const projected = Math.fround((src[l + d] ?? 0) + guideSnap * rootBlend);
            const delta = v - projected + snap * rootBlend - off * s.clump * 0.003 * t;
            v = delta ? original + delta : original;
          } else v += off * (1 - s.clump * 0.003 * t) + (snap - guideSnap) * rootBlend;
        }
        out[k + d] = v;
      }
      if ((fibers && !j) || (authored && !s.frizz)) continue;
      out[k] = (out[k] ?? 0) + a * r + f * sin(phase + 13 * t);
      out[k + 1] = (out[k + 1] ?? 0) + b * r * (1 - t) + drop * t ** 3;
      out[k + 2] = (out[k + 2] ?? 0) + b * r + f * cos(phase + 10 * t);
      if (base.cut === "cascade" && !narrow && j)
        out[k + 2] = (out[k + 2] ?? 0) + a * 0.85 * smooth(0.24, 0.07, t);
    }
  }
  if (combed && !follow) inner = spreadUndercoat(out, false);
  if (inner) for (let i = 0; i < count; i += 1) if (inner[i]) shade[i] = (shade[i] ?? 0) * 0.73;
  const rows = refinementRows(s);
  if (rows) refineFollowers(out, ids, styled.out, rows, stride);
  return { out, ids, shade, inner, widths };
}

// Fan a subset of followers across the lock, keeping the outer detail.
// Work in the local tangent plane so the fill follows the hair around the
// skull, then rides the same guide as the lock when it moves.
function spreadUndercoat(out: Float32Array, follow: boolean): Uint8Array {
  const rng = random(709);
  const copy = new Float32Array(stride);
  const inner = new Uint8Array(out.length / stride);
  const shift = follow ? new Float32Array(stride) : null;
  for (let i = 0; i < inner.length; i += 1) {
    if (rng() > (follow ? 0.55 : 0.49)) continue;
    const p = i * stride;
    const offset = (rng() - 0.5) * (follow ? 0.068 : 0.044);
    copy.set(out.subarray(p, p + stride));
    let u = 0;
    let v = 0;
    let w = 0;
    let arc = 0;
    let peak = 0;
    for (let j = 1; j < N - 1; j += 1) {
      const k = j * 3;
      const x = copy[k] ?? 0;
      const y = max(0, (copy[k + 1] ?? 0) - 1.61);
      const z = (copy[k + 2] ?? 0) - 0.01;
      const a = max(k - 9, 0);
      const b = min(k + 9, stride - 3);
      const tx = (copy[b] ?? 0) - (copy[a] ?? 0);
      const ty = (copy[b + 1] ?? 0) - (copy[a + 1] ?? 0);
      const tz = (copy[b + 2] ?? 0) - (copy[a + 2] ?? 0);
      const ax = y * tz - z * ty;
      const ay = z * tx - x * tz;
      const az = x * ty - y * tx;
      const norm = max(0.0004, Math.hypot(ax, ay, az));
      u = u * 0.58 + (0.42 * ax) / norm;
      v = v * 0.58 + (0.42 * ay) / norm;
      w = w * 0.58 + (0.42 * az) / norm;
      const reach = Math.hypot(
        x - (copy[0] ?? 0),
        (copy[k + 1] ?? 0) - (copy[1] ?? 0),
        (copy[k + 2] ?? 0) - (copy[2] ?? 0),
      );
      const taper = 1 - smooth(follow ? 0.7 : 0.64, 1, j / (N - 1));
      if (!follow) {
        const spread =
          offset * smooth(0, 0.048, reach) * taper * (1 - 0.64 * smooth(0.064, 0.104, z));
        out[p + k] = (out[p + k] ?? 0) + u * spread;
        out[p + k + 1] = (out[p + k + 1] ?? 0) + v * spread;
        out[p + k + 2] = (out[p + k + 2] ?? 0) + w * spread;
        continue;
      }
      // A curl can turn back toward its own root. Use the travelled
      // distance as well as the chord so its inner layer stays continuous.
      arc += Math.hypot(
        x - (copy[k - 3] ?? 0),
        (copy[k + 1] ?? 0) - (copy[k - 2] ?? 0),
        (copy[k + 2] ?? 0) - (copy[k - 1] ?? 0),
      );
      // Fade the fill away from the head to avoid widening free tips.
      const radius = Math.hypot(x / 0.09, y / 0.121, z / 0.109);
      const scalp =
        smooth(-0.115, -0.052, (copy[k + 1] ?? 0) - 1.61) * (1 - smooth(1.22, 1.95, radius));
      const weight =
        smooth(0, 0.045, (arc + reach) / 2) *
        taper *
        (1 - 0.55 * smooth(0.064, 0.104, z)) *
        (0.16 + 0.84 * scalp);
      const spread = offset * weight;
      const pull = 0.36 * weight * scalp * min(0.15, max(0, 1 - 1.025 / radius));
      if (shift) {
        shift[k] = u * spread - x * pull;
        shift[k + 1] = v * spread - y * pull;
        shift[k + 2] = w * spread - z * pull;
      }
      peak = max(peak, weight);
    }
    if (follow && shift) {
      if (peak < 0.06) continue;
      // Smooth only the offsets, in both directions, with fixed ends.
      for (let j = 3; j < stride - 3; j += 1)
        shift[j] = 0.68 * (shift[j] ?? 0) + 0.32 * (shift[j - 3] ?? 0);
      for (let j = stride - 4; j >= 3; j -= 1)
        shift[j] = 0.68 * (shift[j] ?? 0) + 0.32 * (shift[j + 3] ?? 0);
      for (let j = 3; j < stride - 3; j += 1) out[p + j] = (out[p + j] ?? 0) + (shift[j] ?? 0);
    }
    inner[i] = 1;
  }
  return inner;
}

// Preserve free locks. The same hairline as the built-in cuts defines where
// extra coverage is useful. Fade across the brow, nape and outer volume.
// This only scales the displacement of the inner layer, never the source.
const forehead = Float32Array.from({ length: 256 }, (_, i) =>
  hairline((i / 256 - 0.5) * 2 * PI, false),
);

function support(p: Float32Array, k: number): number {
  const x = (p[k] ?? 0) / 0.09;
  const y = ((p[k + 1] ?? 0) - 1.61) / 0.111;
  const z = ((p[k + 2] ?? 0) - 0.01) / 0.105;
  const horizontal = Math.sqrt(x * x + z * z);
  const radius = Math.sqrt(x * x + y * y + z * z);
  const angle = (Math.atan2(x, z) * (256 / (2 * PI)) + 128) | 0;
  const above = Math.atan2(y, horizontal) - (forehead[angle & 255] ?? 0);
  const face = smooth(0.17, 0.68, z / (horizontal + 1e-6));
  return (
    (1 - face * (1 - smooth(-0.38, 0.02, above))) *
    (1 - smooth(1.6, 2.2, radius)) *
    smooth(-1, -0.65, y)
  );
}

function limitFill(out: Float32Array, inner: Uint8Array, source: Float32Array): void {
  const weight = new Float32Array(N);
  for (let i = 0; i < inner.length; i += 1) {
    if (!inner[i]) continue;
    const p = i * stride;
    for (let j = 1; j < N - 1; j += 1) {
      const k = p + j * 3;
      // Evaluate both positions so a free curl cannot be pulled into the
      // cap and a scalp strand cannot be pushed out over an eye.
      weight[j] = 0.03 + 0.97 * min(support(source, k), support(out, k));
    }
    weight[0] = weight[1] ?? 0;
    weight[N - 1] = weight[N - 2] ?? 0;
    for (let j = 1; j < N - 1; j += 1)
      weight[j] = 0.7 * (weight[j] ?? 0) + 0.3 * (weight[j - 1] ?? 0);
    for (let j = N - 2; j > 0; j -= 1)
      weight[j] = 0.7 * (weight[j] ?? 0) + 0.3 * (weight[j + 1] ?? 0);
    for (let j = 3; j < stride - 3; j += 1) {
      const w = weight[(j / 3) | 0] ?? 0;
      out[p + j] = (source[p + j] ?? 0) + ((out[p + j] ?? 0) - (source[p + j] ?? 0)) * w;
    }
  }
}

// The density field and follower positions belong to the imported rest
// shape. Reuse them for brush strokes and density changes. Sample original
// IDs so a strand keeps its layer when the preview count changes.
const importedLayers = new WeakMap<Float32Array, ILayer>();

function fillLayer(fibers: Float32Array, surface: boolean): ILayer {
  let layer = importedLayers.get(fibers);
  if (!layer || layer.surface !== surface) {
    // The scalp solver already allocated a second layer at uncovered
    // roots. A second lateral spread would move stubble over the ears.
    const out = surface ? fibers : fibers.slice();
    const inner = surface ? new Uint8Array(fibers.length / stride) : spreadUndercoat(out, true);
    if (surface) inner.fill(1, surfaceCount(inner.length));
    else {
      balance(out, inner);
      limitFill(out, inner, fibers);
      alignFlow(out, N, inner);
    }
    // Keep the six draws of the full-density sequence. A density
    // adjustment must not reroll colour or frizz for surviving fibers.
    const rng = random(746);
    const n = inner.length;
    const phase = new Float64Array(n);
    const fly = new Uint8Array(n);
    const shade = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      rng();
      rng();
      phase[i] = rng() * 6.28;
      fly[i] = rng() < 0.026 ? 3 : 1;
      rng();
      shade[i] = (0.58 + rng() * 0.9) * ((fly[i] ?? 0) > 1 ? 1.23 : 1);
    }
    layer = { out, inner, phase, fly, shade, surface };
    importedLayers.set(fibers, layer);
  }
  return layer;
}

// Even out the fill across each lock without redirecting the visible
// surface. Deposit length on a spherical shell so parallel layers count
// together. Trilinear sampling avoids a seam at the part or the poles.
function balance(out: Float32Array, inner: Uint8Array): void {
  // The reference shell is 100 mm in radius with 10 mm grid spacing.
  const width = 25;
  const plane = width * width;
  const field = new Float32Array(plane * width);
  const offset = new Float32Array(stride);
  function sample(x: number, y: number, z: number, value = 0): number {
    const scale = 10 / max(0.03, Math.sqrt(x * x + y * y + z * z));
    const a = 12 + x * scale;
    const b = 12 + y * scale;
    const c = 12 + z * scale;
    const base = (a | 0) + (b | 0) * width + (c | 0) * plane;
    const u = a - (a | 0);
    const v = b - (b | 0);
    const w = c - (c | 0);
    let sum = 0;
    for (let n = 0; n < 8; n += 1) {
      const id = base + (n & 1) + (n & 2 ? width : 0) + (n & 4 ? plane : 0);
      const weight = (n & 1 ? u : 1 - u) * (n & 2 ? v : 1 - v) * (n & 4 ? w : 1 - w);
      if (value) field[id] = (field[id] ?? 0) + weight * value;
      else sum += (field[id] ?? 0) * weight;
    }
    return sum;
  }
  for (let i = 0; i < out.length; i += stride) {
    for (let k = i + 3; k < i + stride; k += 3) {
      const x = out[k] ?? 0;
      const y = (out[k + 1] ?? 0) - 1.61;
      const z = (out[k + 2] ?? 0) - 0.01;
      if (y < -0.115) continue;
      const dx = x - (out[k - 3] ?? 0);
      const dy = (out[k + 1] ?? 0) - (out[k - 2] ?? 0);
      const dz = (out[k + 2] ?? 0) - (out[k - 1] ?? 0);
      const length = Math.sqrt(dx * dx + dy * dy + dz * dz) * 100;
      const n = min(4, max(1, Math.ceil(length)));
      for (let j = 0; j < n; j += 1) {
        const t = (j + 0.5) / n;
        sample(x - t * dx, y - t * dy, z - t * dz, length / n);
      }
    }
  }
  for (let i = 0; i < inner.length; i += 1) {
    if (!inner[i]) continue;
    const p = i * stride;
    offset.fill(0);
    let arc = 0;
    for (let k = 3; k < stride - 3; k += 3) {
      const j = p + k;
      const x = out[j] ?? 0;
      const y = (out[j + 1] ?? 0) - 1.61;
      const z = (out[j + 2] ?? 0) - 0.01;
      if (y < -0.105) continue;
      const r = Math.sqrt(x * x + y * y + z * z);
      if (r < 0.05 || r > 0.18) continue;
      arc += Math.hypot(
        x - (out[j - 3] ?? 0),
        (out[j + 1] ?? 0) - (out[j - 2] ?? 0),
        (out[j + 2] ?? 0) - (out[j - 1] ?? 0),
      );
      const a = max(p, j - 6);
      const b = min(p + stride - 3, j + 6);
      const dx = (out[b] ?? 0) - (out[a] ?? 0);
      const dy = (out[b + 1] ?? 0) - (out[a + 1] ?? 0);
      const dz = (out[b + 2] ?? 0) - (out[a + 2] ?? 0);
      const u = y * dz - z * dy;
      const v = z * dx - x * dz;
      const w = x * dy - y * dx;
      const size = max(0.00015, Math.sqrt(u * u + v * v + w * w));
      const step = 0.012 / size;
      const left = sample(x - u * step, y - v * step, z - w * step);
      const right = sample(x + u * step, y + v * step, z + w * step);
      if (!left || !right) continue;
      // Taper at unsupported edges, the neck, roots and tips. Keep the
      // redistributed hair slightly inside the detail layer.
      const weight =
        0.02 *
        smooth(0, 0.028, arc) *
        (1 - smooth(0.84, 1, k / (stride - 3))) *
        smooth(-0.105, -0.028, y) *
        (1 - smooth(0.125, 0.18, r)) *
        smooth(0, 1, min(left, right)) *
        smooth(0, 7, sample(x, y, z));
      const across = (weight * (left - right)) / (left + right) / size;
      const below = (0.22 * weight) / r;
      offset[k] = u * across - x * below;
      offset[k + 1] = v * across - y * below;
      offset[k + 2] = w * across - z * below;
    }
    for (let k = 3; k < stride - 3; k += 1)
      offset[k] = 0.45 * (offset[k] ?? 0) + 0.55 * (offset[k - 3] ?? 0);
    for (let k = stride - 4; k >= 3; k -= 1)
      offset[k] = 0.45 * (offset[k] ?? 0) + 0.55 * (offset[k + 3] ?? 0);
    for (let k = 3; k < stride - 3; k += 1) out[p + k] = (out[p + k] ?? 0) + (offset[k] ?? 0);
  }
}

// Suppress unused import warning if the union is only referenced for docs.
export type { HairEditHit };
