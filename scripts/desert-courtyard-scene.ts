import path from "node:path";
import {
  type IBundleRequest,
  writeBundle,
} from "../packages/create-threenative/src/asset-library/bundle.js";
import {
  type IBakeDesertCourtyardOptions,
  type IEnvironmentBake,
  bakeDesertCourtyard,
  bakeRock,
  bakeTavern,
  bakeVegetation,
} from "../packages/procedural-environment/dist/index.js";

export const desertCourtyardScene = {
  id: "desert-courtyard-scene",
  name: "Sandstone Market",
  kind: "desert-courtyard",
  category: "Scenes",
  biomes: ["desert"],
  styleTags: ["realistic"],
  settingTags: ["desert", "medieval"],
} as const;

const modules = [
  "wall",
  "arch",
  "window",
  "parapet",
  "dome",
  "eaves",
  "stairs",
  "paving",
  "yard",
  "crate",
  "palm",
  "stall",
  "awning",
  "amphora",
  "basket",
  "sack",
  "lantern",
  "well",
  "handcart",
  "rampart",
  "watchtower",
  "gatehouse",
  "glazed-dome",
  "canal",
  "canal-bridge",
  "fountain",
  "shade-sail",
  "banner",
  "planter",
  "garden-trellis",
  "court-marker",
] as const;
const pavingVariants = ["paving", "paving-2", "paving-3", "paving-4", "paving-5"] as const;
type ScenePart =
  | (typeof modules)[number]
  | (typeof pavingVariants)[number]
  | "deep-arch"
  | "stall-indigo"
  | "stall-sand"
  | "awning-rust"
  | "amphora-green"
  | "basket-empty"
  | "civic-gate"
  | "court-stairs"
  | "shade-indigo"
  | "marker-b"
  | "olive"
  | "marigold"
  | "rosemary"
  | "azalea"
  | "dock"
  | "barrel"
  | "table"
  | "bench"
  | "bucket"
  | "boulder";
const halfTurn = Math.PI;
const quarterTurn = Math.PI / 2;
type PlacePart = (
  part: ScenePart,
  x: number,
  y: number,
  z: number,
  yaw?: number,
  scale?: IBundleRequest["items"][number]["scale"],
) => void;

function dressMarket(put: PlacePart) {
  // Spice and produce counters frame the main lane, a clear route through the arch.
  put("stall", -5.65, 0, -1.41);
  put("basket", -6.29, 0.94, -0.74);
  put("basket", -5.56, 0.94, -0.75, 0.24, [0.92, 0.92, 0.92]);
  put("basket-empty", -4.79, 0.94, -0.74, -0.16);
  put("sack", -4.33, 0, -0.06, 0.3);
  put("sack", -4.86, 0, 0.13, -0.8, [0.8, 0.8, 0.8]);
  put("barrel", -7.48, 0, -0.87, -0.2);

  put("stall-indigo", 6.15, 0, 1.96, -quarterTurn);
  put("amphora", 5.49, 0.94, 0.92, 0.25, [0.65, 0.65, 0.65]);
  put("amphora-green", 5.47, 0.94, 1.48, -0.11, [0.78, 0.78, 0.78]);
  put("basket", 5.46, 0.94, 2.08);
  put("basket-empty", 5.46, 0.94, 2.83, 0.3);
  put("amphora-green", 5.13, 0, 3.67, 0.35);
  put("amphora", 4.67, 0, 3.91, 0.98, [0.72, 0.72, 0.72]);
  put("sack", 5.71, 0, 3.76, -0.6);

  // A small unloading area beside the near entry and a shop front underneath the dome.
  put("barrel", -5.06, 0, 7.55, -0.24);
  put("barrel", -4.87, 0, 6.63, 0.72, [0.84, 0.84, 0.84]);
  put("sack", -4.33, 0, 7.18, 0.4);
  put("amphora", -4.65, 0, 8.48, -0.37, [1.18, 1.18, 1.18]);
  put("table", 3.02, 0, 8.91, -0.2);
  put("basket", 2.5, 0.754, 8.89);
  put("basket-empty", 3.16, 0.754, 8.99, -0.31);
  put("amphora-green", 3.74, 0.754, 9.08, 0.6, [0.62, 0.62, 0.62]);
  put("sack", 4.02, 0, 9.16, 0.5);

  put("awning", 1.98, 3.37, -2.715);
  put("table", 2.05, 0, -1.86);
  put("amphora", 1.5, 0.754, -1.84, -0.6, [0.78, 0.78, 0.78]);
  put("amphora-green", 2.1, 0.754, -1.8, 0.3, [0.61, 0.61, 0.61]);
  put("basket", 2.62, 0.754, -1.88);
  put("lantern", -3.95, 2.86, -2.715);
  put("lantern", -0.05, 2.86, -2.715);
  put("lantern", -5.69, 2.78, 9.15, quarterTurn);

  // The terrace and rear alleys each have their own smaller cluster.
  put("awning-rust", 11.69, 4.28, 1.86, -quarterTurn);
  put("lantern", 11.69, 4.08, 3.56, -quarterTurn);
  put("basket", 11.15, 1.8, 2.08);
  put("amphora", 11.39, 1.8, 1.43, -0.5);
  put("sack", 11.41, 1.8, 0.72, 0.4, [0.74, 0.74, 0.74]);
  put("stall-sand", -13.79, 0, -8.95);
  put("basket", -13.95, 0.94, -8.28);
  put("sack", -15.1, 0, -7.48, -0.12);
  put("stall-sand", 9.45, 0, -10.81, -quarterTurn);
  put("basket", 8.79, 0.94, -10.95);
  put("amphora", 8.8, 0.94, -10.29, -0.2, [0.73, 0.73, 0.73]);
  put("barrel", 9.1, 0, -12.82, 0.3);
}

