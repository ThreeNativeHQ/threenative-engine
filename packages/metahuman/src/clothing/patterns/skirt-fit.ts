/**
 * Pencil-of-planes skirt guide (PRD-1014).
 *
 * Ported from Humanoit `src/skirt/fit.js` (MIT): the body is sampled into 35 horizontal rings of 80
 * rays (a 35×80 convex half-space envelope) around a shared pleat axis that stays outside the pattern
 * even on a bent hip, so ring inversion in a deep squat cannot happen. The skirt hangs from the
 * widest section above each point, with the hand envelope compressing the fold before its lip.
 */
import { Vector3 } from "three";

export const TAU = Math.PI * 2;
const sin = Math.sin;
const cos = Math.cos;
const min = Math.min;
const max = Math.max;

/** Smoothstep from `a` to `b` clamped to 0..1. */
export function smooth(a: number, b: number, t: number): number {
  let v = max(0, min(1, (t - a) / (b - a)));
  v = v * v * (3 - 2 * v);
  return v;
}

const rays = 80;
const levels = 32;
const rows = levels + 3;
const sx = Float64Array.from({ length: rays }, (_, i) => sin((i * TAU) / rays));
const sz = Float64Array.from({ length: rays }, (_, i) => cos((i * TAU) / rays));
const invCos = Float64Array.from(
  { length: rays / 2 - 1 },
  (_, i) => 1 / cos(((i + 1 - rays / 4) * TAU) / rays),
);
const V = (): Vector3 => new Vector3();
const get = (p: Float32Array, i: number): Vector3 => V().fromArray(p, 3 * i);

/** Body data the guide slices: neutral anchor positions and their triangles. */
export interface ISkirtBody {
  readonly anchor: Float32Array;
  readonly triangles: Uint32Array;
}

/** Posed frame data: positions, joint positions (3 per joint), stature and waist samples. */
export interface ISkirtFrame {
  readonly positions: Float32Array;
  readonly joints: Float32Array;
  readonly stature: number;
  readonly samples: readonly (readonly (readonly number[])[])[];
}

/** Joint indices the guide needs, looked up by name from `body.jointNames`. */
export interface ISkirtBoneIndices {
  readonly thigh_l: number;
  readonly thigh_r: number;
  readonly calf_l: number;
  readonly calf_r: number;
  readonly foot_l: number;
  readonly foot_r: number;
}

/** A frame basis: plane normal, right axis, front axis and origin. */
export interface ISkirtBasis {
  n: Vector3;
  x: Vector3;
  z: Vector3;
  o: Vector3;
}

export const basis = (): ISkirtBasis => ({ n: V(), x: V(), z: V(), o: V() });

export interface ISkirtProfile {
  frame(t: number, out: ISkirtBasis): ISkirtBasis;
  top: Vector3;
  finish: Vector3;
  span: number;
  scale: number;
  up: Vector3;
  bottomUp: Vector3;
  flex: number;
  seat: number;
}

export interface ISkirtFit {
  update(m: ISkirtFrame, length: number, volume?: number): ISkirtProfile;
  radial(t: number, a: number, gather: number): number;
}

// The neutral coordinates identify connected surfaces by topology, independent
// of height, shape and pose. Edges are stored once, not once per triangle.
function edges(body: ISkirtBody, long: boolean) {
  const { anchor, triangles } = body;
  const seen = new Set<number>();
  const trunk: number[] = [];
  const arms: number[] = [];
  const ids: number[] = [];
  const zone = new Uint8Array(anchor.length / 3);
  for (let i = 0; i < zone.length; i += 1) {
    const x = Math.abs(anchor[3 * i] as number);
    const y = anchor[3 * i + 1] as number;
    if (x < 0.226 && y > (long ? 0.035 : 0.245) && y < 1.271) zone[i] = 1;
    else if (x > 0.233 && y > 0.72 && y < 1.275) zone[i] = 2;
    if (zone[i]) ids.push(i);
  }
  for (let i = 0; i < triangles.length; i += 3)
    for (let j = 0; j < 3; j += 1) {
      const a = triangles[i + j] as number;
      const b = triangles[i + ((j + 1) % 3)] as number;
      if (!zone[a] || zone[a] !== zone[b]) continue;
      const k = min(a, b) * zone.length + max(a, b);
      if (seen.has(k)) continue;
      seen.add(k);
      (zone[a] === 1 ? trunk : arms).push(a, b);
    }
  return { trunk: Int32Array.from(trunk), arms: Int32Array.from(arms), ids: Int32Array.from(ids) };
}

