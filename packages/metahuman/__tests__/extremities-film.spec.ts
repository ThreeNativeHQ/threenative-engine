import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  buildDorsalVeins,
  createNailPlate,
  enamelCards,
  keratinMaps,
  keratinTransmission,
  nailFilmAttributes,
  portableNailFilm,
  sampleDorsalVeins,
} from "../src/extremities/index.js";
import { chunks } from "../src/rig/sparse.js";

function bed() {
  const indices: number[] = [];
  const p: number[] = [];
  for (let y = 0; y <= 24; y++)
    for (let x = 0; x <= 16; x++) {
      const u = x / 8 - 1;
      const v = y / 24;
      p.push(u * 0.003, -0.00045 * u * u - 0.0002 * (2 * v - 1) ** 2, 0.011 * v);
      if (x < 16 && y < 24) {
        const a = y * 17 + x;
        indices.push(a, a + 17, a + 1, a + 1, a + 17, a + 18);
      }
    }
  return {
    positions: Float32Array.from(p),
    triangles: Uint32Array.from(indices),
    origin: new Vector3(0, 0, 0.011 * 0.53),
    forward: new Vector3(0, 0, 1),
    dorsal: new Vector3(0, 1, 0),
  };
}

describe("keratin film, catchlights and portable nail bake", () => {
  it("generates one shared 128² keratin normal and finish map", () => {
    const maps = keratinMaps();
    expect(keratinMaps()).toBe(maps);
    expect(maps.size).toBe(128);
    expect(maps.normal).toHaveLength(128 * 128 * 4);
    expect(maps.finish).toHaveLength(128 * 128 * 4);
    let tilt = 0;
    for (let i = 0; i < maps.normal.length; i += 4) {
      const n = [0, 1, 2].map((k) => (maps.normal[i + k] as number) / 127.5 - 1);
      expect(Math.hypot(...(n as [number, number, number]))).toBeCloseTo(1, 1);
      tilt = Math.max(tilt, Math.hypot(n[0] as number, n[1] as number));
      // glTF reads roughness from G and metalness from B: the plate stays dielectric via the factor.
      expect(maps.finish[i]).toBe(255);
      expect(maps.finish[i + 1]).toBeGreaterThanOrEqual(180);
    }
    expect(tilt).toBeGreaterThan(0.01);
  });

  it("attenuates the bed through keratin by Beer-Lambert with a red-favouring path", () => {
    const bedColor: readonly [number, number, number] = [0.8, 0.35, 0.35];
    const scatter: readonly [number, number, number] = [0.9, 0.86, 0.82];
    expect(keratinTransmission(bedColor, scatter, 0)).toEqual(bedColor);
    const thin = keratinTransmission(bedColor, scatter, 0.3);
    const thick = keratinTransmission(bedColor, scatter, 6);
    for (let i = 0; i < 3; i++)
      expect(Math.abs((thick[i] as number) - (scatter[i] as number))).toBeLessThan(0.02);
    const kept = (c: readonly number[], i: number) =>
      ((c[i] as number) - (scatter[i] as number)) /
      ((bedColor[i] as number) - (scatter[i] as number));
    expect(kept(thin, 0)).toBeGreaterThan(kept(thin, 2));
    expect(() => keratinTransmission(bedColor, scatter, -1)).toThrow(RangeError);
  });

  it("lays out four elliptical studio cards with unit axes and linear power", () => {
    const cards = enamelCards({ power: 1, fingers: true });
    expect(cards).toHaveLength(48);
    for (let i = 0; i < 48; i += 4)
      expect(
        Math.hypot(cards[i] as number, cards[i + 1] as number, cards[i + 2] as number),
      ).toBeCloseTo(1, 5);
    const double = enamelCards({ power: 2, fingers: true });
    expect(double[3]).toBeCloseTo(2 * (cards[3] as number), 5);
    expect(
      enamelCards({ power: 0 })
        .filter((_, i) => i % 12 === 3)
        .every((w) => w === 0),
    ).toBe(true);
    expect(cards[3]).not.toBe(enamelCards({ power: 1 })[3]);
  });

  it("bakes the free edge and tip transmission into a portable glTF vertex colour", () => {
    const plate = createNailPlate(bed(), { id: "index", halfWidth: 0.0023, halfLength: 0.004 });
    const film = nailFilmAttributes(plate);
    const count = plate.positions.length / 3;
    expect(film.film).toHaveLength(count * 4);
    expect(film.uv).toHaveLength(count * 2);
    const gaps = Array.from({ length: count }, (_, i) => film.film[4 * i] as number);
    expect(Math.min(...gaps)).toBeLessThan(-3);
    expect(Math.max(...gaps)).toBeGreaterThan(0.5);
    for (let i = 0; i < count; i++) expect(film.film[4 * i + 3]).toBeGreaterThan(0);

    const baked = portableNailFilm(plate, film, {
      bed: [0.78, 0.42, 0.4],
      edge: [0.93, 0.9, 0.84],
      scatter: [0.9, 0.86, 0.82],
      clarity: 0.8,
    });
    expect(baked.color).toHaveLength(count * 4);
    expect(baked.color.every((c) => c >= 0 && c <= 1)).toBe(true);
    expect(baked.transparent).toBe(true);
    const { json, bin } = chunks(baked.glb);
    const primitive = (json.meshes?.[0]?.primitives?.[0] ?? {}) as {
      attributes?: Record<string, number>;
    };
    expect(Object.keys(primitive.attributes ?? {}).sort()).toEqual([
      "COLOR_0",
      "NORMAL",
      "POSITION",
      "TEXCOORD_0",
    ]);
    expect(json.accessors?.[primitive.attributes?.COLOR_0 as number]?.type).toBe("VEC4");
    const images = json.images as { bufferView: number }[];
    expect(images).toHaveLength(2);
    for (const image of images) {
      const view = json.bufferViews?.[image.bufferView] ?? {};
      expect([...bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + 4)]).toEqual([
        137, 80, 78, 71,
      ]);
    }
    const opaque = portableNailFilm(plate, film, {
      bed: [0.78, 0.42, 0.4],
      edge: [0.93, 0.9, 0.84],
      scatter: [0.9, 0.86, 0.82],
      clarity: 0,
    });
    expect(opaque.transparent).toBe(false);
  });

  it("samples dorsal veins with an analytic gradient and L4 junctions", () => {
    const hand = buildDorsalVeins("hand");
    const on = sampleDorsalVeins(hand, 4, -22);
    expect(on.height).toBeGreaterThan(0.5);
    expect(on.absorb).toBeGreaterThan(0.5);
    expect(sampleDorsalVeins(hand, 60, 20).height).toBe(0);
    for (const [x, y] of [
      [5.1, -10],
      [-16.4, 24.2],
      [9.2, 25.5],
    ] as const) {
      const s = sampleDorsalVeins(hand, x, y);
      const h = 1e-4;
      const dx =
        (sampleDorsalVeins(hand, x + h, y).height - sampleDorsalVeins(hand, x - h, y).height) /
        (2 * h);
      const dy =
        (sampleDorsalVeins(hand, x, y + h).height - sampleDorsalVeins(hand, x, y - h).height) /
        (2 * h);
      expect(s.gradient[0]).toBeCloseTo(dx, 3);
      expect(s.gradient[1]).toBeCloseTo(dy, 3);
    }
    const foot = buildDorsalVeins("foot");
    expect(sampleDorsalVeins(foot, 141.5, -3, 1).height).toBeGreaterThan(0);
    expect(() => sampleDorsalVeins(foot, Number.NaN, 0)).toThrow(RangeError);
  });
});
