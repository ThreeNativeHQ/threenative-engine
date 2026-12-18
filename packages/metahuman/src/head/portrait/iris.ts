import { Color } from "three";
import { headIndex } from "../indexed.js";
import { type IEyeAtlas, eyeTile } from "./eye-atlas.js";
import { eyeDiameter as diameter, irisCentre } from "./eyes.js";
import { TAU, bell, lerp, pause, random, sat, smooth } from "./surface.js";
const size = eyeTile;
const pixels = size / diameter;
const fields = new Map<-1 | 1, Promise<Awaited<ReturnType<typeof template>>>>();
// Periodic value noise in turns and radius. Wrapping before hashing keeps
// the nasal seam invisible even where the fibres fork across it.
function noise(seed: number) {
  const rand = random(seed);
  const table = Float32Array.from({ length: 65536 }, () => rand() * 2 - 1);
  return (turn: number, count: number, r: number) => {
    const x = turn * count;
    const i = Math.floor(x);
    const j = Math.floor(r);
    const u = smooth(0, 1, x - i);
    const v = smooth(0, 1, r - j);
    const a = (((i % count) + count) % count) * 317;
    const b = ((((i + 1) % count) + count) % count) * 317;
    const low = j * 1571;
    const high = low + 1571;
    return lerp(
      lerp(headIndex(table, (low + a) & 65535), headIndex(table, (low + b) & 65535), u),
      lerp(headIndex(table, (high + a) & 65535), headIndex(table, (high + b) & 65535), u),
      v,
    );
  };
}
// A polar atlas, sampled from pupil margin to limbus. Local changes in
// angular phase bend fibres around dark clefts in the collarette.
const columns = 1024;
const rows = 160;
async function stroma(seed: number) {
  const n = noise(seed);
  const out = new Float32Array(columns * rows * 9);
  let slice = performance.now();
  for (let x = 0; x < columns; x++) {
    if (performance.now() - slice >= 8) {
      await pause();
      slice = performance.now();
    }
    const a = x / columns;
    const collar = 0.285 + 0.089 * n(a, 22, 5) + 0.064 * n(a, 52, 1) + 0.03 * n(a, 127, 4);
    const pigment = n(a, 16, 15) * 0.16 + n(a, 40, 3) * 0.08;
    for (let y = 0; y < rows; y++) {
      const r = y / (rows - 1);
      const q = a + 0.004 * n(a, 17, r * 3) + 0.0018 * n(a, 53, r * 6) + 0.0007 * n(a, 116, r * 9);
      const band = r - collar;
      const cleft = smooth(0.09, 0.76, n(q, 66, r * 7) + 0.18 * n(q, 183, r * 19));
      const crypt = cleft * (0.25 + 0.75 * bell(band / 0.21));
      const ridge = bell((band + 0.028 * n(q, 90, 1)) / 0.057);
      const bundles = n(q, 89, r * 4) + 0.5 * n(q, 163, r * 6);
      const threads = n(q, 318, r * 6) + 0.56 * n(q, 478, r * 11) + 0.36 * n(q, 380, r * 25);
      // Increasing fractal detail beyond the original texture introduces
      // finer self-similar branching, with a periodic seam on each octave.
      const grain =
        n(q, 56, r * 5) +
        0.56 * n(q, 112, r * 10) +
        0.31 * n(q, 224, r * 20) +
        0.18 * n(q, 448, r * 40);
      const fine = n(a, 641, r * 88);
      const groove =
        smooth(0.4, 0.72, r) *
        (0.5 + 0.5 * Math.cos(54 * r + 1.8 * n(a, 12, 4) + n(a, 60, r * 3))) ** 5;
      // Cache separate frequency bands so dragging never regenerates noise.
      const i = (y * columns + x) * 9;
      out[i] = 0.97 + pigment + 0.24 * ridge;
      out[i + 1] = sat(0.42 - 0.88 * band + 0.26 * n(q, 31, r * 3) + 0.14 * bundles);
      out[i + 2] = 0.44 + 0.28 * ridge;
      out[i + 3] = bundles;
      out[i + 4] = threads;
      out[i + 5] = fine;
      out[i + 6] = crypt;
      out[i + 7] = groove;
      out[i + 8] = grain;
    }
  }
  return out;
}
// Draw vessels in the fixed globe atlas. Each branch drifts smoothly,
// splitting into smaller tributaries. A broader, defocused layer sits
// underneath the more meandering surface capillaries.
async function sclera(seed: number, cx: number, cy: number) {
  const rand = random(seed);
  const out = new Uint8Array(size * size * 4);
  function stroke(x: number, y: number, width: number, strength: number, deep: boolean) {
    const u = (x + cx) * pixels + size * 0.5 - 0.5;
    const v = (y + cy) * pixels + size * 0.5 - 0.5;
    const radius = width * pixels + (deep ? 1.22 : 0.47);
    const extent = Math.ceil(radius * 1.85);
    const left = Math.max(0, Math.floor(u) - extent);
    const right = Math.min(size - 1, Math.ceil(u) + extent);
    const top = Math.max(0, Math.floor(v) - extent);
    const bottom = Math.min(size - 1, Math.ceil(v) + extent);
    for (let j = top; j <= bottom; j++)
      for (let i = left; i <= right; i++) {
        const k = (j * size + i) * 4 + Number(deep);
        const d2 = ((i - u) ** 2 + (j - v) ** 2) / (radius * radius);
        out[k] = Math.max(headIndex(out, k), Math.round(strength * Math.exp(-d2)));
      }
  }
  function grow(
    originX: number,
    originY: number,
    angle: number,
    width: number,
    limit: number,
    level: number,
    deep: boolean,
  ) {
    let x = originX;
    let y = originY;
    const step = 0.032;
    const phase = rand() * TAU;
    const sway = deep ? 0.12 : 0.38;
    const amplitude = deep ? 65 : 174;
    let drift = 0;
    let fork = 0.48 + rand();
    let heading = angle;
    for (let d = 0; d < limit; d += step) {
      const distance = Math.sqrt(x * x + y * y);
      if (distance < 6.21 || distance > 14.5) break;
      const fade = 1 - d / limit;
      const taper = (0.46 + 0.54 * fade) * smooth(0, 0.24, fade);
      const w = width * taper;
      const alpha = amplitude * taper * Math.min(1, width / 0.025);
      stroke(x, y, w, alpha, deep);
      // Turn some of the narrow ends into short arcs by the limbus.
      if (!deep && distance < 6.75 && fade > 0.1) {
        const sign = rand() < 0.5 ? -1 : 1;
        for (let k = 0; k < 33; k++) {
          heading += sign * 0.085;
          x += Math.cos(heading) * 0.021;
          y += Math.sin(heading) * 0.021;
          stroke(x, y, w * 0.78, alpha * (1 - k / 33), false);
        }
        break;
      }
      drift = 0.86 * drift + (rand() - 0.5) * sway * 0.16;
      heading += drift + 0.075 * (angle - heading) + sway * 0.043 * Math.sin(7 * d + phase);
      x += step * Math.cos(heading);
      y += step * Math.sin(heading);
      if (level && d > fork && fade > 0.19) {
        grow(
          x,
          y,
          heading + (rand() < 0.5 ? -1 : 1) * (0.29 + 0.72 * rand()),
          width * 0.62,
          (limit - d) * (0.46 + 0.6 * rand()),
          level - 1,
          deep,
        );
        fork = d + 0.75 + 1.75 * rand();
      }
    }
  }
  let slice = performance.now();
  for (const deep of [true, false]) {
    const count = deep ? 21 : 48;
    for (let i = 0; i < count; i++) {
      if (performance.now() - slice >= 8) {
        await pause();
        slice = performance.now();
      }
      const a = (TAU * (i + rand())) / count;
      const r = 11.75 + rand() * 1.75;
      const width = deep ? 0.059 + 0.031 * rand() : 0.019 + 0.024 * rand();
      grow(
        r * Math.cos(a),
        r * Math.sin(a),
        a + Math.PI + (rand() - 0.5) * 0.61,
        width,
        4 + rand() * 5,
        deep ? 1 : 2,
        deep,
      );
    }
  }
  return out;
}
async function template(side: -1 | 1) {
  const seed = side < 0 ? 7891 : 80997;
  const [cx, cy] = irisCentre(side);
  const samples = [];
  const vessels = [];
  const atlas = await stroma(seed);
  const base = await sclera(seed, cx, cy);
  const grain = random(seed);
  let slice = performance.now();
  for (let y = 0, k = 0; y < size; y++) {
    if (performance.now() - slice >= 8) {
      await pause();
      slice = performance.now();
    }
    for (let x = 0; x < size; x++, k += 4) {
      const u = (x + 0.5) / pixels - diameter / 2;
      const v = (y + 0.5) / pixels - diameter / 2;
      const d = Math.sqrt((u - cx) ** 2 + (v - cy) ** 2);
      const edge = smooth(6.4, 13, d);
      const red = headIndex(base, k);
      const deep = headIndex(base, k + 1);
      const fine = grain() * 5;
      base[k] = 205 - 31 * edge + fine;
      base[k + 1] = 200 - 49 * edge + fine;
      base[k + 2] = 199 - 44 * edge + fine;
      if (red || deep) vessels.push(k, red, deep, Math.round(d * 100));
      base[k + 3] = 128;
      if (d < 8.3)
        samples.push(k, d, Math.floor(((Math.atan2(v - cy, u - cx) / TAU + 1) % 1) * columns));
    }
  }
  return {
    base,
    atlas,
    seed,
    vessels: new Uint32Array(vessels),
    samples: new Float32Array(samples),
  };
}
export interface IProceduralEye {
  readonly side: -1 | 1;
  readonly eyeColor?: string;
  readonly eyeInnerColor?: string;
  readonly eyeInnerMix?: number;
  readonly eyeIris?: number;
  readonly eyePupil?: number;
  readonly eyeRing?: number;
  readonly eyeVeins?: number;
  readonly eyeVesselReach?: number;
  readonly eyeFibres?: number;
  readonly eyeFractal?: number;
  readonly eyeCrypts?: number;
  readonly eyeFurrows?: number;
  readonly eyeRelief?: number;
  readonly eyeRotation?: number;
  readonly eyeSeed?: number;
}
/**
 * Bake a 768-square sRGB iris and sclera with relief in alpha.
 * @requires npm i @threenative/metahuman
 * @situation generate an iris atlas with radial stroma and deep and superficial vessels
 * @example const atlas = await bakePortraitEye({ side: 1, eyeColor: "#647a83" });
 */
