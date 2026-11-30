import { readFile } from "node:fs/promises";
import {
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  LatheGeometry,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
} from "three";
import { resolveWoodFinish, staticKitTexture } from "./static-kit-materials.js";
import { StaticKitMesh, type XYZ } from "./static-kit-mesh.js";

export const marketPropIds = [
  "stall",
  "awning",
  "amphora",
  "basket",
  "sack",
  "lantern",
  "well",
  "handcart",
] as const;
type MarketProp = (typeof marketPropIds)[number];
export type MarketSlot =
  | "wood"
  | "iron"
  | "canvas"
  | "trim"
  | "clay"
  | "wicker"
  | "fruit"
  | "glass"
  | "grout"
  | "masonry"
  | "water";
type Rig = StaticKitMesh<MarketSlot>;
export const marketAccents = { stall: "#9d4836", awning: "#467776", amphora: "#a75c39" } as const;

export function isMarketProp(module: string): module is MarketProp {
  return marketPropIds.some((id) => id === module);
}

type Profile = [number, number][];
function vessel(profile: Profile, w: number, h: number, segments = 36) {
  return new LatheGeometry(
    profile.map(([radius, height]) => new Vector2((radius * w) / 2, height * h)),
    segments,
  );
}

function canopy(rig: Rig, w: number, d: number, y: number, back: number, slope: number) {
  const strips = 7;
  for (let i = 0; i < strips; i++) {
    const slot = i % 2 === 0 ? "canvas" : "trim";
    for (const valance of [false, true]) {
      const shape = new PlaneGeometry(1, 1, 8, valance ? 2 : 12);
      const point = shape.getAttribute("position");
      const uv = shape.getAttribute("uv");
      for (let index = 0; index < point.count; index++) {
        const t = 0.5 - point.getY(index);
        const x = w * ((i + point.getX(index) + 0.5) / strips - 0.5);
        const fold = Math.sin(x * 9) * 0.026 + Math.cos(x * 17) * 0.012;
        const drop = valance
          ? slope + t * (0.19 + fold * 1.4)
          : t * slope + Math.sin(Math.PI * t) * (0.105 + fold);
        const z = valance ? back + d + t * fold : back + t * d;
        point.setXYZ(index, x, y - drop, z);
        uv.setXY(index, x * 2.4, (valance ? d + t * 0.2 : t * d) * 2.4);
      }
      shape.computeVertexNormals();
      rig.add(slot, shape);
    }
  }
}

function stall(rig: Rig, w: number, h: number, d: number) {
  const slope = 0.34;
  const postX = w / 2 - 0.13;
  const counter = 0.94;
  for (const x of [-postX, postX]) {
    for (const z of [-d / 2 + 0.13, d / 2 - 0.13]) {
      const top = z > 0 ? h - slope : h;
      rig.block("wood", [0.12, top, 0.12], [x, top / 2, z]);
    }
    rig.block("wood", [0.085, 0.09, d - 0.14], [x, h - slope / 2 - 0.1, 0]);
  }
  for (const z of [-d / 2 + 0.13, d / 2 - 0.13])
    rig.block("wood", [w, 0.11, 0.11], [0, (z > 0 ? h - slope : h) - 0.06, z]);
  for (let i = 0; i < 5; i++) {
    const z = d / 2 - 0.15 - i * 0.105;
    rig.block("wood", [w - 0.09, 0.062, 0.102], [0, counter - 0.031, z], 0.012);
  }
  const slats = Math.ceil(w / 0.19);
  const pitch = (w - 0.39) / slats;
  for (let i = 0; i < slats; i++)
    rig.block(
      "wood",
      [pitch - 0.012, 0.78, 0.053],
      [(i + 0.5 - slats / 2) * pitch, 0.48, d / 2 - 0.23],
      0.01,
    );
  canopy(rig, w, d, h, -d / 2, slope);
}

function awning(rig: Rig, w: number, d: number) {
  const slope = d * 0.29;
  for (const x of [-(w / 2 - 0.11), w / 2 - 0.11]) {
    rig.add(
      "wood",
      new CylinderGeometry(0.037, 0.042, Math.hypot(d, slope), 8)
        .rotateX(Math.PI / 2 + Math.atan2(slope, d))
        .translate(x, -slope / 2, d / 2),
    );
    rig.block("iron", [0.13, 0.22, 0.036], [x, -0.075, 0.019], 0.025);
  }
  rig.block("wood", [w, 0.065, 0.06], [0, -slope - 0.02, d - 0.015]);
  canopy(rig, w, d, 0, 0, slope);
}

