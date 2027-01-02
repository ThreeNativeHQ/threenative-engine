import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";
import { Box3, type BufferGeometry, type Group, type Mesh, type MeshStandardMaterial } from "three";
import Arbor, { type IArborPart, type IArborPreset, type IArborTree } from "../vendor/arbor.js";
import ForestKit, {
  type IForestKitMesh,
  type IForestKitPreset,
} from "../vendor/forest-kit/index.js";
import Outcrop from "../vendor/outcrop.js";
import { BIOMES, type IEnvironmentBiome } from "./biomes.js";
import {
  type IBakeCargoShipOptions,
  buildCargoShip,
  cargoShipAccent,
  cargoShipCraneAngle,
  cargoShipHatchAngle,
  cargoShipHatchModules,
  cargoShipKind,
  cargoShipLengths,
  cargoShipModules,
} from "./cargo-ship.js";
import { type IBakeCityOptions, buildCity, cityModules, exportStaticGlb } from "./city.js";
import {
  type IBakeDesertCourtyardOptions,
  buildCourtyard,
  courtyardId,
  courtyardModules,
  resolveCourtyard,
} from "./desert-courtyard.js";
import {
  type IBakeFrontierOptions,
  buildFrontier,
  frontierAccent,
  frontierModules,
} from "./frontier.js";
import {
  type IBakeGroundOptions,
  buildGround,
  buildGroundTexture,
  groundBiomes,
  groundKind,
  groundModules,
  resolveGround,
} from "./ground.js";
import {
  type IBakeLogisticsOptions,
  buildLogistics,
  logisticsAccent,
  logisticsModules,
  logisticsShelfCount,
} from "./logistics.js";
import { buildMeadowPlant, meadowFullness, meadowLeafTint, meadowPlants } from "./meadow-plants.js";
import {
  type IBakeMechanismOptions,
  buildMechanism,
  litMechanismModules,
  mechanismAccent,
  mechanismModules,
} from "./mechanisms.js";
import type { IBakeNarvaOptions } from "./narva-kit.js";
import { buildNarva, narvaKind, narvaModules, resolveNarva } from "./narva.js";
import {
  type IBakePickupOptions,
  buildPickup,
  flatPickupModules,
  pickupAccent,
  pickupModules,
} from "./pickups.js";
import { procThreeTreeNotice } from "./procthreetree-notice.js";
import { type IBakeRailOptions, buildRail, railAccent, railModules } from "./rail.js";
import { type IScan, barkScan, coverScan, detailScan, foliageHook } from "./scans.js";
import { type IBakeSportsOptions, buildSports, sportsDimensions, sportsModules } from "./sports.js";
import {
  type IStaticKitMaterialOptions,
  applyMaterialOverrides,
  prepareMaterialOverrides,
  resolveWoodFinish,
  staticKitTexture,
} from "./static-kit-materials.js";
import { setKitMaterialSlot, staticKitMaterials } from "./static-kit-mesh.js";
import {
  type IBakeStationOptions,
  buildStation,
  stationAccent,
  stationModules,
  stationRoofModules,
} from "./station.js";
import { type IBakeTavernOptions, buildTavern, tavernAccent, tavernModules } from "./tavern.js";
import {
  type TreeCondition,
  conditionBark,
  conditionedTree,
  conditionedTrees,
  treeConditions,
} from "./tree-condition.js";
import { leafNormal, rgbaWebp, webpImages } from "./webp.js";
import {
  type IBakeWorkshopOptions,
  buildWorkshop,
  deskLampTilt,
  workshopAccent,
  workshopHeights,
  workshopLitModules,
  workshopModules,
  workshopOpeningModules,
  workshopSeatCounts,
  workshopShelfCount,
  workshopWidths,
  workshopWoodless,
} from "./workshop.js";

export type { IEnvironmentBiome } from "./biomes.js";
export type { IBakeCityOptions } from "./city.js";
export type { IBakeDesertCourtyardOptions, CourtyardFinish } from "./desert-courtyard.js";
export type { IBakeFrontierOptions } from "./frontier.js";
export type { IBakeCargoShipOptions } from "./cargo-ship.js";
export type { IBakeNarvaOptions, NarvaSeason, NarvaSlot, NarvaState } from "./narva-kit.js";
export type { IBakeLogisticsOptions } from "./logistics.js";
export type { IBakeMechanismOptions } from "./mechanisms.js";
export type { IBakePickupOptions } from "./pickups.js";
export type { IBakeRailOptions } from "./rail.js";
export type { IBakeSportsOptions } from "./sports.js";
export type { IBakeStationOptions } from "./station.js";
export type {
  IProceduralMaterialOverride,
  IStaticKitMaterialOptions,
  WoodFinish,
} from "./static-kit-materials.js";
export type { IBakeTavernOptions } from "./tavern.js";
export type { IBakeWorkshopOptions } from "./workshop.js";

export interface IVegetationPreset {
  readonly id: string;
  readonly name: string;
  readonly latin?: string;
  /** `tree`, `cover` (grass, fern, flower, shrub) or `debris` (log, twig, litter, stone). */
  readonly kind: string;
}

export interface IBakeVegetationOptions {
  /** Directory the GLBs are written to; created when missing. */
  readonly out: string;
  /** A preset id from `vegetationPresets()`. */
  readonly preset: string;
  /** An integer. The same preset and seed always write the same bytes. Default 1. */
  readonly seed?: number;
  /** Levels of detail to write, each 0 (full) to 2 (far). Default `[0]`. */
  readonly lods?: readonly number[];
  /**
   * A patch over the preset, so a game changes a species' form and leaf card with no package edit:
   * `levels`, `leaves` and `tex.cells` merge row by row into the preset's own rows, and any other key
   * replaces the preset's value. Each key must name a field the preset has. The file names carry a
   * hash of the patch, so a formed bake never overwrites the stock one.
   */
  readonly form?: Readonly<Record<string, unknown>>;
  /**
   * A PNG the leaves draw instead of Arbor's drawn card, as an atlas laid out on the preset's
   * `tex.grid` (cell 0 top-left, row by row); `form` picks the grid and each leaf row's `cells`.
   * The file names carry a hash of its bytes.
   */
  readonly leafImage?: string;
  /**
   * The longest side of Arbor's drawn leaf card, in pixels; Arbor draws 1024. A far level is drawn
   * at a few pixels on screen, so a 1024 px card is bytes the frame never shows. A game's own
   * `leafImage` is always used as given, and the two together throw.
   */
  readonly leafSize?: number;
  /**
   * A PNG painted on the bark instead of Arbor's drawn one, for a species whose trunk is the whole
   * silhouette (`saguaro`): the drawn bark is a flat pinstripe, and no photograph of a ribbed
   * column is in the preset. The file names carry a hash of its bytes.
   */
  readonly barkImage?: string;
  /**
   * The bark's relief as a glTF tangent-space normal PNG, drawn against `barkImage`.
   *
   * Arbor's own bark normal belongs to its drawn bark and is dropped when `barkImage` replaces it,
   * so without this the trunk keeps a smooth surface and a ribbed column loses its ribs. Throws
   * without `barkImage`, because a relief with no albedo to show is a caller's mistake.
   */
  readonly barkNormalImage?: string;
  /**
   * `"scans"` (the default) wraps bark and forest-kit wood and stone in a Poly Haven CC0 scan, and
   * draws leaves, blades, fronds and needles from CC0 leaf scans, where one fits (the bake's `scan`
   * and `leafScan` name them); `"generated"` keeps the generator's own texture, byte for byte, as the
   * raw Arbor and forest-kit pages draw it.
   */
  readonly textures?: "scans" | "generated";
  /**
   * A tree out of leaf: `"winter"` is the living tree's bare crown, `"dead"` a grey snag with snapped
   * limbs, `"charred"` a burnt, shortened one. The same seed keeps the living tree's trunk and limbs.
   * A trunk with a crown of limbs only; a palm, cactus, yucca, bamboo, cover or debris throws. A `barkImage` is worn as drawn.
   */
  readonly condition?: TreeCondition;
  /** Share of the limbs snapped to a stub, 0 to 1. Default 0 winter, 0.51 dead, 0.75 charred. */
  readonly breakage?: number;
  /** A fungus's own choices; throws on any other preset. */
  readonly fungi?: {
    /** Mushrooms in the cluster, 1 to 12. */
    readonly count?: number;
    /** The cap's colour, `#rrggbb`. */
    readonly capColor?: string;
  };
}

export interface IEnvironmentBake {
  readonly bounds: {
    readonly max: readonly [number, number, number];
    readonly min: readonly [number, number, number];
  };
  readonly lod: number;
  readonly path: string;
  readonly triangles: number;
  /** Material override keys used by a static kit module. */
  readonly materialSlots?: readonly string[];
  /** The Poly Haven scan the bark or wood wears, absent when the texture is generated. */
  readonly scan?: string;
  /**
   * The scanned foliage sprites the leaves, blades or fronds wear (`+` between several), absent when
   * the leaf card is Arbor's drawing or a game's leafImage.
   */
  readonly leafScan?: string;
  /**
   * A rock's material inputs: Outcrop's ROCK_TEXTURES profile, metres per repeat, and the two lossless WebPs
   * its triplanar material samples (detail: rgb albedo multiplier, a roughness; normal: rgb
   * tangent normal, a height). The GLB's `_ROCK`, `_COVER` and `_WET` attributes are the rest.
   */
  readonly rock?: {
    readonly texture: string;
    readonly tile: number;
    readonly detail: string;
    readonly normal: string;
  };
}

const MAX_LOD = 2;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * List every preset a bake can grow: id, name, latin name and kind.
 * Trees and cover come from Arbor; the `debris` rows (log, stump, twig, branch, leaflitter, rock)
 * and the extra cover rows (reeds, tussock, seedgrass, clover, dock, plume) come from forest-kit. The
 * fungi (flyagaric, porcini, chanterelle, morel, inkcap, puffball) are cover rows too.
 * @situation list the oak, pine, spruce, palm and other tree species a bake can grow
 * @situation choose a tree species id for bakeVegetation or a terrain arbor: species
 * @situation what deadwood, leaf litter, boulders, reeds and tussocks can I bake for a forest floor
 * @constraint ids come from the vendored Arbor and forest-kit presets; trees are kind "tree", grass, ferns and flowers are kind "cover", deadwood, litter and stone are kind "debris"
 * @requires npm i -D @threenative/procedural-environment
 * @example vegetationPresets().filter((p) => p.kind === "debris").map((p) => p.id);
 */
export function vegetationPresets(): IVegetationPreset[] {
  return [
    ...Object.values(Arbor.PRESETS).map(({ id, name, latin, kind }) => ({
      id,
      name,
      ...(latin ? { latin } : {}),
      kind,
    })),
    ...Object.entries(ForestKit.PRESETS).map(([id, preset]) => ({
      id,
      name: preset.name,
      ...(preset.latin ? { latin: preset.latin } : {}),
      kind: preset.kind,
    })),
  ];
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        (row[j] as number) + 1,
        (next[j - 1] as number) + 1,
        (row[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length] as number;
}

/** The ids closest to `id`, for an error message. */
function nearestPresets(
  id: string,
  count = 3,
  candidates = [...Object.keys(Arbor.PRESETS), ...Object.keys(ForestKit.PRESETS)],
): string[] {
  return candidates
    .map((candidate) => ({
      candidate,
      score: candidate.includes(id) || id.includes(candidate) ? 0 : distance(id, candidate),
    }))
    .sort((a, b) => a.score - b.score || a.candidate.localeCompare(b.candidate))
    .slice(0, count)
    .map((entry) => entry.candidate);
}

/** The preset with a game's form patch merged in: list rows merge by index, other keys replace. */
function withForm(
  id: string,
  source: IArborPreset,
  form: Readonly<Record<string, unknown>> | undefined,
): IArborPreset {
  if (form === undefined) return source;
  const base: Record<string, unknown> = source;
  const rows = (key: string, own: unknown, patch: unknown): unknown[] => {
    const list = (own ?? []) as Record<string, unknown>[];
    if (!Array.isArray(patch))
      throw new Error(`bakeVegetation: form.${key} must be a list of rows`);
    if (patch.length > list.length)
      throw new Error(
        `bakeVegetation: form.${key} has ${patch.length} rows; ${id} has ${list.length}`,
      );
    return list.map((row, i) => ({ ...row, ...((patch[i] as object | undefined) ?? {}) }));
  };
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(form)) {
    if (!Object.hasOwn(base, key))
      throw new Error(
        `bakeVegetation: form key "${key}" is not a field of ${id}: ${Object.keys(base).join(", ")}`,
      );
    if (key === "levels" || key === "leaves") merged[key] = rows(key, base[key], value);
    else if (key === "tex") {
      const own = base.tex as { cells?: unknown[] };
      const patch = value as { cells?: unknown };
      merged.tex = {
        ...own,
        ...patch,
        ...(patch.cells === undefined ? {} : { cells: rows("tex.cells", own.cells, patch.cells) }),
      };
    } else merged[key] = value;
  }
  return merged as IArborPreset;
}

