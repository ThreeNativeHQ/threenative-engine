import { Group } from "three";
import { apartment, building, landmark } from "./narva-buildings.js";
import {
  canopy,
  donorWreck,
  industrial,
  prop,
  streetscape,
  track,
  winterBirch,
  wreck,
} from "./narva-dressing.js";
import {
  type IBakeNarvaOptions,
  type INarvaDimensions,
  type INarvaModule,
  NarvaMesh,
  type NarvaState,
  narvaFinishes,
  narvaKind,
  narvaSeasons,
  narvaStates,
  narvaTint,
  range,
} from "./narva-kit.js";
import { bridge, river, riverbank, road, streetlight, yard } from "./narva-streets.js";

export { narvaFinishes, narvaKind, narvaSeasons, narvaStates, narvaTint } from "./narva-kit.js";

const apartmentSize = {
  width: range(15, 32, 43),
  depth: range(8, 11, 15),
  height: range(2.6, 2.85, 3.3, 0.05),
  floors: range(5, 5, 9, 1),
};
const baySize = { ...apartmentSize, width: range(2.8, 3.55, 4.8, 0.05) };
const roadSize = { width: range(5.8, 7.2, 10.5, 0.1) };
const bridgeSize = { width: roadSize.width, height: range(2.2, 5, 10, 0.1) };
const bankSize = { width: range(9, 12, 18), height: range(1.2, 5, 5.5, 0.05) };
const medieval = ["medieval", "modern"] as const;
const industry = ["industrial", "modern"] as const;
const tileSize = { width: range(8, 40, 40), depth: range(8, 40, 40) };
const dims = (width: number, height: number, depth: number, minimum = 0.5) => ({
  width: range(Math.max(minimum, width * 0.65), width, width * 1.5, 0.05),
  height: range(Math.max(minimum, height * 0.65), height, height * 1.45, 0.05),
  depth: range(Math.max(minimum, depth * 0.65), depth, depth * 1.55, 0.05),
});
const sizeVariant = (
  id: string,
  name: string,
  category: string,
  width: number,
  height: number,
  depth: number,
) => ({ id, name, category, dimensions: dims(width, height, depth, 0.08) });

