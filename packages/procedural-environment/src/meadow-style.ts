import { Color, type ColorRepresentation } from "three";

/** The eight kinds of plant that make a meadow, in shader order. */
export const GRASS_KINDS = [
  "fine",
  "broad",
  "rush",
  "straw",
  "weed",
  "oat",
  "foxtail",
  "flower",
] as const;
export type GrassKind = (typeof GRASS_KINDS)[number];
/** The three flower shapes: a flat cluster of florets, a five-petal cup and a tuft. */
export const BLOOMS = ["umbel", "cup", "thistle"] as const;
export type Bloom = (typeof BLOOMS)[number];

/** One colour, or two that single plants vary between. */
export type MeadowColor = ColorRepresentation | readonly [ColorRepresentation, ColorRepresentation];

export interface IGrassKindStyle {
  /** How often the kind appears, as a factor on its natural share. 0 removes it, 100 makes it the rule. */
  readonly amount?: number;
  readonly height?: number;
  readonly width?: number;
  /** How far it leans out of its tuft, as a factor. */
  readonly lean?: number;
  /** How much it gives to the wind, as a factor. */
  readonly sway?: number;
  /** Multiplies the kind's colour. */
  readonly tint?: ColorRepresentation;
}

export interface IBloomStyle {
  /** Share among the flowers; only the ratio of the three counts. */
  readonly amount?: number;
  readonly color?: MeadowColor;
}

/** Everything about how a meadow looks. Each value is live: `look.set({ height: 0.6 })`. */
export interface IMeadowStyle {
  /** Scales every plant's height. Default 1. */
  readonly height?: number;
  /** Scales every blade's width. Default 1. */
  readonly width?: number;
  /** Scales every blade's lean. Default 1; 0 stands straight up. */
  readonly lean?: number;
  /** Scales how much every blade gives to the wind. Default 1. */
  readonly sway?: number;
  /** 0 is one plain grass, 1 the full mix of kinds and colours. Default 1. */
  readonly variety?: number;
  /** Wildflowers: 0 none, 1 the stock amount, 4 a flower meadow. Default 1. */
  readonly flowers?: number;
  /** Raises the short patches: 0 leaves tall and short stands as they fall, 1 is tall throughout. Default 0. */
  readonly tall?: number;
  /** Shifts every blade toward `colors.dry` (up to 1) or away from it (down to -1). Default 0. */
  readonly dryness?: number;
  /** Scales the reach of the detailed blades and seed heads. Default 1; 0.6 suits a weak GPU. */
  readonly detail?: number;
  /** Browned tips, as a factor. Default 1; 0 is fresh. */
  readonly browning?: number;
  readonly kinds?: Partial<Record<GrassKind, IGrassKindStyle>>;
  readonly blooms?: Partial<Record<Bloom, IBloomStyle>>;
  readonly colors?: {
    /** Blades and ground of the short patches. */
    readonly short?: ColorRepresentation;
    /** Blades and ground of the tall stands. */
    readonly tall?: ColorRepresentation;
    readonly dry?: ColorRepresentation;
    /** The `straw` kind. */
    readonly straw?: MeadowColor;
    /** Browned tips. */
    readonly aged?: ColorRepresentation;
    /** The dark foot of some tufts. */
    readonly foot?: ColorRepresentation;
    /** Two factors tufts drift between; `Color` values over 1 brighten. */
    readonly drift?: readonly [ColorRepresentation, ColorRepresentation];
    readonly oatHead?: MeadowColor;
    readonly foxtailHead?: MeadowColor;
    readonly cupCentre?: ColorRepresentation;
  };
}

const linear = (r: number, g: number, b: number): Color => new Color().setRGB(r, g, b);
const grey = linear(1, 1, 1);

const KIND_TINTS: Readonly<Record<GrassKind, Color>> = {
  fine: linear(1.04, 1, 0.92),
  broad: linear(0.8, 1.06, 1.1),
  rush: linear(0.5, 0.7, 0.74),
  straw: grey,
  weed: linear(0.74, 1.1, 0.74),
  oat: linear(1.45, 1.28, 1.15),
  foxtail: linear(1.2, 1.2, 0.95),
  flower: linear(1.04, 1, 0.92),
};
const COLORS = {
  short: linear(0.128, 0.15, 0.054),
  tall: linear(0.048, 0.063, 0.019),
  dry: linear(0.158, 0.142, 0.074),
  straw: [linear(0.225, 0.185, 0.108), linear(0.15, 0.112, 0.066)],
  aged: linear(0.205, 0.16, 0.088),
  foot: linear(0.095, 0.078, 0.045),
  drift: [linear(1.42, 1.16, 0.74), linear(0.66, 0.86, 1.12)],
  oatHead: [linear(0.175, 0.14, 0.08), linear(0.125, 0.102, 0.062)],
  foxtailHead: [linear(0.125, 0.118, 0.062), linear(0.08, 0.092, 0.046)],
  cupCentre: linear(0.34, 0.22, 0.02),
} as const;
const BLOOM_STYLES: Readonly<Record<Bloom, { amount: number; color: Color }>> = {
  umbel: { amount: 0.5, color: linear(0.55, 0.54, 0.46) },
  cup: { amount: 0.3, color: linear(0.62, 0.43, 0.03) },
  thistle: { amount: 0.2, color: linear(0.26, 0.09, 0.27) },
};