/**
 * Arbor numbers its atlas cells from the bottom row up (it paints and stores its own card bottom-up),
 * while a game's `leafImage` numbers them from the top-left. Each leaf row's cells are flipped by row,
 * so cell 0 of a game's image is its top-left cell, as the option says.
 */
function topDownCells(source: IArborPreset): IArborPreset {
  const [cols, rows] = source.tex?.grid ?? [1, 1];
  const flip = (cell: number): number =>
    (rows - 1 - Math.floor(cell / cols)) * cols + (cell % cols);
  return {
    ...source,
    leaves: source.leaves?.map((row) =>
      row.cells === undefined ? row : { ...row, cells: row.cells.map(flip) },
    ),
  };
}

/** A game's PNG, read once, or the throw that names the option and the file that is not one. */
async function imageOf(
  file: string,
  option: "leafImage" | "barkImage" | "barkNormalImage",
): Promise<Uint8Array> {
  const image = await readFile(file);
  if (!image.subarray(0, 8).equals(PNG_SIGNATURE))
    throw new Error(`bakeVegetation: ${option} ${file} is not a PNG`);
  return image;
}

/**
 * The leaf image (the game's PNG, else Arbor's card as WebP with a normal map cooked from its own
 * leaves and veins, else none for a leafless preset such as `saguaro`) and the scans its leaves
 * were drawn from.
 *
 * `size` only ever shrinks Arbor's own card. A game's atlas is used as the game drew it, because a
 * cell index and a pixel grid only agree at the size the game authored.
 */
async function leafOf(
  source: IArborPreset,
  image: Uint8Array | undefined,
  size: number | undefined,
  scans: boolean,
): Promise<{ leaf?: Uint8Array; leafNormal?: Uint8Array; leafScan?: string }> {
  if (image !== undefined) return { leaf: image };
  if (!source.leaves?.length) return {};
  const scanned = scans ? await foliageHook(source) : undefined;
  const drawn = Arbor.leafTexture(source, {
    createCanvas,
    ...(scanned ? { hook: scanned.hook } : {}),
  });
  const { width, height, data } = drawn;
  const longest = Math.max(width, height);
  const outWidth =
    size === undefined || longest <= size ? width : Math.round((width * size) / longest);
  const leafScan = [...(scanned?.used ?? [])].sort().join("+");
  return {
    ...(leafScan ? { leafScan } : {}),
    leaf: await rgbaWebp(width, height, data, false, outWidth),
    // Half resolution: a normal cooked from a blurred height loses nothing visible at 512 px, and
    // it was the largest map a tree carried (PRD-900 compression study).
    leafNormal: await rgbaWebp(
      width,
      height,
      leafNormal(width, height, data),
      false,
      outWidth >> 1,
    ),
  };
}

/**
 * The bark images: a game's photographed albedo and relief, else a Poly Haven scan, else Arbor's
 * drawn pair as WebP.
 *
 * Arbor's normal is drawn against its own bark, so a game's albedo drops it: keeping it would shade
 * a photographed surface with grooves that are not in the picture.
 */
async function barkOf(
  source: IArborPreset,
  albedo: Uint8Array | undefined,
  normal: Uint8Array | undefined,
  scans: boolean,
): Promise<{ bark?: Uint8Array; barkNormal?: Uint8Array; scan?: string }> {
  if (albedo !== undefined)
    return normal === undefined ? { bark: albedo } : { bark: albedo, barkNormal: normal };
  if (source.noBark) return {};
  const scan = scans ? await barkScan(source.bark) : undefined;
  if (scan) return { bark: scan.color, barkNormal: scan.normal, scan: scan.id };
  const drawn = Arbor.barkTexture(source.bark);
  return {
    bark: await rgbaWebp(drawn.width, drawn.height, drawn.color),
    barkNormal: await rgbaWebp(drawn.width, drawn.height, drawn.normal),
  };
}

/**
 * The preset's source and the validated seed and lods, or the throw that names what is wrong.
 * forest-kit presets carry no leaf card, so a form patch or a leaf image on one is the mistake.
 */
function resolveBake(
  preset: string,
  options: IBakeVegetationOptions,
): {
  arbor: IArborPreset | null;
  forest: IForestKitPreset | null;
  lods: readonly number[];
  seed: number;
} {
  const seed = options.seed ?? 1;
  const lods = options.lods ?? [0];
  const arbor = Object.hasOwn(Arbor.PRESETS, preset)
    ? (Arbor.PRESETS[preset] as IArborPreset)
    : null;
  const forest =
    arbor === null && Object.hasOwn(ForestKit.PRESETS, preset)
      ? (ForestKit.PRESETS[preset] as IForestKitPreset)
      : null;
  if (arbor === null && forest === null)
    throw new Error(
      `bakeVegetation: unknown preset "${preset}". Nearest ids: ${nearestPresets(preset).join(", ")}. Call vegetationPresets() for the full list.`,
    );
  if (
    forest !== null &&
    (options.form !== undefined ||
      options.leafImage !== undefined ||
      options.barkImage !== undefined ||
      options.barkNormalImage !== undefined)
  )
    throw new Error(
      `bakeVegetation: form, leafImage and the bark images patch an Arbor preset, and "${preset}" is a forest-kit ${forest.kind} with no bark or leaf card to patch`,
    );
  if (options.leafSize !== undefined) {
    if (!Number.isInteger(options.leafSize) || options.leafSize < 16)
      throw new Error(
        `bakeVegetation: leafSize must be an integer of at least 16 pixels, got ${options.leafSize}`,
      );
    if (options.leafImage !== undefined)
      throw new Error(
        `bakeVegetation: leafSize ${options.leafSize} cannot resize leafImage ${options.leafImage}; a game's atlas is used as drawn`,
      );
  }
  if (options.barkNormalImage !== undefined && options.barkImage === undefined)
    throw new Error(
      `bakeVegetation: barkNormalImage ${options.barkNormalImage} has no barkImage to shade; pass the albedo it was drawn for`,
    );
  checkSeedAndLods("bakeVegetation", seed, lods);
  checkCondition(preset, arbor, options);
  checkFungi(preset, forest, options.fungi);
  return { arbor, forest, lods, seed };
}

function checkCondition(
  preset: string,
  arbor: IArborPreset | null,
  { breakage, condition, leafImage, leafSize }: IBakeVegetationOptions,
): void {
  if (condition === undefined) {
    if (breakage !== undefined)
      throw new Error("bakeVegetation: breakage needs a condition (winter, dead or charred)");
    return;
  }
  if (!Object.hasOwn(treeConditions, condition))
    throw new Error(
      `bakeVegetation: unknown condition "${condition}". Conditions: ${Object.keys(treeConditions).join(", ")}.`,
    );
  if (!conditionedTrees().includes(preset))
    throw new Error(
      `bakeVegetation: "${preset}" has no branches to strip${arbor?.kind === "tree" ? "" : "; a condition is for a tree"}. Trees: ${conditionedTrees().join(", ")}.`,
    );
  if (leafImage !== undefined || leafSize !== undefined)
    throw new Error(
      `bakeVegetation: a ${condition} tree has no leaves, so leafImage and leafSize do nothing`,
    );
  if (breakage !== undefined && !(Number.isFinite(breakage) && breakage >= 0 && breakage <= 1))
    throw new Error(`bakeVegetation: breakage must be 0 to 1, got ${breakage}`);
}

