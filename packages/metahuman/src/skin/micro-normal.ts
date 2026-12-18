import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
} from "three";
import { MetaHumanAssetError } from "../errors.js";
import {
  type ISkinAssetEntry,
  type ISkinAssetLoadOptions,
  SKIN_ASSETS,
  loadSkinAsset,
} from "./r2-assets.js";
import { createSeededRandom } from "./random.js";

/** Side of the seamless micro-relief map in texels; 51.2 mm square at 50 µm per texel. */
export const MICRO_NORMAL_SIZE = 1024;

const SEED = 912811;

type Noise = (x: number, y: number) => number;

/**
 * Synthesizes the seamless LEAN skin micro-relief map offline: furrows, raised pore rims and fine
 * grain, stored as RGBA8 with R/G normal slopes around 128, B cavity and A the mean squared slope
 * length so mipmaps keep unresolved variance. Deterministic and byte-frozen.
 *
 * @situation bake the 1024² skin micro-normal map without scans or external assets
 * @constraint the map is 1024×1024 RGBA8, 51.2 mm square, with slopes centered on 128 and mean squared slope 0.00865
 * @requires npm i @threenative/metahuman
 * @example const bytes = generateMicroNormal(); // upload as the micro-normal DataTexture
 */
export function generateMicroNormal(): Uint8Array {
  const n = MICRO_NORMAL_SIZE;
  const rand = createSeededRandom(SEED);
  const height = new Float32Array(n * n);
  const cavity = new Float32Array(n * n);
  const index = (x: number, y: number): number => (x & (n - 1)) + n * (y & (n - 1));
  const lerp = (a: number, b: number, t: number): number => a + t * (b - a);
  const curve = (t: number): number => t * t * (3 - 2 * t);

  const noise = (size: number): Noise => {
    const points = Float32Array.from({ length: size * size }, () => rand() - 0.5);
    const read = (i: number, j: number): number =>
      points[((i + size) % size) + size * ((j + size) % size)] as number;
    return (x: number, y: number): number => {
      const u = (x * size) / n;
      const v = (y * size) / n;
      const i = Math.floor(u);
      const j = Math.floor(v);
      const a = curve(u - i);
      const b = curve(v - j);
      return lerp(
        lerp(read(i, j), read(i + 1, j), a),
        lerp(read(i, j + 1), read(i + 1, j + 1), a),
        b,
      );
    };
  };

  // Broken furrows between irregular skin islands, with directional stretch and independent
  // domain warps so the pattern never reads as a uniform honeycomb.
  const furrows = (nx: number, ny: number, width: number, depth: number): void => {
    const grid = Array.from(
      { length: nx * ny },
      () => [0.02 + 0.96 * rand(), 0.02 + 0.96 * rand(), 0.22 + 0.78 * rand()] as const,
    );
    const sx = n / nx;
    const sy = n / ny;
    const ox = noise(17);
    const oy = noise(19);
    const grain = noise(126);
    for (let y = 0; y < n; y += 1) {
      for (let x = 0; x < n; x += 1) {
        const u = x + 24 * ox(x, y) + 1.2 * grain(x, y);
        const v = y + 15 * oy(x, y) + 1.5 * grain(y, x);
        const cx = Math.floor(u / sx);
        const cy = Math.floor(v / sy);
        let a = Number.POSITIVE_INFINITY;
        let b = Number.POSITIVE_INFINITY;
        let weight = 0;
        for (let j = cy - 1; j <= cy + 1; j += 1) {
          for (let i = cx - 1; i <= cx + 1; i += 1) {
            const point = grid[((i + nx) % nx) + nx * ((j + ny) % ny)] as readonly [
              number,
              number,
              number,
            ];
            const d = ((i + point[0]) * sx - u) ** 2 + ((j + point[1]) * sy - v) ** 2;
            if (d < a) {
              b = a;
              a = d;
              weight = point[2];
            } else if (d < b) {
              b = d;
            }
          }
        }
        const dist = (Math.sqrt(b) - Math.sqrt(a)) / width;
        const cut = Math.exp(-dist * dist) * weight;
        const k = index(x, y);
        height[k] = (height[k] as number) - depth * cut;
        cavity[k] = (cavity[k] as number) + 0.93 * depth * cut;
      }
    }
  };

  furrows(66, 98, 2.8, 0.165);
  furrows(141, 117, 1.65, 0.068);

  const field = noise(46);
  const coarse = noise(19);
  const fine = noise(208);
  const bands = noise(86);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const k = index(x, y);
      height[k] =
        (height[k] as number) +
        0.19 * field(x, y) +
        0.155 * bands(x, y) +
        0.09 * fine(x, y) +
        0.027 * (rand() - 0.5);
    }
  }

  // Offset depressions, an asymmetric raised lip and a soft surrounding basin.
  for (let i = 0; i < 12400; i += 1) {
    const px = rand() * n;
    const py = rand() * n;
    const scale = 1 + 0.58 * field(px, py) + 0.51 * coarse(px, py);
    const r = (1.08 + 2.09 * rand() ** 2) * scale;
    const stretch = 0.83 + 0.87 * rand();
    const depth = (0.19 + 0.64 * rand()) * Math.sqrt(r / 2);
    const angle = 1.11 + 1.8 * coarse(px, py) + 0.76 * (rand() - 0.5);
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const radius = Math.ceil(2.65 * r);
    for (let j = -radius; j <= radius; j += 1) {
      for (let l = -radius; l <= radius; l += 1) {
        const x = Math.round(px) + l;
        const y = Math.round(py) + j;
        const dx = x - px;
        const dy = y - py;
        const u = (dx * c + dy * s) / r;
        const v = ((dy * c - dx * s) * stretch) / r;
        const d = Math.sqrt(u * u + v * v);
        const k = index(x, y);
        const pit = Math.exp(-1.75 * d * d);
        const rim = Math.exp(-(((d - 1.13) * 2.3) ** 2));
        height[k] =
          (height[k] as number) +
          depth * (rim * (0.13 + 0.055 * v) - pit - 0.077 * Math.exp(-0.41 * d * d));
        cavity[k] =
          (cavity[k] as number) +
          depth * (1.79 * pit + 0.17 * Math.exp(-0.36 * d * d) - 0.12 * rim);
      }
    }
  }

  const bytes = new Uint8Array(n * n * 4);
  const byte = (value: number): number => Math.min(255, Math.max(0, Math.round(value)));
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const k = index(x, y);
      const a = ((height[index(x + 1, y)] as number) - (height[index(x - 1, y)] as number)) * 0.5;
      const b = ((height[index(x, y + 1)] as number) - (height[index(x, y - 1)] as number)) * 0.5;
      bytes[k * 4] = byte(128 + 255 * a);
      bytes[k * 4 + 1] = byte(128 + 255 * b);
      bytes[k * 4 + 2] = byte(255 * (cavity[k] as number));
      bytes[k * 4 + 3] = byte(1020 * (a * a + b * b));
    }
  }
  return bytes;
}