const outerGrid = [-28, -20, -12, -4, 4, 12, 20, 28];

function districtGround(put: PlacePart) {
  for (const x of outerGrid) {
    for (const z of outerGrid) {
      if (Math.abs(x) < 16 && Math.abs(z) < 16) continue;
      const canal = Math.abs(x) === 20 && z >= (x > 0 ? -20 : -12) && z <= 12;
      if (canal) {
        put("yard", Math.sign(x) * 18, 0, z, 0, [0.5, 1, 1]);
        put("canal", Math.sign(x) * 22, 0, z);
      } else {
        put("yard", x, 0, z);
      }
    }
  }
  for (const z of [18, 22, 26, 30]) {
    put("paving-2", -2, 0.026, z);
    put("paving-3", 10, 0.024, z, quarterTurn);
    if (z < 30) for (const x of [-10, 2, 6, 14]) put("paving-4", x, 0.025, z, quarterTurn);
  }
  for (const z of [-14, -10, -6, -2, 2, 6, 10, 14]) {
    put("paving-2", -18, 0.024, z);
    put("paving-3", 18, 0.024, z, quarterTurn);
  }
  for (const z of [-26, -22, -18])
    for (const x of [-14, -10, -6, -2, 2, 6, 10, 14, 18])
      if (z !== -18 || x !== 6) put("paving-3", x, 0.025, z, quarterTurn);
}

function fortifyDistrict(put: PlacePart) {
  for (const x of [-28.8, 28.8])
    for (const z of [-28.8, 28.8]) put("watchtower", x, 0, z, ((x * z > 0 ? 1 : -1) * Math.PI) / 4);
  for (const bay of [-24, -20, -16, -12, -8, -4, 0, 4, 8, 12, 16, 20, 24]) {
    put("rampart", bay, 0, -29.6);
    put("rampart", -29.6, 0, bay, -quarterTurn);
    put("rampart", 29.6, 0, bay, quarterTurn);
  }
  for (const [from, to] of [
    [-26, -5.6],
    [1.6, 26],
  ] as const) {
    const count = Math.ceil((to - from) / 4);
    const span = (to - from) / count;
    for (let i = 0; i < count; i++)
      put("rampart", from + (i + 0.5) * span, 0, 29.6, 0, [span / 4, 1, 1]);
  }
  put("gatehouse", -2, 0, 29.6);
  for (const offset of [-2.56, 2.56]) {
    put("banner", -2 + offset, 5.7, 31.0);
    put("lantern", -2 + offset, 2.1, 31.0);
  }
}