function checkFungi(
  preset: string,
  forest: IForestKitPreset | null,
  fungi: IBakeVegetationOptions["fungi"],
): void {
  if (fungi === undefined) return;
  if (forest?.slot !== "fungus")
    throw new Error(`bakeVegetation: "${preset}" is not a fungus, so it takes no fungi options`);
  for (const key of Object.keys(fungi))
    if (key !== "count" && key !== "capColor")
      throw new Error(`bakeVegetation: unknown fungi key "${key}". Keys: count, capColor.`);
  const { capColor, count } = fungi;
  if (count !== undefined && !(Number.isInteger(count) && count >= 1 && count <= 12))
    throw new Error(`bakeVegetation: fungi.count must be an integer 1 to 12, got ${count}`);
  if (capColor !== undefined && !/^#[0-9a-f]{6}$/iu.test(capColor))
    throw new Error(`bakeVegetation: fungi.capColor must be #rrggbb, got "${capColor}"`);
}

function checkSeedAndLods(caller: string, seed: number, lods: readonly number[]): void {
  if (!Number.isInteger(seed)) throw new Error(`${caller}: seed must be an integer, got ${seed}`);
  if (lods.length === 0 || lods.some((lod) => !Number.isInteger(lod) || lod < 0 || lod > MAX_LOD))
    throw new Error(
      `${caller}: lods must be a non-empty list of integers 0 to ${MAX_LOD}, got [${lods}]`,
    );
  if (new Set(lods).size !== lods.length) throw new Error(`${caller}: lods repeat: [${lods}]`);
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

/**
 * Bake a procedural tree (Arbor) to GLBs, one per level of detail, ready for ctx.assets.model.
 * Each GLB carries the _WIND vertex attribute, COLOR_0 and TEXCOORD_0 and embeds WebP textures:
 * Arbor trees and cover wear a CC0 bark scan and alpha-masked leaves, blades, fronds and needles
 * painted from CC0 leaf scans; forest-kit wood and stone wear a grey CC0 detail scan, and forest-kit
 * cover and leaf litter a grey CC0 blade or leaf scan, each over the kit's COLOR_0 palette.
 * @situation generate a procedural tree, an oak, pine, spruce, palm or any forest species as a GLB
 * @situation procedural oak tree GLB with level of detail for a game forest
 * @situation tree GLB for Unity, Unreal or Godot, with wind weights in a _WIND attribute
 * @situation a fallen mossy log and leaf litter on the forest floor, with a stump, twigs and boulders
 * @situation reeds and cattails at a pond edge, or sedge tussocks, clover and seeding grass as cover
 * @situation bake swaying trees to GLB props for the scene
 * @alias trees
 * @alias palm trees
 * @alias street trees along a road
 * @alias bushes
 * @alias shrubs
 * @alias bushes and shrubs
 * @alias grass, flowers and ferns as ground cover
 * @situation a dead, burnt or leafless winter tree for a graveyard, a battlefield or a forest after a fire
 * @situation mushrooms and toadstools on the forest floor, such as fly agaric, porcini and morels
 * @alias dead trees, fallen logs and stumps
 * @alias bare tree without leaves
 * @alias mushrooms
 * @alias low poly tree with level of detail
 * @alias realistic textured tree model
 * @alias foliage
 * @alias foliage and vegetation models
 * @alias pine, oak or spruce forest trees
 * @alias grass tufts and clumps
 * @constraint fails closed: an unknown preset throws naming the nearest ids, the seed must be an integer and each lod 0 to 2
 * @constraint the same preset, seed and lods write identical bytes; files are written atomically (temporary file, then rename)
 * @constraint bake-time only, so keep it a dev dependency; the game owns the look and the sway (a TSL render/wind.ts reading _WIND), because Arbor.three is not shipped
 * @constraint _WIND is vec4 (trunk sway, branch sway, flutter, phase): forest-kit sway is flutter in z, and debris writes all four zero
 * @constraint textures default to "scans" (the bake's `scan` and `leafScan` name them); nine presets with no fitting CC0 leaf scan (ginkgo, palms, banana, joshua, flowers, elephantear) keep Arbor's drawn leaf card; textures: "generated" keeps every generator texture byte for byte
 * @constraint condition (winter, dead, charred) strips a branched tree and keeps the living tree's trunk and limbs for the same seed; breakage 0 to 1 sets the share of snapped limbs; palms, cacti, bamboo, joshua, cover and debris throw
 * @constraint a fungus has one opaque material, fungus, coloured by COLOR_0; fungi: { count, capColor } sets the cluster and the cap and throws on any other preset
 * @constraint form, leafImage, barkImage and barkNormalImage patch an Arbor preset only; a forest-kit debris or cover preset throws when given any
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeVegetation({ preset: "oak", seed: 7, lods: [0, 1], out: "assets/trees" });
 * @example await bakeVegetation({ preset: "log", seed: 3, out: "assets/debris" });
 * @example await bakeVegetation({ preset: "oak", seed: 7, condition: "dead", breakage: 0.6, out: "assets/trees" });
 * @example await bakeVegetation({ preset: "flyagaric", seed: 2, fungi: { count: 3 }, out: "assets/cover" });
 */
export async function bakeVegetation(options: IBakeVegetationOptions): Promise<IEnvironmentBake[]> {
  const { preset, out } = options;
  const { arbor, forest, lods, seed } = resolveBake(preset, options);
  const scans = options.textures !== "generated";
  if (forest !== null) {
    const [scan, cover] = scans ? [await detailScan(preset), await coverScan(preset)] : [];
    return bakeForestKit(preset, forest, { cover, fungi: options.fungi, lods, out, scan, seed });
  }
  const formed = withForm(preset, arbor as IArborPreset, options.form);
  const source = options.leafImage === undefined ? formed : topDownCells(formed);
  const images = {
    bark:
      options.barkImage === undefined ? undefined : await imageOf(options.barkImage, "barkImage"),
    barkNormal:
      options.barkNormalImage === undefined
        ? undefined
        : await imageOf(options.barkNormalImage, "barkNormalImage"),
    leaf:
      options.leafImage === undefined ? undefined : await imageOf(options.leafImage, "leafImage"),
  };
  // A game's own art must never overwrite the stock bake of the same preset and seed, so every
  // image and the form patch carry into the file name.
  const patch = createHash("sha256")
    .update(JSON.stringify(options.form ?? null))
    .update(`leaf${options.leafSize ?? 0}`);
  for (const image of [images.leaf, images.bark, images.barkNormal])
    if (image !== undefined) patch.update(image);
  const { breakage, condition } = options;
  const state = `${condition ? `-${condition}` : ""}${breakage === undefined ? "" : `-b${breakage}`}`;
  const tag =
    options.form === undefined &&
    options.leafSize === undefined &&
    Object.values(images).every((image) => image === undefined)
      ? ""
      : `-f${patch.digest("hex").slice(0, 8)}`;
  const leafy = condition === undefined ? source : { ...source, leaves: [] };
  const {
    leaf,
    leafNormal: leafRelief,
    leafScan,
  } = await leafOf(leafy, images.leaf, options.leafSize, scans);
  const { scan, ...barkImages } = await barkOf(source, images.bark, images.barkNormal, scans);
  const stockBark = images.bark === undefined;
  if (stockBark) barkImages.bark = await conditionBark(barkImages.bark, condition);
  const textures = {
    ...barkImages,
    ...(leaf ? { leaf } : {}),
    ...(leafRelief ? { leafNormal: leafRelief } : {}),
  };
  const named = { ...(scan ? { scan } : {}), ...(leafScan ? { leafScan } : {}) };
  await mkdir(out, { recursive: true });
  const baked: IEnvironmentBake[] = [];
  for (const lod of lods) {
    const tree =
      condition === undefined
        ? Arbor.generate(source, { seed, lod })
        : conditionedTree(source, { breakage, condition, lod, seed, stockBark });
    const file = path.join(out, `${preset}-${seed}${state}${tag}-lod${lod}.glb`);
    await writeAtomic(file, Arbor.toGLB(tree, textures));
    baked.push({
      bounds: { max: tree.bounds.max, min: tree.bounds.min },
      lod,
      path: file,
      triangles: tree.triangles,
      ...named,
    });
  }
  return baked;
}

/** The caller's cluster and cap in the file name, so a variant never overwrites the stock bake. */
function fungiTag({ capColor, count }: IBakeVegetationOptions["fungi"] = {}): string {
  const cluster = count === undefined ? "" : `-n${count}`;
  return capColor === undefined ? cluster : `${cluster}-c${capColor.slice(1).toLowerCase()}`;
}

const fungiNotice = procThreeTreeNotice("Fungus");

const EMPTY_PART: IArborPart = {
  color: new Float32Array(0),
  index: new Uint32Array(0),
  normal: new Float32Array(0),
  position: new Float32Array(0),
  uv: new Float32Array(0),
  wind: new Float32Array(0),
};

/**
 * A GeoBuilder's arrays as Arbor's part. forest-kit's float sway is how far the vertex moves under a
 * unit wind, which is Arbor's `_WIND.z` leaf flutter; its w phase stays 0 and the ground debris
 * generators leave all four zero.
 */
function toPart(mesh: IForestKitMesh): IArborPart {
  const wind = new Float32Array(mesh.wind.length * 4);
  for (let i = 0; i < mesh.wind.length; i++) wind[i * 4 + 2] = mesh.wind[i] as number;
  return {
    color: new Float32Array(mesh.col),
    index: new Uint32Array(mesh.idx),
    normal: new Float32Array(mesh.nor),
    position: new Float32Array(mesh.pos),
    uv: new Float32Array(mesh.uv),
    wind,
  };
}

/** One forest-kit generator in Arbor's tree shape, so both bakes go through one GLB writer. */
function forestKitTree(
  id: string,
  preset: IForestKitPreset,
  options: { lod: number; seed: number; onBark: boolean } & IBakeVegetationOptions["fungi"],
): IArborTree {
  const mesh = preset.generate(options);
  if (mesh.idx.length === 0)
    throw new Error(`bakeVegetation: "${id}" baked no triangles at lod ${options.lod}`);
  const part = toPart(mesh);
  const min: [number, number, number] = [
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ];
  const max: [number, number, number] = [
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];
  for (let i = 0; i < part.position.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const value = part.position[i + k] as number;
      if (value < (min[k] as number)) min[k] = value;
      if (value > (max[k] as number)) max[k] = value;
    }
  const { onBark } = options;
  return {
    bark: onBark ? part : EMPTY_PART,
    bounds: { max, min },
    leaves: onBark ? EMPTY_PART : part,
    preset: { bark: "", id, name: preset.name },
    triangles: mesh.idx.length / 3,
    ...(preset.slot === undefined ? {} : { notice: fungiNotice, slot: preset.slot }),
  };
}

/**
 * A forest-kit preset's GLBs: COLOR_0 times Arbor's untextured factor, or, with a grey scan, that
 * product doubled in COLOR_0 times the scan's multiplier (mean 0.5) plus its normal map, so the
 * palette stays the kit's. Debris wears a
 * wood or stone `scan` on the opaque bark primitive; cover and leaf litter wear a blade or leaf
 * `cover` scan on the double-sided, alpha-masked foliage primitive, so a leaf keeps its cutout.
 */
async function bakeForestKit(
  preset: string,
  source: IForestKitPreset,
  options: {
    lods: readonly number[];
    out: string;
    scan: IScan | undefined;
    cover: IScan | undefined;
    fungi: IBakeVegetationOptions["fungi"];
    seed: number;
  },
): Promise<IEnvironmentBake[]> {
  const grey = options.scan ?? options.cover;
  const onBark = source.part === "bark" && options.cover === undefined;
  const textures =
    grey === undefined
      ? {}
      : onBark
        ? { bark: grey.color, barkNormal: grey.normal }
        : { leaf: grey.color, leafNormal: grey.normal };
  const named = grey === undefined ? {} : { [onBark ? "scan" : "leafScan"]: grey.id };
  // Arbor's toGLB multiplies an untextured part by this factor; a textured part gets none, so it
  // moves into COLOR_0 and the scanned bake keeps the generated look.
  const { fungi } = options;
  const own = fungiTag(fungi);
  const look = source.part === "bark" ? [0.35, 0.28, 0.22] : [0.25, 0.4, 0.12];
  await mkdir(options.out, { recursive: true });
  const baked: IEnvironmentBake[] = [];
  for (const lod of options.lods) {
    const tree = forestKitTree(preset, source, { ...fungi, lod, onBark, seed: options.seed });
    const file = path.join(options.out, `${preset}-${options.seed}${own}-lod${lod}.glb`);
    const part = onBark ? tree.bark : tree.leaves;
    if (grey)
      part.color.set(part.color.map((v, i) => Math.min(1, v * 2 * (look[i % 3] as number))));
    await writeAtomic(file, Arbor.toGLB(tree, textures));
    baked.push({
      bounds: { max: tree.bounds.max, min: tree.bounds.min },
      lod,
      path: file,
      triangles: tree.triangles,
      ...named,
    });
  }
  return baked;
}

/** A vegetation preset, rock form or a built asset module. */
export type EnvironmentKind =
  | "tree"
  | "cover"
  | "debris"
  | "rock"
  | "city"
  | "station"
  | "frontier"
  | "pickup"
  | "mechanism"
  | "rail"
  | "sports"
  | "logistics"
  | "workshop"
  | "tavern"
  | "meadow"
  | typeof narvaKind
  | typeof groundKind
  | "desert-courtyard"
  | typeof cargoShipKind;

export interface IEnvironmentElement {
  readonly id: string;
  readonly name: string;
  readonly latin?: string;
  readonly kind: EnvironmentKind;
  /** Biome ids from `environmentBiomes()` this element belongs in. */
  readonly biomes: readonly string[];
  /** The module's category within its kit. */
  readonly category?: string;
  /** The call that bakes it, ready to paste; a rock's names the filter's biome, else its first. */
  readonly bake: string;
}

export interface IEnvironmentFilter {
  /** A biome id or one of its words ("jungle" finds tropical). */
  readonly biome?: string;
  readonly kind?: EnvironmentKind;
  /** Words that must all appear in the id, name, latin name, kind or biomes ("pine", "red rock"). */
  readonly search?: string;
}

const KINDS: readonly EnvironmentKind[] = [
  "tree",
  "cover",
  "debris",
  "rock",
  "city",
  "station",
  "frontier",
  "pickup",
  "mechanism",
  "rail",
  "sports",
  "logistics",
  "workshop",
  "tavern",
  "meadow",
  courtyardId,
  cargoShipKind,
  narvaKind,
  groundKind,
];

/**
 * Every biome: its id, name, the request words that mean it, the rock surface its rocks wear and
 * the element ids that belong there.
 * @situation which biomes can I bake nature for: forest, desert, jungle, tundra, coast, volcano
 * @situation what trees, plants, debris and rocks belong in a desert or an alpine biome
 * @constraint ids match the Strata terrain kits where they overlap (forest, coastal, alpine, desert, tundra)
 * @requires npm i -D @threenative/procedural-environment
 * @example environmentBiomes().map((biome) => biome.id);
 */
export function environmentBiomes(): IEnvironmentBiome[] {
  return BIOMES.map((biome) => ({ ...biome }));
}

/** A biome id, or the biome one of its words names; throws naming the nearest ids. */
function biomeOf(caller: string, word: string): IEnvironmentBiome {
  const key = word.toLowerCase();
  const hit =
    BIOMES.find((biome) => biome.id === key) ?? BIOMES.find((biome) => biome.words.includes(key));
  if (hit !== undefined) return hit;
  const ids = BIOMES.map((biome) => biome.id);
  throw new Error(
    `${caller}: unknown biome "${word}". Nearest ids: ${nearestPresets(key, 3, ids).join(", ")}. Biomes: ${ids.join(", ")}.`,
  );
}

/**
 * Find the nature elements to bake, by biome, kind or words: trees, ground cover, forest-floor
 * debris and rock forms (boulders, cliffs, sea stacks, mesas, arches, mountains), each with the
 * exact bake call.
 * @situation what can I bake for a desert, a jungle, a coast, a tundra or a volcanic island
 * @situation list the rocks, cliffs and mountains for a biome, or every plant that grows there
 * @situation find a tree or plant by name or latin name, such as pine, palm, cactus or fern
 * @situation find tropical island vegetation by habitat and species
 * @alias nature props for a level
 * @alias jungle and tropical plants
 * @alias desert cactus
 * @alias vegetation for a biome
 * @constraint fails closed: an unknown biome or kind throws naming the nearest ids
 * @constraint biome takes an id or one of its words, so "jungle" finds tropical and "swamp" finds wetland
 * @requires npm i -D @threenative/procedural-environment
 * @example environmentElements({ biome: "desert", kind: "rock" }).map((element) => element.bake);
 * @example environmentElements({ search: "palm" });
 */
export function environmentElements(filter: IEnvironmentFilter = {}): IEnvironmentElement[] {
  const biome =
    filter.biome === undefined ? undefined : biomeOf("environmentElements", filter.biome);
  if (filter.kind !== undefined && !KINDS.includes(filter.kind))
    throw new Error(
      `environmentElements: unknown kind "${filter.kind}". Kinds: ${KINDS.join(", ")}.`,
    );
  const words = (filter.search ?? "").toLowerCase().split(/\s+/u).filter(Boolean);
  const biomesOf = (id: string): string[] =>
    BIOMES.filter((row) => row.elements.includes(id)).map((row) => row.id);
  const plants = vegetationPresets().map((preset) => ({
    ...preset,
    kind: preset.kind as EnvironmentKind,
    biomes: biomesOf(preset.id),
    bake: `bakeVegetation({ preset: "${preset.id}", seed: 1, out: "assets/environment" })`,
  }));
  const rocks = Object.entries(Outcrop.FORMS).map(([id, form]) => {
    const biomes = biomesOf(id);
    const at = biome?.id ?? biomes[0] ?? "hills";
    return {
      id,
      name: form.label,
      kind: "rock" as const,
      biomes,
      bake: `bakeRock({ form: "${id}", biome: "${at}", seed: 1, out: "assets/environment" })`,
    };
  });
  const city = cityModules().map(({ id, name, category }) => ({
    id,
    name,
    kind: "city" as const,
    biomes: [] as string[],
    category,
    bake: `bakeCity({ module: "${id}", out: "assets/environment" })`,
  }));
  const station = stationModules.map(({ id, name, category }) => ({
    id: `station-${id}`,
    name,
    kind: "station" as const,
    biomes: [] as string[],
    category,
    bake: `bakeStation({ module: "station-${id}", out: "assets/environment" })`,
  }));
  const frontier = frontierModules.map(({ id, name, category }) => ({
    id: `frontier-${id}`,
    name,
    kind: "frontier" as const,
    biomes: [] as string[],
    category,
    bake: `bakeFrontier({ module: "frontier-${id}", out: "assets/environment" })`,
  }));
  const pickups = pickupModules.map(({ id, name, category }) => ({
    id: `pickup-${id}`,
    name,
    kind: "pickup" as const,
    biomes: [] as string[],
    category,
    bake: `bakePickup({ module: "pickup-${id}", out: "assets/environment" })`,
  }));
  const mechanisms = mechanismModules.map(({ id, name, category }) => ({
    id: `mechanism-${id}`,
    name,
    kind: "mechanism" as const,
    biomes: [] as string[],
    category,
    bake: `bakeMechanism({ module: "mechanism-${id}", out: "assets/environment" })`,
  }));
  const rails = railModules.map(({ id, name, category }) => ({
    id: `rail-${id}`,
    name,
    kind: "rail" as const,
    biomes: [] as string[],
    category,
    bake: `bakeRail({ module: "rail-${id}", out: "assets/environment" })`,
  }));
  const sports = sportsModules.map(({ id, name, category }) => ({
    id: `sports-${id}`,
    name,
    kind: "sports" as const,
    biomes: [] as string[],
    category,
    bake: `bakeSports({ module: "sports-${id}", out: "assets/environment" })`,
  }));
  const logistics = logisticsModules.map(({ id, name, category }) => ({
    id: `logistics-${id}`,
    name,
    kind: "logistics" as const,
    biomes: [] as string[],
    category,
    bake: `bakeLogistics({ module: "logistics-${id}", out: "assets/environment" })`,
  }));
  const workshop = workshopModules.map(({ id, name, category }) => ({
    id: `workshop-${id}`,
    name,
    kind: "workshop" as const,
    biomes: [] as string[],
    category,
    bake: `bakeWorkshop({ module: "workshop-${id}", out: "assets/environment" })`,
  }));
  const tavern = tavernModules.map(({ id, name, category }) => ({
    id: `tavern-${id}`,
    name,
    kind: "tavern" as const,
    biomes: [] as string[],
    category,
    bake: `bakeTavern({ module: "tavern-${id}", out: "assets/environment" })`,
  }));
  const meadow = meadowPlants.map(({ id, name, category }) => ({
    id: `meadow-${id}`,
    name,
    kind: "meadow" as const,
    biomes: ["hills", "forest", "garden"],
    category,
    bake: `bakeMeadowPlant({ module: "meadow-${id}", out: "assets/environment" })`,
  }));
  const courtyard = courtyardModules.map(
    ({ id, name, category }): IEnvironmentElement => ({
      id: `${courtyardId}-${id}`,
      name,
      kind: courtyardId,
      biomes: ["desert"],
      category,
      bake: `bakeDesertCourtyard({ module: "${courtyardId}-${id}", out: "assets/environment" })`,
    }),
  );
  const cargoShip = cargoShipModules.map(
    ({ id, name, category }): IEnvironmentElement => ({
      id: `${cargoShipKind}-${id}`,
      name,
      kind: cargoShipKind,
      biomes: [],
      category,
      bake: `bakeCargoShip({ module: "${cargoShipKind}-${id}", out: "assets/cargo-ship" })`,
    }),
  );
  const narva = narvaModules.map(
    ({ id, name, category }): IEnvironmentElement => ({
      id: `${narvaKind}-${id}`,
      name,
      kind: narvaKind,
      biomes: [],
      category,
      bake: `bakeNarva({ module: "${narvaKind}-${id}", out: "assets/narva" })`,
    }),
  );
  const ground = groundModules().map(
    ({ id, name, category }): IEnvironmentElement => ({
      id: `${groundKind}-${id}`,
      name,
      kind: groundKind,
      biomes: groundBiomes[id] ?? [],
      category,
      bake: `bakeGround({ ground: "${id}", seed: 1, out: "assets/ground" })`,
    }),
  );
  const elements = [
    ...plants,
    ...rocks,
    ...city,
    ...station,
    ...frontier,
    ...pickups,
    ...mechanisms,
    ...rails,
    ...sports,
    ...logistics,
    ...workshop,
    ...tavern,
    ...meadow,
    ...courtyard,
    ...cargoShip,
    ...narva,
    ...ground,
  ];
  return elements.filter((element) => {
    if (biome !== undefined && !element.biomes.includes(biome.id)) return false;
    if (filter.kind !== undefined && element.kind !== filter.kind) return false;
    const text = [
      element.id,
      element.name,
      "latin" in element ? element.latin : "",
      "category" in element ? element.category : "",
      element.kind,
      ...element.biomes.flatMap((id) => [
        id,
        ...(BIOMES.find((row) => row.id === id)?.words ?? []),
      ]),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

export interface IBakeRockOptions {
  /** Directory the GLBs are written to; created when missing. */
  readonly out: string;
  /** A rock form: `environmentElements({ kind: "rock" })` lists boulder, slab, cliff, arch, mountain and the rest. */
  readonly form: string;
  /** A biome id or word from `environmentBiomes()`; sets the rock's weathering and colour. Default "hills". */
  readonly biome?: string;
  /** An integer. The same options always write the same bytes. Default 1. */
  readonly seed?: number;
  /** Levels of detail, each 0 (full) to 2 (far); level n keeps `detail` x 1, 0.5, 0.2. Default `[0]`. */
  readonly lods?: readonly number[];
  /** Mesh density of level 0, 0 to 1: about 1 500 triangles at 0, 70 000 at 1. Default 0.3. */
  readonly detail?: number;
  /** Width, height, depth in metres; default the form's own (a boulder is 2.4 x 1.8 x 2.1 m). */
  readonly size?: readonly [number, number, number];
  /** Shape overrides 0 to 1 over the biome's: roughness, chipping, strata, layers, tilt, fracture, columnar, weathering. */
  readonly traits?: Readonly<Record<string, number>>;
  /** Colour and cover overrides over the biome's: rockA, rockB, accent, moss, snow, sand, lichen, tide and their colours. */
  readonly surface?: Readonly<Record<string, string | number>>;
  /**
   * A tileable form's (cliff) module along +X: module n sits n widths over and meets n - 1 and
   * n + 1 without a seam, as Outcrop's `tile()` lays them. Place it at x = n x width. Default 0.
   */
  readonly module?: number;
  /**
   * Where the module stands in its run, in metres. A tileable form (`cliff`) joins its neighbour
   * only when both share the seed and stand one width apart: module n takes `[n * width, 0, 0]`.
   */
  readonly offset?: readonly [number, number, number];
}

const ROCK_LOD_DETAIL = [1, 0.5, 0.2];

/** glTF name, three name and components of every attribute a rock GLB keeps. */
const ROCK_ATTRIBUTES = [
  ["POSITION", "position", "VEC3"],
  ["NORMAL", "normal", "VEC3"],
  ["COLOR_0", "color", "VEC3"],
  ["_ROCK", "aRock", "VEC3"],
  ["_COVER", "aCover", "VEC4"],
  ["_WET", "aWet", "SCALAR"],
] as const;

/**
 * A rock as binary glTF with every input of Outcrop's triplanar material: COLOR_0 (rock and cover
 * blended, for a plain viewer) and `_ROCK` (bare rock rgb), `_COVER` (cover rgb and amount) and
 * `_WET` (1 below the tide line). Outcrop's own exportGLB keeps only COLOR_0, which loses the look.
 */
function rockGlb(geometry: BufferGeometry, extras: Record<string, unknown>): Uint8Array {
  const accessors: Record<string, unknown>[] = [];
  const views: Record<string, unknown>[] = [];
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const attributes: Record<string, number> = {};
  for (const [gltf, name, type] of ROCK_ATTRIBUTES) {
    const attribute = geometry.getAttribute(name);
    if (attribute === undefined) throw new Error(`bakeRock: the rock has no ${name} attribute`);
    const array = new Float32Array(attribute.array);
    const bytes = new Uint8Array(array.buffer);
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.byteLength, target: 34962 });
    chunks.push(bytes);
    offset += bytes.byteLength;
    const bounds: Record<string, number[]> = {};
    if (gltf === "POSITION" && geometry.boundingBox) {
      bounds.min = geometry.boundingBox.min.toArray();
      bounds.max = geometry.boundingBox.max.toArray();
    }
    accessors.push({
      bufferView: views.length - 1,
      componentType: 5126,
      count: attribute.count,
      type,
      ...bounds,
    });
    attributes[gltf] = accessors.length - 1;
  }
  const primitive: Record<string, unknown> = { attributes, material: 0 };
  if (geometry.index) {
    const index = new Uint32Array(geometry.index.array);
    views.push({ buffer: 0, byteOffset: offset, byteLength: index.byteLength, target: 34963 });
    chunks.push(new Uint8Array(index.buffer));
    offset += index.byteLength;
    accessors.push({
      bufferView: views.length - 1,
      componentType: 5125,
      count: index.length,
      type: "SCALAR",
    });
    primitive.indices = accessors.length - 1;
  }
  const json = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: "2.0", generator: "rockgen.js via @threenative/procedural-environment" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, name: "rock" }],
      meshes: [{ name: "rock", primitives: [primitive] }],
      materials: [
        {
          name: "rock",
          extras,
          pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.94 },
        },
      ],
      accessors,
      bufferViews: views,
      buffers: [{ byteLength: offset }],
    }),
  );
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const out = new Uint8Array(28 + jsonLength + offset);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jsonLength);
  out.set(json, 20);
  view.setUint32(20 + jsonLength, offset, true);
  view.setUint32(24 + jsonLength, 0x004e4942, true);
  let at = 28 + jsonLength;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** Each key of `patch` must be a key of `known`; throws listing the known keys. */
