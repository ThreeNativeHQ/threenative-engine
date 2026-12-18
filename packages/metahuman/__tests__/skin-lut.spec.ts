import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DataArrayTexture,
  DataTexture,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
} from "three";
import { describe, expect, it, vi } from "vitest";
import { MetaHumanAssetError } from "../src/index.js";
import {
  BODY_VARIATION_MAP_SIZE,
  DIFFUSION_LUT_HEIGHT,
  DIFFUSION_LUT_WIDTH,
  MICRO_NORMAL_SIZE,
  SKIN_ASSETS,
  SKIN_CONTROLS,
  SKIN_DEFAULTS,
  SKIN_FINISHES,
  SKIN_MAP_SIZE,
  SKIN_VIEWS,
  applyFinish,
  bodyVariationMap,
  createDiffusionLutTexture,
  decodeSkinOptics,
  decodeSkinVertex,
  encodeSkinVertex,
  generateMicroNormal,
  integrateDermalSpectrum,
  integrateDiffusionProfile,
  loadMicroNormalTexture,
  loadSkinAsset,
  loadSoftPorcelainV1,
  packDermisArray,
  packDiffusionLut,
  packFaceMap,
  packLibrarySample,
  packSkinOptics,
  packTextureLayers,
  readSkin,
  spectralGain,
  unpackFaceMap,
} from "../src/skin/index.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** Published d'Eon 6-lobe profile, restated in the spec so the reference integration is independent. */
const REFERENCE_PROFILE = [
  [0.08, 0.233, 0.455, 0.649],
  [0.22, 0.1, 0.336, 0.344],
  [0.432, 0.118, 0.198, 0],
  [0.753, 0.113, 0.007, 0.007],
  [1.411, 0.358, 0.004, 0],
  [2.722, 0.078, 0, 0],
] as const;

/**
 * Direct double-precision evaluation of the radial-Gaussian integral the LUT tabulates: no half
 * packing, no shared constants with the implementation under test.
 */
function referenceLutValue(row: number, column: number): [number, number, number] {
  const curvature = 1.5 * (row / (DIFFUSION_LUT_HEIGHT - 1)) ** 2;
  const samples: [number, number, number, number, number, number][] = [];
  for (const [sigma, r, g, b] of REFERENCE_PROFILE) {
    for (let k = -32; k <= 32; k += 1) {
      const t = k / 8;
      const angle = curvature * sigma * t;
      if (Math.abs(angle) > Math.PI) continue;
      samples.push([Math.cos(angle), Math.sin(angle), Math.exp(-0.5 * t * t), r, g, b]);
    }
  }
  const cosine = (column * 2) / (DIFFUSION_LUT_WIDTH - 1) - 1;
  const sine = Math.sqrt(1 - cosine * cosine);
  let r = 0;
  let g = 0;
  let b = 0;
  let rw = 0;
  let gw = 0;
  let bw = 0;
  for (const [x, y, w, a, c, d] of samples) {
    const irradiance = w * (Math.max(0, x * cosine + y * sine) - Math.max(0, cosine));
    r += irradiance * a;
    g += irradiance * c;
    b += irradiance * d;
    rw += w * a;
    gw += w * c;
    bw += w * d;
  }
  return [r / rw, g / gw, b / bw];
}

const TONES = [
  "#f7d8c8",
  "#f0c6ad",
  "#e4b7a6",
  "#e0ae90",
  "#d9a481",
  "#cb9074",
  "#bd805e",
  "#ac755d",
  "#955f44",
  "#814c3b",
  "#714335",
  "#60392e",
  "#502e28",
  "#402824",
  "#332222",
  "#26191a",
] as const;

