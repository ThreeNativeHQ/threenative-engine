import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  type Group,
  MeshStandardMaterial,
  Object3D,
  Shape,
  SphereGeometry,
  Vector2,
} from "three";
import { buildFortification, fortificationIds } from "./desert-fortifications.js";
import { buildGardenProp, gardenPropIds } from "./desert-garden-props.js";
import {
  type MarketSlot,
  buildMarketProp,
  isMarketProp,
  marketAccents,
} from "./desert-market-props.js";
import type { ReferenceSlot } from "./desert-reference-materials.js";
import { buildWaterwork, waterworkIds } from "./desert-waterworks.js";
import {
  type IStaticKitMaterialOptions,
  resolveWoodFinish,
  staticKitTexture,
} from "./static-kit-materials.js";
import { StaticKitMesh, type XYZ } from "./static-kit-mesh.js";

export const courtyardId = "desert-courtyard";
const dimensions = (min: number, max: number, value: number, step = 0.05) => ({
  min,
  max,
  default: value,
  step,
});
const bay = {
  width: dimensions(3.4, 6, 4),
  height: dimensions(3.4, 5, 3.8),
  depth: dimensions(0.35, 1.4, 0.55),
};
export const courtyardModules = [
  { id: "wall", name: "Plaster and Sandstone Wall", category: "Wall bays", dimensions: bay },
  {
    id: "arch",
    name: "Sandstone Passage Arch",
    category: "Wall bays",
    dimensions: { ...bay, opening: dimensions(1.6, 2.6, 2.3) },
  },
  {
    id: "window",
    name: "Arched Lattice Window Wall",
    category: "Wall bays",
    dimensions: { ...bay, opening: dimensions(0.75, 1.6, 1.25) },
  },
  {
    id: "parapet",
    name: "Pierced Parapet",
    category: "Roof pieces",
    dimensions: { width: bay.width, height: dimensions(0.55, 1.2, 0.85), depth: bay.depth },
  },
  {
    id: "eaves",
    name: "Timber-Bracketed Eaves",
    category: "Roof pieces",
    dimensions: { width: bay.width, depth: dimensions(0.65, 1.6, 1.03) },
  },
  {
    id: "dome",
    name: "Sandstone Roof Dome",
    category: "Roof pieces",
    dimensions: { width: dimensions(2.4, 5, 4), height: dimensions(1.25, 3.5, 2.45) },
  },
  {
    id: "stairs",
    name: "Sandstone Stairway",
    category: "Ground pieces",
    dimensions: {
      width: dimensions(1.2, 3.5, 1.65),
      height: dimensions(1, 3.8, 1.8),
      depth: dimensions(2, 7, 3.6),
      steps: dimensions(6, 20, 10, 1),
    },
  },
  {
    id: "paving",
    name: "Flagstone Paving Tile",
    category: "Ground pieces",
    dimensions: { width: dimensions(2, 8, 4, 2), depth: dimensions(2, 8, 4, 2) },
  },
  {
    id: "yard",
    name: "Packed Desert Ground Tile",
    category: "Ground pieces",
    dimensions: { width: dimensions(4, 12, 8), depth: dimensions(4, 12, 8) },
  },
  {
    id: "crate",
    name: "Braced Timber Crate",
    category: "Props",
    dimensions: {
      width: dimensions(0.65, 2, 1.25),
      height: dimensions(0.65, 2, 1.25),
      depth: dimensions(0.65, 2, 1.25),
    },
  },
  { id: "palm", name: "Fan Palm", category: "Props", dimensions: {} },
  {
    id: "stall",
    name: "Striped Canvas Market Stall",
    category: "Props",
    dimensions: {
      width: dimensions(2, 4.8, 3.2),
      height: dimensions(2.4, 3.4, 2.8),
      depth: dimensions(1.4, 3, 2.05),
    },
  },
  {
    id: "awning",
    name: "Wall-Mounted Cloth Awning",
    category: "Props",
    dimensions: { width: dimensions(1.6, 4, 2.8), depth: dimensions(0.7, 1.8, 1.25) },
  },
  {
    id: "amphora",
    name: "Twin-Handled Clay Amphora",
    category: "Props",
    dimensions: { width: dimensions(0.3, 0.85, 0.55), height: dimensions(0.42, 1.25, 0.88) },
  },
  {
    id: "basket",
    name: "Woven Produce Basket",
    category: "Props",
    dimensions: { width: dimensions(0.3, 0.9, 0.52), height: dimensions(0.15, 0.45, 0.23) },
  },
  {
    id: "sack",
    name: "Tied Burlap Sack",
    category: "Props",
    dimensions: {
      width: dimensions(0.35, 0.8, 0.58),
      height: dimensions(0.42, 0.95, 0.68),
      depth: dimensions(0.3, 0.65, 0.46),
    },
  },
  {
    id: "lantern",
    name: "Wrought-Iron Wall Lantern",
    category: "Props",
    dimensions: { height: dimensions(0.42, 0.95, 0.66), depth: dimensions(0.3, 0.65, 0.38) },
  },
  {
    id: "well",
    name: "Sandstone Hoist Well",
    category: "Props",
    dimensions: { width: dimensions(1.7, 2.8, 2.14), height: dimensions(2.05, 3.25, 2.59) },
  },
  {
    id: "handcart",
    name: "Two-Wheeled Timber Handcart",
    category: "Props",
    dimensions: { width: dimensions(0.9, 1.75, 1.33), depth: dimensions(1.1, 2.35, 1.64) },
  },
  {
    id: "rampart",
    name: "Crenellated Sandstone Rampart",
    category: "Wall bays",
    dimensions: {
      width: dimensions(2.5, 9, 4),
      height: dimensions(3, 6, 4.5),
      depth: dimensions(0.55, 1.6, 0.86),
    },
  },
  {
    id: "watchtower",
    name: "Octagonal Sandstone Watchtower",
    category: "Wall bays",
    dimensions: { width: dimensions(4, 9, 5.6), height: dimensions(5.5, 13, 8.4) },
  },
  {
    id: "gatehouse",
    name: "Crenellated Grand Arch Gatehouse",
    category: "Wall bays",
    dimensions: {
      width: dimensions(5.8, 11, 7.2),
      height: dimensions(6, 10, 7.4),
      depth: dimensions(1.6, 4, 2.6),
      opening: dimensions(2.8, 5.5, 3.7),
    },
  },
  {
    id: "glazed-dome",
    name: "Blue Glazed-Tile Dome",
    category: "Roof pieces",
    dimensions: { width: dimensions(3.4, 10, 6.8), height: dimensions(2.4, 6.5, 3.9) },
  },
  {
    id: "canal",
    name: "Turquoise Stone Canal Reach",
    category: "Ground pieces",
    dimensions: { width: dimensions(3, 6, 4), depth: dimensions(4, 12, 8) },
  },
  {
    id: "canal-bridge",
    name: "Sandstone Canal Arch Bridge",
    category: "Ground pieces",
    dimensions: {
      width: dimensions(3.4, 6.4, 4.4),
      depth: dimensions(2.1, 4.2, 2.7),
      height: dimensions(0.35, 1, 0.55),
    },
  },
  {
    id: "fountain",
    name: "Octagonal Glazed Fountain",
    category: "Props",
    dimensions: { width: dimensions(2.6, 5.5, 3.7), height: dimensions(1.8, 3.4, 2.45) },
  },
  {
    id: "shade-sail",
    name: "Tensioned Canvas Shade Sail",
    category: "Roof pieces",
    dimensions: {
      width: dimensions(2.6, 7, 4.4),
      depth: dimensions(2.4, 6, 3.6),
      height: dimensions(2.65, 4.8, 3.4),
    },
  },
  {
    id: "banner",
    name: "Gilded Cloth Gate Banner",
    category: "Props",
    dimensions: { width: dimensions(0.6, 1.8, 0.92), height: dimensions(1.3, 3.5, 2) },
  },
  {
    id: "planter",
    name: "Open Sandstone Tree Planter",
    category: "Props",
    dimensions: {
      width: dimensions(1.45, 3.8, 2.3),
      depth: dimensions(1.45, 3.8, 2.3),
      height: dimensions(0.35, 0.85, 0.52),
    },
  },
  {
    id: "garden-trellis",
    name: "Timber Orchard Trellis and Beds",
    category: "Props",
    dimensions: {
      width: dimensions(2.8, 6, 4),
      depth: dimensions(2.8, 6, 4),
      height: dimensions(1.8, 3.2, 2.25),
    },
  },
  {
    id: "court-marker",
    name: "Painted Courtyard Roundel",
    category: "Ground pieces",
    dimensions: { width: dimensions(1.6, 4, 2.65) },
  },
] as const;

