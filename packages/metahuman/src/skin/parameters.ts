import type { ISkinPigmentSettings } from "./spectrum.js";

/** One editable skin control: id, label, default, tooltip, range, step and unit. */
export interface ISkinControl {
  readonly id: string;
  readonly label: string;
  readonly default: number;
  readonly tip: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit: string;
}

/** One inspector group of related skin controls. */
export interface ISkinGroup {
  readonly name: string;
  readonly controls: readonly ISkinControl[];
}

type ControlSpec = readonly [
  id: string,
  label: string,
  initial: number,
  tip: string,
  min?: number,
  max?: number,
  step?: number,
  unit?: string,
];

// One schema for the live material, older projects and every inspector layout.
const GROUPS: readonly (readonly [string, readonly ControlSpec[]])[] = [
  [
    "Library detail",
    [
      ["skinTileWidth", "Tile width", 110, "Width of the repeating skin sample.", 40, 210, 1, "mm"],
      ["skinTileBump", "Bump blend", 65, "Blend the library bumps with the original pores."],
      [
        "skinTileRough",
        "Roughness detail",
        85,
        "Local variation in shine from the gray map.",
        0,
        200,
      ],
      ["skinTileColor", "Color detail", 75, "Fine color variation around the base tone.", 0, 200],
      ["skinTileTint", "Sample tint", 15, "Blend the sample’s overall tint into the complexion."],
    ],
  ],
  [
    "Body detail",
    [
      [
        "skinBodyTexture",
        "Body texture index",
        2,
        "Choose a body normal and cavity set independently of body shape.",
        0,
        8,
        1,
        "",
      ],
      [
        "skinBodyDefinition",
        "Texture strength",
        100,
        "Adjust Studio body normals and cavity shading. Zero restores the procedural surface. The mesh stays unchanged.",
        0,
        200,
      ],
    ],
  ],
  [
    "Body pigmentation",
    [
      [
        "skinPatchTone",
        "Pigment patches",
        0,
        "Irregular lighter and darker areas on the body, independent of pores and freckles.",
      ],
      [
        "skinPatchFlush",
        "Uneven flush",
        0,
        "Local warmth and pallor below the neck, separate from the base tone.",
      ],
      [
        "skinPatchSize",
        "Patch size",
        8,
        "Spacing of the broadest pigment variation in the resting skin.",
        3,
        24,
        1,
        "mm",
      ],
      [
        "skinPatchSeed",
        "Patch pattern",
        0,
        "Choose a repeatable arrangement without changing body shape.",
        0,
        99,
        1,
        "",
      ],
    ],
  ],
  [
    "Pigment",
    [
      [
        "skinMelanin",
        "Melanin",
        0,
        "Lighten or deepen the base tone through epidermal absorption.",
        -100,
      ],
      ["skinPheo", "Pheomelanin", 18, "Shift the pigment mix from brown-black toward red-yellow."],
      [
        "skinEpidermis",
        "Epidermis",
        80,
        "Effective thickness of the outer pigment layer.",
        35,
        160,
        1,
        "µm",
      ],
      ["skinWarmth", "Warmth", 0, "Cool to warm undertone.", -100],
      ["skinOlive", "Olive", 0, "Pink to olive undertone.", -100],
      ["skinSaturation", "Saturation", 100, "Chroma relative to the chosen tone.", 0, 160],
    ],
  ],
  [
    "Blood & color variation",
    [
      ["skinBlood", "Blood volume", 35, "Hemoglobin absorption across the skin."],
      ["skinOxygen", "Oxygenation", 76, "Mix deoxygenated and oxygenated blood spectra."],
      ["skinFlush", "Cheeks & nose", 32, "Local flush on the face and ears."],
      ["skinJoint", "Joint redness", 35, "Warmth at knees and ankles."],
      ["skinEye", "Under eyes", 24, "Cooler, darker skin below the eyes."],
      ["skinMottle", "Mottling", 36, "Broad, uneven color and fine perfusion."],
      [
        "skinSun",
        "Sun exposure",
        0,
        "Extra pigment around the forehead, cheekbones and shoulders.",
      ],
    ],
  ],
  [
    "Subsurface scattering",
    [
      [
        "skinScatter",
        "Scattering",
        78,
        "Blend direct diffuse light with curvature-dependent diffusion.",
      ],
      [
        "skinRadius",
        "Diffusion scale",
        1,
        "Scale all six diffusion widths together.",
        0,
        5,
        0.05,
        "×",
      ],
      ["skinRed", "Red spread", 100, "Relative diffusion distance for red.", 0, 250],
      ["skinGreen", "Green spread", 100, "Relative diffusion distance for green.", 0, 250],
      ["skinBlue", "Blue spread", 100, "Relative diffusion distance for blue.", 0, 250],
      [
        "skinShadow",
        "Shadow diffusion",
        42,
        "Soften the key light’s shadow edge using nearby surface samples.",
      ],
      [
        "skinIndirectAO",
        "Separate occlusion",
        0,
        "Move baked occlusion to indirect light. Direct light follows the posed surface and its real shadows.",
      ],
      [
        "skinTransmission",
        "Backlight",
        48,
        "Light passing through thin regions such as ears and fingers.",
      ],
      [
        "skinDepth",
        "Penetration",
        4,
        "Backlight attenuation length for red light.",
        0.5,
        10,
        0.1,
        "mm",
      ],
      [
        "skinForward",
        "Forward scatter",
        45,
        "Concentrate transmitted light toward the light source.",
      ],
    ],
  ],
  [
    "Oil & highlights",
    [
      ["skinRoughness", "Roughness", 52, "Width of the broad skin reflection."],
      [
        "skinIOR",
        "Refractive index",
        1.42,
        "Surface index of refraction controlling Fresnel reflectance.",
        1.25,
        1.65,
        0.01,
        "",
      ],
      ["skinSpecular", "Specular level", 52, "Strength of both surface reflections."],
      ["skinOil", "Oiliness", 28, "Weight of the narrower oil reflection."],
      ["skinGloss", "Oil gloss", 45, "Focus the second highlight."],
      ["skinZone", "T-zone oil", 42, "Extra oil across the forehead and nose."],
      [
        "skinCheekOil",
        "Cheek sheen",
        0,
        "Separate the cheekbone highlights from the T-zone.",
        -100,
      ],
      ["skinOilBreak", "Oil variation", 0, "Break up smooth reflections with fine patches of oil."],
      ["skinSweat", "Sweat", 0, "Patchy moisture that pools and sharpens highlights."],
      ["skinFuzz", "Peach fuzz", 22, "Soft grazing light along the silhouette."],
    ],
  ],
  [
    "Pores & fine lines",
    [
      ["skinTexture", "Pore depth", 65, "Relief of individual pores and fine grain."],
      ["skinPoreScale", "Pore size", 100, "Size of the pore pattern in rest space.", 45, 220],
      [
        "skinNormal",
        "Micro normals",
        65,
        "Fine slopes of pore rims and the network of skin furrows.",
      ],
      [
        "skinGrain",
        "Fine color grain",
        0,
        "Add fine nonuniform color variation to the skin, including the cheeks and chin.",
      ],
      ["skinCrevice", "Pore contrast", 56, "Local shadow inside the baked pore depressions."],
      [
        "skinPoreZone",
        "Central pore relief",
        0,
        "Enhance pore relief and shadow around the nose and inner cheeks.",
      ],
      ["skinLines", "Fine lines", 16, "Fine creases near the eyes, forehead and mouth."],
      ["skinDry", "Dryness", 14, "Rough, light patches with a broken surface."],
      ["skinCavity", "Cavity depth", 50, "Contrast in natural folds and crevices."],
    ],
  ],
  [
    "Photo detail",
    [
      [
        "skinMapDepth",
        "Photo freckles",
        0,
        "Strength of the pigment pattern extracted from the front reference.",
        0,
        160,
      ],
      [
        "skinMapRed",
        "Photo color variation",
        0,
        "Subtle red and gold shifts from the reference, independent of shading.",
        0,
        150,
      ],
      [
        "skinMapSheen",
        "Photo sheen",
        0,
        "Let small glints in the photo vary local oil and roughness under moving lights.",
      ],
      ["skinMapWarm", "Freckle warmth", 50, "Shift the photo freckles from umber to copper."],
      ["skinMapCheek", "Cheek coverage", 100, "Photo detail across the upper cheeks.", 0, 160],
      ["skinMapNose", "Nose coverage", 100, "Photo detail across the bridge and tip.", 0, 160],
      ["skinMapOuter", "Outer coverage", 100, "Photo detail outside the cheeks and nose.", 0, 160],
    ],
  ],
  [
    "Freckles & spots",
    [
      [
        "skinClusters",
        "Freckle clusters",
        0,
        "Add overlapping groups of fine and broad freckles on the nose and cheeks.",
      ],
      ["skinFreckles", "Freckle density", 8, "Amount of small pigment clusters on the face."],
      ["skinFreckleSize", "Freckle size", 100, "Scale the freckle pattern.", 40, 240],
      ["skinFreckleDark", "Freckle depth", 52, "Brown pigment strength within each freckle."],
      ["skinBodySpots", "Body freckles", 3, "Continue freckles below the jaw."],
      ["skinSpots", "Larger spots", 4, "Irregular patches of concentrated pigment."],
    ],
  ],
];

