// SeedThree procedural plants (MIT, pinned da12dcc8) integrated as a bake-first collection for
// @threenative/procedural-environment. The donor generators stay in vendor/seedthree and run
// headlessly here; exported GLBs carry one donor LOD level each (or the donor LOD chain when
// requested), plain glTF materials, and WebP pictures.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  FrontSide,
  LOD,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  type Object3D,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
} from "three";
import {
  SPECIES,
  applyCoverageMips,
  buildAssets,
  defaultControls,
  engineMaterials,
  exportGLB,
  generate,
  getSchema,
  makeFruitMaterial,
  prepareFruitGeometry,
} from "../vendor/seedthree/bake-api.js";
import type {
  IPlainMaterial,
  ISeedThreeControlSchemaEntry,
  ISeedThreeSchema,
  ISeedThreeSpeciesConfig,
} from "../vendor/seedthree/bake-api.js";
import { shadeCrown } from "./crown-shade.js";
import {
  type ISeedThreeReaderOptions,
  loadSeedThreeModel,
  loadSeedThreeTexture,
  openSeedThreeAssets,
  requireSeedThreeAssets,
  seedThreeAssetPlan,
  seedThreeAssetsAvailable,
  seedThreeWithheldAssets,
} from "./seedthree-assets.js";
import {
  type IProceduralMaterialOverride,
  prepareMaterialOverrides,
} from "./static-kit-materials.js";
import { webpImages } from "./webp.js";

interface ISeedThreeMaterial extends Material {
  color?: Color;
  userData: {
    barkTint?: { value: Color };
    barkSeed?: { value: Color };
    coverageCutNode?: { value: unknown };
    coverageCut?: unknown;
    seedthreeSlot?: unknown;
    drawnAlphaTest?: unknown;
    gltfDiffuseTransmission?: unknown;
    [key: string]: unknown;
  };
}

interface ISeedThreeAssets {
  barkMat?: ISeedThreeMaterial;
  thatchBarkMat?: ISeedThreeMaterial;
  leafMat?: ISeedThreeMaterial;
  clusterMat?: ISeedThreeMaterial;
  rosetteMat?: ISeedThreeMaterial;
  spineMat?: ISeedThreeMaterial;
  bloomMat?: ISeedThreeMaterial;
  fruitMat?: ISeedThreeMaterial;
  barkTexture?: Texture;
  barkNormal?: Texture;
  barkRoughness?: Texture;
  thatchTexture?: Texture;
  thatchNormal?: Texture;
  headTexture?: Texture;
  headNormal?: Texture;
  headRoughness?: Texture;
  leafTintNode?: { value: Color };
  clusterTintNode?: { value: Color };
  leafTintAmount?: { value: unknown };
  clusterTintAmount?: { value: unknown };
  leafTexture?: Texture;
  blooms?: unknown;
  fruitGeo?: BufferGeometry;
  fruitTexture?: Texture | null;
  fruitNormal?: Texture | null;
  fruitRoughness?: Texture | null;
}

interface IGltfNode {
  readonly name?: string;
  readonly mesh?: number;
  readonly children?: readonly number[];
  readonly matrix?: readonly number[];
  readonly translation?: readonly number[];
  readonly rotation?: readonly number[];
  readonly scale?: readonly number[];
}

interface IGltfPrimitive {
  readonly indices?: number;
  readonly attributes?: Readonly<Record<string, number>>;
}

interface IGltfMesh {
  readonly primitives?: readonly IGltfPrimitive[];
}

interface IGltfAccessor {
  readonly min?: readonly number[];
  readonly max?: readonly number[];
  readonly bufferView?: number;
  readonly byteOffset?: number;
  readonly count: number;
}

interface IGltfBufferView {
  readonly byteStride?: number;
  readonly byteOffset?: number;
}

interface IGltfScene {
  readonly nodes?: readonly number[];
  extras?: Record<string, unknown>;
}

interface IGltfJson {
  asset?: { extras?: Record<string, unknown>; version?: string };
  scene?: number;
  scenes?: readonly IGltfScene[];
  nodes?: readonly IGltfNode[];
  meshes?: readonly IGltfMesh[];
  accessors?: readonly IGltfAccessor[];
  bufferViews?: readonly IGltfBufferView[];
}

export const seedThreeKind = "seedthree";

export type SeedThreeSlot = "bark" | "leaves" | "fruit" | "blooms" | "skin" | "cork" | "spines";

export const seedThreeSlots: readonly SeedThreeSlot[] = [
  "bark",
  "leaves",
  "fruit",
  "blooms",
  "skin",
  "cork",
  "spines",
];

const SLOT_ALIAS: Readonly<
  Record<string, { readonly slot: SeedThreeSlot; readonly prop: "color" | "roughness" }>
> = {
  barkColor: { slot: "bark", prop: "color" },
  barkRoughness: { slot: "bark", prop: "roughness" },
  leafColor: { slot: "leaves", prop: "color" },
  leafRoughness: { slot: "leaves", prop: "roughness" },
  fruitColor: { slot: "fruit", prop: "color" },
  fruitRoughness: { slot: "fruit", prop: "roughness" },
  bloomColor: { slot: "blooms", prop: "color" },
  bloomRoughness: { slot: "blooms", prop: "roughness" },
  skinColor: { slot: "skin", prop: "color" },
  skinRoughness: { slot: "skin", prop: "roughness" },
  corkColor: { slot: "cork", prop: "color" },
  corkRoughness: { slot: "cork", prop: "roughness" },
  spineColor: { slot: "spines", prop: "color" },
  spineRoughness: { slot: "spines", prop: "roughness" },
};

export interface ISeedThreeControl {
  readonly key: string;
  readonly label: string;
  readonly type: "range" | "select" | "toggle" | "text" | "color";
  readonly group?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly options?: string[];
  readonly labels?: string[];
  readonly default?: number | string | boolean;
  readonly only?: string[];
}

export interface ISeedThreeSpeciesInfo {
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly latin: string | null;
  readonly biome: string | null;
  readonly foliageType: string;
  readonly generator: string;
  readonly cactus: boolean;
  readonly category: string;
  readonly biomes: readonly string[];
  readonly materialSlots: readonly SeedThreeSlot[];
  /** The two AI-generated fruit meshes are withheld for license clarification. */
  readonly fruitWithheld: boolean;
  readonly fruitInLeafAtlas: boolean;
  readonly bake: string;
}

export interface ISeedThreeElement {
  readonly id: string;
  readonly name: string;
  readonly latin?: string;
  readonly kind: typeof seedThreeKind;
  readonly biomes: readonly string[];
  readonly category: string;
  readonly bake: string;
}

export interface IBakeSeedThreeEntry {
  readonly lod: number;
  readonly path: string;
  readonly triangles: number;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  readonly bytes: number;
  readonly species: string;
  readonly name: string;
  readonly generator: string;
  readonly materialSlots: readonly SeedThreeSlot[];
  readonly warnings: readonly string[];
  readonly lods: readonly number[];
}

export type IBakeSeedThreeOptions = ISeedThreeReaderOptions & {
  readonly species: string;
  readonly seed?: number;
  readonly lods?: readonly number[];
  readonly controls?: Readonly<Record<string, unknown>>;
  readonly lod?: Readonly<Record<string, unknown>>;
  readonly materials?: Readonly<Partial<Record<SeedThreeSlot, IProceduralMaterialOverride>>>;
  /** How dark a crown's own leaves make its inside, baked as COLOR_0: 0 (none) to 1, default 0.7. */
  readonly crownShade?: number;
  /** Export all requested lods into one donor LOD-chain GLB instead of one file per lod. */
  readonly lodChain?: boolean;
  readonly out: string;
  readonly [flat: string]: unknown;
};

const seedThreeSpeciesKeys = Object.keys(SPECIES);
const speciesByInput = new Map<string, string>();
function kebabSpecies(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/gu, "$1-$2").toLowerCase();
}
function elementId(key: string): string {
  return `${seedThreeKind}-${kebabSpecies(key)}`;
}
for (const key of seedThreeSpeciesKeys) {
  speciesByInput.set(key, key);
  speciesByInput.set(elementId(key), key);
}

function requireSpeciesKey(input: unknown): string {
  if (typeof input !== "string" || input.trim() === "")
    throw new Error("bakeSeedThree: species must be a species key (see seedThreeSpecies())");
  const key = speciesByInput.get(input.trim());
  if (key) return key;
  const known = seedThreeSpeciesKeys.join(", ");
  throw new Error(`bakeSeedThree: unknown species "${input}". Known species: ${known}.`);
}

function speciesConfig(key: string): ISeedThreeSpeciesConfig {
  const sp = SPECIES[key];
  if (!sp) throw new Error(`SeedThree species "${key}" is not present`);
  return sp;
}

function fruitWithheld(sp: ISeedThreeSpeciesConfig): boolean {
  const mesh =
    sp.fruit && typeof sp.fruit === "object" && "mesh" in sp.fruit
      ? sp.fruit.mesh
      : sp.foliage && typeof sp.foliage === "object" && "bunchMesh" in sp.foliage
        ? sp.foliage.bunchMesh
        : undefined;
  return mesh !== undefined && `fruits/${mesh}` in seedThreeWithheldAssets;
}