function includesId<Id extends string>(ids: readonly Id[], id: string): id is Id {
  return ids.some((entry) => entry === id);
}

export function isReferenceModule(id: string): boolean {
  return (
    includesId(fortificationIds, id) ||
    includesId(waterworkIds, id) ||
    includesId(gardenPropIds, id)
  );
}

export const courtyardAccents = {
  ...marketAccents,
  banner: "#a83d2e",
  "shade-sail": "#a83d2e",
} as const;

type Module = (typeof courtyardModules)[number]["id"];
type Dimension = "width" | "height" | "depth" | "opening" | "steps";
type Slot = "plaster" | "sandstone" | "masonry" | "paving" | "tread" | "dust" | "wood" | "iron";
export const courtyardFinishes = { scanned: "Poly Haven scans", solid: "Solid color" } as const;
export type CourtyardFinish = keyof typeof courtyardFinishes;

export interface IBakeDesertCourtyardOptions
  extends Partial<Record<Dimension, number>>,
    IStaticKitMaterialOptions<Slot | MarketSlot | ReferenceSlot> {
  readonly out: string;
  readonly module: string;
  /** Varies paving joints, stone tones and scan offsets without moving the tile edges. */
  readonly seed?: number;
  readonly finish?: CourtyardFinish;
  readonly stoneTint?: string;
  /** Canvas dye or clay color. */
  readonly accent?: string;
  /** Glyph painted on a courtyard roundel. Defaults to A. */
  readonly mark?: "A" | "B";
  /** Include produce in a woven basket. Defaults to true. */
  readonly filled?: boolean;
  /** The stairway's side wall as viewed from the lower landing. */
  readonly rail?: "left" | "right" | "none";
}