// Sample the body's actual waist measurement through its barycentric cuts.
// The hem follows the average heading of the thighs rather than world down.
function guide(
  m: ISkirtFrame,
  bones: ISkirtBoneIndices,
  length: number,
  long: boolean,
): ISkirtProfile {
  const { positions: p, joints: j } = m;
  const waist = (m.samples[4] ?? []).map((sample) => {
    const i = sample[0] as number;
    const k = sample[1] as number;
    const l = sample[2] as number;
    const a = sample[3] as number;
    const b = sample[4] as number;
    const c = sample[5] as number;
    return get(p, i).multiplyScalar(a).addScaledVector(get(p, k), b).addScaledVector(get(p, l), c);
  });
  const top = waist.reduce((v, x) => v.add(x), V()).multiplyScalar(1 / Math.max(1, waist.length));
  const up = V();
  for (let i = 0; i < waist.length; i += 1)
    up.add(
      (waist[i] as Vector3)
        .clone()
        .sub(top)
        .cross((waist[(i + 1) % waist.length] as Vector3).clone().sub(top)),
    );
  up.normalize();
  const l = get(j, bones.thigh_l);
  const r = get(j, bones.thigh_r);
  const hip = l.clone().lerp(r, 0.5);
  const knee = get(j, bones.calf_l).lerp(get(j, bones.calf_r), 0.5);
  if (up.dot(top.clone().sub(hip)) < 0) up.negate();
  const scale = max(0.74, min(1.28, m.stature / 174));
  top.addScaledVector(up, 0.0115 * scale);
  const finish = long
    ? knee
        .clone()
        .lerp(get(j, bones.foot_l).lerp(get(j, bones.foot_r), 0.5), 0.535 + 0.389 * length)
    : hip.clone().lerp(knee, 0.523 + 0.126 * length);
  const shin = hip.clone().sub(knee).normalize();
  const flex = long ? 0 : 1 - smooth(0.2, 0.92, up.dot(shin));
  const bottomUp = long
    ? V().set(0, 1, 0)
    : up
        .clone()
        .lerp(shin, 0.715 - 0.135 * flex)
        .normalize();
  const side = l.clone().sub(r).normalize();
  const axis = top.clone().sub(finish);
  // Intermediate pleat rings belong to a pencil of planes. The shared axis
  // stays outside the pattern even on a bent hip, so the rings cannot invert.
  const d0 = axis.dot(up);
  const d1 = axis.dot(bottomUp);
  const span = top.distanceTo(hip) + hip.distanceTo(finish);
  const mid = top.distanceTo(hip) / max(0.001, span);
  const offset = hip.clone().sub(top.clone().lerp(finish, mid));
  function frame(t: number, out: ISkirtBasis): ISkirtBasis {
    const { n, x, z, o } = out;
    n.copy(up).lerp(bottomUp, t).normalize();
    z.crossVectors(side, n).normalize();
    x.crossVectors(n, z).normalize();
    const s = (t * d1) / ((1 - t) * d0 + t * d1);
    o.copy(top).lerp(finish, s);
    const bend = sin(Math.PI * t) * 0.86;
    o.addScaledVector(offset, bend).addScaledVector(n, -bend * offset.dot(n));
    return out;
  }
  return {
    frame,
    top,
    finish,
    span,
    scale,
    up,
    bottomUp,
    flex,
    seat: long ? 1 - smooth(0.22, 0.9, up.dot(shin)) : 0,
  };
}