function fruitAtlas(sp: ISeedThreeSpeciesConfig): boolean {
  return Boolean(sp.fruit && typeof sp.fruit === "object" && "atlas" in sp.fruit && sp.fruit.atlas);
}

/**
 * Stable material slots a SeedThree species can export: bark, leaves, fruit, blooms, skin, cork or spines.
 * @constraint slots vary by species and exclude withheld fruit (apple, cherry); unknown species or slots throw naming the valid choices
 * @situation check which material slots a SeedThree species exports before overriding materials
 * @requires npm i -D @threenative/procedural-environment
 * @example seedThreeMaterialSlots("saguaro"); // ["skin", "spines", "cork", "blooms"]
 */
export function seedThreeMaterialSlots(speciesInput: string): SeedThreeSlot[] {
  const key = requireSpeciesKey(speciesInput);
  const sp = speciesConfig(key);
  if (sp.cactus) {
    const slots: SeedThreeSlot[] = ["skin", "spines"];
    if (sp.corkBark) slots.push("cork");
    if (sp.bloomMesh) slots.push("blooms");
    return slots;
  }
  const slots: SeedThreeSlot[] = ["bark", "leaves"];
  if (sp.bloomMesh) slots.push("blooms");
  const fruitMesh =
    sp.fruit && typeof sp.fruit === "object" && "mesh" in sp.fruit
      ? sp.fruit.mesh
      : sp.foliage && typeof sp.foliage === "object" && "bunchMesh" in sp.foliage
        ? sp.foliage.bunchMesh
        : undefined;
  if (fruitMesh && !fruitWithheld(sp)) slots.push("fruit");
  return slots;
}

/** Full shade leaves the inner leaves gray and the branches black: glTF renderers keep their highlights. */
const CROWN_SHADE = 0.7;

/** Leaves on cards that shade by the crown's dome; a Joshua tree's blades carry their own shade, a cactus has none. */
function hasCrown(sp: ISeedThreeSpeciesConfig): boolean {
  return !sp.cactus && sp.foliageType !== "rosette";
}

function donorBiomes(key: string, sp: ISeedThreeSpeciesConfig): string[] {
  if (sp.biome === "desert") {
    if (["olive", "pomegranate", "fig", "tamarisk"].includes(key))
      return ["desert", "mediterranean"];
    return ["desert"];
  }
  if (["commonJuniper", "bilberry", "raspberry"].includes(key)) return ["forest", "alpine"];
  if (["weepingWillow"].includes(key)) return ["wetland", "hills"];
  if (["commonHornbeam"].includes(key)) return ["forest", "hills"];
  return ["forest", "hills", "garden"];
}

function donorCategory(key: string, sp: ISeedThreeSpeciesConfig): string {
  if (sp.cactus) return "SeedThree cacti";
  if (sp.foliageType === "fronds") return "SeedThree palms";
  if (sp.biome === "desert") return "SeedThree desert plants";
  if (["commonJuniper", "bilberry", "raspberry"].includes(key)) return "SeedThree shrubs";
  return "SeedThree trees";
}

let speciesInfo: ISeedThreeSpeciesInfo[] | undefined;

/**
 * Every pinned SeedThree species with its catalog id, biomes, generator, material slots and withheld scope.
 * @constraint 40 species from the pinned SeedThree revision; apple and cherry flag fruitWithheld because their AI-generated fruit GLBs have no recorded license
 * @situation list the SeedThree trees, shrubs, palms, cacti and desert plants this package can bake
 * @situation find SeedThree species by biome or generator family
 * @requires npm i -D @threenative/procedural-environment
 * @example seedThreeSpecies().map((entry) => entry.id);
 */
export function seedThreeSpecies(): readonly ISeedThreeSpeciesInfo[] {
  speciesInfo ??= Object.entries(SPECIES).map(([key, sp]) => {
    const listed = {
      name: sp.name,
      generator:
        sp.foliageType === "fronds"
          ? "dichotomous-trunk+fronds"
          : sp.foliageType === "rosette" || sp.foliageType === "sprayClusters"
            ? "dichotomous-lsystem"
            : "weber-penn",
    };
    return {
      key,
      id: elementId(key),
      name: sp.name,
      latin: sp.latin ?? null,
      biome: sp.biome ?? null,
      foliageType: sp.foliageType ?? "leaves",
      generator: listed.generator,
      cactus: Boolean(sp.cactus),
      category: donorCategory(key, sp),
      biomes: donorBiomes(key, sp),
      materialSlots: seedThreeMaterialSlots(key),
      fruitWithheld: fruitWithheld(sp),
      fruitInLeafAtlas: fruitAtlas(sp),
      bake: `bakeSeedThree({ species: "${key}", seed: 1, out: "assets/environment" })`,
    };
  });
  return speciesInfo;
}

/**
 * SeedThree entries for the Asset Library catalog (not in environmentElements, whose recipes bake without assets).
 * @constraint separate kind "seedthree"; baking an element needs prepared donor assets and withheld apple/cherry names say "(fruit withheld)"
 * @situation find SeedThree plant elements for the Asset Library catalog by biome, name or category
 * @situation bake a SeedThree element from the asset library with its exact bake call
 * @requires npm i -D @threenative/procedural-environment
 * @example seedThreeElements().find((entry) => entry.id === "seedthree-white-oak");
 */
export function seedThreeElements(): ISeedThreeElement[] {
  return seedThreeSpecies().map((info) => ({
    id: info.id,
    name: info.fruitWithheld ? `${info.name} (fruit withheld)` : info.name,
    ...(info.latin ? { latin: info.latin } : {}),
    kind: seedThreeKind,
    biomes: [...info.biomes],
    category: info.category,
    bake: info.bake,
  }));
}

function hexColor(value: unknown): string {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffffff)
    return `#${value.toString(16).padStart(6, "0")}`;
  if (typeof value === "string" && /^#[\da-f]{6}$/iu.test(value)) return value.toLowerCase();
  throw new Error(`Expected a six-digit hex color, got ${JSON.stringify(value)}`);
}

function colorValue(value: unknown, label: string): string {
  try {
    return hexColor(value);
  } catch {
    throw new Error(`${label} must be a six-digit hex color like "#ffcc00"`);
  }
}

function boolValue(value: unknown, label: string): boolean {
  if (typeof value === "boolean") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error(`${label} must be true or false`);
}

function numberValue(value: unknown, label: string): number {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(number)) throw new Error(`${label} must be a finite number`);
  return number;
}

function rangeValue(
  value: unknown,
  min: number,
  max: number,
  label: string,
  fallback?: number,
): number {
  const number = numberValue(value, label);
  const lo = Math.min(min, typeof fallback === "number" ? fallback : min);
  const hi = Math.max(max, typeof fallback === "number" ? fallback : max);
  if (number < lo || number > hi)
    throw new Error(`${label} must be between ${lo} and ${hi}, got ${number}`);
  return number;
}

function optionValue(
  value: unknown,
  options: Readonly<Record<string, number | boolean | string>>,
  label: string,
): number | boolean | string {
  const labels = Object.keys(options);
  if (typeof value === "string") {
    if (Object.hasOwn(options, value)) return options[value] as number | boolean | string;
    const exact = labels.find((key) => String(options[key]) === value);
    if (exact !== undefined) return options[exact] as number | boolean | string;
    const trimmed = value.trim();
    const trimmedExact = labels.find((key) => String(options[key]) === trimmed);
    if (trimmedExact !== undefined) return options[trimmedExact] as number | boolean | string;
  } else if (typeof value === "number" || typeof value === "boolean") {
    const match = labels.find((key) => options[key] === value);
    if (match !== undefined) return value;
  }
  throw new Error(
    `${label} must be one of ${labels.map((key) => `${key} (${String(options[key])})`).join(", ")}`,
  );
}

function schemaEntryValue(
  entry: ISeedThreeControlSchemaEntry,
  value: unknown,
  label: string,
): unknown {
  if (entry.options) return optionValue(value, entry.options, label);
  if (entry.type === "bool") return boolValue(value, label);
  if (entry.type === "color") return colorValue(value, label);
  if (entry.min !== undefined && entry.max !== undefined)
    return rangeValue(value, entry.min, entry.max, label, entry.default as number);
  throw new Error(`${label} is not a supported donor control`);
}

function schemaEntryDefaultLabel(entry: ISeedThreeControlSchemaEntry): string | undefined {
  if (entry.options) {
    const hit = Object.keys(entry.options).find(
      (label) => entry.options?.[label] === entry.default,
    );
    return hit ?? String(entry.default);
  }
  if (entry.type === "color") return hexColor(entry.default);
  return entry.default === undefined ? undefined : String(entry.default);
}

