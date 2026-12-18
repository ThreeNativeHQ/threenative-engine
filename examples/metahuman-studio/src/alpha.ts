/**
 * Checks on a transparent studio capture, read in-game so every runtime reports the same numbers.
 * `fringe` reads the silhouette: soft pixels with both an opaque and a fully transparent pixel
 * within two pixels. It is the share of them darker than 60% of the brightest opaque one, the dark
 * halo a premultiplied colour leaves in a straight-alpha PNG. A hair strand lying across a skin
 * edge also counts, so a clean frame reads a few percent, not zero. `fringeRaw` is the same check
 * on the colour multiplied back by alpha, the negative control.
 */
export interface IAlphaCheck {
  /** Highest alpha in the four 48-pixel corner squares, 0..255: 0 means a transparent background. */
  cornerAlpha: number;
  /** Share of pixels with alpha 255. */
  opaque: number;
  /** Silhouette pixels (alpha 16..240) between opaque and transparent ones, the pixels `fringe` reads. */
  edges: number;
  fringe: number;
  fringeRaw: number;
}

const luma = (rgba: Uint8Array, i: number) =>
  0.2126 * (rgba[i] as number) +
  0.7152 * (rgba[i + 1] as number) +
  0.0722 * (rgba[i + 2] as number);

/** Brightest opaque luma within two pixels, and whether a fully transparent pixel is there too. */
function around(rgba: Uint8Array, width: number, height: number, x: number, y: number) {
  let near = -1;
  let clear = false;
  for (let ny = Math.max(0, y - 2); ny <= Math.min(height - 1, y + 2); ny++)
    for (let nx = Math.max(0, x - 2); nx <= Math.min(width - 1, x + 2); nx++) {
      const j = (ny * width + nx) * 4;
      if (rgba[j + 3] === 255) near = Math.max(near, luma(rgba, j));
      if (rgba[j + 3] === 0) clear = true;
    }
  return { near, clear };
}

export function alphaCheck(rgba: Uint8Array, width: number, height: number): IAlphaCheck {
  let cornerAlpha = 0;
  let opaque = 0;
  let edges = 0;
  let dark = 0;
  let darkRaw = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const alpha = rgba[i + 3] as number;
      if ((x < 48 || x >= width - 48) && (y < 48 || y >= height - 48))
        cornerAlpha = Math.max(cornerAlpha, alpha);
      if (alpha === 255) opaque++;
      if (alpha < 16 || alpha > 240) continue;
      const { near, clear } = around(rgba, width, height, x, y);
      if (near <= 0 || !clear) continue;
      edges++;
      if (luma(rgba, i) < 0.6 * near) dark++;
      if ((luma(rgba, i) * alpha) / 255 < 0.6 * near) darkRaw++;
    }
  const share = (n: number) => Math.round((n / Math.max(1, edges)) * 1e4) / 1e4;
  return {
    cornerAlpha,
    opaque: Math.round((opaque / (width * height)) * 1e4) / 1e4,
    edges,
    fringe: share(dark),
    fringeRaw: share(darkRaw),
  };
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 without `btoa`, which the desktop V8 host does not have. */
export function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] as number) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += LETTERS.charAt(n >> 18) + LETTERS.charAt((n >> 12) & 63);
    out += i + 1 < bytes.length ? LETTERS.charAt((n >> 6) & 63) : "=";
    out += i + 2 < bytes.length ? LETTERS.charAt(n & 63) : "=";
  }
  return out;
}
