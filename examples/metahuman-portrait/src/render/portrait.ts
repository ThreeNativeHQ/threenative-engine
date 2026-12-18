import {
  bakePortraitEye,
  lashTint,
  makeLipRelief,
  paintMakeup,
  tearNormals,
} from "@threenative/metahuman/head/portrait";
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
  LinearSRGBColorSpace,
  RGBAFormat,
  RedFormat,
  RepeatWrapping,
  type Vector2,
  type Vector3,
} from "three";
// The kit's editable portrait materials, used exactly as the scaffold ships them.
import {
  createEyeMaterial,
  createLacrimalMaterial,
  createPortraitEyeTextures,
  createPortraitFibreMaterial,
} from "../../../../packages/create-threenative/templates/starter/src/render/character/eyes.js";
import {
  applyPortraitMakeup,
  createMakeupMask,
} from "../../../../packages/create-threenative/templates/starter/src/render/character/makeup.js";
import { createDermalSkinMaterial } from "../../../../packages/create-threenative/templates/starter/src/render/character/skin.js";

/** This game's portrait look: every value is a named option on the template calls. */
export const PORTRAIT_LOOK = {
  skinTone: "#c99478",
  eyeColor: "#5b7a86",
  lashMelanin: 0.88,
  lashRedness: 0.12,
  browMelanin: 0.72,
  browRedness: 0.22,
  blush: "Apple",
  eyeMakeup: "SoftSmokey",
  lipstick: "Cupid",
  lipstickTint: "#a3263f",
  coverage: 0.7,
  gloss: 0.65,
  // The crescent of light the cornea focuses on the far side of the iris, read at portrait range.
  causticStrength: 3.2,
  // Near-black lashes keep a dim sheen instead of mirroring the sky when the lid shuts.
  lashSpecular: 0.3,
} as const;

function linear(rgb: readonly [number, number, number]): Color {
  return new Color().setRGB(rgb[0], rgb[1], rgb[2], LinearSRGBColorSpace);
}

/**
 * Every map is generated at runtime from `@threenative/metahuman`: the diffusion LUT and LEAN
 * micro-normal map, both iris/sclera atlases, the tear-film normals, four makeup masks and the
 * lip furrow relief. Nothing is fetched or committed.
 */
export async function createPortraitLook(lightDirection: Vector3, lidSpanMm: Vector2) {
  const [right, left, tear, foundation, blush, eyes, lipstick] = await Promise.all([
    bakePortraitEye({ side: 1, eyeColor: PORTRAIT_LOOK.eyeColor }),
    bakePortraitEye({ side: -1, eyeColor: PORTRAIT_LOOK.eyeColor }),
    tearNormals(),
    paintMakeup("Foundation"),
    paintMakeup(PORTRAIT_LOOK.blush),
    paintMakeup(PORTRAIT_LOOK.eyeMakeup),
    paintMakeup(PORTRAIT_LOOK.lipstick),
  ]);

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
  const swatch = new Color(PORTRAIT_LOOK.skinTone);
  const { material: skin } = createDermalSkinMaterial({
    color: PORTRAIT_LOOK.skinTone,
    spectralGain: spectralGain(readSkin({}), swatch.r),
    diffusionLut: createDiffusionLutTexture(),
    microNormal,
    poreDepth: 0.45,
    optics: { curvature: 0.06, thicknessMm: 10 },
  });
  const relief = new DataTexture(makeLipRelief(), 512, 256, RedFormat);
  relief.wrapS = RepeatWrapping;
  relief.magFilter = LinearFilter;
  relief.minFilter = LinearFilter;
  relief.needsUpdate = true;
  applyPortraitMakeup(skin, {
    foundation: createMakeupMask(foundation),
    blush: createMakeupMask(blush),
    eyes: createMakeupMask(eyes),
    lipstick: createMakeupMask(lipstick),
    relief,
    lipstickTint: PORTRAIT_LOOK.lipstickTint,
    coverage: PORTRAIT_LOOK.coverage,
    gloss: PORTRAIT_LOOK.gloss,
    useLipBand: true,
    usePeriocular: true,
  });

  const eye = (atlas: typeof right) =>
    createEyeMaterial({
      ...createPortraitEyeTextures(atlas),
      lidSpanMm,
      lightDirection,
      causticStrength: PORTRAIT_LOOK.causticStrength,
    });
  const tearMap = new DataTexture(tear.data, tear.width, tear.height, RGBAFormat);
  tearMap.wrapS = tearMap.wrapT = RepeatWrapping;
  tearMap.magFilter = LinearFilter;
  tearMap.minFilter = LinearFilter;
  tearMap.needsUpdate = true;
  const lash = createPortraitFibreMaterial(
    "lash",
    linear(lashTint(PORTRAIT_LOOK.lashMelanin, PORTRAIT_LOOK.lashRedness)),
  );
  lash.specularIntensity = PORTRAIT_LOOK.lashSpecular;
  return {
    skin,
    eyes: { right: eye(right), left: eye(left) },
    tear: createLacrimalMaterial(tearMap),
    lash,
    brow: createPortraitFibreMaterial(
      "brow",
      linear(lashTint(PORTRAIT_LOOK.browMelanin, PORTRAIT_LOOK.browRedness)),
    ),
    masks: 4,
  };
}