export async function bakePortraitEye(look: IProceduralEye): Promise<IEyeAtlas> {
  const { side, eyeSeed = 0 } = look;
  if (
    (side !== -1 && side !== 1) ||
    Object.values(look).some((value) => typeof value === "number" && !Number.isFinite(value))
  ) {
    throw new RangeError("Invalid procedural eye settings");
  }
  let request = fields.get(side);
  if (!request) {
    request = template(side).catch((error: unknown) => {
      fields.delete(side);
      throw error;
    });
    fields.set(side, request);
  }
  const { base, atlas, seed, vessels, samples } = await request;
  const pattern = eyeSeed ? await stroma(seed + eyeSeed * 7919) : atlas;
  const data = base.slice();
  const byte = (x: number) => Math.round(Math.min(255, Math.max(0, x)));
  const {
    eyeColor = "#687c83",
    eyeIris = 50,
    eyePupil = 0,
    eyeRing = 50,
    eyeVeins = 50,
    eyeVesselReach = 50,
    eyeFibres = 50,
    eyeFractal = 50,
    eyeCrypts = 50,
    eyeFurrows = 50,
    eyeRelief = 50,
    eyeRotation = 0,
    eyeInnerColor = "#c5843e",
    eyeInnerMix = 0,
  } = look;
  const turn = Math.round((columns * eyeRotation) / 360);
  const pigment = new Color(eyeInnerColor).getHex();
  const tint = new Color(eyeColor).getHex();
  const R = tint >> 16;
  const G = (tint >> 8) & 255;
  const B = tint & 255;
  const radius = 6.04 * (0.774 + 0.452 * sat(eyeIris * 0.01));
  const pupil = 0.245 + 0.43 * sat(eyePupil * 0.01);
  const ring = sat(eyeRing * 0.01);
  const veins = sat(eyeVeins * 0.01);
  // Keep a regular sRGB albedo map for GLB. Alpha carries relief for
  // the opaque studio shader and is ignored by opaque glTF materials.
  let slice = performance.now();
  const reach = 10.5 - 5.35 * sat(eyeVesselReach * 0.01);
  for (let j = 0; j < vessels.length; j += 4) {
    if (j % 1020 === 0) {
      if (performance.now() - slice >= 8) {
        await pause();
        slice = performance.now();
      }
    }
    const i = headIndex(vessels, j);
    const d = headIndex(vessels, j + 3) * 0.01;
    const exposure = veins * smooth(reach - 1, reach + 1.65, d);
    const fine = headIndex(vessels, j + 1) * exposure;
    const deep = headIndex(vessels, j + 2) * exposure;
    data[i] = byte(headIndex(base, i) - 0.12 * fine - 0.43 * deep);
    data[i + 1] = byte(headIndex(base, i + 1) - 0.9 * fine - 0.94 * deep);
    data[i + 2] = byte(headIndex(base, i + 2) - 0.66 * fine - 0.52 * deep);
  }
  for (let j = 0; j < samples.length; j += 3) {
    if (j % 1020 === 0) {
      if (performance.now() - slice >= 8) {
        await pause();
        slice = performance.now();
      }
    }
    const i = headIndex(samples, j);
    const d = headIndex(samples, j + 1) / radius;
    if (d > 1.09) continue;
    const r = sat((d - pupil) / (1 - pupil));
    const y = r * (rows - 1);
    const a =
      (((((headIndex(samples, j + 2) + turn) % columns) + columns) % columns) +
        Math.floor(y) * columns) *
      9;
    const b = r < 1 ? a + columns * 9 : a;
    const t = y - Math.floor(y);
    const amber = lerp(headIndex(pattern, a + 1), headIndex(pattern, b + 1), t);
    const bundles =
      lerp(headIndex(pattern, a + 3), headIndex(pattern, b + 3), t) * eyeFibres * 0.02;
    const grain =
      lerp(headIndex(pattern, a + 8), headIndex(pattern, b + 8), t) *
      Math.max(0, eyeFractal * 0.02 - 1);
    const threads =
      lerp(headIndex(pattern, a + 4), headIndex(pattern, b + 4), t) * eyeFractal * 0.02 + grain;
    const fine = lerp(headIndex(pattern, a + 5), headIndex(pattern, b + 5), t) * eyeFractal * 0.02;
    const crypt = lerp(headIndex(pattern, a + 6), headIndex(pattern, b + 6), t) * eyeCrypts * 0.02;
    const groove =
      lerp(headIndex(pattern, a + 7), headIndex(pattern, b + 7), t) * eyeFurrows * 0.02;
    const light = Math.max(
      0.23,
      lerp(headIndex(pattern, a), headIndex(pattern, b), t) +
        0.19 * bundles +
        0.155 * threads +
        0.07 * fine -
        0.46 * crypt -
        0.17 * groove,
    );
    const relief = sat(
      lerp(headIndex(pattern, a + 2), headIndex(pattern, b + 2), t) +
        0.32 * threads +
        0.21 * bundles -
        0.5 * crypt,
    );
    const mix = eyeInnerMix * 0.01 * smooth(0.65, 0.06, r - 0.32 * amber);
    const inner = smooth(pupil - 0.012, pupil + 0.022, d);
    const outer = 1 - smooth(0.966, 1.072, d);
    const rim = smooth(0.94 - 0.24 * ring, 0.987, d) * (0.29 + 0.55 * ring);
    const lum = light * (1 - 0.38 * bell(r / 0.086)) * (1 - rim);
    data[i] = byte(
      lerp(
        headIndex(data, i),
        lerp(12, lum * (lerp(R, pigment >> 16, mix) * 0.89 + 9 + amber * 26) + rim * 21, inner),
        outer,
      ),
    );
    data[i + 1] = byte(
      lerp(
        headIndex(data, i + 1),
        lerp(
          9,
          lum * (lerp(G, (pigment >> 8) & 255, mix) * 0.88 + 11 + amber * 9) + rim * 24,
          inner,
        ),
        outer,
      ),
    );
    data[i + 2] = byte(
      lerp(
        headIndex(data, i + 2),
        lerp(
          13,
          lum * (lerp(B, pigment & 255, mix) * 0.85 + 17 - amber * B * 0.28) + rim * 28,
          inner,
        ),
        outer,
      ),
    );
    data[i + 3] = byte(128 + 245 * eyeRelief * 0.02 * (relief - 0.5) * inner * outer);
  }
  return {
    size,
    pigment: data,
    centreMm: irisCentre(side),
    irisRadiusMm: radius,
    bakedPupil: pupil,
  };
}