function resolveDimensions(
  ranges: Partial<Record<Dimension, ReturnType<typeof dimensions>>>,
  options: IBakeDesertCourtyardOptions,
) {
  const values: Partial<Record<Dimension, number>> = {};
  const changes: Record<string, number | string> = {};
  for (const key of ["width", "height", "depth", "opening", "steps"] as const) {
    const range = ranges[key];
    const value = options[key];
    if (value === undefined) {
      if (range) values[key] = range.default;
      continue;
    }
    if (!range) throw new Error(`bakeDesertCourtyard: ${key} does not apply to ${options.module}`);
    if (!Number.isFinite(value) || value < range.min || value > range.max)
      throw new Error(`bakeDesertCourtyard: ${key} must be between ${range.min} and ${range.max}`);
    values[key] = value;
    if (value !== range.default) changes[key] = value;
  }
  if (!Number.isInteger(values.steps ?? 0))
    throw new Error("bakeDesertCourtyard: steps must be an integer");
  return { values, changes };
}

function validateFinish(id: Module, finish?: CourtyardFinish, stoneTint?: string) {
  if (finish !== undefined && (!Object.hasOwn(courtyardFinishes, finish) || id === "palm"))
    throw new Error(`bakeDesertCourtyard: unsupported finish "${finish}" for ${id}`);
  if (stoneTint === undefined) return;
  if (
    typeof stoneTint !== "string" ||
    !/^#[\da-f]{6}$/iu.test(stoneTint) ||
    id === "crate" ||
    id === "palm" ||
    isMarketProp(id) ||
    isReferenceModule(id)
  )
    throw new Error(
      "bakeDesertCourtyard: stoneTint must be a six-digit hex color on a stone module",
    );
}

