// Adapted from Sierra Water f154e61, spectrum.js, lake-optics.js and optics.js.
// Copyright 2026 Rehan and Sierra Water contributors. MIT, see SIERRA-WATER-LICENSE.txt.
import { Vector2 } from "three";
import {
  float,
  mix,
  normalView,
  positionViewDirection,
  smoothstep,
  uniform,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { type SeaEnergy, expectedVariance, seaBands } from "./realisticSpectrum.js";

export interface ISierraConditions {
  /** Optical clarity relative to clear lake water, 0.4–1.6. */
  /** X and Z in metres per second. */
  readonly current?: readonly [number, number];
  readonly clarity?: number;
  /** Suspended sediment and vertical lens polarizer, both 0–1. */
  readonly sediment?: number;
  readonly polarizer?: number;
}
export interface ISierraOptions extends ISierraConditions {
  /** Relative wind, 0–1.5. Direction in radians from +Z towards +X. */
  readonly wind?: number;
  readonly direction?: number;
}

export const lakePatches = [64, 26.4, 5.82].map((patchSize) => ({ patchSize }));
const resolution = 64;
const bands = seaBands(
  resolution,
  lakePatches.map((c) => c.patchSize),
);
const tau = 2 * Math.PI;
const rate = (k: number) => Math.sqrt(9.81 * k + 0.000074 * k ** 3);
const peak = tau / 4.6;

// Normalize each band by its resolved slope, not its height. The engine generates
// the Gaussian phases and runs the FFT, so no second wind texture or FFT is needed.
function spectrum(
  period: number,
  wavelength: number,
  heading: number,
  spread: number,
  rms: number,
): SeaEnergy {
  const x = Math.sin(heading);
  const z = Math.cos(heading);
  const peakRate = rate(peak);
  const step = Math.PI / 1024;
  let mass = 0;
  for (let i = 0; i < 512; i++) mass += Math.cos((i + 0.5) * step) ** spread;
  mass *= step / Math.sqrt(tau);
  const density: SeaEnergy = (kx, kz) => {
    const k = Math.hypot(kx, kz);
    const u = (k * period) / (resolution * tau);
    if (!k || u >= 0.45) return 0;
    const cos = Math.max(-1, Math.min(1, (x * kx + z * kz) / k));
    let forward = Math.max(0, cos) ** spread;
    if (k > peak * 1.15) {
      const inv = peakRate / rate(k);
      const angle = Math.min(Math.PI / 4, 2 * Math.exp(-2.12 * inv));
      const width = 0.43 - (0.145 / 3) * (4 * inv * inv - inv ** 8);
      const theta = Math.acos(cos);
      const lobe = (a: number) => Math.exp(-0.5 * (a / width) ** 2);
      const pair =
        ((lobe(theta - angle) + lobe(theta + angle) + lobe(theta + angle - tau)) * mass) / width;
      const t = Math.min(1, (k / peak - 1.15) / 1.6);
      forward += t * t * (3 - 2 * t) * (pair - forward);
    }
    const directional = 0.012 + 0.96 * forward + 0.08 * Math.max(0, -cos) ** (spread * 0.53);
    const f = Math.max(0, (u - 0.24) / 0.21);
    return (
      (directional *
        (1 - f * f * (3 - 2 * f)) ** 2 *
        Math.exp(-1.28 * (tau / wavelength / k) ** 2)) /
      k ** 4
    );
  };
  const variance = expectedVariance((a, b) => density(a, b) * (a * a + b * b), resolution, bands);
  const gain = (rms * rms) / variance;
  return (a, b) => density(a, b) * gain;
}

export function sierraControls(options: ISierraOptions) {
  const { wind = 0.75, direction = 0.48 } = options;
  if (![wind, direction].every(Number.isFinite) || wind < 0 || wind > 1.5)
    throw new RangeError("Invalid Sierra wind or heading");
  const current = new Vector2();
  const clarity = uniform(1);
  const polarizer = uniform(0);
  const sediment = uniform(0);
  function set({
    current: flow,
    clarity: c = clarity.value,
    polarizer: p = polarizer.value,
    sediment: s = sediment.value,
  }: ISierraConditions) {
    if (![c, p, s].every(Number.isFinite) || c < 0.4 || c > 1.6 || p < 0 || p > 1 || s < 0 || s > 1)
      throw new RangeError("Invalid Sierra clarity, polarizer or sediment");
    if (flow) {
      if (!Number.isFinite(flow[0]) || !Number.isFinite(flow[1]))
        throw new RangeError("Invalid Sierra current");
      current.set(flow[0], flow[1]);
    }
    clarity.value = c;
    polarizer.value = p;
    sediment.value = s;
  }
  set(options);
  const long = spectrum(26.4, 4.6, direction, 3.9, 0.081 * wind);
  const short = spectrum(5.82, 0.96, direction - 0.22, 2.25, 0.051 * wind);
  return {
    clarity,
    polarizer,
    sediment,
    set,
    current,
    offset: uniform(new Vector2()),
    resolution,
    energy: (a: number, b: number) => long(a, b) + short(a, b),
  };
}
export type SierraControls = ReturnType<typeof sierraControls>;

// Air/water Fresnel, with the vertical analyser projected into the view plane.
export function filmFresnel(lake: SierraControls) {
  const v = positionViewDirection.dot(normalView).clamp();
  const t = v.mul(v).mul(0.56278).add(0.43722).sqrt();
  const rs = v
    .sub(t.mul(1.333))
    .div(v.add(t.mul(1.333)))
    .pow(2);
  const rp = t
    .sub(v.mul(1.333))
    .div(t.add(v.mul(1.333)))
    .pow(2);
  const s = positionViewDirection.cross(normalView);
  const projection = s.y
    .mul(s.y)
    .div(s.dot(s).mul(positionViewDirection.y.pow(2).oneMinus()).max(1e-6))
    .clamp();
  return mix(rs.add(rp).mul(0.5), mix(rp, rs, projection), lake.polarizer.mul(0.94));
}

export function lakeLight(
  lake: SierraControls,
  path: Node<"float">,
  drop: Node<"float">,
  sun: Node<"vec3">,
  absorption: Node<"vec3">,
  scatter: Node<"vec3">,
  turbidity: Node<"float">,
) {
  const lit = sun.y.clamp();
  const cosine = lit.mul(lit).mul(0.56278).add(0.43722).sqrt();
  const incoming = drop.mul(mix(float(1.193), float(1).div(cosine), lit)).min(path.mul(1.95));
  const sediment = lake.sediment;
  const loss = absorption.add(vec3(0.68, 1.28, 1.62).mul(sediment));
  const beam = loss.add(turbidity).mul(path);
  const transmission = beam
    .add(loss.mul(incoming))
    .add(drop.mul(0.03))
    .div(lake.clarity)
    .negate()
    .exp();
  const veil = beam.div(lake.clarity).negate().exp().oneMinus();
  const bar = vec3(0.009, 0.026, 0.017).mul(drop.mul(-0.88).exp());
  const deep = vec3(0.0023, 0.0167, 0.0144).mul(smoothstep(float(0.43), float(1.96), drop));
  const body = mix(scatter.add(bar).add(deep), vec3(0.116, 0.075, 0.03), sediment);
  return {
    body: body.mul(veil),
    transmission: transmission.mul(vec3(1.02, 1.015, 0.951)).mul(0.56278 * 0.934),
  };
}
