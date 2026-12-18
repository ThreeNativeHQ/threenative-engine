// Correct the continuous MHR forefoot cap in bind space. Toe axes terminate at
// the medial-to-lateral toe break, with progressively shorter phalanges. Each
// groove narrows the cap from both sides and recedes towards the metatarsal.
// This preserves the original single watertight surface and all bone weights.
const breaks: readonly (readonly [number, number, number, number, number, number])[] = [
  [18.86, 12.79, 0.089, 1.03, 0.445, 4.3],
  [20.48, 12.28, 0.178, 0.961, 0.412, 4.0],
  [21.94, 11.39, 0.274, 0.907, 0.41, 3.7],
  [23.34, 9.96, 0.375, 0.791, 0.397, 3.35],
];
const toes: readonly (readonly [number, number, number, number, number])[] = [
  [17.68, 12.86, 0.025, 1.18, 1.4],
  [19.73, 12.62, 0.132, 0.766, 1.27],
  [21.18, 11.94, 0.224, 0.747, 1.22],
  [22.68, 10.69, 0.32, 0.725, 1.1],
  [23.98, 9.04, 0.442, 0.69, 1.0],
];
const sq = (x: number): number => x * x;

function gate(x: number): number {
  const v = Math.max(0, Math.min(1, x));
  return v * v * (3 - 2 * v);
}

/** Per-vertex toe-groove and toenail masks plus the watertight carve edit list. */
export interface IMomentumForefoot {
  readonly groove: Float32Array;
  readonly nail: Float32Array;
  /** Move the bind-space shape vertices onto the carved forefoot, keeping topology intact. */
  refine(shape: Float32Array): void;
}

/**
 * Build the forefoot carver for one bind mesh. Every edit moves vertices only: the welded
 * surface stays single and watertight, and every bone weight is preserved.
 */
export function makeForefoot(base: Float32Array): IMomentumForefoot {
  const groove = new Float32Array(base.length / 3);
  const nail = new Float32Array(base.length / 3);
  const corrections: [number, number, number, number][] = [];
  for (let i = 0; i < base.length; i += 3) {
    const x = Math.abs(base[i] as number);
    const y = base[i + 1] as number;
    const z = base[i + 2] as number;
    if (y > 5 || z < 4.5) continue;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (const [a, b, s, depth, width, length] of breaks) {
      const scale = 1 / Math.sqrt(1 + s * s);
      const lateral = (x - a - s * (z - b)) * scale;
      const along = (b - z - s * (x - a)) * scale;
      const slip = Math.exp(-sq(lateral / width)) * gate(1 - along / length);
      const fold = (1.18 - 0.075 * (x - 19) - y) * slip;
      dx -= slip * depth * s * scale;
      dy += 0.65 * fold;
      dz -= slip * depth * scale;
      groove[i / 3] = Math.max(groove[i / 3] as number, slip);
    }
    for (const [a, b, s, width, height] of toes) {
      const scale = 1 / Math.sqrt(1 + s * s);
      const lateral = (x - a - s * (z - b)) * scale;
      const along = (b - z - s * (x - a)) * scale;
      const pad = Math.exp(-1.8 * sq(lateral / width)) * gate((2.9 - along) / 1.9);
      dz += 0.138 * pad;
      dy += 0.122 * pad * gate((y - 0.8) / 0.85);
      nail[i / 3] = Math.max(
        nail[i / 3] as number,
        gate((y - 0.85) / 0.53) *
          gate(
            (1.1 - Math.hypot(lateral / (0.66 * width), (along - 0.82) / (0.48 * height))) / 0.52,
          ),
      );
    }
    if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 1e-6)
      corrections.push([i, dx * Math.sign(base[i] as number), dy, dz]);
  }
  return {
    groove,
    nail,
    refine(shape: Float32Array): void {
      for (const [i, dx, dy, dz] of corrections) {
        shape[i] = (shape[i] as number) + dx;
        shape[i + 1] = (shape[i + 1] as number) + dy;
        shape[i + 2] = (shape[i + 2] as number) + dz;
      }
    },
  };
}