function checkKeys(name: string, patch: object | undefined, known: object): void {
  for (const key of Object.keys(patch ?? {}))
    if (!Object.hasOwn(known, key))
      throw new Error(
        `bakeRock: ${name} key "${key}" is unknown: ${Object.keys(known).join(", ")}`,
      );
}

/**
 * Outcrop's own detail and normal maps for this rock's texture profile and its tile, written once
 * per profile beside the GLBs. `materialFor` is the generator's own choice, so nothing is re-derived.
 */
async function rockMaps(
  generator: InstanceType<typeof Outcrop.RockGenerator>,
  geometry: BufferGeometry,
  out: string,
): Promise<NonNullable<IEnvironmentBake["rock"]>> {
  const recipe = geometry.userData.recipe as { surface: { texture: string } };
  const { uniforms } = generator.materialFor(recipe).userData;
  const texture = recipe.surface.texture;
  const write = async (
    map: { image: { data: Uint8Array; width: number; height: number } },
    kind: string,
  ) => {
    const file = path.join(out, `rock-${texture}-${kind}.webp`);
    await writeAtomic(
      file,
      await rgbaWebp(map.image.width, map.image.height, map.image.data, true),
    );
    return file;
  };
  return {
    texture,
    tile: 1 / uniforms.uTile.value,
    detail: await write(uniforms.tRockDetail.value, "detail"),
    normal: await write(uniforms.tRockNormal.value, "normal"),
  };
}

