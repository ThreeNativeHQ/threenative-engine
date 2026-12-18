import type { ISurfaceQuery } from "./fit.js";
/**
 * Headless loose-garment surface state (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/loose.js` (MIT), the half the solver contract owns: the
 * per-vertex surface state with its pinned mask and thickness, and the measurement of strain and
 * contact against a body tree. Drawing and the editor's view live outside this package.
 */
import type { IClothFieldState, IPatternMesh } from "./mesh-types.js";

/** The headless cloth state the solver and display surface share. */
export interface IPatternCloth extends IClothFieldState {
  positions: Float32Array;
  indices: Uint32Array;
  pinned: Uint8Array;
  outward: boolean;
  thickness: number;
  strain: Float32Array;
  damage: Float32Array;
  contact: Float32Array;
}

/** Garment region data patternSurface reads: the whole garment's physical thickness in millimetres. */
export interface IPatternClothItem {
  readonly regions?: Readonly<
    Record<string, { readonly physical?: { readonly thickness: number } | undefined } | undefined>
  >;
}

/** Build the solver-ready cloth state for a meshed pattern: pinned mask, thickness and zeroed fields. */
export function patternSurface(layout: IPatternMesh, item: IPatternClothItem): IPatternCloth {
  const n = layout.positions.length / 3;
  const pinned = new Uint8Array(n);
  for (const i of layout.pins) pinned[i] = 1;
  return {
    positions: layout.positions.slice(),
    indices: layout.indices,
    pinned,
    outward: true,
    thickness: (item.regions?.whole?.physical?.thickness ?? 1) * 0.001,
    strain: new Float32Array(n),
    damage: new Float32Array(n),
    contact: new Float32Array(n),
  };
}

/** Measure edge strain and body contact of the displayed solution without integrating another path. */
export function measurePattern(
  cloth: Pick<IClothFieldState, "positions" | "indices" | "strain" | "contact">,
  rest: Float32Array,
  tree?: ISurfaceQuery,
): void {
  const p = cloth.positions;
  const t = cloth.indices;
  const strain = cloth.strain;
  const contact = cloth.contact;
  if (!strain || !contact) return;
  strain.fill(0);
  const length = (a: Float32Array, i: number, j: number): number =>
    Math.hypot(
      (a[i] as number) - (a[j] as number),
      (a[i + 1] as number) - (a[j + 1] as number),
      (a[i + 2] as number) - (a[j + 2] as number),
    );
  for (let k = 0; k < t.length; k += 3)
    for (let h = 0; h < 3; h += 1) {
      const a = t[k + h] as number;
      const b = t[k + ((h + 1) % 3)] as number;
      const d = length(rest, 3 * a, 3 * b);
      if (d < 1e-6) continue;
      const value = length(p, 3 * a, 3 * b) / d - 1;
      if (Math.abs(value) > Math.abs(strain[a] as number)) strain[a] = value;
      if (Math.abs(value) > Math.abs(strain[b] as number)) strain[b] = value;
    }
  if (tree)
    for (let i = 0; i < contact.length; i += 1) {
      contact[i] = tree.closest(
        p[3 * i] as number,
        p[3 * i + 1] as number,
        p[3 * i + 2] as number,
        0.01,
      )
        ? Math.min(1, Math.max(0, (0.01 - Math.hypot(tree.dx, tree.dy, tree.dz)) / 0.005))
        : 0;
    }
}