export function resolveCourtyard(options: IBakeDesertCourtyardOptions) {
  const { module, seed = 1, finish, stoneTint, rail, accent, filled, mark } = options;
  const entry = courtyardModules.find(({ id }) => module === `${courtyardId}-${id}`);
  if (!entry) throw new Error(`bakeDesertCourtyard: unknown module "${module}"`);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error("bakeDesertCourtyard: seed must be an unsigned 32-bit integer");
  validateFinish(entry.id, finish, stoneTint);
  const baseAccent = Object.hasOwn(courtyardAccents, entry.id)
    ? courtyardAccents[entry.id as keyof typeof courtyardAccents]
    : undefined;
  if (
    accent !== undefined &&
    (!baseAccent || typeof accent !== "string" || !/^#[\da-f]{6}$/iu.test(accent))
  )
    throw new Error(
      "bakeDesertCourtyard: accent must be a six-digit hex color on a dyed canvas or clay module",
    );
  if (filled !== undefined && (entry.id !== "basket" || typeof filled !== "boolean"))
    throw new Error("bakeDesertCourtyard: filled is a boolean on the produce basket");
  if (rail !== undefined && (entry.id !== "stairs" || !["left", "right", "none"].includes(rail)))
    throw new Error("bakeDesertCourtyard: rail must be left, right or none on the stairs");
  if (mark !== undefined && (entry.id !== "court-marker" || (mark !== "A" && mark !== "B")))
    throw new Error("bakeDesertCourtyard: mark must be A or B on the courtyard roundel");
  const { values, changes } = resolveDimensions(entry.dimensions, options);
  if (entry.id === "gatehouse" && (values.opening ?? 0) > (values.width ?? 0) - 1.8)
    throw new Error("bakeDesertCourtyard: the gate opening must fit between the masonry piers");
  if (finish === "solid") changes.finish = finish;
  if (rail !== undefined && rail !== "left") changes.rail = rail;
  if (stoneTint !== undefined) changes.stoneTint = stoneTint.toLowerCase();
  if (accent !== undefined && accent.toLowerCase() !== baseAccent)
    changes.accent = accent.toLowerCase();
  if (filled === false) changes.filled = "false";
  if (mark === "B") changes.mark = mark;
  const variant = Object.keys(changes).length
    ? `-${createHash("sha256").update(JSON.stringify(changes)).digest("hex").slice(0, 16)}`
    : "";
  return { id: entry.id, dimensions: values, variant };
}

const scans = {
  plaster: "white_rough_plaster",
  sandstone: "sandstone_cracks",
  masonry: "sandstone_blocks_05",
  paving: "rock_face_03",
  tread: "rock_face_03",
  dust: "sandy_gravel",
} as const;
type Stone = keyof typeof scans;
const tones: Record<Slot, string> = {
  plaster: "#ead2b6",
  sandstone: "#e4c9af",
  masonry: "#e8d3b9",
  paving: "#e4dbce",
  tread: "#dfd0bb",
  dust: "#c6a483",
  wood: "#e3cfb8",
  iron: "#40382c",
};
const solidTones: Record<Stone, string> = {
  plaster: "#c6a786",
  sandstone: "#b08c63",
  masonry: "#a78665",
  paving: "#a38f7a",
  tread: "#ae9a84",
  dust: "#766452",
};

async function scanMaterial(slot: Stone, tint?: string): Promise<MeshStandardMaterial> {
  const source = scans[slot];
  const load = async (role: string) =>
    staticKitTexture(
      await readFile(new URL(`../scans/${source}-${role}.webp`, import.meta.url)),
      role === "diff",
      `${source} ${role}`,
    );
  const [map, normalMap, roughnessMap] = await Promise.all([
    load("diff"),
    load("nor_gl"),
    load("rough"),
  ]);
  const strength = slot === "plaster" ? 0.58 : slot === "tread" ? 1.05 : 0.76;
  return new MeshStandardMaterial({
    name: slot,
    color: tint ?? tones[slot],
    map,
    normalMap,
    normalScale: new Vector2(strength, strength),
    vertexColors: slot === "paving" || slot === "tread",
    roughnessMap,
  });
}

type XY = [number, number];

function polygon(points: readonly XY[], depth: number, z = 0): BufferGeometry {
  const shape = new Shape(points.map(([x, y]) => new Vector2(x, y)));
  return new ExtrudeGeometry(shape, { depth, bevelEnabled: false }).translate(0, 0, z - depth / 2);
}

function semicircle(radius: number, spring: number, divisions: number): XY[] {
  return Array.from({ length: divisions + 1 }, (_, i) => {
    const theta = Math.PI * (1 - i / divisions);
    return [radius * Math.cos(theta), spring + radius * Math.sin(theta)];
  });
}

/** Clips a pair of diagonal bar families to the same convex outline as the opening. */
function lattice(
  rig: StaticKitMesh<Slot>,
  outline: readonly XY[],
  finish: Slot,
  thickness: number,
  pitch: number,
  depth: number,
  z: number,
) {
  for (const slope of [-1, 1]) {
    const intercepts = outline.map(([x, y]) => y - slope * x);
    for (
      let b = (Math.floor(Math.min(...intercepts) / pitch) + 1) * pitch;
      b < Math.max(...intercepts);
      b += pitch
    ) {
      const hits = outline.flatMap(([x, y], i) => {
        const next = (i + 1) % outline.length;
        const a = y - slope * x;
        const c = intercepts[next] as number;
        if (a === c || (a < b && c < b) || (a > b && c > b)) return [];
        return [x + ((b - a) / (c - a)) * ((outline[next]?.[0] ?? x) - x)];
      });
      const left = Math.min(...hits);
      const right = Math.max(...hits);
      if (hits.length < 2 || right - left < thickness) continue;
      // Offset the two families in depth so that crossings don't share coplanar faces.
      rig.block(
        finish,
        [(right - left) * Math.SQRT2, thickness, depth],
        [(left + right) / 2, (slope * (left + right)) / 2 + b, z + slope * depth * 0.22],
        0,
        (slope * Math.PI) / 4,
      );
    }
  }
}

function stoneBase(rig: StaticKitMesh<Slot>, width: number, depth: number, x = 0) {
  for (const face of [-1, 1]) {
    rig.block("masonry", [width, 0.6, 0.036], [x, 0.3, (face * depth) / 2], 0);
    rig.block("sandstone", [width, 0.09, 0.06], [x, 0.6, (face * depth) / 2], 0);
  }
}

function bayMesh(
  rig: StaticKitMesh<Slot>,
  w: number,
  h: number,
  d: number,
  module: "wall" | "arch" | "window",
  opening: number,
) {
  if (module === "wall") {
    rig.block("plaster", [w, h, d], [0, h / 2, 0], 0);
    stoneBase(rig, w, d);
    return;
  }

  const window = module === "window";
  const radius = opening / 2;
  const sill = window ? 0.91 : 0;
  const spring = window ? h - radius - 0.88 : h - radius - 0.7;
  const bank = (w - opening) / 2;
  const trim = window ? 0.14 : 0.23;
  const divisions = window ? 9 : 13;
  const inner = semicircle(radius, spring, divisions);
  const outer = semicircle(radius + trim, spring, divisions);
  const innerTrim = semicircle(radius - 0.012, spring, divisions);
  rig.add(
    "plaster",
    polygon(
      [
        [-w / 2, h],
        [-w / 2, sill],
        [-radius, sill],
        ...inner,
        [radius, sill],
        [w / 2, sill],
        [w / 2, h],
      ],
      d,
    ),
  );
  if (window) {
    rig.block("plaster", [w, sill, d], [0, sill / 2, 0], 0);
    stoneBase(rig, w, d);
    rig.block("sandstone", [opening + 0.52, 0.14, d + 0.18], [0, sill - 0.07, 0]);
    lattice(rig, [[-radius, sill], ...inner, [radius, sill]], "iron", 0.027, 0.12, 0.04, d * 0.24);
  } else {
    stoneBase(rig, bank, d, -(w - bank) / 2);
    stoneBase(rig, bank, d, (w - bank) / 2);
  }

  const jambs = Math.ceil((spring - sill) / 0.32);
  const lift = (spring - sill) / jambs;
  for (let i = 0; i < jambs; i++) {
    for (const side of [-1, 1]) {
      rig.block(
        "sandstone",
        [trim, lift - 0.009, d + 0.082],
        [side * (radius + trim / 2 - 0.012), sill + (i + 0.5) * lift, 0],
        0,
      );
    }
  }
  for (let i = 0; i < divisions; i++) {
    const interpolate = (curve: XY[], from: number, to: number): XY => {
      const a = curve[from] as XY;
      const b = curve[to] as XY;
      return [a[0] * 0.975 + b[0] * 0.025, a[1] * 0.975 + b[1] * 0.025];
    };
    rig.add(
      "sandstone",
      polygon(
        [
          interpolate(innerTrim, i, i + 1),
          interpolate(outer, i, i + 1),
          interpolate(outer, i + 1, i),
          interpolate(innerTrim, i + 1, i),
        ],
        d + (i === Math.floor(divisions / 2) ? 0.15 : 0.09),
      ),
    );
  }
}

function parapet(rig: StaticKitMesh<Slot>, w: number, h: number, d: number) {
  const coping = 0.13;
  rig.block("sandstone", [w, coping, d], [0, h - coping / 2, 0], 0);
  rig.block("sandstone", [w, coping, d], [0, coping / 2, 0], 0);
  for (const x of [-w / 2 + 0.11, 0, w / 2 - 0.11]) {
    rig.block("masonry", [0.22, h - 2 * coping, d], [x, h / 2, 0], 0);
  }
  for (const [left, right] of [
    [-w / 2 + 0.22, -0.11],
    [0.11, w / 2 - 0.22],
  ] as const) {
    lattice(
      rig,
      [
        [left, coping],
        [left, h - coping],
        [right, h - coping],
        [right, coping],
      ],
      "sandstone",
      0.065,
      0.22,
      d * 0.4,
      0,
    );
  }
}

function dome(rig: StaticKitMesh<Slot>, w: number, h: number) {
  rig.block("masonry", [w, 0.17, w], [0, 0.085, 0], 0.027);
  rig.add(
    "sandstone",
    new CylinderGeometry(w * 0.46, w * 0.46, h * 0.24, 8)
      .rotateY(Math.PI / 8)
      .translate(0, h * 0.12 + 0.16, 0),
  );
  rig.add(
    "masonry",
    new CylinderGeometry(w * 0.465, w * 0.465, 0.09, 8)
      .rotateY(Math.PI / 8)
      .translate(0, h * 0.24 + 0.16, 0),
  );
  // Match the circular dome at its base to the inscribed radius of the octagonal drum.
  const domeRadius = w * 0.46 * Math.cos(Math.PI / 8);
  rig.add(
    "plaster",
    new SphereGeometry(1, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2)
      .scale(domeRadius, h * 0.63 - 0.19, domeRadius)
      .translate(0, h * 0.24 + 0.19, 0),
  );
  rig.add(
    "iron",
    new CylinderGeometry(0.016, 0.044, h * 0.13 + 0.016, 10).translate(0, h * 0.935 - 0.008, 0),
  );
  rig.add("iron", new SphereGeometry(0.055, 10, 6).translate(0, h * 0.915, 0));
}

function stoneRandom(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

/** A cropped flagstone with its four independently chipped corners and sloping nosing. */
function flagstone(size: XYZ, center: XYZ, random: () => number, skirt: boolean): BufferGeometry {
  const [w, thickness, d] = size;
  const [x, y, z] = center;
  const halfX = w / 2;
  const halfZ = d / 2;
  const limit = Math.min(w, d) * 0.22;
  const cut = () => limit * (0.33 + random() * 0.63);
  const a = cut();
  const b = cut();
  const c = cut();
  const e = cut();
  const footprint: XY[] = [
    [-halfX + a, -halfZ],
    [-halfX, -halfZ + a],
    [-halfX, halfZ - b],
    [-halfX + b, halfZ],
    [halfX - c, halfZ],
    [halfX, halfZ - c],
    [halfX, -halfZ + e],
    [halfX - e, -halfZ],
  ];
  const bevel = Math.min(thickness, 0.019);
  const bottom = footprint.map(([u, v]): XYZ => [x + u, y - bevel, z + v]);
  const top = footprint.map(([u, v]): XYZ => [x + u * 0.93, y, z + v * 0.89]);
  const data: number[] = [];
  const colors: number[] = [];
  const shade = 0.69 + random() * 0.31;
  const warm = (random() - 0.38) * 0.23;
  const tri = (a: XYZ, b: XYZ, c: XYZ, shadeFactor: number) => {
    data.push(...a, ...b, ...c);
    const color = [
      Math.min(1, shadeFactor * (1 + warm * 0.55)),
      shadeFactor,
      Math.min(1, shadeFactor * (1 - warm)),
    ];
    colors.push(...color, ...color, ...color);
  };
  const vertex = (arr: XYZ[], i: number) => arr[i] as XYZ;
  for (let i = 1; i < 7; i++) tri(vertex(top, 0), vertex(top, i), vertex(top, i + 1), shade);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const outer = vertex(bottom, i);
    const next = vertex(bottom, j);
    tri(vertex(top, i), outer, next, shade * 0.88);
    tri(vertex(top, i), next, vertex(top, j), shade * 0.88);
    if (skirt && thickness > bevel) {
      const low: XYZ = [outer[0], y - thickness, outer[2]];
      const lowNext: XYZ = [next[0], y - thickness, next[2]];
      tri(outer, low, lowNext, shade * 0.74);
      tri(outer, lowNext, next, shade * 0.74);
    }
  }
  const shape = new BufferGeometry();
  shape.setAttribute("position", new Float32BufferAttribute(data, 3));
  shape.setAttribute("color", new Float32BufferAttribute(colors, 3));
  shape.setAttribute("uv", new Float32BufferAttribute(new Float32Array((data.length / 3) * 2), 2));
  shape.computeVertexNormals();
  return shape;
}

function paving(rig: StaticKitMesh<Slot>, w: number, d: number, seed: number) {
  const random = stoneRandom(seed);
  const rows = Math.round(d / 0.51);
  const rowDepth = d / rows;
  rig.block("dust", [w, 0.103, d], [0, -0.0685, 0], 0);
  const pitch = w / Math.round(w / 0.67);
  let back = -d / 2;
  for (let row = 0; row < rows; row++) {
    const front =
      row === rows - 1 ? d / 2 : -d / 2 + (row + 1) * rowDepth + (random() - 0.5) * 0.13;
    let left = -w / 2;
    const offset = pitch * (row % 2 ? 0.55 : 0.98);
    for (let edge = left + offset; left < w / 2 - 0.00001; edge += pitch) {
      const next = edge > w / 2 - pitch * 0.3 ? w / 2 : edge + (random() - 0.5) * 0.18;
      rig.add(
        "paving",
        flagstone(
          [next - left - 0.018, 0.019, front - back - 0.018],
          [(left + next) / 2, 0, (front + back) / 2],
          random,
          false,
        ),
      );
      left = next;
    }
    back = front;
  }
}

function stairs(
  rig: StaticKitMesh<Slot>,
  w: number,
  h: number,
  d: number,
  steps: number,
  rail: string,
  seed: number,
) {
  const random = stoneRandom(seed + 10);
  const rise = h / steps;
  const run = d / steps;
  for (let i = 0; i < steps; i++) {
    const y = (i + 1) * rise;
    const z = d / 2 - (i + 0.5) * run;
    const thickness = rise * 0.5;
    rig.block("masonry", [w, y - thickness, run], [0, (y - thickness) / 2, z], 0);
    const stones = Math.max(2, Math.round(w / 0.59));
    let left = -w / 2;
    for (let k = 0; k < stones; k++) {
      const right =
        k === stones - 1 ? w / 2 : -w / 2 + (k + 1) * (w / stones) + (random() - 0.5) * 0.15;
      rig.add(
        "tread",
        flagstone([right - left - 0.009, thickness, run], [(left + right) / 2, y, z], random, true),
      );
      left = right;
    }
  }
  if (rail !== "none") {
    const x = (rail === "left" ? -1 : 1) * (w / 2 + 0.16);
    const profile: XY[] = [
      [-d / 2, 0],
      [-d / 2, 0.47],
      [d / 2, h + 0.26],
      [d / 2, 0],
    ];
    rig.add(
      "masonry",
      polygon(profile, 0.32)
        .rotateY(Math.PI / 2)
        .translate(x, 0, 0),
    );
    rig.add(
      "sandstone",
      polygon(
        [
          [-d / 2, 0.45],
          [-d / 2, 0.54],
          [d / 2, h + 0.33],
          [d / 2, h + 0.24],
        ],
        0.36,
      )
        .rotateY(Math.PI / 2)
        .translate(x, 0, 0),
    );
  }
}

const crateFrame = 0.106;

function timber(size: XYZ): BoxGeometry {
  const shape = new BoxGeometry(...size);
  const grain = size.indexOf(Math.max(...size));
  const pos = shape.getAttribute("position");
  const normal = shape.getAttribute("normal");
  const uv = shape.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) {
    const axes = [0, 1, 2].filter((axis) => normal.getComponent(i, axis) === 0);
    const along = axes.includes(grain) ? grain : (axes[0] as number);
    const across = axes.find((axis) => axis !== along) as number;
    uv.setXY(i, pos.getComponent(i, along) / 1.45, pos.getComponent(i, across) / 0.9);
  }
  return shape;
}

