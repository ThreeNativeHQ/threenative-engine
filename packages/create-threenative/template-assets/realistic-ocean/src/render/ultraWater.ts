// Adapted from IanCadle/Ultra-Water 30ea65e (shoreMap.js, OceanSurface.js and main.js).
// MIT, see ULTRA-WATER-LICENSE.txt.
import { DataTexture, DataUtils, HalfFloatType, LinearFilter, MathUtils, RGBAFormat } from "three";
import { float, max, oneMinus, smoothstep, texture, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

export interface IWaterOptics {
  readonly absorption: readonly [number, number, number];
  readonly scatter: readonly [number, number, number];
  readonly foam: readonly [number, number, number];
  readonly turbidity: number;
}
export const WATER_PRESETS = {
  clear: {
    absorption: [0.4, 0.062, 0.032],
    scatter: [0.0, 0.05, 0.08],
    foam: [0.62, 0.78, 0.82],
    turbidity: 0.03,
  },
  tropical: {
    absorption: [0.36, 0.045, 0.06],
    scatter: [0.0, 0.085, 0.085],
    foam: [0.66, 0.86, 0.84],
    turbidity: 0.02,
  },
  "toxic green": {
    absorption: [0.45, 0.1, 1.1],
    scatter: [0.05, 0.1, 0.004],
    foam: [0.74, 0.84, 0.42],
    turbidity: 0.08,
  },
  purple: {
    absorption: [0.22, 0.85, 0.1],
    scatter: [0.05, 0.0, 0.09],
    foam: [0.8, 0.66, 0.88],
    turbidity: 0.04,
  },
  "rust orange": {
    absorption: [0.1, 0.34, 1.2],
    scatter: [0.11, 0.035, 0.004],
    foam: [0.9, 0.72, 0.55],
    turbidity: 0.1,
  },
  "murky brown": {
    absorption: [0.55, 0.62, 0.9],
    scatter: [0.045, 0.045, 0.022],
    foam: [0.78, 0.74, 0.6],
    turbidity: 0.25,
  },
} as const satisfies Record<string, IWaterOptics>;

export interface IShore {
  /** Square centred at world origin. Signed bed elevation in metres relative to still water. */
  readonly heightAt: (x: number, z: number) => number;
  readonly extent: number;
  readonly resolution?: number;
  readonly amplitude?: number;
  readonly wavelength?: number;
  readonly speed?: number;
  readonly steepness?: number;
}

export function bakeShore(input: IShore) {
  const {
    extent,
    resolution: n = 256,
    amplitude = 0.55,
    wavelength = 30,
    speed = 1,
    steepness = 1,
  } = input;
  if (
    !Number.isInteger(n) ||
    n < 4 ||
    n > 2048 ||
    ![extent, wavelength].every((v) => Number.isFinite(v) && v > 0) ||
    ![amplitude, speed, steepness].every((v) => Number.isFinite(v) && v >= 0)
  )
    throw new RangeError("Invalid Ultra Water shore dimensions or wave parameters");
  const step = extent / n;
  const depth = new Float32Array(n * n);
  const time = new Float32Array(n * n).fill(Number.POSITIVE_INFINITY);
  const slow = new Float32Array(n * n);
  let land = false;
  let sea = false;
  for (let i = 0; i < depth.length; i++) {
    const d = -input.heightAt(
      ((i % n) + 0.5) * step - extent / 2,
      (Math.floor(i / n) + 0.5) * step - extent / 2,
    );
    if (!Number.isFinite(d)) throw new RangeError("Shore height must be finite");
    depth[i] = Math.min(64, Math.max(-64, d));
    slow[i] = step / Math.sqrt(9.81 * Math.min(14, Math.max(0.3, d)));
    if (d <= 0) {
      time[i] = 0;
      land = true;
    } else sea = true;
  }
  if (!land || !sea) throw new Error("Shore field needs both land and water");
  // Fast sweeping solution of |grad travel time| = 1 / sqrt(g depth).
  for (let sweep = 0; sweep < 8; sweep++) {
    for (let row = 0; row < n; row++)
      for (let col = 0; col < n; col++) {
        const x = sweep & 1 ? n - 1 - col : col;
        const z = sweep & 2 ? n - 1 - row : row;
        const i = z * n + x;
        const a = Math.min(
          x ? (time[i - 1] as number) : Number.POSITIVE_INFINITY,
          x < n - 1 ? (time[i + 1] as number) : Number.POSITIVE_INFINITY,
        );
        const b = Math.min(
          z ? (time[i - n] as number) : Number.POSITIVE_INFINITY,
          z < n - 1 ? (time[i + n] as number) : Number.POSITIVE_INFINITY,
        );
        const s = slow[i] as number;
        const delta = Math.abs(a - b);
        if (a === Number.POSITIVE_INFINITY && b === Number.POSITIVE_INFINITY) continue;
        const t =
          delta >= s ? Math.min(a, b) + s : (a + b + Math.sqrt(2 * s * s - delta * delta)) / 2;
        time[i] = Math.min(time[i] as number, t);
      }
  }
  const pixels = new Uint16Array(n * n * 4);
  for (let i = 0; i < time.length; i++) {
    const x = i % n;
    const dx = (time[x ? i - 1 : i] as number) - (time[x < n - 1 ? i + 1 : i] as number);
    const dz = (time[i >= n ? i - n : i] as number) - (time[i < n * n - n ? i + n : i] as number);
    const length = Math.hypot(dx, dz) || 1;
    pixels[4 * i] = DataUtils.toHalfFloat(depth[i] as number);
    pixels[4 * i + 1] = DataUtils.toHalfFloat(Math.min(60000, time[i] as number));
    pixels[4 * i + 2] = DataUtils.toHalfFloat(dx / length);
    pixels[4 * i + 3] = DataUtils.toHalfFloat(dz / length);
  }
  const map = new DataTexture(pixels, n, n, RGBAFormat, HalfFloatType);
  map.minFilter = map.magFilter = LinearFilter;
  map.needsUpdate = true;
  const omega = Math.sqrt((9.81 * 2 * Math.PI) / wavelength) * speed;
  // Bilinear sampling of the same half floats as the vertex stage. The FFT copy still carries its age.
  function sample(x: number, z: number, seconds: number) {
    const edge = Math.max(Math.abs(x), Math.abs(z)) / extent;
    if (edge >= 0.5) return { attenuation: 1, height: 0, velocity: 0 };
    const u = MathUtils.clamp((x / extent + 0.5) * n - 0.5, 0, n - 1);
    const v = MathUtils.clamp((z / extent + 0.5) * n - 0.5, 0, n - 1);
    const i = Math.min(n - 2, Math.floor(u));
    const j = Math.min(n - 2, Math.floor(v));
    const read = (channel: number) => {
      const row = (y: number) => {
        const k = (y * n + i) * 4 + channel;
        return MathUtils.lerp(
          DataUtils.fromHalfFloat(pixels[k] as number),
          DataUtils.fromHalfFloat(pixels[k + 4] as number),
          u - i,
        );
      };
      return MathUtils.lerp(row(j), row(j + 1), v - j);
    };
    const d = Math.max(0, read(0));
    const envelope =
      (1 - MathUtils.smoothstep(edge, 0.46, 0.5)) * (1 - MathUtils.smoothstep(d, 4, 14));
    const phase = (seconds + read(1)) * omega;
    const a = envelope * Math.min(d * 0.42, amplitude);
    return {
      attenuation: 1 - envelope * (1 - MathUtils.smoothstep(d, 0, 6)),
      height: a * Math.sin(phase),
      velocity: omega * a * Math.cos(phase),
    };
  }
  return { texture: map, extent, amplitude, omega, steepness, sample };
}

export function shoreNodes(
  field: ReturnType<typeof bakeShore>,
  xz: Node<"vec2">,
  seconds: Node<"float">,
) {
  const uv = xz.div(field.extent).add(0.5);
  const sample = texture(field.texture, uv).level(float(0));
  const boundary = max(uv.x.sub(0.5).abs(), uv.y.sub(0.5).abs());
  const inside = oneMinus(smoothstep(float(0.46), float(0.5), boundary));
  const depth = sample.x.max(0);
  const envelope = inside.mul(oneMinus(smoothstep(float(4), float(14), depth)));
  const omega = field.omega;
  const phase = sample.y.add(seconds).mul(omega);
  const a = envelope.mul(depth.mul(0.42).min(field.amplitude));
  const lift = phase.sin().mul(a);
  const push = sample.zw.mul(phase.cos()).mul(a).mul(field.steepness);
  const attenuation = float(1).sub(envelope.mul(oneMinus(smoothstep(float(0), float(6), depth))));
  const slope = sample.zw
    .mul(phase.cos())
    .mul(a)
    .mul(-omega)
    .div(depth.clamp(0.3, 14).mul(9.81).sqrt());
  const breaking = smoothstep(float(0.12), float(0.35), lift.max(0).div(depth.max(0.1)));
  return {
    offset: vec3(push.x, lift, push.y),
    attenuation,
    surf: vec4(slope, breaking, attenuation).toVarying(),
    depth: depth.add(oneMinus(inside).mul(64)).toVarying(),
  };
}
