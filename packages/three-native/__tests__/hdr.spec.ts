import { describe, expect, it, vi } from "vitest";

const convert = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../src/addons/data-utils.js", async (original) => {
  const actual = await original<typeof import("../src/addons/data-utils.js")>();
  return {
    ...actual,
    toHalfFloat: (value: number) => {
      convert.calls += 1;
      return actual.toHalfFloat(value);
    },
  };
});

import { fromHalfFloat, toHalfFloat } from "../src/addons/data-utils.js";
import { FLOAT_TYPE, parseHDR } from "../src/addons/hdr.js";

/** A flat (not run-length coded) Radiance file, 256 texels wide. */
function radiance(rgbe: Uint8Array): ArrayBuffer {
  const height = rgbe.length / 1024;
  const header = new TextEncoder().encode(
    `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X 256\n`,
  );
  const file = new Uint8Array(header.length + rgbe.length);
  file.set(header);
  file.set(rgbe, header.length);
  return file.buffer;
}

describe("parseHDR", () => {
  // Every mantissa with every exponent, red and green running in opposite directions.
  const rgbe = new Uint8Array(256 * 256 * 4);
  for (let texel = 0; texel < 65536; texel += 1)
    rgbe.set([texel & 255, 255 - (texel & 255), 128, texel >> 8], texel * 4);

  it("decodes every RGBE value to three's half float", () => {
    const { data, height, width } = parseHDR(radiance(rgbe));
    expect([width, height]).toEqual([256, 256]);
    const expected = new Uint16Array(data.length);
    for (let at = 0; at < data.length; at += 4) {
      const scale = 2 ** ((rgbe[at + 3] as number) - 128) / 255;
      for (let c = 0; c < 3; c += 1)
        expected[at + c] = toHalfFloat(Math.min((rgbe[at + c] as number) * scale, 65504));
      expected[at + 3] = toHalfFloat(1);
    }
    expect(data).toEqual(expected);
    expect(fromHalfFloat(data[3] as number)).toBe(1);
  });

  it("decodes the same values as 32-bit floats", () => {
    const { data } = parseHDR(radiance(rgbe), FLOAT_TYPE);
    const expected = Float32Array.from(rgbe, (byte, at) =>
      at % 4 === 3 ? 1 : byte * (2 ** ((rgbe[at | 3] as number) - 128) / 255),
    );
    expect(data).toEqual(expected);
  });

  it("refuses a run-length file that ends inside a scanline or misses rows", () => {
    // 16 texels wide, 4 rows; each channel of a scanline is one run of 16.
    const header = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 4 +X 16\n");
    const scanline = [2, 2, 0, 16, 144, 10, 144, 20, 144, 30, 144, 129];
    const file = (bytes: number) => {
      const out = new Uint8Array(header.length + bytes);
      out.set(header);
      for (let at = 0; at < bytes; at += 1)
        out[header.length + at] = scanline[at % scanline.length] as number;
      return out.buffer;
    };
    expect(parseHDR(file(4 * scanline.length)).height).toBe(4);
    for (const bytes of [3 * scanline.length, 3 * scanline.length + 7, 4 * scanline.length - 1])
      expect(() => parseHDR(file(bytes))).toThrow(/TN_HDR_INVALID/);
  });

  it("converts each mantissa and exponent pair once, however large the sky is", () => {
    const tall = new Uint8Array(rgbe.length * 4);
    for (let copy = 0; copy < 4; copy += 1) tall.set(rgbe, copy * rgbe.length);
    const file = radiance(tall);
    convert.calls = 0;
    parseHDR(file);
    expect(convert.calls).toBeLessThanOrEqual(65536 + 1);
  });
});
