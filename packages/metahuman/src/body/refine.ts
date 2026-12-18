import { smooth } from "../dna/mesh.js";
import type { IBodyTopology } from "./archive.js";
import type { IBodyBindFrame } from "./pipeline.js";
import type { IBodySculptControls } from "./sculpt.js";

// A circumference alone cannot describe the profile of an arm. In each
// segment's local section, scale the width and depth independently so the
// profile can be tuned while preserving the elbow and wrist trajectories.
function section(
  start: number,
  end: number,
  p: Float32Array,
  upper: boolean,
  profile: ((t: number) => number) | null,
) {
  const dx = (p[end] as number) - (p[start] as number);
  const dy = (p[end + 1] as number) - (p[start + 1] as number);
  const dz = (p[end + 2] as number) - (p[start + 2] as number);
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-8) return;
  const ux = dx / len;
  const uy = dy / len;
  const uz = dz / len;
  const q = Math.hypot(ux, uy);
  const ax = q < 1e-8 ? 1 : -uy / q;
  const ay = q < 1e-8 ? 0 : ux / q;
  const bx = -uz * ay;
  const by = uz * ax;
  const bz = ux * ay - uy * ax;
  return function warp(
    pos: Float32Array,
    i: number,
    x: number,
    y: number,
    z: number,
    strength: number,
    gain: number,
  ) {
    const vx = x - (p[start] as number);
    const vy = y - (p[start + 1] as number);
    const vz = z - (p[start + 2] as number);
    const t = (vx * ux + vy * uy + vz * uz) / len;
    const mask = upper
      ? smooth(-0.19, 0.27, t) * smooth(1.06, 0.78, t)
      : smooth(-0.2, 0.21, t) * smooth(0.98, 0.43, t);
    // Independent local gains retain the fitted elbow and wrist centers.
    const local = profile ? profile(t) : 0;
    if (!mask && !local) return;
    const a = (vx * ax + vy * ay) * (0.18 * strength * mask + local * gain);
    const b = (vx * bx + vy * by + vz * bz) * (-0.072 * strength * mask);
    (pos[i] as number) += a * ax + b * bx;
    (pos[i + 1] as number) += a * ay + b * by;
    (pos[i + 2] as number) += b * bz;
  };
}
export function armSections(
  data: IBodyTopology,
  rest: IBodyBindFrame,
  detail: IBodySculptControls,
  p: Float32Array,
  joints: Float32Array,
) {
  const fore = (detail.forearmProfile || 0) * 0.01;
  const upper = (detail.armProfile || 0) * 0.01;
  const { armCap = 0, wristTaper = 0, forearmTaper = 0 } = detail;
  if (!fore && !upper && !armCap && !wristTaper && !forearmTaper) return;
  const cap = armCap
    ? (t: number) => armCap * 0.01 * smooth(-0.1, 0.19, t) * smooth(0.53, 0.32, t)
    : null;
  const taper =
    wristTaper || forearmTaper
      ? (t: number) =>
          0.01 *
          (wristTaper * smooth(0.71, 0.99, t) * smooth(1.26, 1.02, t) +
            forearmTaper * smooth(0.19, 0.47, t) * smooth(0.71, 0.49, t))
      : null;
  const name = (k: string) => 3 * (rest.jointNames?.indexOf(k) ?? -1);
  const base = rest.joints;
  for (const s of [1, -1]) {
    const sign = s === 1 ? "_l" : "_r";
    const e = name(`lowerarm${sign}`);
    const w = name(`hand${sign}`);
    const u = name(`upperarm${sign}`);
    if (Math.min(e, w, u) < 0) continue;
    const forearm = section(e, w, base, false, taper);
    const arm = section(u, e, base, true, cap);
    const transform = (pos: Float32Array, i: number, f: number) => {
      const x = pos[i] as number;
      const y = pos[i + 1] as number;
      const z = pos[i + 2] as number;
      arm?.(pos, i, x, y, z, upper * f, f);
      forearm?.(pos, i, x, y, z, fore * f, f);
    };
    for (let v = 0; v < data.vertexCount; v++) {
      const i = v * 3;
      if ((data.neutral[i] as number) * s < 0.138 || (data.neutral[i + 1] as number) < 0.901)
        continue;
      const gain = detail.armMask?.[v] ?? smooth(0.138, 0.26, Math.abs(data.neutral[i] as number));
      if (gain > 0) transform(p, i, gain);
    }
    for (let j = 0; j < (rest.jointNames?.length ?? 0); j++) {
      const key = rest.jointNames?.[j] ?? "";
      if (
        key.endsWith(sign) &&
        /^(lowerarm|upperarm|wrist)_/.test(key) &&
        3 * j !== e &&
        3 * j !== u
      )
        transform(joints, j * 3, 1);
    }
  }
}
