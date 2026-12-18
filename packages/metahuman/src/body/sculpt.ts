import { smooth } from "../dna/mesh.js";
import type { IBodyTopology } from "./archive.js";
import type { IBodyBindFrame } from "./pipeline.js";
import { shinDisplacement, shinGain } from "./shin.js";
import { bodySilhouette } from "./silhouette.js";

export interface IBodySculptControls {
  readonly contour?: number;
  readonly ankles?: number;
  readonly feet?: number;
  readonly length?: number;
  readonly instep?: number;
  readonly head?: number;
  readonly hands?: number;
  readonly taper?: number;
  readonly deltoid?: number;
  readonly posture?: number;
  readonly abdomen?: number;
  readonly shinDefinition?: number;
  readonly armProfile?: number;
  readonly forearmProfile?: number;
  readonly armCap?: number;
  readonly wristTaper?: number;
  readonly forearmTaper?: number;
  readonly armMask?: Float32Array;
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(v, b));
interface ILegRow {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
const legCache = new WeakMap<IBodyTopology, Float32Array>();
function legCoordinates(data: IBodyTopology) {
  const cached = legCache.get(data);
  if (cached) return cached;
  // Find the medial axis of the neutral shin and thigh in 1 cm sections.
  const p = data.neutral;
  const N = 82;
  const rows = Array.from({ length: N }, (_, i) => ({
    y: i,
    x0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    z0: Number.POSITIVE_INFINITY,
    z1: Number.NEGATIVE_INFINITY,
  }));
  for (let i = 0; i < data.triangles.length; i += 3) {
    const a = 3 * (data.triangles[i] as number);
    if ((p[a + 1] as number) > 0.89 || (p[a] as number) < 0) continue;
    for (let q = 0; q < 3; q++) {
      const j = 3 * (data.triangles[i + q] as number);
      const k = 3 * (data.triangles[i + ((q + 1) % 3)] as number);
      const lo = (p[j + 1] as number) * 100;
      const hi = (p[k + 1] as number) * 100;
      for (let h = Math.max(0, Math.ceil(lo)); h < hi && h < N; h++) {
        const u = (h - lo) / (hi - lo);
        const x = (p[j] as number) + ((p[k] as number) - (p[j] as number)) * u;
        const z = (p[j + 2] as number) + ((p[k + 2] as number) - (p[j + 2] as number)) * u;
        if (x < 0) continue;
        const r = rows[h] as ILegRow;
        r.x0 = Math.min(x, r.x0);
        r.x1 = Math.max(x, r.x1);
        r.z0 = Math.min(z, r.z0);
        r.z1 = Math.max(z, r.z1);
      }
    }
  }
  const axis = new Float32Array(data.vertexCount * 2);
  for (let i = 0, j = 0; i < p.length; i += 3, j += 2) {
    const h = clamp(100 * (p[i + 1] as number), 2, 79.9);
    const a = rows[Math.floor(h)];
    const b = rows[Math.ceil(h)];
    const u = h - Math.floor(h);
    const t = (k: keyof ILegRow) => (a as ILegRow)[k] * (1 - u) + (b as ILegRow)[k] * u;
    const xSpan = t("x1") - t("x0");
    const zSpan = t("z1") - t("z0");
    if (Number.isFinite(xSpan) && xSpan > 0)
      axis[j] = clamp((2 * Math.abs(p[i] as number) - t("x0") - t("x1")) / xSpan, -1, 1);
    if (Number.isFinite(zSpan) && zSpan > 0)
      axis[j + 1] = clamp((2 * (p[i + 2] as number) - t("z0") - t("z1")) / zSpan, -1, 1);
  }
  legCache.set(data, axis);
  return axis;
}
const bell = (v: number, c: number, w: number) => Math.exp(-(((v - c) / w) ** 2));
export function sculptBodyBind(
  data: IBodyTopology,
  rest: IBodyBindFrame,
  detail: IBodySculptControls,
) {
  const { armMask, ...values } = detail;
  if (
    !Object.values(values).every(
      (value) => value === undefined || (Number.isFinite(value) && Math.abs(value) <= 100),
    ) ||
    (armMask &&
      (armMask.length !== data.vertexCount ||
        armMask.some((w) => !Number.isFinite(w) || w < 0 || w > 1)))
  ) {
    throw new RangeError("Invalid bind-space sculpt controls");
  }
  if (!Object.values(values).some(Boolean)) return;
  const { positions: p, joints } = rest;
  const origin = joints.slice();
  const anchor = data.neutral;
  const axis = legCoordinates(data);
  const ids = ["foot_l", "foot_r", "hand_l", "hand_r", "head"].map(
    (name) => 3 * (rest.jointNames?.indexOf(name) ?? -1),
  );
  const shape = (detail.contour || 0) * 0.01;
  const ankles = (detail.ankles || 0) * 0.01;
  const width = (detail.feet || 0) * 0.002;
  const length = (detail.length || 0) * 0.0018;
  const instep = (detail.instep || 0) * 0.01;
  const head = (detail.head || 0) * 0.0012;
  const hands = (detail.hands || 0) * 0.0018;
  const taper = (detail.taper || 0) * 0.01;
  const deltoid = (detail.deltoid || 0) * 0.01;
  const post = (detail.posture || 0) * 0.01;
  const abd = (detail.abdomen || 0) * 0.01;
  const shin = shinGain(detail);
  function resize(a: Float32Array, i: number, side: number, k: number, w: number) {
    const j = ids[k + side] as number;
    if (j < 0) return;
    for (let c = 0; c < 3; c++)
      (a[i + c] as number) += ((a[i + c] as number) - (origin[j + c] as number)) * w;
  }
  const foot = (a: Float32Array, i: number, side: number, mask: number) => {
    const j = ids[side] as number;
    if (j < 0) return;
    const z = (a[i + 2] as number) - (origin[j + 2] as number);
    const x = (a[i] as number) - (origin[j] as number) - (side ? -1 : 1) * z * 0.15;
    (a[i] as number) += x * width * mask;
    (a[i + 2] as number) += z * length * mask;
    (a[i + 1] as number) +=
      instep * 0.009 * mask * bell(z, 0.074, 0.054) * smooth(0.005, 0.038, a[i + 1] as number);
  };
  for (let i = 0, k = 0; i < p.length; i += 3, k++) {
    const y = anchor[i + 1] as number;
    const x = Math.abs(anchor[i] as number);
    const z = anchor[i + 2] as number;
    const side = (anchor[i] as number) < 0 ? 1 : 0;
    if (y < 0.8) {
      const profile = bodySilhouette(y) * shape;
      const ankle = ankles * bell(y, 0.117, 0.074) * smooth(0.025, 0.085, y);
      const dx = (profile * 0.001 + ankle * 0.0065) * smooth(0.796, 0.74, y);
      (p[i] as number) += dx * (axis[2 * k] as number) * (side ? -1 : 1);
      (p[i + 2] as number) += (ankle * 0.005 + profile * 0.00022) * (axis[2 * k + 1] as number);
      if (shin && y > 0.11 && y < 0.43) {
        const u = axis[2 * k] as number;
        const v = axis[2 * k + 1] as number;
        const shift = shinDisplacement(y, u, v, shin) / Math.max(0.8, Math.hypot(u, v));
        (p[i] as number) += shift * u * (side ? -1 : 1);
        (p[i + 2] as number) += shift * v;
      }
      if (y < 0.14 && (width || length || instep)) foot(p, i, side, smooth(0.14, 0.04, y));
    } else if (y > 1.39 && head)
      resize(p, i, 0, 4, head * smooth(1.39, 1.52, y) * smooth(0.16, 0.08, x));
    else if (x > 0.375 && hands) resize(p, i, side, 2, hands * smooth(0.375, 0.46, x));
    if (post && x < 0.21 && z < 0.02 && y > 1.03 && y < 1.52) {
      (p[i + 2] as number) +=
        post * 0.033 * bell(y, 1.343, 0.105) * smooth(-0.016, -0.081, z) * smooth(0.194, 0.085, x);
    }
    if (abd && y > 0.805 && y < 1.18 && x < 0.16 && z > 0.04) {
      (p[i + 2] as number) +=
        abd * 0.027 * bell(y, 0.961, 0.092) * smooth(0.148, 0.053, x) * smooth(0.047, 0.124, z);
    }
    if (taper && x < 0.25 && y > 0.83 && y < 1.27) {
      const w = bell(y, 1.072, 0.083) * taper;
      (p[i] as number) *= 1 - w * 0.095;
      (p[i + 2] as number) *= 1 - w * 0.07;
    }
    if (deltoid && y > 1.1 && y < 1.48 && x > 0.098) {
      const w = bell(y, 1.352, 0.054) * bell(x, 0.203, 0.051) * deltoid;
      (p[i] as number) += (side ? -1 : 1) * 0.015 * w;
      (p[i + 1] as number) += 0.004 * w;
    }
  }
  for (let j = 1; j < (rest.jointNames?.length ?? 0); j++) {
    const x = origin[3 * j] as number;
    const side = x < 0 ? 1 : 0;
    if (Math.abs(x) > 0.34 && hands)
      resize(joints, 3 * j, side, 2, hands * smooth(0.36, 0.445, Math.abs(x)));
    if ((origin[3 * j + 1] as number) < 0.145 && (width || length || instep))
      foot(joints, 3 * j, side, smooth(0.14, 0.04, origin[3 * j + 1] as number));
  }
}