function amphora(rig: Rig, w: number, h: number) {
  rig.add(
    "clay",
    vessel(
      [
        [0, 0],
        [0.39, 0],
        [0.52, 0.04],
        [0.84, 0.2],
        [1, 0.43],
        [0.94, 0.63],
        [0.72, 0.75],
        [0.4, 0.8],
        [0.33, 0.93],
        [0.43, 0.96],
        [0.43, 1],
        [0.28, 1],
        [0.26, 0.93],
        [0.29, 0.79],
        [0.55, 0.73],
        [0.79, 0.51],
        [0.54, 0.12],
        [0, 0.1],
      ],
      w,
      h,
    ),
  );
  for (const side of [-1, 1])
    rig.add(
      "clay",
      new TorusGeometry(1, 0.18, 8, 24)
        .scale(w * 0.166, h * 0.182, w * 0.18)
        .rotateZ(side * 0.36)
        .translate(side * w * 0.305, h * 0.717, 0),
    );
  for (const [radius, y] of [
    [0.469, 0.628],
    [0.461, 0.65],
  ] as const)
    rig.add(
      "trim",
      new TorusGeometry(w * radius, 0.009, 6, 36).rotateX(-Math.PI / 2).translate(0, h * y, 0),
    );
}

function basket(rig: Rig, w: number, h: number, filled: boolean) {
  const bottom = w * 0.32;
  const rim = w * 0.5;
  const bands = 9;
  rig.add(
    "wicker",
    vessel(
      [
        [0, 0],
        [0.64, 0],
        [1, 0.98],
        [0.9, 1],
        [0.56, 0.13],
        [0, 0.13],
      ],
      w,
      h,
    ),
  );
  for (let i = 1; i <= bands; i++) {
    const t = i / bands;
    rig.add(
      "wicker",
      new TorusGeometry(bottom + (rim - bottom) * t, w * (i === bands ? 0.034 : 0.015), 5, 32)
        .rotateX(-Math.PI / 2)
        .translate(0, h * t, 0),
    );
  }
  for (let i = 0; i < 24; i++) {
    const angle = (i * Math.PI) / 12;
    rig.add(
      "trim",
      new CylinderGeometry(w * 0.011, w * 0.014, Math.hypot(rim - bottom, h), 5)
        .rotateZ(-Math.atan2(rim - bottom, h))
        .translate((rim + bottom) / 2, h / 2, 0)
        .rotateY(angle),
    );
  }
  if (!filled) return;
  const tones = ["#ad5327", "#cc832b", "#dd9f3e", "#ac6f33"].map((hex) => new Color(hex));
  for (let i = 0; i < 25; i++) {
    const a = i * 2.399963;
    const distance = Math.sqrt(i / 25) * w * 0.38;
    const fruit = new SphereGeometry(w * (0.073 + (i % 3) * 0.009), 9, 6)
      .scale(1, 0.89, 1)
      .translate(Math.cos(a) * distance, h * (0.99 - (i / 25) * 0.28), Math.sin(a) * distance);
    const tone = tones[i % tones.length] as Color;
    const colors = Array.from({ length: fruit.getAttribute("position").count }, () => [
      tone.r,
      tone.g,
      tone.b,
    ]).flat();
    fruit.setAttribute("color", new Float32BufferAttribute(colors, 3));
    rig.add("fruit", fruit);
  }
}