function canalsAndGardens(put: PlacePart) {
  for (const z of [-5.79375, 3.1, 9.65625]) put("canal-bridge", -22, 0.013, z);
  for (const z of [-18.1, -5.79375, 4.38, 13.51875]) put("canal-bridge", 22, 0.013, z);
  for (const [x, start] of [
    [-22, -16],
    [22, -24],
  ] as const) {
    put("yard", x, -0.01, start - 0.15, 0, [0.5, 12, 0.04]);
    put("yard", x, -0.01, 16.15, 0, [0.5, 12, 0.04]);
  }
  for (const z of [-24.8, -20.25]) {
    put("garden-trellis", -25.7, 0, z);
    for (const x of [-26.62, -24.78]) {
      for (const dz of [-1.28, 0, 1.28]) {
        put("marigold", x, 0.27, z + dz, (x + z + dz) * 0.63, [1.8, 1.1, 1.8]);
        put("rosemary", x, 1.93, z + dz, (x + z + dz) * 0.44, [1.55, 0.48, 1.65]);
      }
    }
  }
  put("shade-sail", -24.8, 0, 19.6, -0.15);
  put("well", -20.35, 0, -23.65, 0.65);
  put("bench", -22.35, 0, -26.15, -0.1);
  put("paving-5", -20, 0.026, -22, quarterTurn);
  put("olive", -20.35, 0, -27.49, -1.36, [0.59, 0.56, 0.59]);
  put("olive", -19.55, 0, -18.23, 2.5, [0.53, 0.55, 0.53]);
  put("azalea", -27.9, 0, -17.52, 0.6, [1.28, 1.1, 1.28]);
  put("basket", -23.28, 0, -25.62, 1.18);
  put("amphora", -23.42, 0, -26.65, -0.28);
  for (const z of [-11, 0.3, 11.65]) {
    put("planter", -25.6, 0, z, 0, [0.73, 0.7, 0.73]);
    put("olive", -25.6, 0.29, z, z * 0.7, [0.66, 0.62, 0.66]);
  }
  for (const [x, z, yaw] of [
    [-24.2, -14.2, 0.9],
    [-20.15, 6.1, 2.1],
    [24.2, -13.2, 0.4],
    [24.2, 6.7, 1.9],
    [20.11, 10.15, 0.1],
  ] as const)
    put("dock", x, -0.03, z, yaw);
  put("palm", 17.91, 0, -12.4, 0.9, [0.65, 0.68, 0.65]);
  put("palm", -26.1, 0, -27, -0.6, [0.68, 0.72, 0.68]);
}

function southernForecourt(put: PlacePart) {
  // The two aligned arches turn the south gate into a covered entrance.
  put("arch", -2, 0, 19.275);
  put("window", -2, 3.8, 19.275);
  put("wall", -2, 3.8, 15.725);
  for (const x of [-3.725, -0.275])
    for (const y of [0, 3.8]) put("wall", x, y, 17.5, quarterTurn, [0.75, 1, 1]);
  put("yard", -2, 7.59, 17.5, 0, [0.5, 1, 0.5]);
  put("parapet", -2, 7.6, 19.275);
  put("eaves", -2, 7.28, 19.555);
  put("lantern", -3.59, 2.69, 19.555);
  put("lantern", -0.41, 2.69, 19.555);
  put("stall-indigo", 4.8, 0, 20.8, halfTurn);
  put("stall-sand", -7.2, 0, 22.2, quarterTurn);
  put("table", 6.4, 0, 24.4);
  put("basket", 6.08, 0.754, 24.48);
  put("basket", 5.37, 0.94, 20.14);
  put("amphora", -5.6, 0, 23.15);
  put("amphora-green", -5.72, 0, 20.84);
  put("palm", -9.8, 0, 24.7, 0.2, [0.92, 0.92, 0.92]);
  put("palm", 10.5, 0, 22.4, -0.8, [0.86, 0.86, 0.86]);
  put("crate", -10.8, 0, 20.1);
  put("crate", -10.8, 1.25, 20.1, 0.15, [0.8, 0.8, 0.8]);
  put("barrel", -10.2, 0, 21.03);
  put("stall", 20.4, 0, 23.7, -quarterTurn);
  put("basket", 19.74, 0.94, 23.91);
  put("barrel", 20.3, 0, 22.06);
}

