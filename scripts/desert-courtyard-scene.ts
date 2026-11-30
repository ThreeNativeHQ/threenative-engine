import path from "node:path";
import {
  type IBundleRequest,
  writeBundle,
} from "../packages/create-threenative/src/asset-library/bundle.js";
import { bakeDesertCourtyard } from "../packages/procedural-environment/dist/index.js";

export const desertCourtyardScene = {
  id: "desert-courtyard-scene",
  name: "Sandstone Market",
  kind: "desert-courtyard",
  category: "Scenes",
  biomes: ["desert"],
  styleTags: ["realistic"],
  settingTags: ["desert", "medieval"],
} as const;

type Part =
  | "wall"
  | "arch"
  | "window"
  | "parapet"
  | "dome"
  | "stairs"
  | "paving"
  | "crate"
  | "palm";
const halfTurn = Math.PI;
const quarterTurn = Math.PI / 2;

function marketLayout(assets: ReadonlyMap<Part, string>): IBundleRequest {
  const items: IBundleRequest["items"][number][] = [];
  const put = (
    part: Part,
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
    for (const z of grid) put("paving", x, 0, z);
    put("wall", x, 0, 15.725);
    put(x === 6 ? "arch" : "wall", x, 0, -15.725);
  }
  // Leave the outer north gate open at both ends of its short approach.
  put("paving", 6, 0, -18);
  for (const z of grid) {
    put(z === 6 ? "window" : "wall", -15.725, 0, (z * 30.9) / 32, quarterTurn, [30.9 / 32, 1, 1]);
    put(z === -2 ? "window" : "wall", 15.725, 0, (z * 30.9) / 32, -quarterTurn, [30.9 / 32, 1, 1]);
  }

  // The south entry follows a shorter wall run before opening into the main square.
  put("wall", -14, 0, 8);
  put("arch", -10, 0, 8);
  put("window", -8.275, 0, 10.275, quarterTurn);
  put("wall", -8.275, 0, 14.0, quarterTurn, [3.45 / 4, 1, 1]);

  // The courtyard opens through the main arch or around the western screen wall.
  for (const x of [-10, -6, -2, 2, 6]) {
    put(x === -2 ? "arch" : x === 2 ? "window" : "wall", x, 0, -3);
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
    put("paving", 10, 1.8, z);
    for (const x of [8.275, 11.725]) put("wall", x, 0, z, quarterTurn, [1, 1.68 / 3.8, 1]);
  }
  for (const z of [-4.425, 3.025]) put("wall", 10, 0, z, 0, [2.9 / 4, 1.68 / 3.8, 1]);

  // A domed market hall and its palms give the north yard a different silhouette.
  put("window", 1, 0, -6.275);
  put("wall", 1, 0, -9.725);
  put("wall", -0.725, 0, -8, quarterTurn, [2.9 / 4, 1, 1]);
  put("wall", 2.725, 0, -8, quarterTurn, [2.9 / 4, 1, 1]);
  put("dome", 1, 3.8, -8);
  put("palm", -5.8, 0, -7.9, 0.4);
  put("palm", 11.8, 0, -12.6, -0.9, [0.83, 0.83, 0.83]);

  put("crate", -6.8, 0, 0.1, -0.13);
  put("crate", -6.8, 1.25, 0.1, -0.13);
  put("crate", -5.58, 0, 0.55, 0.19, [0.68, 0.68, 0.68]);
  put("crate", 3.75, 0, -0.65, -0.08, [0.85, 0.85, 0.85]);
  put("crate", 4.82, 0, -1.25, 0.2);
  put("crate", 5.6, 0, 8.2, -0.12);
  put("crate", 6.75, 0, 8.4, 0.1, [0.72, 0.72, 0.72]);
  put("crate", -8.2, 0, -8.6, -0.08);
  put("crate", 5.35, 0, -12.8, 0.11);

  return {
    name: desertCourtyardScene.id,
    output: "glb",
    items,
    camera: { position: [-3.7, 2.1, 11.8], target: [-1.6, 2.5, -3] },
  };
}

/** Bake stock modules and feed their original files to the same bundler used by the Stage tab. */
export async function bakeDesertCourtyardScene(out: string) {
  const source = "assets";
  const working = path.join(out, source, "parts");
  const modules: Part[] = [
    "wall",
    "arch",
    "window",
    "parapet",
    "dome",
    "stairs",
    "paving",
    "crate",
    "palm",
  ];
  const entries = await Promise.all(
    modules.map(async (id) => {
      const [entry] = await bakeDesertCourtyard({ module: `desert-courtyard-${id}`, out: working });
      if (!entry) throw new Error(`Sandstone Market could not bake its ${id} module`);
      return [id, path.relative(out, entry.path)] as const;
    }),
  );
  const layout = marketLayout(new Map(entries));
  const { written, report } = await writeBundle(out, source, layout);
  return {
    path: path.join(out, written),
    triangles: report.triangles,
    bounds: report.bounds,
    lod: 0,
  };
}
