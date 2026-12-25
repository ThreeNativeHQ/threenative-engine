import type { AnimationClip } from "three";

/**
 * Gives a clip's tracks the owned engine's shape: `times` and `values` answer a copy on each read, so a
 * write into one is lost and a read inside a loop copies the whole track each time. Answers the read count.
 */
export function copyingTracks(clip: AnimationClip): { reads: number } {
  const seen = { reads: 0 };
  for (const track of clip.tracks)
    for (const field of ["times", "values"] as const) {
      let held = track[field];
      Object.defineProperty(track, field, {
        configurable: true,
        get: () => {
          seen.reads += 1;
          return held.slice();
        },
        set: (next: typeof held) => {
          held = next;
        },
      });
    }
  return seen;
}