/** Where each vec4 of a packed meadow style lives. */
export const STYLE = {
  short: 0,
  tall: 1,
  dry: 2,
  straw: 3,
  strawOther: 4,
  aged: 5,
  foot: 6,
  driftWarm: 7,
  driftCool: 8,
  cupCentre: 9,
  weights: 10,
  weightsOther: 11,
  blooms: 12,
  scale: 13,
  tints: 16,
  shapes: 24,
  /** Two colours each: oat, foxtail, umbel, cup, thistle. */
  heads: 32,
  size: 42,
} as const;

const pair = (value: MeadowColor): readonly [Color, Color] =>
  Array.isArray(value)
    ? [new Color(value[0]), new Color(value[1])]
    : [new Color(value as ColorRepresentation), new Color(value as ColorRepresentation)];

function amount(name: string, value: number | undefined, fallback: number, low = 0, high = 1000) {
  const result = value ?? fallback;
  if (!(result >= low && result <= high))
    throw new Error(`Meadow style: ${name} must be ${low} to ${high}, got ${result}.`);
  return result;
}

/** Packs a style into the vec4 rows the shaders read; every missing value is the stock meadow's. */
export function packMeadowStyle(style: IMeadowStyle, out: Float32Array): void {
  const colors = { ...COLORS, ...style.colors };
  const color = (row: number, value: ColorRepresentation, w = 0): void => {
    const { b, g, r } = new Color(value);
    out.set([r, g, b, w], row * 4);
  };
  const two = (row: number, value: MeadowColor): void =>
    pair(value).forEach((one, at) => color(row + at, one));
  const variety = amount("variety", style.variety, 1, 0, 1);
  color(STYLE.short, colors.short);
  color(STYLE.tall, colors.tall, variety);
  color(STYLE.dry, colors.dry);
  two(STYLE.straw, colors.straw);
  color(STYLE.aged, colors.aged);
  color(STYLE.foot, colors.foot);
  two(STYLE.driftWarm, colors.drift);
  color(STYLE.cupCentre, colors.cupCentre);
  two(STYLE.heads, colors.oatHead);
  two(STYLE.heads + 2, colors.foxtailHead);

  const [width, lean, sway] = [
    amount("width", style.width, 1, 0.05, 20),
    amount("lean", style.lean, 1, 0, 5),
    amount("sway", style.sway, 1, 0, 5),
  ];
  GRASS_KINDS.forEach((name, at) => {
    const kind = style.kinds?.[name] ?? {};
    const field = (key: string): string => `kinds.${name}.${key}`;
    out[STYLE.weights * 4 + at] = amount(field("amount"), kind.amount, 1);
    color(STYLE.tints + at, KIND_TINTS[name].clone().multiply(new Color(kind.tint ?? grey)));
    out.set(
      [
        amount(field("height"), kind.height, 1, 0, 20),
        amount(field("width"), kind.width, 1, 0.05, 20) * width,
        amount(field("lean"), kind.lean, 1, 0, 5) * lean,
        amount(field("sway"), kind.sway, 1, 0, 5) * sway,
      ],
      (STYLE.shapes + at) * 4,
    );
  });
  const shares = BLOOMS.map((name, at) => {
    const bloom = style.blooms?.[name];
    two(STYLE.heads + 4 + at * 2, bloom?.color ?? BLOOM_STYLES[name].color);
    return amount(`blooms.${name}.amount`, bloom?.amount, BLOOM_STYLES[name].amount);
  }) as [number, number, number];
  const total = shares[0] + shares[1] + shares[2] || 1;
  out.set(
    [
      shares[0] / total,
      (shares[0] + shares[1]) / total,
      amount("dryness", style.dryness, 0, -1, 1),
      amount("browning", style.browning, 1, 0, 5),
    ],
    STYLE.blooms * 4,
  );
  out.set(
    [
      amount("height", style.height, 1, 0.05, 20),
      amount("flowers", style.flowers, 1, 0, 100),
      amount("tall", style.tall, 0, 0, 1),
      amount("detail", style.detail, 1, 0.1, 4),
    ],
    STYLE.scale * 4,
  );
}

