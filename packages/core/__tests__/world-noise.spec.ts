import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { NOISE_PERIOD, NOISE_TEXELS, bakeNoiseVolume, mxPerlin3 } from "../src/world-noise.js";

const SIZE = NOISE_PERIOD * NOISE_TEXELS;

describe("baked MaterialX noise volume", () => {
  it("is zero on every lattice point and stays inside [-1, 1], as three's Perlin is", () => {
    for (let i = 0; i < 64; i += 1) expect(mxPerlin3(i * 3 - 40, i * 7 - 90, i * 11 + 5)).toBe(0);
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < 20000; i += 1) {
      const n = mxPerlin3(Math.sin(i) * 500, Math.cos(i * 1.3) * 500, i * 0.37);
      lo = Math.min(lo, n);
      hi = Math.max(hi, n);
    }
    expect(lo).toBeGreaterThan(-1);
    expect(hi).toBeLessThan(1);
    expect(hi - lo).toBeGreaterThan(1); // a field, not a constant
  });

  it("tiles: the wrapped lattice repeats every period and matches the unwrapped one inside it", () => {
    for (let i = 0; i < 200; i += 1) {
      const [x, y, z] = [
        (i * 0.731) % NOISE_PERIOD,
        (i * 0.377) % NOISE_PERIOD,
        (i * 0.913) % NOISE_PERIOD,
      ];
      expect(
        mxPerlin3(x + NOISE_PERIOD, y - NOISE_PERIOD, z + 2 * NOISE_PERIOD, NOISE_PERIOD),
      ).toBeCloseTo(mxPerlin3(x, y, z, NOISE_PERIOD), 5);
      // Away from the last cell (whose far corners wrap to 0) the tile is three's own field.
      if (x < NOISE_PERIOD - 1 && y < NOISE_PERIOD - 1 && z < NOISE_PERIOD - 1)
        expect(mxPerlin3(x, y, z, NOISE_PERIOD)).toBeCloseTo(mxPerlin3(x, y, z), 6);
    }
  });

  it("bakes the same bytes on every version, so a faster bake changes no material", () => {
    expect(createHash("sha256").update(bakeNoiseVolume()).digest("hex")).toMatch(
      /^9388e88635a918ed/,
    );
  });

  it("reads the gradients once for each row of a cell, not once for each texel", () => {
    let reads = 0;
    const Floats = globalThis.Float32Array;
    // The gradient table is the one array of 4 channels x 512 corners x 3 components.
    vi.stubGlobal(
      "Float32Array",
      new Proxy(Floats, {
        construct(target, [size]: [number]) {
          const table = new target(size);
          if (size !== 6144) return table;
          return new Proxy(table, {
            get(array, key) {
              if (typeof key === "string" && /^\d/.test(key)) reads += 1;
              const value = Reflect.get(array, key) as unknown;
              return typeof value === "function" ? value.bind(array) : value;
            },
          });
        },
      }),
    );
    try {
      const bytes = bakeNoiseVolume().length;
      expect(reads).toBeGreaterThan(0);
      expect(reads / bytes).toBeLessThanOrEqual(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("stores each channel's field at the texel centres to within one byte", () => {
    const started = performance.now();
    const data = bakeNoiseVolume();
    const ms = performance.now() - started;
    expect(data.length).toBe(SIZE ** 3 * 4);
    for (let i = 0; i < 4000; i += 1) {
      const tx = (i * 97) % SIZE;
      const ty = (i * 61) % SIZE;
      const tz = (i * 29) % SIZE;
      const channel = i % 4;
      const decoded =
        ((data[((tz * SIZE + ty) * SIZE + tx) * 4 + channel] as number) / 255) * 2 - 1;
      const at = (t: number) => (t + 0.5) / NOISE_TEXELS;
      expect(
        Math.abs(decoded - mxPerlin3(at(tx), at(ty), at(tz), NOISE_PERIOD, channel * 1031)),
      ).toBeLessThan(1.01 / 255);
    }
    // Baked once per page on the main thread: keep it a loading-screen cost, not a stall.
    expect(ms).toBeLessThan(3000);
  });
});