/** spectralGain(skinDefaults with skinMelanin 35, red) for the 16 tones, from the upstream reference. */
const MELANIN_35_REFERENCE: readonly (readonly [number, number, number])[] = [
  [0.479488, 0.413981, 0.292825],
  [0.479441, 0.413955, 0.292726],
  [0.479197, 0.413821, 0.292212],
  [0.479056, 0.413744, 0.291912],
  [0.478723, 0.413559, 0.291197],
  [0.477688, 0.412976, 0.288923],
  [0.476099, 0.412052, 0.285284],
  [0.473312, 0.410355, 0.27854],
  [0.46765, 0.406642, 0.26391],
  [0.460068, 0.401256, 0.243684],
  [0.450847, 0.394316, 0.219802],
  [0.434552, 0.381515, 0.181917],
  [0.398272, 0.351973, 0.118423],
  [0.372061, 0.330342, 0.086944],
  [0.371858, 0.3303, 0.086939],
  [0.371708, 0.330268, 0.086935],
];

const rgbOf = (hex: string): number => (Number.parseInt(hex.slice(1, 3), 16) / 255) ** 2.2;

describe("pre-integrated d'Eon diffusion LUT", () => {
  const float = integrateDiffusionProfile();

  it("integrates every curvature/cosine texel to the published 6-Gaussian profile within 1e-4", () => {
    expect(float).toHaveLength(DIFFUSION_LUT_WIDTH * DIFFUSION_LUT_HEIGHT * 4);
    for (let row = 0; row < DIFFUSION_LUT_HEIGHT; row += 1) {
      for (let column = 0; column < DIFFUSION_LUT_WIDTH; column += 1) {
        const reference = referenceLutValue(row, column);
        const offset = (row * DIFFUSION_LUT_WIDTH + column) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          expect(
            Math.abs((float[offset + channel] ?? Number.NaN) - (reference[channel] ?? Number.NaN)),
            `row ${row} column ${column} channel ${channel}`,
          ).toBeLessThan(1e-4);
        }
        expect(float[offset + 3]).toBe(0);
      }
    }
  });

  it("keeps flat patches at zero, spreads red most on curves, and dips negative on the back side", () => {
    const texel = (row: number, column: number): number[] => {
      const offset = (row * DIFFUSION_LUT_WIDTH + column) * 4;
      return [float[offset] ?? 0, float[offset + 1] ?? 0, float[offset + 2] ?? 0];
    };
    for (let column = 0; column < DIFFUSION_LUT_WIDTH; column += 1)
      expect(texel(0, column)).toEqual([0, 0, 0]);
    const [r, g, b] = texel(35, 64);
    expect(r).toBeGreaterThan(g as number);
    expect(g).toBeGreaterThan(b as number);
    expect(b).toBeGreaterThan(0);
    expect(texel(35, 128).every((value) => value < 0)).toBe(true);
  });

  it("packs the RGBA16F LUT byte for byte like the reference half-float table", () => {
    const packed = packDiffusionLut();
    expect(packed).toHaveLength(DIFFUSION_LUT_WIDTH * DIFFUSION_LUT_HEIGHT * 4);
    expect(sha256(new Uint8Array(packed.buffer, packed.byteOffset, packed.byteLength))).toBe(
      "f9e4c9506283baf8f1fef7b98917a8982e010c082859f11bd4442e7c5bdaee5a",
    );
  });

  it("builds a linear RGBA16F texture for the shader", () => {
    const texture = createDiffusionLutTexture();
    try {
      expect(texture).toBeInstanceOf(DataTexture);
      expect(texture.image.width).toBe(DIFFUSION_LUT_WIDTH);
      expect(texture.image.height).toBe(DIFFUSION_LUT_HEIGHT);
      expect(texture.type).toBe(HalfFloatType);
      expect(texture.format).toBe(RGBAFormat);
      expect(texture.magFilter).toBe(LinearFilter);
      expect(texture.minFilter).toBe(LinearFilter);
      expect(texture.image.data).toHaveLength(DIFFUSION_LUT_WIDTH * DIFFUSION_LUT_HEIGHT * 4);
    } finally {
      texture.dispose();
    }
  });
});

