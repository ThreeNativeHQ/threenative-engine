import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DoubleSide,
  FrontSide,
  Group,
  type InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type MeshStandardMaterialParameters,
  type Object3D,
  PerspectiveCamera,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  HASH_GLSL,
  type IGround,
  type IGroundSurface,
  type IGroundSurfaceOptions,
  type IGroundTextures,
  createLitter,
  createStoneField,
  createSurfaces,
  getSurface,
  groundPresets,
  growthModes,
  readRecipe,
  setLitterRange,
  surfaceNames,
  swellNoise,
  toLayer,
} from "../vendor/groundsjs/bake-api.js";
import { type IGroundMaps, REPEAT_MARGIN, evenGround, repeatGround } from "./ground-repeat.js";
import {
  GROUND_RECORD,
  GROUND_REPLAY,
  GROUND_SCAN,
  type IGroundPort,
  type IGroundProgram,
  type IGroundSampler,
  compileGround,
} from "./ground-shader.js";
import { type IStaticKitMaterialOptions, staticKitTexture } from "./static-kit-materials.js";
import { setKitMaterialSlot } from "./static-kit-mesh.js";

export const GROUNDS_REVISION = "eee4dfd0efb38089d8eda4dfe4fd87df71a79129";

export const groundKind = "ground";

/**
 * Loose material a bake lays over any ground: leaves, needles, chips, straw, driftwood or petals.
 * The donor's `roots` and `ivy` beds are left out: each stands a 6 m tree trunk of about 400 000
 * triangles on the tile.
 */
export const groundLitter = {
  autumn: "Autumn leaves",
  crossing: "Roots across a path",
  drift: "Driftwood",
  mulch: "Leaf mulch",
  needles: "Needles and cones",
  verge: "Straw",
  wall: "Petals by a wall",
} as const;
export type GroundLitter = keyof typeof groundLitter;

export type GroundGrowth =
  | "carpet"
  | "cups"
  | "dry"
  | "film"
  | "gold"
  | "joints"
  | "lava"
  | "mint"
  | "round"
  | "rust";

/** The kinds of moss, lichen and crust a bake can grow. */
export const groundGrowths = [...growthModes].sort() as readonly GroundGrowth[];

/** The weather amounts a bake takes, each 0 to 1. */
export const groundWeatherKeys = [
  "age",
  "algae",
  "drainage",
  "frost",
  "ice",
  "litter",
  "moisture",
  "moss",
  "mud",
  "puddles",
  "sand",
  "shade",
  "snow",
  "soil",
  "weeds",
] as const;
export type GroundWeatherKey = (typeof groundWeatherKeys)[number];

/** Material slots a ground can carry. A bake lists the ones it made in `materialSlots`. */
export type GroundMaterialSlot =
  | "ground"
  | "fragments"
  | "grass"
  | "litter"
  | "metal"
  | "moss"
  | "stones"
  | "water";

export interface IGroundElement {
  readonly id: string;
  readonly name: string;
  /**
   * A single surface, a finished ground that blends surfaces with weather, tracks and water, or
   * stones set one by one.
   */
  readonly type: "surface" | "preset" | "stones";
  readonly category: string;
  /** What a foot meets, for footstep sounds and physics. */
  readonly step: { readonly kind: string; readonly material: string; readonly hard: boolean };
  /** Whether `wear` shows on it without weather. */
  readonly wears: boolean;
  /** Whether `wetness` shows on it. Loose gravel drains, and `rainy-cobbles` is soaked already. */
  readonly wets: boolean;
}

export interface IBakeGroundOptions extends IStaticKitMaterialOptions<GroundMaterialSlot> {
  /** An id from `environmentElements({ kind: "ground" })`, such as "cobbles" or "rainy-cobbles". */
  readonly ground: string;
  /** Folder that receives one GLB per level of detail. */
  readonly out: string;
  /** Tile width and depth in metres, 0.5 to 12. Default 4 by 4, or the preset's own. */
  readonly size?: readonly [number, number];
  /** Where on the endless pattern the tile sits, in metres. Tiles one `size` apart continue each other. */
  readonly offset?: readonly [number, number];
  readonly lods?: readonly number[];
  /** Texels along the longer side at LOD 0, 128 to 2048. Default 1024; each further LOD halves it. */
  readonly resolution?: number;
  /** Placement of litter and growth. The pattern itself and its puddles move with `offset`. */
  readonly seed?: number;
  /** Rain on the ground, 0 to 1. */
  readonly wetness?: number;
  /** Footfall and wheels, 0 to 1. */
  readonly wear?: number;
  /** Pattern scale of a single surface, 0.25 to 4. */
  readonly scale?: number;
  /** Pattern rotation of a single surface in degrees. */
  readonly angle?: number;
  /** Moss, moisture, litter, mud, snow and the rest, 0 to 1; merged over the ground's own weather. */
  readonly weather?: Readonly<Partial<Record<GroundWeatherKey, number>>>;
  /** The kind of moss or lichen. Needs `weather.moss` or `weather.algae`. */
  readonly growth?: GroundGrowth;
  /** A bed of loose pieces on top. */
  readonly litter?: GroundLitter;
  /** Share of pieces and blades kept at LOD 0, 0 to 1. Default: what fits 60 000 triangles. */
  readonly dressing?: number;
}

const DRESSING_TRIANGLES = 60_000;
const SMALL_PART = 1_000;
const WORN_TEXELS = 2;
/** Share of the LOD 0 dressing each level keeps; far away the texture carries the ground alone. */
const LOD_DRESSING = [1, 0.3, 0] as const;
const LOD_CELLS = [128, 48, 16] as const;
/** The donor's detail fades with distance. The bake looks straight down from a standing eye. */
const EYE = 1.6;