interface IShopfront {
  x: number;
  z: number;
  width: number;
  depth: number;
  facing?: number;
  upper?: boolean;
  shade?: "awning" | "awning-rust" | "eaves";
}

/** A roofed shop with an open ground-floor bay, using the same widths and wall seams as the market. */
function shopfront(put: PlacePart, { x, z, width, depth, facing = 0, upper, shade }: IShopfront) {
  const place: PlacePart = (part, dx, y, dz, yaw, scale) =>
    put(
      part,
      x + Math.cos(facing) * dx + Math.sin(facing) * dz,
      y,
      z - Math.sin(facing) * dx + Math.cos(facing) * dz,
      facing + (yaw ?? 0),
      scale,
    );
  const face = depth / 2 - 0.275;
  const bay: [number, number, number] = [width / 4, 1, 1];
  for (const y of upper ? [0, 3.8] : [0]) {
    place(y === 0 ? "arch" : "window", 0, y, face, 0, bay);
    place("wall", 0, y, -face, halfTurn, bay);
    for (const side of [-1, 1])
      place("wall", side * (width / 2 - 0.275), y, 0, quarterTurn, [(depth - 1.1) / 4, 1, 1]);
  }
  const height = upper ? 7.6 : 3.8;
  place("paving-5", 0, height - 0.016, 0, 0, [width / 4, 1, depth / 4]);
  place("parapet", 0, height, face, 0, bay);
  place("parapet", 0, height, -face, halfTurn, bay);
  if (upper) {
    place("amphora", width * 0.31, height, -depth * 0.29, 0.82, [0.74, 0.74, 0.74]);
    place("crate", -width * 0.29, height, -depth * 0.21, -0.18, [0.62, 0.62, 0.62]);
  }
  if (shade) place(shade, 0, upper ? 6.98 : 3.58, depth / 2 + 0.008, 0, bay);
  place("lantern", width * 0.38, 2.67, depth / 2 + 0.008);
}

function civicHallAndShops(put: PlacePart) {
  const center = -2;
  const gardenHeight = 1;
  put("yard", center, gardenHeight, -24.4, 0, [1.25, 8.4, 1.12]);
  for (const x of [-6.9, 2.9])
    for (const z of [-22.4, -26.4]) put("wall", x, gardenHeight, z, quarterTurn, [1, 1.59, 1]);
  for (const x of [-5.05, 1.05]) put("wall", x, gardenHeight, -28.5, halfTurn, [1.49, 1.59, 1]);
  for (const x of [-4.5, 0.5])
    for (const z of [-23.375, -27.025]) put("paving-3", x, 7.03, z, 0, [1.25, 1, 0.9125]);
  for (const x of [-4.5, 0.5]) put("paving-5", x, 1.008, -21.5, 0, [1.25, 1, 0.79]);
  put("civic-gate", center, gardenHeight, -21.85);
  put("glazed-dome", center, 7.04, -25.25);
  for (const x of [-6.1, 2.1]) {
    put("glazed-dome", x, 7.04, -26.9, 0, [0.28, 0.43, 0.28]);
    put("banner", x, 5.9, -20.94);
    put("amphora", x, 1, -19.98, 0.3, [1.22, 1.22, 1.22]);
  }
  put("court-stairs", center, 0.02, -18.74, 0, [1.85, 0.98, 1.05]);
  for (const x of [-6.4, 2.4]) {
    put("planter", x, 0.99, -19.9, 0, [0.81, 0.8, 0.81]);
    put("palm", x, 1.31, -19.9, x * 0.24, [0.7, 0.8, 0.7]);
  }
  for (const shop of [
    { x: -15, z: -26.55, width: 4.35, depth: 4.0, upper: true, shade: "awning" },
    { x: -10.35, z: -25.85, width: 4.5, depth: 4.5, shade: "eaves" },
    { x: 8.05, z: -25.7, width: 4.6, depth: 4.3, upper: true, shade: "eaves" },
    { x: 13.5, z: -26.15, width: 5.1, depth: 4.55, shade: "awning" },
    { x: 18.33, z: -26.3, width: 4.05, depth: 4.6, upper: true, shade: "awning-rust" },
    {
      x: -27.15,
      z: -8.4,
      width: 4.18,
      depth: 3.7,
      facing: quarterTurn,
      upper: true,
      shade: "eaves",
    },
    { x: -27.15, z: 5.1, width: 4.45, depth: 3.65, facing: quarterTurn, shade: "awning" },
    {
      x: -27.15,
      z: 14.3,
      width: 4.3,
      depth: 3.65,
      facing: quarterTurn,
      upper: true,
      shade: "awning-rust",
    },
  ] satisfies IShopfront[])
    shopfront(put, shop);
  put("handcart", 13.25, 0.024, -22.25, 0.39);
  put("sack", 13.2, 0.62, -22.25);
  put("crate", -15.1, 0.024, -23.4, 0.31);
  put("bench", -17.75, 0, -21.4, quarterTurn);
}