describe("31-band OMLC/melanin spectral integrator", () => {
  const defaults = readSkin({});

  it("matches the reference CIE XYZ integration at zero and default absorption", () => {
    const white = integrateDermalSpectrum(0, 0, 0, 0, 0);
    expect(white[0]).toBeCloseTo(12.82363744852806, 6);
    expect(white[1]).toBeCloseTo(10.160671019266987, 6);
    expect(white[2]).toBeCloseTo(9.672361944792605, 6);
    const melaninDensity = 0.036 + 0.145 * (1 - 0.85) ** 3;
    const reference = integrateDermalSpectrum(melaninDensity, 0.18, 0.08, 0.012, 0.76);
    expect(reference[0]).toBeCloseTo(10.04278432628435, 6);
    expect(reference[1]).toBeCloseTo(5.459210573051599, 6);
    expect(reference[2]).toBeCloseTo(2.5258506569498134, 6);
  });

  it("leaves all 16 skin swatches unchanged at default pigment settings", () => {
    expect(TONES).toHaveLength(16);
    for (const hex of TONES) {
      const gain = spectralGain(defaults, rgbOf(hex));
      expect(gain[0], hex).toBeCloseTo(1, 12);
      expect(gain[1], hex).toBeCloseTo(1, 12);
      expect(gain[2], hex).toBeCloseTo(1, 12);
    }
  });

  it("matches the reference spectral gain for all 16 swatches at raised melanin", () => {
    const settings = { ...defaults, skinMelanin: 35 };
    for (const [index, hex] of TONES.entries()) {
      const gain = spectralGain(settings, rgbOf(hex));
      const expected = MELANIN_35_REFERENCE[index] ?? [0, 0, 0];
      for (let channel = 0; channel < 3; channel += 1)
        expect(gain[channel], `${hex} channel ${channel}`).toBeCloseTo(
          expected[channel] as number,
          5,
        );
    }
  });

  it("attenuates red monotonically with melanin and stays finite and positive", () => {
    for (const hex of TONES) {
      const red = rgbOf(hex);
      let previous = Number.POSITIVE_INFINITY;
      for (let melanin = -100; melanin <= 100; melanin += 5) {
        const values = spectralGain({ ...defaults, skinMelanin: melanin }, red);
        for (const value of values) {
          expect(Number.isFinite(value)).toBe(true);
          expect(value).toBeGreaterThan(0);
        }
        expect(values[0]).toBeLessThan(previous);
        previous = values[0];
      }
    }
  });
});

describe("8x8x46^3 cubic B-spline body variation volume", () => {
  it("packs deterministically, centered, with a 256-byte aligned row stride", () => {
    const bytes = bodyVariationMap();
    expect(bytes).toHaveLength(BODY_VARIATION_MAP_SIZE * BODY_VARIATION_MAP_SIZE * 4);
    expect(sha256(bytes)).toBe("c1ca99cf5d98f59577a498fe046ad639c50e9c60c01e105dcb0ab93bc78ea426");
    expect(sha256(bodyVariationMap())).toBe(sha256(bytes));
    let sum = 0;
    let min = 255;
    let max = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        const value = bytes[i + channel] ?? 0;
        sum += value - 128;
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
      expect(bytes[i + 3]).toBe(0);
    }
    expect(Math.abs(sum / ((bytes.length / 4) * 3) + 36.26849365234375)).toBeLessThan(0.001);
    expect(min).toBe(0);
    expect(max).toBe(232);
    expect((BODY_VARIATION_MAP_SIZE * 4) % 256).toBe(0);
    expect((BODY_VARIATION_MAP_SIZE * BODY_VARIATION_MAP_SIZE * 4) % 256).toBe(0);
  });
});