/** Lays one style over another; `kinds`, `blooms` and `colors` merge entry by entry. */
export function mergeMeadowStyle(base: IMeadowStyle, over: IMeadowStyle = {}): IMeadowStyle {
  const merged = <Key extends string, Value>(
    a: Partial<Record<Key, Value>> = {},
    b: Partial<Record<Key, Value>> = {},
  ): Partial<Record<Key, Value>> => {
    const out: Partial<Record<Key, Value>> = { ...a };
    for (const key of Object.keys(b) as Key[]) out[key] = { ...a[key], ...b[key] } as Value;
    return out;
  };
  return {
    ...base,
    ...over,
    blooms: merged(base.blooms, over.blooms),
    colors: { ...base.colors, ...over.colors },
    kinds: merged(base.kinds, over.kinds),
  };
}

const only = (...kept: readonly GrassKind[]): Partial<Record<GrassKind, IGrassKindStyle>> =>
  Object.fromEntries(GRASS_KINDS.map((kind) => [kind, { amount: kept.includes(kind) ? 1 : 0 }]));

/**
 * Ready meadow styles. Each is plain data: spread one, change a value, or write your own.
 * @situation a lawn, a savanna, a wheat field, a reed bed, an alpine flower meadow or autumn grass
 * @situation alien, magical or stylized grass in any color
 * @requires npm i -D @threenative/procedural-environment
 * @override every value of `IMeadowStyle`, over any of these, with `mergeMeadowStyle` or `look.set`
 * @example const look = meadowGrass({ style: MEADOW_STYLES.savanna, sun });
 */
export const MEADOW_STYLES = {
  /** The stock look: mixed temperate grass in early summer. */
  meadow: {},
  lawn: {
    height: 0.34,
    width: 1.15,
    variety: 0.35,
    flowers: 0,
    browning: 0,
    dryness: -0.4,
    kinds: only("fine", "broad"),
    colors: { short: "#5a7d2c", tall: "#4a6d24", drift: ["#ffffff", "#e6f5e0"] },
  },
  savanna: {
    height: 1.45,
    tall: 0.55,
    dryness: 0.65,
    flowers: 0.1,
    browning: 1.6,
    kinds: {
      broad: { amount: 0.25 },
      foxtail: { amount: 4 },
      oat: { amount: 5 },
      rush: { amount: 0.1 },
      straw: { amount: 3 },
      weed: { amount: 0.2 },
    },
    colors: { short: "#a08a4c", tall: "#8a7038", dry: "#c2a25a", foot: "#5c4526" },
  },
  wheat: {
    height: 1.25,
    tall: 1,
    lean: 0.35,
    flowers: 0.06,
    kinds: {
      ...only("fine", "foxtail", "flower"),
      foxtail: { amount: 60, height: 0.8, width: 1.5 },
    },
    blooms: { cup: { amount: 1, color: "#d2321e" }, umbel: { amount: 0 }, thistle: { amount: 0 } },
    colors: {
      short: "#b8943f",
      tall: "#b18a35",
      dry: "#d8b45e",
      drift: ["#fff6e0", "#f2dfb4"],
      foxtailHead: ["#dcb45c", "#c0924a"],
    },
  },
  reeds: {
    height: 2.4,
    tall: 1,
    flowers: 0,
    lean: 0.5,
    kinds: { ...only("rush", "oat"), rush: { amount: 20, width: 2.4 }, oat: { amount: 2 } },
    colors: { tall: "#5f7040", short: "#6d7c48", oatHead: ["#8a6a4c", "#6e5038"] },
  },
  alpine: {
    height: 0.55,
    flowers: 7,
    dryness: -0.2,
    kinds: { oat: { amount: 0.3 }, straw: { amount: 0.3 }, weed: { amount: 2 } },
    blooms: {
      umbel: { amount: 0.25, color: "#ffffff" },
      cup: { amount: 0.4, color: ["#f7d11e", "#ee7fb0"] },
      thistle: { amount: 0.35, color: ["#5566e0", "#8d4fd0"] },
    },
    colors: { short: "#6f9440", tall: "#4f7a30" },
  },
  autumn: {
    dryness: 0.4,
    browning: 2,
    flowers: 0.15,
    kinds: { straw: { amount: 2.2 } },
    colors: {
      short: "#8f7a3a",
      tall: "#74602c",
      dry: "#b07a35",
      aged: "#7a4a22",
      drift: ["#ffd9a0", "#d8c8a0"],
    },
  },
  /** Two-metre cyan and violet fronds with lit flowers, for another world. */
  alien: {
    height: 1.5,
    width: 1.8,
    tall: 0.4,
    browning: 0,
    flowers: 4,
    colors: {
      short: "#2a8f8a",
      tall: "#3a3f9c",
      dry: "#8a4fc0",
      foot: "#20164a",
      straw: ["#b86ae0", "#5a3aa0"],
      drift: ["#e0b8ff", "#a0fff0"],
    },
    blooms: {
      umbel: { color: "#9dfff0" },
      cup: { color: "#ff7ad9" },
      thistle: { color: "#ffd86a" },
    },
  },
} as const satisfies Record<string, IMeadowStyle>;