function schemaEntryControl(
  entry: ISeedThreeControlSchemaEntry,
  label: string,
  group: string,
  only: string[],
): ISeedThreeControl {
  if (entry.options) {
    const labels = Object.keys(entry.options);
    return {
      key: entry.key ?? entry.path ?? label,
      label,
      type: "select",
      group,
      options: labels,
      labels,
      default: schemaEntryDefaultLabel(entry),
      only,
    };
  }
  if (entry.type === "bool") {
    return {
      key: entry.key ?? entry.path ?? label,
      label,
      type: "toggle",
      group,
      default: Boolean(entry.default),
      only,
    };
  }
  if (entry.type === "color") {
    return {
      key: entry.key ?? entry.path ?? label,
      label,
      type: "color",
      group,
      default: hexColor(entry.default),
      only,
    };
  }
  const fallback = typeof entry.default === "number" ? entry.default : undefined;
  const lo = Math.min(entry.min ?? fallback ?? 0, fallback ?? entry.min ?? 0);
  const hi = Math.max(entry.max ?? fallback ?? 1, fallback ?? entry.max ?? 1);
  return {
    key: entry.key ?? entry.path ?? label,
    label,
    type: "range",
    group,
    min: lo,
    max: hi,
    step: entry.step ?? 0.01,
    default: typeof entry.default === "number" ? entry.default : undefined,
    only,
  };
}

interface INormalizedControls {
  readonly controls: Record<string, unknown>;
  readonly paramOverrides?: Record<string, Record<number, number>>;
  readonly defaulted: Record<string, unknown>;
}

function normalizeControls(
  species: string,
  schema: ISeedThreeSchema,
  raw: unknown,
): INormalizedControls {
  const input = raw === undefined ? {} : raw;
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new Error("bakeSeedThree: controls must be an object");
  const flatEntries = new Map<string, ISeedThreeControlSchemaEntry>();
  for (const entry of [...schema.shape, ...schema.global]) {
    if (!entry.key || entry.key === "seed") continue;
    flatEntries.set(entry.key, entry);
  }
  for (const entry of schema.advanced) {
    if (entry.key) flatEntries.set(entry.key, entry);
  }
  const paramLevels = new Map<string, Map<string, ISeedThreeControlSchemaEntry>>();
  for (const entry of schema.advanced) {
    if (!entry.path?.startsWith("paramOverrides.")) continue;
    const [, param, level] = entry.path.split(".");
    if (!param || level === undefined) continue;
    let levels = paramLevels.get(param);
    if (!levels) {
      levels = new Map();
      paramLevels.set(param, levels);
    }
    levels.set(level, entry);
  }
  const controls: Record<string, unknown> = {};
  for (const key of Object.keys(input as object).sort()) {
    const value = (input as Record<string, unknown>)[key];
    if (value === undefined) continue;
    if (key === "seed")
      throw new Error(
        'bakeSeedThree: pass the seed as the top-level "seed" option, not in controls',
      );
    if (RENDERER_ONLY_CONTROLS.has(key))
      throw new Error(
        `bakeSeedThree: control "${key}" is a donor shader-only control and is not exported by this headless GLB bake`,
      );
    if (key === "paramOverrides") {
      if (!paramLevels.size)
        throw new Error(`bakeSeedThree: species "${species}" has no paramOverrides controls`);
      if (value === null || typeof value !== "object" || Array.isArray(value))
        throw new Error("bakeSeedThree: controls.paramOverrides must be an object");
      const normalized: Record<string, Record<number, number>> = {};
      for (const [param, perLevel] of Object.entries(value as Record<string, unknown>)) {
        const levels = paramLevels.get(param);
        if (!levels)
          throw new Error(
            `bakeSeedThree: unknown paramOverrides key "${param}" for species "${species}". Choose ${[...paramLevels.keys()].sort().join(", ")}.`,
          );
        if (perLevel === null || typeof perLevel !== "object" || Array.isArray(perLevel))
          throw new Error(
            `bakeSeedThree: controls.paramOverrides.${param} must map levels to numbers`,
          );
        const out: Record<number, number> = {};
        for (const [level, levelValue] of Object.entries(perLevel as Record<string, unknown>)) {
          if (!/^\d+$/u.test(level))
            throw new Error(
              `bakeSeedThree: paramOverrides.${param} level "${level}" must be an integer`,
            );
          const entry = levels.get(level);
          if (!entry)
            throw new Error(
              `bakeSeedThree: paramOverrides.${param} has no level ${level}; allowed levels: ${[...levels.keys()].sort().join(", ")}`,
            );
          out[Number(level)] = schemaEntryValue(
            { ...entry, key: undefined, path: undefined },
            levelValue,
            `controls.paramOverrides.${param}.${level}`,
          ) as number;
        }
        normalized[param] = out;
      }
      controls.paramOverrides = normalized;
      continue;
    }
    const entry = flatEntries.get(key);
    if (!entry)
      throw new Error(
        `bakeSeedThree: unknown control "${key}" for species "${species}". Controls: ${[...flatEntries.keys()].sort().join(", ")}.`,
      );
    controls[key] = schemaEntryValue(entry, value, `controls.${key}`);
  }
  const defaults = defaultControls(species);
  return {
    controls,
    ...(controls.paramOverrides
      ? { paramOverrides: controls.paramOverrides as Record<string, Record<number, number>> }
      : {}),
    defaulted: defaults,
  };
}

const RENDERER_ONLY_CONTROLS = new Set([
  "barkFlat",
  "barkDamage",
  "frondGreenTint",
  "frondDryTint",
  "frondDryestTint",
  "frondDryness",
]);

const LOD_FLAT_KEYS = new Set([
  "meshQuality",
  "lod0Density",
  "lod1Dist",
  "lod2Dist",
  "billboardDist",
  "lod1Pct",
  "lod2Pct",
  "lod1Density",
  "lod2Density",
  "lod1Prune",
  "lod2Prune",
  "mobileTarget",
]);

function normalizeLodOptions(
  species: string,
  schema: ISeedThreeSchema,
  raw: unknown,
): Record<string, unknown> {
  const input = raw === undefined ? {} : raw;
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new Error("bakeSeedThree: lod must be an object");
  const entries = new Map(schema.lod.map((entry) => [entry.key, entry]));
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(input as object).sort()) {
    const value = (input as Record<string, unknown>)[key];
    if (value === undefined) continue;
    const entry = entries.get(key);
    if (!entry)
      throw new Error(
        `bakeSeedThree: unknown lod option "${key}" for species "${species}". Choose ${[...entries.keys()].sort().join(", ")}.`,
      );
    if (entry.type === "bool") out[key] = boolValue(value, `lod.${key}`);
    else if (entry.min !== undefined && entry.max !== undefined)
      out[key] = rangeValue(value, entry.min, entry.max, `lod.${key}`, entry.default as number);
    else throw new Error(`bakeSeedThree: lod.${key} is not a supported option`);
  }
  return out;
}

function checkSeedLods(
  caller: string,
  seed: unknown,
  lods: unknown,
): { seed: number; lods: number[] } {
  const resolvedSeed = seed === undefined ? 1 : seed;
  if (typeof resolvedSeed !== "number" || !Number.isInteger(resolvedSeed))
    throw new Error(`${caller}: seed must be an integer, got ${String(resolvedSeed)}`);
  const resolvedLods = lods === undefined ? [0] : lods;
  if (!Array.isArray(resolvedLods) || resolvedLods.length === 0)
    throw new Error(
      `${caller}: lods must be a non-empty list of integers 0 to 2, got ${String(lods)}`,
    );
  for (const lod of resolvedLods)
    if (!Number.isInteger(lod) || lod < 0 || lod > 2)
      throw new Error(
        `${caller}: lods must be a non-empty list of integers 0 to 2, got [${resolvedLods}]`,
      );
  if (new Set(resolvedLods).size !== resolvedLods.length)
    throw new Error(`${caller}: lods repeat: [${resolvedLods}]`);
  return { seed: resolvedSeed, lods: resolvedLods as number[] };
}

/** Flat aliases plus nested `materials` become one material override map. */
function collectMaterials(
  options: IBakeSeedThreeOptions,
  speciesSlots: readonly SeedThreeSlot[],
): Record<string, Record<string, unknown>> {
  const raw = options.materials;
  if (raw !== undefined && (raw === null || typeof raw !== "object" || Array.isArray(raw)))
    throw new Error("bakeSeedThree: materials must be a map of material slots");
  const materials: Record<string, Record<string, unknown>> = {};
  for (const [slot, override] of Object.entries(raw ?? {})) {
    if (override === undefined) continue;
    if (override === null || typeof override !== "object" || Array.isArray(override))
      throw new Error(`bakeSeedThree: materials.${slot} must be an object`);
    materials[slot] = { ...(override as Record<string, unknown>) };
  }
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined) continue;
    const alias = SLOT_ALIAS[key];
    if (!alias) continue;
    let override = materials[alias.slot];
    if (!override) {
      override = {};
      materials[alias.slot] = override;
    }
    if (Object.hasOwn(override, alias.prop))
      throw new Error(
        `bakeSeedThree: ${key} and materials.${alias.slot}.${alias.prop} both set the same property`,
      );
    override[alias.prop] = value;
  }
  for (const slot of Object.keys(materials)) {
    if (!seedThreeSlots.includes(slot as SeedThreeSlot))
      throw new Error(
        `bakeSeedThree: unknown material slot "${slot}". Choose ${speciesSlots.join(", ")}.`,
      );
  }
  return materials;
}

interface ISeedThreePixels {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
}
interface IOwnPicture {
  readonly texture: Texture;
  readonly pixels: () => ISeedThreePixels;
}

function flipRows(pixels: ISeedThreePixels): ISeedThreePixels {
  const { data, width, height } = pixels;
  const stride = width * 4;
  const out = new Uint8Array(data.length);
  for (let y = 0; y < height; y += 1)
    out.set(data.subarray((height - 1 - y) * stride, (height - y) * stride), y * stride);
  return { data: out, width, height };
}