/** The skin inspector groups in display order. */
export const SKIN_GROUPS: readonly ISkinGroup[] = GROUPS.map(([name, list]) => ({
  name,
  controls: list.map(([id, label, initial, tip, min = 0, max = 100, step = 1, unit = "%"]) => ({
    id,
    label,
    default: initial,
    tip,
    min,
    max,
    step,
    unit,
  })),
}));

/** Every skin control, flattened. */
export const SKIN_CONTROLS: readonly ISkinControl[] = SKIN_GROUPS.flatMap(
  (group) => group.controls,
);

/** A complete skin look: every control clamped to its domain, plus the pigment fields spectralGain reads. */
export type ISkinLook = Readonly<Record<string, number>> & ISkinPigmentSettings;

/** Default value for every skin control. */
export const SKIN_DEFAULTS: ISkinLook = Object.fromEntries(
  SKIN_CONTROLS.map((control) => [control.id, control.default]),
) as ISkinLook;

/** The 16 complexion swatches, light to deep. */
export const SKIN_TONES = [
  "#f7d8c8",
  "#f0c6ad",
  "#e4b7a6",
  "#e0ae90",
  "#d9a481",
  "#cb9074",
  "#bd805e",
  "#ac755d",
  "#955f44",
  "#814c3b",
  "#714335",
  "#60392e",
  "#502e28",
  "#402824",
  "#332222",
  "#26191a",
] as const;