export const narvaModules: readonly INarvaModule[] = [
  ...(
    [
      ["apartment", "Panel apartment block", "intact"],
      ["apartment-damaged", "Damaged panel apartment block", "damaged"],
      ["apartment-ruined", "Collapsed panel apartment block", "ruined"],
    ] as const
  ).map(([id, name, state]) => ({
    id,
    name,
    category: "Panel apartments",
    dimensions: apartmentSize,
    state,
  })),
  ...(
    [
      ["panel", "Window wall bay A"],
      ["panel-paired", "Paired window wall bay B"],
      ["corner", "Corner wall bay"],
      ["end", "Blank end wall bay"],
      ["stairwell", "Stairwell wall bay"],
      ["balcony", "Balcony wall bay"],
    ] as const
  ).map(([id, name]) => ({
    id,
    name,
    category: "Panel apartments",
    dimensions: baySize,
  })),
  ...[
    ["keep", "Limestone keep and hipped roof", 13, 34, 12],
    ["turret", "Square limestone turret", 6, 13, 6],
    ["rampart", "Crenellated curtain wall", 16, 7.5, 2.9],
    ["rampart-ruined", "Collapsed curtain wall", 16, 7.5, 2.9],
    ["gatehouse", "Limestone passage gatehouse", 11, 8.2, 4.5],
  ].map(([id, name, w, h, d]) => ({
    ...sizeVariant(String(id), String(name), "Fortress", Number(w), Number(h), Number(d)),
    settings: medieval,
    state: id === "rampart-ruined" ? ("ruined" as const) : ("intact" as const),
  })),
  ...(
    [
      ["road-straight", "Two lane asphalt road"],
      ["road-crossing", "Zebra crossing road tile"],
      ["road-cross", "Four way asphalt intersection"],
      ["road-tee", "Three way asphalt junction"],
      ["road-straight-winter", "Snow covered asphalt road"],
    ] as const
  ).map(([id, name]) => ({
    id,
    name,
    category: "Roads",
    dimensions: roadSize,
    seasonal: true,
  })),
  { id: "road-bend", name: "Quarter turn asphalt road", category: "Roads", dimensions: roadSize },
  {
    id: "road-ramp",
    name: "Sloped bridge approach",
    category: "Roads",
    dimensions: { ...roadSize, height: bridgeSize.height },
  },
  ...(
    [
      ["bridge-span", "Concrete road bridge span"],
      ["bridge-pier", "Concrete bridge span with pier"],
      ["bridge-abutment", "Masonry bridge abutment span"],
    ] as const
  ).map(([id, name]) => ({
    id,
    name,
    category: "Bridge and river",
    dimensions: bridgeSize,
    seasonal: true,
  })),
  {
    id: "river",
    name: "Rippling river tile",
    category: "Bridge and river",
    dimensions: { width: range(15, 40, 40) },
    seasonal: true,
  },
  {
    id: "river-winter",
    name: "Winter river with shore ice",
    category: "Bridge and river",
    dimensions: { width: range(15, 40, 40) },
    seasonal: true,
  },
  {
    id: "river-bank",
    name: "Limestone embankment and walkway",
    category: "Bridge and river",
    dimensions: bankSize,
    seasonal: true,
  },
  {
    id: "river-stairs",
    name: "Limestone embankment and river stairs",
    category: "Bridge and river",
    dimensions: bankSize,
    seasonal: true,
  },
  ...(
    [
      ["house", "Gabled detached house", "Houses and courtyards", 9, 6, 7.5],
      ["shed", "Gabled utility shed", "Houses and courtyards", 4.5, 3.1, 3.9],
      ["civic", "Colonnaded civic hall", "Civic and commercial", 21, 6.1, 11],
      ["market", "Glazed supermarket", "Civic and commercial", 28, 5.4, 14],
      ["warehouse", "Brick rail warehouse", "Industrial and rail", 25, 7.2, 13],
    ] as const
  ).map(([id, name, category, w, h, d]) => ({
    ...sizeVariant(id, name, category, w, h, d),
    state: "intact" as const,
    ...(id === "warehouse" ? { settings: industry } : {}),
  })),
  {
    id: "courtyard",
    name: "Residential playground and courtyard",
    category: "Houses and courtyards",
    dimensions: tileSize,
    state: "intact",
    seasonal: true,
  },
  {
    id: "courtyard-damaged",
    name: "Damaged residential courtyard",
    category: "Houses and courtyards",
    dimensions: tileSize,
    state: "damaged",
    seasonal: true,
  },
  ...(["autumn", "winter", "thaw"] as const).map((season) => ({
    id: `courtyard-${season}`,
    name: `Residential courtyard in ${season}`,
    category: "Houses and courtyards",
    dimensions: tileSize,
    state: "intact" as const,
    seasonal: true,
  })),
  {
    id: "winter-birch",
    name: "Bare silver birch from the Arbor preset",
    category: "Houses and courtyards",
    dimensions: { height: range(3, 7.2, 13, 0.1) },
  },
  {
    id: "ground-tile",
    name: "Four metre urban terrain tile",
    category: "Houses and courtyards",
    dimensions: tileSize,
    seasonal: true,
  },
  {
    id: "parking",
    name: "Marked car park tile",
    category: "Civic and commercial",
    dimensions: tileSize,
    seasonal: true,
  },
  sizeVariant("customs-canopy", "Customs plaza canopy", "Civic and commercial", 17, 5.2, 11),
  sizeVariant(
    "customs-office",
    "Flat roof customs and inspection office",
    "Civic and commercial",
    13,
    4.1,
    7.4,
  ),
  sizeVariant(
    "fuel-canopy",
    "Filling station canopy and pumps",
    "Civic and commercial",
    13,
    4.8,
    8.2,
  ),
  {
    id: "customs-plaza",
    name: "Modular customs plaza example",
    category: "Scenery assemblies",
    seasonal: true,
  },
  {
    id: "track-single",
    name: "Single standard gauge rail",
    category: "Industrial and rail",
    settings: industry,
  },
  {
    id: "track-double",
    name: "Double standard gauge rail",
    category: "Industrial and rail",
    settings: industry,
  },
  ...(
    [
      ["gantry", "Steel pipe gantry", 9, 7, 10],
      ["boxcar", "Weathered rail boxcar", 2.85, 3.91, 13],
      ["tank-car", "Weathered rail tank car", 2.85, 3.93, 13],
      ["storage-tank", "Industrial storage tank", 8, 7.3, 8],
      ["chimney", "Industrial brick chimney", 3.4, 24, 3.4],
    ] as const
  ).map(([id, name, w, h, d]) => {
    const size = sizeVariant(id, name, "Industrial and rail", w, h, d);
    const { width, height, depth } = size.dimensions;
    return {
      ...size,
      settings: industry,
      dimensions:
        id === "tank-car"
          ? { width, depth }
          : id === "chimney" || id === "storage-tank"
            ? { width, height }
            : size.dimensions,
    };
  }),
  ...(
    [
      ["barrier", "Concrete jersey barrier", 2.7, 0.87, 0.6],
      ["sandbags", "Weathered canvas sandbag stack", 2.9, 0.76, 0.53],
      ["crate", "Braced wooden shipping crate", 1.17, 0.94, 0.92],
      ["pallet", "Slatted wooden loading pallet", 1.2, 0.145, 0.8],
      ["container", "Corrugated steel cargo container", 2.44, 2.59, 6.06],
      ["pipe", "Hollow concrete culvert pipe", 1.12, 1.12, 1.95],
      ["drum", "Weathered steel industrial drum", 0.59, 0.88, 0.59],
      ["rubble", "Broken concrete and brick rubble", 4.2, 0.78, 3.2],
      ["crater", "Rubble lined terrain crater rim", 7.5, 0.84, 7.2],
      ["arch-obstacle", "Crossed steel wreckage sculpture", 1.8, 1.04, 1.8],
      ["car-wreck", "Abandoned passenger car shell", 1.815, 1.095, 3.977],
      ["truck-wreck", "Abandoned utility van shell", 1.79, 1.819, 4.213],
      ["tracked-wreck", "Derelict tracked vehicle hull", 3.1, 2.17, 5.8],
    ] as const
  ).map(([id, name, w, h, d]) => {
    const item = sizeVariant(id, name, "Scatter and salvage", w, h, d);
    const { width, height, depth } = item.dimensions;
    return {
      ...item,
      dimensions:
        id === "pipe"
          ? { height, depth }
          : id === "drum" || id === "arch-obstacle"
            ? { width, height }
            : id === "rubble" || id === "crater"
              ? { width, depth }
              : item.dimensions,
    };
  }),
  ...(
    [
      ["fence", "Steel perimeter fence panel", 4, 1.8, 0.1],
      ["guardrail", "Roadside galvanized guardrail", 4, 0.73, 0.29],
      ["streetlight", "Curved municipal streetlight", 1.5, 7.1, 0.35],
      ["traffic-signal", "Three aspect traffic signal", 0.27, 3.5, 0.24],
      ["crossing-sign", "Pedestrian crossing signpost", 0.55, 2.4, 0.13],
      ["fuel-sign", "Filling station pylon sign", 0.86, 4.14, 0.23],
      ["bollard", "Painted steel street bollard", 0.38, 0.93, 0.38],
      ["manhole", "Cast iron manhole lid", 0.74, 0.09, 0.74],
      ["drain", "Recessed storm drain grate", 0.51, 0.08, 0.67],
      ["kiosk", "Glazed inspection booth", 3.1, 2.67, 2.3],
    ] as const
  ).map(([id, name, w, h, d]) => {
    const item = sizeVariant(id, name, "Street furniture", w, h, d);
    const { width, height, depth } = item.dimensions;
    return {
      ...item,
      dimensions:
        id === "streetlight" || id === "bollard"
          ? { height }
          : id === "manhole"
            ? { width }
            : id === "drain"
              ? { width, depth }
              : id === "fence" || id.endsWith("-sign") || id === "traffic-signal"
                ? { width, height }
                : item.dimensions,
    };
  }),
  {
    id: "riverside-district",
    name: "Riverside city district assembly",
    category: "Scenery assemblies",
    seasonal: true,
  },
];