function crateFace(
  rig: StaticKitMesh<Slot>,
  span: number,
  h: number,
  sideDepth: number,
  rotation: number,
  face: number,
) {
  const frame = crateFrame;
  const z = face * (sideDepth / 2 - frame);
  const clear = span - 2 * frame;
  const boardCount = Math.round(span / 0.18);
  const boardWidth = clear / boardCount;
  const panel = (size: XYZ, center: XYZ, tilt = 0) => {
    rig.add(
      "wood",
      timber(size)
        .rotateZ(tilt)
        .translate(...center)
        .rotateY(rotation),
    );
  };
  for (let i = 0; i < boardCount; i++) {
    panel([boardWidth - 0.005, h - frame, 0.045], [(i + 0.5) * boardWidth - clear / 2, h / 2, z]);
  }
  for (const y of [frame / 2, h - frame / 2]) {
    panel([clear, frame, frame], [0, y, z + (face * frame) / 2]);
    for (const x of [frame - span / 2 + 0.05, span / 2 - frame - 0.05]) {
      rig.add(
        "iron",
        new BoxGeometry(0.014, 0.014, 0.008)
          .rotateZ(Math.PI / 4)
          .translate(x, y, (sideDepth * face) / 2)
          .rotateY(rotation),
      );
    }
  }
  const rise = h - 2 * frame - 0.065;
  const run = clear - 0.065;
  panel(
    [Math.hypot(run, rise), frame * 0.8, 0.066],
    [0, h / 2, z + face * 0.056],
    face * Math.atan2(rise, run),
  );
}

