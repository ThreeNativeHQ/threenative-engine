import { strFromU8, unzipSync, unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  type LipLines,
  captureLipMap,
  detectLip,
  exportLipMapZip,
  exportLipMaps,
  fitLips,
  packLipMap,
  traceLipPixels,
  unpackLipMap,
} from "../src/head/lips/index.js";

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

function texturedMouth() {
  const photo = mouthCrop(8, "both");
  for (let y = 0; y < photo.height; y++) {
    for (let x = 0; x < photo.width; x++) {
      const i = 4 * (y * photo.width + x);
      if (photo.data[i] !== 168) continue;
      const highlight = x > 52 && x < 64 && y > 21 && y < 28;
      if (highlight) photo.data.set([224, 204, 205], i);
      else photo.data[i] = 145 + 24 * Math.sin(x);
    }
  }
  return photo;
}

describe("personal lip mapping", () => {
  it("uses MediaPipe-indexed landmarks for a portrait without a chromatic rim", async () => {
    const crop = mouthCrop(0);
    crop.data.fill(255);
    const rings = [
      [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291],
      [61, 78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 291],
      [61, 78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 291],
      [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291],
    ];
    const landmarks: { x: number; y: number }[] = [];
    for (const [row, ids] of rings.entries()) {
      for (const [i, id] of ids.entries()) {
        const t = i / (ids.length - 1);
        landmarks[id] = {
          x: (20 + 88 * t) / 128,
          y: (36 + (row - 1.5) * 9 * Math.sin(Math.PI * t)) / 72,
        };
      }
    }
    await expect(detectLip(crop, { detect: async () => landmarks })).resolves.toMatchObject({
      open: true,
    });
    const colored = mouthCrop(0);
    expect(await detectLip(colored, { detect: () => undefined })).toEqual(traceLipPixels(colored));
  });

  it("fits 23 orthographic stations while guarding four poses, pins and candidate folds", () => {
    const width = 0.08;
    const keys = ["upper", "innerUpper", "innerLower", "lower"] as const;
    const curves = {
      upper: [0, 1, 2],
      innerUpper: [0, 3, 2],
      innerLower: [0, 4, 2],
      lower: [0, 5, 2],
    };
    const trace = {
      upper: [
        [20, 36],
        [64, 18],
        [108, 36],
      ],
      innerUpper: [
        [20, 36],
        [64, 32],
        [108, 36],
      ],
      innerLower: [
        [20, 36],
        [64, 40],
        [108, 36],
      ],
      lower: [
        [20, 36],
        [64, 54],
        [108, 36],
      ],
    } as const;
    const seen = new Set<string>();
    const result = fitLips({
      trace,
      curves,
      triangles: Uint32Array.of(0, 1, 3, 0, 3, 4, 0, 4, 5, 0, 6, 7),
      pins: [0],
      controls: [{ min: 0, max: 100, value: 0 }],
      evaluate: ([value = 0], pose) => {
        seen.add(pose);
        const rise = (value / 100) * width;
        return Float32Array.of(
          0,
          0,
          0,
          width / 2,
          0.006 + rise,
          0,
          width,
          0,
          0,
          width / 2,
          0.004,
          0,
          width / 2,
          -0.004,
          0,
          width / 2,
          -0.016,
          0,
          0,
          -0.03,
          0,
          0.03 - (pose === "smile" ? 1.8 * rise : 0),
          -0.03,
          0,
        );
      },
    });
    expect(seen).toEqual(new Set(["rest", "blink", "smile", "jaw"]));
    expect(result.error).toBeLessThan(result.initialError / 3);
    expect(result.controls[0]).toBeGreaterThan(10);
    expect(result.controls[0]).toBeLessThan(20);
    for (const key of keys) expect(result.lines[key]).toHaveLength(25);
  });

  it("unwraps scalar detail, roundtrips the codec and exports the same bytes to PNG", async () => {
    const photo = texturedMouth();
    const look = await captureLipMap(photo, traceLipPixels(photo));
    expect(Object.keys(look).sort()).toEqual(["lipColor", "lipLowerColor", "lipMap"]);
    const { bytes, source } = unpackLipMap(look.lipMap);
    expect(source).toBe("photo");
    expect(bytes).toHaveLength(512 * 256 * 4);
    expect(packLipMap(bytes, source)).toBe(look.lipMap);
    for (let c = 0; c < 4; c++) {
      expect(new Set(bytes.filter((_, i) => i % 4 === c)).size).toBeGreaterThan(5);
    }
    expect(() => unpackLipMap(`${look.lipMap.slice(0, -3)}===`)).toThrow(/encoding/i);
    const zip = unzipSync(exportLipMapZip(look.lipMap));
    expect(Object.keys(zip).sort()).toEqual([
      "height.png",
      "material.json",
      "normal.png",
      "pigment-variation.png",
      "roughness.png",
      "wetness.png",
    ]);
    expect(readLinearPng(zip["height.png"], 1)).toEqual(bytes.filter((_, i) => i % 4 === 0));
  });
  it("registers projected horizontal displacement while leaving both strip corners fixed", async () => {
    const photo = texturedMouth();
    const trace = traceLipPixels(photo);
    const path = [
      [0, 0],
      [0.5, 0.66],
      [1, 1],
    ] as const;
    const registration: LipLines = {
      upper: path,
      innerUpper: path,
      innerLower: path,
      lower: path,
    };
    const plain = unpackLipMap((await captureLipMap(photo, trace)).lipMap).bytes;
    const registered = unpackLipMap(
      (await captureLipMap(photo, trace, { registration })).lipMap,
    ).bytes;
    expect(registered).not.toEqual(plain);
    for (let y = 0; y < 256; y++) {
      expect(registered.subarray(y * 512 * 4, y * 512 * 4 + 4)).toEqual(
        Uint8Array.of(128, 128, 128, 0),
      );
    }
    const fold = {
      ...registration,
      lower: [
        [0, 0],
        [0.4, 0.7],
        [0.6, 0.6],
        [1, 1],
      ],
    } as const;
    await expect(captureLipMap(photo, trace, { registration: fold })).rejects.toThrow(/monotonic/i);
  });

  it("blends provider high-pass into height alone and rejects clipped relief", async () => {
    const photo = texturedMouth();
    const trace = traceLipPixels(photo);
    const local = unpackLipMap((await captureLipMap(photo, trace)).lipMap).bytes;
    const rgba = new Uint8Array(local.length);
    for (let i = 0; i < rgba.length; i += 4) {
      const v = 128 + 48 * Math.cos(((i / 4) % 512) / 2);
      rgba.set([v, v, v, 255], i);
    }
    const result = await captureLipMap(photo, trace, {
      relief: {
        generate: (input) => {
          expect(input).toEqual(local);
          input.fill(0);
          return rgba;
        },
      },
    });
    expect(unpackLipMap(result.lipMap).source).toBe("generated");
    const generated = unpackLipMap(result.lipMap).bytes;
    expect(generated.filter((_, i) => i % 4)).toEqual(local.filter((_, i) => i % 4));
    expect(generated).not.toEqual(local);
    await expect(
      captureLipMap(photo, trace, { relief: { generate: () => rgba.fill(255) } }),
    ).rejects.toThrow(/grayscale/i);
  });

  it("refines base colors over three feedback passes without changing the scalar map", async () => {
    const image = mouthCrop(0);
    const trace = traceLipPixels(image);
    const initial = await captureLipMap(image, trace);
    let renders = 0;
    const look = await captureLipMap(image, trace, {
      preview: ({ lipColor }) => {
        renders++;
        const rendered = image.data.slice();
        const red = Number.parseInt(lipColor.slice(1, 3), 16);
        for (let i = 0; i < rendered.length; i += 4)
          if (rendered[i] === 168) rendered[i] = red - 36;
        return { image: { ...image, data: rendered }, trace };
      },
    });
    expect(renders).toBe(3);
    expect(look.lipColor).toBe("#cc3c55");
    expect(look.lipLowerColor).toBe(look.lipColor);
    expect(look.lipMap).toBe(initial.lipMap);
  });
});