function sack(rig: Rig, w: number, h: number, d: number) {
  const shape = vessel(
    [
      [0, 0],
      [0.48, 0],
      [0.86, 0.06],
      [0.97, 0.22],
      [1, 0.39],
      [0.93, 0.62],
      [0.65, 0.77],
      [0.31, 0.84],
      [0.25, 0.9],
      [0.41, 0.97],
      [0.32, 1],
      [0, 0.96],
    ],
    w,
    h,
  );
  const pos = shape.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const angle = Math.atan2(pos.getZ(i), pos.getX(i));
    const pleat = 1 + Math.sin(angle * 13 + y / h) * (0.025 + 0.13 * (y / h) ** 3);
    pos.setXYZ(i, pos.getX(i) * pleat + w * 0.11 * (y / h) ** 3, y, pos.getZ(i) * (d / w) * pleat);
  }
  shape.computeVertexNormals();
  rig.add("canvas", shape);
  rig.add(
    "trim",
    new TorusGeometry(1, 0.12, 6, 22)
      .rotateX(-Math.PI / 2)
      .scale(w * 0.143, 0.077, d * 0.143)
      .translate(w * 0.079, h * 0.88, 0),
  );
}

function lantern(rig: Rig, h: number, d: number) {
  const w = h * 0.52;
  rig.block("iron", [0.15, h * 0.55, 0.055], [0, -h * 0.09, 0.028]);
  rig.block("iron", [0.06, 0.06, d], [0, -0.035, d / 2]);
  rig.add("iron", new TorusGeometry(w * 0.16, 0.013, 6, 12).translate(0, -h * 0.15, d));
  const body = (top: number, base: number, height: number, y: number) =>
    new CylinderGeometry(top * w, base * w, height * h, 6).translate(0, y * h, d);
  rig.add("iron", body(0.19, 0.54, 0.2, -0.36));
  rig.add("glass", body(0.5, 0.35, 0.46, -0.69));
  rig.add("iron", body(0.39, 0.34, 0.075, -0.925));
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const stem = new CylinderGeometry(0.016, 0.016, h * 0.49, 5)
      .rotateZ(-0.165)
      .translate(w * 0.44, -h * 0.69, 0)
      .rotateY(a)
      .translate(0, 0, d);
    rig.add("iron", stem);
  }
}

const wellRim = 0.86;
const wellWater = 0.47;
function well(rig: Rig, w: number, h: number) {
  const radius = w / 2;
  const inner = radius - 0.24;
  const innerGrout = inner + 0.016;
  const recessed = radius - 0.135;
  rig.add(
    "grout",
    new LatheGeometry(
      [
        [innerGrout, 0],
        [recessed, 0],
        [recessed, 0.83],
        [innerGrout, 0.83],
        [innerGrout, 0],
      ].map(([x, y]) => new Vector2(x, y)),
      40,
    ),
  );
  for (const [course, y, height, edge] of [
    [0, 0, 0.26, 0],
    [1, 0.26, 0.27, -0.085],
    [2, 0.53, 0.21, -0.085],
    [3, 0.74, 0.12, 0.035],
  ] as const) {
    const outer = radius + edge;
    const shape = [
      [inner, y],
      [outer - 0.025, y],
      [outer, y + 0.03],
      [outer, y + height - 0.025],
      [outer - 0.028, y + height],
      [inner + 0.018, y + height],
      [inner, y + height - 0.022],
      [inner, y],
    ].map(([x, ordinate]) => new Vector2(x, ordinate));
    const blocks = Math.round(w * 6);
    const pitch = (Math.PI * 2) / blocks;
    for (let i = 0; i < blocks; i++) {
      const block = new LatheGeometry(shape, 3, pitch * (i + course * 0.5) + 0.012, pitch - 0.024);
      const uv = block.getAttribute("uv");
      for (let j = 0; j < uv.count; j++)
        uv.setXY(j, uv.getX(j) * 0.48 + (i % 3) * 0.26, uv.getY(j) * 0.84);
      rig.add("masonry", block);
    }
  }
  rig.add(
    "water",
    new CylinderGeometry(radius - 0.216, radius - 0.216, 0.025, 36).translate(
      0,
      wellWater - 0.0125,
      0,
    ),
  );
  for (const x of [-radius - 0.12, radius + 0.12]) {
    rig.block("wood", [0.17, h - 0.13, 0.19], [x, (h - 0.13) / 2, 0]);
    rig.block("iron", [0.12, 0.17, 0.221], [x, h - 0.65, 0]);
  }
  rig.block("wood", [w + 0.48, 0.15, 0.22], [0, h - 0.1, 0]);
  const pulley = h - 0.64;
  rig.add(
    "wood",
    new CylinderGeometry(0.075, 0.075, w + 0.47, 14).rotateZ(Math.PI / 2).translate(0, pulley, 0),
  );
  for (const x of [-0.1, 0.1])
    rig.add(
      "iron",
      new TorusGeometry(0.085, 0.016, 6, 16).rotateY(Math.PI / 2).translate(x, pulley, 0),
    );
  const bucketTop = 1.16;
  rig.add(
    "trim",
    new CylinderGeometry(0.017, 0.017, pulley - bucketTop, 6).translate(
      0,
      (pulley + bucketTop) / 2,
      0.074,
    ),
  );
  rig.add(
    "wood",
    vessel(
      [
        [0, 0],
        [0.74, 0],
        [1, 1],
        [0.82, 1],
        [0.65, 0.16],
        [0, 0.16],
      ],
      0.28,
      0.29,
    ).translate(0, bucketTop - 0.29, 0.074),
  );
}