interface IResolvedNarva {
  readonly id: string;
  readonly dimensions: INarvaDimensions;
  readonly seed: number;
  readonly state: NarvaState;
  readonly season: (typeof narvaSeasons)[number];
  readonly finish: (typeof narvaFinishes)[number];
  readonly tint: string;
  readonly filename: string;
}

export function narvaDefaultSeason(id: string) {
  if (id === "riverside-district") return "thaw";
  return narvaSeasons.find((season) => id.endsWith(`-${season}`)) ?? "summer";
}

export function resolveNarva(options: IBakeNarvaOptions): IResolvedNarva {
  const row = narvaModules.find(({ id }) => options.module === `${narvaKind}-${id}`);
  if (!row) throw new Error(`bakeNarva: unknown module "${options.module}"`);
  const { seed = 1, finish = "scanned", tint = narvaTint } = options;
  const { state = row.state ?? "intact", season = narvaDefaultSeason(row.id) } = options;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error("bakeNarva: seed must be an unsigned 32-bit integer");
  if (!narvaStates.includes(state) || (options.state !== undefined && row.state === undefined))
    throw new Error(`bakeNarva: invalid state for ${options.module}`);
  if (!narvaSeasons.includes(season) || (options.season !== undefined && !row.seasonal))
    throw new Error(`bakeNarva: invalid season for ${options.module}`);
  if (!narvaFinishes.includes(finish))
    throw new Error("bakeNarva: finish must be scanned or solid");
  if (typeof tint !== "string" || !/^#[\da-f]{6}$/iu.test(tint))
    throw new Error("bakeNarva: tint must be a six-digit hex color");
  const dimensions = { width: 1, height: 1, depth: 1, floors: 1 };
  const suffix = [];
  for (const key of ["width", "height", "depth", "floors"] as const) {
    const spec = row.dimensions?.[key];
    const value = options[key] ?? spec?.default;
    if (options[key] !== undefined && !spec)
      throw new Error(`bakeNarva: ${key} does not apply to ${options.module}`);
    if (!spec || value === undefined) continue;
    if (
      !Number.isFinite(value) ||
      value < spec.min ||
      value > spec.max ||
      (key === "floors" && !Number.isInteger(value))
    ) {
      throw new Error(`bakeNarva: ${key} must be within ${spec.min} to ${spec.max}`);
    }
    dimensions[key] = value;
    if (value !== spec.default) suffix.push(`${key[0]}${value}`);
  }
  if (state !== (row.state ?? "intact")) suffix.push(state);
  if (season !== narvaDefaultSeason(row.id)) suffix.push(season);
  if (finish !== "scanned") suffix.push(finish);
  if (tint.toLowerCase() !== narvaTint) suffix.push(tint.slice(1).toLowerCase());
  return {
    id: row.id,
    dimensions,
    seed,
    state,
    season,
    finish,
    tint,
    filename: `${[options.module, seed, ...suffix].join("-")}.glb`,
  };
}

function buildPiece(kit: NarvaMesh, d: INarvaDimensions, id: string, state: NarvaState) {
  if (
    /^apartment(?:-|$)/u.test(id) ||
    ["panel", "panel-paired", "stairwell", "corner", "end", "balcony"].includes(id)
  ) {
    apartment(
      kit,
      d,
      id.startsWith("apartment") ? state : "intact",
      id.startsWith("apartment") ? "apartment" : id,
    );
  } else if (["keep", "turret", "rampart", "rampart-ruined", "gatehouse"].includes(id)) {
    landmark(kit, d, id, state);
  } else if (id.startsWith("road-")) {
    road(kit, d, id);
  } else if (id.startsWith("bridge-")) {
    bridge(kit, d, id);
  } else if (id === "river" || id === "river-winter") {
    river(kit, d);
  } else if (id.startsWith("river-")) {
    riverbank(kit, d, id);
  } else if (id.startsWith("courtyard") || id === "parking" || id === "ground-tile") {
    yard(kit, d, id, state);
  } else if (id.endsWith("-canopy")) {
    canopy(kit, d, id);
  } else if (id.startsWith("track-")) {
    track(kit, id);
  } else if (["gantry", "boxcar", "tank-car", "storage-tank", "chimney"].includes(id)) {
    industrial(kit, d, id);
  } else if (["house", "shed", "civic", "market", "warehouse", "customs-office"].includes(id)) {
    building(kit, d, id, state);
  } else if (id === "winter-birch") {
    winterBirch(kit, d.height);
  } else if (id === "streetlight") {
    streetlight(kit, 0, 0, 0, 1, d.height);
  } else if (id.endsWith("-wreck")) {
    wreck(kit, d, id);
  } else if (
    [
      "fence",
      "guardrail",
      "kiosk",
      "container",
      "crater",
      "arch-obstacle",
      "traffic-signal",
      "crossing-sign",
      "fuel-sign",
    ].includes(id)
  ) {
    streetscape(kit, d, id);
  } else {
    prop(kit, d, id);
  }
}

type Placement = [id: string, x: number, y: number, z: number, turn?: number];
const customs: Placement[] = [
  ["parking", 0, 0, 0],
  ["customs-canopy", -3, 0.013, 0],
  ["customs-office", 11.8, 0.013, -13.5],
  ["kiosk", -4.5, 0.013, -6.5],
  ["kiosk", 3.5, 0.013, -6.5],
  ["barrier", -8, 0.013, 5.1, Math.PI / 2],
  ["barrier", 2, 0.013, 5.1, Math.PI / 2],
  ["streetlight", -17, 0.013, 12],
  ["fence", -18, 0.013, 5, Math.PI / 2],
];
const district: Placement[] = [
  ...[-40, 0, 40].flatMap((z): Placement[] => [
    ["ground-tile", -52, 4.994, z],
    ["ground-tile", 52, 4.994, z],
    ["ground-tile", 92, 4.994, z],
    ["ground-tile", 132, 4.994, z],
  ]),
  ["ground-tile", -92, 4.994, -40],
  ["ground-tile", -92, 4.994, 0],
  ["ground-tile", 92, 4.994, 80],
  ["ground-tile", 132, 4.994, 80],
  ["river", 0, 0, -40],
  ["river", 0, 0, 0],
  ["river", 0, 0, 40],
  ["river-bank", -26, 0, -40],
  ["river-stairs", -26, 0, 0],
  ["river-bank", -26, 0, 40],
  ["river-bank", 26, 0, -40, Math.PI],
  ["river-bank", 26, 0, 0, Math.PI],
  ["river-bank", 26, 0, 40, Math.PI],
  ["bridge-pier", 0, 0, 0, Math.PI / 2],
  ["road-straight", -40, 5, 0, Math.PI / 2],
  ["road-cross", -80, 5, 0],
  ["customs-plaza", -91, 5, -30],
  ["crossing-sign", -87, 5, -9],
  ["streetlight", -73.5, 5, -10],
  ["streetlight", -86.7, 5, 6],
  ["road-cross", 40, 5, 0],
  ["road-straight", 80, 5, 0, Math.PI / 2],
  ["road-straight", 40, 5, 40],
  ["road-crossing", 40, 5, -40],
  ["courtyard", 66, 5.006, 26],
  ["courtyard-damaged", 66, 5.006, -26],
  ["parking", 106, 5.003, 26],
  ["parking", 106, 5.003, -26],
  ["courtyard", -52, 5.006, -26],
  ["courtyard", -52, 5.006, 26],
  ["keep", -49, 5, 33],
  ["turret", -36, 5, 13],
  ["gatehouse", -44.5, 5, 13],
  ["rampart-ruined", -58, 5, 13],
  ["apartment-damaged", 62, 5, 34],
  ["apartment", 62, 5, -34],
  ["apartment-ruined", 101, 5, 34],
  ["market", 103, 5, -31],
  ["fuel-canopy", 104, 5, -13],
  ["car-wreck", 95, 5, -16],
  ["warehouse", 110, 5, 55],
  ["chimney", 123, 5, 59],
  ["storage-tank", 132, 5, 56],
  ["track-double", 100, 5, 72, Math.PI / 2],
  ["track-double", 140, 5, 72, Math.PI / 2],
  ["boxcar", 103, 5.267, 69.9, Math.PI / 2],
  ["tank-car", 122, 5.267, 74.1, Math.PI / 2],
  ["house", -58, 5, -31],
  ["shed", -60, 5, -14],
  ["civic", -46, 5, -16],
  ["apartment", 71, 5, 53, Math.PI / 2],
  ["apartment", 86, 5, -49, Math.PI / 2],
  ["warehouse", 142, 5, 52],
  ["container", 120, 5, 66, Math.PI / 2],
  ["shed", 143, 5, 35],
  ["house", -48, 5, -39],
  ["house", -61, 5, -48],
  ["rampart", -58, 5, 40, Math.PI / 2],
  ["rampart", -36, 5, 40, Math.PI / 2],
  ["rampart", -46, 5, 49],
  ["fence", -36, 5, -33, Math.PI / 2],
  ["fence", -36, 5, -37, Math.PI / 2],
  ["rubble", 58, 5, 41],
  ["crater", 60, 5, 15],
  ["truck-wreck", 50, 5, 10, Math.PI / 2],
  ["truck-wreck", 98, 5, 65, Math.PI / 2],
  ["car-wreck", 59, 5, -5, Math.PI / 2],
  ["barrier", 57, 5, 6],
  ["barrier", 62, 5, 6],
  ...[-52, -44, -32, -24, -16, 15, 22, 31, 38, 48].flatMap((z): Placement[] => [
    ["winter-birch", -34, 5, z],
    ["winter-birch", 31, 5, z + 3],
  ]),
  ...[45, 54, 75, 89, 116].flatMap((x): Placement[] => [
    ["winter-birch", x, 5, 9],
    ["winter-birch", x, 5, -9],
  ]),
];

export async function buildNarva(resolved: IResolvedNarva): Promise<Group> {
  const { id, dimensions, seed, state, season, finish, tint } = resolved;
  if (id === "riverside-district" || id === "customs-plaza") {
    const group = new Group();
    group.name = `${narvaKind}-${id}`;
    const placements = id === "riverside-district" ? district : customs;
    const components = await Promise.all(
      placements.map(async ([piece, x, y, z, turn = 0], index) => {
        const base = resolveNarva({
          module: `${narvaKind}-${piece}`,
          out: "",
          seed: (seed + index) >>> 0,
        });
        const part = await buildNarva({ ...base, season, finish, tint });
        part.position.set(x, y, z);
        part.rotation.y = turn;
        return part;
      }),
    );
    group.add(...components);
    group.userData = {
      units: "m",
      up: "+Y",
      front: "+Z",
      tileMetres: 40,
      layout: "Fictional Baltic riverside district",
    };
    return group;
  }
  const kit = new NarvaMesh(seed, season);
  const isDonor = id === "car-wreck" || id === "truck-wreck";
  if (!isDonor) buildPiece(kit, dimensions, id, state);
  const group = isDonor
    ? await donorWreck(dimensions, id, finish === "scanned", tint)
    : await kit.finish(`${narvaKind}-${id}`, finish === "scanned", tint);
  group.userData.dimensions = Object.fromEntries(
    Object.keys(narvaModules.find((item) => item.id === id)?.dimensions ?? {}).map((key) => [
      key,
      dimensions[key as keyof INarvaDimensions],
    ]),
  );
  if (/^(road-|bridge-|river|track-|parking|courtyard|ground-tile)/u.test(id))
    group.userData.tileMetres = 40;
  return group;
}
