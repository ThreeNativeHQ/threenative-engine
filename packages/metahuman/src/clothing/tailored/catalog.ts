export interface IGarmentMaterial {
  readonly color: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly opacity: number;
  readonly colorMap?: string;
  readonly normalMap?: string;
  readonly roughnessMap?: string;
  readonly metalnessMap?: string;
  readonly occlusionMap?: string;
}

export interface IGarmentControls {
  readonly width?: number;
  readonly depth?: number;
  readonly length?: number;
  readonly ease?: number;
  readonly sleeve?: number;
  readonly hem?: number;
  readonly materials?: Readonly<Record<string, Partial<IGarmentMaterial>>>;
}

type Cut =
  | "coat"
  | "top"
  | "dress"
  | "trousers"
  | "skirt"
  | "shoe"
  | "hat"
  | "frames"
  | "band"
  | "chain";

function recipe(
  cut: Cut,
  length: number,
  width: number,
  depth: number,
  color: string,
  slots: readonly string[],
  sleeve = 0,
) {
  return { cut, length, width, depth, color, slots, sleeve };
}

const trousers = recipe("trousers", 0.94, 0.39, 0.25, "#636477", ["shell", "waist", "cuffs"]);
const plaid = recipe("skirt", 0.35, 0.38, 0.25, "#726478", ["shell", "waist", "hem"]);

// Upstream IDs include the Plaid Ink colorway and two names for the legacy trouser block.
export const tailoredGarments = {
  jacket: recipe("coat", 0.58, 0.47, 0.31, "#30333e", ["shell", "sleeves", "lapels", "bows"], 0.58),
  sweater: recipe("top", 0.46, 0.48, 0.3, "#c2a799", ["shell", "sleeves", "collar", "cuffs"], 0.54),
  sandTop: recipe("top", 0.31, 0.41, 0.26, "#cdb78b", ["shell", "sleeves", "binding"], 0.17),
  sandShorts: recipe("trousers", 0.29, 0.39, 0.25, "#beaa80", ["shell", "waist", "binding"]),
  warmup: { ...trousers, color: "#363c4c" },
  trousers,
  satin: recipe("skirt", 0.83, 0.38, 0.27, "#9a6573", ["shell", "waist", "hem"]),
  wrap: recipe("hat", 0.28, 0.206, 0.23, "#9e7783", ["shell", "knot"]),
  motoJacket: recipe(
    "coat",
    0.49,
    0.45,
    0.32,
    "#25232a",
    ["shell", "sleeves", "lapels", "zipper"],
    0.55,
  ),
  checkShirt: recipe(
    "coat",
    0.65,
    0.47,
    0.3,
    "#614751",
    ["shell", "sleeves", "lapels", "pockets"],
    0.52,
  ),
  hoodie: recipe(
    "top",
    0.61,
    0.49,
    0.31,
    "#5b5963",
    ["shell", "sleeves", "hood", "pouch", "cords"],
    0.59,
  ),
  knitCrew: recipe(
    "top",
    0.52,
    0.45,
    0.3,
    "#8d8392",
    ["shell", "sleeves", "collar", "cuffs"],
    0.57,
  ),
  longTee: recipe("top", 0.54, 0.41, 0.27, "#28282b", ["shell", "sleeves", "binding"], 0.55),
  meshTop: recipe("top", 0.45, 0.4, 0.25, "#222027", ["shell", "sleeves", "binding"], 0.56),
  tourTee: recipe("top", 0.61, 0.46, 0.29, "#302e31", ["shell", "sleeves", "print"], 0.19),
  laceTie: recipe(
    "coat",
    0.32,
    0.4,
    0.26,
    "#312938",
    ["shell", "sleeves", "lapels", "cords"],
    0.51,
  ),
  beanie: recipe("hat", 0.22, 0.201, 0.221, "#443a43", ["shell", "cuff"]),
  glasses: recipe("frames", 0.046, 0.15, 0.14, "#1d1b21", ["frame", "lenses", "temples"]),
  cargo: recipe("trousers", 0.96, 0.43, 0.27, "#46444c", ["shell", "waist", "pockets", "cuffs"]),
  cutoff: recipe("trousers", 0.24, 0.39, 0.26, "#546078", ["shell", "waist", "fray"]),
  plaidMini: plaid,
  plaidInk: { ...plaid, color: "#48404e" },
  plaidDress: recipe("dress", 0.88, 0.41, 0.28, "#503a54", ["shell", "straps", "hem"]),
  slipDress: recipe("dress", 0.72, 0.39, 0.265, "#594651", ["shell", "straps", "lace"]),
  boots: recipe("shoe", 0.34, 0.124, 0.268, "#242329", ["shell", "sole", "laces", "hardware"]),
  buckles: recipe("shoe", 0.29, 0.124, 0.267, "#312e2e", ["shell", "sole", "straps", "hardware"]),
  strider: recipe("shoe", 0.41, 0.13, 0.275, "#231f25", ["shell", "sole", "straps", "hardware"]),
  highTops: recipe("shoe", 0.19, 0.12, 0.26, "#424353", ["shell", "sole", "laces", "hardware"]),
  choker: recipe("band", 0.018, 0.125, 0.123, "#262231", ["cord", "clasp"]),
  velvetBand: recipe("band", 0.023, 0.13, 0.129, "#542631", ["velvet", "clasp"]),
  pendant: recipe("chain", 0.16, 0.19, 0.136, "#bdac91", ["chain", "pendant"]),
  crossChain: recipe("chain", 0.18, 0.2, 0.147, "#a6a7ae", ["chain", "pendant"]),
  lockChain: recipe("chain", 0.12, 0.17, 0.135, "#b9afb1", ["chain", "pendant"]),
  hipChain: recipe("chain", 0.07, 0.42, 0.29, "#b8a7a1", ["chain", "clasp"]),
  eyeletBelt: recipe("band", 0.037, 0.425, 0.29, "#28242a", ["strap", "eyelets", "buckle"]),
} as const;

