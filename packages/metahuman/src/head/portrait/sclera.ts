import { headIndex } from "../indexed.js";
import { TAU, pause, random, smooth } from "./surface.js";
// One set of pigment and vascular layers covers the entire globe, including
// the corners sampled by the baker when an eye rolls. Units here are mm.
export const shellSize = 1024;
const mm = (shellSize * 0.165) / 6.04;
// Periodic value noise. All octaves share the tile boundary, including the
// finest ripples where a texture repeat is visible under a sharp light.
async function noise(
  size: number,
  rand: () => number,
  grids: readonly (readonly [number, number])[],
) {
  let slice = performance.now();
  const out = new Float32Array(size * size);
  const cell = new Uint16Array(size);
  const weight = new Float64Array(size);
  for (const [n, gain] of grids) {
    const lattice = new Float32Array(n * n);
    for (let k = 0; k < n * n; k++) lattice[k] = (rand() - 0.5) * 2 * gain;
    const row = new Float32Array(n + 1);
    for (let i = 0; i < size; i++) {
      const t = (i * n) / size;
      cell[i] = Math.floor(t);
      weight[i] = smooth(0, 1, t - headIndex(cell, i));
    }
    for (let y = 0, k = 0; y < size; y++) {
      if (performance.now() - slice >= 8) {
        await pause();
        slice = performance.now();
      }
      const b = headIndex(cell, y);
      const f = headIndex(weight, y);
      for (let i = 0; i < n; i++)
        row[i] =
          headIndex(lattice, b * n + i) * (1 - f) + headIndex(lattice, ((b + 1) % n) * n + i) * f;
      row[n] = headIndex(row, 0);
      for (let x = 0; x < size; x++, k++) {
        const a = headIndex(cell, x);
        const t = headIndex(weight, x);
        out[k] = headIndex(out, k) + headIndex(row, a) * (1 - t) + headIndex(row, a + 1) * t;
      }
    }
  }
  return out;
}
// Tortuous vessels split as they approach the limbus. Their initial course
// follows the globe, with short, less radial offshoots further inside.
async function tributaries(rand: () => number) {
  const w = shellSize;
  const field = new Float32Array(w * w);
  function grow(
    originX: number,
    originY: number,
    a: number,
    r: number,
    length: number,
    depth: number,
  ) {
    let x = originX;
    let y = originY;
    let next = 0.32 + rand() * 0.95;
    let bearing = a;
    let turn = 0;
    const phase = rand() * TAU;
    for (let d = 0; d < length; d += 0.045) {
      const d2 = x * x + y * y;
      if (d2 < 23 || d2 > 18 * 18) break;
      const taper = smooth(0, 0.55, 1 - d / length);
      const u = x * mm + w / 2;
      const v = y * mm + w / 2;
      const radius = 1 + mm * r * (0.24 + 0.58 * taper);
      const gain = taper * Math.min(1, r * 25) * (depth === 2 ? smooth(0, 2.5, d) : 1);
      const span = Math.ceil(radius * 1.65);
      for (let j = Math.floor(v) - span; j <= v + span; j++)
        for (let i = Math.floor(u) - span; i <= u + span; i++) {
          const k = i + j * w;
          const q = ((i - u) ** 2 + (j - v) ** 2) / (radius * radius);
          field[k] = Math.max(headIndex(field, k), gain / (1 + q * (1 + 0.6 * q)));
        }
      turn = 0.72 * turn + (rand() - 0.5) * 0.28;
      bearing += turn + 0.063 * (a - bearing) + 0.048 * Math.sin(9 * d + phase);
      x += 0.045 * Math.cos(bearing);
      y += 0.045 * Math.sin(bearing);
      if (depth && d > next && length - d > 1) {
        grow(
          x,
          y,
          bearing + (rand() < 0.5 ? 1 : -1) * (0.4 + rand() * 0.9),
          r * 0.67,
          (length - d) * (0.4 + rand() * 0.55),
          depth - 1,
        );
        next = d + 0.46 + rand() * 1.45;
      }
    }
  }
  const count = 52;
  let slice = performance.now();
  for (let j = 0; j < count; j++) {
    if (performance.now() - slice >= 8) {
      await pause();
      slice = performance.now();
    }
    const a = (TAU * (j + rand())) / count;
    const d = 10.1 + 4 * rand();
    grow(
      d * Math.cos(a),
      d * Math.sin(a),
      a + Math.PI + (rand() - 0.5) * 0.75,
      0.013 + 0.042 * rand(),
      5.4 + 4.5 * rand(),
      2,
    );
  }
  return field;
}
// Split one-time setup into short tasks while the iris maps load.
export async function scleraMaps() {
  const w = shellSize;
  const count = w * w;
  const rand = random(627491);
  const veins = await tributaries(rand);
  await pause();
  // Low-frequency pigment varies across the entire eye. Use a patch of
  // turbulent fine capillaries tiled at 1:1 over two slower fields.
  const tissue = await noise(256, rand, [
    [12, 0.53],
    [25, 0.29],
    [61, 0.15],
    [133, 0.09],
  ]);
  const web = await noise(256, rand, [
    [53, 0.56],
    [96, 0.32],
    [159, 0.22],
  ]);
  const fine = await noise(256, rand, [
    [44, 0.26],
    [115, 0.19],
    [220, 0.12],
  ]);
  const base = new Uint8ClampedArray(count * 3);
  const vessels = new Uint8ClampedArray(count * 3);
  const low = new Float32Array(257);
  const middle = new Float32Array(257);
  for (let y = 0, k = 0; y < w; y++) {
    if (y % 32 === 0) await pause();
    const row = (y >> 2) * 256;
    const next = (row + 256) & 65535;
    const v = (y & 3) * 0.25;
    for (let x = 0; x < 256; x++) {
      low[x] = headIndex(tissue, row + x) * (1 - v) + headIndex(tissue, next + x) * v;
      middle[x] = headIndex(web, row + x) * (1 - v) + headIndex(web, next + x) * v;
    }
    low[256] = headIndex(low, 0);
    middle[256] = headIndex(middle, 0);
    const granular = (y & 255) << 8;
    const dy = (y - w / 2) ** 2;
    for (let x = 0; x < w; x++, k++) {
      const i = k * 3;
      const a = x >> 2;
      const u = (x & 3) * 0.25;
      const shade = headIndex(low, a) * (1 - u) + headIndex(low, a + 1) * u;
      const capillary =
        headIndex(middle, a) * (1 - u) +
        headIndex(middle, a + 1) * u +
        headIndex(fine, granular + (x & 255));
      const radius = Math.sqrt((x - w / 2) ** 2 + dy) / mm;
      // Leave clear tissue between branches. The broad pink band belongs
      // near the corners, beyond the inner ring of fine vessels.
      const d = radius + shade * 1.25;
      const depth = 0.36 * smooth(5.7, 13, d) + 0.64 * smooth(10.4, 14.7, d);
      const network = 1 - smooth(0, 0.32, Math.abs(capillary));
      const variation = shade * 6 + capillary * 4;
      // Vary visibility under the tissue instead of drawing solid lines.
      const vessel =
        smooth(4.8, 7.2, radius) *
        headIndex(veins, k) *
        Math.max(0, 0.88 + 0.66 * shade + 0.55 * capillary);
      const blush = network * 8 + vessel * 33 + shade * 12;
      base[i] = 190 + variation + depth * 6 + vessel * 2;
      base[i + 1] = 190 + variation - depth * 45 - blush;
      base[i + 2] = 186 + variation - depth * 50 - blush;
      // The intensity control multiplies this second layer in linear RGB.
      // Keep most of it light, with contrast concentrated along branches.
      const congestion = network * 20 + vessel * 42 + shade * 15;
      vessels[i] = 243 + variation - depth * 9 - vessel * 8;
      vessels[i + 1] = 239 - depth * 14 - congestion;
      vessels[i + 2] = 238 - depth * 14 - congestion;
    }
  }
  return { base: new Uint8Array(base.buffer), veins: new Uint8Array(vessels.buffer) };
}
// Central differences on a continuous, repeating wet film. Keep the normal
// in tangent space so that the material strength and UV controls still apply.
/**
 * Bake 1024-square repeating tangent normals for the lacrimal film.
 * @requires npm i @threenative/metahuman
 * @situation render wet lower lids without a donor texture
 * @example const { data, width, height } = await tearNormals();
 */