function crate(rig: StaticKitMesh<Slot>, w: number, h: number, d: number) {
  const frame = crateFrame;
  for (const [span, sideDepth, rotation] of [
    [w, d, 0],
    [d, w, Math.PI / 2],
  ] as const) {
    for (const face of [-1, 1]) crateFace(rig, span, h, sideDepth, rotation, face);
  }
  for (const x of [-(w - frame) / 2, (w - frame) / 2]) {
    for (const z of [-(d - frame) / 2, (d - frame) / 2]) {
      rig.add("wood", timber([frame, h, frame]).translate(x, h / 2, z));
    }
  }
  const boards = Math.round(w / 0.19);
  const pitch = (w - 2 * frame) / boards;
  for (let i = 0; i < boards; i++) {
    const x = (i + 0.5) * pitch - (w - 2 * frame) / 2;
    for (const y of [0.028, h - 0.028]) {
      rig.add("wood", timber([pitch - 0.006, 0.056, d - 2 * frame]).translate(x, y, 0));
    }
  }
}

function eaves(rig: StaticKitMesh<Slot>, w: number, d: number) {
  const brackets = Math.max(4, Math.round(w / 0.67));
  for (let i = 0; i < brackets; i++) {
    const x = ((i + 0.5) * w) / brackets - w / 2;
    rig.add("wood", timber([0.15, 0.18, d]).translate(x, 0.09, d / 2));
    rig.add(
      "wood",
      timber([0.11, Math.hypot(d * 0.59, 0.43), 0.13])
        .rotateX(Math.atan2(d * 0.59, 0.43))
        .translate(x, -0.16, d * 0.32),
    );
  }
  rig.add("wood", timber([w, 0.095, 0.145]).translate(0, 0.13, d - 0.07));
  rig.block("sandstone", [w, 0.14, d], [0, 0.22, d / 2], 0.023);
}