function raisedRightCourts(put: PlacePart) {
  for (const [z, marker, sail] of [
    [-18.35, "court-marker", "shade-sail"],
    [19.95, "marker-b", "shade-indigo"],
  ] as const) {
    const center = 27;
    put("yard", center, 0.975, z, 0, [0.81, 8.2, 1]);
    for (const x of [25.38, 28.62])
      for (const offset of [-2, 2]) put("paving-4", x, 1, z + offset, 0, [0.81, 1, 1]);
    for (const x of [24.03, 29.98])
      for (const offset of [-2, 2])
        put("rampart", x, -0.008, z + offset, quarterTurn, [1, 0.32, 0.56]);
    for (const x of [25.43, 28.57]) put("rampart", x, -0.008, z - 3.82, 0, [0.72, 0.32, 0.54]);
    for (const x of [24.78, 29.22]) put("rampart", x, -0.008, z + 3.82, 0, [0.36, 0.3, 0.54]);
    put("court-stairs", center, 0, z + 5.23);
    put(marker, center, 1, z + 0.84, 0, [0.83, 1, 0.83]);
    put(sail, 27.05, 1.0, z - 1.98, 0, [0.94, 0.85, 0.75]);
    put("crate", 28.48, 1, z - 2.33, 0.18);
    put("crate", 28.48, 2.25, z - 2.33, -0.19, [0.73, 0.73, 0.73]);
    put("barrel", 24.85, 1, z - 1.15);
  }
}

