// The arena's surfaces, the test-lab look: a light metre grid for the ground, a dark metre grid
// for everything built, and one saturated blue for the props you can push, hide behind or shoot.
//
// Every material here is one of the three in `./materials.js`, or a tint of one, so the whole arena
// costs a handful of materials. `worldGridUVs` makes one grid tile one metre on a face of any size.
// The scoring plates keep their own flat red: a target that looks like a wall is not a target.
import {
  BoxGeometry,
  type BufferGeometry,
  DoubleSide,
  type Material,
  MeshStandardMaterial,
} from "three";
import { floorMaterial, propMaterial, structureMaterial, worldGridUVs } from "./materials.js";
import { palette } from "./palette.js";

/** Every surface role the arena and its props read by name. */
export type TownMaterials = {
  /** Street deck and lanes. */
  readonly ground: Material;
  /** Building walls. */
  readonly wall: Material;
  /** The void below the quay, a darker grid. */
  readonly pit: Material;
  readonly crate: Material;
  readonly deckWood: Material;
  readonly barrel: Material;
  readonly siteMark: Material;
  readonly plateFace: MeshStandardMaterial;
  readonly plateHit: MeshStandardMaterial;
  readonly plateFrame: MeshStandardMaterial;
  readonly steel: MeshStandardMaterial;
  readonly steelPost: Material;
  readonly quay: Material;
  readonly plazaWarm: Material;
  readonly plazaCool: Material;
  readonly plazaPale: Material;
};

/** A tinted clone of a grid material: a role that reads differently from its neighbours still costs a grid, not a bitmap. */
function tinted(
  source: MeshStandardMaterial,
  colour: number,
  roughness: number,
): MeshStandardMaterial {
  const material = source.clone();
  material.color.setHex(colour);
  material.roughness = roughness;
  return material;
}

/** Ground and streets read as one continuous floor; the plazas are a shade apart. */
export function createTownMaterials(): TownMaterials {
  return {
    ground: floorMaterial,
    wall: structureMaterial,
    pit: tinted(structureMaterial, 0x8a8a8c, 0.9),
    // Crates, drums and decking are what you fight around, so they are the prop colour: the one
    // saturated thing in the palette, and the only geometry a player can mistake for cover.
    crate: propMaterial,
    // The structure map already carries `palette.structure`; tinting by it again squared the albedo.
    deckWood: tinted(structureMaterial, 0xffffff, 0.75),
    barrel: propMaterial,
    siteMark: propMaterial,
    // A scoring plate has to read as a target from across the arena, so it keeps a lit face and a
    // struck face that swaps lighter.
    plateFace: new MeshStandardMaterial({
      color: 0xff5252,
      emissive: 0xff0000,
      emissiveIntensity: 0.16,
      roughness: 0.9,
      side: DoubleSide,
    }),
    plateHit: new MeshStandardMaterial({ color: 0xff8d7f, roughness: 0.9, side: DoubleSide }),
    plateFrame: structureMaterial,
    steel: structureMaterial,
    steelPost: tinted(structureMaterial, palette.structure, 0.5),
    quay: structureMaterial,
    plazaWarm: floorMaterial,
    plazaCool: tinted(floorMaterial, palette.floor, 0.7),
    plazaPale: tinted(floorMaterial, palette.floor, 0.55),
  };
}

/**
 * One metre of grid on a solid, in world space: the box is built at its real size, put where it
 * belongs, and its grid projected, so a 30 m wall and a 0.78 m crate both show metre tiles.
 */
export function gridSolid(
  size: readonly [number, number, number],
  at: readonly [number, number, number],
): BufferGeometry {
  return worldGridUVs(new BoxGeometry(size[0], size[1], size[2]).translate(at[0], at[1], at[2]));
}