const surfacePeriod: Partial<Record<Slot, number>> = {
  sandstone: 1,
  paving: 1.28,
  tread: 0.96,
  dust: 1.44,
};

function mapMasonry(geometry: BufferGeometry, period: number, offset: number) {
  const pos = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  for (let face = 0; face < uv.count; face += 3) {
    const nx = Math.abs(normals.getX(face));
    const ny = Math.abs(normals.getY(face));
    const nz = Math.abs(normals.getZ(face));
    const top = ny >= nx && ny >= nz;
    const side = nx > nz && !top;
    for (let i = face; i < face + 3; i++) {
      const u = side ? pos.getZ(i) : pos.getX(i);
      const v = top ? -pos.getZ(i) : pos.getY(i);
      uv.setXY(i, u / period + offset, v / period + offset);
    }
  }
}

function mapSurfaces(group: Group, seed: number, module: Module) {
  const offset = seed === 1 ? 0 : (Math.imul(seed, 2654435761) >>> 0) / 0x100000000;
  group.traverse((node) => {
    if (!("geometry" in node) || node.name === "iron") return;
    const { geometry, name } = node as { geometry: BufferGeometry; name: string };
    if (name === "wood" || (module === "dome" && name === "plaster")) {
      const repeats = name === "wood" ? 1 : 4;
      const uv = geometry.getAttribute("uv");
      for (let i = 0; i < uv.count; i++)
        uv.setXY(i, uv.getX(i) * repeats + offset, uv.getY(i) + offset);
    } else {
      mapMasonry(geometry, surfacePeriod[name as Slot] ?? 2, offset);
    }
  });
}