/** Options for the lazy micro-normal texture load, with a test/override asset entry. */
export interface IMicroNormalLoadOptions extends ISkinAssetLoadOptions {
  /** Manifest entry to verify against. Default the staged `SKIN_ASSETS.microNormal`. */
  readonly asset?: ISkinAssetEntry;
}

/**
 * Lazily fetches the verified `micro-normal.bin`, wraps it in the repeating linear-mipmapped
 * `DataTexture` the skin shader samples, and returns it. No bytes are read until called.
 *
 * @situation give the skin material the shared pore-slope/cavity/second-moment texture
 * @constraint the payload's byte length and SHA-256 are verified before a texture is created; the caller owns disposal
 * @requires npm i @threenative/metahuman
 * @example const micro = await loadMicroNormalTexture();
 */
export async function loadMicroNormalTexture(
  options: IMicroNormalLoadOptions = {},
): Promise<DataTexture> {
  const asset = options.asset ?? SKIN_ASSETS.microNormal;
  const bytes = await loadSkinAsset(asset, options);
  const expected = MICRO_NORMAL_SIZE * MICRO_NORMAL_SIZE * 4;
  if (bytes.byteLength !== expected)
    throw new MetaHumanAssetError(
      "TN_MH_LENGTH",
      `micro-normal.bin is ${bytes.byteLength} bytes, expected ${expected}`,
    );
  const texture = new DataTexture(bytes, MICRO_NORMAL_SIZE, MICRO_NORMAL_SIZE, RGBAFormat);
  texture.name = "Pore slopes • cavity • second moment";
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