export async function tearNormals() {
  const w = 1024;
  const rand = random(19849);
  await pause();
  const height = await noise(w, rand, [
    [6, 1],
    [11, 0.66],
    [26, 0.45],
    [52, 0.24],
  ]);
  await pause();
  const ripple = await noise(256, rand, [
    [27, 0.075],
    [73, 0.016],
    [126, 0.005],
  ]);
  for (let y = 0, k = 0; y < w; y++)
    for (let x = 0; x < w; x++, k++)
      height[k] = headIndex(height, k) + headIndex(ripple, (y % 256) * 256 + (x % 256));
  const data = new Uint8Array(4 * w * w);
  for (let j = 0, k = 0; j < w; j++) {
    if (j % 32 === 0) await pause();
    const up = ((j + w - 1) % w) * w;
    const down = ((j + 1) % w) * w;
    for (let i = 0; i < w; i++, k += 4) {
      const x =
        (headIndex(height, j * w + ((i + w - 1) % w)) - headIndex(height, j * w + ((i + 1) % w))) *
        5.4;
      const y = (headIndex(height, up + i) - headIndex(height, down + i)) * 5.4;
      const z = 127.5 / Math.sqrt(1 + x * x + y * y);
      data[k] = Math.round(127.5 + x * z);
      data[k + 1] = Math.round(127.5 + y * z);
      data[k + 2] = Math.round(127.5 + z);
      data[k + 3] = 255;
    }
  }
  return { data, width: w, height: w };
}