const kebab = (id: string) => id.replace(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`);
const titleCase = (id: string) =>
  kebab(id)
    .replaceAll("-", " ")
    .replace(/^./u, (c) => c.toUpperCase());

/** A donor layer names a registered surface or carries one of its own. */
const layerSurface = (layer: string | Readonly<Record<string, unknown>>): IGroundSurface => {
  const surface = typeof layer === "string" ? layer : (layer.surface ?? layer);
  return typeof surface === "string" ? getSurface(surface) : (surface as IGroundSurface);
};

/** Stones set one by one into a bed, by the donor's pattern name. */
const stoneFields = {
  crazy: "Crazy paving",
  fan: "Fan setts",
  lanes: "Stone lane with wheel ruts",
  river: "River stones",
  rows: "Old setts in rows",
  segment: "Segmental arc setts",
  walk: "Stone footway",
  yellow: "Yellow brick carriageway",
} as const;
const FAMILIES: Readonly<Record<string, string>> = {
  living: "Living ground",
  loose: "Loose ground",
  metal: "Metal floors",
  paved: "Paving",
  wood: "Wood floors",
};

interface IGroundEntry extends IGroundElement {
  /** The donor's own name for it. */
  readonly donor: string;
}

let entries: readonly IGroundEntry[] | undefined;
function groundEntries(): readonly IGroundEntry[] {
  const row = (
    donor: string,
    name: string,
    type: IGroundElement["type"],
    surface: IGroundSurface,
    { camp, layers = [donor], weather = HOME_WEATHER[donor], wetness }: IGroundSurfaceOptions = {},
  ) => ({
    id: type === "stones" ? `stones-${donor}` : kebab(donor),
    donor,
    name,
    type,
    category:
      type === "surface"
        ? (FAMILIES[surface.family] ?? surface.family)
        : type === "stones"
          ? "Laid stones"
          : "Finished grounds",
    step: surface.step,
    wears:
      type === "stones" ||
      Boolean(camp ?? weather) ||
      layers.some((layer) =>
        /gWear/u.test(`${layerSurface(layer).pars}${layerSurface(layer).glsl}`),
      ),
    wets: wetness === undefined && !/s\.wets ?= ?0\. ?;/u.test(surface.glsl),
  });
  entries ??= [
    ...surfaceNames().map((id) => row(id, getSurface(id).title, "surface", getSurface(id))),
    ...Object.entries(groundPresets).map(([id, preset]) =>
      row(id, titleCase(id), "preset", layerSurface(preset.layers?.[0] ?? ""), preset),
    ),
    ...Object.entries(stoneFields).map(([id, name]) =>
      row(id, name, "stones", getSurface("cobbles")),
    ),
  ];
  return entries;
}

/** Every ground a bake can lay: 58 surfaces, 14 finished presets and 8 fields of laid stones. */
export const groundModules = (): readonly IGroundElement[] =>
  groundEntries().map(({ donor: _, ...element }) => element);

const placesOf = (places: Readonly<Record<string, string>>): Record<string, string[]> => {
  const biomes: Record<string, string[]> = {};
  for (const [biome, ids] of Object.entries(places))
    for (const id of ids.split(" ")) biomes[id] = [...(biomes[id] ?? []), biome];
  return biomes;
};
/** The natural grounds each biome of `environmentBiomes()` can have underfoot. Floors have none. */
export const groundBiomes = placesOf({
  forest: "forest-floor forest-track autumn-track leaf-mud camp-ground",
  hills: "lawn tilth ploughed sown field-road meadow-track tractor-track rut-pools churned-loam",
  coastal: "sand pebbles dune-trail washed-silt stones-river",
  alpine: "snow slate-scree gravel stones-river",
  desert:
    "desert sand dune-trail wind-crust clay-rills cracked-clay dry-lake salt-pan wadi-gravel honeycomb-rock",
  tundra: "snow slush rutted-ice puddle-ice",
  volcanic: "volcanic lava-rafts lava-heath ash-stripes hot-earth",
  savanna: "rammed-earth cracked-clay drying-pool dry-lake",
  tropical: "sand iron-mud rain-pits leaf-mud",
  mediterranean: "vineyard-track gravel rammed-earth field-road",
  wetland: "curled-mud washed-silt churned-loam rut-pools iron-mud",
  garden: "lawn bed garden-path gravel stones-crazy",
});

type GroundWeather = Readonly<Record<string, unknown>>;
/**
 * The weather five surfaces wear when the donor is given none, from its `surfaces.js`. A bake
 * passes it on itself, so that `weather`, `wear` and `seed` add to it.
 */
const HOME_WEATHER: Readonly<Record<string, GroundWeather>> = {
  forestFloor: {
    litter: 1,
    litterBed: 0.84,
    litterMix: [0.54, 0.32, 0.11, 0.03],
    moisture: 0.4,
    shade: 0.8,
    wear: 0.16,
    weeds: 0.085,
  },
  forestTrack: {
    litter: 1,
    litterBed: (x: number) => 0.64 * Math.min(1, Math.abs(Math.abs(x) - 0.69) * 3),
    litterMix: [0.7, 0.21, 0.07, 0.02],
    moisture: 0.4,
    shade: 0.8,
    wear: 0.16,
    weeds: 0,
  },
  roadSlabs: { moss: 0.6, wear: 0.17, weeds: 0.85 },
  volcanic: {
    age: (x: number, z: number) => swellNoise(x * 1.45, z * 1.45, 322) ** 1.5,
    moisture: 0.61,
    moss: 0.52,
    shade: 0.68,
    wear: 0.09,
  },
  wildCobbles: { moisture: 0.52, moss: 0.56, sand: 0.26, shade: 0.58, wear: 0.18, weeds: 0.69 },
};

export interface IGroundRecipe {
  readonly element: IGroundEntry;
  readonly size: readonly [number, number];
  readonly offset: readonly [number, number];
  readonly resolution: number;
  readonly dressing: number | undefined;
  readonly filename: string;
  readonly litter: GroundLitter | undefined;
  readonly seed: number;
  readonly donor: IGroundSurfaceOptions;
}

/** Checks every option and turns it into the donor's own, before anything is generated. */
export function resolveGround(
  options: IBakeGroundOptions,
  nearest: (id: string, ids: string[]) => string[],
): IGroundRecipe {
  const fail = (message: string): never => {
    throw new Error(`bakeGround: ${message}`);
  };
  const { angle, dressing, growth, litter, scale, weather, wear, wetness } = options;
  const { offset = [0, 0], resolution = 1024, seed = 1 } = options;
  const id = String(options.ground).replace(/^ground-/u, "");
  const elements = groundEntries();
  const element =
    elements.find((e) => e.id === id) ??
    fail(
      `unknown ground "${id}". Closest: ${nearest(
        id,
        elements.map((e) => e.id),
      ).join(", ")}. environmentElements({ kind: "ground" }) lists all ${elements.length}.`,
    );
  const within = (name: string, value: number | undefined, min: number, max: number) => {
    if (value !== undefined && !(typeof value === "number" && value >= min && value <= max))
      fail(`${name} must be ${min} to ${max}, got ${value}`);
  };
  const pair = (name: string, value: readonly number[], min: number, max: number) => {
    if (!Array.isArray(value) || value.length !== 2) fail(`${name} must be [x, z] in metres`);
    for (const v of value) within(name, v, min, max);
  };
  const preset = (element.type === "preset" && groundPresets[element.donor]) || {};
  const ownSize = preset.size ?? [4, 4];
  const { size = ownSize } = options;
  pair("size", size, 0.5, 12);
  pair("offset", offset, -1000, 1000);
  within("resolution", resolution, 128, 2048);
  if (!Number.isInteger(resolution)) fail(`resolution must be an integer, got ${resolution}`);
  within("wetness", wetness, 0, 1);
  within("wear", wear, 0, 1);
  within("scale", scale, 0.25, 4);
  within("angle", angle, -360, 360);
  within("dressing", dressing, 0, 1);
  // Only a surface with a worn state reads it, and any weather.
  if (wear !== undefined && !element.wears && !growth && Object.keys(weather ?? {}).length === 0)
    fail(`"${id}" has no worn state, so wear changes nothing on it without weather or growth`);
  if (wetness !== undefined && !element.wets)
    fail(`"${id}" is laid at its own wetness, which a bake cannot change`);
  if (element.type !== "surface" && (scale !== undefined || angle !== undefined))
    fail(`scale and angle belong to a single surface; "${id}" has its own layout`);
  if (element.type === "stones" && (litter !== undefined || offset.some((v) => v !== 0)))
    fail(`litter and offset do not apply to "${id}": its stones are laid around the tile's centre`);
  if (litter !== undefined && !Object.hasOwn(groundLitter, litter))
    fail(`unknown litter "${litter}". Choose ${Object.keys(groundLitter).join(", ")}.`);
  if (growth !== undefined && !groundGrowths.includes(growth))
    fail(`unknown growth "${growth}". Choose ${groundGrowths.join(", ")}.`);
  for (const [key, value] of Object.entries(weather ?? {})) {
    if (!(groundWeatherKeys as readonly string[]).includes(key))
      fail(`unknown weather "${key}". Choose ${groundWeatherKeys.join(", ")}.`);
    within(`weather.${key}`, value, 0, 1);
  }
  const home = element.type === "surface" ? HOME_WEATHER[element.donor] : preset.weather;
  // A chosen bed takes the place of the leaves the forest brings itself.
  const own: Record<string, unknown> = {
    ...home,
    ...(litter && element.type === "surface" && home?.litter ? { litter: 0 } : {}),
    ...weather,
  };
  if (growth) {
    own.growth = growth;
    // A growth with nothing growing shows nothing, so it brings a full cover unless told otherwise.
    if (!own.moss && !own.algae) Object.assign(own, { algae: 0.5, moss: 0.9 }, weather);
  }
  const weathered = Object.keys(own).length > 0;
  const donor: IGroundSurfaceOptions = {
    layers: [
      {
        surface: element.donor,
        ...(scale ? { scale } : {}),
        ...(angle ? { angle: (angle * Math.PI) / 180 } : {}),
      },
    ],
    ...preset,
    size,
    centre: offset,
    quality: "high",
    // Straight up, so no direction of light is baked into the colour.
    sun: new Vector3(0, 1, 0),
    ...(wetness === undefined ? {} : { wetness }),
    ...(wear === undefined ? {} : { wear }),
    ...(weathered
      ? {
          weather: {
            ...own,
            seed: Number(own.seed ?? 0) + seed - 1,
            ...(wear === undefined ? {} : { wear }),
          },
        }
      : {}),
  };
  // Everything that changes the asset names it, so two variants never share a file.
  const identity = {
    size,
    offset,
    resolution,
    wetness,
    wear,
    scale,
    angle,
    weather,
    growth,
    dressing,
  };
  const plain = JSON.stringify({ size: ownSize, offset: [0, 0], resolution: 1024 });
  const text = JSON.stringify(identity);
  const tag =
    text === plain ? "" : `-${createHash("sha256").update(text).digest("hex").slice(0, 8)}`;
  return {
    donor,
    dressing,
    element,
    filename: `ground-${id}-${seed}${litter ? `-${litter}` : ""}${tag}`,
    litter,
    offset,
    resolution,
    seed,
    size,
  };
}

// The donor draws its gravel, cart track and lawn from three maps that its own script generated.
// They are binaries, so they stay out of git: fetched once per process at the pinned revision and
// checked. A file under `scans/kits/` overrides one, as `readKitScan` does for the static kits.
const MAPS = {
  gravel: "e81f8f56aac89db09421534ce9f4aa59737e42229cd29a359346799480b8b9ea",
  "gravel-normal": "29f9aaf13cdff648044a17e76e2d42ded8009a972511a8def74773cb32bc3b34",
  lawn: "45989cfa86ce2db286b836a757027a696d3aba23455ca9f192e625b3a4e9ea6c",
} as const;
let groundMaps: Promise<IGroundTextures> | undefined;