/** How a plant's leaves and bark look. Each value is live: `look.set({ turned: 0.4 })`. */
export interface IFoliageStyle {
  /** The darkest and the brightest leaf; each leaf falls between them. */
  readonly leaves?: readonly [ColorRepresentation, ColorRepresentation];
  /** The colour some leaves have turned to: autumn leaves, dead leaves or blossom. */
  readonly turnedColor?: ColorRepresentation;
  /** Share of turned leaves, 0..1. Default 0.035. */
  readonly turned?: number;
  /** The factor a placement's `tint` of 1 puts on the leaves. */
  readonly tint?: ColorRepresentation;
  /** Share of leaves still on the plant, 0..1. Default 1; 0 is bare. */
  readonly cover?: number;
  readonly gloss?: number;
  readonly sway?: number;
  /** Leaf width factor: 0.4 is a willow leaf, 1.6 nearly round. Default 1. */
  readonly width?: number;
  /** How the leaf narrows to its tip: 2 is a long point, 0.4 is blunt. Default 1. */
  readonly point?: number;
  /** How far the leaf droops at its tip, as a factor. Default 1. */
  readonly curl?: number;
  /** Leaf size factor. Default 1. */
  readonly size?: number;
  readonly bark?: ColorRepresentation;
}

/** Rows of one plant's packed style. */
export const LEAF_STYLE = { dark: 0, bright: 1, turned: 2, tint: 3, form: 4, bark: 5, size: 6 };

export function packFoliageStyle(style: IFoliageStyle, out: Float32Array, plant: number): void {
  const leaves = style.leaves ?? [linear(0.027, 0.046, 0.012), linear(0.07, 0.092, 0.022)];
  const row = (at: number, value: ColorRepresentation, w: number): void => {
    const { b, g, r } = new Color(value);
    out.set([r, g, b, w], (plant * LEAF_STYLE.size + at) * 4);
  };
  row(LEAF_STYLE.dark, leaves[0], amount("turned", style.turned, 0.035, 0, 1));
  row(LEAF_STYLE.bright, leaves[1], amount("gloss", style.gloss, 1, 0, 5));
  row(LEAF_STYLE.turned, style.turnedColor ?? linear(0.17, 0.14, 0.035), 0);
  row(LEAF_STYLE.tint, style.tint ?? linear(1.5, 1.35, 0.9), amount("sway", style.sway, 1, 0, 10));
  out.set(
    [
      amount("width", style.width, 1, 0.05, 4),
      amount("point", style.point, 1, 0.05, 6),
      amount("curl", style.curl, 1, -4, 4),
      amount("size", style.size, 1, 0.05, 6),
    ],
    (plant * LEAF_STYLE.size + LEAF_STYLE.form) * 4,
  );
  row(
    LEAF_STYLE.bark,
    style.bark ?? linear(0.075, 0.058, 0.04),
    amount("cover", style.cover, 1, 0, 1),
  );
}

/**
 * Ready leaf styles: seasons, blossom and other worlds, for `meadowFoliage`.
 * @situation autumn trees, cherry blossom, winter trees, olive or birch leaves from one tree model
 * @situation change the season of bushes and trees while the game runs
 * @requires npm i -D @threenative/procedural-environment
 * @override every value of `IFoliageStyle`, for all plants or for one
 * @example const look = meadowFoliage({ plants: [{ model: oak.scene, style: FOLIAGE_STYLES.autumn }], sun });
 */
export const FOLIAGE_STYLES = {
  summer: {},
  spring: { leaves: ["#4f7a22", "#8fb53a"], turned: 0, size: 0.8, gloss: 1.2 },
  autumn: {
    leaves: ["#7a3a14", "#c9822a"],
    turnedColor: "#d9b030",
    turned: 0.4,
    tint: "#ff9a70",
    cover: 0.8,
  },
  winter: { cover: 0.04, leaves: ["#5a4630", "#7a6244"] },
  blossom: {
    leaves: ["#e8a5bc", "#fbe3ea"],
    turnedColor: "#86a63c",
    turned: 0.15,
    tint: "#ffe0ea",
  },
  olive: { leaves: ["#57623f", "#94a07a"], width: 0.45, point: 1.5, turned: 0 },
  crimson: {
    leaves: ["#4a1016", "#8c2024"],
    turnedColor: "#b8402a",
    turned: 0.08,
    tint: "#ffb0a0",
  },
  alien: { leaves: ["#1c4f6e", "#49c2b0"], turnedColor: "#e86ad0", turned: 0.2, tint: "#c0a0ff" },
} as const satisfies Record<string, IFoliageStyle>;