function greenFlip(pixels: ISeedThreePixels): ISeedThreePixels {
  const out = new Uint8Array(pixels.data.length);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const x = (pixels.data[i] ?? 0) / 127.5 - 1;
    const y = (pixels.data[i + 1] ?? 0) / 127.5 - 1;
    const z = (pixels.data[i + 2] ?? 0) / 127.5 - 1;
    const l = 127.5 / Math.max(1e-6, Math.hypot(x, y, z));
    out[i] = Math.round(127.5 + x * l);
    out[i + 1] = Math.round(127.5 - y * l);
    out[i + 2] = Math.round(127.5 + z * l);
    out[i + 3] = 255;
  }
  return { data: out, width: pixels.width, height: pixels.height };
}

function resample(pixels: ISeedThreePixels, width: number, height: number): ISeedThreePixels {
  if (pixels.width === width && pixels.height === height) return pixels;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(pixels.height - 1, Math.floor((y / height) * pixels.height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(pixels.width - 1, Math.floor((x / width) * pixels.width));
      const from = (sy * pixels.width + sx) * 4;
      const to = (y * width + x) * 4;
      out[to] = pixels.data[from] ?? 0;
      out[to + 1] = pixels.data[from + 1] ?? 0;
      out[to + 2] = pixels.data[from + 2] ?? 0;
      out[to + 3] = pixels.data[from + 3] ?? 255;
    }
  }
  return { data: out, width, height };
}

function picturePngRows(picture: IOwnPicture | null | undefined): ISeedThreePixels | null {
  if (!picture) return null;
  const pixels = picture.pixels();
  return picture.texture.flipY ? flipRows(pixels) : pixels;
}

function decodeOverrideTexture(texture: Texture): ISeedThreePixels {
  const image = texture.image as { width?: number; height?: number } | undefined;
  const width = image?.width;
  const height = image?.height;
  if (!width || !height) throw new Error("Material override texture has no decoded image");
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.drawImage(image as never, 0, 0);
  const imageData = context.getImageData(0, 0, width, height);
  return {
    data: new Uint8Array(
      imageData.data.buffer,
      imageData.data.byteOffset,
      imageData.data.byteLength,
    ),
    width,
    height,
  };
}

function overrideSampler(source: Texture | null | undefined, color: boolean): Texture {
  const sampler = new Texture();
  sampler.flipY = false;
  sampler.wrapS = source?.wrapS ?? RepeatWrapping;
  sampler.wrapT = source?.wrapT ?? RepeatWrapping;
  sampler.magFilter = source?.magFilter ?? LinearFilter;
  sampler.minFilter = source?.minFilter ?? LinearMipmapLinearFilter;
  sampler.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  return sampler;
}

function overridePicture(source: Texture, pixels: ISeedThreePixels, color: boolean): IOwnPicture {
  return { texture: overrideSampler(source, color), pixels: () => pixels };
}

function applyOverrideMaps(
  plain: IPlainMaterial,
  rawSlot: boolean,
  maps: Readonly<Record<string, Texture | null>>,
): void {
  let pictures = plain.userData.pictures as
    | {
        baseColor?: IOwnPicture | null;
        normal?: IOwnPicture | null;
        roughness?: IOwnPicture | null;
        through?: IOwnPicture | null;
      }
    | undefined;
  if (!pictures) {
    pictures = {};
    Object.defineProperty(plain.userData, "pictures", { configurable: true, value: pictures });
  }
  const has = (key: string): boolean => Object.hasOwn(maps, key);
  if (has("map")) {
    const texture = maps.map;
    if (texture === null) pictures.baseColor = null;
    else if (texture !== undefined) {
      const topDown = decodeOverrideTexture(texture);
      const rows = rawSlot ? topDown : flipRows(topDown);
      pictures.baseColor = overridePicture(texture, rows, true);
    }
  }
  if (has("normalMap")) {
    const texture = maps.normalMap;
    if (texture === null) pictures.normal = null;
    else if (texture !== undefined) {
      const topDown = decodeOverrideTexture(texture);
      const rows = rawSlot ? topDown : flipRows(greenFlip(topDown));
      pictures.normal = overridePicture(texture, rows, false);
    }
  }
  const roughRequested = has("roughnessMap");
  const metalRequested = has("metalnessMap");
  if (!roughRequested && !metalRequested) return;
  const roughTexture = roughRequested ? maps.roughnessMap : undefined;
  const metalTexture = metalRequested ? maps.metalnessMap : undefined;
  if (roughRequested && roughTexture === null && !metalRequested) {
    pictures.roughness = null;
    return;
  }
  if (roughRequested && roughTexture === null && metalRequested && metalTexture === null) {
    pictures.roughness = null;
    return;
  }
  const base = picturePngRows(pictures.roughness ?? null);
  const roughPixels =
    roughTexture && roughTexture !== null
      ? rawSlot
        ? decodeOverrideTexture(roughTexture)
        : flipRows(decodeOverrideTexture(roughTexture))
      : null;
  const metalPixels =
    metalTexture && metalTexture !== null
      ? rawSlot
        ? decodeOverrideTexture(metalTexture)
        : flipRows(decodeOverrideTexture(metalTexture))
      : null;
  const width = roughPixels?.width ?? metalPixels?.width ?? base?.width ?? 1024;
  const height = roughPixels?.height ?? metalPixels?.height ?? base?.height ?? 1024;
  const baseAt = base ? resample(base, width, height) : null;
  const roughAt = roughPixels ? resample(roughPixels, width, height) : null;
  const metalAt = metalPixels ? resample(metalPixels, width, height) : null;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const roughChannel =
      roughRequested && roughTexture === null
        ? 255
        : (roughAt?.data[i + 1] ?? baseAt?.data[i + 1] ?? 255);
    const metalChannel =
      metalRequested && metalTexture === null
        ? 255
        : (metalAt?.data[i + 2] ?? baseAt?.data[i + 2] ?? 255);
    data[i] = baseAt?.data[i] ?? 255;
    data[i + 1] = roughChannel;
    data[i + 2] = metalChannel;
    data[i + 3] = 255;
  }
  const sampler = overrideSampler(
    roughTexture ?? metalTexture ?? pictures.roughness?.texture,
    false,
  );
  pictures.roughness = { texture: sampler, pixels: () => ({ data, width, height }) };
}

function applyScalarOverrides(plain: IPlainMaterial, props: Record<string, unknown>): void {
  const values: Record<string, unknown> = {};
  for (const key of [
    "color",
    "emissive",
    "emissiveIntensity",
    "roughness",
    "metalness",
    "normalScale",
  ]) {
    if (Object.hasOwn(props, key) && props[key] !== undefined) values[key] = props[key];
  }
  if (Object.keys(values).length === 0) return;
  const normalScale = values.normalScale;
  if (normalScale instanceof Vector2 && plain.normalScale) plain.normalScale.copy(normalScale);
  const scalars: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values))
    if (key !== "normalScale") scalars[key] = value;
  if (Object.keys(scalars).length > 0) plain.setValues(scalars);
}

function installFileReaderPolyfill(): void {
  if (typeof globalThis.FileReader !== "undefined") return;
  class NodeFileReader {
    result: ArrayBuffer | string | null = null;
    error: Error | null = null;
    onload: ((event: { target: unknown; type: string }) => void) | null = null;
    onerror: ((event: { target: unknown; type: string }) => void) | null = null;
    onloadend: ((event: { target: unknown; type: string }) => void) | null = null;
    private readonly listeners = new Map<
      string,
      ((event: { target: unknown; type: string }) => void)[]
    >();
    addEventListener(
      type: string,
      listener: (event: { target: unknown; type: string }) => void,
    ): void {
      const list = this.listeners.get(type) ?? [];
      list.push(listener);
      this.listeners.set(type, list);
    }
    removeEventListener(
      type: string,
      listener: (event: { target: unknown; type: string }) => void,
    ): void {
      this.listeners.set(
        type,
        (this.listeners.get(type) ?? []).filter((one) => one !== listener),
      );
    }
    private emit(type: string): void {
      const event = { target: this, type };
      const own =
        type === "load"
          ? this.onload
          : type === "error"
            ? this.onerror
            : type === "loadend"
              ? this.onloadend
              : null;
      own?.(event);
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
    private read(
      promise: Promise<ArrayBuffer>,
      transform: (value: ArrayBuffer) => ArrayBuffer | string,
    ): void {
      void promise.then(
        (value) => {
          this.result = transform(value);
          this.emit("load");
          this.emit("loadend");
        },
        (error: unknown) => {
          this.error = error instanceof Error ? error : new Error(String(error));
          this.emit("error");
          this.emit("loadend");
        },
      );
    }
    readAsArrayBuffer(blob: Blob): void {
      this.read(blob.arrayBuffer(), (value) => value);
    }
    readAsDataURL(blob: Blob): void {
      this.read(
        blob.arrayBuffer(),
        (value) => `data:${blob.type};base64,${Buffer.from(value).toString("base64")}`,
      );
    }
  }
  Object.defineProperty(globalThis, "FileReader", {
    configurable: true,
    writable: true,
    value: NodeFileReader,
  });
}

const JOSHUA_HEAD_TILE = 0.36;

function splitGeometryByRegion(
  region: "bark" | "thatch" | "head",
  position: BufferAttribute,
  normal: BufferAttribute,
  uv: BufferAttribute,
  cover: BufferAttribute,
  index: ArrayLike<number> | null,
  triangleCount: number,
  include: (coverX: number) => boolean,
): BufferGeometry | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const remap = new Map<number, number>();
  const addVertex = (vertex: number): number => {
    let mapped = remap.get(vertex);
    if (mapped !== undefined) return mapped;
    mapped = positions.length / 3;
    remap.set(vertex, mapped);
    positions.push(position.getX(vertex), position.getY(vertex), position.getZ(vertex));
    normals.push(normal.getX(vertex), normal.getY(vertex), normal.getZ(vertex));
    if (region === "head") {
      uvs.push(cover.getX(vertex), cover.getZ(vertex) / -JOSHUA_HEAD_TILE);
    } else {
      uvs.push(uv.getX(vertex), uv.getY(vertex));
    }
    return mapped;
  };
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const a = index ? Number(index[triangle * 3]) : triangle * 3;
    const b = index ? Number(index[triangle * 3 + 1]) : triangle * 3 + 1;
    const c = index ? Number(index[triangle * 3 + 2]) : triangle * 3 + 2;
    const coverX = (cover.getX(a) + cover.getX(b) + cover.getX(c)) / 3;
    if (!include(coverX)) continue;
    indices.push(addVertex(a), addVertex(b), addVertex(c));
  }
  if (indices.length === 0) return null;
  const out = new BufferGeometry();
  out.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  out.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  out.setAttribute("uv", new BufferAttribute(new Float32Array(uvs), 2));
  out.setIndex(indices);
  return out;
}

