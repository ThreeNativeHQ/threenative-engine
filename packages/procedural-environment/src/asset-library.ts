// `@threenative/procedural-environment/asset-library` (PRD-915): this package's bake catalog as one
// source of the shared Asset Library (`createAssetLibraryPlugin` in create-threenative). The page
// asks it for the catalog and for bakes; it calls the package's own bake functions, so the library
// shows exactly what a game gets. `save` copies a bake into the game's `assets/`.
import { copyFile, mkdir, readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ForestKit from "../vendor/forest-kit/index.js";
import Outcrop from "../vendor/outcrop.js";
import {
  cargoShipAccent,
  cargoShipCraneAngle,
  cargoShipHatchAngle,
  cargoShipHatchModules,
  cargoShipKind,
  cargoShipLengths,
} from "./cargo-ship.js";
import { cityModules, cityRoadDefaults, cityRoadEdgeModules } from "./city.js";
import {
  type CourtyardFinish,
  courtyardAccents,
  courtyardFinishes,
  courtyardId,
  courtyardModules,
  isReferenceModule,
} from "./desert-courtyard.js";
import { isMarketProp } from "./desert-market-props.js";
import { frontierAccent, frontierModules } from "./frontier.js";
import {
  type GroundGrowth,
  type GroundLitter,
  groundGrowths,
  groundKind,
  groundLitter,
  groundModules,
  groundWeatherKeys,
} from "./ground.js";
import type { EnvironmentKind, IEnvironmentBake } from "./index.js";
import { logisticsAccent, logisticsModules, logisticsShelfCount } from "./logistics.js";
import { meadowBarkTint, meadowFullness, meadowLeafTint } from "./meadow-plants.js";
import { litMechanismModules, mechanismAccent } from "./mechanisms.js";
import type { NarvaSeason, NarvaState } from "./narva-kit.js";
import {
  narvaDefaultSeason,
  narvaFinishes,
  narvaKind,
  narvaModules,
  narvaSeasons,
  narvaStates,
  narvaTint,
} from "./narva.js";
import { flatPickupModules, pickupAccent } from "./pickups.js";
import { railAccent, railModules } from "./rail.js";
import { seedThreeCatalogControls, seedThreeElements, seedThreeKind } from "./seedthree.js";
import { sportsDimensions, sportsModules } from "./sports.js";
import { type WoodFinish, defaultWoodFinish, woodFinishes } from "./static-kit-materials.js";
import { stationAccent, stationRoofModules } from "./station.js";
import { type IStylizedAsset, stylizedAssets } from "./stylized.js";
import { tavernAccent, tavernIron, tavernModules, tavernWoodRoughness } from "./tavern.js";
import { type TreeCondition, conditionedTrees, treeConditions } from "./tree-condition.js";
import {
  deskLampTilt,
  workshopAccent,
  workshopHeights,
  workshopLitModules,
  workshopModules,
  workshopOpeningModules,
  workshopSeatCounts,
  workshopShelfCount,
  workshopWidths,
  workshopWoodRoughness,
  workshopWoodTint,
  workshopWoodless,
} from "./workshop.js";

const frontierPaintable = frontierModules
  .filter(({ id }) => id !== "ore")
  .map(({ id }) => `frontier-${id}`);

type Package = typeof import("./index.js");

/** One control in the library's panel; `only` limits it to those element ids. Unset = the bake's default. */
interface IControl {
  key: string;
  label: string;
  type: "range" | "select" | "toggle" | "text" | "color";
  group?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  labels?: string[];
  default?: number | string | boolean;
  only?: string[];
}

const unit = (key: string, label: string, group: string): IControl => ({
  key,
  label,
  type: "range",
  group,
  min: 0,
  max: 1,
  step: 0.01,
});
const WOOD_FINISH: IControl = {
  key: "woodFinish",
  label: "Wood finish",
  group: "Materials",
  type: "select",
  options: Object.keys(woodFinishes),
  labels: Object.values(woodFinishes),
  default: defaultWoodFinish,
};
const workshopWood = workshopModules
  .filter(({ id }) => !workshopWoodless.has(id))
  .map(({ id }) => `workshop-${id}`);
const ROCK_TRAITS: IControl[] = [
  unit("roughness", "Roughness", "Shape"),
  unit("chipping", "Chipping", "Shape"),
  unit("fracture", "Fracture", "Shape"),
  unit("columnar", "Columnar", "Shape"),
  unit("strata", "Strata", "Shape"),
  { key: "layers", label: "Beds", type: "range", group: "Shape", min: 2, max: 30, step: 1 },
  { key: "tilt", label: "Bed tilt", type: "range", group: "Shape", min: -35, max: 35, step: 1 },
  unit("weathering", "Weathering", "Shape"),
];
const ROCK_SURFACE: IControl[] = [
  unit("banding", "Banding", "Surface"),
  unit("edgeWear", "Edge wear", "Surface"),
  unit("cavity", "Crevices", "Surface"),
  unit("moss", "Moss", "Surface"),
  unit("sand", "Sand", "Surface"),
  unit("lichen", "Lichen", "Surface"),
  unit("snow", "Snow", "Surface"),
  unit("tide", "Tide line", "Surface"),
];
const SIZE: IControl[] = ["Width", "Height", "Depth"].map((label, k) => ({
  key: `size${k}`,
  label: `${label} x`,
  type: "range",
  group: "Size",
  min: 0.4,
  max: 2.5,
  step: 0.05,
  default: 1,
}));
const TEXTURES: IControl = {
  key: "textures",
  label: "Textures",
  type: "select",
  options: ["scans", "generated"],
  default: "scans",
};

const groundsWhere = (keep: (ground: ReturnType<typeof groundModules>[number]) => boolean) =>
  groundModules()
    .filter(keep)
    .map(({ id }) => `${groundKind}-${id}`);
const GROUND_SURFACES = groundsWhere(({ type }) => type === "surface");
const GROUND_LITTERED = groundsWhere(({ type }) => type !== "stones");
const GROUND_WEATHER: IControl[] = groundWeatherKeys.map((key) =>
  unit(key, key.charAt(0).toUpperCase() + key.slice(1), "Weather"),
);
const metres = (key: string, label: string, min: number, max: number): IControl => ({
  key,
  label,
  type: "range",
  group: "Tile",
  min,
  max,
  step: 0.5,
});
const GROUND: IControl[] = [
  metres("width", "Width", 0.5, 12),
  metres("depth", "Depth", 0.5, 12),
  { ...metres("offsetX", "Offset X", -24, 24), only: GROUND_LITTERED },
  { ...metres("offsetZ", "Offset Z", -24, 24), only: GROUND_LITTERED },
  {
    key: "resolution",
    label: "Texture size",
    group: "Tile",
    type: "select",
    options: ["256", "512", "1024", "2048"],
    default: "1024",
  },
  {
    key: "scale",
    label: "Pattern scale",
    group: "Pattern",
    type: "range",
    min: 0.25,
    max: 4,
    step: 0.05,
    default: 1,
    only: GROUND_SURFACES,
  },
  {
    key: "angle",
    label: "Pattern angle",
    group: "Pattern",
    type: "range",
    min: -180,
    max: 180,
    step: 5,
    default: 0,
    only: GROUND_SURFACES,
  },
  { ...unit("wetness", "Wetness", "Condition"), only: groundsWhere(({ wets }) => wets) },
  { ...unit("wear", "Wear", "Condition"), only: groundsWhere(({ wears }) => wears) },
  ...GROUND_WEATHER,
  {
    key: "growth",
    label: "Growth",
    group: "Dressing",
    type: "select",
    options: ["none", ...groundGrowths],
    default: "none",
  },
  {
    key: "bed",
    label: "Litter bed",
    group: "Dressing",
    type: "select",
    options: ["none", ...Object.keys(groundLitter)],
    labels: ["None", ...Object.values(groundLitter)],
    default: "none",
    only: GROUND_LITTERED,
  },
  unit("dressing", "Loose pieces kept", "Dressing"),
  {
    key: "groundTint",
    label: "Ground tint",
    group: "Materials",
    type: "color",
    default: "#ffffff",
  },
  { ...unit("groundRoughness", "Ground roughness", "Materials"), default: 1 },
];

/** The panel each kind shows. A kind missing here gets seed and LOD only. */
function controls(biomes: string[], scannedCover: string[]): Record<string, IControl[]> {
  const roadsWithSockets = cityModules()
    .filter(({ edges }) => edges.length > 0)
    .map(({ id }) => id);
  const road = (control: IControl): IControl => ({ group: "Road geometry", ...control });
  const finish = (control: IControl): IControl => ({ group: "Road finish", ...control });
  return {
    [seedThreeKind]: seedThreeCatalogControls()[seedThreeKind] ?? [],
    [groundKind]: GROUND,
    tree: [
      TEXTURES,
      {
        key: "condition",
        label: "Condition",
        group: "Condition",
        type: "select",
        options: ["living", ...Object.keys(treeConditions)],
        labels: ["Living", "Winter, no leaves", "Dead", "Burnt"],
        default: "living",
        only: conditionedTrees(),
      },
      {
        ...unit("breakage", "Snapped limbs (not on a living tree)", "Condition"),
        step: 0.05,
        only: conditionedTrees(),
      },
    ],
    cover: [
      { ...TEXTURES, only: scannedCover },
      ...Object.entries(ForestKit.PRESETS).flatMap(([id, { stock }]): IControl[] =>
        stock === undefined
          ? []
          : [
              {
                key: "count",
                label: "Mushrooms",
                group: "Cluster",
                type: "range",
                min: 1,
                max: 12,
                step: 1,
                default: stock.count,
                only: [id],
              },
              {
                key: "capColor",
                label: "Cap color",
                group: "Materials",
                type: "color",
                default: stock.capColor,
                only: [id],
              },
            ],
      ),
    ],
    debris: [TEXTURES],
    [narvaKind]: [
      ...narvaModules.flatMap(({ id, dimensions }) =>
        Object.entries(dimensions ?? {}).map(
          ([key, spec]): IControl => ({
            key,
            label:
              key === "floors"
                ? "Floors"
                : key === "height" && /^(apartment|panel|balcony|corner|end|stairwell)/u.test(id)
                  ? "Floor height (m)"
                  : `${key[0]?.toUpperCase()}${key.slice(1)} (m)`,
            group: "Geometry",
            type: "range",
            ...spec,
            only: [`${narvaKind}-${id}`],
          }),
        ),
      ),
      ...narvaModules.flatMap(({ id, state, seasonal }): IControl[] => [
        ...(state
          ? [
              {
                key: "state",
                label: "Building state",
                group: "Geometry",
                type: "select" as const,
                options: [...narvaStates],
                default: state,
                only: [`${narvaKind}-${id}`],
              },
            ]
          : []),
        ...(seasonal
          ? [
              {
                key: "season",
                label: "Season",
                group: "Surface",
                type: "select" as const,
                options: [...narvaSeasons],
                default: narvaDefaultSeason(id),
                only: [`${narvaKind}-${id}`],
              },
            ]
          : []),
      ]),
      {
        key: "finish",
        label: "Surface finish",
        group: "Materials",
        type: "select",
        options: [...narvaFinishes],
        default: "scanned",
      },
      { key: "tint", label: "Surface tint", group: "Materials", type: "color", default: narvaTint },
    ],
    [courtyardId]: [
      ...courtyardModules.flatMap(({ id, dimensions }) =>
        Object.entries(dimensions).map(
          ([key, range]): IControl => ({
            key,
            label:
              {
                width: "Width (m)",
                height: "Height (m)",
                depth: "Depth (m)",
                opening: "Opening width (m)",
                steps: "Step count",
              }[key] ?? key,
            group: "Geometry",
            type: "range",
            ...range,
            only: [`${courtyardId}-${id}`],
          }),
        ),
      ),
      {
        key: "rail",
        label: "Stair side wall",
        type: "select",
        group: "Geometry",
        options: ["left", "right", "none"],
        labels: ["Left", "Right", "None"],
        default: "left",
        only: [`${courtyardId}-stairs`],
      },
      {
        key: "finish",
        label: "Surface finish",
        type: "select",
        group: "Materials",
        default: "scanned",
        options: Object.keys(courtyardFinishes),
        labels: Object.values(courtyardFinishes),
        only: courtyardModules
          .filter(({ id }) => id !== "palm")
          .map(({ id }) => `${courtyardId}-${id}`),
      },
      {
        key: "stoneTint",
        label: "Stone tint",
        type: "color",
        group: "Materials",
        default: "#e8d3b9",
        only: courtyardModules
          .filter(
            ({ id }) =>
              id !== "palm" && id !== "crate" && !isMarketProp(id) && !isReferenceModule(id),
          )
          .map(({ id }) => `${courtyardId}-${id}`),
      },
      ...Object.entries(courtyardAccents).map(
        ([id, color]): IControl => ({
          key: "accent",
          label: id === "amphora" ? "Clay color" : "Canvas dye",
          type: "color",
          group: "Materials",
          default: color,
          only: [`${courtyardId}-${id}`],
        }),
      ),
      {
        key: "filled",
        label: "Stock with produce",
        type: "toggle",
        group: "Geometry",
        default: true,
        only: [`${courtyardId}-basket`],
      },
      {
        key: "mark",
        label: "Letter",
        type: "select",
        group: "Geometry",
        options: ["A", "B"],
        default: "A",
        only: [`${courtyardId}-court-marker`],
      },
    ],
    mechanism: [
      { key: "accent", label: "Accent color", type: "color", default: mechanismAccent },
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
      {
        key: "active",
        label: "Active",
        type: "toggle",
        default: false,
        only: litMechanismModules.map((id) => `mechanism-${id}`),
      },
    ],
    tavern: [
      WOOD_FINISH,
      {
        key: "accent",
        label: "Wood tint",
        group: "Materials",
        type: "color",
        default: tavernAccent,
      },
      {
        key: "ironTint",
        label: "Iron tint",
        group: "Materials",
        type: "color",
        default: tavernIron,
      },
      { ...unit("woodRoughness", "Wood roughness", "Materials"), default: tavernWoodRoughness },
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
      ...tavernModules.map(
        (entry): IControl => ({
          key: "width",
          label: "widthLabel" in entry ? entry.widthLabel : "Width",
          type: "range",
          step: "widthStep" in entry ? entry.widthStep : 0.01,
          ...entry.width,
          only: [`tavern-${entry.id}`],
        }),
      ),
      { key: "open", label: "Remove lid", type: "toggle", default: false, only: ["tavern-barrel"] },
    ],
    meadow: [
      {
        key: "fullness",
        label: "Fullness",
        group: "Crown",
        type: "range",
        step: 0.05,
        ...meadowFullness,
      },
      { key: "bare", label: "Bare in winter", group: "Crown", type: "toggle", default: false },
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
      {
        key: "accent",
        label: "Leaf tint",
        group: "Materials",
        type: "color",
        default: meadowLeafTint,
      },
      {
        key: "barkTint",
        label: "Bark tint",
        group: "Materials",
        type: "color",
        default: meadowBarkTint,
      },
    ],
    workshop: [
      { key: "accent", label: "Accent color", type: "color", default: workshopAccent },
      { ...WOOD_FINISH, only: workshopWood },
      {
        key: "woodTint",
        label: "Wood tint",
        group: "Materials",
        type: "color",
        default: workshopWoodTint,
        only: workshopWood,
      },
      {
        ...unit("woodRoughness", "Wood roughness", "Materials"),
        default: workshopWoodRoughness,
        only: workshopWood,
      },
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
      ...(
        [
          ["width", "Width", workshopWidths],
          ["height", "Seat height", workshopHeights],
        ] as const
      ).flatMap(([key, label, ranges]) =>
        Object.entries(ranges).map(
          ([id, range]): IControl => ({
            key,
            label: id === "floor-lamp" ? "Height" : label,
            type: "range",
            step: 0.01,
            ...range,
            only: [`workshop-${id}`],
          }),
        ),
      ),
      {
        key: "open",
        label: "Open",
        type: "toggle",
        default: false,
        only: workshopOpeningModules.map((id) => `workshop-${id}`),
      },
      ...Object.entries(workshopSeatCounts).map(
        ([id, seats]): IControl => ({
          key: "seats",
          label: "Seats",
          type: "range",
          step: seats.max - seats.min,
          ...seats,
          only: [`workshop-${id}`],
        }),
      ),
      {
        key: "shelves",
        label: "Shelf levels",
        type: "range",
        ...workshopShelfCount,
        step: 1,
        only: ["workshop-bookcase"],
      },
      {
        key: "tilt",
        label: "Tilt",
        type: "range",
        ...deskLampTilt,
        step: 1,
        only: ["workshop-desk-lamp"],
      },
      {
        key: "lit",
        label: "Lit",
        type: "toggle",
        default: false,
        only: workshopLitModules.map((id) => `workshop-${id}`),
      },
    ],
    [cargoShipKind]: [
      {
        key: "accent",
        label: "Safety or container paint",
        type: "color",
        group: "Materials",
        default: cargoShipAccent,
        only: [
          "scene",
          "hull",
          "foredeck",
          "deck-bay",
          "bridge",
          "bridge-service",
          "bridge-operations",
          "bridge-crew",
          "bridge-pilothouse",
          "crane",
          "catwalk",
          "stairs",
          "hold",
          "corridor",
          "container",
        ].map((id) => `cargo-ship-${id}`),
      },
      {
        key: "wet",
        label: "Wet steel",
        type: "toggle",
        group: "Materials",
        default: false,
        only: [
          ...cargoShipHatchModules,
          "hull",
          "deck-bay",
          "hold",
          "corridor",
          "container",
          "stairs",
        ].map((id) => `cargo-ship-${id}`),
      },
      ...Object.entries(cargoShipLengths).map(
        ([id, range]): IControl => ({
          key: "length",
          label: "Length (m)",
          type: "range",
          group: "Dimensions",
          ...range,
          step: 0.25,
          only: [`cargo-ship-${id}`],
        }),
      ),
      {
        key: "boomAngle",
        label: "Boom elevation (°)",
        type: "range",
        group: "Pose",
        ...cargoShipCraneAngle,
        step: 1,
        only: ["cargo-ship-crane"],
      },
      {
        key: "hatchAngle",
        label: "Hatch opening (°)",
        type: "range",
        group: "Pose",
        ...cargoShipHatchAngle,
        step: 1,
        only: cargoShipHatchModules.map((id) => `cargo-ship-${id}`),
      },
      {
        key: "open",
        label: "Open doors",
        type: "toggle",
        group: "Pose",
        default: true,
        only: ["cargo-ship-hold"],
      },
      {
        key: "open",
        label: "Open doors",
        type: "toggle",
        group: "Pose",
        default: false,
        only: ["cargo-ship-container"],
      },
      {
        key: "mark",
        label: "Deck letter",
        type: "select",
        group: "Paint",
        default: "A",
        options: ["A", "B"],
        only: ["cargo-ship-deck-mark"],
      },
    ],
    logistics: [
      {
        key: "accent",
        label: "Accent color",
        type: "color",
        default: logisticsAccent,
        only: logisticsModules
          .filter(({ id }) => id !== "pallet")
          .map(({ id }) => `logistics-${id}`),
      },
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
      {
        key: "shelves",
        label: "Shelf levels",
        type: "range",
        ...logisticsShelfCount,
        step: 1,
        only: ["logistics-rack"],
      },
      {
        key: "open",
        label: "Doors open",
        type: "toggle",
        default: false,
        only: ["logistics-container"],
      },
    ],
    sports: [
      ...sportsModules.map(
        ({ id, accent }): IControl => ({
          key: "accent",
          label: "Accent color",
          type: "color",
          default: accent,
          only: [`sports-${id}`],
        }),
      ),
      ...Object.entries(sportsDimensions).flatMap(([id, dimensions]) =>
        Object.entries(dimensions).map(
          ([key, rules]): IControl => ({
            key,
            ...rules,
            type: "range",
            step: 0.01,
            only: [`sports-${id}`],
          }),
        ),
      ),
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
    ],
    rail: [
      {
        key: "accent",
        label: "Accent color",
        type: "color",
        default: railAccent,
        only: railModules
          .filter(({ id }) => ["ramp", "bridge", "stop", "cart"].includes(id))
          .map(({ id }) => `rail-${id}`),
      },
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
    ],
    pickup: [
      { key: "accent", label: "Accent color", type: "color", default: pickupAccent },
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
      {
        key: "pose",
        label: "Pose",
        type: "select",
        options: ["upright", "flat"],
        default: "upright",
        only: flatPickupModules.map((id) => `pickup-${id}`),
      },
    ],
    frontier: [
      {
        key: "accent",
        label: "Team color",
        type: "color",
        default: frontierAccent,
        only: frontierPaintable,
      },
      { key: "scale", label: "Scale", type: "range", min: 0.5, max: 2, step: 0.05, default: 1 },
    ],
    station: [
      { key: "accent", label: "Accent paint", type: "color", default: stationAccent },
      { key: "roof", label: "Ceiling", type: "toggle", default: false, only: stationRoofModules },
    ],
    rock: [
      { key: "biome", label: "Biome", type: "select", options: biomes, default: "hills" },
      { key: "detail", label: "Detail", type: "range", min: 0, max: 1, step: 0.05, default: 0.3 },
      {
        key: "module",
        label: "Module along X",
        type: "range",
        min: -3,
        max: 3,
        step: 1,
        default: 0,
        only: ["cliff"],
      },
      ...SIZE,
      ...ROCK_TRAITS,
      ...ROCK_SURFACE,
    ],
    city: [
      road({
        key: "roadWidth",
        label: "Road width (m)",
        type: "range",
        min: 6,
        max: 16,
        step: 0.25,
        default: cityRoadDefaults.roadWidth,
        only: ["straight", "curve"],
      }),
      road({
        key: "roadLength",
        label: "Road length (m)",
        type: "range",
        min: 8,
        max: 200,
        step: 1,
        default: cityRoadDefaults.roadLength,
        only: ["straight"],
      }),
      road({
        key: "bendAngle",
        label: "Bend angle (°)",
        type: "range",
        min: 5,
        max: 180,
        step: 1,
        default: cityRoadDefaults.bendAngle,
        only: ["curve"],
      }),
      road({
        key: "bendRadius",
        label: "Bend radius (m)",
        type: "range",
        min: 12,
        max: 120,
        step: 1,
        default: cityRoadDefaults.bendRadius,
        only: ["curve"],
      }),
      road({
        key: "bendSide",
        label: "Bend direction",
        type: "select",
        options: ["left", "right"],
        default: cityRoadDefaults.bendSide,
        only: ["curve"],
      }),
      finish({
        key: "roadSurface",
        label: "Road surface",
        type: "select",
        options: ["asphalt", "concrete", "paving"],
        default: cityRoadDefaults.roadSurface,
        only: roadsWithSockets,
      }),
      finish({
        key: "sidewalk",
        label: "Sidewalks",
        type: "toggle",
        default: true,
        only: cityRoadEdgeModules,
      }),
      finish({
        key: "curb",
        label: "Curbs",
        type: "toggle",
        default: true,
        only: cityRoadEdgeModules,
      }),
      finish({
        key: "markings",
        label: "Lane markings",
        type: "toggle",
        default: true,
        only: ["straight", "curve"],
      }),
      { key: "detail", label: "Detail", type: "range", min: 0, max: 2, step: 1, default: 2 },
      { key: "wet", label: "Wetness", type: "range", min: 0, max: 100, step: 1, default: 30 },
      { key: "floors", label: "Floors", type: "range", min: 2, max: 12, step: 1, default: 4 },
      { key: "text", label: "Sign text", type: "text", default: "" },
      { key: "dressing", label: "Street fixtures", type: "toggle", default: true },
    ],
  };
}

const num = (q: URLSearchParams, key: string) => (q.has(key) ? Number(q.get(key)) : undefined);
const pick = (q: URLSearchParams, list: IControl[]) => {
  const out: Record<string, number> = {};
  for (const { key } of list) if (q.has(key)) out[key] = Number(q.get(key));
  return Object.keys(out).length ? out : undefined;
};
const opt = <T>(key: string, value: T | undefined) => (value === undefined ? {} : { [key]: value });

function furnitureFinish(q: URLSearchParams) {
  const finish = q.get("woodFinish") as WoodFinish | null;
  const color = q.get("woodTint") ?? undefined;
  const roughness = num(q, "woodRoughness");
  const iron = q.get("ironTint") ?? undefined;
  const wood = color === undefined && roughness === undefined ? undefined : { color, roughness };
  const materials = {
    ...opt("wood", wood),
    ...opt("iron", iron === undefined ? undefined : { color: iron }),
  };
  return {
    woodFinish: finish ?? undefined,
    materials: Object.keys(materials).length ? materials : undefined,
  };
}

function rockBake(
  pkg: Package,
  q: URLSearchParams,
  base: { seed: number; lods: number[]; out: string },
) {
  const id = q.get("id") ?? "";
  const form = Outcrop.FORMS[id]?.size ?? [1, 1, 1];
  const scale = SIZE.map(({ key }) => num(q, key) ?? 1);
  const size = scale.some((v) => v !== 1)
    ? (form.map((v, k) => v * (scale[k] as number)) as [number, number, number])
    : undefined;
  return pkg.bakeRock({
    form: id,
    biome: q.get("biome") ?? "hills",
    ...base,
    ...opt("detail", num(q, "detail")),
    ...opt("module", num(q, "module") || undefined),
    ...opt("size", size),
    ...opt("traits", pick(q, ROCK_TRAITS)),
    ...opt("surface", pick(q, ROCK_SURFACE)),
  });
}

/** A living tree has no breakage to set, so the slider waits for a condition. */
function vegetationState(q: URLSearchParams) {
  const condition = q.get("condition") ?? "living";
  const fungi = {
    ...opt("count", num(q, "count")),
    ...opt("capColor", q.get("capColor") ?? undefined),
  };
  return {
    ...(condition === "living"
      ? {}
      : { condition: condition as TreeCondition, ...opt("breakage", num(q, "breakage")) }),
    ...opt("fungi", Object.keys(fungi).length ? fungi : undefined),
  };
}

function toggle(q: URLSearchParams, key: string): boolean | undefined {
  const value = q.get(key);
  if (value === null) return undefined;
  if (value !== "true" && value !== "false") throw new Error(`Invalid toggle: ${key}`);
  return value === "true";
}

/** Query values are strings; SeedThree accepts numbers and booleans natively, so convert the obvious ones. */
function queryValue(value: string): unknown {
  if (value === "true") return true;
  if (value === "false") return false;
  if (/^-?(?:\d+\.?\d*|\.\d+)$/u.test(value)) return Number(value);
  return value;
}

function groundBake(
  pkg: Package,
  q: URLSearchParams,
  base: { seed: number; lods: number[]; out: string },
) {
  const pair = (a: string, b: string, rest: number): [number, number] | undefined =>
    q.has(a) || q.has(b) ? [num(q, a) ?? rest, num(q, b) ?? rest] : undefined;
  const choice = (key: string) => {
    const value = q.get(key);
    return value === null || value === "none" ? undefined : value;
  };
  const finish = {
    ...opt("color", q.get("groundTint") ?? undefined),
    ...opt("roughness", num(q, "groundRoughness")),
  };
  return pkg.bakeGround({
    ground: (q.get("id") ?? "").replace(`${groundKind}-`, ""),
    ...base,
    ...opt("size", pair("width", "depth", 4)),
    ...opt("offset", pair("offsetX", "offsetZ", 0)),
    ...opt("resolution", num(q, "resolution")),
    ...opt("scale", num(q, "scale")),
    ...opt("angle", num(q, "angle")),
    ...opt("wetness", num(q, "wetness")),
    ...opt("wear", num(q, "wear")),
    ...opt("weather", pick(q, GROUND_WEATHER)),
    ...opt("growth", choice("growth") as GroundGrowth | undefined),
    ...opt("litter", choice("bed") as GroundLitter | undefined),
    ...opt("dressing", num(q, "dressing")),
    ...opt("materials", Object.keys(finish).length ? { ground: finish } : undefined),
  });
}

function cityBake(pkg: Package, q: URLSearchParams, base: { seed: number; out: string }) {
  return pkg.bakeCity({
    module: q.get("id") ?? "",
    ...base,
    ...opt("detail", num(q, "detail")),
    ...opt("wet", num(q, "wet")),
    ...opt("floors", num(q, "floors")),
    ...opt("text", q.get("text") ?? undefined),
    ...opt("dressing", toggle(q, "dressing")),
    ...opt("roadWidth", num(q, "roadWidth")),
    ...opt("roadLength", num(q, "roadLength")),
    ...opt("bendAngle", num(q, "bendAngle")),
    ...opt("bendRadius", num(q, "bendRadius")),
    ...opt("bendSide", q.get("bendSide") ?? undefined),
    ...opt("roadSurface", q.get("roadSurface") ?? undefined),
    ...opt("sidewalk", toggle(q, "sidewalk")),
    ...opt("curb", toggle(q, "curb")),
    ...opt("markings", toggle(q, "markings")),
  });
}

/** Every bake the library can ask for, keyed by element kind; a query key is a control's key. */
function bake(pkg: Package, q: URLSearchParams, cache: string): Promise<IEnvironmentBake[]> {
  const kind = q.get("kind") ?? "";
  const seed = num(q, "seed") ?? (kind === "city" ? 31082 : 1);
  const lods = [num(q, "lod") ?? 0];
  const out = path.join(cache, kind);
  switch (kind) {
    case seedThreeKind: {
      const options: Record<string, unknown> = {};
      for (const [key, value] of q) {
        if (key === "kind" || key === "id" || key === "seed" || key === "lod") continue;
        options[key] = queryValue(value);
      }
      return pkg.bakeSeedThree({
        species: q.get("id") ?? "",
        seed,
        lods,
        out,
        ...options,
      });
    }
    case "rock":
      return rockBake(pkg, q, { seed, lods, out });
    case groundKind:
      return groundBake(pkg, q, { seed, lods, out });
    case "city":
      return cityBake(pkg, q, { seed, out });
    case narvaKind:
      return pkg.bakeNarva({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("width", num(q, "width")),
        ...opt("height", num(q, "height")),
        ...opt("depth", num(q, "depth")),
        ...opt("floors", num(q, "floors")),
        ...opt("state", (q.get("state") ?? undefined) as NarvaState | undefined),
        ...opt("season", (q.get("season") ?? undefined) as NarvaSeason | undefined),
        ...opt(
          "finish",
          (q.get("finish") ?? undefined) as (typeof narvaFinishes)[number] | undefined,
        ),
        ...opt("tint", q.get("tint") ?? undefined),
      });
    case courtyardId:
      return pkg.bakeDesertCourtyard({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("width", num(q, "width")),
        ...opt("height", num(q, "height")),
        ...opt("depth", num(q, "depth")),
        ...opt("opening", num(q, "opening")),
        ...opt("steps", num(q, "steps")),
        ...opt("rail", (q.get("rail") as "left" | "right" | "none" | null) ?? undefined),
        ...opt("finish", (q.get("finish") as CourtyardFinish | null) ?? undefined),
        ...opt("stoneTint", q.get("stoneTint") ?? undefined),
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("filled", toggle(q, "filled")),
        ...opt("mark", (q.get("mark") as "A" | "B" | null) ?? undefined),
      });
    case "mechanism":
      return pkg.bakeMechanism({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
        ...opt("active", toggle(q, "active")),
      });
    case "tavern":
      return pkg.bakeTavern({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
        ...opt("width", num(q, "width")),
        ...opt("open", toggle(q, "open")),
        ...furnitureFinish(q),
      });
    case "meadow": {
      const bark = q.get("barkTint");
      return pkg.bakeMeadowPlant({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
        ...opt("fullness", num(q, "fullness")),
        ...opt("bare", toggle(q, "bare")),
        ...opt("materials", bark === null ? undefined : { bark: { color: bark } }),
      });
    }
    case "workshop":
      return pkg.bakeWorkshop({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
        ...opt("width", num(q, "width")),
        ...opt("height", num(q, "height")),
        ...opt("open", toggle(q, "open")),
        ...opt("seats", num(q, "seats")),
        ...opt("shelves", num(q, "shelves")),
        ...opt("tilt", num(q, "tilt")),
        ...opt("lit", toggle(q, "lit")),
        ...furnitureFinish(q),
      });
    case cargoShipKind:
      return pkg.bakeCargoShip({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
        ...opt("wet", toggle(q, "wet")),
        ...opt("length", num(q, "length")),
        ...opt("boomAngle", num(q, "boomAngle")),
        ...opt("hatchAngle", num(q, "hatchAngle")),
        ...opt("open", toggle(q, "open")),
        ...opt("mark", (q.get("mark") as "A" | "B" | null) ?? undefined),
      });
    case "logistics":
      return pkg.bakeLogistics({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
        ...opt("shelves", num(q, "shelves")),
        ...opt("open", toggle(q, "open")),
      });
    case "sports":
      return pkg.bakeSports({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
        ...opt("span", num(q, "span")),
        ...opt("height", num(q, "height")),
      });
    case "rail":
      return pkg.bakeRail({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
      });
    case "frontier":
    case "pickup":
      return (kind === "frontier" ? pkg.bakeFrontier : pkg.bakePickup)({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("scale", num(q, "scale")),
        ...(kind === "pickup" ? opt("pose", q.get("pose") ?? undefined) : {}),
      });
    case "station":
      return pkg.bakeStation({
        module: q.get("id") ?? "",
        seed,
        out,
        ...opt("accent", q.get("accent") ?? undefined),
        ...opt("roof", toggle(q, "roof")),
      });
    case "tree":
    case "cover":
    case "debris":
      return pkg.bakeVegetation({
        preset: q.get("id") ?? "",
        seed,
        lods,
        out,
        ...opt("textures", q.get("textures") === "generated" ? ("generated" as const) : undefined),
        ...vegetationState(q),
      });
    default:
      throw new Error(`asset-library: no bake for kind "${kind}"`);
  }
}

function send(res: ServerResponse, status: number, body: unknown): true {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
  return true;
}

const KINDS = {
  [seedThreeKind]: { name: "SeedThree Plants", lod: true },
  tree: { lod: true },
  cover: { lod: true },
  debris: { lod: true },
  rock: { lod: true },
  [groundKind]: { name: "Grounds and Floors", lod: true },
  city: {},
  [narvaKind]: { name: "Narva City Kit" },
  [courtyardId]: { name: "Desert Courtyard", pack: "Desert Courtyard Editor" },
  tavern: { name: "Tavern Kit" },
  meadow: { name: "Meadow Kit" },
  workshop: { name: "Workshop Kit" },
  logistics: { name: "Logistics Kit" },
  [cargoShipKind]: { name: "Cargo Ship Kit" },
  sports: { name: "Sports Kit" },
  rail: { name: "Rail Kit" },
  mechanism: { name: "Mechanism Kit" },
  pickup: { name: "Pickups" },
  frontier: { name: "Frontier Kit" },
  station: { name: "Station Kit" },
  stylized: { runtime: true, name: "Stylized Biome Kit", pack: "Biome Kit" },
  dungeon: { runtime: true, pack: "Dungeon Kit" },
  village: { runtime: true, pack: "Village Kit" },
  toybox: { runtime: true, pack: "Toybox Kit" },
};

const STYLES = { realistic: "Realistic", stylized: "Stylized", hybrid: "Stylized realism" };
const SETTINGS = {
  natural: "Natural",
  medieval: "Medieval",
  desert: "Desert",
  fantasy: "Fantasy",
  modern: "Modern",
  industrial: "Industrial",
  "sci-fi": "Sci-fi",
  toy: "Toy world",
};
type SettingTag = keyof typeof SETTINGS;
type ProceduralKind = EnvironmentKind | IStylizedAsset["kind"];
type CatalogKind = ProceduralKind | typeof seedThreeKind;
const CATALOG_TAGS: Record<
  CatalogKind,
  { style: keyof typeof STYLES; settings: readonly SettingTag[]; category?: string }
> = {
  [seedThreeKind]: { style: "realistic", settings: ["natural"], category: "SeedThree plants" },
  tree: { style: "realistic", settings: ["natural"], category: "Trees" },
  cover: { style: "realistic", settings: ["natural"], category: "Ground cover" },
  debris: { style: "realistic", settings: ["natural"], category: "Forest debris" },
  rock: { style: "realistic", settings: ["natural"], category: "Rock formations" },
  [groundKind]: { style: "realistic", settings: ["natural"] },
  city: { style: "realistic", settings: ["modern"] },
  [narvaKind]: { style: "realistic", settings: ["modern"] },
  [courtyardId]: { style: "realistic", settings: ["desert", "medieval"] },
  tavern: { style: "realistic", settings: ["medieval", "fantasy"] },
  meadow: { style: "realistic", settings: ["natural"] },
  station: { style: "stylized", settings: ["sci-fi"] },
  frontier: { style: "stylized", settings: ["sci-fi", "industrial"] },
  pickup: { style: "stylized", settings: ["modern"] },
  mechanism: { style: "stylized", settings: ["industrial", "sci-fi"] },
  rail: { style: "stylized", settings: ["industrial"] },
  sports: { style: "stylized", settings: ["modern"] },
  logistics: { style: "stylized", settings: ["industrial", "modern"] },
  [cargoShipKind]: { style: "realistic", settings: ["industrial", "modern"] },
  workshop: { style: "stylized", settings: ["modern"] },
  stylized: { style: "stylized", settings: ["natural"] },
  dungeon: { style: "stylized", settings: ["medieval", "fantasy"] },
  village: { style: "stylized", settings: ["medieval"] },
  toybox: { style: "hybrid", settings: ["toy"] },
};
const SETTING_OVERRIDES: Readonly<Partial<Record<string, readonly SettingTag[]>>> = {
  ...Object.fromEntries(
    narvaModules
      .filter(({ settings }) => settings)
      .map(({ id, settings }) => [`${narvaKind}-${id}`, settings]),
  ),
  ...Object.fromEntries(
    groundModules()
      .filter(
        ({ category }) => !["Loose ground", "Living ground", "Finished grounds"].includes(category),
      )
      .map(({ category, id }): [string, SettingTag[]] => [
        `${groundKind}-${id}`,
        category === "Metal floors"
          ? ["industrial"]
          : category === "Laid stones" || id.includes("cobble")
            ? ["medieval", "modern"]
            : ["modern"],
      ]),
  ),
  "pickup-potion": ["medieval", "fantasy"],
  "pickup-keycard": ["modern", "sci-fi"],
  "pickup-shield": ["medieval", "fantasy"],
  "pickup-vault-key": ["medieval", "fantasy"],
  "pickup-scroll": ["medieval", "fantasy"],
  "pickup-repair-tool": ["modern", "industrial"],
};

export interface IProceduralEnvironmentSourceOptions {
  /** The project root: bakes cache under `node_modules/.cache/`, saves land under `assets/`. */
  readonly root: string;
  /** Offer "Save to assets/" (copies a bake into `<root>/assets/procedural/<kind>/`). Default false. */
  readonly save?: boolean;
  /** Where bakes are written. Default `<root>/node_modules/.cache/tn-asset-library/procedural`. */
  readonly cache?: string;
  /** Loads the bake functions; the engine's own library re-imports a rebuilt `dist` through it. */
  readonly load?: () => Promise<Package>;
  /** The browser client module; default this package's prebuilt `asset-library-client.js`. */
  readonly client?: string;
  /** Optional path to the host’s live cargo ship preview. */
  readonly cargoShipPreview?: string;
}

/** The shape `createAssetLibraryPlugin({ sources })` takes; structural, so no create-threenative import. */
export interface IProceduralSource {
  readonly id: "procedural";
  readonly client: string;
  catalog(): Promise<unknown>;
  handle(route: string, url: URL, req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  /** Drops every cached bake (the engine library calls it when `dist` is rebuilt). */
  reset(): Promise<void>;
}

/**
 * This package's bake catalog as a source of the shared Asset Library (`/__assets/` in a kit).
 *
 * @situation browse and bake procedural trees, rocks, cliffs and city modules in the asset library of a game
 * @situation save a procedural bake into the game's assets folder from the asset library
 * @requires npm i -D @threenative/procedural-environment
 * @example createAssetLibraryPlugin({ sources: [proceduralEnvironmentSource({ root, save: true })] })
 */
export function proceduralEnvironmentSource(
  options: IProceduralEnvironmentSourceOptions,
): IProceduralSource {
  const root = path.resolve(options.root);
  const cache =
    options.cache ?? path.join(root, "node_modules", ".cache", "tn-asset-library", "procedural");
  const load = options.load ?? (() => import("./index.js"));
  let version = Date.now();
  const baked = new Map<string, Promise<unknown>>();
  let draining = Promise.resolve();

  /** One bake per distinct query, shared by every request that asks for it while it runs. */
  function bakeOnce(q: URLSearchParams, base: string): Promise<unknown> {
    const key = q.toString();
    const known = baked.get(key);
    if (known) return known;
    const started = performance.now();
    const generation = version;
    const fileUrl = (file = "") =>
      `${base}file/${path.relative(cache, file).split(path.sep).join("/")}?v=${generation}`;
    let call = "";
    // The exact call the bake made, for the docs panel: the flat controls are nested here.
    const record = (pkg: Package): Package =>
      new Proxy(pkg, {
        get: (target, name: string) => {
          const value = target[name as keyof Package];
          if (typeof value !== "function" || !name.startsWith("bake")) return value;
          return (bakeOptions: { out: string }) => {
            call = `await ${name}(${JSON.stringify({ ...bakeOptions, out: `assets/${q.get("kind")}` })});`;
            return (value as (o: unknown) => unknown)(bakeOptions);
          };
        },
      });
    const job = draining
      .then(load)
      .then((pkg) => bake(record(pkg), q, cache))
      .then(([entry]) => ({
        ...entry,
        call,
        ms: Math.round(performance.now() - started),
        url: fileUrl(entry?.path),
        ...(entry?.rock
          ? {
              rockMaps: {
                detail: fileUrl(entry.rock.detail),
                normal: fileUrl(entry.rock.normal),
              },
            }
          : {}),
        ...(options.save
          ? {
              save: `${base}save?file=${encodeURIComponent(path.relative(cache, entry?.path ?? ""))}`,
            }
          : {}),
      }));
    baked.set(key, job);
    job.catch(() => {
      if (baked.get(key) === job) baked.delete(key);
    });
    return job;
  }

  const inCache = (name: string) => {
    const target = path.resolve(cache, decodeURIComponent(name));
    return target.startsWith(cache + path.sep) ? target : undefined;
  };

  return {
    id: "procedural",
    client: options.client ?? fileURLToPath(new URL("./asset-library-client.js", import.meta.url)),
    async catalog() {
      const pkg = await load();
      const biomes = pkg.environmentBiomes();
      const elements = pkg.environmentElements();
      const seedThree = pkg.seedThreeElements();
      const scannedCover = elements
        .filter(({ id, kind }) => kind === "cover" && !ForestKit.PRESETS[id]?.slot)
        .map(({ id }) => id);
      return {
        biomes,
        styles: STYLES,
        settings: SETTINGS,
        elements: [...elements, ...seedThree, ...stylizedAssets()].map((entry) => {
          const tags = CATALOG_TAGS[entry.kind as CatalogKind];
          const biomesOfEntry =
            "biomes" in entry && Array.isArray(entry.biomes) ? entry.biomes : [];
          return {
            ...entry,
            category: entry.category ?? tags.category,
            ...(entry.id === "cargo-ship-scene"
              ? {
                  backdrop: true,
                  previewHref: options.cargoShipPreview,
                  previewLabel: "Walk on deck",
                }
              : {}),
            styleTags: [tags.style],
            settingTags:
              entry.kind === seedThreeKind
                ? biomesOfEntry.includes("desert")
                  ? ["natural", "desert"]
                  : ["natural"]
                : (SETTING_OVERRIDES[entry.id] ?? tags.settings),
          };
        }),
        controls: controls(
          biomes.map((biome) => biome.id),
          scannedCover,
        ),
        kinds: KINDS,
      };
    },
    async handle(route, url, req, res) {
      const base = url.pathname.slice(0, url.pathname.length - route.length);
      if (route === "bake") {
        send(res, 200, await bakeOnce(url.searchParams, base));
        return true;
      }
      if (route.startsWith("file/")) {
        const target = inCache(route.slice("file/".length));
        if (!target) return send(res, 403, { error: "outside cache" });
        res.setHeader(
          "content-type",
          target.endsWith(".webp") ? "image/webp" : "model/gltf-binary",
        );
        res.end(await readFile(target));
        return true;
      }
      if (route === "save" && req.method === "POST" && options.save) {
        // A bake is cached GLB plus maps; saving copies the GLB into the game's own source tree.
        const target = inCache(url.searchParams.get("file") ?? "");
        if (!target || !target.endsWith(".glb"))
          return send(res, 400, { error: "not a cached bake" });
        const kind = path.relative(cache, target).split(path.sep)[0] ?? "misc";
        const out = path.join(root, "assets", "procedural", kind, path.basename(target));
        await mkdir(path.dirname(out), { recursive: true });
        await copyFile(target, out);
        send(res, 200, { written: path.relative(root, out).split(path.sep).join("/") });
        return true;
      }
      return false;
    },
    async reset() {
      version++;
      // Finish older writes before replacing the same output. Their URLs can still be in flight.
      draining = Promise.allSettled([draining, ...baked.values()]).then(() => {});
      baked.clear();
      await draining;
    },
  };
}
