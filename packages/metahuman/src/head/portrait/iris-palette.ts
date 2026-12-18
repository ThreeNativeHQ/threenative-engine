import { headIndex } from "../indexed.js";
// Brightness increases vertically. The horizontal axis transitions from
// slate blue through sage and hazel to a warm brown.
// These tints are offsets from neutral sRGB. Chroma peaks in the midtones.
const pigments = [
  [-4, 0, 12],
  [-9, 1, 14],
  [-6, 2, 5],
  [5, 2, -14],
  [14, 0, -24],
  [20, -3, -25],
  [10, -2, -14],
];
export const paletteWidth = 512,
  paletteHeight = 256;
const amber = [4, 1, -18];
let data: Uint8Array | undefined;
export function irisPalette() {
  if (data) return data;
  const pixels = new Uint8ClampedArray(paletteWidth * paletteHeight * 4);
  for (let x = 0; x < paletteWidth; x++) {
    const u = x / (paletteWidth - 1);
    const t = u * (pigments.length - 1);
    const j = Math.min(Math.floor(t), pigments.length - 2);
    const mix = t - j;
    const color = headIndex(pigments, j).map(
      (v, k) => v + (headIndex(headIndex(pigments, j + 1), k) - v) * mix,
    );
    // Bright hazels retain a golden undertone as the rest of the field fades.
    const gold = Math.max(0, 1 - ((u - 0.58) / 0.25) ** 2) ** 2;
    for (let y = 0; y < paletteHeight; y++) {
      const v = y / (paletteHeight - 1);
      const luma = 33 + 77 * v + 4 * u * v;
      const chroma = 0.5 + 0.55 * Math.sin(Math.PI * v) + 0.25 * u * v;
      const index = 4 * (x + paletteWidth * y);
      const warmth = gold * v * v;
      for (let k = 0; k < 3; k++)
        pixels[index + k] = luma + chroma * headIndex(color, k) + warmth * headIndex(amber, k);
      pixels[index + 3] = 255;
    }
  }
  data = new Uint8Array(pixels.buffer);
  return data;
}