const wheelRadius = 0.42;
const cartBed = 0.59;
function handcart(rig: Rig, w: number, d: number) {
  const bedWidth = w - 0.24;
  const plank = bedWidth / 6;
  for (let i = 0; i < 6; i++)
    rig.block("wood", [plank - 0.008, 0.063, d], [(i - 2.5) * plank, cartBed - 0.0315, 0], 0.012);
  for (const x of [-bedWidth / 2 + 0.055, bedWidth / 2 - 0.055]) {
    rig.block("wood", [0.095, 0.14, d + 0.64], [x, 0.46, 0.25]);
    rig.block("wood", [0.065, 0.18, d - 0.04], [x, 0.68, -0.018]);
    rig.block("wood", [0.075, 0.39, 0.08], [x, 0.195, d / 2 + 0.22]);
    for (const z of [-d / 2 + 0.13, d / 2 - 0.13])
      rig.block("wood", [0.083, 0.32, 0.09], [x, 0.59, z]);
  }
  rig.block("wood", [bedWidth, 0.18, 0.06], [0, 0.68, -d / 2 + 0.03]);
  rig.add(
    "iron",
    new CylinderGeometry(0.045, 0.045, w + 0.065, 10)
      .rotateZ(Math.PI / 2)
      .translate(0, wheelRadius, 0),
  );
}

function cartWheel(materials: Record<MarketSlot, MeshStandardMaterial>, name: string, x: number) {
  const wheel = new StaticKitMesh<MarketSlot>();
  wheel.add("iron", new TorusGeometry(wheelRadius - 0.032, 0.032, 6, 32));
  wheel.add("wood", new TorusGeometry(wheelRadius - 0.066, 0.042, 7, 32));
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    wheel.block(
      "wood",
      [0.049, 0.32, 0.042],
      [-Math.sin(angle) * 0.19, Math.cos(angle) * 0.19, 0],
      0.01,
      angle,
    );
  }
  wheel.add("iron", new CylinderGeometry(0.066, 0.066, 0.11, 14).rotateX(Math.PI / 2));
  const group = wheel.finish(name, materials);
  group.position.set(x, wheelRadius, 0);
  group.rotation.y = Math.PI / 2;
  return group;
}

