import { guides } from "./curves.js";
import type { IHairRecipe } from "./types.js";

// Local thickness is a percentage of the material width. Keep the source
// taper, wisp classification and collision radii independent of this finish.
export const guideWidth = (groom: IHairRecipe, id: number): number =>
  (groom.guideWidths?.[id] ?? 100) * 0.01;

export function setGuideWidth(groom: IHairRecipe, ids: Iterable<number>, percent: number): void {
  if (!Number.isInteger(percent) || percent < 50 || percent > 180)
    throw new Error("Guide width must be an integer percentage in 50..180.");
  const before = groom.guideWidths;
  let next: number[] | undefined = before;
  for (const id of ids) {
    if (!Number.isInteger(id) || id < 0 || id >= guides)
      throw new Error("Invalid hair guide reference.");
    if ((before?.[id] ?? 100) === percent) continue;
    if (!next || next === before)
      next = before ? before.slice() : Array.from({ length: guides }, () => 100);
    next[id] = percent;
  }
  if (!next || next === before) return;
  if (next.some((v) => v !== 100)) groom.guideWidths = next;
  else groom.guideWidths = undefined;
}

// Hybrid detail bindings are float32. Keep the integer lock ID and use
// its eight exact fractional bits for an optional percentage. Existing
// bindings have a zero fraction and retain the original radius.
export const packLockWidth = (lock: number, percent = 100): number =>
  percent === 100 ? lock : lock + percent / 256;

/** Invert packLockWidth: integer lock ID and percentage, or undefined. */
export function unpackLockWidth(value: number): { lock: number; percent: number } {
  const lock = Math.floor(value + 1e-6);
  const fraction = value - lock;
  if (fraction === 0) return { lock, percent: 100 };
  const percent = Math.round(fraction * 256);
  if (Math.abs(fraction * 256 - percent) > 1e-4) throw new Error("Invalid packed lock width.");
  return { lock, percent };
}