function attachJoshuaLayers(
  group: Object3D,
  assets: ISeedThreeAssets,
  plantName: string,
  barkTint: unknown,
): void {
  if (!assets.thatchTexture || !assets.headTexture || !assets.thatchBarkMat) return;
  const make = (region: "bark" | "thatch" | "head"): Material => {
    const map =
      region === "bark"
        ? assets.barkTexture
        : region === "thatch"
          ? assets.thatchTexture
          : assets.headTexture;
    const normalMap =
      region === "bark"
        ? assets.barkNormal
        : region === "thatch"
          ? assets.thatchNormal
          : assets.headNormal;
    const roughnessMap =
      region === "bark" ? assets.barkRoughness : region === "head" ? assets.headRoughness : null;
    const material = new MeshStandardMaterial({
      color: 0xffffff,
      map,
      normalMap,
      roughnessMap,
      roughness: 1,
      metalness: 0,
      side: FrontSide,
      name: `${plantName}_bark_${region}`,
    });
    if (barkTint !== undefined) material.color.set(barkTint as string | number);
    material.userData.seedthreeSlot = "bark";
    material.userData.seedthreeRegion = region;
    return material;
  };
  const materials = {
    bark: make("bark"),
    thatch: make("thatch"),
    head: make("head"),
  };
  group.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh || mesh.material !== assets.thatchBarkMat) return;
    const source = mesh.geometry;
    const position = source.getAttribute("position") as BufferAttribute;
    const normal = source.getAttribute("normal") as BufferAttribute;
    const uv = source.getAttribute("uv") as BufferAttribute;
    const cover = source.getAttribute("aCover") as BufferAttribute;
    if (!position || !normal || !uv || !cover) return;
    const index = source.index ? source.index.array : null;
    const vertexCount = position.count;
    const triangleCount = index ? Math.floor(index.length / 3) : Math.floor(vertexCount / 3);
    const regions: { region: "bark" | "thatch" | "head"; include: (x: number) => boolean }[] = [
      { region: "bark", include: (x) => x <= 0.004 },
      { region: "thatch", include: (x) => x > 0.004 && x < 1.5 },
      { region: "head", include: (x) => x >= 1.5 },
    ];
    mesh.userData.exportLayers = () => {
      const layers: Mesh[] = [];
      for (const { region, include } of regions) {
        const geometry = splitGeometryByRegion(
          region,
          position,
          normal,
          uv,
          cover,
          index,
          triangleCount,
          include,
        );
        if (!geometry) continue;
        const layer = new Mesh(
          geometry,
          region === "bark"
            ? materials.bark
            : region === "thatch"
              ? materials.thatch
              : materials.head,
        );
        layer.name = `${mesh.name || plantName}_${region}`;
        layers.push(layer);
      }
      return layers.length > 0 ? layers : [mesh];
    };
  });
}

function applyMaterialTweaks(
  assets: ISeedThreeAssets,
  controls: Record<string, unknown>,
  seed: number,
): void {
  const c = controls;
  if (c.leafColorize !== undefined) {
    assets.leafTintNode?.value.set(c.leafColorize as string | number);
    assets.clusterTintNode?.value.set(c.leafColorize as string | number);
  }
  if (c.leafTintAmount !== undefined) {
    if (assets.leafTintAmount) assets.leafTintAmount.value = c.leafTintAmount;
    if (assets.clusterTintAmount) assets.clusterTintAmount.value = c.leafTintAmount;
  }
  if (c.leafAlpha !== undefined) {
    for (const material of [assets.leafMat, assets.clusterMat]) {
      if (!material) continue;
      if (material.userData.coverageCutNode) {
        material.userData.coverageCutNode.value = c.leafAlpha;
        material.userData.coverageCut = c.leafAlpha;
      } else if (material.alphaTest !== c.leafAlpha) {
        material.alphaTest = c.leafAlpha as number;
        material.needsUpdate = true;
      }
    }
    const leafTexture = assets.leafTexture;
    const leafMips = leafTexture?.userData?.coverageMips;
    if (
      assets.leafMat &&
      leafTexture &&
      leafMips &&
      leafMips.cutoff !== c.leafAlpha &&
      Number(c.leafAlpha) > 0
    )
      applyCoverageMips(leafTexture, { cutoff: c.leafAlpha as number });
  }
  if (c.barkTint !== undefined) {
    if (assets.barkMat?.userData?.barkTint) {
      const linear = new Color(c.barkTint as string | number).convertSRGBToLinear();
      assets.barkMat.userData.barkTint.value.set(linear.r, linear.g, linear.b);
    } else {
      assets.barkMat?.color?.set(c.barkTint as string | number);
    }
  }
  if (assets.barkMat?.userData?.barkSeed) {
    const h = Math.abs(Math.sin((Number(seed) || 0) * 12.9898) * 43758.5453);
    assets.barkMat.userData.barkSeed.value.set(h % 10, (h * 1.37) % 10, (h * 2.71) % 10);
  }
  if (c.spineTint !== undefined) assets.spineMat?.color?.set(c.spineTint as string | number);
}

function materialSlotFor(
  material: ISeedThreeMaterial,
  meshName: string,
  assets: ISeedThreeAssets,
): SeedThreeSlot {
  const marked = material.userData?.seedthreeSlot;
  if (seedThreeSlots.includes(marked as SeedThreeSlot)) return marked as SeedThreeSlot;
  const name = material.name ?? "";
  if (/_skin(?:_far)?$/u.test(name)) return "skin";
  if (/_cork$/u.test(name)) return "cork";
  if (/_spines$/u.test(name)) return "spines";
  if (material === assets.barkMat || material === assets.thatchBarkMat) return "bark";
  if (
    material === assets.leafMat ||
    material === assets.clusterMat ||
    material === assets.rosetteMat
  )
    return "leaves";
  if (material === assets.spineMat) return "spines";
  if (material === assets.bloomMat) return "blooms";
  if (material === assets.fruitMat) return assets.fruitMat === assets.leafMat ? "leaves" : "fruit";
  if (material.userData?.gltfDiffuseTransmission) return "leaves";
  if (/spine/u.test(meshName)) return "spines";
  if (/bloom/u.test(meshName)) return "blooms";
  if (/fruit|bunch/u.test(meshName)) return "fruit";
  return "bark";
}

function glbJsonAndChunks(bytes: Uint8Array): {
  readonly json: IGltfJson;
  readonly chunks: readonly { readonly type: number; readonly data: Buffer }[];
} {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB");
  let offset = 12;
  let json: IGltfJson | undefined;
  const chunks: { type: number; data: Buffer }[] = [];
  while (offset + 8 <= buffer.byteLength) {
    const length = buffer.readUInt32LE(offset);
    const type = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const data = buffer.subarray(start, start + length);
    if (type === 0x4e4f534a) json = JSON.parse(data.toString("utf8")) as IGltfJson;
    else chunks.push({ type, data });
    offset = start + length + ((4 - (length % 4)) % 4);
  }
  if (!json) throw new Error("GLB has no JSON chunk");
  return { json, chunks };
}