function fillSouthAndEast(put: PlacePart) {
  for (const shop of [
    { x: -23, z: 27.5, width: 5.7, depth: 5.5, facing: halfTurn, shade: "awning" },
    { x: -15.3, z: 27.8, width: 5.5, depth: 5.2, facing: halfTurn, upper: true, shade: "eaves" },
    { x: -8.4, z: 28.3, width: 4.7, depth: 5.4, facing: halfTurn, shade: "awning-rust" },
    { x: 16.2, z: 28.2, width: 5.3, depth: 5.1, facing: halfTurn, shade: "awning" },
    {
      x: 27.2,
      z: -1.8,
      width: 5.6,
      depth: 4.35,
      facing: -quarterTurn,
      upper: true,
      shade: "eaves",
    },
    { x: 27.3, z: 7.7, width: 4.9, depth: 4.4, facing: -quarterTurn, shade: "awning-rust" },
  ] satisfies IShopfront[])
    shopfront(put, shop);

  put("paving-4", 3.15, 0.024, 26.8);
  put("well", 3.15, 0.024, 26.8, -0.35);
  put("bucket", 3.98, 0.024, 27.64, 0.18);
  put("bench", 1.65, 0.024, 26.72, quarterTurn, [0.85, 0.85, 0.85]);
  put("bench", 3.27, 0.024, 28.41);
  put("handcart", -6.55, 0, 25.7, -0.73);
  put("amphora", -6.72, 0.59, 25.5, 0.3, [0.68, 0.68, 0.68]);
  put("stall-indigo", -15.1, 0, 22.5);
  put("basket", -15.52, 0.94, 23.13);
  put("basket-empty", -14.77, 0.94, 23.14, -0.53);
  put("barrel", -17.03, 0, 22.2);
  put("table", 17.01, 0, 23.1, 0.33);
  put("basket", 16.73, 0.754, 23.2);
  put("bench", 17.02, 0, 22.44, 0.33);
  put("handcart", 25.5, 0, 11.1, -0.3);
  put("sack", 25.45, 0.59, 10.89);
  put("crate", 26.9, 0, 13.4);
  put("crate", 26.9, 1.25, 13.4, -0.07, [0.76, 0.76, 0.76]);
  put("handcart", 3.97, 0, 6.48, quarterTurn - 0.2);
  put("basket-empty", 4.03, 0.59, 6.48);
}