export type GarmentId = keyof typeof tailoredGarments;

export const wardrobeLooks = {
  Heather: ["plaidMini", "boots", "choker", "glasses", "beanie", "knitCrew"],
  Plum: ["buckles", "glasses", "velvetBand", "pendant", "slipDress", "checkShirt"],
  Washed: ["cutoff", "strider", "glasses", "choker", "hoodie"],
  Bias: ["longTee", "highTops", "glasses", "choker", "crossChain", "plaidDress"],
  Tour: ["plaidInk", "meshTop", "boots", "glasses", "lockChain", "hipChain", "tourTee"],
  Midnight: ["boots", "cargo", "eyeletBelt", "glasses", "choker", "crossChain", "laceTie"],
} satisfies Record<string, GarmentId[]>;

export function describeTailoredGarment(id: GarmentId) {
  if (!Object.hasOwn(tailoredGarments, id)) throw new Error("Unknown tailored garment");
  const { width, depth, length, sleeve, slots, color } = tailoredGarments[id];
  const dimension = (value: number, min: number, max: number, unit: string) => ({
    value,
    min,
    max,
    unit,
  });
  return {
    id,
    dimensions: {
      width: dimension(width, 0.01, 1.6, "m"),
      depth: dimension(depth, 0.01, 1.6, "m"),
      length: dimension(length, 0.01, 1.6, "m"),
      ease: dimension(0, 0, 0.2, "m"),
    },
    states: { sleeve: dimension(sleeve, 0, 1, "m"), hem: dimension(1, 0.25, 1.5, "fraction") },
    materialSlots: [...slots],
    color,
    bakeCall: `bakeTailoredGarment(${JSON.stringify(id)})`,
    overrideCall: `bakeTailoredGarment(${JSON.stringify(id)}, { materials: { ${slots[0]}: { roughness: 0.35 } } })`,
  };
}

export function wardrobeAssetCatalog() {
  const descriptors = (Object.keys(tailoredGarments) as GarmentId[]).map(describeTailoredGarment);
  const controls = descriptors.flatMap((descriptor) => {
    const only = [descriptor.id];
    const ranges = (
      values: typeof descriptor.dimensions | typeof descriptor.states,
      group: string,
    ) =>
      Object.entries(values).map(([key, { value, min, max, unit }]) => ({
        key,
        label: `${key} (${unit})`,
        type: "range" as const,
        group,
        default: value,
        min,
        max,
        step: 0.001,
        only,
      }));
    const materials = descriptor.materialSlots.flatMap((slot) => {
      const group = `Material · ${slot}`;
      const prefix = `materials.${slot}.`;
      return [
        {
          key: `${prefix}color`,
          label: "Color",
          type: "color" as const,
          group,
          default: descriptor.color,
          only,
        },
        ...["roughness", "metalness", "opacity"].map((key) => ({
          key: prefix + key,
          label: key,
          type: "range" as const,
          group,
          min: 0,
          max: 1,
          step: 0.01,
          only,
        })),
        ...["colorMap", "normalMap", "roughnessMap", "metalnessMap", "occlusionMap"].map((key) => ({
          key: prefix + key,
          label: key,
          type: "text" as const,
          group,
          only,
        })),
      ];
    });
    return [
      ...ranges(descriptor.dimensions, "Dimensions"),
      ...ranges(descriptor.states, "Fit"),
      ...materials,
    ];
  });
  return {
    elements: descriptors.map(({ id, bakeCall, overrideCall, materialSlots }) => ({
      id,
      name: id.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`),
      kind: "wardrobe",
      styleTags: ["after-hours"],
      source: "tailored-wardrobe",
      bake: bakeCall,
      overrideCall,
      materialSlots,
    })),
    styles: { "after-hours": "After Hours" },
    kinds: { wardrobe: { name: "Tailored wardrobe", seed: false } },
    controls: { wardrobe: controls },
  };
}