function anchor(group: Group, name: string, p: XYZ, yaw = 0) {
  const node = new Object3D();
  node.name = name;
  node.position.set(...p);
  node.rotation.y = yaw;
  group.add(node);
}

export async function buildCourtyard(
  module: Exclude<Module, "palm">,
  {
    width: w = 0,
    height: h = 0,
    depth: d = 0,
    opening = 0,
    steps = 0,
  }: Partial<Record<Dimension, number>>,
  options: IBakeDesertCourtyardOptions,
) {
  const dims = { width: w, height: h, depth: d, opening };
  const solidReference = options.finish === "solid";
  if (includesId(fortificationIds, module)) return buildFortification(module, dims, solidReference);
  if (includesId(waterworkIds, module)) return buildWaterwork(module, dims, solidReference);
  if (includesId(gardenPropIds, module))
    return buildGardenProp(module, dims, solidReference, options.accent, options.mark);
  if (isMarketProp(module))
    return buildMarketProp(
      module,
      w,
      h,
      d,
      options.finish === "solid",
      options.accent,
      options.filled,
    );
  const rig = new StaticKitMesh<Slot>();
  const stone: Stone[] = [];
  switch (module) {
    case "wall":
    case "arch":
    case "window":
      bayMesh(rig, w, h, d, module, opening);
      stone.push("plaster", "masonry", "sandstone");
      break;
    case "parapet":
      parapet(rig, w, h, d);
      stone.push("masonry", "sandstone");
      break;
    case "eaves":
      eaves(rig, w, d);
      stone.push("sandstone");
      break;
    case "dome":
      dome(rig, w, h);
      stone.push("plaster", "masonry", "sandstone");
      break;
    case "stairs":
      stairs(rig, w, h, d, steps, options.rail ?? "left", options.seed ?? 1);
      stone.push("masonry", "sandstone", "tread");
      break;
    case "paving":
      paving(rig, w, d, options.seed ?? 1);
      stone.push("paving", "dust");
      break;
    case "yard":
      rig.block("dust", [w, 0.12, d], [0, -0.06, 0], 0);
      stone.push("dust");
      break;
    case "crate":
      crate(rig, w, h, d);
      break;
  }
  const materials = {} as Record<Slot, MeshStandardMaterial>;
  const solid = options.finish === "solid";
  await Promise.all(
    stone.map(async (slot) => {
      materials[slot] = solid
        ? new MeshStandardMaterial({
            name: slot,
            color: options.stoneTint ?? solidTones[slot],
            roughness: 0.88,
            vertexColors: slot === "paving" || slot === "tread",
          })
        : await scanMaterial(slot, options.stoneTint);
    }),
  );
  if (module === "crate" || module === "eaves") {
    const { maps } = await resolveWoodFinish(solid ? "solid" : "rough-wood");
    materials.wood = new MeshStandardMaterial({
      name: "wood",
      color: solid ? "#725037" : tones.wood,
      roughness: 0.86,
      map: maps?.color,
      normalMap: maps?.normal,
    });
  }
  materials.iron = new MeshStandardMaterial({
    name: "iron",
    color: tones.iron,
    roughness: 0.7,
    metalness: 0.52,
  });
  const group = rig.finish(`${courtyardId}-${module}`, materials);
  mapSurfaces(group, options.seed ?? 1, module);

  addSockets(group, module, w, h, d);
  return group;
}

function addSockets(group: Group, module: Module, w: number, h: number, d: number) {
  if (module === "eaves") anchor(group, "mount-back", [0, 0, 0], Math.PI);
  if (
    module === "wall" ||
    module === "arch" ||
    module === "window" ||
    module === "parapet" ||
    module === "paving" ||
    module === "yard"
  ) {
    anchor(group, "snap-left", [-w / 2, 0, 0], -Math.PI / 2);
    anchor(group, "snap-right", [w / 2, 0, 0], Math.PI / 2);
  }
  if (module === "paving" || module === "yard" || module === "stairs" || module === "arch") {
    anchor(group, "snap-front", [0, 0, d / 2]);
    anchor(group, "snap-back", [0, module === "stairs" ? h : 0, -d / 2], Math.PI);
  }
  if (module === "crate" || module === "wall" || module === "arch" || module === "window") {
    anchor(group, "snap-top", [0, h, 0]);
  }
}