/** The throw that names what is wrong with a bakeRock call's form, detail, size, module or keys. */
function checkRockOptions(options: IBakeRockOptions, detail: number, module: number): void {
  const { form, size, traits, surface } = options;
  if (!Object.hasOwn(Outcrop.FORMS, form)) {
    const forms = Object.keys(Outcrop.FORMS);
    throw new Error(
      `bakeRock: unknown form "${form}". Nearest ids: ${nearestPresets(form, 3, forms).join(", ")}. Forms: ${forms.join(", ")}.`,
    );
  }
  if (!(detail >= 0 && detail <= 1))
    throw new Error(`bakeRock: detail must be 0 to 1, got ${detail}`);
  if (size !== undefined && (size.length !== 3 || !size.every((v) => Number.isFinite(v) && v > 0)))
    throw new Error(`bakeRock: size must be three positive metres [w, h, d], got [${size}]`);
  if (
    options.offset !== undefined &&
    (options.offset.length !== 3 || !options.offset.every((v) => Number.isFinite(v)))
  )
    throw new Error(`bakeRock: offset must be three metres [x, y, z], got [${options.offset}]`);
  if (module !== 0 && !(Number.isInteger(module) && Outcrop.FORMS[form]?.tileable))
    throw new Error(
      `bakeRock: module must be an integer on a tileable form (${Object.keys(Outcrop.FORMS)
        .filter((id) => Outcrop.FORMS[id]?.tileable)
        .join(", ")}), got ${module} on "${form}"`,
    );
  checkKeys("traits", traits, Outcrop.DEFAULT_TRAITS);
  checkKeys("surface", surface, Outcrop.DEFAULT_SURFACE);
}

/**
 * Bake a procedural rock (Outcrop) to GLBs, one per level of detail: a boulder, slab, spire,
 * hoodoo, sea stack, mesa, arch, tileable cliff module or a mountain, weathered and coloured for
 * its biome (moss in a forest, snow in the tundra, sand in the desert, algae below the tide line).
 * @situation generate a procedural rock, boulder or cliff as a GLB for a game level
 * @situation desert mesa, hoodoo or sandstone arch; coastal sea stack; alpine spire; volcanic basalt columns
 * @situation a procedural mountain mesh for the horizon, with snow at altitude
 * @alias rocks and boulders
 * @alias cliffs and mountains
 * @constraint fails closed: an unknown form or biome throws naming the nearest ids, as do unknown traits or surface keys, a non-integer seed, a lod outside 0 to 2 and a detail outside 0 to 1
 * @constraint the same options write identical bytes; files are written atomically (temporary file, then rename)
 * @constraint each GLB carries POSITION, NORMAL and COLOR_0 (linear RGB, rock and cover already blended) on one `rock` material; units are metres, +Y up, the rock rests on y = 0
 * @constraint a `cliff` module shows a cut face at each end: bake a run with one seed and `offset: [n * width, 0, 0]`, stand the modules one width apart and bury the two ends of the run
 * @constraint bake-time only, so keep it a dev dependency; the game owns the material and can re-material by the glTF material name `rock`
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeRock({ form: "cliff", biome: "coastal", seed: 7, lods: [0, 1], out: "assets/rocks" });
 * @example await bakeRock({ form: "boulder", biome: "forest", traits: { weathering: 0.8 }, out: "assets/rocks" });
 * @example for (const n of [0, 1, 2]) await bakeRock({ form: "cliff", biome: "desert", seed: 7, offset: [n * 10, 0, 0], out: "assets/rocks" }); // three modules of one wall
 */
export async function bakeRock(options: IBakeRockOptions): Promise<IEnvironmentBake[]> {
  const { form, out, size, traits, surface } = options;
  const module = options.module ?? 0;
  const seed = options.seed ?? 1;
  const lods = options.lods ?? [0];
  const detail = options.detail ?? 0.3;
  checkRockOptions(options, detail, module);
  const biome = biomeOf("bakeRock", options.biome ?? "hills");
  checkSeedAndLods("bakeRock", seed, lods);
  // A module is a placement along the run: `module` computes the offset, and an explicit one wins.
  const offset: readonly [number, number, number] | undefined =
    options.offset ??
    (module ? [module * (size ?? Outcrop.FORMS[form]?.size ?? [0])[0], 0, 0] : undefined);
  const patched = options.detail !== undefined || size || traits || surface || offset;
  const tag = patched
    ? `-f${createHash("sha256")
        .update(
          JSON.stringify([
            detail,
            size ?? null,
            traits ?? null,
            surface ?? null,
            ...(offset ? [offset] : []),
          ]),
        )
        .digest("hex")
        .slice(0, 8)}`
    : "";
  const generator = new Outcrop.RockGenerator();
  await mkdir(out, { recursive: true });
  const baked: IEnvironmentBake[] = [];
  for (const lod of lods) {
    const geometry = generator.geometry({
      form,
      biome: biome.rock,
      seed,
      detail: detail * (ROCK_LOD_DETAIL[lod] as number),
      ...(size ? { size } : {}),
      ...(traits ? { traits } : {}),
      ...(surface ? { surface } : {}),
      ...(offset ? { offset } : {}),
    });
    const file = path.join(out, `${form}-${biome.id}-${seed}${tag}-lod${lod}.glb`);
    const box = geometry.boundingBox;
    if (box === null) throw new Error(`bakeRock: "${form}" baked no bounds at lod ${lod}`);
    const rock = await rockMaps(generator, geometry, out);
    await writeAtomic(file, rockGlb(geometry, { rockTexture: rock.texture, tile: rock.tile }));
    baked.push({
      rock,
      bounds: { max: [box.max.x, box.max.y, box.max.z], min: [box.min.x, box.min.y, box.min.z] },
      lod,
      path: file,
      triangles: (geometry.index?.count ?? geometry.attributes.position?.count ?? 0) / 3,
    });
  }
  return baked;
}

/**
 * Bake an Apex City Kit module to one GLB: a road tile, a building, a street prop, a vehicle, a race
 * kit piece, a block or lot, a sidewalk, transit, a public space, a utility or a decal. The page's
 * own generator and GLTFExporter run headless, so the GLB carries its merged meshes, its materials
 * and textures (Poly Haven CC0 PBR maps and the canvas-drawn signs, liveries and markings) and its
 * road sockets in the root node's extras.
 * @situation generate a modular city street, intersection, roundabout or highway tile as a GLB
 * @situation a procedural building, storefront, office tower, apartment block, house or warehouse for a city level
 * @situation street props for a city: traffic signal, streetlight, bus shelter, hydrant, bench, mailbox, dumpster
 * @situation a race track kit: starting grid, timing gantry, barriers, tire wall, kerbs, pit lane; or a car, van, kart or formula car
 * @alias city kit
 * @alias modular road tiles
 * @alias low poly city buildings
 * @alias cars and vehicles
 * @constraint fails closed: an unknown module throws naming the nearest ids; seed is an integer 0 to 4294967295, detail 0 to 2, wet 0 to 100, floors an integer 2 to 12, text at most 24 characters, dressing a boolean
 * @constraint the same options write identical bytes on one Node major and machine (fonts draw the sign text); files are written atomically (temporary file, then rename)
 * @constraint units are metres, +Y up; stock roads fit a 24 m grid, and custom straights and bends export updated socket positions, directions, widths and lane centres in the root node's extras
 * @constraint roadWidth and markings apply to straight and curve; roadLength applies to straight; bendAngle, bendRadius and bendSide apply to curve; roadSurface applies to socketed road modules
 * @constraint bake-time only, so keep it a dev dependency; textures are capped at 1024 px like the page's export
 * @constraint only bake road tiles (`straight`, `curve`, `cross`, `tee`, `alley`, `grid`, `pit`, `cul-de-sac`) when assembling the drivable carriageway from kit tiles; when a level builds its own spline or terrain road, bake scenery modules instead (`detail: 1, dressing: false` keeps draw counts low)
 * @constraint `emissiveSigns: true` lights canvas-drawn signs (`extras.sign`) for night scenes; glass ships opaque reflective PBR by default (`opaqueGlass: true`), because the default native engine refuses a transmissive mesh by name (`TN_MATERIAL_UNSUPPORTED transmission`) and three pays a full-scene transmission pass; `opaqueGlass: false` keeps the kit's transmissive glass under its own file name
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeCity({ module: "office", detail: 1, dressing: false, out: "assets/city" });
 * @example await bakeCity({ module: "civic-ad", detail: 1, text: "GRAND PRIX", emissiveSigns: true, out: "assets/city" });
 * @example // Modular-road layout built from kit tiles:
 * await bakeCity({ module: "cross", out: "assets/city" });
 */
export async function bakeCity(options: IBakeCityOptions): Promise<IEnvironmentBake[]> {
  const ids = cityModules().map((module) => module.id);
  if (!ids.includes(options.module))
    throw new Error(
      `bakeCity: unknown module "${options.module}". Nearest ids: ${nearestPresets(options.module, 3, ids).join(", ")}. Call environmentElements({ kind: "city" }) for all ${ids.length}.`,
    );
  const city = await buildCity(options);
  await mkdir(options.out, { recursive: true });
  const file = path.join(options.out, city.file);
  await writeAtomic(file, await webpImages(city.glb));
  return [{ bounds: city.bounds, lod: 0, path: file, triangles: city.triangles }];
}

