import { strFromU8, unzipSync, unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportLipMaps, traceLipPixels } from "../src/head/lips/index.js";

function mouthCrop(gap: number, detail?: "center" | "upper" | "both" | "gloss") {
  const width = 128;
  const height = 72;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = (x - 64) / 44;
      const arc = Math.sqrt(Math.max(0, 1 - u * u));
      const fromSeam = y - 36 - 2 * u;
      const lip = Math.abs(u) <= 1 && fromSeam >= -14 * arc && fromSeam <= 16 * arc;
      const cavity = lip && Math.abs(fromSeam) <= Math.max(0.5, gap * arc);
      const enamelDistance =
        detail === "both" ? Math.abs(fromSeam) - 5 : fromSeam + (detail === "upper" ? 5 : 0);
      const enamel =
        cavity &&
        detail &&
        detail !== "gloss" &&
        Math.abs(u) < 0.78 &&
        Math.abs(enamelDistance) < 3;
      const gloss =
        detail === "gloss" && lip && Math.abs(u) < 0.7 && Math.abs(Math.abs(fromSeam) - 8) < 0.75;
      const rgb =
        enamel || gloss
          ? [230, 232, 229]
          : cavity
            ? [36, 25, 29]
            : lip
              ? [168, 60, 85]
              : [175, 140, 127];
      data.set([...rgb, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

describe("chromatic lip contour", () => {
  it.each([undefined, "gloss"] as const)(
    "keeps a thin contact line closed with detail=%s",
    (detail) => {
      const trace = traceLipPixels(mouthCrop(0, detail));
      expect(trace.open).toBe(false);
      expect(trace.innerUpper).toEqual(trace.innerLower);
      expect(trace.upper).toHaveLength(17);
    },
  );

  it.each([undefined, "center", "upper", "both"] as const)(
    "traces one opening with teeth=%s",
    (teeth) => {
      const trace = traceLipPixels(mouthCrop(8, teeth));
      expect(trace.open).toBe(true);
      expect(Math.abs((trace.upper[0]?.[0] ?? 0) - 20)).toBeLessThanOrEqual(2);
      expect(Math.abs((trace.upper.at(-1)?.[0] ?? 0) - 108)).toBeLessThanOrEqual(2);
      for (let i = 4; i <= 12; i++) {
        const upper = trace.innerUpper[i]?.[1] ?? Number.POSITIVE_INFINITY;
        const lower = trace.innerLower[i]?.[1] ?? Number.NEGATIVE_INFINITY;
        expect((trace.upper[i]?.[1] ?? Number.POSITIVE_INFINITY) + 2).toBeLessThan(upper);
        expect(upper).toBeLessThan(33);
        expect(lower).toBeGreaterThan(39);
        expect((trace.lower[i]?.[1] ?? Number.NEGATIVE_INFINITY) - 2).toBeGreaterThan(lower);
      }
    },
  );

  it("rejects malformed crops and crops without a chromatic rim", () => {
    const crop = mouthCrop(0);
    expect(() => traceLipPixels({ ...crop, width: crop.width - 0.5 })).toThrow(/crop/i);
    expect(() => traceLipPixels({ ...crop, data: crop.data.subarray(4) })).toThrow(/crop/i);
    crop.data.fill(128);
    expect(() => traceLipPixels(crop)).toThrow(/outline/i);
  });
});

function readLinearPng(bytes: Uint8Array | undefined, channels: 1 | 3) {
  if (!bytes) throw new Error("Missing PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(bytes.subarray(0, 8)).toEqual(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10));
  expect(view.getUint32(8)).toBe(13);
  expect(strFromU8(bytes.subarray(12, 16))).toBe("IHDR");
  expect(view.getUint32(16)).toBe(512);
  expect(view.getUint32(20)).toBe(256);
  expect(Array.from(bytes.subarray(24, 29))).toEqual([8, channels === 1 ? 0 : 2, 0, 0, 0]);
  const idatLength = view.getUint32(33);
  expect(strFromU8(bytes.subarray(37, 41))).toBe("IDAT");
  expect(view.getUint32(45 + idatLength)).toBe(0);
  expect(strFromU8(bytes.subarray(49 + idatLength, 53 + idatLength))).toBe("IEND");
  expect(bytes.length).toBe(57 + idatLength);
  const rows = unzlibSync(bytes.subarray(41, 41 + idatLength));
  const stride = 512 * channels + 1;
  expect(rows.length).toBe(stride * 256);
  expect(rows.filter((_, i) => i % stride === 0)).toEqual(new Uint8Array(256));
  return rows.filter((_, i) => i % stride !== 0);
}

describe("lip relief archive", () => {
  it("exports only the linear detail maps and describes the +Y strip-local normal", () => {
    const width = 512;
    const height = 256;
    const chart = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const relief = ((y % 128) * 8 + x * 4) % 256;
        const heightByte = x === 200 ? (y < 128 ? 0 : 255) : relief;
        chart.set([heightByte, (x + y) % 256, (2 * y) % 256, x % 256], (y * width + x) * 4);
      }
    }
    const zip = unzipSync(exportLipMaps(chart, "generated"));
    const maps = ["height.png", "pigment-variation.png", "roughness.png", "wetness.png"];
    expect(Object.keys(zip).sort()).toEqual([...maps, "material.json", "normal.png"].sort());
    for (const [channel, name] of maps.entries()) {
      expect(readLinearPng(zip[name], 1)).toEqual(chart.filter((_, i) => i % 4 === channel));
    }

    const normals = readLinearPng(zip["normal.png"], 3);
    const pixel = (x: number, y: number) =>
      Array.from(normals.subarray((y * width + x) * 3, (y * width + x) * 3 + 3));
    expect(pixel(4, 4)).toEqual([126, 131, 255]);
    expect(pixel(200, 127)[1]).toBe(128);
    expect(pixel(200, 128)[1]).toBe(128);

    const json = zip["material.json"];
    if (!json) throw new Error("Missing material metadata");
    const metadata = JSON.parse(strFromU8(json));
    expect(metadata).toMatchObject({
      version: 1,
      source: "generated",
      width,
      height,
      uv: { origin: "top left" },
      maps: {
        "normal.png": { space: "OpenGL tangent +Y up", derivedFrom: "height.png" },
      },
    });
    expect(Object.keys(metadata).sort()).toEqual([
      "format",
      "height",
      "interpretation",
      "maps",
      "source",
      "uv",
      "version",
      "width",
    ]);
    expect(Object.keys(metadata.maps).sort()).toEqual([...maps, "normal.png"].sort());
  });

  it("rejects a truncated chart", () => {
    expect(() => exportLipMaps(new Uint8Array(512 * 256 * 4 - 1), "photo")).toThrow(/size/i);
  });
});