function packGlb(
  bytes: Uint8Array,
  json: IGltfJson,
  chunks: readonly { type: number; data: Buffer }[],
): Buffer {
  void bytes;
  let text = Buffer.from(JSON.stringify(json), "utf8");
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const total =
    12 + 8 + text.length + chunks.reduce((sum, chunk) => sum + 8 + chunk.data.length, 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(text.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const parts: Buffer[] = [header, jsonHeader, text];
  for (const chunk of chunks) {
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.writeUInt32LE(chunk.data.length, 0);
    chunkHeader.writeUInt32LE(chunk.type, 4);
    parts.push(chunkHeader, chunk.data);
  }
  return Buffer.concat(parts);
}

function withSeedThreeMetadata(bytes: Uint8Array, metadata: Record<string, unknown>): Buffer {
  const { json, chunks } = glbJsonAndChunks(bytes);
  json.asset ??= {};
  json.asset.extras = { ...(json.asset.extras ?? {}), seedthree: metadata };
  const sceneIndex = typeof json.scene === "number" ? json.scene : 0;
  const scene = json.scenes?.[sceneIndex];
  if (scene && typeof scene === "object") {
    scene.extras = { ...(scene.extras ?? {}), seedthree: metadata };
  }
  return packGlb(bytes, json, chunks);
}

interface IGlbReport {
  readonly triangles: number;
  readonly bounds: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
}

function inspectGlb(bytes: Uint8Array): IGlbReport {
  const { json, chunks } = glbJsonAndChunks(bytes);
  const bin = chunks.find((chunk) => chunk.type === 0x004e4942)?.data ?? Buffer.alloc(0);
  const componentBytes: Record<number, number> = {
    5120: 1,
    5121: 1,
    5122: 2,
    5123: 2,
    5125: 4,
    5126: 4,
  };
  const typeComponents: Record<string, number> = {
    SCALAR: 1,
    VEC2: 2,
    VEC3: 3,
    VEC4: 4,
    MAT2: 4,
    MAT3: 9,
    MAT4: 16,
  };
  const positionBounds = (accessorIndex: number): { min: number[]; max: number[] } => {
    const accessor = json.accessors?.[accessorIndex];
    if (!accessor) throw new Error("GLB references a missing POSITION accessor");
    if (Array.isArray(accessor.min) && Array.isArray(accessor.max) && accessor.min.length >= 3)
      return { min: accessor.min.slice(0, 3), max: accessor.max.slice(0, 3) };
    const view =
      accessor.bufferView === undefined ? undefined : json.bufferViews?.[accessor.bufferView];
    if (!view) throw new Error("GLB POSITION accessor has no data");
    const stride = view.byteStride ?? (componentBytes[5126] ?? 4) * 3;
    const base = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
    const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (let i = 0; i < accessor.count; i += 1)
      for (let c = 0; c < 3; c += 1) {
        const value = bin.readFloatLE(base + i * stride + c * 4);
        min[c] = Math.min(min[c] as number, value);
        max[c] = Math.max(max[c] as number, value);
      }
    return { min, max };
  };
  const nodeMatrix = (node: IGltfNode): Matrix4 => {
    if (Array.isArray(node.matrix)) return new Matrix4().fromArray(node.matrix as number[]);
    const translation = new Vector3(
      ...((node.translation ?? [0, 0, 0]) as [number, number, number]),
    );
    const rotation = new Quaternion(
      ...((node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]),
    );
    const scale = new Vector3(...((node.scale ?? [1, 1, 1]) as [number, number, number]));
    return new Matrix4().compose(translation, rotation, scale);
  };
  let triangles = 0;
  const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  const point = new Vector3();
  const corners: [number, number, number][] = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 1, 0],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
  ];
  const visit = (nodeIndex: number, parent: Matrix4): void => {
    const node = json.nodes?.[nodeIndex];
    if (!node) return;
    const world = parent.clone().multiply(nodeMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = json.meshes?.[node.mesh];
      for (const primitive of mesh?.primitives ?? []) {
        const indices =
          primitive.indices !== undefined ? json.accessors?.[primitive.indices] : null;
        const positionAccessor =
          primitive.attributes?.POSITION !== undefined
            ? json.accessors?.[primitive.attributes.POSITION]
            : null;
        const count = indices?.count ?? positionAccessor?.count ?? 0;
        triangles += Math.floor(count / 3);
        if (primitive.attributes?.POSITION !== undefined) {
          const bounds = positionBounds(primitive.attributes.POSITION);
          for (const corner of corners) {
            point.set(
              corner[0] ? (bounds.max[0] as number) : (bounds.min[0] as number),
              corner[1] ? (bounds.max[1] as number) : (bounds.min[1] as number),
              corner[2] ? (bounds.max[2] as number) : (bounds.min[2] as number),
            );
            point.applyMatrix4(world);
            for (let c = 0; c < 3; c += 1) {
              min[c] = Math.min(min[c] as number, c === 0 ? point.x : c === 1 ? point.y : point.z);
              max[c] = Math.max(max[c] as number, c === 0 ? point.x : c === 1 ? point.y : point.z);
            }
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const scene = json.scenes?.[json.scene ?? 0];
  for (const root of scene?.nodes ?? []) visit(root, new Matrix4());
  void componentBytes;
  void typeComponents;
  const clean = (values: number[]): [number, number, number] => [
    Number.isFinite(values[0]) ? Number((values[0] as number).toFixed(4)) : 0,
    Number.isFinite(values[1]) ? Number((values[1] as number).toFixed(4)) : 0,
    Number.isFinite(values[2]) ? Number((values[2] as number).toFixed(4)) : 0,
  ];
  return { triangles, bounds: { min: clean(min), max: clean(max) } };
}

/** Writes to a temporary name, then renames, so a reader never sees half a file. */
async function writeAtomic(file: string, bytes: Uint8Array): Promise<void> {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

function createDonorLod(
  levels: readonly {
    readonly object: Object3D;
    readonly distance: number;
    readonly name?: string;
  }[],
  base: LOD,
): LOD {
  const lod = new LOD();
  lod.name = base.name;
  lod.position.copy(base.position);
  lod.userData = base.userData;
  for (const level of levels) lod.addLevel(level.object, level.distance, 0.05);
  return lod;
}

async function loadFruitModel(
  reader: Awaited<ReturnType<typeof openSeedThreeAssets>>,
  species: ISeedThreeSpeciesConfig,
  assets: ISeedThreeAssets,
): Promise<string | null> {
  const fruitMesh =
    species.fruit && typeof species.fruit === "object" && "mesh" in species.fruit
      ? species.fruit.mesh
      : species.foliage && typeof species.foliage === "object" && "bunchMesh" in species.foliage
        ? species.foliage.bunchMesh
        : undefined;
  if (!fruitMesh) return null;
  const rel = `fruits/${fruitMesh}`;
  const withheld = seedThreeWithheldAssets[rel];
  if (withheld) return `fruit skipped: ${withheld}`;
  const model = await loadSeedThreeModel(reader, rel);
  model.scene.updateMatrixWorld(true);
  let source: Mesh | null = null;
  model.scene.traverse((node) => {
    if (source === null && (node as Mesh).isMesh) source = node as Mesh;
  });
  if (!source) throw new Error(`SeedThree fruit model ${rel} has no mesh`);
  const geometry = (source as Mesh).geometry.clone();
  geometry.applyMatrix4((source as Mesh).matrixWorld);
  if (species.fruit && typeof species.fruit === "object" && "mesh" in species.fruit) {
    assets.fruitGeo = prepareFruitGeometry(geometry);
  } else {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    geometry.userData.hangLength = -(geometry.boundingBox?.min.y ?? 0);
    assets.fruitGeo = geometry;
  }
  const material = (source as Mesh).material as Material;
  assets.fruitMat = makeFruitMaterial(material) as ISeedThreeMaterial;
  const standard = material as MeshStandardMaterial;
  assets.fruitTexture = standard.map ?? null;
  assets.fruitNormal = standard.normalMap ?? null;
  assets.fruitRoughness = standard.roughnessMap ?? null;
  return null;
}

/**
 * Bake a SeedThree plant to GLBs with seed, meaningful controls, material slot overrides and
 * optional per-slot material control. One file per requested LOD by default; `lodChain: true`
 * writes the selected LODs into one GLB with donor `_LODn` nodes and `MSFT_lod`.
 * @situation generate a SeedThree oak, pine, palm, saguaro or Joshua tree as a textured GLB
 * @situation procedural tree GLB with SeedThree species controls, material slots and LODs
 * @situation bake SeedThree plants for the Asset Library or a game forest
 * @alias SeedThree procedural plants
 * @alias SeedThree tree, shrub, palm, cactus and desert plant GLBs
 * @constraint requires prepared SeedThree assets (local bundle from scripts/prepare-seedthree-assets.ts, assetsDir/bundle/bundleBytes, or TN_SEEDTHREE_ASSETS_*); npm ships no donor binaries and shared publication is pending approval
 * @constraint fails closed on unknown species/options/controls/LODs/material slots and on donor shader-only controls (barkFlat, barkDamage, frond tints/dryness), which the headless GLB bake does not export
 * @constraint the same species, seed and options write identical bytes; lods accepts 0 to 2 and writes one GLB per LOD, or one MSFT_lod chain with lodChain: true
 * @constraint material slots are bark, leaves, fruit, blooms, skin, cork and spines; apple and cherry fruit meshes are withheld with a warning and no fruit slot, while pawpaw/pomegranate/fig expose a donor "fruit": "Off" | "On" control
 * @constraint leaf cards are single-sided with both windings and outward crown normals (do not recompute them or set doubleSided; palm fronds are double-sided blades); COLOR_0 holds the crown's own shade, set by crownShade 0 to 1 (default 0.7)
 * @constraint exported GLBs carry plain PBR materials, WebP pictures and metadata; donor TSL wind, far impostors, horizon scatter, engine-pack export and audio are not exported
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeSeedThree({ species: "whiteOak", seed: 1, lods: [0, 1], out: "assets/seedthree" });
 * @example await bakeSeedThree({ species: "saguaro", seed: 2, materials: { skin: { color: "#7c9a62" } }, out: "assets/desert" });
 */
export async function bakeSeedThree(
  options: IBakeSeedThreeOptions,
): Promise<IBakeSeedThreeEntry[]> {
  if (options === null || typeof options !== "object" || Array.isArray(options))
    throw new Error("bakeSeedThree: options must be an object");
  const species = requireSpeciesKey(options.species);
  const sp = speciesConfig(species);
  const schema = getSchema(species);
  const { seed, lods } = checkSeedLods("bakeSeedThree", options.seed, options.lods);
  if (typeof options.out !== "string" || options.out.trim() === "")
    throw new Error("bakeSeedThree: out must be a directory path");
  if (options.assetsDir !== undefined && typeof options.assetsDir !== "string")
    throw new Error("bakeSeedThree: assetsDir must be a directory path");
  if (options.crownShade !== undefined && !hasCrown(sp))
    throw new Error(`bakeSeedThree: ${sp.name} has no leaf-card crown for crownShade`);
  const crownShade = rangeValue(options.crownShade ?? CROWN_SHADE, 0, 1, "crownShade");
  if (options.bundle !== undefined && typeof options.bundle !== "string")
    throw new Error("bakeSeedThree: bundle must be a path, file URL or http(s) URL");
  if (options.lodChain !== undefined && typeof options.lodChain !== "boolean")
    throw new Error("bakeSeedThree: lodChain must be true or false");
  if (
    options.controls !== undefined &&
    (options.controls === null ||
      typeof options.controls !== "object" ||
      Array.isArray(options.controls))
  )
    throw new Error("bakeSeedThree: controls must be an object");
  if (
    options.lod !== undefined &&
    (options.lod === null || typeof options.lod !== "object" || Array.isArray(options.lod))
  )
    throw new Error("bakeSeedThree: lod must be an object");

  const known = new Set([
    "species",
    "seed",
    "lods",
    "controls",
    "lod",
    "materials",
    "lodChain",
    "crownShade",
    "out",
    "assetsDir",
    "bundle",
    "bundleBytes",
    ...Object.keys(SLOT_ALIAS),
  ]);
  const flatControls: Record<string, unknown> = {};
  const flatLod: Record<string, unknown> = {};
  const lodSchemaKeys = new Set(schema.lod.map((entry) => entry.key));
  for (const [key, value] of Object.entries(options)) {
    if (value === undefined || known.has(key)) continue;
    if (key in SLOT_ALIAS) continue;
    if (LOD_FLAT_KEYS.has(key) || lodSchemaKeys.has(key)) {
      flatLod[key] = value;
      continue;
    }
    if (
      [...schema.shape, ...schema.global, ...schema.advanced].some(
        (entry) => entry.key === key || entry.path === key,
      )
    ) {
      flatControls[key] = value;
      continue;
    }
    throw new Error(
      `bakeSeedThree: unknown option "${key}". Pass donor controls on the species (see seedThreeControls), lod options nested in lod, material overrides in materials, or the documented options.`,
    );
  }
  if (options.bundleBytes !== undefined && !(options.bundleBytes instanceof Uint8Array))
    throw new Error("bakeSeedThree: bundleBytes must be a Uint8Array");

  const normalized = normalizeControls(species, schema, {
    ...(options.controls as Record<string, unknown> | undefined),
    ...flatControls,
  });
  const normalizedLod = normalizeLodOptions(species, schema, {
    ...(options.lod as Record<string, unknown> | undefined),
    ...flatLod,
  });
  const expectedSlots = seedThreeMaterialSlots(species);
  const rawMaterials = collectMaterials(options, expectedSlots);
  if (Object.keys(rawMaterials).length > 0) {
    for (const slot of Object.keys(rawMaterials))
      if (!expectedSlots.includes(slot as SeedThreeSlot))
        throw new Error(
          `bakeSeedThree: ${sp.name} has no material slot "${slot}". Slots for ${species}: ${expectedSlots.join(", ")}.`,
        );
  }
  const overrides = await prepareMaterialOverrides(
    Object.keys(rawMaterials).length > 0 ? rawMaterials : undefined,
  );
  for (const slot of overrides.slots.keys())
    if (!expectedSlots.includes(slot as SeedThreeSlot))
      throw new Error(
        `bakeSeedThree: ${sp.name} has no material slot "${slot}". Slots for ${species}: ${expectedSlots.join(", ")}.`,
      );

  const plan = seedThreeAssetPlan(sp);
  const readerOptions: ISeedThreeReaderOptions = {
    ...(options.assetsDir !== undefined ? { assetsDir: options.assetsDir } : {}),
    ...(options.bundle !== undefined ? { bundle: options.bundle } : {}),
    ...(options.bundleBytes !== undefined ? { bundleBytes: options.bundleBytes } : {}),
  };
  const reader = await openSeedThreeAssets(readerOptions);
  await requireSeedThreeAssets(reader, plan.required);
  const warningSet = new Set<string>();

  const assets = await buildAssets({
    species,
    loadTexture: (file, textureOptions) =>
      loadSeedThreeTexture(reader, file, textureOptions?.srgb === true),
    loadModel: (file) => loadSeedThreeModel(reader, file),
    assetsDir: "assets",
    coverageMips: true,
  });
  const fruitWarning = await loadFruitModel(reader, sp, assets);
  if (fruitWarning) warningSet.add(fruitWarning);
  const warnings = [...warningSet];
  if (sp.bloomMesh && !assets.blooms)
    throw new Error(`SeedThree bloom model for ${sp.name} produced no modelled pieces`);

  const mergedControls: Record<string, unknown> = {
    ...normalized.defaulted,
    ...normalized.controls,
  };
  if (normalized.paramOverrides) {
    const baseOverrides = (normalized.defaulted.paramOverrides ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    const mergedOverrides: Record<string, Record<string, unknown>> = {};
    for (const [key, value] of Object.entries(baseOverrides)) mergedOverrides[key] = { ...value };
    for (const [key, value] of Object.entries(normalized.paramOverrides))
      mergedOverrides[key] = { ...(mergedOverrides[key] ?? {}), ...value };
    mergedControls.paramOverrides = mergedOverrides;
  }
  mergedControls.seed = seed;
  applyMaterialTweaks(assets, mergedControls, seed);

  const generated = generate({
    species,
    seed,
    controls: normalized.controls,
    lod: normalizedLod,
    assets,
  });
  const group = generated.group;
  const info = seedThreeSpecies().find((entry) => entry.key === species);
  if (!info) throw new Error(`SeedThree species info missing for ${species}`);
  attachJoshuaLayers(group, assets, group.name || info.name, mergedControls.barkTint);

  const classic = engineMaterials();
  const plainCache = new WeakMap<object, IPlainMaterial>();
  const slotCounts = new Map<SeedThreeSlot, number>();
  let currentSlots = new Set<SeedThreeSlot>();
  const plainOf = (
    material: Material | Material[],
    plant: string,
    meshName: string,
  ): IPlainMaterial | IPlainMaterial[] => {
    if (Array.isArray(material))
      return material.map((one) => plainOf(one, plant, meshName) as IPlainMaterial);
    const source = material as ISeedThreeMaterial;
    const cached = plainCache.get(source);
    if (cached) {
      const slot = materialSlotFor(source, meshName, assets);
      currentSlots.add(slot);
      return cached;
    }
    const slot = materialSlotFor(source, meshName, assets);
    const basePlain = classic(source as never, plant, meshName);
    const count = (slotCounts.get(slot) ?? 0) + 1;
    slotCounts.set(slot, count);
    basePlain.name = `${plant}_${slot}${count > 1 ? `_${count}` : ""}`;
    basePlain.userData.materialSlot = slot;
    const sourceNormalScale = (source as { normalScale?: Vector2 }).normalScale;
    if (sourceNormalScale && basePlain.normalScale) basePlain.normalScale.copy(sourceNormalScale);
    if (slot === "skin" && assets.barkMat?.userData?.barkTint?.value) {
      const tint = assets.barkMat.userData.barkTint.value as { x: number; y: number; z: number };
      basePlain.color.setRGB(tint.x, tint.y, tint.z);
    } else if (slot === "spines" && assets.spineMat?.color) {
      basePlain.color.copy(assets.spineMat.color);
    }
    plainCache.set(source, basePlain);
    currentSlots.add(slot);
    if (slot === "fruit" || slot === "blooms") {
      const pictures = basePlain.userData.pictures as
        | { baseColor?: unknown; normal?: unknown; roughness?: unknown; through?: unknown }
        | undefined;
      if (pictures) {
        const rawPicture = (texture: Texture | null | undefined): IOwnPicture | null => {
          const image = texture?.image as
            | { data?: Uint8Array; width?: number; height?: number }
            | undefined;
          if (!texture || !image?.data || !image.width || !image.height) return null;
          const data = image.data;
          const width = image.width;
          const height = image.height;
          return { texture, pixels: () => ({ data, width, height }) };
        };
        const standard = source as MeshStandardMaterial;
        pictures.baseColor = rawPicture(standard.map);
        pictures.normal = rawPicture(standard.normalMap);
        pictures.roughness = rawPicture(standard.roughnessMap);
        pictures.through = null;
      }
    }
    const override = overrides.slots.get(slot);
    if (override) {
      const props = override as Record<string, unknown>;
      const maps: Record<string, Texture | null> = {};
      const scalars: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(props)) {
        if (["map", "normalMap", "roughnessMap", "metalnessMap"].includes(key)) {
          if (value === null || (value as Texture)?.isTexture) maps[key] = value as Texture | null;
        } else if (value !== undefined) {
          scalars[key] = value;
        }
      }
      if (Object.keys(scalars).length > 0) applyScalarOverrides(basePlain, scalars);
      if (Object.keys(maps).length > 0)
        applyOverrideMaps(basePlain, slot === "fruit" || slot === "blooms", maps);
    }
    return basePlain;
  };

  const exportOne = async (
    selected: readonly {
      readonly lod: number;
      readonly level: {
        readonly object: Object3D;
        readonly distance: number;
        readonly name?: string;
      };
    }[],
  ): Promise<{ bytes: Buffer; report: IGlbReport; slots: SeedThreeSlot[] }> => {
    currentSlots = new Set();
    const sourceLevels = selected.map((entry) => entry.level);
    const lod = createDonorLod(
      sourceLevels.map((level) => ({
        object: level.object,
        distance: level.distance,
        ...(level.name !== undefined ? { name: level.name } : {}),
      })),
      group,
    );
    installFileReaderPolyfill();
    const raw = await exportGLB(lod, {
      plainOf,
      ...(crownShade > 0 ? { shade: (level: Object3D) => shadeCrown(level, crownShade) } : {}),
    });
    const webp = await webpImages(new Uint8Array(raw));
    return { bytes: Buffer.from(webp), report: inspectGlb(webp), slots: [...currentSlots].sort() };
  };

  const levelsByLod = new Map<number, { object: Object3D; distance: number; name?: string }>();
  for (const level of group.levels) {
    const match = /_LOD(\d+)$/u.exec(level.object.name ?? level.object.userData?.lodName ?? "");
    const lodNumber = match ? Number(match[1]) : null;
    if (lodNumber !== null && lodNumber <= 2)
      levelsByLod.set(lodNumber, {
        object: level.object,
        distance: level.distance,
        name: level.object.name,
      });
  }
  for (const lod of lods)
    if (!levelsByLod.has(lod))
      throw new Error(
        `bakeSeedThree: ${sp.name} has no LOD${lod} level (available: ${[...levelsByLod.keys()].sort().join(", ")})`,
      );

  const configForHash = {
    controls: normalized.controls,
    lod: normalizedLod,
    materials: Object.keys(rawMaterials).length > 0 ? overrides.suffix : "",
    ...(crownShade === CROWN_SHADE ? {} : { crownShade }),
  };
  const tag =
    Object.keys(normalized.controls).length === 0 &&
    Object.keys(normalizedLod).length === 0 &&
    crownShade === CROWN_SHADE &&
    overrides.suffix === ""
      ? ""
      : `-c${createHash("sha256").update(JSON.stringify(configForHash)).digest("hex").slice(0, 8)}`;
  await mkdir(options.out, { recursive: true });
  const baseName = `${seedThreeKind}-${kebabSpecies(species)}-${seed}`;
  const built: {
    readonly lod: number;
    readonly lods: readonly number[];
    readonly file: string;
    readonly bytes: Buffer;
    readonly report: IGlbReport;
    readonly slots: SeedThreeSlot[];
  }[] = [];
  if (options.lodChain) {
    const selected = lods.map((lodValue) => ({
      lod: lodValue,
      level: levelsByLod.get(lodValue) as { object: Object3D; distance: number; name?: string },
    }));
    const result = await exportOne(selected);
    const suffix = lods.join("-");
    built.push({
      lod: lods[0] as number,
      lods,
      file: path.join(options.out, `${baseName}${tag}-lod${suffix}.glb`),
      ...result,
    });
  } else {
    for (const lodValue of lods) {
      const result = await exportOne([
        {
          lod: lodValue,
          level: levelsByLod.get(lodValue) as { object: Object3D; distance: number; name?: string },
        },
      ]);
      built.push({
        lod: lodValue,
        lods: [lodValue],
        file: path.join(options.out, `${baseName}${tag}-lod${lodValue}.glb`),
        ...result,
      });
    }
  }
  const entries: IBakeSeedThreeEntry[] = [];
  for (const item of built) {
    const metadata = {
      species,
      name: sp.name,
      generator: info.generator,
      seed,
      lod: item.lod,
      lods: item.lods,
      materialSlots: item.slots,
      license: "MIT (SeedThree code); textures CC0 / donor-generated",
      wind: "donor wind is a TSL shader effect and is not exported",
      impostor: "donor far impostor needs a renderer and is not part of this bake",
    };
    const bytes = withSeedThreeMetadata(item.bytes, metadata);
    await writeAtomic(item.file, bytes);
    entries.push({
      lod: item.lod,
      path: item.file,
      triangles: item.report.triangles,
      bounds: item.report.bounds,
      bytes: bytes.byteLength,
      species,
      name: sp.name,
      generator: info.generator,
      materialSlots: item.slots,
      warnings,
      lods: item.lods,
    });
  }
  return entries;
}

/** The Asset Library control panel entries for all SeedThree elements. */
export function seedThreeCatalogControls(): Record<string, ISeedThreeControl[]> {
  const controls: ISeedThreeControl[] = [];
  const runtimeOnly = new Set([
    "barkFlat",
    "barkDamage",
    "frondGreenTint",
    "frondDryTint",
    "frondDryestTint",
    "frondDryness",
  ]);
  const species = seedThreeSpecies();
  for (const info of species) {
    const schema = getSchema(info.key);
    const only = [info.id];
    for (const entry of schema.shape) {
      if (!entry.key) continue;
      controls.push(schemaEntryControl(entry, entry.name, "Shape", only));
    }
    for (const entry of schema.global) {
      if (!entry.key || entry.key === "seed" || runtimeOnly.has(entry.key)) continue;
      controls.push(schemaEntryControl(entry, entry.name, "Plant", only));
    }
    const slotLabels: Record<string, string> = {
      bark: "Bark",
      leaves: "Leaf",
      fruit: "Fruit",
      blooms: "Bloom",
      skin: "Skin",
      cork: "Cork",
      spines: "Spine",
    };
    for (const slot of info.materialSlots) {
      const label = slotLabels[slot];
      if (!label) continue;
      const keyPrefix =
        slot === "leaves"
          ? "leaf"
          : slot === "spines"
            ? "spine"
            : slot === "blooms"
              ? "bloom"
              : slot;
      controls.push(
        {
          key: `${keyPrefix}Color`,
          label: `${label} color`,
          type: "color",
          group: "Materials",
          default: "#ffffff",
          only,
        },
        {
          key: `${keyPrefix}Roughness`,
          label: `${label} roughness`,
          type: "range",
          group: "Materials",
          min: 0,
          max: 1,
          step: 0.01,
          only,
        },
      );
    }
    if (hasCrown(speciesConfig(info.key)))
      controls.push({
        key: "crownShade",
        label: "Crown shade",
        type: "range",
        group: "Materials",
        min: 0,
        max: 1,
        step: 0.05,
        default: CROWN_SHADE,
        only,
      });
    const lodEntries = new Map(schema.lod.map((entry) => [entry.key, entry]));
    for (const key of ["meshQuality", "lod1Dist", "lod2Dist"] as const) {
      const entry = lodEntries.get(key);
      if (!entry || entry.min === undefined || entry.max === undefined) continue;
      controls.push({
        key,
        label: entry.name,
        type: "range",
        group: "LOD",
        min: entry.min,
        max: entry.max,
        step: entry.step ?? 1,
        default: entry.default as number,
        only,
      });
    }
  }
  return { [seedThreeKind]: controls };
}

/**
 * The donor schema for a species, for programmatic control discovery: shape, advanced, global and LOD controls.
 * @constraint the donor schema includes shader-only entries (barkFlat, barkDamage, frond tints/dryness) that bakeSeedThree rejects with an explicit not-exported error; LODs are 0 to 2
 * @situation inspect SeedThree species controls, ranges, select options and LOD settings before baking
 * @requires npm i -D @threenative/procedural-environment
 * @example seedThreeControls("whiteOak").shape.map((entry) => entry.key);
 */
export function seedThreeControls(speciesInput: string): {
  readonly species: string;
  readonly shape: readonly ISeedThreeControlSchemaEntry[];
  readonly advanced: readonly ISeedThreeControlSchemaEntry[];
  readonly global: readonly ISeedThreeControlSchemaEntry[];
  readonly lod: ISeedThreeSchema["lod"];
} {
  const species = requireSpeciesKey(speciesInput);
  const schema = getSchema(species);
  return {
    species,
    shape: schema.shape,
    advanced: schema.advanced,
    global: schema.global,
    lod: schema.lod,
  };
}

/** What a prepared/live SeedThree asset source looks like without throwing. */
export { seedThreeAssetsAvailable };