async function readGroundMap(name: keyof typeof MAPS): Promise<Buffer> {
  try {
    return await readFile(new URL(`../scans/kits/groundsjs-${name}.webp`, import.meta.url));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const url = `https://raw.githubusercontent.com/maxliebscher/GroundsJS/${GROUNDS_REVISION}/textures/${name}.webp`;
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`bakeGround: HTTP ${response.status} for ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== MAPS[name]) throw new Error(`bakeGround: ${url} has checksum ${digest}`);
  return bytes;
}

async function loadGroundMaps(): Promise<IGroundTextures> {
  const load = async (name: keyof typeof MAPS, color: boolean): Promise<Texture> => {
    // The donor's loader flips an image, so its first row lands at v = 1.
    const { data, info } = await sharp(await readGroundMap(name))
      .ensureAlpha()
      .flip()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const map = new DataTexture(new Uint8Array(data), info.width, info.height);
    map.wrapS = map.wrapT = RepeatWrapping;
    map.magFilter = LinearFilter;
    map.minFilter = LinearMipmapLinearFilter;
    if (color) map.colorSpace = SRGBColorSpace;
    return map;
  };
  const [gravel, gravelNormal, lawn] = await Promise.all([
    load("gravel", true),
    load("gravel-normal", false),
    load("lawn", true),
  ]);
  return { gravel, gravelNormal, lawn };
}

const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const toSrgb = (v: number) =>
  Math.round(
    255 * (v <= 0.0031308 ? Math.max(0, v) * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055),
  );

function sampler(texture: Texture): IGroundSampler {
  const { data, height, width } = texture.image as {
    data: Uint8Array | Float32Array;
    height: number;
    width: number;
  };
  const channels = data.length / (width * height);
  if (!Number.isInteger(channels) || channels > 4)
    throw new Error(`bakeGround: a donor map has ${channels} channels`);
  const unit = data instanceof Float32Array ? 1 : 1 / 255;
  const color = texture.colorSpace === SRGBColorSpace;
  const first = new Float32Array(width * height * 4);
  for (let i = 0; i < width * height; i++)
    for (let c = 0; c < 4; c++) {
      const v = c < channels ? (data[i * channels + c] as number) : -1;
      first[i * 4 + c] =
        v < 0 && c >= channels ? +(c === 3) : color && c < 3 ? (toLinear[v] as number) : v * unit;
    }
  const levels = [{ data: first, height, width }];
  const mips = texture.minFilter === LinearMipmapLinearFilter;
  for (let from = levels[0]; mips && from && from.width * from.height > 1; from = levels.at(-1)) {
    const [w, h] = [Math.max(1, from.width >> 1), Math.max(1, from.height >> 1)];
    const next = new Float32Array(w * h * 4);
    const { data: source, height: sh, width: sw } = from;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [x1, y1] = [Math.min(sw - 1, 2 * x + 1), Math.min(sh - 1, 2 * y + 1)];
        for (let c = 0; c < 4; c++)
          next[(y * w + x) * 4 + c] =
            ((source[(2 * y * sw + 2 * x) * 4 + c] as number) +
              (source[(2 * y * sw + x1) * 4 + c] as number) +
              (source[(y1 * sw + 2 * x) * 4 + c] as number) +
              (source[(y1 * sw + x1) * 4 + c] as number)) /
            4;
      }
    levels.push({ data: next, height: h, width: w });
  }
  return { levels, repeat: texture.wrapS === RepeatWrapping };
}

// The three.js chunks the donor hooks into. Only their names matter: the bake supplies what a chunk
// would have declared, and keeps the light factors the donor writes after the lighting.
const VERTEX = `#include <common>
void main() {
#include <beginnormal_vertex>
#include <begin_vertex>
#include <project_vertex>
}`;
const FRAGMENT = `#include <common>
void main() {
#include <color_fragment>
#include <alphamap_fragment>
#include <roughnessmap_fragment>
#include <metalnessmap_fragment>
#include <normal_fragment_begin>
#include <normal_fragment_maps>
#include <lights_fragment_end>
#include <aomap_fragment>
#include <opaque_fragment>
}`;
const LIGHTS = ["directDiffuse", "directSpecular", "indirectDiffuse", "indirectSpecular"] as const;
const FRAGMENT_IN: readonly IGroundPort[] = [
  { name: "gWp", type: "vec3" },
  { name: "gState", type: "vec4" },
  { name: "normal", type: "vec3" },
  { name: "cameraPosition", type: "vec3" },
  { name: "vNormal", type: "vec3" },
  { name: "vViewPosition", type: "vec3" },
  { name: "vColor", type: "vec3" },
  { name: "diffuseColor", type: "vec4" },
  { name: "roughnessFactor", type: "float" },
  { name: "metalnessFactor", type: "float" },
  { name: "gl_FrontFacing", type: "bool" },
  { name: "outgoingLight", type: "vec3" },
  ...LIGHTS.map((light) => ({ name: `light_${light}`, type: "vec3" })),
];
const FRAGMENT_OUT: readonly IGroundPort[] = [
  { name: "diffuseColor", type: "vec4" },
  { name: "roughnessFactor", type: "float" },
  { name: "metalnessFactor", type: "float" },
  { name: "normal", type: "vec3" },
  { name: "light_directDiffuse", type: "vec3" },
  { name: "light_indirectDiffuse", type: "vec3" },
];
const width = (type: string) => (type === "float" || type === "bool" ? 1 : Number(type.at(-1)));
const offsets = (ports: readonly IGroundPort[]) => {
  let at = 0;
  const map = new Map<string, number>();
  for (const { name, type } of ports) {
    map.set(name, at);
    at += type === "mat4" ? 16 : width(type);
  }
  return { at: (name: string) => map.get(name) ?? -1, length: at, map };
};
const IN = offsets(FRAGMENT_IN);
const OUT = offsets(FRAGMENT_OUT);
const VIEW_AT = IN.at("vViewPosition");

function uniformValue(value: unknown): readonly number[] | undefined {
  if (typeof value === "number") return [value];
  if (value === null || typeof value !== "object") return undefined;
  if (ArrayBuffer.isView(value)) return Array.from(value as Float32Array);
  const v = value as { toArray?: () => number[] };
  return typeof v.toArray === "function" ? v.toArray() : undefined;
}

interface IStage {
  readonly recipe: ReturnType<typeof readRecipe>;
  readonly uniforms: Map<string, readonly number[]>;
  readonly samplers: Record<string, IGroundSampler>;
}

/**
 * `dryingPool` paints a sun glint and a sky sheen into its colour from the live camera. The engine
 * lights a baked tile with real ones, so these two lines are left out.
 */
const PAINTED_HIGHLIGHTS = [
  "s.colour+=wet*vec3(.39,.28,.18)*(glint+.44*sky*sky);",
  "s.colour+=vec3(.39,.29,.21)*wet*(.16+wrinkle)*gleam*gleam*(1.-cut);",
];

/** Runs the donor's shader hook on the anchors above and reads what it wrote. */
function readStages(
  material: MeshStandardMaterial,
  matrix: Matrix4,
  instanced: boolean,
  maps: Map<Texture, IGroundSampler>,
): { vertex: IStage; fragment: IStage } {
  const shader = {
    fragmentShader: FRAGMENT,
    uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: VERTEX,
  };
  // WebGLRenderer passes itself second, and the donor's litter hook takes a branch on it.
  Reflect.apply(material.onBeforeCompile, material, [shader, true]);
  for (const line of PAINTED_HIGHLIGHTS)
    shader.fragmentShader = shader.fragmentShader.replace(line, "");
  const uniforms = new Map<string, readonly number[]>([
    ["viewMatrix", new Matrix4().toArray()],
    ["modelMatrix", matrix.toArray()],
  ]);
  const samplers: Record<string, IGroundSampler> = {};
  for (const [name, { value }] of Object.entries(shader.uniforms)) {
    if ((value as Texture | null)?.isTexture) {
      const texture = value as Texture;
      let known = maps.get(texture);
      known ??= sampler(texture);
      maps.set(texture, known);
      samplers[name] = known;
    } else {
      const numbers = uniformValue(value);
      if (numbers) uniforms.set(name, numbers);
    }
  }
  const read = (source: string): IStage => {
    let text = source
      .replace(/#include <\w+>/gu, "")
      .replace(/reflectedLight\.(\w+)/gu, "light_$1");
    if (text.indexOf(HASH_GLSL) !== text.lastIndexOf(HASH_GLSL)) text = text.replace(HASH_GLSL, "");
    return {
      recipe: readRecipe(`uniform mat4 viewMatrix, modelMatrix;\n${text}`, {
        NUM_DIR_LIGHTS: 0,
        ...(instanced ? { USE_INSTANCING: 1 } : {}),
      }),
      samplers,
      uniforms,
    };
  };
  return { fragment: read(shader.fragmentShader), vertex: read(shader.vertexShader) };
}

const main = (stage: IStage) =>
  (stage.recipe.functions.get("main") as { body: readonly { op: string }[] }).body;

/** The donor's ground is a height field on a regular grid; everything else stands on it. */
interface IField {
  readonly columns: number;
  readonly rows: number;
  /** x, y, z, normal, state: ten numbers per grid node. */
  readonly nodes: Float32Array;
  readonly flat: boolean;
  /** How far the surface lies below the donor's mesh, zero or less. */
  readonly dip?: (x: number, z: number) => number;
  /** Paint for a plane: all relief goes into the normal map. */
  readonly level?: boolean;
}

/** Weather that fills hollows: the more of it, the flatter the surface. */
const FILLING = ["moss", "mud", "sand", "snow", "soil"] as const;

/**
 * The donor sinks these surfaces in the shader alone. The clods of dug soil are 36 mm high and 12 cm
 * wide, which the grid can hold. The other surfaces are flatter, or their joints are too narrow.
 */
const SUNKEN = new Set(["tilth"]);

function readField(geometry: BufferGeometry): IField {
  const index = geometry.index as BufferAttribute;
  const [position, normal] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
  const state = geometry.getAttribute("groundState");
  const cells = index.count / 6;
  let columns = 1;
  const z = position.getZ(index.getX(0));
  while (columns < cells && Math.abs(position.getZ(index.getX(columns * 6)) - z) < 1e-6) columns++;
  const rows = cells / columns;
  if (!Number.isInteger(rows)) throw new Error("bakeGround: the donor's ground is not a grid");
  const nodes = new Float32Array((columns + 1) * (rows + 1) * 10);
  let [low, high] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= columns; i++) {
      // A quad is (0,0) (0,1) (1,1) (0,0) (1,1) (1,0), so the last cell also names the far corner.
      const k = 6 * (Math.min(j, rows - 1) * columns + Math.min(i, columns - 1));
      const corner = j === rows ? (i === columns ? 2 : 1) : i === columns ? 5 : 0;
      const v = index.getX(k + corner);
      const at = (j * (columns + 1) + i) * 10;
      nodes.set([position.getX(v), position.getY(v), position.getZ(v)], at);
      nodes.set([normal.getX(v), normal.getY(v), normal.getZ(v)], at + 3);
      nodes.set([state.getX(v), state.getY(v), state.getZ(v), state.getW(v)], at + 6);
      low = Math.min(low, position.getY(v));
      high = Math.max(high, position.getY(v));
    }
  return { columns, flat: high - low < 1e-4, nodes, rows };
}

/** All ten node values at u, v in 0 to 1, on the same two triangles per cell as the donor's mesh. */
function sampleField(
  { columns, nodes, rows }: IField,
  u: number,
  v: number,
  out: Float64Array,
): void {
  const [x, y] = [Math.max(0, Math.min(1, u)) * columns, Math.max(0, Math.min(1, v)) * rows];
  const [i, j] = [Math.min(columns - 1, Math.floor(x)), Math.min(rows - 1, Math.floor(y))];
  const [a, b] = [x - i, y - j];
  const near = (j * (columns + 1) + i) * 10;
  const far = near + (columns + 2) * 10;
  const side = a > b ? near + 10 : near + (columns + 1) * 10;
  const [wn, wf, ws] = [1 - Math.max(a, b), Math.min(a, b), Math.abs(a - b)];
  for (let c = 0; c < 10; c++)
    out[c] =
      (nodes[near + c] as number) * wn +
      (nodes[far + c] as number) * wf +
      (nodes[side + c] as number) * ws;
}

const put = (to: Float64Array, at: number, ...values: number[]) => {
  for (let i = 0; i < values.length; i++) to[at + i] = values[i] as number;
};

/** The texels of one tile, written by the ground and then by the stones laid on it. */
class Canvas {
  readonly color: Buffer;
  readonly bump: Buffer;
  readonly surface: Buffer;
  /** The highest thing drawn at each texel, so a buried stone stays buried. */
  readonly high: Float32Array;
  private readonly tangent = new Vector3();
  private readonly bitangent = new Vector3();
  private readonly shaded = new Vector3();

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.high = new Float32Array(width * height);
    [this.color, this.bump, this.surface] = [0, 1, 2].map(() =>
      Buffer.alloc(width * height * 3),
    ) as [Buffer, Buffer, Buffer];
  }

  /** Stores one shader result. `normal` is what the mesh under the texture has at this texel. */
  write(texel: number, out: Float64Array, normal: Vector3): void {
    const at = texel * 3;
    const { bitangent, bump, color, shaded, surface, tangent } = this;
    const unit = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v)));
    const lit = Math.max(0, out[OUT.at("light_directDiffuse")] as number);
    for (let c = 0; c < 3; c++) color[at + c] = toSrgb((out[c] as number) * lit);
    surface[at] = lit > 0 ? unit((out[OUT.at("light_indirectDiffuse")] as number) / lit) : 0;
    surface[at + 1] = unit(out[OUT.at("roughnessFactor")] as number);
    surface[at + 2] = unit(out[OUT.at("metalnessFactor")] as number);
    // glTF: red follows u (+X), green points up the image, which is -Z here.
    tangent.set(1, 0, 0).addScaledVector(normal, -normal.x).normalize();
    bitangent.crossVectors(normal, tangent);
    shaded.fromArray(out, OUT.at("normal")).normalize();
    bump[at] = Math.round(127.5 + 127.5 * shaded.dot(tangent));
    bump[at + 1] = Math.round(127.5 + 127.5 * shaded.dot(bitangent));
    bump[at + 2] = Math.round(127.5 + 127.5 * Math.max(0, shaded.dot(normal)));
  }

  async maps(name: string): Promise<MeshStandardMaterialParameters> {
    const texture = async (pixels: Buffer, isColor: boolean, kind: string) => {
      const raw = { channels: 3, height: this.height, width: this.width } as const;
      const made = await staticKitTexture(
        await sharp(pixels, { raw }).png().toBuffer(),
        isColor,
        `${name} ${kind}`,
      );
      // The first row is the tile's -Z edge, where v is 0, as glTF stores an image.
      made.flipY = false;
      // A piece that leans over the edge must not show the far side of the tile.
      made.wrapS = made.wrapT = ClampToEdgeWrapping;
      return made;
    };
    const [map, normalMap, orm] = await Promise.all([
      texture(this.color, true, "color"),
      texture(this.bump, false, "normal"),
      texture(this.surface, false, "surface"),
    ]);
    return {
      aoMap: orm,
      map,
      metalness: 1,
      metalnessMap: orm,
      normalMap,
      roughness: 1,
      roughnessMap: orm,
    };
  }
}

/**
 * The visible ground: a light grid under textures that hold everything finer than its cells.
 * Fallen leaves are drawn into it too, so the ones a level leaves out still lie there.
 * Stones laid one by one are drawn into the same textures from above. Near ones wear them, and far
 * ones are only the texture.
 */
function paintSurface(
  field: IField,
  stage: IStage,
  material: MeshStandardMaterial,
  recipe: IGroundRecipe,
  lod: number,
  stones: readonly IWornPart[],
  leaves: readonly IPart[],
  maps: Map<Texture, IGroundSampler>,
): { canvas: Canvas; geometry: BufferGeometry; worn: Map<GroundMaterialSlot, BufferGeometry[]> } {
  const { offset, size } = recipe;
  const long = Math.max(...size);
  const flat = field.flat || field.level;
  const cells = flat ? 1 : (LOD_CELLS[lod] as number);
  const [nx, nz] = size.map((s) => (flat ? 1 : Math.max(1, Math.round((cells * s) / long)))) as [
    number,
    number,
  ];
  const count = (nx + 1) * (nz + 1);
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const node = new Float64Array(10);
  for (let j = 0, k = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++, k++) {
      sampleField(field, i / nx, j / nz, node);
      const [x, z] = [(i / nx - 0.5) * size[0], (j / nz - 0.5) * size[1]];
      const dip = field.dip?.(x + offset[0], z + offset[1]) ?? 0;
      position.set([x, field.level ? 0 : (node[1] as number) + dip, z], k * 3);
      uv.set([i / nx, j / nz], k * 2);
    }
  const index: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * (nx + 1) + i;
      index.push(k, k + nx + 1, k + nx + 2, k, k + nx + 2, k + 1);
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute("normal") as BufferAttribute;

  const texels = Math.max(16, recipe.resolution >> lod);
  const [w, h] = size.map((s) => Math.max(1, Math.round((texels * s) / long))) as [number, number];
  const program = compileGround(
    stage.recipe,
    main(stage),
    FRAGMENT_IN,
    FRAGMENT_OUT,
    stage.uniforms,
    stage.samplers,
    w + 1,
  );
  const input = new Float64Array(IN.length);
  const out = new Float64Array(OUT.length);
  const canvas = new Canvas(w, h);
  const normal = new Vector3();
  const weight = (i: number, j: number, c: number, to: Vector3) => {
    const k = j * (nx + 1) + i;
    to.x += normals.getX(k) * c;
    to.y += normals.getY(k) * c;
    to.z += normals.getZ(k) * c;
  };
  /** The exported grid's own normal at u, v. */
  const gridNormal = (u: number, v: number): Vector3 => {
    const [gx, gz] = [Math.min(nx - 1e-6, u * nx), Math.min(nz - 1e-6, v * nz)];
    const [i, j] = [Math.floor(gx), Math.floor(gz)];
    const [a, b] = [gx - i, gz - j];
    normal.set(0, 0, 0);
    weight(i, j, (1 - a) * (1 - b), normal);
    weight(i + 1, j, a * (1 - b), normal);
    weight(i, j + 1, (1 - a) * b, normal);
    weight(i + 1, j + 1, a * b, normal);
    return normal.normalize();
  };
  // One extra column and row before the first give every texel a neighbour for its derivatives.
  for (let row = 0; row <= h; row++)
    for (let column = 0; column <= w; column++) {
      const [u, v] = [(column - 0.5) / w, (row - 0.5) / h];
      sampleField(field, u, v, node);
      const [x, z] = [offset[0] + (u - 0.5) * size[0], offset[1] + (v - 0.5) * size[1]];
      const y = node[1] as number;
      put(input, IN.at("gWp"), x, y, z);
      for (let c = 0; c < 4; c++) input[IN.at("gState") + c] = node[6 + c] as number;
      normal.set(node[3] as number, node[4] as number, node[5] as number).normalize();
      put(input, IN.at("normal"), normal.x, normal.y, normal.z);
      put(input, IN.at("vNormal"), normal.x, normal.y, normal.z);
      put(input, IN.at("cameraPosition"), x, y + EYE, z);
      put(input, VIEW_AT, 0, EYE, 0);
      resetMaterial(input, material, 1, 1, 1);
      program.at(GROUND_SCAN, column, row, 1, 1);
      program.run(input, out);
      if (row === 0 || column === 0) continue;
      const texel = (row - 1) * w + column - 1;
      canvas.high[texel] = y + (field.dip?.(x, z) ?? 0);
      canvas.write(texel, out, gridNormal(u, v));
    }
  const worn = new Map<GroundMaterialSlot, BufferGeometry[]>();
  for (const { part, share } of stones) {
    const reader = readPart(part, maps, field.dip);
    const ids = placed(part.mesh);
    if (share > 0) {
      const kept = Math.max(1, Math.round(ids.length * share));
      const [pieces, chosen] =
        share >= 1
          ? [reader, ids]
          : part.loose
            ? [reader, largestFirst(part.mesh as InstancedMesh, ids).slice(0, kept)]
            : [{ ...reader, corners: largestPieces(reader.corners, reader.position, share) }, ids];
      const shape = drawStones(pieces, canvas, recipe, undefined, chosen);
      // One sheet larger than the limit lies in the texture alone.
      if (shape.index?.count) worn.set(part.slot, [...(worn.get(part.slot) ?? []), shape]);
    }
    // The pieces left out still lie in the texture, on the ground that wears it.
    if (share < 1) drawStones(reader, canvas, recipe, gridNormal, ids).dispose();
  }
  for (const part of leaves) {
    // Every leaf, whatever share the last level kept as geometry.
    if (part.mesh.name === "grounds-litter")
      part.mesh.geometry.setDrawRange(0, Number.POSITIVE_INFINITY);
    drawStones(
      readPart(part, maps, field.dip),
      canvas,
      recipe,
      gridNormal,
      placed(part.mesh),
      true,
    ).dispose();
  }
  return { canvas, geometry, worn };
}

/** The painted ground, and the large pieces that wear the same textures, as meshes. */
async function bakeSurface(
  recipe: IGroundRecipe,
  { canvas, geometry, worn }: ReturnType<typeof paintSurface>,
): Promise<Mesh[]> {
  const maps3 = await canvas.maps(recipe.element.name);
  const wear = (name: GroundMaterialSlot, shape: BufferGeometry): Mesh => {
    const finish = new MeshStandardMaterial({ ...maps3, name: `${recipe.element.name} ${name}` });
    setKitMaterialSlot(finish, name);
    const mesh = new Mesh(shape, finish);
    mesh.name = name;
    return mesh;
  };
  const meshes = [wear("ground", geometry)];
  for (const [slot, shapes] of worn) {
    meshes.push(wear(slot, mergeGeometries(shapes)));
    for (const shape of shapes) shape.dispose();
  }
  return meshes;
}

/** What the three.js chunks before the donor's code would have left in place. */
function resetMaterial(
  input: Float64Array,
  material: MeshStandardMaterial,
  r: number,
  g: number,
  b: number,
): void {
  const { color, metalness, opacity, roughness } = material;
  put(input, IN.at("vColor"), r, g, b);
  put(input, IN.at("diffuseColor"), color.r * r, color.g * g, color.b * b, opacity);
  put(input, IN.at("roughnessFactor"), roughness, metalness, 1, 0, 0, 0);
  for (let i = IN.at("light_directDiffuse"); i < IN.length; i++) input[i] = 1;
}

interface IPart {
  readonly mesh: Mesh;
  readonly slot: GroundMaterialSlot;
  /** Whether each piece is an instance. The others are one mesh of many pieces. */
  readonly loose: boolean;
  /** One mesh of stones set side by side, whose faces are too large for a colour per corner. */
  readonly laid: boolean;
  readonly triangles: number;
}

/** The mean edge of a part's triangles in metres, over a sample of its pieces. */
function meanEdge({ mesh }: IPart): number {
  const { geometry } = mesh;
  const position = geometry.getAttribute("position");
  const { index } = geometry;
  const triangles = Math.floor((index?.count ?? position.count) / 3);
  const ids = placed(mesh);
  const [matrix, world] = [new Matrix4(), new Matrix4()];
  const corners = [new Vector3(), new Vector3(), new Vector3()] as const;
  let [sum, count] = [0, 0];
  for (let i = 0; i < ids.length; i += Math.ceil(ids.length / 40)) {
    if ((mesh as InstancedMesh).isInstancedMesh)
      (mesh as InstancedMesh).getMatrixAt(ids[i] as number, matrix);
    world.multiplyMatrices(mesh.matrixWorld, matrix);
    for (let t = 0; t < triangles; t += Math.ceil(triangles / 400)) {
      corners.forEach((corner, k) => {
        const v = index ? index.getX(t * 3 + k) : t * 3 + k;
        corner.fromBufferAttribute(position, v).applyMatrix4(world);
      });
      sum += corners[0].distanceTo(corners[1]) + corners[1].distanceTo(corners[2]);
      count += 2;
    }
  }
  return sum / Math.max(1, count);
}

const UNPLACED = new Matrix4();
/**
 * The pieces the donor placed. Its own count follows a camera and a frame budget, and a slot it
 * reserved but did not fill still holds the matrix it was made with.
 */
function placed(mesh: Mesh): number[] {
  const { instanceMatrix, isInstancedMesh } = mesh as InstancedMesh;
  const count = isInstancedMesh
    ? instanceMatrix.count
    : (mesh.geometry.getAttribute("root")?.count ?? 1);
  const ids = Array.from({ length: count }, (_, id) => id);
  const matrix = new Matrix4();
  return isInstancedMesh
    ? ids.filter((id) => !matrix.fromArray(instanceMatrix.array, id * 16).equals(UNPLACED))
    : ids;
}
/** The donor's far blade: one triangle with the area of the full one. */
const PLAIN_BLADE = [15, 3] as const;

function slotOf(mesh: Mesh): GroundMaterialSlot {
  const material = mesh.material as MeshStandardMaterial;
  if (material.transparent) return "water";
  for (let node: Object3D | null = mesh; node; node = node.parent) {
    if (/moss/u.test(node.name)) return "moss";
    if (/litter|flotsam|debris/u.test(node.name)) return "litter";
    if (/blades/u.test(node.name)) return "grass";
    if (/stones|clods/u.test(node.name)) return "stones";
    if ((node as { isLOD?: boolean }).isLOD) return "litter";
  }
  return material.metalness > 0.5 ? "metal" : "fragments";
}

function collectParts(ground: IGround, far: boolean, stones: boolean): IPart[] {
  const parts: IPart[] = [];
  const visit = (node: Object3D): void => {
    const levels = (node as { levels?: readonly { object: Object3D }[] }).levels;
    if (levels) {
      const level = levels[far ? levels.length - 1 : 0];
      if (level) visit(level.object);
      return;
    }
    const mesh = node as Mesh;
    if (mesh.isMesh && mesh !== ground.mesh) {
      const { geometry } = mesh;
      const loose =
        (mesh as InstancedMesh).isInstancedMesh === true ||
        geometry.hasAttribute("root") ||
        mesh.name === "grounds-litter";
      if (geometry.getAttribute("root")) geometry.setDrawRange(...PLAIN_BLADE);
      else if (loose) geometry.setDrawRange(0, Number.POSITIVE_INFINITY);
      const vertices = geometry.index?.count ?? geometry.getAttribute("position").count;
      const sides = geometry.hasAttribute("root") ? 2 : 1;
      const triangles =
        (Math.min(geometry.drawRange.count, vertices) / 3) * placed(mesh).length * sides;
      if (triangles > 0) {
        const { side } = mesh.material as MeshStandardMaterial;
        // Fallen leaves are the two-sided mesh among the stones.
        const leaves = stones && !loose && side === DoubleSide;
        const laid = stones && !loose && !leaves && geometry.hasAttribute("color");
        const slot = leaves ? "litter" : laid ? "stones" : slotOf(mesh);
        parts.push({ laid, loose, mesh, slot, triangles });
      }
    }
    for (const child of node.children) visit(child);
  };
  ground.group.updateMatrixWorld(true);
  visit(ground.group);
  return parts;
}

interface IBucket {
  readonly position: number[];
  readonly normal: number[];
  readonly color: number[];
  readonly index: number[];
  roughness: number;
  metalness: number;
  double: boolean;
  runs: number;
}

function largestFirst(mesh: InstancedMesh, ids: readonly number[]): number[] {
  const matrix = new Matrix4();
  const volume = new Map(
    ids.map((id) => [
      id,
      Math.abs(matrix.fromArray(mesh.instanceMatrix.array, id * 16).determinant()),
    ]),
  );
  return [...ids].sort((a, b) => (volume.get(b) as number) - (volume.get(a) as number) || a - b);
}

/** The corners of a mesh's largest separate pieces, about `share` of its triangles. */
function largestPieces(
  corners: readonly number[],
  position: BufferAttribute,
  share: number,
): number[] {
  const parent = new Map<string, string>();
  const root = (key: string): string => {
    let at = key;
    for (let up = parent.get(at); up !== undefined && up !== at; up = parent.get(at)) at = up;
    parent.set(key, at);
    return at;
  };
  const keys = corners.map((v) =>
    [position.getX(v), position.getY(v), position.getZ(v)].map((c) => Math.round(c * 1e5)).join(),
  );
  for (let t = 0; t + 2 < corners.length; t += 3) {
    const first = root(keys[t] as string);
    parent.set(first, first);
    for (const k of [1, 2]) parent.set(root(keys[t + k] as string), first);
  }
  const pieces = new Map<string, { box: Box3; corners: number[] }>();
  const point = new Vector3();
  corners.forEach((v, i) => {
    const key = root(keys[i] as string);
    const piece = pieces.get(key) ?? { box: new Box3(), corners: [] };
    pieces.set(key, piece);
    piece.box.expandByPoint(point.fromBufferAttribute(position, v));
    piece.corners.push(v);
  });
  const size = (box: Box3) => box.min.distanceTo(box.max);
  const kept: number[] = [];
  for (const piece of [...pieces.values()].sort((a, b) => size(b.box) - size(a.box))) {
    if (kept.length + piece.corners.length > corners.length * share) continue;
    kept.push(...piece.corners);
  }
  return kept;
}

/** A part whose pieces wear the tile's texture, and the share of them kept as geometry. */
interface IWornPart {
  readonly part: IPart;
  readonly share: number;
}

interface IPartReader {
  /** Corner numbers to draw, three per triangle, without an instance applied. */
  readonly corners: readonly number[];
  readonly position: BufferAttribute;
  /** Fills `to` with everything the fragment shader reads at one corner of one instance. */
  corner(v: number, instance: number, eye: number, to: Float64Array): void;
  /** Where the last `corner` call left the vertex, in the donor's world. */
  readonly point: Vector3;
  readonly normal: Vector3;
  readonly shade: IGroundProgram;
  readonly inputs: ReturnType<typeof offsets>;
}

/** Compiles a part's own shaders and reads its corners through them. */
function readPart(
  { mesh, slot }: IPart,
  maps: Map<Texture, IGroundSampler>,
  dip?: IField["dip"],
): IPartReader {
  const material = mesh.material as MeshStandardMaterial;
  const instanced = (mesh as InstancedMesh).isInstancedMesh === true;
  let geometry: BufferGeometry = mesh.geometry;
  const { count: range, start } = geometry.drawRange;
  if (material.flatShading) {
    geometry = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    geometry.computeVertexNormals();
  }
  const { fragment, vertex } = readStages(material, mesh.matrixWorld, instanced, maps);
  const attributes = vertex.recipe.globals.filter((g) => g.storage === "attribute");
  const varyings = vertex.recipe.globals.filter((g) => g.storage === "varying");
  const has = (list: readonly IGroundPort[], name: string) =>
    list.some((port) => port.name === name);
  const vertexIn: IGroundPort[] = [
    { name: "position", type: "vec3" },
    { name: "normal", type: "vec3" },
    { name: "uv", type: "vec2" },
    { name: "transformed", type: "vec3" },
    { name: "objectNormal", type: "vec3" },
    { name: "cameraPosition", type: "vec3" },
    { name: "instanceMatrix", type: "mat4" },
  ];
  for (const { name, type } of attributes) if (!has(vertexIn, name)) vertexIn.push({ name, type });
  const vertexOut: IGroundPort[] = [
    { name: "transformed", type: "vec3" },
    { name: "objectNormal", type: "vec3" },
    ...varyings.map(({ name, type }) => ({ name, type })),
  ];
  const fragmentIn = [
    ...FRAGMENT_IN,
    ...varyings
      .filter(({ name }) => !has(FRAGMENT_IN, name))
      .map(({ name, type }) => ({ name, type })),
  ];
  const [VI, VO, FI] = [offsets(vertexIn), offsets(vertexOut), offsets(fragmentIn)];
  const place = compileGround(
    vertex.recipe,
    main(vertex),
    vertexIn,
    vertexOut,
    vertex.uniforms,
    vertex.samplers,
    1,
  );
  const shade: IGroundProgram = compileGround(
    fragment.recipe,
    main(fragment),
    fragmentIn,
    FRAGMENT_OUT,
    fragment.uniforms,
    fragment.samplers,
    3,
  );
  const names = [...VI.map.keys()].filter((name) => geometry.getAttribute(name));
  const readers = names.map((name) => {
    const attribute = geometry.getAttribute(name) as BufferAttribute;
    const perInstance = (attribute as { isInstancedBufferAttribute?: boolean })
      .isInstancedBufferAttribute;
    return { at: VI.at(name), attribute, perInstance, size: attribute.itemSize };
  });
  const roots = geometry.getAttribute("root") as BufferAttribute | undefined;
  const colors = geometry.getAttribute("color") as BufferAttribute | undefined;
  const tints = (mesh as InstancedMesh).instanceColor;
  const index = geometry.index;
  const end = Math.min(start + range, index?.count ?? geometry.getAttribute("position").count);
  const corners: number[] = [];
  for (let k = start; k < end; k++) corners.push(index ? index.getX(k) : k);
  const [vin, vout] = [new Float64Array(VI.length), new Float64Array(VO.length + 1)];
  const [matrix, world, normalMatrix] = [new Matrix4(), new Matrix4(), new Matrix3()];
  const [point, normal, tint] = [new Vector3(), new Vector3(), new Color(1, 1, 1)];
  const origin = new Vector3();
  const varyingAt = varyings.map(({ name, type }) => ({
    from: VO.at(name),
    n: width(type),
    to: FI.at(name),
  }));
  return {
    corners,
    position: geometry.getAttribute("position") as BufferAttribute,
    inputs: FI,
    normal,
    point,
    shade,
    corner(v, id, eye, to) {
      if (instanced) (mesh as InstancedMesh).getMatrixAt(id, matrix);
      world.multiplyMatrices(mesh.matrixWorld, matrix);
      normalMatrix.getNormalMatrix(world);
      if (instanced && tints) tint.fromBufferAttribute(tints as BufferAttribute, id);
      vin.fill(0);
      for (const { at, attribute, perInstance, size } of readers)
        for (let c = 0; c < size; c++)
          vin[at + c] = attribute.getComponent(perInstance ? id : v, c);
      for (let c = 0; c < 3; c++) {
        vin[VI.at("transformed") + c] = vin[VI.at("position") + c] as number;
        vin[VI.at("objectNormal") + c] = vin[VI.at("normal") + c] as number;
      }
      vin.set(matrix.elements, VI.at("instanceMatrix"));
      if (roots) point.set(roots.getX(id), roots.getY(id), roots.getZ(id));
      else point.fromArray(vin, VI.at("position")).applyMatrix4(world);
      put(vin, VI.at("cameraPosition"), point.x, point.y + eye, point.z);
      place.run(vin, vout);
      if (instanced) origin.setFromMatrixPosition(world);
      else origin.copy(point);
      point.fromArray(vout, 0).applyMatrix4(world);
      // A piece goes down with the ground under it. Water stays level.
      if (dip && slot !== "water") point.y += dip(origin.x, origin.z);
      normal.fromArray(vout, 3).applyMatrix3(normalMatrix).normalize();
      put(to, FI.at("gWp"), point.x, point.y, point.z, 0, 0, 0, 0);
      put(to, FI.at("normal"), normal.x, normal.y, normal.z);
      put(to, FI.at("vNormal"), normal.x, normal.y, normal.z);
      put(to, FI.at("cameraPosition"), point.x, point.y + EYE, point.z);
      put(to, FI.at("vViewPosition"), 0, EYE, 0);
      const c =
        material.vertexColors && colors
          ? [colors.getX(v), colors.getY(v), colors.getZ(v)]
          : [1, 1, 1];
      resetMaterial(
        to,
        material,
        (c[0] as number) * tint.r,
        (c[1] as number) * tint.g,
        (c[2] as number) * tint.b,
      );
      for (const { from, n: size, to: at } of varyingAt)
        for (let k = 0; k < size; k++) to[at + k] = vout[from + k] as number;
    },
  };
}

/** Expands a part's instances and evaluates its shader at every corner, into one vertex-coloured bucket. */
function bakePart(
  part: IPart,
  share: number,
  bucket: IBucket,
  recipe: IGroundRecipe,
  maps: Map<Texture, IGroundSampler>,
  dip?: IField["dip"],
): void {
  const { mesh, slot } = part;
  const { geometry } = mesh;
  const material = mesh.material as MeshStandardMaterial;
  // The range is set from the whole mesh each time, because the next level reads the same donor.
  if (mesh.name === "grounds-litter")
    setLitterRange(
      geometry,
      Math.floor(share * (geometry.index ?? geometry.getAttribute("position")).count),
    );
  const reader = readPart(part, maps, dip);
  const { corner, inputs, normal, point, shade } = reader;
  const corners =
    part.loose || share === 1
      ? reader.corners
      : largestPieces(reader.corners, reader.position, share);
  const all = placed(mesh);
  const kept = Math.max(1, Math.round(all.length * share));
  // Fewer blades grow wider: the donor thins them with distance, so the eye moves back to match.
  const eye =
    geometry.hasAttribute("root") && share < 0.98
      ? 1.6 + 2.6 * (1 / Math.max(0.03, share) - 1) ** (1 / 1.75)
      : EYE;
  const fin = [0, 1, 2].map(() => new Float64Array(inputs.length));
  const fout = new Float64Array(OUT.length);
  let [rough, metal, runs] = [0, 0, 0];
  // A share of stones keeps the largest: the texture already shows the crumbs. Other lists are shuffled.
  const order =
    slot === "stones" && kept < all.length ? largestFirst(mesh as InstancedMesh, all) : all;
  for (const id of order.slice(0, kept)) {
    const known = new Map<number, number>();
    const sums = new Map<number, Float64Array>();
    for (let t = 0; t + 2 < corners.length; t += 3) {
      const ids = corners.slice(t, t + 3);
      ids.forEach((v, k) => {
        corner(v, id, eye, fin[k] as Float64Array);
        if (known.has(v)) return;
        known.set(v, bucket.position.length / 3);
        bucket.position.push(point.x - recipe.offset[0], point.y, point.z - recipe.offset[1]);
        bucket.normal.push(normal.x, normal.y, normal.z);
        bucket.color.push(1, 1, 1, 1);
        sums.set(v, new Float64Array(5));
      });
      if (shade.derivatives)
        for (let k = 0; k < 3; k++) {
          shade.at(GROUND_RECORD, k, 0, 1, 1);
          shade.run(fin[k] as Float64Array, fout);
        }
      ids.forEach((v, k) => {
        // Half a triangle is the footprint of one vertex, so detail finer than the mesh fades out.
        shade.at(GROUND_REPLAY, k, 0, 0.5, 0.5);
        shade.run(fin[k] as Float64Array, fout);
        const sum = sums.get(v) as Float64Array;
        const lit = Math.max(0, fout[OUT.at("light_directDiffuse")] as number);
        for (let c = 0; c < 3; c++) sum[c] = (sum[c] as number) + (fout[c] as number) * lit;
        sum[3] = (sum[3] as number) + (fout[3] as number);
        sum[4] = (sum[4] as number) + 1;
        rough += fout[OUT.at("roughnessFactor")] as number;
        metal += fout[OUT.at("metalnessFactor")] as number;
        runs++;
      });
      const [a, b, c] = ids.map((v) => known.get(v)) as [number, number, number];
      bucket.index.push(a, b, c);
      // The donor lights both sides of a blade by one normal. A double-sided glTF material flips it,
      // which blackens half the lawn, so a blade carries its back as a second triangle.
      if (slot === "grass") bucket.index.push(a, c, b);
    }
    for (const [v, sum] of sums)
      for (let c = 0; c < 4; c++)
        bucket.color[(known.get(v) as number) * 4 + c] = Math.min(
          1,
          Math.max(0, (sum[c] as number) / (sum[4] as number)),
        );
  }
  if (runs === 0) return;
  bucket.runs += runs;
  bucket.roughness += ((rough / runs - bucket.roughness) * runs) / bucket.runs;
  bucket.metalness += ((metal / runs - bucket.metalness) * runs) / bucket.runs;
  bucket.double ||= material.side === DoubleSide;
  if (slot === "water" || slot === "grass") bucket.double = false;
}

/**
 * Draws the `ids` instances of a mesh of stones into the tile's textures from above, and returns it with the
 * coordinates that find each stone there. `flat` gives the normal of the mesh that will wear the
 * texture when the stones themselves are left out. `leaves` also
 * shows the ones that lie face down.
 */
function drawStones(
  { corner, corners, inputs, normal, point, shade }: IPartReader,
  canvas: Canvas,
  { offset, size }: IGroundRecipe,
  flat: ((u: number, v: number) => Vector3) | undefined,
  ids: readonly number[],
  leaves = false,
): BufferGeometry {
  const { height: h, high, width: w } = canvas;
  const read = new Map<number, { index: number; fin: Float64Array }>();
  const [position, normals, uv]: [number[], number[], number[]] = [[], [], []];
  const place = (id: number) => (v: number) => {
    const key = id * 2 ** 24 + v;
    let known = read.get(key);
    if (!known) {
      const fin = new Float64Array(inputs.length);
      corner(v, id, EYE, fin);
      known = { fin, index: read.size };
      read.set(key, known);
      const [x, z] = [point.x - offset[0], point.z - offset[1]];
      position.push(x, point.y, z);
      normals.push(normal.x, normal.y, normal.z);
      uv.push(x / size[0] + 0.5, z / size[1] + 0.5);
    }
    return known.index;
  };
  const index = ids.flatMap((id) => corners.map(place(id)));
  const fins = [...read.values()].map(({ fin }) => fin);
  const px = (i: number) => (uv[i * 2] as number) * w - 0.5;
  const py = (i: number) => (uv[i * 2 + 1] as number) * h - 0.5;
  // The shares of a triangle's corners at a texel; all are positive inside it.
  const shares = (t: number, x: number, y: number, to: number[]): number => {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]] as [number, number, number];
    const [ax, ay, bx, by, cx, cy] = [px(a), py(a), px(b), py(b), px(c), py(c)];
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    to[0] = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area;
    to[1] = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
    to[2] = 1 - (to[0] as number) - (to[1] as number);
    return area;
  };
  const top = new Int32Array(w * h).fill(-1);
  const part = [0, 0, 0];
  for (let t = 0; t < index.length; t += 3) {
    const three = [index[t], index[t + 1], index[t + 2]] as [number, number, number];
    // Facing down, or on edge from above.
    const area = shares(t, 0, 0, part);
    if (area > -1e-9 && !(leaves && area > 1e-9)) continue;
    const [xs, ys] = [three.map(px), three.map(py)];
    for (
      let y = Math.max(0, Math.ceil(Math.min(...ys)));
      y <= Math.min(h - 1, Math.max(...ys));
      y++
    )
      for (
        let x = Math.max(0, Math.ceil(Math.min(...xs)));
        x <= Math.min(w - 1, Math.max(...xs));
        x++
      ) {
        shares(t, x, y, part);
        if (part.some((v) => v < 0)) continue;
        const level = three.reduce(
          (sum, v, k) => sum + (position[v * 3 + 1] as number) * (part[k] as number),
          0,
        );
        // Rounded as it is stored, or a second pass over the same stone would draw it again.
        if (Math.fround(level) <= (high[y * w + x] as number)) continue;
        high[y * w + x] = level;
        top[y * w + x] = t;
      }
  }
  const at = [0, 1, 2].map(() => new Float64Array(inputs.length));
  const out = new Float64Array(OUT.length);
  const [wide, own] = [inputs.at("normal"), new Vector3()];
  for (let texel = 0; texel < top.length; texel++) {
    const t = top[texel] as number;
    if (t < 0) continue;
    const [x, y] = [texel % w, Math.floor(texel / w)];
    const three = [
      fins[index[t] as number],
      fins[index[t + 1] as number],
      fins[index[t + 2] as number],
    ] as [Float64Array, Float64Array, Float64Array];
    // This texel and its two neighbours on the same stone, for the derivatives.
    const sites = shade.derivatives ? 3 : 1;
    for (let k = 0; k < sites; k++) {
      shares(t, x + +(k === 1), y + +(k === 2), part);
      const to = at[k] as Float64Array;
      for (let i = 0; i < to.length; i++)
        to[i] =
          (three[0][i] as number) * (part[0] as number) +
          (three[1][i] as number) * (part[1] as number) +
          (three[2][i] as number) * (part[2] as number);
      own.fromArray(to, wide).normalize();
      if (leaves && own.y < 0) own.negate();
      own.toArray(to, wide);
      if (sites === 1) continue;
      shade.at(GROUND_RECORD, k, 0, 1, 1);
      shade.run(to, out);
    }
    const here = at[0] as Float64Array;
    shade.at(GROUND_REPLAY, 0, 0, 1, 1);
    shade.run(here, out);
    canvas.write(texel, out, flat ? flat((x + 0.5) / w, (y + 0.5) / h) : own.fromArray(here, wide));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(index);
  return geometry;
}

/** Runs the donor's factory for a recipe and reads its height field and ground shader. */
async function openGround(recipe: IGroundRecipe) {
  const { element, litter, seed } = recipe;
  const stones = element.type === "stones";
  const uses = !stones && (recipe.donor.layers ?? []).some((layer) => layerSurface(layer).maps);
  if (uses) {
    groundMaps ??= loadGroundMaps().catch((error: unknown) => {
      groundMaps = undefined;
      throw error;
    });
  }
  const donor = { ...recipe.donor, ...(uses ? { textures: await groundMaps } : {}) };
  const ground = stones
    ? createStoneField({ ...donor, layers: undefined, centre: undefined, pattern: element.donor })
    : litter
      ? createLitter({ ...donor, bedType: litter, seed })
      : createSurfaces(donor);
  try {
    const maps = new Map<Texture, IGroundSampler>();
    const [layer] = ground.layers;
    const depth = SUNKEN.has(layer?.surface.name ?? "") ? layer?.surface.depth : undefined;
    const bare = 1 - Math.max(...FILLING.map((key) => Number(recipe.donor.weather?.[key]) || 0));
    const field: IField = {
      ...readField(ground.mesh.geometry),
      ...(layer && depth
        ? { dip: (x, z) => depth(...toLayer(layer, x, z)) * layer.scale * bare }
        : {}),
    };
    const material = ground.mesh.material as MeshStandardMaterial;
    const { fragment } = readStages(material, new Matrix4(), false, maps);
    const eye = new PerspectiveCamera();
    eye.position.set(recipe.offset[0], EYE, recipe.offset[1]);
    // Blades grow only where a camera comes near.
    ground.update(eye);
    return { field, fragment, ground, maps, material, stones };
  } catch (error) {
    ground.dispose();
    throw error;
  }
}

/**
 * Paints a patch larger than the recipe's size from above, with every loose piece in it, and cuts it
 * to maps that repeat.
 */
export async function buildGroundTexture(
  recipe: IGroundRecipe,
  even: number,
): Promise<{ maps: IGroundMaps; size: [number, number] }> {
  const size = recipe.size.map((s) => s * REPEAT_MARGIN) as [number, number];
  const patch: IGroundRecipe = {
    ...recipe,
    donor: { ...recipe.donor, size },
    resolution: Math.round(recipe.resolution * REPEAT_MARGIN),
    size,
  };
  const { field, fragment, ground, maps, material, stones } = await openGround(patch);
  try {
    const parts = collectParts(ground, false, stones).filter(({ slot }) => slot !== "water");
    const { canvas, geometry } = paintSurface(
      { ...field, level: true },
      fragment,
      material,
      patch,
      0,
      parts.filter(({ slot }) => slot !== "litter").map((part) => ({ part, share: 0 })),
      parts.filter(({ slot }) => slot === "litter"),
      maps,
    );
    geometry.dispose();
    const { bump: normal, color, height, surface, width } = canvas;
    const repeat = repeatGround(
      { color, height, normal, surface, width },
      recipe.size,
      recipe.resolution,
    );
    // A patch wider than about 40 cm is what the eye finds again in the next repeat.
    const radius = (0.2 * repeat.maps.width) / repeat.size[0];
    return { ...repeat, maps: evenGround(repeat.maps, radius, even) };
  } finally {
    ground.dispose();
  }
}

/** Builds one Group per level of detail, ready for the shared static kit writer. */
export async function* buildGround(
  recipe: IGroundRecipe,
  lods: readonly number[],
): AsyncGenerator<{ lod: number; group: Group }> {
  const { element } = recipe;
  const { field, fragment, ground, maps, material, stones } = await openGround(recipe);
  try {
    const isDressing = ({ laid, slot }: IPart) => !laid && slot !== "water";
    const sum = (list: readonly IPart[]) => list.reduce((n, part) => n + part.triangles, 0);
    const far = collectParts(ground, true, stones);
    let near = collectParts(ground, false, stones);
    // The donor's far leaves keep their outline at a fraction of the triangles.
    if (sum(near.filter(isDressing)) > DRESSING_TRIANGLES) near = far;
    const dressing = sum(near.filter(isDressing));
    const fit = Math.min(
      1,
      Math.max(0, DRESSING_TRIANGLES - (sum(near) - dressing)) / Math.max(1, dressing),
    );
    const shareOf = (part: IPart, lod: number): number => {
      if (!isDressing(part)) return 1;
      // A grate or a peg is a few triangles that say what the ground is, so it stays whole.
      if (part.triangles < SMALL_PART && lod < 2) return recipe.dressing ?? 1;
      return (recipe.dressing ?? fit) * (LOD_DRESSING[lod] as number);
    };
    // One colour per corner is enough while a corner is no farther from the next than two texels.
    const texel = Math.max(...recipe.size) / recipe.resolution;
    // One coarse part decides for its slot, so a slot is always one mesh.
    const coarse = new Set(
      [...near, ...far]
        .filter(
          (part) =>
            part.laid ||
            (/stones|fragments|metal/u.test(part.slot) && meanEdge(part) > WORN_TEXELS * texel),
        )
        .map(({ slot }) => slot),
    );
    const wears = ({ slot }: IPart) => coarse.has(slot);
    for (const lod of lods) {
      const group = new Group();
      group.name = recipe.filename;
      group.userData = {
        ground: element.id,
        step: element.step,
        source: `https://github.com/maxliebscher/GroundsJS/tree/${GROUNDS_REVISION}`,
        attribution: "GroundsJS by Max Liebscher, Apache-2.0, baked by ThreeNative",
      };
      const parts = lod === 0 ? near : far;
      const worn = parts
        .filter(wears)
        .map((part) => ({ part, share: part.laid && lod > 0 ? 0 : shareOf(part, lod) }));
      const leaves = near.filter(({ slot }) => slot === "litter");
      group.add(
        ...(await bakeSurface(
          recipe,
          paintSurface(field, fragment, material, recipe, lod, worn, leaves, maps),
        )),
      );
      const buckets = new Map<GroundMaterialSlot, IBucket>();
      for (const part of parts) {
        const share = shareOf(part, lod);
        if (share <= 0 || wears(part)) continue;
        let bucket = buckets.get(part.slot);
        if (!bucket) {
          bucket = {
            color: [],
            double: false,
            index: [],
            metalness: 0,
            normal: [],
            position: [],
            roughness: 0,
            runs: 0,
          };
          buckets.set(part.slot, bucket);
        }
        bakePart(part, share, bucket, recipe, maps, field.dip);
      }
      for (const [slot, bucket] of [...buckets].sort(([a], [b]) => a.localeCompare(b))) {
        if (bucket.index.length === 0) continue;
        const geometry = new BufferGeometry();
        geometry.setAttribute(
          "position",
          new BufferAttribute(new Float32Array(bucket.position), 3),
        );
        geometry.setAttribute("normal", new BufferAttribute(new Float32Array(bucket.normal), 3));
        geometry.setAttribute("color", new BufferAttribute(new Float32Array(bucket.color), 4));
        geometry.setIndex(bucket.index);
        const finish = new MeshStandardMaterial({
          depthWrite: slot !== "water",
          metalness: Math.min(1, bucket.metalness),
          name: `${element.name} ${slot}`,
          roughness: Math.min(1, bucket.roughness),
          side: bucket.double ? DoubleSide : FrontSide,
          transparent: slot === "water",
          vertexColors: true,
        });
        setKitMaterialSlot(finish, slot);
        const mesh = new Mesh(geometry, finish);
        mesh.name = slot;
        group.add(mesh);
      }
      yield { group, lod };
    }
  } finally {
    ground.dispose();
  }
}
