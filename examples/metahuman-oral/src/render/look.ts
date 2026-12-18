import type { createDentalSurface } from "@threenative/metahuman/head/dentition";
import {
  MICRO_NORMAL_SIZE,
  createDiffusionLutTexture,
  generateMicroNormal,
  readSkin,
  spectralGain,
} from "@threenative/metahuman/skin";
import {
  BackSide,
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  type Vector2,
  type Vector3,
  type Vector4,
} from "three";
import { createDermalSkinMaterial } from "../../../../packages/create-threenative/templates/starter/src/render/character/skin.js";
// The kit's editable oral material, used exactly as the scaffold ships it.
import { createTeethMaterial } from "../../../../packages/create-threenative/templates/starter/src/render/character/teeth.js";

/** This game's mouth look: every value is a named option on the template calls. */
export const LOOK = {
  skinTone: "#c99478",
  lipTone: "#b0605e",
  tongueTone: "#b8545a",
  cavityTone: "#6a2226",
  liningTone: "#9a4049",
  poreDepth: 0.4,
  wear: 0.3,
  plaque: 0.2,
} as const;

/** The oral light gate and crown spheres: the uniforms the teeth graph reads, updated per pose. */
export interface IOralLight {
  readonly centre: Vector3;
  readonly opening: Vector2;
  readonly crowns: Vector4[];
}

/** Skin and lip shell, and the oral material on teeth, tongue and cavity; all maps generated. */
export function createOralLook(surface: ReturnType<typeof createDentalSurface>, light: IOralLight) {
  const microNormal = new DataTexture(
    generateMicroNormal(),
    MICRO_NORMAL_SIZE,
    MICRO_NORMAL_SIZE,
    RGBAFormat,
  );
  microNormal.wrapS = microNormal.wrapT = RepeatWrapping;
  microNormal.generateMipmaps = true;
  microNormal.magFilter = LinearFilter;
  microNormal.minFilter = LinearMipmapLinearFilter;
  microNormal.needsUpdate = true;
  const dermal = (color: string, lip: boolean) =>
    createDermalSkinMaterial({
      color,
      spectralGain: spectralGain(readSkin({}), new Color(color).r),
      diffusionLut: createDiffusionLutTexture(),
      microNormal,
      poreDepth: lip ? LOOK.poreDepth * 0.4 : LOOK.poreDepth,
      lipCoating: lip ? 0.7 : 0,
      optics: { curvature: 0.1, thicknessMm: lip ? 6 : 10 },
    }).material;
  const oral = () => createTeethMaterial(surface, light).material;
  const cavity = oral();
  cavity.side = BackSide;
  return {
    lip: dermal(LOOK.lipTone, true),
    skin: dermal(LOOK.skinTone, false),
    teeth: oral(),
    tongue: oral(),
    lining: oral(),
    cavity,
  };
}