/**
 * The seven named finishes. Each overrides only the surface and pore groups, leaving the
 * individual's complexion and optical profile alone.
 */
export const SKIN_FINISHES = {
  Natural: {},
  "Soft matte": {
    skinOil: 7,
    skinZone: 10,
    skinRoughness: 69,
    skinSpecular: 39,
    skinDry: 27,
    skinFuzz: 38,
  },
  Dewy: { skinOil: 64, skinGloss: 55, skinDry: 3, skinRoughness: 42, skinZone: 46, skinSweat: 15 },
  Oily: {
    skinOil: 72,
    skinZone: 90,
    skinGloss: 68,
    skinRoughness: 36,
    skinPoreScale: 124,
    skinTexture: 75,
  },
  "After exercise": {
    skinSweat: 80,
    skinOil: 56,
    skinZone: 65,
    skinBlood: 61,
    skinFlush: 80,
    skinMottle: 47,
  },
  Freckled: {
    skinFreckles: 83,
    skinFreckleDark: 77,
    skinBodySpots: 49,
    skinFreckleSize: 123,
    skinSpots: 23,
    skinSun: 29,
  },
  Weathered: {
    skinDry: 65,
    skinMottle: 65,
    skinTexture: 92,
    skinPoreScale: 140,
    skinLines: 82,
    skinSpots: 64,
    skinSun: 49,
    skinCavity: 68,
    skinEye: 56,
    skinRoughness: 65,
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, number>>>>;

/** A named skin finish. */
export type SkinFinishKey = keyof typeof SKIN_FINISHES;

/** The eleven diagnostic inspection views the editable shader exposes, 0..10. */
export const SKIN_VIEWS = [
  "Shaded",
  "Albedo",
  "Roughness",
  "Oil",
  "Curvature",
  "Thickness",
  "Scattering",
  "Specular",
  "Normals",
  "Micro relief",
  "Detail fade",
] as const;

/** Groups whose values describe the individual rather than a surface finish. */
const CONSTITUTION_GROUPS = new Set([
  "Library detail",
  "Body detail",
  "Body pigmentation",
  "Photo detail",
  "Pigment",
  "Subsurface scattering",
]);

/**
 * Reads a partial or older look into the complete schema: unknown numbers clamp to the control's
 * bounds, non-finite values fall back to the default, and the integer-only controls round.
 *
 * @situation normalize a saved or partial skin look before feeding uniforms
 * @constraint every control id is present in the result; out-of-range values clamp and non-finite values fall back
 * @requires npm i @threenative/metahuman
 * @example const look = readSkin(savedLook);
 */
export function readSkin(look: Readonly<Record<string, number | undefined>>): ISkinLook {
  const result: Record<string, number> = {};
  for (const control of SKIN_CONTROLS) {
    const value = look[control.id];
    result[control.id] = Number.isFinite(value)
      ? Math.max(control.min, Math.min(control.max, value as number))
      : control.default;
    if (control.id === "skinBodyTexture" || control.id === "skinPatchSeed")
      result[control.id] = Math.round(result[control.id] as number);
  }
  return result as ISkinLook;
}

/**
 * Applies a named finish in place: the surface, highlight, pore and freckle controls take the
 * finish's values (or their defaults), while complexion, scattering, library and body groups keep
 * what the individual already had.
 *
 * @situation set a named skin finish such as Oily or Weathered on a look
 * @constraint only non-constitution groups change; melanin, scattering and library choices are preserved
 * @requires npm i @threenative/metahuman
 * @example applyFinish(look, "Oily");
 */
export function applyFinish(look: Record<string, number>, key: SkinFinishKey): void {
  const finish: Readonly<Record<string, number>> = SKIN_FINISHES[key];
  for (const group of SKIN_GROUPS) {
    if (CONSTITUTION_GROUPS.has(group.name)) continue;
    for (const control of group.controls) look[control.id] = finish[control.id] ?? control.default;
  }
}
