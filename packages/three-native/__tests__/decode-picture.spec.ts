import { afterEach, expect, it, vi } from "vitest";

import { decodePicture } from "../src/decode-picture.js";

afterEach(() => vi.unstubAllGlobals());

const text = (word: string): number[] => [...word].map((letter) => letter.charCodeAt(0));
const segment = (marker: number, body: number[], length = body.length): number[] => [
  0xff,
  marker,
  (length + 2) >> 8,
  (length + 2) & 255,
  ...body,
  ...new Array<number>(length - body.length).fill(0),
];
const chunk = (name: string, length = 0): number[] => [
  0,
  0,
  length >> 8,
  length & 255,
  ...text(name),
  ...new Array<number>(length + 4).fill(0),
];
const png = [0x89, ...text("PNG\r\n\u001a\n"), ...chunk("IHDR", 13)];
const webp = (kind: string, flags: number): number[] => [
  ...text("RIFF"),
  0,
  0,
  0,
  0,
  ...text("WEBP"),
  ...text(kind),
  10,
  0,
  0,
  0,
  flags,
  ...new Array<number>(9).fill(0),
];
const scan = [...segment(0xda, [1]), ...text("ICC_PROFILE")];
const files: [string, number[], boolean][] = [
  [
    "a plain JPEG whose pixels spell the word",
    [0xff, 0xd8, ...segment(0xe0, text("JFIF"), 14), ...scan],
    false,
  ],
  [
    "a JPEG with a profile",
    [0xff, 0xd8, ...segment(0xe2, text("ICC_PROFILE"), 200), ...scan],
    true,
  ],
  [
    "a JPEG with a profile after its thumbnail",
    [
      0xff,
      0xd8,
      ...segment(0xe1, text("Exif"), 65000),
      ...segment(0xe2, text("ICC_PROFILE"), 200),
      ...scan,
    ],
    true,
  ],
  ["a plain PNG", [...png, ...chunk("IDAT", 9000)], false],
  ["a PNG with a gamma", [...png, ...chunk("gAMA", 4), ...chunk("IDAT", 9000)], true],
  ["a plain WebP", webp("VP8 ", 0x20), false],
  ["a WebP with alpha only", webp("VP8X", 0x10), false],
  ["a WebP with a profile", webp("VP8X", 0x30), true],
  ["an AVIF with its colour box", [0, 0, 0, 32, ...text("ftypavif"), ...text("colr")], true],
];

it.each(files)(
  "asks for no conversion only where there is one: %s",
  async (_name, bytes, named) => {
    const decode = vi.fn(async () => ({}));
    vi.stubGlobal("createImageBitmap", decode);
    const picture = new Uint8Array(bytes);
    const options = named ? { colorSpaceConversion: "none" } : {};
    await decodePicture(picture, "image/x");
    expect(decode).toHaveBeenLastCalledWith(expect.any(Blob), options);
    await decodePicture(new Blob([picture]), "");
    expect(decode).toHaveBeenLastCalledWith(expect.any(Blob), options);
  },
);

const header = (color: number): number[] => [
  ...png.slice(0, 16),
  ...new Array<number>(9).fill(0),
  color,
  ...new Array<number>(7).fill(0),
];
const lossless = (alpha: number): number[] => [
  ...webp("VP8L", 0x2f).slice(0, 24),
  alpha,
  ...new Array<number>(9).fill(0),
];
const pictures: [string, number[], boolean][] = [
  ["a JPEG", [0xff, 0xd8, ...segment(0xe0, text("JFIF"), 14), ...scan], false],
  ["an RGB PNG", [...header(2), ...chunk("IDAT", 9000)], false],
  ["an RGB PNG with one clear colour", [...header(2), ...chunk("tRNS", 6), ...chunk("IDAT")], true],
  ["an RGBA PNG", [...header(6), ...chunk("IDAT", 9000)], true],
  ["a palette PNG that is cut before its pixels", header(3), true],
  ["a plain WebP", webp("VP8 ", 0x20), false],
  ["a lossless WebP", lossless(0), false],
  ["a lossless WebP with alpha", lossless(0x10), true],
  ["an extended WebP", webp("VP8X", 0x08), false],
  ["an extended WebP with alpha", webp("VP8X", 0x10), true],
  ["an AVIF", [0, 0, 0, 32, ...text("ftypavif")], true],
];

// Chrome copies the pixels a second time on the page's own thread for this option, up to 12 ms for one picture.
it.each(pictures)(
  "asks to keep the colour under the alpha only where there is alpha: %s",
  async (_name, bytes, alpha) => {
    const decode = vi.fn(async () => ({}));
    vi.stubGlobal("createImageBitmap", decode);
    const picture = new Uint8Array(bytes);
    const asked = { premultiplyAlpha: "none", imageOrientation: "flipY" } as const;
    const options = alpha ? asked : { ...asked, premultiplyAlpha: "default" };
    await decodePicture(picture, "image/x", asked);
    expect(decode).toHaveBeenLastCalledWith(expect.any(Blob), options);
    await decodePicture(new Blob([picture]), "", asked);
    expect(decode).toHaveBeenLastCalledWith(expect.any(Blob), options);
    expect(asked.premultiplyAlpha).toBe("none");
  },
);