describe("synthesized 1024^2 LEAN micro-normal texture", () => {
  const bytes = generateMicroNormal();

  it("is a seamless complete square with centered slopes, variance and cavity", () => {
    expect(bytes).toHaveLength(MICRO_NORMAL_SIZE * MICRO_NORMAL_SIZE * 4);
    expect(sha256(bytes)).toBe("04368ec5ba46b942700e881e1890217f67e2bffd93efda89192f70ba9e0bb7f8");
    let x = 0;
    let y = 0;
    let variance = 0;
    let cavity = 0;
    const count = MICRO_NORMAL_SIZE * MICRO_NORMAL_SIZE;
    for (let i = 0; i < bytes.length; i += 4) {
      x += (bytes[i] ?? 0) - 128;
      y += (bytes[i + 1] ?? 0) - 128;
      cavity += (bytes[i + 2] ?? 0) / 255;
      variance += (bytes[i + 3] ?? 0) / 1020;
    }
    expect(Math.abs(x / count)).toBeLessThan(0.01);
    expect(Math.abs(y / count)).toBeLessThan(0.01);
    expect(Math.abs(variance / count - 0.00865)).toBeLessThan(1e-4);
    expect(Math.abs(cavity / count - 0.12783)).toBeLessThan(1e-4);
  });

  it("loads lazily from the Cloudflare R2 origin with SHA-256 verification and cache reuse", async () => {
    const sha = sha256(bytes);
    const entry = { slug: "metahuman-skin-micro-normal", sha256: sha, bytes: bytes.length };
    const fetched = vi.fn(async (_input: string) => new Response(bytes.slice()));
    const cache = new Map<string, Promise<Uint8Array>>();
    const options = {
      origin: "https://assets.example.test/api/assets/public",
      fetcher: fetched,
      cache,
    };
    const first = await loadMicroNormalTexture({ ...options, asset: entry });
    const second = await loadMicroNormalTexture({ ...options, asset: entry });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(String(fetched.mock.calls[0]?.[0])).toBe(
      `https://assets.example.test/api/assets/public/${entry.slug}`,
    );
    for (const texture of [first, second]) {
      expect(texture.image.width).toBe(MICRO_NORMAL_SIZE);
      expect(texture.image.height).toBe(MICRO_NORMAL_SIZE);
      expect(texture.format).toBe(RGBAFormat);
      expect(texture.magFilter).toBe(LinearFilter);
      expect(texture.minFilter).toBe(LinearMipmapLinearFilter);
      expect(texture.wrapS).toBe(RepeatWrapping);
      expect(texture.wrapT).toBe(RepeatWrapping);
      expect(texture.anisotropy).toBe(4);
    }
    first.dispose();
    second.dispose();
  });

  it("refuses a tampered payload, a failed response and a malformed manifest entry", async () => {
    const entry = { slug: "metahuman-skin-micro-normal", sha256: "a".repeat(64), bytes: 8 };
    const fetch = vi.fn(async () => new Response(new Uint8Array(8).fill(7)));
    const cache = new Map<string, Promise<Uint8Array>>();
    await expect(loadSkinAsset(entry, { fetcher: fetch, cache })).rejects.toMatchObject({
      code: "TN_MH_HASH_MISMATCH",
    });
    expect(cache.size).toBe(0);
    await expect(
      loadSkinAsset(entry, {
        fetcher: vi.fn(async () => new Response("missing", { status: 404 })),
        cache,
      }),
    ).rejects.toMatchObject({ code: "TN_MH_ASSET_FETCH" });
    await expect(
      loadSkinAsset({ ...entry, sha256: "not-a-hash" }, { fetcher: fetch, cache }),
    ).rejects.toMatchObject({ code: "TN_MH_SCHEMA" });
    expect(entry.sha256).toBe("a".repeat(64));
  });
});