function marketLayout(assets: ReadonlyMap<ScenePart, string>): IBundleRequest {
  const items: IBundleRequest["items"][number][] = [];
  const put = (
    part: ScenePart,
    x: number,
    y: number,
    z: number,
    yaw = 0,
    scale: IBundleRequest["items"][number]["scale"] = [1, 1, 1],
  ) => {
    const source = assets.get(part);
    if (!source) throw new Error(`Sandstone Market is missing its ${part} module`);
    items.push({
      path: source,
      position: [x, y, z],
      quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
      scale,
    });
  };

  const grid = [-14, -10, -6, -2, 2, 6, 10, 14];
  for (const x of grid) {
    for (const z of grid) {
      const hash = ((x * 71 + z * 113) ^ (x * z * 13)) >>> 0;
      const variant = pavingVariants[hash % pavingVariants.length] ?? "paving";
      put(variant, x, 0, z, ((hash >>> 5) % 4) * quarterTurn);
    }
    put(x === -2 || x === 10 ? "arch" : "wall", x, 0, 15.725);
    put(x === -2 || x === 6 ? "arch" : "wall", x, 0, -15.725);
  }
  // Leave the outer north gate open at both ends of its short approach.
  put("paving", 6, 0.025, -18);
  for (const z of grid) {
    const westBay = z === -6 || z === 10 ? "arch" : z === 6 ? "window" : "wall";
    const eastBay = z === -6 || z === 14 ? "arch" : z === -2 ? "window" : "wall";
    put(westBay, -15.725, 0, (z * 30.9) / 32, quarterTurn, [30.9 / 32, 1, 1]);
    put(eastBay, 15.725, 0, (z * 30.9) / 32, -quarterTurn, [30.9 / 32, 1, 1]);
  }

  // A two-storey entry building casts a diagonal shadow over the approach.
  for (const y of [0, 3.8]) {
    put(y === 0 ? "wall" : "window", -5.975, y, 8, quarterTurn);
    put("wall", -9.425, y, 8, -quarterTurn);
    for (const z of [6.275, 9.725]) put("wall", -7.7, y, z, 0, [2.9 / 4, 1, 1]);
  }
  put("paving-4", -7.7, 7.6, 8);
  put("parapet", -5.975, 7.6, 8, quarterTurn);
  put("eaves", -5.69, 3.65, 8, quarterTurn);
  put("arch", -12, 0, 5.725, 0, [1.15, 1, 1]);
  put("wall", -15.15, 0, 5.725, 0, [0.42, 1, 1]);

  // The courtyard opens through the main arch or around the western screen wall.
  for (const x of [-10, -6, -2, 2, 6]) {
    put(x === -2 ? "deep-arch" : x === 2 ? "window" : "wall", x, 0, -3);
    put("parapet", x, 3.8, -3);
  }
  put("wall", -10, 0, -5.275, quarterTurn);
  put("wall", -10, 0, -9.275, quarterTurn);
  put("arch", -12.825, 0, -12.5, 0, [1.325, 1, 1]);
  put("wall", -6, 0, -12.5);

  // Two stair runs meet a 1.8 m terrace. Stock walls support its two stone slabs.
  put("stairs", 10, 0, 5.1);
  put("stairs", 10, 0, -6.5, halfTurn);
  for (const z of [-2.7, 1.3]) {
    put(z < 0 ? "paving-3" : "paving-4", 10, 1.8, z);
    for (const x of [8.275, 11.725]) put("wall", x, 0, z, quarterTurn, [1, 1.68 / 3.8, 1]);
  }
  for (const z of [-4.425, 3.025]) put("wall", 10, 0, z, 0, [2.9 / 4, 1.68 / 3.8, 1]);

  // The east terrace faces a tall market frontage with a projecting timber eave.
  for (const z of [1, 5, 9]) {
    put(z === 5 ? "window" : "wall", 11.975, 0, z, -quarterTurn);
    put("window", 11.975, 3.8, z, -quarterTurn);
    put("wall", 15.725, 3.8, z, quarterTurn);
    put("paving-2", 13.7, 7.6, z);
    put("parapet", 11.975, 7.6, z, -quarterTurn);
    put("eaves", 11.69, 6.94, z, -quarterTurn);
  }
  for (const z of [-0.725, 10.725])
    for (const y of [0, 3.8]) put("wall", 13.85, y, z, 0, [3.2 / 4, 1, 1]);

  // A domed market hall and its palms give the north yard a different silhouette.
  for (const y of [0, 3.8]) {
    put("window", 1, y, -6.275);
    put("wall", 1, y, -9.725);
    put("wall", -0.725, y, -8, quarterTurn, [2.9 / 4, 1, 1]);
    put("wall", 2.725, y, -8, quarterTurn, [2.9 / 4, 1, 1]);
  }
  put("dome", 1, 7.6, -8);
  put("palm", -5.8, 0, -7.9, 0.4);
  put("palm", 11.8, 0, -12.6, -0.9, [0.83, 0.83, 0.83]);

  put("crate", -5.1, 0, 4.55, 0.1);
  put("crate", -5.1, 1.25, 4.55, 0.1, [0.85, 0.85, 0.85]);
  put("crate", -6.8, 0, 0.1, -0.13);
  put("crate", -6.8, 1.25, 0.1, -0.13);
  put("crate", -5.58, 0, 0.55, 0.19, [0.68, 0.68, 0.68]);
  put("crate", 3.75, 0, -0.65, -0.08, [0.85, 0.85, 0.85]);
  put("crate", 4.82, 0, -1.25, 0.2);
  put("crate", 5.6, 0, 8.2, -0.12);
  put("crate", 6.75, 0, 8.4, 0.1, [0.72, 0.72, 0.72]);
  put("crate", 11.12, 1.8, -0.38, -0.27, [0.8, 0.8, 0.8]);
  put("crate", -8.2, 0, -8.6, -0.08);
  put("crate", 5.35, 0, -12.8, 0.11);
  put("fountain", 0.22, 0, 5.95);
  for (const [x, z, scale] of [
    [-7.4, 2.95, 0.89],
    [8.43, 13.62, 0.82],
    [-10.8, -9.3, 0.76],
  ] as const) {
    put("planter", x, 0, z);
    put("olive", x, 0.42, z, x * z, [scale, scale, scale]);
  }
  put("azalea", -5.41, 0, 9.82, 0.2, [0.8, 0.83, 0.8]);
  put("azalea", 8.28, 0, -13.2, 2.8);
  put("shade-indigo", -7.6, 0, 12.2, -0.18);
  put("stall-indigo", 5.27, 0, -6.8, -0.14);
  put("boulder", -27.4, -0.015, 24.4, 0.61, [0.64, 0.68, 0.68]);
  dressMarket(put);
  districtGround(put);
  fortifyDistrict(put);
  canalsAndGardens(put);
  southernForecourt(put);
  civicHallAndShops(put);
  raisedRightCourts(put);
  fillSouthAndEast(put);

  return {
    name: desertCourtyardScene.id,
    output: "glb",
    sharedMeshes: true,
    items,
    camera: { position: [-4.7, 1.85, 8.4], target: [-0.1, 2.7, -3] },
  };
}