async function marketMaterials(module: MarketProp, solid: boolean, accent?: string) {
  const hasCanopy = module === "stall" || module === "awning";
  const fabric = hasCanopy || module === "sack" || module === "basket";
  const textile = (role: "diff" | "nor_gl") =>
    readFile(new URL(`../scans/hessian_380-${role}.webp`, import.meta.url)).then((bytes) =>
      staticKitTexture(bytes, role === "diff", `hessian_380 ${role}`),
    );
  const masonry = (role: "diff" | "nor_gl") =>
    readFile(new URL(`../scans/sandstone_blocks_05-${role}.webp`, import.meta.url)).then((bytes) =>
      staticKitTexture(bytes, role === "diff", `sandstone_blocks_05 ${role}`),
    );
  const [map, normal, wood, clay, stoneMap, stoneNormal] = await Promise.all([
    fabric && !solid ? textile("diff") : null,
    fabric && !solid ? textile("nor_gl") : null,
    hasCanopy || module === "well" || module === "handcart"
      ? resolveWoodFinish(solid ? "solid" : "rough-wood")
      : undefined,
    module === "amphora" && !solid
      ? readFile(new URL("../scans/white_rough_plaster-nor_gl.webp", import.meta.url)).then(
          (bytes) => staticKitTexture(bytes, false, "white_rough_plaster nor_gl"),
        )
      : null,
    module === "well" && !solid ? masonry("diff") : null,
    module === "well" && !solid ? masonry("nor_gl") : null,
  ]);
  return {
    wood: new MeshStandardMaterial({
      name: "wood",
      color: "#bda083",
      map: wood?.maps?.color ?? null,
      normalMap: wood?.maps?.normal ?? null,
      roughness: 0.84,
    }),
    iron: new MeshStandardMaterial({
      name: "iron",
      color: "#41352e",
      roughness: 0.69,
      metalness: 0.47,
    }),
    canvas: new MeshStandardMaterial({
      name: "canvas",
      color: accent ?? (hasCanopy ? marketAccents[module] : "#b59767"),
      map,
      normalMap: normal,
      roughness: 0.93,
      side: DoubleSide,
    }),
    trim: new MeshStandardMaterial({
      name: "trim",
      color: module === "amphora" ? "#52352c" : hasCanopy ? "#d0b998" : "#8c683f",
      map,
      normalMap: normal,
      roughness: 0.9,
      side: DoubleSide,
    }),
    clay: new MeshStandardMaterial({
      name: "clay",
      color: accent ?? marketAccents.amphora,
      normalMap: clay,
      normalScale: new Vector2(0.37, 0.37),
      roughness: 0.72,
    }),
    wicker: new MeshStandardMaterial({
      name: "wicker",
      color: "#c3a077",
      map,
      normalMap: normal,
      roughness: 0.89,
    }),
    fruit: new MeshStandardMaterial({ name: "fruit", roughness: 0.55, vertexColors: true }),
    glass: new MeshStandardMaterial({
      name: "glass",
      color: "#c59456",
      emissive: "#e9a947",
      emissiveIntensity: 0.22,
      roughness: 0.38,
    }),
    masonry: new MeshStandardMaterial({
      name: "masonry",
      color: "#dfc59e",
      map: stoneMap,
      normalMap: stoneNormal,
      roughness: 0.9,
    }),
    grout: new MeshStandardMaterial({ name: "grout", color: "#927752", roughness: 0.96 }),
    water: new MeshStandardMaterial({ name: "water", color: "#375e55", roughness: 0.2 }),
  };
}

export async function buildMarketProp(
  module: MarketProp,
  w: number,
  h: number,
  d: number,
  solid: boolean,
  accent?: string,
  filled = true,
) {
  const rig = new StaticKitMesh<MarketSlot>();
  const anchors: [string, XYZ][] = [];
  switch (module) {
    case "stall":
      stall(rig, w, h, d);
      anchors.push(["counter-top", [0, 0.94, d / 2 - 0.36]]);
      break;
    case "awning":
      awning(rig, w, d);
      anchors.push(["mount-back", [0, 0, 0]]);
      break;
    case "amphora":
      amphora(rig, w, h);
      anchors.push(["mouth", [0, h, 0]]);
      break;
    case "basket":
      basket(rig, w, h, filled);
      anchors.push(["rim", [0, h, 0]]);
      break;
    case "sack":
      sack(rig, w, h, d);
      break;
    case "lantern":
      lantern(rig, h, d);
      anchors.push(["mount-back", [0, 0, 0]]);
      break;
    case "well":
      well(rig, w, h);
      anchors.push(["rim", [0, wellRim, 0]], ["waterline", [0, wellWater, 0]]);
      break;
    case "handcart":
      handcart(rig, w, d);
      anchors.push(["cart-bed", [0, cartBed, 0]], ["handle", [0, 0.46, d / 2 + 0.57]]);
      break;
  }
  const materials = await marketMaterials(module, solid, accent);
  const group = rig.finish(`desert-courtyard-${module}`, materials);
  if (module === "handcart") {
    group.add(
      cartWheel(materials, "wheel-left", -w / 2),
      cartWheel(materials, "wheel-right", w / 2),
    );
  }
  for (const [name, position] of anchors) {
    const node = new Object3D();
    node.name = name;
    node.position.set(...position);
    if (name === "mount-back") node.rotation.y = Math.PI;
    group.add(node);
  }
  return group;
}
