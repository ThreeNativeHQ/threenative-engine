import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  RepeatWrapping,
} from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type IReflectionSkyOptions, reflectionSkyTexture } from "../src/reflection-sky.js";

const options: IReflectionSkyOptions = {
  sunDirection: { x: 0.6, y: 0.3, z: -0.74 },
  sunColor: 0xffc6a0,
  lowColor: 0xbdaea9,
  highColor: 0xadaeb8,
  groundColor: 0x4a4038,
};

describe("reflectionSkyTexture", () => {
  afterEach(() => vi.restoreAllMocks());

  it("paints dark ground, a bright sun and a closed seam on plain three.js", () => {
    const map = reflectionSkyTexture(options);
    expect(map.mapping).toBe(EquirectangularReflectionMapping);
    expect(map.type).toBe(HalfFloatType);
    expect([map.wrapS, map.wrapT]).toEqual([RepeatWrapping, ClampToEdgeWrapping]);
    expect([map.magFilter, map.minFilter]).toEqual([LinearFilter, LinearFilter]);
    const data = map.image.data as Uint16Array;
    const green = (i: number, j: number) =>
      DataUtils.fromHalfFloat(data[(j * 256 + i) * 4 + 1] as number);
    let ground = 0;
    let horizon = 0;
    let best = { value: 0, i: 0, j: 0 };
    let seam = 0;
    let inside = 0;
    for (let i = 0; i < 256; i++) {
      ground += green(i, 30);
      horizon += green(i, 65);
      for (let j = 0; j < 128; j++)
        if (green(i, j) > best.value) best = { value: green(i, j), i, j };
    }
    for (let j = 0; j < 128; j++) {
      seam += Math.abs(green(255, j) - green(0, j));
      inside += Math.abs(green(1, j) - green(0, j)) + Math.abs(green(255, j) - green(254, j));
    }
    expect(ground).toBeLessThan(horizon * 0.5);
    const turn = ((best.i + 0.5) / 256 - 0.5) * 2 * Math.PI;
    const up = ((best.j + 0.5) / 128 - 0.5) * Math.PI;
    const toSun =
      (Math.cos(turn) * Math.cos(up) * 0.6 +
        Math.sin(up) * 0.3 -
        Math.sin(turn) * Math.cos(up) * 0.74) /
      Math.hypot(0.6, 0.3, 0.74);
    expect(toSun).toBeGreaterThan(Math.cos((2 * Math.PI) / 180));
    expect(seam).toBeLessThan(inside);
  });

  it("hands every value to the engine in one call and paints nothing itself", () => {
    const calls: number[][] = [];
    const prototype = DataTexture.prototype as unknown as Record<string, unknown>;
    prototype.__tnFillReflectionSky = (values: number[]) => calls.push(values);
    try {
      const map = reflectionSkyTexture({ ...options, cloudLight: 2.25, groundLight: 0.7 });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toHaveLength(53);
      // The native kernel reads the two gains at these offsets in reflection_sky.h.
      expect(calls[0]?.[24]).toBe(2.25);
      expect(calls[0]?.[36]).toBe(0.7);
      expect(map.image.data).toBeNull();
    } finally {
      Reflect.deleteProperty(prototype, "__tnFillReflectionSky");
    }
  });

  it("refuses bad sizes, numbers and a zero sun", () => {
    for (const width of [0, 1, 2.5, 5000, Number.NaN])
      expect(() => reflectionSkyTexture({ ...options, width })).toThrow(/reflectionSkyTexture/);
    expect(() => reflectionSkyTexture({ ...options, groundShine: Number.NaN })).toThrow(/finite/);
    expect(() => reflectionSkyTexture({ ...options, sunDirection: { x: 0, y: 0, z: 0 } })).toThrow(
      /zero/,
    );
  });
});