describe("texture-layer packers and R2 staging", () => {
  it("packs the 3-layer 384^2 dermis array with aligned rows and layers", () => {
    const packed = packDermisArray();
    expect(packed.size).toBe(SKIN_MAP_SIZE);
    expect(packed.depth).toBe(3);
    expect(packed.data).toHaveLength(3 * SKIN_MAP_SIZE * SKIN_MAP_SIZE * 4);
    const layerBytes = SKIN_MAP_SIZE * SKIN_MAP_SIZE * 4;
    expect((SKIN_MAP_SIZE * 4) % 256).toBe(0);
    expect(layerBytes % 256).toBe(0);
    expect(sha256(packed.data.subarray(2 * layerBytes))).toBe(sha256(bodyVariationMap()));

    const faceMap = new Uint8Array(SKIN_MAP_SIZE * SKIN_MAP_SIZE * 3);
    for (let i = 0; i < faceMap.length; i += 1) faceMap[i] = i % 251;
    const withFace = packDermisArray({ faceMap });
    const layer1 = withFace.data.subarray(layerBytes, 2 * layerBytes);
    const expected = new Uint8Array(layerBytes);
    for (let i = 0, pixel = 0; i < faceMap.length; i += 3, pixel += 4) {
      expected[pixel] = faceMap[i] ?? 0;
      expected[pixel + 1] = faceMap[i + 1] ?? 0;
      expected[pixel + 2] = faceMap[i + 2] ?? 0;
      expected[pixel + 3] = 255;
    }
    expect(sha256(layer1)).toBe(sha256(expected));
    expect(() => packDermisArray({ faceMap: new Uint8Array(12) })).toThrow(/TN_MH_LENGTH/u);

    const array = new DataArrayTexture(packed.data, packed.size, packed.size, packed.depth);
    try {
      expect(array.image.depth).toBe(3);
      expect(array.image.width).toBe(SKIN_MAP_SIZE);
    } finally {
      array.dispose();
    }
  });

  it("packs an 8-layer chest/collar overlay array with nearest-neighbour resize", () => {
    const slots = [
      "mapChestBaseColor",
      "mapChestNormal",
      "mapChestCavity",
      "mapBodyUnderwearBaseColor",
      "mapBodyUnderwearNormal",
      "mapBodyUnderwearMask",
      "mapChestUnderwearBaseColor",
      "mapChestUnderwearNormal",
    ] as const;
    const layers = slots.map((key, index) => ({
      key,
      width: 8,
      height: 8,
      data: new Uint8Array(8 * 8 * 4).fill(index * 17),
    }));
    const packed = packTextureLayers(layers);
    expect(packed.size).toBe(8);
    expect(packed.depth).toBe(8);
    expect(packed.data).toHaveLength(8 * 8 * 4 * 8);
    expect(packed.indices["mapChestCavity"]).toBe(2);
    expect(packed.indices["mapChestUnderwearNormal"]).toBe(7);
    for (const [index, layer] of layers.entries()) {
      const slice = packed.data.subarray(index * 8 * 8 * 4, (index + 1) * 8 * 8 * 4);
      expect(slice).toEqual(layer.data);
    }
    const scaled = packTextureLayers(
      [{ key: "a", width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(9) }],
      4,
    );
    expect(scaled.data).toHaveLength(4 * 4 * 4);
    expect(scaled.data[0]).toBe(9);
    expect(() =>
      packTextureLayers([{ key: "a", width: 4, height: 4, data: new Uint8Array(12) }]),
    ).toThrow(/TN_MH_LENGTH/u);
  });

  it("packs and unpacks the base64 face map", () => {
    const data = new Uint8Array(SKIN_MAP_SIZE * SKIN_MAP_SIZE * 3);
    for (let i = 0; i < data.length; i += 1) data[i] = (i * 37) % 256;
    const encoded = packFaceMap(data);
    expect(encoded).toHaveLength(4 * Math.ceil(data.length / 3));
    expect(unpackFaceMap(encoded)).toEqual(data);
    expect(() => packFaceMap(new Uint8Array(6))).toThrow(/TN_MH_SCHEMA/u);
    expect(() => unpackFaceMap("AAAA")).toThrow(/TN_MH_SCHEMA/u);
    expect(() => unpackFaceMap(`${encoded}!`)).toThrow(/TN_MH_SCHEMA/u);
  });

  it("packs a cosine-blended library sample with means and derivatives", () => {
    const size = 64;
    const overlap = 8;
    const color = new Uint8Array(size * size * 4);
    const gray = new Uint8Array(size * size * 4);
    const normal = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i += 1) {
      color.set([51, 102, 153, 255], i * 4);
      gray.set([10, 204, 20, 30], i * 4);
      normal.set([128, 64, 200, 255], i * 4);
    }
    const packed = packLibrarySample(color, gray, normal, size, overlap);
    const width = size - overlap;
    expect(packed.width).toBe(width);
    expect(packed.data).toHaveLength(width * width * 4 * 2);
    expect(packed.mean[0]).toBeCloseTo(51 / 255, 6);
    expect(packed.mean[1]).toBeCloseTo(102 / 255, 6);
    expect(packed.mean[2]).toBeCloseTo(153 / 255, 6);
    expect(packed.mean[3]).toBeCloseTo(204 / 255, 6);
    expect(packed.mean[4]).toBeCloseTo(128 / 255, 6);
    expect(packed.mean[5]).toBeCloseTo(64 / 255, 6);
    const plane = width * width * 4;
    expect(packed.data[plane + 2]).toBe(128);
    expect(packed.data[plane + 3]).toBe(128);
    expect(() => packLibrarySample(color, gray, normal, size, 1)).toThrow(/TN_MH_SCHEMA/u);
    expect(() => packLibrarySample(color, gray, new Uint8Array(4), size, overlap)).toThrow(
      /TN_MH_SCHEMA/u,
    );
  });

  it("loads the three Soft Porcelain v1 maps lazily with SHA-256 verification", async () => {
    const color = new Uint8Array([1, 2, 3, 4]);
    const gray = new Uint8Array([5, 6, 7, 8]);
    const normal = new Uint8Array([9, 10, 11, 12]);
    const assets = {
      color: { slug: "metahuman-skin-porcelain-color", sha256: sha256(color), bytes: 4 },
      gray: { slug: "metahuman-skin-porcelain-gray", sha256: sha256(gray), bytes: 4 },
      normal: { slug: "metahuman-skin-porcelain-normal", sha256: sha256(normal), bytes: 4 },
    };
    const payloads: Record<string, Uint8Array> = {
      [assets.color.slug]: color,
      [assets.gray.slug]: gray,
      [assets.normal.slug]: normal,
    };
    const fetched = vi.fn(async (input: string) => {
      const slug = String(input).split("/").pop() ?? "";
      return new Response(payloads[slug]?.slice() ?? new Uint8Array());
    });
    const options = {
      origin: "https://assets.example.test/api/assets/public",
      fetcher: fetched,
      cache: new Map<string, Promise<Uint8Array>>(),
      assets,
    };
    const maps = await loadSoftPorcelainV1(options);
    expect(maps.color).toEqual(color);
    expect(maps.gray).toEqual(gray);
    expect(maps.normal).toEqual(normal);
    expect(fetched).toHaveBeenCalledTimes(3);
    await loadSoftPorcelainV1(options);
    expect(fetched).toHaveBeenCalledTimes(3);
    expect(SKIN_ASSETS.microNormal.sha256).toBe(
      "04368ec5ba46b942700e881e1890217f67e2bffd93efda89192f70ba9e0bb7f8",
    );
    expect(SKIN_ASSETS.porcelainColor.sha256).toBe(
      "9df2e63700578f3958c7c03f9a23b15d7ff3a04b5f088fba14e29c74a37982f0",
    );
    expect(SKIN_ASSETS.porcelainGray.sha256).toBe(
      "2553a1abd1d780f47e6e4707ca475ebf57e49d10a3aa24c47c1601c3f585e3e0",
    );
    expect(SKIN_ASSETS.porcelainNormal.sha256).toBe(
      "f7da09b9c5ec1138fa85721e0c07f57fbebf02ccdf74b8b4b79fceb0bd707be9",
    );
  });

  it("tracks zero binary skin assets under src", async () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "skin");
    const entries = await readdir(root, { withFileTypes: true, recursive: true });
    const binaries = entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .filter((name) => /\.(?:bin|png|jpe?g|webp|ktx2|glb|dna)$/iu.test(name));
    expect(binaries).toEqual([]);
  });
});

