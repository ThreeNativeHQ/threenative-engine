import path from "node:path";
import {
  type IBundleRequest,
  writeBundle,
} from "../packages/create-threenative/src/asset-library/bundle.js";
import {
  type IBakeDesertCourtyardOptions,
  bakeDesertCourtyard,
  bakeRock,
  bakeTavern,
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

function districtGround(put: PlacePart) {
  for (const x of [-28, -20, -12, -4, 4, 12, 20, 28])
    for (const z of [-28, -20, -12, -4, 4, 12, 20, 28])
      if (Math.abs(x) > 16 || Math.abs(z) > 16) put("yard", x, 0, z);
  for (let bay = -30; bay <= 30; bay += 4) {
    const ends = Math.abs(bay) > 26;
    put(ends ? "window" : "wall", bay, 0, -31.725);
    put(bay % 8 === 2 ? "window" : "wall", bay, 0, 31.725);
    for (const x of [-31.725, 31.725])
      put("wall", x, 0, (bay * 62.9) / 64, quarterTurn, [62.9 / 64, 1, 1]);
  }
  for (const z of [18, 22, 26]) {
    put("paving-2", -2, 0.024, z);
    put("paving-3", 10, 0.024, z, quarterTurn);
  }
  for (const z of [-14, -10, -6, -2, 2, 6, 10, 14]) {
    put(z % 8 === 2 ? "paving-2" : "paving-3", -22, 0.024, z);
    put(z % 8 === 2 ? "paving-4" : "paving-5", 20, 0.024, z);
  }
  for (const z of [-22, -26]) put("paving-3", 6, 0.024, z, quarterTurn);
}

function westernPassage(put: PlacePart) {
  // Two arches enclose the covered western route, with open bypasses around it.
  for (const z of [-6, 2]) {
    put("arch", -22, 0, z);
    for (const x of [-25, -19]) put("wall", x, 0, z, 0, [0.5, 1, 1]);
  }
  for (const z of [-4, 0]) {
    put("window", -25.725, 0, z, quarterTurn, [0.864, 1, 1]);
    put("wall", -18.275, 0, z, -quarterTurn, [0.864, 1, 1]);
    for (const x of [-24, -20]) put("yard", x, 3.79, z, 0, [0.5, 1, 0.5]);
  }
  for (const z of [-5.68, 1.68]) put("lantern", -20.18, 2.8, z, z > 0 ? halfTurn : 0);
  put("crate", -24.5, 0, 2.95);
  put("barrel", -24.3, 0, 3.97);
  put("awning", -24.25, 3.26, 2.28);
  put("amphora", -24.05, 0, -10.64);
  put("stall-sand", -28.4, 0, -12.18, quarterTurn);
  put("sack", -26.95, 0, -11.28);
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

function depotAndServiceStreet(put: PlacePart) {
  for (const z of [-9, -5, -1, 3]) {
    put(z === -5 ? "arch" : "window", 24.275, 0, z, -quarterTurn);
    put("wall", 28.725, 0, z, quarterTurn);
    put("yard", 26.5, 3.79, z, 0, [0.625, 1, 0.5]);
  }
  for (const z of [-10.725, 4.725]) put("wall", 26.5, 0, z, 0, [0.975, 1, 1]);
  put("awning-rust", 23.988, 3.48, -5, -quarterTurn);
  put("lantern", 23.988, 2.9, -7.2, -quarterTurn);
  put("sack", 22.35, 0, -7.9);
  put("barrel", 22.9, 0, 2.23, 0.9);
  put("barrel", 23.5, 0, 1.4);
  put("crate", 23.2, 0, -1.8);
  put("crate", 23.2, 1.25, -1.8, -0.12, [0.79, 0.79, 0.79]);
  put("sack", 18.44, 0, 6.15);

  for (const x of [-11, -7, 13, 17]) put(x === -7 ? "arch" : "wall", x, 0, -23);
  put("arch", 13, 0, -25.28, quarterTurn);
  put("window", 18.725, 0, -25.28, quarterTurn);
  put("wall", 16, 0, -27.28, 0, [1.53, 1, 1]);
  put("eaves", 16.75, 3.55, -23.29, halfTurn);
  put("barrel", 15, 0, -23.8);
  put("crate", 15.9, 0, -25.3, -0.2);
  put("sack", 15.6, 0, -24.7);
  put("palm", 1, 0, -24, 0.6);
  put("palm", -25.4, 0, -15.2, -0.5, [0.88, 0.88, 0.88]);

  for (const [x, z, rotation] of [
    [-28, -23, 2.3],
    [29.5, 17.3, -2.4],
    [-26, 24.5, 0.7],
    [19, -21, -0.5],
  ] as const)
    put("boulder", x, -0.04, z, rotation);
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
  place("yard", 0, height - 0.016, 0, 0, [width / 8, 1, depth / 8]);
  place("parapet", 0, height, face, 0, bay);
  if (shade) place(shade, 0, upper ? 6.98 : 3.58, depth / 2 + 0.008, 0, bay);
  place("lantern", width * 0.38, 2.67, depth / 2 + 0.008);
}

function fillNorthAndWest(put: PlacePart) {
  for (const shop of [
    { x: -24.7, z: -27.7, width: 4.8, depth: 5.9, upper: true, shade: "eaves" },
    { x: -17, z: -27.4, width: 5.4, depth: 5.6, shade: "awning" },
    { x: -8.9, z: -28.3, width: 4.25, depth: 5.3, upper: true, shade: "awning-rust" },
    { x: -1.5, z: -28.3, width: 5.15, depth: 4.8, shade: "eaves" },
    { x: 25, z: -26.1, width: 7.2, depth: 6.4, upper: true, shade: "eaves" },
    { x: -29.15, z: 5.9, width: 5.2, depth: 3.95, facing: quarterTurn, shade: "awning" },
    {
      x: -28.85,
      z: 14.8,
      width: 5.5,
      depth: 4.15,
      facing: quarterTurn,
      upper: true,
      shade: "eaves",
    },
  ] satisfies IShopfront[])
    shopfront(put, shop);

  put("handcart", -17.7, 0, -23.4, 0.15);
  put("sack", -17.7, 0.59, -23.62);
  put("crate", -23.7, 0, -22.5, -0.21);
  put("bench", -1.75, 0, -24.88);
  put("amphora-green", -4.27, 0, -24.2, -0.1);
  put("barrel", -26.7, 0, 4.16);
  put("crate", -25.78, 0, 5.38, 0.21);
  put("stall-sand", -24.65, 0, 15.35, quarterTurn);
  put("basket", -24, 0.94, 15.32);
  put("handcart", 24.7, 0, -21.2, -0.9);
  put("basket-empty", 24.99, 0.59, -21.42);
}

function fillSouthAndEast(put: PlacePart) {
  for (const shop of [
    { x: -23, z: 27.5, width: 5.7, depth: 5.5, facing: halfTurn, shade: "awning" },
    { x: -15.3, z: 27.8, width: 5.5, depth: 5.2, facing: halfTurn, upper: true, shade: "eaves" },
    { x: -8.4, z: 28.3, width: 4.7, depth: 5.4, facing: halfTurn, shade: "awning-rust" },
    { x: 16.2, z: 28.2, width: 5.3, depth: 5.1, facing: halfTurn, shade: "awning" },
    { x: 26.2, z: 24.7, width: 6.1, depth: 4.8, facing: -quarterTurn, upper: true, shade: "eaves" },
    { x: 26.6, z: 11.1, width: 6.3, depth: 4.8, facing: -quarterTurn, shade: "awning-rust" },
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
  put("handcart", 22.85, 0, 9.69, -0.3);
  put("sack", 22.8, 0.59, 9.48);
  put("crate", 23.9, 0, 12.6);
  put("crate", 23.9, 1.25, 12.6, -0.07, [0.76, 0.76, 0.76]);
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
    put(x === 6 ? "arch" : "wall", x, 0, -15.725);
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
  dressMarket(put);
  districtGround(put);
  westernPassage(put);
  southernForecourt(put);
  depotAndServiceStreet(put);
  fillNorthAndWest(put);
  fillSouthAndEast(put);

  return {
    name: desertCourtyardScene.id,
    output: "glb",
    items,
    camera: { position: [-4.7, 1.85, 8.4], target: [-0.1, 2.7, -3] },
  };
}

/** Bake stock modules and feed their original files to the same bundler used by the Stage tab. */
export async function bakeDesertCourtyardScene(out: string) {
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
    bounds: report.bounds,
    lod: 0,
  };
}
