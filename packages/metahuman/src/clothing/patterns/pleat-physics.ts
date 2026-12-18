/**
 * Dihedral pleat-crease and stitch-tack springs (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/pleat-physics.js` (MIT). A crease is measured from the neutral
 * cut (never a frame of moving cloth): the two triangles on the sides of the vertical crease are
 * `(a, b, left)` and `(a, b, right)`. Pressed creases push the fold toward its target angle, and a
 * short stitch line across each return tacks the overlapping layers to each other, never to the body.
 */
import { Vector3 } from "three";
import type { IPatternMesh } from "./mesh-types.js";

/** One fold constraint: `[left, right, a, b, targetAngle, stiffness]`. */
export type PleatFold = [number, number, number, number, number, number];
/** One stitch tack: `[first, second, restLength, stiffness]`. */
export type PleatTack = [number, number, number, number];

/** Signed dihedral angle of the crease across edge `a-b` between `left` and `right`. */
export function pleatAngle(
  points: Float32Array,
  left: number,
  right: number,
  a: number,
  b: number,
): number {
  const at = (i: number): Vector3 => new Vector3().fromArray(points, 3 * i);
  const edge = at(b).sub(at(a)).normalize();
  const u = at(left).sub(at(a));
  const v = at(right).sub(at(a));
  const sine = -edge.dot(new Vector3().crossVectors(u, v));
  const cosine = edge.dot(u) * edge.dot(v) - u.dot(v);
  return Math.hypot(sine, cosine) < 1e-12 ? 0 : Math.atan2(sine, cosine);
}

/** Integrate the extra layer over the material represented by this particle (turned-hem weight). */
export function hemCoverage(
  pattern: Pick<IPatternMesh, "pleats" | "uv" | "rowWidth">,
  i: number,
): number {
  const { pleats, uv, rowWidth: w } = pattern;
  if (!pleats?.hem || !w) return 0;
  const h = uv[i * 2 + 1] as number;
  const above = uv[(i - w) * 2 + 1] as number;
  const below = uv[(i + w) * 2 + 1] as number;
  const lo = below < h ? (h + below) * 0.5 : h;
  const hi = above > h ? (h + above) * 0.5 : h;
  return Math.min(1, Math.max(0, (pleats.hem * 0.001 - lo) / Math.max(hi - lo, 1e-6)));
}

/** Append the fold and stitch-tack springs for every crease of a pleated pattern mesh. */
export function addPleats(
  pattern: Pick<IPatternMesh, "pleats" | "creases" | "rest2d" | "positions" | "lap">,
  map: ArrayLike<number>,
  folds: PleatFold[],
  tacks: PleatTack[],
): void {
  const { pleats, creases, rest2d } = pattern;
  if (!pleats || !creases) return;
  const rest = pattern.lap?.neutral ?? pattern.positions;
  for (const [a, b] of creases) {
    const left = b - 1;
    const right = a + 1;
    const ids = [map[left], map[right], map[a], map[b]] as [number, number, number, number];
    if (new Set(ids).size < 4) continue;
    if (pleats.press > 0) {
      const angle = pleatAngle(rest, left, right, a, b);
      // Allow clearance for overlapping layers even at maximum pressure.
      const target = Math.sign(angle) * Math.min(2.86, Math.abs(angle) * 1.12);
      folds.push([...ids, target, pleats.press * 0.01]);
    }
    // A short line of stitches across each return holds the layers to
    // each other, never to the body. Fade the last stitch between rows.
    const y0 = Math.abs(rest2d[a * 2 + 1] as number);
    const y1 = Math.abs(rest2d[b * 2 + 1] as number);
    const span = Math.max(0.0001, y1 - y0);
    const fraction = Math.min(1, (pleats.stitch * 0.001 - y0) / span);
    if (fraction > 0) {
      const i = b - 1;
      const j = b + 1;
      const length = Math.hypot(
        (rest[3 * i] as number) - (rest[3 * j] as number),
        (rest[3 * i + 1] as number) - (rest[3 * j + 1] as number),
        (rest[3 * i + 2] as number) - (rest[3 * j + 2] as number),
      );
      if (length > 1e-5 && map[i] !== map[j])
        tacks.push([
          map[i] as number,
          map[j] as number,
          length,
          Math.min(12, 240 * span * fraction),
        ]);
    }
  }
}