describe("2-byte (curvature, thickness) vertex optics", () => {
  it("round-trips within quantization and clamps to the physical domain", () => {
    expect(encodeSkinVertex(1.5, 32)).toEqual([255, 255]);
    expect(encodeSkinVertex(0, 0)).toEqual([0, 0]);
    expect(encodeSkinVertex(-3, 80)).toEqual([0, 255]);
    expect(() => encodeSkinVertex(Number.POSITIVE_INFINITY, 4)).toThrow(MetaHumanAssetError);
    expect(() => encodeSkinVertex(Number.NaN, 4)).toThrow(MetaHumanAssetError);
    const encoded = encodeSkinVertex(0.4, 4);
    expect(encoded[0]).toBeGreaterThan(60);
    const decoded = decodeSkinVertex(encoded[0], encoded[1]);
    expect(decoded.curvature).toBeCloseTo(0.4, 1);
    expect(decoded.thicknessMm).toBeCloseTo(4, 0);
  });

  it("packs one RGBA-free 2-byte pair per vertex and decodes a float attribute", () => {
    const vertices = [
      { curvature: 0.05, thicknessMm: 1.2 },
      { curvature: 0.9, thicknessMm: 18.5 },
      { curvature: 1.5, thicknessMm: 32 },
    ];
    const packed = packSkinOptics(vertices);
    expect(packed).toHaveLength(vertices.length * 2);
    expect(packed[4]).toBe(255);
    expect(packed[5]).toBe(255);
    const decoded = decodeSkinOptics(packed);
    expect(decoded).toHaveLength(vertices.length * 2);
    expect(decoded[0]).toBeCloseTo(0.05, 2);
    expect(Math.abs((decoded[1] as number) - 1.2)).toBeLessThan(0.07);
    expect(decoded[4]).toBeCloseTo(1.5, 2);
    expect(decoded[5]).toBe(32);
    expect(() => decodeSkinOptics(new Uint8Array(3))).toThrow(/TN_MH_LENGTH/u);
  });
});