const triple = (v: readonly number[]) => [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0] as const;

/** Bake stock modules and feed their original files to the same bundler used by the Stage tab. */
export async function bakeDesertCourtyardScene(out: string): Promise<IEnvironmentBake> {
  const source = "assets";
  const working = path.join(out, source, "parts");
  const stock: [ScenePart, IBakeDesertCourtyardOptions][] = modules.map((id) => [
    id,
    { module: `desert-courtyard-${id}`, out: working },
  ]);
  const variants: [ScenePart, IBakeDesertCourtyardOptions][] = pavingVariants
    .slice(1)
    .map((id, index) => [id, { module: "desert-courtyard-paving", out: working, seed: index + 2 }]);
  variants.push(["deep-arch", { module: "desert-courtyard-arch", out: working, depth: 1.4 }]);
  variants.push(
    ["stall-indigo", { module: "desert-courtyard-stall", out: working, accent: "#4e667d" }],
    ["stall-sand", { module: "desert-courtyard-stall", out: working, accent: "#8e7647" }],
    ["awning-rust", { module: "desert-courtyard-awning", out: working, accent: "#9c4b39" }],
    ["amphora-green", { module: "desert-courtyard-amphora", out: working, accent: "#64806e" }],
    ["basket-empty", { module: "desert-courtyard-basket", out: working, filled: false }],
    [
      "civic-gate",
      {
        module: "desert-courtyard-gatehouse",
        out: working,
        width: 9.4,
        height: 6.15,
        depth: 1.65,
        opening: 4.07,
      },
    ],
    [
      "court-stairs",
      {
        module: "desert-courtyard-stairs",
        out: working,
        width: 2.65,
        height: 1,
        depth: 2.45,
        rail: "none",
      },
    ],
    ["shade-indigo", { module: "desert-courtyard-shade-sail", out: working, accent: "#466d9b" }],
    ["marker-b", { module: "desert-courtyard-court-marker", out: working, mark: "B" }],
  );
  const entries = await Promise.all(
    [...stock, ...variants].map(async ([id, options]) => {
      const [entry] = await bakeDesertCourtyard(options);
      if (!entry) throw new Error(`Sandstone Market could not bake its ${id} module`);
      return [id, path.relative(out, entry.path)] as const;
    }),
  );
  for (const id of ["barrel", "table", "bench", "bucket"] as const) {
    const [entry] = await bakeTavern({ module: `tavern-${id}`, out: working });
    if (!entry) throw new Error(`Sandstone Market could not bake its ${id}`);
    entries.push([id, path.relative(out, entry.path)]);
  }
  for (const preset of ["olive", "marigold", "rosemary", "azalea", "dock"] as const) {
    const [entry] = await bakeVegetation({
      preset,
      out: working,
      lods: [preset === "olive" ? 1 : 0],
    });
    if (!entry) throw new Error(`Sandstone Market could not bake its ${preset}`);
    entries.push([preset, path.relative(out, entry.path)]);
  }
  const [boulder] = await bakeRock({
    form: "boulder",
    biome: "desert",
    size: [2.4, 1.3, 1.65],
    detail: 0.15,
    out: working,
  });
  if (!boulder) throw new Error("Sandstone Market could not bake its boulder");
  entries.push(["boulder", path.relative(out, boulder.path)]);
  const layout = marketLayout(new Map(entries));
  const { written, report } = await writeBundle(out, source, layout);
  return {
    path: path.join(out, written),
    triangles: report.triangles,
    bounds: { min: triple(report.bounds.min), max: triple(report.bounds.max) },
    lod: 0,
  };
}
