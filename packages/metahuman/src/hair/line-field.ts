import { smooth } from "./math.js";

/**
 * Each segment votes for an unoriented line. Interpolate the six entries
 * of the symmetric tangent tensor instead of averaging signed directions.
 * A strand can follow a curl back through the same region in reverse.
 */
export function alignFlow(fibers: Float32Array, N: number, inner?: Uint8Array): void {
  const stride = 3 * N;
  const { max, min, sqrt, ceil } = Math;
  const lo = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  if (!fibers.length) return;
  for (let i = 0; i < fibers.length; i += 3) {
    for (let d = 0; d < 3; d += 1) {
      const value = fibers[i + d] ?? 0;
      lo[d] = min(lo[d] ?? 0, value);
      hi[d] = max(hi[d] ?? 0, value);
    }
  }
  const span = hi.map((v, d) => v - (lo[d] ?? 0));
  // Bound scratch space even for an unusually large imported mesh.
  const scale = 1 / max(inner ? 0.007 : 0.006, max(...span) / 80);
  const [w, h, l] = span.map((a) => ceil(a * scale) + 2) as [number, number, number];
  const plane = w * h;
  const field = new Float32Array(plane * l * 6);
  const tensor = new Float64Array(6);
  const delta = new Float64Array(stride);
  const inverse = new Float64Array(N);
  // At import the paths come straight from the solver. After fanning,
  // let the original detail strands direct the inner fill. They cast
  // four times the vote and can move at most a quarter as far.
  const stiffness = inner ? 10 : 6;
  const reach = inner ? 0.005 : 0.0015;
  for (let j = 1; j < N; j += 1) {
    const diagonal = 1 + stiffness * (j === N - 1 ? 1 : 2);
    inverse[j] = 1 / (diagonal - stiffness * stiffness * (inverse[j - 1] ?? 0));
  }

  // Penalize abrupt changes of direction independent of sample spacing.
  // The second pass can skip a strand if following its neighbours would
  // put a sharper fold in it, particularly where a curl doubles back.
  function bendCost(i: number, gain: number): number {
    let x = 0;
    let y = 0;
    let z = 0;
    let energy = 0;
    for (let j = 3; j < stride; j += 3) {
      const p = i + j;
      const a =
        (fibers[p] ?? 0) - (fibers[p - 3] ?? 0) + gain * ((delta[j] ?? 0) - (delta[j - 3] ?? 0));
      const b =
        (fibers[p + 1] ?? 0) -
        (fibers[p - 2] ?? 0) +
        gain * ((delta[j + 1] ?? 0) - (delta[j - 2] ?? 0));
      const c =
        (fibers[p + 2] ?? 0) -
        (fibers[p - 1] ?? 0) +
        gain * ((delta[j + 2] ?? 0) - (delta[j - 1] ?? 0));
      const inv = 1 / sqrt(a * a + b * b + c * c + 1e-12);
      if (j > 3) {
        const angle = 1 - (x * a + y * b + z * c) * inv;
        energy += angle * angle;
      }
      x = a * inv;
      y = b * inv;
      z = c * inv;
    }
    return energy;
  }

  function pass(deposit: boolean): void {
    for (let i = 0; i < fibers.length; i += stride) {
      const fill = inner?.[i / stride] ?? 0;
      delta.fill(0);
      for (let j = 3; j < stride; j += 3) {
        const k = i + j;
        const a = (fibers[k] ?? 0) - (fibers[k - 3] ?? 0);
        const b = (fibers[k + 1] ?? 0) - (fibers[k - 2] ?? 0);
        const c = (fibers[k + 2] ?? 0) - (fibers[k - 1] ?? 0);
        const length = sqrt(a * a + b * b + c * c);
        if (length < 1e-7) continue;
        const x = ((fibers[k] ?? 0) - 0.5 * a - (lo[0] ?? 0)) * scale;
        const y = ((fibers[k + 1] ?? 0) - 0.5 * b - (lo[1] ?? 0)) * scale;
        const z = ((fibers[k + 2] ?? 0) - 0.5 * c - (lo[2] ?? 0)) * scale;
        if (x < 0 || x >= w - 1 || y < 0 || y >= h - 1 || z < 0 || z >= l - 1) continue;
        const base = (x | 0) + (y | 0) * w + (z | 0) * plane;
        const u = x - (x | 0);
        const v = y - (y | 0);
        const t = z - (z | 0);
        if (deposit) {
          // Length weighting keeps a short wisp from dominating a long span.
          tensor[0] = (a * a) / length;
          tensor[1] = (b * b) / length;
          tensor[2] = (c * c) / length;
          tensor[3] = (a * b) / length;
          tensor[4] = (a * c) / length;
          tensor[5] = (b * c) / length;
        } else tensor.fill(0);
        for (let n = 0; n < 8; n += 1) {
          const p = 6 * (base + (n & 1) + (n & 2 ? w : 0) + (n & 4 ? plane : 0));
          const weight = (n & 1 ? u : 1 - u) * (n & 2 ? v : 1 - v) * (n & 4 ? t : 1 - t);
          if (deposit) {
            for (let d = 0; d < 6; d += 1)
              field[p + d] = (field[p + d] ?? 0) + weight * (tensor[d] ?? 0) * (fill ? 0.25 : 1);
          } else {
            for (let d = 0; d < 6; d += 1)
              tensor[d] = (tensor[d] ?? 0) + weight * (field[p + d] ?? 0);
          }
        }
        if (deposit) continue;
        const xx = tensor[0] ?? 0;
        const yy = tensor[1] ?? 0;
        const zz = tensor[2] ?? 0;
        const xy = tensor[3] ?? 0;
        const xz = tensor[4] ?? 0;
        const yz = tensor[5] ?? 0;
        const mass = xx + yy + zz;
        const order = sqrt(
          max(
            0,
            (1.5 * (xx * xx + yy * yy + zz * zz + 2 * (xy * xy + xz * xz + yz * yz))) /
              (mass * mass + 1e-13) -
              0.5,
          ),
        );
        // Two power iterations seeded with the original tangent. Back off at
        // crossings, in sparse areas, and on a different layer of a curl.
        const r = xx * a + xy * b + xz * c;
        const s = xy * a + yy * b + yz * c;
        const q = xz * a + yz * b + zz * c;
        const dx = xx * r + xy * s + xz * q;
        const dy = xy * r + yy * s + yz * q;
        const dz = xz * r + yz * s + zz * q;
        const m = length / max(1e-14, sqrt(dx * dx + dy * dy + dz * dz));
        const cosine = ((a * dx + b * dy + c * dz) * m) / (length * length);
        const f = min(1, max(0, (order - 0.16) / 0.59));
        const follow =
          f * f * (3 - 2 * f) * min(1, max(0, (cosine - 0.08) * 2)) * min(1, mass / 0.03);
        for (let d = 0; d < 3; d += 1) {
          const p = k + d;
          const original = (fibers[p] ?? 0) - (fibers[p - 3] ?? 0);
          const target = (d === 0 ? dx : d === 1 ? dy : dz) * m;
          const before = j >= 6 ? (fibers[p - 3] ?? 0) - (fibers[p - 6] ?? 0) : original;
          const after = j < stride - 3 ? (fibers[p + 3] ?? 0) - (fibers[p] ?? 0) : original;
          const bend =
            (inner ? 0.73 : 0.34) * (1 - 0.5 * follow) * (0.5 * (before + after) - original);
          const change = stiffness * (follow * (target - original) + bend);
          delta[j + d] = (delta[j + d] ?? 0) + change;
          delta[j - 3 + d] = (delta[j - 3 + d] ?? 0) - change;
        }
      }
      if (deposit) continue;
      // Least squares on desired segment changes with a soft anchor at
      // every original point and a fixed root. Solve the tridiagonal
      // system, then bound displacement as a fraction of each local span.
      delta[0] = 0;
      delta[1] = 0;
      delta[2] = 0;
      for (let j = 3; j < stride; j += 1)
        delta[j] =
          ((delta[j] ?? 0) + stiffness * (delta[j - 3] ?? 0)) * (inverse[(j / 3) | 0] ?? 0);
      for (let j = stride - 4; j >= 3; j -= 1)
        delta[j] = (delta[j] ?? 0) + stiffness * (inverse[(j / 3) | 0] ?? 0) * (delta[j + 3] ?? 0);
      if (inner) {
        // Fade the adjustment back to zero at the tip. Filter both ways
        // so a sharp correction does not leave a kink at either anchor.
        for (let j = 0; j < 3; j += 1) {
          const shift = delta[stride - 3 + j] ?? 0;
          for (let k = 3; k < stride; k += 3)
            delta[k + j] = (delta[k + j] ?? 0) - shift * smooth(0.65, 1, k / (stride - 3));
        }
        for (let j = 3; j < stride - 3; j += 1)
          delta[j] = (delta[j] ?? 0) + ((delta[j - 3] ?? 0) - (delta[j] ?? 0)) * 0.18;
        for (let j = stride - 4; j >= 3; j -= 1)
          delta[j] = (delta[j] ?? 0) + ((delta[j + 3] ?? 0) - (delta[j] ?? 0)) * 0.18;
      }
      let gain = 1;
      for (let j = 3; j < stride; j += 3) {
        const x = delta[j] ?? 0;
        const y = delta[j + 1] ?? 0;
        const z = delta[j + 2] ?? 0;
        const u = x - (delta[j - 3] ?? 0);
        const v = y - (delta[j - 2] ?? 0);
        const t = z - (delta[j - 1] ?? 0);
        const k = i + j;
        const a = (fibers[k] ?? 0) - (fibers[k - 3] ?? 0);
        const b = (fibers[k + 1] ?? 0) - (fibers[k - 2] ?? 0);
        const c = (fibers[k + 2] ?? 0) - (fibers[k - 1] ?? 0);
        gain = min(
          gain,
          (reach * reach) / (x * x + y * y + z * z + 1e-20),
          (0.25 * (a * a + b * b + c * c)) / (u * u + v * v + t * t + 1e-20),
        );
      }
      gain = sqrt(gain) * (inner && !fill ? 0.25 : 1);
      if (inner && bendCost(i, gain) > bendCost(i, 0)) continue;
      for (let j = 3; j < stride; j += 1)
        fibers[i + j] = (fibers[i + j] ?? 0) + (delta[j] ?? 0) * gain;
    }
  }
  pass(true);
  pass(false);
}
