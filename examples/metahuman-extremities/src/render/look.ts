import { enamelCards, keratinMaps } from "@threenative/metahuman/extremities";
import {
  MICRO_NORMAL_SIZE,
  createDiffusionLutTexture,
  generateMicroNormal,
  readSkin,
  spectralGain,
} from "@threenative/metahuman/skin";
import {
  Color,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RepeatWrapping,
  type Vector4,
} from "three";
// The kit's editable character materials, used exactly as the scaffold ships them.
import {
  EXTREMITY_LOOK,
  applyExtremityDetail,
  createKeratinTexture,
  createNailMaterial,
} from "../../../../packages/create-threenative/templates/starter/src/render/character/extremities.js";
import { createDermalSkinMaterial } from "../../../../packages/create-threenative/templates/starter/src/render/character/skin.js";

/** This game's hand and foot look: every value is a named option on the template calls. */
export const LOOK = {
  skinTone: "#c99478",
  poreDepth: 0.4,
  // A deeper nail-groove crevice than the kit default, read at macro range.
  contactShade: 0.85,
  // Close-up catchlights read on both plates; toes take the broader rectangle layout.
  fingerCards: { power: 1, elevation: 26, fingers: true },
  toeCards: { power: 0.9, elevation: 30 },
} as const;

/** Linear RGB of a look colour, for the portable bake. */
export function linear(hex: string): [number, number, number] {
  const c = new Color(hex);
  return [c.r, c.g, c.b];
}

/** Skin with extremity detail, and the finger and toe nail plates; all maps generated at runtime. */
export function createExtremityLook(palm: Vector4) {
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
  const swatch = new Color(LOOK.skinTone);
  const { material: skin } = createDermalSkinMaterial({
    color: LOOK.skinTone,
    spectralGain: spectralGain(readSkin({}), swatch.r),
    diffusionLut: createDiffusionLutTexture(),
    microNormal,
    poreDepth: LOOK.poreDepth,
    optics: { curvature: 0.12, thicknessMm: 9 },
  });
  applyExtremityDetail(skin, { contactShade: LOOK.contactShade });

  const { size, normal, finish } = keratinMaps();
  const normalMap = createKeratinTexture(normal, size);
  const roughnessMap = createKeratinTexture(finish, size);
  const fingers = createNailMaterial({
    normalMap,
    roughnessMap,
    cards: enamelCards(LOOK.fingerCards),
    palm,
    palmColor: LOOK.skinTone,
  });
  const toes = createNailMaterial({ normalMap, roughnessMap, cards: enamelCards(LOOK.toeCards) });
  return {
    skin,
    fingers: fingers.material,
    toes: toes.material,
    film: {
      bed: linear(EXTREMITY_LOOK.nailBed),
      edge: linear(EXTREMITY_LOOK.nailEdge),
      scatter: linear(EXTREMITY_LOOK.nailScatter),
      clarity: EXTREMITY_LOOK.clarity,
    },
  };
}