/**
 * Bake modular science-fiction station corridors, architecture or props to a standard PBR GLB.
 * @situation build a modular sci-fi spaceship or research station interior with snap-together corridor junctions, bulkheads and doors
 * @situation generate a science-fiction control terminal, cargo case or glowing power cell for a shooter or puzzle game
 * @constraint corridors snap on a 4 m grid; north is -Z, Y is up, and the deck is 0.25 m above the origin
 * @constraint roof applies only to corridors and the assembled maintenance junction
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeStation({ module: "station-elbow", accent: "#ee9955", roof: true, out: "assets/station" });
 */
export async function bakeStation(options: IBakeStationOptions): Promise<IEnvironmentBake[]> {
  const { module, out, seed = 1, accent = stationAccent, roof = false } = options;
  const entry = stationModules.find(({ id }) => module === `station-${id}`);
  if (!entry) {
    const ids = stationModules.map(({ id }) => `station-${id}`);
    throw new Error(
      `bakeStation: unknown module "${module}". Nearest ids: ${nearestPresets(module, 3, ids).join(", ")}.`,
    );
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error("bakeStation: seed must be an unsigned 32-bit integer");
  if (typeof accent !== "string" || !/^#[\da-f]{6}$/iu.test(accent))
    throw new Error("bakeStation: accent must be a six-digit hex color, such as #25b9c8");
  if (typeof roof !== "boolean" || (roof && !stationRoofModules.includes(module)))
    throw new Error("bakeStation: roof is a boolean for corridors and the layout");
  const paint = accent.toLowerCase();
  const group = buildStation(entry.id, { seed, accent: paint, roof });
  const suffix = (paint === stationAccent ? "" : `-${paint.slice(1)}`) + (roof ? "-roof" : "");
  return writeStaticKit(group, out, `${module}-${seed}${suffix}.glb`, options.materials);
}

/**
 * Bake Frontier Kit buildings, utility structures or a resource deposit as a grounded PBR GLB.
 * @situation create modular industrial headquarters, supply depots and ore processors for strategy, RTS and base-building games
 * @situation generate a power generator, antenna relay, ore deposit or landing pad for a colony or factory outpost
 * @constraint models use metres, +Y up and a ground-level origin; scale from 0.5 to 2
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeFrontier({ module: "frontier-command", accent: "#628ac4", scale: 1.5, out: "assets/frontier" });
 */
export async function bakeFrontier(options: IBakeFrontierOptions): Promise<IEnvironmentBake[]> {
  const kit = resolvePaintedKit(
    options,
    "bakeFrontier",
    "frontier",
    frontierModules,
    frontierAccent,
  );
  return writeStaticKit(buildFrontier(kit.id, kit), options.out, kit.filename, options.materials);
}

/**
 * Bake a stylized pickup prop as an opaque PBR GLB with configurable accent and scale.
 * @situation generate a medkit, potion bottle, access keycard, shield, vault key, scroll or repair wrench pickup model
 * @situation recolor or scale a physical pickup model for a shooter, adventure, puzzle or racing game
 * @constraint models ground at y = 0; upright props face +Z and flat props face +Y; scale from 0.5 to 2
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakePickup({ module: "pickup-medkit", accent: "#ed5166", scale: 1.5, out: "assets/pickups" });
 */
export async function bakePickup(options: IBakePickupOptions): Promise<IEnvironmentBake[]> {
  const kit = resolvePaintedKit(options, "bakePickup", "pickup", pickupModules, pickupAccent);
  const { pose = "upright" } = options;
  if (pose !== "upright" && (pose !== "flat" || !flatPickupModules.includes(kit.id)))
    throw new Error(
      "bakePickup: pose must be upright, or flat for a keycard, shield, vault key or wrench",
    );
  const file = pose === "flat" ? kit.filename.replace(/\.glb$/u, "-flat.glb") : kit.filename;
  return writeStaticKit(
    buildPickup(kit.id, { ...kit, pose }),
    options.out,
    file,
    options.materials,
  );
}

/**
 * Bake modular puzzle and transport props with named GLB attachment points.
 * @situation create modular conveyor belts, turntables and power cell sockets for a factory or puzzle game
 * @situation build a signal puzzle with an emitter, reflector and receiver model
 * @constraint all pieces stand at y = 0; conveyor flow and signal faces point +Z
 * @constraint active lights the emitter, receiver and socket indicators
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeMechanism({ module: "mechanism-emitter", active: true, out: "assets/mechanisms" });
 */
export async function bakeMechanism(options: IBakeMechanismOptions): Promise<IEnvironmentBake[]> {
  const kit = resolvePaintedKit(
    options,
    "bakeMechanism",
    "mechanism",
    mechanismModules,
    mechanismAccent,
  );
  const { active = false } = options;
  if (typeof active !== "boolean" || (active && !litMechanismModules.includes(kit.id)))
    throw new Error(
      "bakeMechanism: active is a boolean for an emitter, receiver or power cell socket",
    );
  const filename = active ? kit.filename.replace(/\.glb$/u, "-active.glb") : kit.filename;
  return writeStaticKit(
    buildMechanism(kit.id, { ...kit, active }),
    options.out,
    filename,
    options.materials,
  );
}

/**
 * Bake modular narrow-gauge railway GLBs with track endpoints and a matching minecart.
 * @situation bake snap-together railroad or minecart track with a turn, ramp, trestle bridge and buffer stop
 * @situation bake a minecart model with separate axle groups and a cargo attachment point
 * @constraint all pieces sit at y = 0; track sockets sit on the running surface and face along travel
 * @constraint use one scale across connected pieces and place the cart origin at rail height
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeRail({ module: "rail-curve", out: "assets/rail" });
 */
export async function bakeRail(options: IBakeRailOptions): Promise<IEnvironmentBake[]> {
  const kit = resolvePaintedKit(options, "bakeRail", "rail", railModules, railAccent);
  return writeStaticKit(buildRail(kit.id, kit), options.out, kit.filename, options.materials);
}

/**
 * Bake grounded sports equipment and matching balls with named play surfaces and pivots.
 * @situation bake a soccer football goal, basketball hoop, tennis or volleyball net with configurable dimensions
 * @situation bake a soccer ball, basketball or tennis ball with a named sphere center
 * @constraint span and height are in metres before uniform scale; equipment faces +Z
 * @constraint span applies to the goal and court net, height to the goal, hoop and court net
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeSports({ module: "sports-net", span: 9.5, height: 2.24, out: "assets/sports" });
 */
export async function bakeSports(options: IBakeSportsOptions): Promise<IEnvironmentBake[]> {
  const kit = resolvePaintedKit(
    options,
    "bakeSports",
    "sports",
    sportsModules,
    sportsModules[0].accent,
  );
  const rules = sportsDimensions[kit.id];
  let suffix = "";
  for (const key of ["span", "height"] as const) {
    const value = options[key];
    if (value === undefined) continue;
    const rule = rules?.[key];
    if (!rule) throw new Error(`bakeSports: ${key} does not apply to sports-${kit.id}`);
    if (!Number.isFinite(value) || value < rule.min || value > rule.max) {
      throw new Error(`bakeSports: ${key} must be between ${rule.min} and ${rule.max}`);
    }
    if (value !== rule.default) suffix += `-${key}${value}`;
  }
  const filename = kit.filename.replace(/\.glb$/u, `${suffix}.glb`);
  return writeStaticKit(
    buildSports(kit.id, { ...options, ...kit }),
    options.out,
    filename,
    options.materials,
  );
}

/**
 * Bake compatible cargo, storage and handling props as grounded PBR GLBs.
 * @situation bake a logistics warehouse set with a pallet, stacking tote, pallet jack, rack or walk-in shipping container
 * @situation bake a shipping container with open swing doors and a clear cargo deck
 * @constraint match scale across the pallet, crates, jack and rack; fork sockets point into the pallet
 * @constraint shelves applies to the rack and open applies to the shipping container
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeLogistics({ module: "logistics-container", open: true, out: "assets/cargo" });
 */
export async function bakeLogistics(options: IBakeLogisticsOptions): Promise<IEnvironmentBake[]> {
  const kit = resolvePaintedKit(
    options,
    "bakeLogistics",
    "logistics",
    logisticsModules,
    logisticsAccent,
  );
  const { shelves, open } = options;
  const { min, max, default: defaults } = logisticsShelfCount;
  if (
    shelves !== undefined &&
    (kit.id !== "rack" || !Number.isInteger(shelves) || shelves < min || shelves > max)
  ) {
    throw new Error(`bakeLogistics: shelves must be an integer from ${min} to ${max} for the rack`);
  }
  if (open !== undefined && (kit.id !== "container" || typeof open !== "boolean")) {
    throw new Error("bakeLogistics: open is a boolean for the shipping container");
  }
  const suffix = open
    ? "-open"
    : shelves !== undefined && shelves !== defaults
      ? `-${shelves}-shelves`
      : "";
  const filename = kit.filename.replace(/\.glb$/u, `${suffix}.glb`);
  return writeStaticKit(
    buildLogistics(kit.id, { ...options, ...kit }),
    options.out,
    filename,
    options.materials,
  );
}

/**
 * Bake realistic medieval tavern furniture and wooden vessels with shared compressed Poly Haven wood maps.
 * @situation furnish a medieval inn or fantasy guild hall with a timber trestle table, plank bench or serving counter
 * @situation assemble a tavern dining table with two matching benches and four seat anchors
 * @situation bake a storage barrel with a removable lid, wooden bucket with a movable handle, or handheld wooden tankard
 * @constraint Width changes furniture length along local X or vessel diameter; body height stays fixed
 * @constraint Use the same scale across counters; counter-join-left and counter-join-right meet at worktop height
 * @constraint Set open on tavern-barrel to place its removable lid beside it
 * @situation restyle tavern furniture with a shared wood finish or custom wood and iron material maps
 * @constraint materials overrides apply by slot; missing properties inherit the chosen finish
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeTavern({ module: "tavern-dining-set", width: 2.2, out: "assets/tavern" });
 */
export async function bakeTavern(options: IBakeTavernOptions): Promise<IEnvironmentBake[]> {
  const kit = resolvePaintedKit(options, "bakeTavern", "tavern", tavernModules, tavernAccent);
  const range = tavernModules.find(({ id }) => id === kit.id)?.width;
  const widthSuffix = kitDimensionSuffix(
    "bakeTavern",
    "width",
    options.width,
    range,
    options.module,
  );
  const width = options.width ?? range?.default;
  if (width === undefined) throw new Error(`bakeTavern: no width for ${options.module}`);
  const { open = false } = options;
  if (options.open !== undefined && (typeof open !== "boolean" || kit.id !== "barrel")) {
    throw new Error("bakeTavern: open is a boolean for tavern-barrel");
  }
  const finish = await resolveWoodFinish(options.woodFinish);
  const filename = kit.filename.replace(
    /\.glb$/u,
    `${widthSuffix}${open ? "-open" : ""}${finish.suffix}.glb`,
  );
  const group = buildTavern(kit.id, { ...kit, width, open }, finish.maps);
  return writeStaticKit(group, options.out, filename, options.materials, true);
}

export interface IBakeMeadowPlantOptions extends IStaticKitMaterialOptions<"leaf" | "bark"> {
  /** `meadow-` and a plant id, such as "meadow-field-oak". */
  readonly module: string;
  readonly out: string;
  /** Another seed is another plant of the same kind. */
  readonly seed?: number;
  /** Uniform scale from 0.5 to 2. */
  readonly scale?: number;
  /** Six-digit CSS hex that multiplies every leaf colour. */
  readonly accent?: string;
  /** Share of the leaves kept, 0.2 to 1; the ones left grow larger so the crown stays closed. */
  readonly fullness?: number;
  /** Stems and twigs only, as in winter. */
  readonly bare?: boolean;
}

/**
 * Bake a bush or tree whose every leaf is geometry: two shrubs, a bramble, a field oak and a tall ash.
 * @situation bake a realistic bush, shrub, thicket, bramble or hedge plant as a GLB with no leaf cards
 * @situation bake a field oak or tall ash for a meadow, a hedgerow or a tree line
 * @situation fill a meadow with GPU-drawn bushes: load the GLB and give it to `meadowFoliage` for `LeafFoliage3D`
 * @constraint metres, +Y up, the root at the origin; a plant is 45,000 to 105,000 triangles, so lower `fullness` or draw it with `LeafFoliage3D` when many stand
 * @constraint a `bare` plant has no leaf slot and `meadowFoliage` refuses it
 * @constraint keep the vertex order: `reorder`, `weld` and `simplify` break the leaf list `LeafFoliage3D` reads
 * @override seed, scale, fullness, bare, accent, materials.leaf, materials.bark
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeMeadowPlant({ module: "meadow-field-oak", fullness: 0.6, out: "assets/meadow" });
 */
export async function bakeMeadowPlant(
  options: IBakeMeadowPlantOptions,
): Promise<IEnvironmentBake[]> {
  const caller = "bakeMeadowPlant";
  const { bare = false, fullness = meadowFullness.default } = options;
  const kit = resolvePaintedKit(options, caller, "meadow", meadowPlants, meadowLeafTint);
  const { max, min } = meadowFullness;
  if (!Number.isFinite(fullness) || fullness < min || fullness > max)
    throw new Error(`${caller}: fullness must be between ${min} and ${max}`);
  if (typeof bare !== "boolean") throw new Error(`${caller}: bare is a boolean`);
  const bark = async (kind: "color" | "normal") =>
    staticKitTexture(
      await readFile(new URL(`../scans/jolcham_oak_bark_01-${kind}.webp`, import.meta.url)),
      kind === "color",
      `Meadow bark ${kind}`,
    );
  const [map, normalMap] = await Promise.all([bark("color"), bark("normal")]);
  const suffix = `${fullness === max ? "" : `-f${fullness}`}${bare ? "-bare" : ""}`;
  const plant = buildMeadowPlant(kit.id, { ...kit, bare, bark: { map, normalMap }, fullness });
  for (const { material, name } of plant.children as Mesh<BufferGeometry, MeshStandardMaterial>[])
    setKitMaterialSlot(material, name);
  return writeStaticKit(
    plant,
    options.out,
    kit.filename.replace(/\.glb$/u, `${suffix}.glb`),
    options.materials,
    true,
  );
}

/**
 * Bake modern workshop furniture and storage GLBs with compressed Poly Haven wood scans.
 * @situation bake configurable furniture for a workshop, apartment, safehouse or office
 * @situation bake a cabinet with individually sliding drawers or a locker with its hinge and interior shelf
 * @situation furnish a living room or office lounge with a two- or three-seat sofa, armchair, coffee table and media console
 * @situation furnish a home, café or tavern with a dining table, chair, bench or four- or six-seat arrangement
 * @situation bake matching kitchen prep, sink and cooktop modules with snap joints, usable surfaces and hinged cabinet doors
 * @situation furnish a bathroom with a vanity, freestanding bathtub and toilet with separately movable seat and lid
 * @situation bake office furniture with a width-adjustable desk, rolling swivel chair and desktop monitor mount for game UI
 * @situation furnish a home, shop or RPG interior with adjustable bookcase shelves, a double-door wardrobe and a hinged storage trunk
 * @situation bake an adjustable floor lamp, tilting desk lamp or wall sconce with emissive material and a game light attachment point
 * @situation restyle workshop furniture with a shared wood finish or override color and texture maps by material slot
 * @constraint the workbench width changes while the matching stool and cabinet keep their sizes
 * @constraint open previews supported drawers, doors or lids; moving groups remain available for animation
 * @constraint lit switches lamp emissive materials; place the game light at light-emitter with its beam following local +Z
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeWorkshop({ module: "workshop-drawer", open: true, out: "assets/furniture" });
 */
export async function bakeWorkshop(options: IBakeWorkshopOptions): Promise<IEnvironmentBake[]> {
  const kit = resolvePaintedKit(
    options,
    "bakeWorkshop",
    "workshop",
    workshopModules,
    workshopAccent,
  );
  const widthSuffix = kitDimensionSuffix(
    "bakeWorkshop",
    "width",
    options.width,
    workshopWidths[kit.id],
    options.module,
  );
  const heightSuffix = kitDimensionSuffix(
    "bakeWorkshop",
    "height",
    options.height,
    workshopHeights[kit.id],
    options.module,
  );
  const tiltSuffix = kitDimensionSuffix(
    "bakeWorkshop",
    "tilt",
    options.tilt,
    kit.id === "desk-lamp" ? deskLampTilt : undefined,
    options.module,
  );
  const seatRange = workshopSeatCounts[kit.id];
  const { open, seats = seatRange?.default, shelves, lit } = options;
  const shelfCount = workshopShelfCount;
  if (
    shelves !== undefined &&
    (kit.id !== "bookcase" ||
      !Number.isInteger(shelves) ||
      shelves < shelfCount.min ||
      shelves > shelfCount.max)
  ) {
    throw new Error(
      `bakeWorkshop: shelves must be an integer from ${shelfCount.min} to ${shelfCount.max} for the bookcase`,
    );
  }
  const stateSuffix =
    workshopState("open", open, workshopOpeningModules, kit.id) +
    workshopState("lit", lit, workshopLitModules, kit.id);
  if (![undefined, seatRange?.min, seatRange?.max].includes(seats)) {
    throw new Error(
      seatRange
        ? `bakeWorkshop: seats must be ${seatRange.min} or ${seatRange.max} for workshop-${kit.id}`
        : `bakeWorkshop: seats does not apply to workshop-${kit.id}`,
    );
  }
  const seatSuffix = seats === seatRange?.default ? "" : `-${seats}-seats`;
  const shelfSuffix =
    shelves === undefined || shelves === shelfCount.default ? "" : `-${shelves}-shelves`;
  const woodless = workshopWoodless.has(kit.id);
  if (woodless && options.woodFinish !== undefined) {
    throw new Error(`bakeWorkshop: woodFinish does not apply to ${options.module}`);
  }
  const finish = woodless
    ? { maps: undefined, suffix: "" }
    : await resolveWoodFinish(options.woodFinish);
  const filename = kit.filename.replace(
    /\.glb$/u,
    `${widthSuffix}${heightSuffix}${tiltSuffix}${seatSuffix}${shelfSuffix}${stateSuffix}${finish.suffix}.glb`,
  );
  const group = buildWorkshop(kit.id, { ...options, ...kit }, finish.maps);
  return writeStaticKit(group, options.out, filename, options.materials, true);
}

function workshopState(
  key: "open" | "lit",
  value: boolean | undefined,
  modules: readonly string[],
  module: string,
): string {
  if (value !== undefined && (typeof value !== "boolean" || !modules.includes(module))) {
    throw new Error(
      `bakeWorkshop: ${key} must be a boolean on a supported module (workshop-${module})`,
    );
  }
  return value ? `-${key}` : "";
}

function kitDimensionSuffix(
  caller: string,
  key: "width" | "height" | "tilt" | "length" | "boomAngle" | "hatchAngle",
  value: number | undefined,
  range: { min: number; max: number; default: number } | undefined,
  module: string,
): string {
  if (value === undefined) return "";
  if (!range) throw new Error(`${caller}: ${key} does not apply to ${module}`);
  if (!Number.isFinite(value) || value < range.min || value > range.max) {
    throw new Error(`${caller}: ${key} must be between ${range.min} and ${range.max}`);
  }
  return value === range.default ? "" : `-${key === "hatchAngle" ? "ha" : key[0]}${value}`;
}

function resolvePaintedKit<Id extends string>(
  options: Pick<IBakeFrontierOptions, "module" | "seed" | "accent" | "scale">,
  caller: string,
  prefix: string,
  modules: readonly { readonly id: Id; readonly accent?: string }[],
  fallbackAccent: string,
) {
  const { module, seed = 1, scale = 1 } = options;
  const entry = modules.find(({ id }) => module === `${prefix}-${id}`);
  if (!entry) {
    const ids = modules.map(({ id }) => `${prefix}-${id}`);
    throw new Error(
      `${caller}: unknown module "${module}". Nearest ids: ${nearestPresets(module, 3, ids).join(", ")}.`,
    );
  }
  const defaultAccent = entry.accent ?? fallbackAccent;
  const { accent = defaultAccent } = options;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error(`${caller}: seed must be an unsigned 32-bit integer`);
  if (typeof accent !== "string" || !/^#[\da-f]{6}$/iu.test(accent))
    throw new Error(`${caller}: accent must be a six-digit hex color, such as ${defaultAccent}`);
  if (!Number.isFinite(scale) || scale < 0.5 || scale > 2)
    throw new Error(`${caller}: scale must be between 0.5 and 2`);
  const paint = accent.toLowerCase();
  const tint = paint === defaultAccent ? "" : `-${paint.slice(1)}`;
  const size = scale === 1 ? "" : `-s${scale}`;
  return {
    id: entry.id,
    seed,
    accent: paint,
    scale,
    filename: `${module}-${seed}${tint}${size}.glb`,
  };
}

/**
 * Bake an original sandstone courtyard module, market prop, or the kit's existing fan palm to a self-contained GLB.
 * @situation bake modular realistic desert sandstone and plaster courtyard walls, a passage arch, lattice window, parapet, dome, paving, stairs or timber crate
 * @situation dress a desert market, medieval village or trading outpost with striped stalls, wall awnings, amphorae, woven baskets, burlap sacks, lanterns, a hoist well and timber handcarts
 * @situation assemble a fortified sandstone market with ramparts, watchtowers, gatehouses, blue-glazed domes, canals, bridges, fountains, shade sails, banners, planters, trellises and court markings
 * @constraint metres, +Y up, +Z front, center of footprint at y=0; paving's walkable surface is at y=0, stairs rise towards -Z
 * @constraint wall bays, parapet and paving have named edge sockets; the stairs have lower and upper landing sockets; wall bays and crate have a top socket
 * @constraint awnings and lanterns mount at mount-back; stalls expose counter-top; amphorae expose mouth; baskets expose rim even when baked empty
 * @constraint dimensional, finish and named material overrides write distinct filenames; finishes keep the geometry and sockets
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeDesertCourtyard({ module: "desert-courtyard-arch", opening: 2.5, out: "assets/courtyard" });
 */
export async function bakeDesertCourtyard(
  options: IBakeDesertCourtyardOptions,
): Promise<IEnvironmentBake[]> {
  const { module, out, seed = 1 } = options;
  const { id, dimensions, variant } = resolveCourtyard(options);
  if (id === "palm") {
    if (options.materials !== undefined)
      throw new Error("bakeDesertCourtyard: palm materials are controlled by bakeVegetation");
    return bakeVegetation({ preset: "fanpalm", seed, out, form: { height: [8, 10] } });
  }
  const group = await buildCourtyard(id, dimensions, options);
  return writeStaticKit(group, out, `${module}-${seed}${variant}.glb`, options.materials, true);
}

/**
 * Bake the cargo ship, its access, interiors or individual deck equipment as a textured GLB.
 * @situation bake a modular cargo ship freighter with a navigable deck, lower hold, catwalk, bridge and loading crane
 * @situation bake marine service corridors, grated catwalks, cargo containers or a ship winch for dock and factory scenes
 * @constraint metres, +Y up, +Z towards the bow; the hull and scene origins are on the waterline
 * @constraint use matching scale for adjoining pieces and align the named snap or landing anchors
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeCargoShip({ module: "cargo-ship-catwalk", length: 12, out: "assets/cargo-ship" });
 */
export async function bakeCargoShip(options: IBakeCargoShipOptions): Promise<IEnvironmentBake[]> {
  const caller = "bakeCargoShip";
  const kit = resolvePaintedKit(options, caller, cargoShipKind, cargoShipModules, cargoShipAccent);
  const { length, boomAngle, hatchAngle, open, mark, wet } = options;
  const lengths = cargoShipLengths[kit.id as keyof typeof cargoShipLengths];
  if (length !== undefined && !lengths)
    throw new Error(`${caller}: ${kit.id} has no length control`);
  if (boomAngle !== undefined && kit.id !== "crane")
    throw new Error(`${caller}: only the crane has a boom angle`);
  if (hatchAngle !== undefined && !cargoShipHatchModules.some((id) => id === kit.id))
    throw new Error(`${caller}: ${kit.id} has no hatch angle control`);
  if (open !== undefined && (typeof open !== "boolean" || !["container", "hold"].includes(kit.id)))
    throw new Error(`${caller}: open is a boolean for the container or hold`);
  if (mark !== undefined && (kit.id !== "deck-mark" || !["A", "B"].includes(mark)))
    throw new Error(`${caller}: the deck mark is A or B`);
  if (wet !== undefined && typeof wet !== "boolean")
    throw new Error(`${caller}: wet must be a boolean`);
  const variant =
    kitDimensionSuffix(caller, "length", length, lengths, kit.id) +
    kitDimensionSuffix(caller, "boomAngle", boomAngle, cargoShipCraneAngle, kit.id) +
    kitDimensionSuffix(caller, "hatchAngle", hatchAngle, cargoShipHatchAngle, kit.id) +
    (open !== undefined && open !== (kit.id === "hold") ? (open ? "-open" : "-closed") : "") +
    (mark === "B" ? "-mark-b" : "") +
    (wet === true ? "-wet" : "");
  return writeStaticKit(
    await buildCargoShip(kit.id, { ...options, ...kit }),
    options.out,
    kit.filename.replace(/\.glb$/u, `${variant}.glb`),
    options.materials,
    true,
  );
}

/**
 * Bake original Baltic riverside city modules, from panel apartments to bridge, fortress and rail.
 * @situation build an editable realistic Baltic riverside city with panel apartment bays, streets, a limestone fortress, shops, bridge spans, embankments and rail yard
 * @situation bake intact, damaged or collapsed concrete apartment blocks and winter asphalt street tiles
 * @constraint metres, +Y up, +Z front; 40 metre road, bridge and track pitch with named connectors; translate a bridge by its deck height to meet raised approaches
 * @constraint use matching carriageway width, elevation and tile alignment on each connected road or bridge piece; material finishes preserve geometry and anchors
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeNarva({ module: "narva-apartment", floors: 7, state: "damaged", out: "assets/narva" });
 */
export async function bakeNarva(options: IBakeNarvaOptions): Promise<IEnvironmentBake[]> {
  const recipe = resolveNarva(options);
  return writeStaticKit(
    await buildNarva(recipe),
    options.out,
    recipe.filename,
    options.materials,
    true,
  );
}

/**
 * Bake a tile of ground to GLBs, one per level of detail: gravel, sand, snow, mud, forest floor, soil,
 * lawn, cobbles, asphalt, concrete, slabs, tiles, planks, parquet, tram tracks, crossings, lava and
 * ice. Each GLB is standard PBR: colour, normal and occlusion-roughness-metalness textures in WebP,
 * relief as real geometry, and loose stones, leaves, moss, blades and water as their own meshes.
 * @situation a realistic floor, road, path, yard, plaza, field or street surface for a level
 * @situation cobblestone street, gravel path, muddy tractor track, forest floor, snowy or sandy ground
 * @situation tileable PBR ground texture with normal and roughness maps
 * @situation wet, worn, mossy, muddy, snowy, frosty or leaf-covered ground
 * @situation wooden floorboards, parquet, terrazzo, mosaic or tread plate floor
 * @situation ground material or floor texture: paving stones, asphalt road surface, gravel, dirt
 * @situation garden path, grass path, dirt road, village street, sidewalk paving, brick floor
 * @situation beach sand, cracked dry desert ground, puddles on the road, tire tracks in mud
 * @situation the floor looks flat and boring, make the ground look realistic
 * @constraint `environmentElements({ kind: "ground" })` lists every id; +Y is up and the tile is centred on its origin
 * @constraint neighbours tile without a seam: bake each with `offset` one `size` apart; laid stones (`stones-*`) have no offset
 * @constraint a ground that cannot show `wear` or `wetness` rejects it by name; `seed` moves litter beds and what weather adds, so tracks, blades and stone fields are the same for every seed
 * @constraint LOD 0 can carry 60 000 triangles of stones and blades; lower `dressing` or use a later LOD for wide areas
 * @constraint an override in `materials` names a slot from the bake's `materialSlots` and must exist in at least one LOD
 * @requires npm i -D @threenative/procedural-environment
 * @example await bakeGround({ ground: "cobbles", seed: 1, lods: [0, 1, 2], out: "assets/ground" });
 * @example await bakeGround({ ground: "cobbles", wetness: 0.6, weather: { moss: 0.4 }, litter: "autumn", out: "assets/ground" });
 */
export async function bakeGround(options: IBakeGroundOptions): Promise<IEnvironmentBake[]> {
  const { lods = [0], materials, out, seed = 1 } = options;
  checkSeedAndLods("bakeGround", seed, lods);
  const recipe = resolveGround(options, (id, ids) => nearestPresets(id, 3, ids));
  const overrides = await prepareMaterialOverrides(materials);
  const levels: { lod: number; group: Group }[] = [];
  for await (const level of buildGround(recipe, lods)) levels.push(level);
  // A far level drops its loose pieces, so an override has to find its slot in one level only.
  const slots = new Set(levels.flatMap(({ group }) => [...staticKitMaterials(group).keys()]));
  for (const slot of overrides.slots.keys())
    if (!slots.has(slot))
      throw new Error(
        `bakeGround: ${recipe.element.id} has no material slot "${slot}". Choose ${[...slots].sort().join(", ")}.`,
      );
  const baked: IEnvironmentBake[] = [];
  for (const { group, lod } of levels) {
    const present = staticKitMaterials(group);
    const own = Object.fromEntries(
      Object.entries(materials ?? {}).filter(([slot]) => present.has(slot)),
    );
    const filename = `${recipe.filename}${overrides.suffix}-lod${lod}.glb`;
    const [entry] = await writeStaticKit(group, out, filename, own, true, false);
    if (entry) baked.push({ ...entry, lod });
  }
  return baked;
}

export interface IBakeGroundTextureOptions
  extends Omit<IBakeGroundOptions, "dressing" | "lods" | "materials"> {
  /** Metres the maps cover before they repeat, 0.5 to 8. Default 4 by 4, or the preset's own. */
  readonly size?: readonly [number, number];
  /** How far wide light and dark patches fade, 0 to 1, so they do not mark the repeat. Default 0.7. */
  readonly even?: number;
}

/** Three images that repeat without a seam in both directions. */
export interface IGroundTextureBake {
  /** sRGB color. */
  readonly color: string;
  /** Tangent-space normal, green up. */
  readonly normal: string;
  /** Linear data: occlusion in red, roughness in green, metalness in blue. */
  readonly surface: string;
  /** Metres one repeat covers. It snaps to the pattern, so use this and not the size you asked for. */
  readonly size: readonly [number, number];
}

/**
 * Bake a ground to a color, a normal and a surface map that repeat without a seam, for a whole field,
 * road, plaza or terrain. The bake finds the pattern's own repeat and cuts along joints and around
 * stones, so no straight edge shows. Fallen leaves, stones and blades are painted in from above.
 * @situation cover a full field, a large plaza or a whole terrain with one ground
 * @situation seamless repeating ground texture, tiling floor material, endless ground
 * @situation a big open area of cobbles, gravel, soil, sand or forest floor
 * @constraint takes the options of `bakeGround` except `lods`, `materials` and `dressing`; `size` is at most 8 metres
 * @constraint repeat every `size` from the result, in metres: it snaps within 10 percent to the pattern
 * @constraint a large repeat with one strong feature, such as one manhole, still shows that feature again; choose a plain surface for wide areas
 * @constraint for a moving meadow with a path, lay this under `MeadowGrass3D` and return 0 on the path from its `getDensity`
 * @constraint in plain Three.js set `RepeatWrapping` and `texture.repeat` to the plane's metres over `size`; in a world package give `loadTerrainSplat` the three files as a layer's `maps` and `size` as its `tile`
 * @requires npm i -D @threenative/procedural-environment
 * @override size
 * @override resolution
 * @override even
 * @example const cobbles = await bakeGroundTexture({ ground: "cobbles", size: [6, 6], resolution: 2048, out: "assets/ground" });
 */
export async function bakeGroundTexture(
  options: IBakeGroundTextureOptions,
): Promise<IGroundTextureBake> {
  const { even = 0.7, out, seed = 1, size } = options;
  if (!(even >= 0 && even <= 1))
    throw new Error(`bakeGroundTexture: even must be 0 to 1, got ${even}`);
  checkSeedAndLods("bakeGroundTexture", seed, [0]);
  for (const key of ["dressing", "lods", "materials"])
    if (key in options) throw new Error(`bakeGroundTexture: ${key} belongs to bakeGround`);
  if (size && Math.max(...size) > 8)
    throw new Error(`bakeGroundTexture: size must be 0.5 to 8, got ${size.join(" by ")}`);
  const recipe = resolveGround(options, (id, ids) => nearestPresets(id, 3, ids));
  const { maps, size: found } = await buildGroundTexture(recipe, even);
  const { height, width } = maps;
  await mkdir(out, { recursive: true });
  const write = async (kind: "color" | "normal" | "surface") => {
    const file = path.join(
      out,
      `${recipe.filename}-repeat${even === 0.7 ? "" : `-even${even}`}-${kind}.webp`,
    );
    await sharp(maps[kind], { raw: { channels: 3, height, width } })
      // Lossy blocks do not know that the edges meet, and a normal map shows it as a line.
      .webp(
        kind === "color"
          ? { quality: 90, smartSubsample: true }
          : { nearLossless: true, quality: 60 },
      )
      .toFile(file);
    return file;
  };
  const [color, normal, surface] = await Promise.all([
    write("color"),
    write("normal"),
    write("surface"),
  ]);
  return { color, normal, size: found, surface };
}

async function writeStaticKit(
  group: Group,
  out: string,
  filename: string,
  materials?: object,
  compressTextures = false,
  nameOverrides = true,
): Promise<IEnvironmentBake[]> {
  const surfaces = staticKitMaterials(group);
  const overrides = await prepareMaterialOverrides(materials);
  applyMaterialOverrides(group.name, surfaces, overrides.slots);
  const box = new Box3().setFromObject(group);
  let triangles = 0;
  group.traverse((node) => {
    const mesh = node as Mesh;
    if (mesh.isMesh)
      triangles += (mesh.geometry.index?.count ?? mesh.geometry.getAttribute("position").count) / 3;
  });
  const file = path.join(
    out,
    nameOverrides ? filename.replace(/\.glb$/u, `${overrides.suffix}.glb`) : filename,
  );
  const bytes = await exportStaticGlb(group);
  await mkdir(out, { recursive: true });
  await writeAtomic(
    file,
    compressTextures || overrides.slots.size ? await webpImages(bytes) : bytes,
  );
  return [
    {
      bounds: { max: box.max.toArray(), min: box.min.toArray() },
      lod: 0,
      path: file,
      triangles,
      materialSlots: [...surfaces.keys()].sort(),
    },
  ];
}

export {
  type IBakeSeedThreeEntry,
  type IBakeSeedThreeOptions,
  type ISeedThreeControl,
  type ISeedThreeElement,
  type ISeedThreeSpeciesInfo,
  type SeedThreeSlot,
  bakeSeedThree,
  seedThreeControls,
  seedThreeElements,
  seedThreeKind,
  seedThreeMaterialSlots,
  seedThreeSlots,
  seedThreeSpecies,
} from "./seedthree.js";
export type {
  GroundGrowth,
  GroundLitter,
  GroundMaterialSlot,
  GroundWeatherKey,
  IBakeGroundOptions,
} from "./ground.js";
export { seedThreeAssetsAvailable } from "./seedthree-assets.js";