/** Build the pencil-of-planes skirt guide for a body and its bone index table. */
export function makeFit(body: ISkirtBody, bones: ISkirtBoneIndices, long = false): ISkirtFit {
  const { trunk, arms, ids } = edges(body, long);
  const count = body.anchor.length / 3;
  const first = new Float64Array(count);
  const step = new Float64Array(count);
  const split = new Uint8Array(count);
  const planes = Array.from({ length: rows }, basis);
  const supports = new Float64Array(rows * rays);
  const cut = new Float64Array(rows * rays);
  const stop = new Float64Array(rows * rays);
  const base = new Float64Array(rows * rays);
  const limit = new Float64Array(rows * rays);
  const temp = new Float64Array(rows * rays);

  function update(m: ISkirtFrame, length: number, volume = 0): ISkirtProfile {
    const profile = guide(m, bones, length, long);
    const p = m.positions;
    const { scale, top, finish, up, bottomUp } = profile;
    stop.fill(2);
    supports.fill(-1);
    for (let j = 0; j < rows; j += 1) profile.frame(j / levels, planes[j] as ISkirtBasis);
    // The intersection planes vary linearly before normalisation. Each
    // vertex therefore changes side at most once, so an edge only needs
    // testing on the handful of rings between its endpoints' sign changes.
    for (let k = 0; k < ids.length; k += 1) {
      const i = ids[k] as number;
      const q = 3 * i;
      const a =
        ((p[q] as number) - top.x) * up.x +
        ((p[q + 1] as number) - top.y) * up.y +
        ((p[q + 2] as number) - top.z) * up.z;
      first[i] = a;
      const b =
        ((p[q] as number) - finish.x) * bottomUp.x +
        ((p[q + 1] as number) - finish.y) * bottomUp.y +
        ((p[q + 2] as number) - finish.z) * bottomUp.z;
      const d = (b - a) / levels;
      step[i] = d;
      const changes = a > 0 !== a + (rows - 1) * d > 0;
      split[i] = changes
        ? min(rows, max(1, d > 0 ? Math.floor(-a / d) + 1 : Math.ceil(-a / d)))
        : rows;
    }
    function intersect(a: number, b: number, low: number, high: number, hand: boolean): void {
      for (let j = low; j < high; j += 1) {
        const start = j * rays;
        const { x, z, o } = planes[j] as ISkirtBasis;
        const da = (first[a] as number) + j * (step[a] as number);
        const db = (first[b] as number) + j * (step[b] as number);
        if (da > 0 === db > 0) continue;
        const w = da / (da - db);
        const v = 1 - w;
        const l = 3 * a;
        const h = 3 * b;
        const u = (p[l] as number) * v + (p[h] as number) * w - o.x;
        const y = (p[l + 1] as number) * v + (p[h + 1] as number) * w - o.y;
        const q = (p[l + 2] as number) * v + (p[h + 2] as number) * w - o.z;
        const right = x.x * u + x.y * y + x.z * q;
        const front = z.x * u + z.y * y + z.z * q;
        if (!hand) {
          for (let i = 0; i < rays; i += 1)
            supports[start + i] = max(
              supports[start + i] as number,
              (sx[i] as number) * right + (sz[i] as number) * front,
            );
        } else {
          const distance = Math.sqrt(right * right + front * front);
          if (distance > 0.39) continue;
          const ray = Math.round((Math.atan2(right, front) * rays) / TAU) + rays;
          for (let d = -3; d <= 3; d += 1) {
            const id = start + ((ray + d) % rays);
            stop[id] = min(
              stop[id] as number,
              distance - (long ? 0.021 : 0.012) * scale + 0.0023 * d * d,
            );
          }
        }
      }
    }
    for (const part of [trunk, arms])
      for (let k = 0; k < part.length; k += 2) {
        const a = part[k] as number;
        const b = part[k + 1] as number;
        const lo = min(split[a] as number, split[b] as number);
        const hi = max(split[a] as number, split[b] as number);
        if ((first[a] as number) > 0 === (first[b] as number) > 0) {
          if (lo < hi) intersect(a, b, lo, hi, part === arms);
        } else {
          intersect(a, b, 0, lo, part === arms);
          if (hi < rows) intersect(a, b, hi, rows, part === arms);
        }
      }
    for (let j = 0; j < rows; j += 1) {
      const start = j * rays;
      // In a deep squat the outer-thigh cross section can peak between two
      // cuts. Add local ease there while preserving the original standing hem.
      const squat =
        smooth(0.71, 1, profile.flex) *
        smooth(0.05, 0.21, j / levels) *
        smooth(0.87, 0.59, j / levels);
      const seam = (long ? 0.01 : 0.00625 + 0.011 * squat) * scale;
      // Intersection of the support half-spaces encloses both legs, including
      // the gap between them, without shrinking into the body between samples.
      for (let i = 0; i < rays; i += 1) {
        let radius = 2;
        for (let k = 0; k < invCos.length; k += 1) {
          const id = (i + k + 1 + (3 * rays) / 4) % rays;
          radius = min(radius, ((supports[start + id] as number) + seam) * (invCos[k] as number));
        }
        cut[start + i] = max(0.043, radius);
      }
    }
    // Extend the hand limit a few rings beyond the fingertips. Without this
    // falloff a fold can double back as it regains its full depth at a fingertip.
    for (let j = 0; j < rows; j += 1)
      for (let d = 0; d < 2; d += 1) {
        const dir = d === 0 ? 1 : -1;
        let k = j * rays + (d === 0 ? 0 : rays - 1);
        let prev = stop[j * rays + (d === 0 ? rays - 1 : 0)] as number;
        for (let i = 0; i < rays + 8; i += 1) {
          if (i === rays) k -= rays * dir;
          prev = stop[k] = min(stop[k] as number, prev + 0.009 * scale);
          k += dir;
        }
      }
    for (let k = rays; k < stop.length; k += 1)
      stop[k] = min(stop[k] as number, (stop[k - rays] as number) + 0.007 * scale);
    for (let k = stop.length - rays - 1; k >= 0; k -= 1)
      stop[k] = min(stop[k] as number, (stop[k + rays] as number) + 0.007 * scale);
    // Hang from the widest section above each point and let the pleats
    // open gradually. The hand envelope compresses the fold before its lip.
    for (let i = 0; i < rays; i += 1) {
      let last = 0;
      const angle = (i * TAU) / rays;
      const front = profile.flex * smooth(0.04, 0.79, sz[i] as number);
      const rear = profile.flex * smooth(0.12, -0.79, sz[i] as number);
      for (let j = 0; j < rows; j += 1) {
        const k = j * rays + i;
        const t = j / levels;
        const lower = smooth(0.28, 0.85, t);
        // Deep hip flexion shortens the front and draws the cloth across the
        // thighs. The skirt can turn inward there and fall clear at the back.
        const drop = max(cut[k] as number, last - (0.00026 + 0.016 * front) * scale);
        last = drop;
        const roll =
          0.009 * sin(4 * angle + 0.5 + 2.4 * t) +
          0.006 * cos(8 * angle + 1 - 3 * t) +
          0.003 * sin(11 * angle - 0.1);
        const flare =
          scale *
          ((0.004 * lower +
            (0.026 + (long ? 0.035 + 0.035 * volume : 0)) * t * t * t +
            roll * smooth(0.37, 1, t)) *
            (1 - 0.94 * front) +
            0.034 * rear * smooth(0.52, 1, t));
        const space = stop[k] as number;
        const expansion = long ? smooth(0.009, 0.051, (space - (cut[k] as number)) / scale) : 0;
        const bodyRadius =
          (cut[k] as number) +
          (0.0012 +
            (long
              ? 0.012 * expansion * smooth(0.29, 0.52, t) +
                0.027 * profile.seat * smooth(0.09, 0.25, t)
              : 0)) *
            scale;
        const r = max(bodyRadius, drop + flare);
        base[k] = min(r, max(bodyRadius, space - 0.019 * scale * lower));
        limit[k] = min(
          ((long ? 0.054 + 0.021 * volume : 0.037) - 0.024 * front) * scale,
          max(0.0038 * scale, 0.88 * (space - (base[k] as number))),
        );
      }
    }
    for (let pass = 0; pass < 3; pass += 1) {
      for (let k = 0; k < base.length; k += 1) {
        const j = k % rays;
        const l = k + (j === 0 ? rays - 1 : -1);
        const r = k + (j === rays - 1 ? 1 - rays : 1);
        const a = k >= rays ? k - rays : k;
        const b = k + rays < base.length ? k + rays : k;
        temp[k] = max(
          cut[k] as number,
          (base[k] as number) * 0.38 +
            0.19 * ((base[l] as number) + (base[r] as number)) +
            0.12 * ((base[a] as number) + (base[b] as number)),
        );
      }
      base.set(temp);
      for (let k = 0; k < limit.length; k += 1) {
        const j = k % rays;
        const l = k + (j === 0 ? rays - 1 : -1);
        const r = k + (j === rays - 1 ? 1 - rays : 1);
        const a = k >= rays ? k - rays : k;
        const b = k + rays < limit.length ? k + rays : k;
        temp[k] = min(
          (limit[k] as number) + 0.00035,
          (limit[k] as number) * 0.36 +
            0.16 *
              ((limit[l] as number) +
                (limit[r] as number) +
                (limit[a] as number) +
                (limit[b] as number)),
        );
      }
      limit.set(temp);
    }
    return profile;
  }
  function radial(t: number, a: number, gather: number): number {
    const row = max(0, min(rows - 1.0001, t * levels));
    const j = row | 0;
    const b = row - j;
    const col = ((((a * rays) / TAU + rays * 2) % rays) + rays) % rays;
    const i = col | 0;
    const u = col - i;
    const l = j * rays + i;
    const r = i === rays - 1 ? l - rays + 1 : l + 1;
    const x = (base[l] as number) + ((base[r] as number) - (base[l] as number)) * u;
    const y =
      (base[l + rays] as number) + ((base[r + rays] as number) - (base[l + rays] as number)) * u;
    const lo = (limit[l] as number) + ((limit[r] as number) - (limit[l] as number)) * u;
    const hi =
      (limit[l + rays] as number) + ((limit[r + rays] as number) - (limit[l + rays] as number)) * u;
    return x + (y - x) * b + gather * (lo + (hi - lo) * b);
  }
  return { update, radial };
}