describe("skin parameter, finish and view schemas", () => {
  it("ships 16 swatches, 7 finishes, 11 views and consistent defaults", () => {
    expect(TONES).toHaveLength(16);
    expect(Object.keys(SKIN_FINISHES)).toHaveLength(7);
    expect(SKIN_VIEWS).toHaveLength(11);
    expect(SKIN_VIEWS[0]).toBe("Shaded");
    expect(SKIN_VIEWS[10]).toBe("Detail fade");
    expect(new Set(SKIN_CONTROLS.map((control) => control.id)).size).toBe(SKIN_CONTROLS.length);
    expect(readSkin({})).toEqual(SKIN_DEFAULTS);
    for (const control of SKIN_CONTROLS) {
      expect(control.min).toBeLessThanOrEqual(control.default);
      expect(control.default).toBeLessThanOrEqual(control.max);
      expect(control.max).toBeGreaterThan(control.min);
      expect(control.step).toBeGreaterThan(0);
      expect(readSkin({ [control.id]: Number.POSITIVE_INFINITY })[control.id]).toBe(
        control.default,
      );
      expect(readSkin({ [control.id]: control.min - 10 })[control.id]).toBe(control.min);
      expect(readSkin({ [control.id]: control.max + 10 })[control.id]).toBe(control.max);
    }
  });

  it("applies a finish without touching constitution, scattering or library choices", () => {
    const look: Record<string, number> = { ...SKIN_DEFAULTS, skinMelanin: 40, skinRed: 124 };
    applyFinish(look, "Oily");
    expect(look.skinMelanin).toBe(40);
    expect(look.skinRed).toBe(124);
    expect(look.skinOil).toBe(72);
    expect(look.skinRoughness).toBe(36);
    expect(SKIN_FINISHES.Natural).toEqual({});
  });
});
