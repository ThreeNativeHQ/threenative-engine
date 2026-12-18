import {
  MICRO_NORMAL_SIZE,
  SKIN_TONES,
  createDiffusionLutTexture,
  generateMicroNormal,
  packDermisArray,
  readSkin,
  spectralGain,
} from "@threenative/metahuman/skin";
import {
  Color,
  DataArrayTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
} from "three";
// The kit's editable dermal material, used as the scaffold ships it.
import { createDermalSkinMaterial } from "../../../../packages/create-threenative/templates/starter/src/render/character/skin.js";

/** This game's skin look: every value is a named option on the template's material call. */
export const SKIN_LOOK = {
  tone: SKIN_TONES[4] ?? "#d9a481",
  // Thin cartilage glows; 17 mm fingers keep a faint warm edge.
  penetrationMm: 6,
  transmission: 3.6,
  poreDepth: 1,
  // The head limb's last pixels sit at N·V ≈ 0.1: a 3x band keeps the backlit grazing lobe off them.
  silhouetteSpecularAA: 3,
  patchTone: 0.18,
  patchFlush: 0.14,
} as const;

/**
 * Every texture is generated at runtime from `@threenative/metahuman/skin`: the 129×65 d'Eon LUT,
 * the 1024² LEAN micro-normal map and the 3-layer dermis array. Nothing is fetched or committed.
 */
export function createSkin() {
  const diffusionLut = createDiffusionLutTexture();
  const microNormal = new DataTexture(
    generateMicroNormal(),
    MICRO_NORMAL_SIZE,
    MICRO_NORMAL_SIZE,
    RGBAFormat,
  );
  microNormal.wrapS = RepeatWrapping;
  microNormal.wrapT = RepeatWrapping;
  microNormal.generateMipmaps = true;
  microNormal.magFilter = LinearFilter;
  microNormal.minFilter = LinearMipmapLinearFilter;
  microNormal.anisotropy = 4;
  microNormal.needsUpdate = true;
  const packed = packDermisArray();
  const dermis = new DataArrayTexture(packed.data, packed.size, packed.size, packed.depth);
  dermis.magFilter = LinearFilter;
  dermis.minFilter = LinearFilter;
  dermis.needsUpdate = true;
  const swatch = new Color(SKIN_LOOK.tone);
  const skin = createDermalSkinMaterial({
    color: SKIN_LOOK.tone,
    spectralGain: spectralGain(readSkin({}), swatch.r),
    penetrationMm: SKIN_LOOK.penetrationMm,
    transmission: SKIN_LOOK.transmission,
    poreDepth: SKIN_LOOK.poreDepth,
    silhouetteSpecularAA: SKIN_LOOK.silhouetteSpecularAA,
    patchTone: SKIN_LOOK.patchTone,
    patchFlush: SKIN_LOOK.patchFlush,
    diffusionLut,
    microNormal,
    dermis,
  });
  return {
    ...skin,
    texels: {
      lut: diffusionLut.image.width * diffusionLut.image.height,
      micro: MICRO_NORMAL_SIZE * MICRO_NORMAL_SIZE,
      dermisLayers: packed.depth,
    },
  };
}
