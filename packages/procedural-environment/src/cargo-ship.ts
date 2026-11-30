import { readFile } from "node:fs/promises";
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  MeshStandardMaterial,
  Object3D,
  TorusGeometry,
  Vector3,
} from "three";
import { buildLogistics } from "./logistics.js";
import {
  type IStaticKitMaterialOptions,
  resolveWoodFinish,
  staticKitTexture,
} from "./static-kit-materials.js";
import { StaticKitMesh, type XYZ, staticKitMaterials } from "./static-kit-mesh.js";

export const cargoShipKind = "cargo-ship";
export const cargoShipAccent = "#bd893b";
export const cargoShipModules = [
  { id: "scene", name: "Cargo ship at sea", category: "Scenes" },
  { id: "hull", name: "Freighter hull and weather deck", category: "Hull and deck" },
  { id: "foredeck", name: "Foredeck mast and anchor winch", category: "Hull and deck" },
  { id: "deck-bay", name: "Container deck bay", category: "Hull and deck" },
  { id: "bridge", name: "Bridge and aft superstructure", category: "Ship systems" },
  { id: "crane", name: "Slewing deck crane", category: "Ship systems" },
  { id: "catwalk", name: "Grated catwalk bay", category: "Access" },
  { id: "stairs", name: "Steel companionway stairs", category: "Access" },
  { id: "hold", name: "Cargo hold with loading doors", category: "Interiors" },
  { id: "corridor", name: "Engine room service corridor", category: "Interiors" },
  { id: "container", name: "Weathered shipping container", category: "Cargo" },
  { id: "crate", name: "Braced timber cargo crate", category: "Cargo" },
  { id: "barrels", name: "Industrial cargo drums", category: "Cargo" },
  { id: "deck-mark", name: "Circular deck marking", category: "Hull and deck" },
] as const;

type Module = (typeof cargoShipModules)[number]["id"];
type Finish =
  | "hull"
  | "antifouling"
  | "deck"
  | "seam"
  | "steel"
  | "cream"
  | "safety"
  | "glass"
  | "red"
  | "lamp"
  | "beacon"
  | "timber"
  | "stencil"
  | "rubber";
type Palette = Record<Finish, MeshStandardMaterial>;
type Parts = StaticKitMesh<Finish>;
type LengthModule = "catwalk" | "corridor" | "deck-bay";

export const cargoShipLengths = {
  catwalk: { min: 4, max: 16, default: 10 },
  corridor: { min: 6, max: 24, default: 12 },
  "deck-bay": { min: 8, max: 24, default: 12 },
} satisfies Record<LengthModule, { min: number; max: number; default: number }>;

export const cargoShipCraneAngle = { min: 18, max: 52, default: 32 };

export interface IBakeCargoShipOptions
  extends IStaticKitMaterialOptions<Finish | "accent" | "lightPaint" | "base"> {
  readonly module: string;
  readonly out: string;
  readonly seed?: number;
  readonly scale?: number;
  readonly accent?: string;
  /** Length in metres before scale, for deck bay, catwalk or corridor. */
  readonly length?: number;
  /** Degrees above horizontal, for the crane. */
  readonly boomAngle?: number;
  /** Container doors or cargo bay doors. The complete ship has open holds. */
  readonly open?: boolean;
  /** Deck mark letter. */
  readonly mark?: "A" | "B";
  /** Dry steel or the default wet steel. */
  readonly wet?: boolean;
}

export interface ICargoShipBuild {
  readonly seed: number;
  readonly scale: number;
  readonly accent: string;
  readonly length?: number;
  readonly boomAngle?: number;
  readonly open?: boolean;
  readonly mark?: "A" | "B";
  readonly wet?: boolean;
}

const deckHeight = 7;
const lowerDeck = 2.7;
const bridgeZ = -48;

async function scan(asset: string, kind: "color" | "normal") {
  return staticKitTexture(
    await readFile(new URL(`../scans/${asset}-${kind}.webp`, import.meta.url)),
    kind === "color",
    `Poly Haven ${asset} ${kind}`,
  );
}

async function materials(accent: string, wet: boolean) {
  const [map, normalMap, containerMap, containerNormalMap, wood] = await Promise.all([
    scan("rusty_metal_02", "color"),
    scan("rusty_metal_02", "normal"),
    scan("rusty_painted_metal", "color"),
    scan("rusty_painted_metal", "normal"),
    resolveWoodFinish("rough-wood"),
  ]);
  const bare = (name: Finish, color: number, roughness = 0.63, metalness = 0.28) =>
    new MeshStandardMaterial({ name, color, roughness, metalness });
  const metal = (name: Finish, color: number | string, roughness: number, metalness = 0.36) => {
    const material = new MeshStandardMaterial({
      name,
      color,
      roughness,
      metalness,
      map,
      normalMap,
    });
    material.normalScale.setScalar(0.32);
    return material;
  };
  const lamp = new MeshStandardMaterial({
    name: "lamp",
    color: 0xffe5b0,
    emissive: 0xffb36c,
    emissiveIntensity: 3,
  });
  const beacon = new MeshStandardMaterial({
    name: "beacon",
    color: 0xff3024,
    emissive: 0xff1710,
    emissiveIntensity: 2,
  });
  const palette: Palette = {
    hull: metal("hull", 0x434d56, wet ? 0.35 : 0.67, 0.47),
    antifouling: metal("antifouling", 0x9d3f32, 0.45, 0.25),
    deck: metal("deck", 0x95938b, wet ? 0.31 : 0.71, 0.36),
    seam: bare("seam", 0x2c3237, 0.63),
    steel: metal("steel", 0x6d7675, 0.48, 0.54),
    cream: metal("cream", 0xcec6ad, 0.53, 0.24),
    safety: metal("safety", accent, 0.5, 0.3),
    glass: bare("glass", 0x507985, 0.19, 0.37),
    red: metal("red", 0x9b4436, 0.54, 0.26),
    lamp,
    beacon,
    timber: new MeshStandardMaterial({
      name: "timber",
      color: 0xa37e4e,
      roughness: 0.84,
      map: wood.maps?.color,
      normalMap: wood.maps?.normal,
    }),
    stencil: bare("stencil", 0xd7d3be, 0.57, 0.03),
    rubber: bare("rubber", 0x202326, 0.92, 0),
  };
  return { palette, map: containerMap, normalMap: containerNormalMap };
}

function anchor(group: Group, name: string, position: XYZ, yaw = 0): void {
  const node = new Object3D();
  node.name = name;
  node.position.set(...position);
  node.rotation.y = yaw;
  group.add(node);
}

function seat(parent: Group, child: Group, position: XYZ, yaw = 0): Group {
  const instance = child.clone();
  instance.position.set(...position);
  instance.rotation.y = yaw;
  parent.add(instance);
  return instance;
}

function tube(parts: Parts, slot: Finish, a: XYZ, b: XYZ, radius: number, top = radius): void {
  const start = new Vector3(...a);
  const end = new Vector3(...b);
  const axis = end.clone().sub(start);
  const shape = new CylinderGeometry(top, radius, axis.length(), 10);
  shape.applyQuaternion(
    new Object3D().quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize()),
  );
  shape.translate(...start.lerp(end, 0.5).toArray());
  parts.add(slot, shape);
}

function beam(parts: Parts, slot: Finish, a: XYZ, b: XYZ, width: number): void {
  const start = new Vector3(...a);
  const end = new Vector3(...b);
  const axis = end.clone().sub(start);
  const shape = new BoxGeometry(width, axis.length(), width);
  shape.applyQuaternion(
    new Object3D().quaternion.setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize()),
  );
  shape.translate(...start.lerp(end, 0.5).toArray());
  parts.add(slot, shape);
}

function rails(parts: Parts, x0: number, z0: number, x1: number, z1: number, y: number): void {
  const posts = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 1.8));
  for (let n = 0; n < posts; n++) {
    const x = x0 + ((x1 - x0) * n) / posts;
    const z = z0 + ((z1 - z0) * n) / posts;
    parts.block("steel", [0.15, 0.07, 0.15], [x, y + 0.035, z], 0);
    tube(parts, "safety", [x, y, z], [x, y + 1.05, z], 0.033);
  }
  for (const height of [0.52, 1.05])
    tube(parts, "safety", [x0, y + height, z0], [x1, y + height, z1], 0.032);
}

// +Z is bow, with the main deck at +7 m above the design waterline.
const stations = [
  [-68, 10.1],
  [-66, 13.1],
  [-62, 15.8],
  [-56, 17.2],
  [-48, 17.5],
  [-35, 17.5],
  [-23, 17.5],
  [-10, 17.5],
  [-2, 17.5],
  [4, 17.5],
  [12, 17.5],
  [20, 17.5],
  [29, 17.5],
  [33.9, 17.4],
  [39.1, 16.9],
  [44, 15.8],
  [50, 13.8],
  [55, 11.3],
  [60, 7.8],
  [64, 4.6],
  [67, 1.8],
  [68, 0.36],
] as const;

function hullRailAndSeams(
  parts: Parts,
  before: (typeof stations)[number],
  after: (typeof stations)[number],
): void {
  for (const side of [-1, 1]) {
    const [x, , z] = [side * before[1], deckHeight, before[0]];
    const [nextX, , nextZ] = [side * after[1], deckHeight, after[0]];
    rails(parts, x * 0.98, z, nextX * 0.98, nextZ, deckHeight);
    if (before[0] < 37)
      beam(parts, "seam", [x * 1.001, 1.65, z], [nextX * 1.001, 1.65, nextZ], 0.06);
    if (before[0] >= -60 && before[0] <= 37) {
      beam(parts, "seam", [x * 1.001, 0.85, z], [x * 1.001, 2.66, z], 0.055);
      if (!(side === 1 && [-10, -2, 12, 20].includes(z)))
        beam(parts, "seam", [x * 1.001, 2.75, z], [x * 1.001, 6.83, z], 0.055);
    }
  }
}

function hull(palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  const rings = [
    [-4.6, 0.62],
    [-2.7, 0.88],
    [1.65, 0.975],
    [2.7, 1],
    [6.85, 1],
    [7, 1],
  ] as const;
  const sides: Record<"hull" | "antifouling" | "deck", { positions: number[]; uv: number[] }> = {
    hull: { positions: [], uv: [] },
    antifouling: { positions: [], uv: [] },
    deck: { positions: [], uv: [] },
  };
  const quad = (slot: keyof typeof sides, a: XYZ, b: XYZ, c: XYZ, d: XYZ, planar = false) => {
    const target = sides[slot];
    for (const point of [a, b, c, a, c, d]) {
      target.positions.push(...point);
      target.uv.push((planar ? point[0] : point[1]) / 3.3, point[2] / 3.3);
    }
  };
  const at = (station: (typeof stations)[number], ring: number, side: number): XYZ => {
    const [z, width] = station;
    const [y, beam] = rings[ring] as (typeof rings)[number];
    return [side * width * beam, y, z - Math.max(0, z - 38) * Math.max(0, 4 - y) * 0.049];
  };
  for (const [n, after] of stations.slice(1).entries()) {
    const before = stations[n] as (typeof stations)[number];
    const aftStarboard = at(before, 5, 1);
    const forwardStarboard = at(after, 5, 1);
    if (before[0] === 33.9) {
      // Opening for the starboard companionway to the lower passage.
      aftStarboard[0] = forwardStarboard[0] = 13.72;
    }
    quad("deck", at(before, 5, -1), at(after, 5, -1), forwardStarboard, aftStarboard, true);
    quad(
      "antifouling",
      at(after, 0, -1),
      at(before, 0, -1),
      at(before, 0, 1),
      at(after, 0, 1),
      true,
    );
    for (let ring = 1; ring < rings.length; ring++) {
      for (const side of [-1, 1]) {
        if (side === 1 && ring === 4 && [-10, 12].includes(before[0])) continue;
        const points = [
          at(before, ring - 1, side),
          at(before, ring, side),
          at(after, ring, side),
          at(after, ring - 1, side),
        ] as const;
        const slot = ring <= 2 ? "antifouling" : "hull";
        if (side === 1) quad(slot, ...points);
        else quad(slot, points[3], points[2], points[1], points[0]);
      }
    }
    hullRailAndSeams(parts, before, after);
  }
  for (let ring = 1; ring < rings.length; ring++) {
    const stern = stations[0];
    const bow = stations[stations.length - 1] as (typeof stations)[number];
    const slot = ring <= 2 ? "antifouling" : "hull";
    quad(
      slot,
      at(stern, ring - 1, -1),
      at(stern, ring, -1),
      at(stern, ring, 1),
      at(stern, ring - 1, 1),
      true,
    );
    quad(
      slot,
      at(bow, ring - 1, 1),
      at(bow, ring, 1),
      at(bow, ring, -1),
      at(bow, ring - 1, -1),
      true,
    );
  }
  for (const [slot, { positions, uv }] of Object.entries(sides)) {
    const shape = new BufferGeometry()
      .setAttribute("position", new Float32BufferAttribute(positions, 3))
      .setAttribute("uv", new Float32BufferAttribute(uv, 2));
    shape.computeVertexNormals();
    parts.add(slot as keyof typeof sides, shape);
  }
  for (const side of [-1, 1]) {
    const hawse = new TorusGeometry(0.56, 0.13, 8, 16);
    hawse.rotateY(side * 0.69);
    hawse.translate(side * 2.34, 4.82, 66.1);
    parts.add("steel", hawse);
    for (let link = 0; link < 14; link++) {
      const shape = new TorusGeometry(0.21, 0.071, 6, 10);
      shape.scale(0.76, 1.26, 1);
      shape.rotateY(side * 0.71 + ((link % 2) * Math.PI) / 2);
      shape.translate(side * (2.34 + link * 0.07), 4.75 - link * 0.37, 66.18 + link * 0.16);
      parts.add("steel", shape);
    }
  }
  const group = parts.finish("hull", palette);
  anchor(group, "waterline-origin", [0, 0, 0]);
  anchor(group, "foredeck-mount", [0, deckHeight, 51]);
  anchor(group, "bridge-mount", [0, deckHeight, bridgeZ]);
  anchor(group, "crane-mount", [-11.7, deckHeight, 16]);
  anchor(group, "deck-origin", [0, deckHeight, 0]);
  return group;
}

function foredeck(palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  tube(parts, "cream", [0, 0, 7.2], [0, 13.4, 7.2], 0.52, 0.17);
  for (const x of [-3.1, 3.1]) beam(parts, "steel", [x, 0.1, 7.1], [0, 8.6, 7.2], 0.075);
  for (const y of [4.9, 8.5, 11.2]) {
    parts.block("steel", [2.2, 0.16, 1.7], [0, y, 7.2], 0);
    rails(parts, -1.05, 7.97, 1.05, 7.97, y);
    parts.block("lamp", [0.46, 0.19, 0.17], [0, y - 0.16, 7.91], 0);
  }
  tube(parts, "steel", [0, 12.5, 7.2], [0, 15.2, 7.2], 0.065);
  parts.block("beacon", [0.18, 0.26, 0.18], [0, 14.0, 7.2], 0);
  for (const x of [-6, -3, 3, 6]) {
    tube(parts, "steel", [x, 0, 4.1], [x, 0.75, 4.1], 0.42, 0.36);
    tube(parts, "safety", [x, 0.74, 4.1], [x, 0.84, 4.1], 0.45);
  }
  const group = parts.finish("foredeck-mast-and-bollards", palette);
  const winch = new StaticKitMesh<Finish>();
  for (const x of [-2.7, 2.7]) {
    winch.block("deck", [1.05, 1.35, 2.5], [x, 0.675, 0], 0.06);
    tube(winch, "steel", [x - 0.1, 1.31, 0], [x + 0.1, 1.31, 0], 1.12);
  }
  tube(winch, "rubber", [-2.7, 1.31, 0], [2.7, 1.31, 0], 0.82);
  for (let x = -2.5; x <= 2.5; x += 0.17)
    tube(winch, "steel", [x, 1.31, 0], [x + 0.07, 1.31, 0], 0.87);
  group.add(winch.finish("anchor-winch", palette));
  anchor(group, "mast-tip", [0, 15.2, 7.2]);
  anchor(group, "winch-axle", [0, 1.31, 0], Math.PI / 2);
  return group;
}

function gratings(parts: Parts, width: number, length: number, y: number): void {
  for (let s = -length / 2 + 0.045; s < length / 2; s += 0.11)
    parts.block("steel", [width, 0.06, 0.05], [0, y - 0.03, s], 0);
  for (let x = -width / 2; x <= width / 2; x += 0.24)
    parts.block("steel", [0.034, 0.055, length], [x, y - 0.055, 0], 0);
}

function catwalk(palette: Palette, length = 10): Group {
  const parts = new StaticKitMesh<Finish>();
  gratings(parts, 2.3, length, 0);
  for (const x of [-1.15, 1.15]) {
    parts.block("seam", [0.11, 0.17, length], [x, -0.085, 0], 0);
    rails(parts, x, -length / 2, x, length / 2, 0);
  }
  parts.block("lamp", [0.35, 0.13, 0.16], [1.02, -0.17, 0], 0);
  const group = parts.finish("catwalk", palette);
  anchor(group, "snap-front", [0, 0, length / 2]);
  anchor(group, "snap-back", [0, 0, -length / 2], Math.PI);
  return group;
}

function stairs(palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  const run = 5.2;
  const rise = 2.75;
  for (let n = 0; n < 14; n++) {
    const z = run / 2 - ((n + 0.5) * run) / 14;
    const y = ((n + 1) * rise) / 14;
    parts.block("steel", [1.72, 0.11, run / 14 - 0.021], [0, y - 0.055, z], 0);
    parts.block("safety", [1.72, 0.035, 0.075], [0, y - 0.019, z + 0.134], 0);
  }
  for (const x of [-0.87, 0.87]) {
    beam(parts, "seam", [x, -0.15, run / 2], [x, rise - 0.15, -run / 2], 0.15);
    for (const y of [0.55, 1.03])
      tube(parts, "safety", [x, y, run / 2], [x, y + rise, -run / 2], 0.032);
    for (let n = 0; n <= 4; n++)
      tube(
        parts,
        "safety",
        [x, (n * rise) / 4, run / 2 - (n * run) / 4],
        [x, 1.03 + (n * rise) / 4, run / 2 - (n * run) / 4],
        0.032,
      );
  }
  const group = parts.finish("companionway", palette);
  anchor(group, "lower-landing", [0, 0, 2.6]);
  anchor(group, "upper-landing", [0, rise, -2.6], Math.PI);
  return group;
}

function deckBay(palette: Palette, length = 12): Group {
  const parts = new StaticKitMesh<Finish>();
  parts.block("deck", [12, 0.18, length], [0, -0.09, 0], 0);
  for (const x of [-5.72, 5.72]) {
    for (let z = -length / 2 + 0.3; z < length / 2 - 0.2; z += 0.8)
      parts.block("safety", [0.09, 0.014, 0.38], [x, 0.012, z], 0);
    for (const z of [-length / 2 + 0.19, length / 2 - 0.19])
      parts.block("steel", [0.2, 0.03, 0.2], [x, 0.012, z], 0);
  }
  const group = parts.finish("container-deck-bay", palette);
  anchor(group, "snap-front", [0, 0, length / 2]);
  anchor(group, "snap-back", [0, 0, -length / 2], Math.PI);
  anchor(group, "snap-port", [-6, 0, 0], -Math.PI / 2);
  anchor(group, "snap-starboard", [6, 0, 0], Math.PI / 2);
  return group;
}

function crane(palette: Palette, angle: number): Group {
  const plinth = new StaticKitMesh<Finish>();
  plinth.block("seam", [5.3, 0.5, 5.2], [0, 0.25, 0], 0.07);
  tube(plinth, "steel", [0, 0.5, 0], [0, 1.0, 0], 2.08);
  const group = plinth.finish("crane-base", palette);
  const tower = new StaticKitMesh<Finish>();
  tower.block("safety", [3.5, 8.6, 3.5], [0, 4.3, 0], 0.075);
  for (const x of [-1.78, 1.78]) {
    for (const z of [-1.78, 1.78]) beam(tower, "seam", [x, 0, z], [x, 8.6, z], 0.14);
  }
  for (let y = 1; y <= 8; y += 1.35) tower.block("steel", [0.08, 0.11, 3.6], [1.82, y, 0], 0);
  for (let y = 0.68; y < 8.5; y += 0.35)
    tube(tower, "safety", [-0.36, y, -1.92], [0.36, y, -1.92], 0.028);
  for (const x of [-0.37, 0.37]) tube(tower, "steel", [x, 0.55, -1.92], [x, 9.05, -1.92], 0.038);
  tower.block("steel", [5.1, 0.17, 4.4], [0.4, 7.72, 0], 0);
  rails(tower, -2.1, -2.12, 2.9, -2.12, 7.8);
  rails(tower, 2.9, -2.12, 2.9, 2.12, 7.8);
  tower.block("safety", [1.8, 2.0, 2.14], [1.85, 8.78, 1.22], 0.06);
  tower.block("glass", [1.54, 0.88, 0.07], [1.85, 9.05, 2.32], 0.022);
  tower.block("lamp", [0.63, 0.2, 0.24], [2.55, 7.44, 2.1], 0);
  beam(tower, "steel", [0, 8.1, -1.0], [0, 12.8, -1.9], 0.34);
  const turret = tower.finish("crane-slew", palette);
  turret.position.y = 1;
  group.add(turret);
  const boomParts = new StaticKitMesh<Finish>();
  const length = 18.5;
  for (const x of [-0.8, 0.8]) {
    beam(boomParts, "safety", [x, 0, 0], [x * 0.36, 0, length], 0.26);
    beam(boomParts, "safety", [x, -1.55, 0], [x * 0.36, -0.24, length], 0.23);
    for (let bay = 0; bay < 9; bay++) {
      const p = bay / 9;
      const q = (bay + 1) / 9;
      beam(
        boomParts,
        "safety",
        [x * (1 - 0.64 * p), -1.55 + 1.31 * p, length * p],
        [x * (1 - 0.64 * q), 0, length * q],
        0.16,
      );
      if (x > 0)
        beam(
          boomParts,
          "seam",
          [-x * (1 - 0.64 * p), 0, length * p],
          [x * (1 - 0.64 * q), 0, length * q],
          0.12,
        );
    }
  }
  tube(boomParts, "steel", [-0.44, 0, length], [0.44, 0, length], 0.48);
  const boom = boomParts.finish("crane-boom-pivot", palette);
  boom.position.set(0, 8.8, 0.7);
  boom.rotation.x = (-angle * Math.PI) / 180;
  turret.add(boom);
  anchor(boom, "boom-tip", [0, 0, length]);
  const tip = new Vector3(0, 0, length).applyEuler(boom.rotation).add(boom.position);
  const line = new StaticKitMesh<Finish>();
  for (const x of [-0.21, 0.21]) {
    tube(line, "seam", [x, 12.8, -1.9], [x, tip.y, tip.z], 0.028);
    tube(line, "seam", [x, tip.y, tip.z], [x, 5.1, tip.z], 0.021);
  }
  turret.add(line.finish("crane-rigging", palette));
  const hook = new StaticKitMesh<Finish>();
  hook.block("safety", [0.71, 0.55, 0.48], [0, 0, 0], 0.07);
  beam(hook, "steel", [0, 0, 0], [0, -0.72, 0], 0.13);
  beam(hook, "steel", [0, -0.72, 0], [0.29, -0.65, 0], 0.13);
  const hookGroup = hook.finish("crane-hook", palette);
  hookGroup.position.set(0, 4.84, tip.z);
  anchor(hookGroup, "load-hook", [0.24, -0.68, 0]);
  turret.add(hookGroup);
  return group;
}

function fixture(parts: Parts, x: number, y: number, z: number): void {
  parts.block("seam", [1.1, 0.1, 0.31], [x, y + 0.045, z], 0);
  parts.block("lamp", [0.92, 0.07, 0.19], [x, y, z], 0);
}

function bridgeTiers(parts: Parts): void {
  for (const [width, depth, bottom, height, z] of [
    [27, 28, 0, 4.1, -0.7],
    [24, 23, 4.1, 3.0, -1.5],
    [21, 18, 7.1, 2.9, -2.5],
  ] as const) {
    parts.block("cream", [width, height, depth], [0, bottom + height / 2, z], 0.11);
    parts.block("deck", [width + 0.55, 0.18, depth + 0.45], [0, bottom + height, z], 0);
    rails(
      parts,
      -width / 2,
      z + depth / 2 + 0.11,
      width / 2,
      z + depth / 2 + 0.11,
      bottom + height + 0.09,
    );
    for (const x of [-width / 2 + 0.2, width / 2 - 0.2])
      rails(parts, x, z - depth / 2, x, z + depth / 2, bottom + height + 0.09);
    for (let x = -width / 2 + 1.3; x < width / 2 - 0.7; x += 2.1) {
      parts.block(
        "steel",
        [0.62, 0.49, 0.1],
        [x, bottom + height - 0.93, z + depth / 2 + 0.046],
        0.035,
      );
      parts.block(
        "glass",
        [0.47, 0.34, 0.079],
        [x, bottom + height - 0.93, z + depth / 2 + 0.092],
        0.021,
      );
      if (Math.round(x) % 3 === 0) fixture(parts, x, bottom + height - 0.31, z + depth / 2 + 0.35);
    }
    for (const side of [-1, 1]) {
      for (let nz = -depth / 2 + 1.2; nz < depth / 2 - 0.6; nz += 2.7) {
        parts.block(
          "steel",
          [0.12, 0.49, 0.66],
          [side * (width / 2 + 0.04), bottom + height - 0.93, z + nz],
          0.035,
        );
        parts.block(
          "glass",
          [0.08, 0.33, 0.48],
          [side * (width / 2 + 0.09), bottom + height - 0.93, z + nz],
          0.019,
        );
      }
    }
  }
}

function bridge(palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  bridgeTiers(parts);
  // Panoramic pilothouse with real window openings, sill, roof, mullions and separate consoles.
  const y = 10.15;
  parts.block("deck", [24.5, 0.25, 11.7], [0, y, 0.7], 0.045);
  parts.block("cream", [22.9, 0.25, 10.8], [0, y + 3.09, 0.7], 0.065);
  parts.block("cream", [22.1, 0.86, 0.29], [0, y + 0.5, 5.85], 0.035);
  parts.block("cream", [22.1, 0.38, 0.3], [0, y + 2.88, 5.85], 0);
  for (const x of [-11, 11]) {
    parts.block("cream", [0.29, 0.86, 10.25], [x, y + 0.5, 0.7], 0);
    parts.block("cream", [0.32, 0.38, 10.25], [x, y + 2.88, 0.7], 0);
    for (const z of [-3.6, -1.2, 1.2, 3.6, 5.8])
      beam(parts, "steel", [x, y + 0.85, z], [x, y + 2.79, z - 0.25], 0.12);
  }
  for (let x = -10.9; x < 11; x += 1.98)
    beam(parts, "steel", [x, y + 0.82, 5.93], [x, y + 2.81, 5.2], 0.135);
  parts.block("cream", [22, 2.69, 0.3], [0, y + 1.48, -4.5], 0);
  for (let x = -9.2; x <= 9.2; x += 2.3) {
    parts.block("seam", [2.12, 0.78, 0.89], [x, y + 0.49, 4.39], 0.055);
    parts.block("steel", [2.18, 0.15, 0.98], [x, y + 0.93, 4.35], 0.025);
    parts.block("glass", [0.58, 0.032, 0.47], [x - 0.23, y + 1.017, 4.43], 0);
    parts.block("lamp", [0.24, 0.03, 0.1], [x + 0.41, y + 1.02, 4.22], 0);
  }
  for (const x of [-6.6, 0, 6.6]) {
    tube(parts, "steel", [x, y + 0.16, 2.7], [x, y + 0.61, 2.7], 0.13);
    parts.block("rubber", [0.57, 0.12, 0.55], [x, y + 0.65, 2.7], 0.05);
    parts.block("rubber", [0.57, 0.53, 0.12], [x, y + 0.86, 2.46], 0.05);
    fixture(parts, x, y + 2.93, 2.16);
  }
  const cabin = parts.finish("bridge-superstructure", palette);
  const panes = new StaticKitMesh<Finish>();
  // Glass is left translucent so the instruments read from the deck and the conning view reads from inside.
  const windows = palette.glass.clone();
  windows.name = "bridge-glazing";
  windows.transparent = true;
  windows.opacity = 0.17;
  windows.roughness = 0.28;
  windows.depthWrite = false;
  const front = new BoxGeometry(21.9, 1.98, 0.032);
  front.rotateX(-0.351);
  front.translate(0, y + 1.79, 5.57);
  panes.add("glass", front);
  for (const x of [-11, 11]) panes.block("glass", [0.032, 1.93, 9.96], [x, y + 1.79, 0.62], 0);
  cabin.add(panes.finish("bridge-panoramic-glazing", { ...palette, glass: windows }));

  const roof = new StaticKitMesh<Finish>();
  roof.block("red", [5.3, 7.8, 5.1], [5.7, 16.1, -8.7], 0.12);
  roof.block("seam", [5.5, 2.6, 5.3], [5.7, 19.9, -8.7], 0.11);
  for (const x of [4.35, 7.05]) tube(roof, "seam", [x, 20.3, -8.7], [x, 21.95, -8.94], 0.63);
  tube(roof, "cream", [-3.2, 13.35, -2], [-3.2, 22.7, -2], 0.56, 0.09);
  for (const height of [16.3, 19.4, 21.65]) {
    beam(roof, "cream", [-5.9, height, -2], [-0.52, height, -2], 0.095);
    tube(roof, "steel", [-5.05, height, -2], [-5.05, height + 1.78, -2], 0.032);
    tube(roof, "steel", [-1.35, height, -2], [-1.35, height + 1.78, -2], 0.032);
  }
  roof.block("beacon", [0.23, 0.25, 0.23], [-3.2, 22.75, -2], 0);
  roof.block("beacon", [0.18, 0.24, 0.18], [9.1, 13.35, 4.82], 0);
  roof.block("beacon", [0.18, 0.24, 0.18], [-9.1, 13.35, 4.82], 0);
  tube(roof, "cream", [5.7, 13.28, 2.0], [5.7, 14.65, 2.0], 0.66, 0.37);
  rails(roof, -10.6, 5.5, 10.6, 5.5, 13.37);
  cabin.add(roof.finish("funnel-and-mast", palette));
  anchor(cabin, "conning-position", [0, y + 1.7, 2.0]);
  anchor(cabin, "funnel-outlet", [5.7, 21.92, -8.8]);
  anchor(cabin, "navigation-beacon", [-3.2, 22.75, -2]);
  anchor(cabin, "entry", [-10.5, 0, 13.45]);
  return cabin;
}

function crate(palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  parts.block("timber", [1.14, 1.07, 1.14], [0, 0.535, 0], 0.02);
  for (const side of [-1, 1]) {
    for (const x of [-0.515, 0.515]) {
      parts.block("timber", [0.1, 1.14, 0.12], [x, 0.57, side * 0.56], 0);
      parts.block("timber", [0.12, 1.14, 0.1], [side * 0.56, 0.57, x], 0);
    }
    beam(parts, "timber", [-0.49, 0.12, side * 0.59], [0.49, 1.01, side * 0.59], 0.11);
    beam(parts, "timber", [side * 0.59, 0.12, 0.49], [side * 0.59, 1.01, -0.49], 0.11);
    for (const y of [0.11, 1.025]) {
      parts.block("timber", [1.14, 0.105, 0.11], [0, y, side * 0.57], 0);
      parts.block("timber", [0.11, 0.105, 1.14], [side * 0.57, y, 0], 0);
    }
  }
  const group = parts.finish("braced-crate", palette);
  anchor(group, "stack-top", [0, 1.14, 0]);
  return group;
}

function barrels(palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  for (const [x, z, slot] of [
    [-0.39, -0.36, "hull"],
    [0.39, -0.36, "steel"],
    [0, 0.41, "red"],
  ] as const) {
    tube(parts, slot, [x, 0, z], [x, 0.94, z], 0.31);
    for (const y of [0, 0.26, 0.68, 0.915])
      tube(parts, "steel", [x, y, z], [x, y + 0.034, z], 0.326);
    tube(parts, "seam", [x + 0.1, 0.94, z], [x + 0.1, 0.96, z], 0.054);
  }
  return parts.finish("steel-drums", palette);
}

function deckMark(palette: Palette, mark: "A" | "B"): Group {
  const parts = new StaticKitMesh<Finish>();
  tube(parts, "red", [0, 0.008, 0], [0, 0.023, 0], 3.5);
  for (let n = 0; n < 24; n += 2) {
    const angle = (n * Math.PI) / 12;
    const end = angle + 0.19;
    beam(
      parts,
      "stencil",
      [3.38 * Math.cos(angle), 0.035, 3.38 * Math.sin(angle)],
      [3.38 * Math.cos(end), 0.035, 3.38 * Math.sin(end)],
      0.085,
    );
  }
  const strokes =
    mark === "A"
      ? [
          [-1.15, 1.15, 0, -1.36],
          [0, -1.36, 1.15, 1.15],
          [-0.62, 0.27, 0.62, 0.27],
        ]
      : [
          [-0.85, 1.15, -0.85, -1.23],
          [-0.85, -1.23, 0.53, -1.23],
          [0.53, -1.23, 0.99, -0.63],
          [0.99, -0.63, 0.45, -0.04],
          [-0.85, -0.04, 0.45, -0.04],
          [0.45, -0.04, 1.08, 0.54],
          [1.08, 0.54, 0.6, 1.15],
          [0.6, 1.15, -0.85, 1.15],
        ];
  for (const [x, z, x1, z1] of strokes as [number, number, number, number][])
    beam(parts, "stencil", [x, 0.05, z], [x1, 0.05, z1], 0.26);
  const group = parts.finish(`deck-mark-${mark}`, palette);
  // Letter strokes are thin paint above the disc.
  const stencil = group.children.find((part) => part.name === "stencil");
  if (stencil) {
    stencil.scale.y = 0.11;
    stencil.position.y = 0.032;
  }
  anchor(group, "mark-center", [0, 0, 0]);
  return group;
}

function hold(palette: Palette, open: boolean): Group {
  const parts = new StaticKitMesh<Finish>();
  parts.block("deck", [12, 0.25, 8], [0, -0.125, 0], 0);
  parts.block("steel", [12, 0.25, 8], [0, 4.06, 0], 0);
  parts.block("cream", [0.2, 4, 8], [-5.9, 2, 0], 0);
  const entryX = 3.23;
  for (const z of [-3.9, 3.9]) {
    parts.block("cream", [7.68, 4, 0.2], [-2.16, 2, z], 0);
    parts.block("cream", [1.22, 4, 0.2], [5.39, 2, z], 0);
    parts.block("steel", [3.1, 0.35, 0.2], [entryX, 3.825, z], 0);
    for (const offset of [-1.55, 1.55]) {
      parts.block("safety", [0.135, 3.66, 0.27], [entryX + offset, 1.83, z], 0);
      if (!open) parts.block("hull", [1.54, 3.62, 0.13], [entryX + offset / 2, 1.81, z], 0.01);
    }
  }
  for (const z of [-3.5, -1.75, 0, 1.75, 3.5]) {
    parts.block("steel", [12, 0.2, 0.22], [0, 3.85, z], 0);
    parts.block("steel", [0.26, 4, 0.16], [-5.72, 2, z], 0);
  }
  for (const z of [-3.82, 3.82]) parts.block("steel", [0.26, 4, 0.28], [5.83, 2, z], 0);
  for (const x of [-5.42, 5.43])
    for (let z = -3.55; z < 3.6; z += 0.57)
      parts.block("safety", [0.12, 0.015, 0.37], [x, 0.015, z], 0);
  for (const [x, z] of [
    [-2.5, -1.8],
    [2.5, 1.8],
    [4.65, -1.1],
    [-4.6, 1.8],
  ] as const)
    fixture(parts, x, 3.7, z);
  const group = parts.finish("cargo-hold", palette);
  const load = crate(palette);
  for (const [x, z] of [
    [-4.2, -2.5],
    [-4.22, -1.15],
    [0.5, 1.5],
    [-0.7, 2.8],
    [4.95, 2.8],
  ] as const)
    seat(group, load, [x, 0, z]);
  seat(group, load, [-4.22, 1.14, -1.15]);
  seat(group, barrels(palette), [-4.5, 0, 2.45]);
  anchor(group, "hold-side-opening", [6, 0, 0], Math.PI / 2);
  anchor(group, "snap-front", [entryX, 0, 4]);
  anchor(group, "snap-back", [entryX, 0, -4], Math.PI);
  return group;
}

function corridor(palette: Palette, length = 12): Group {
  const parts = new StaticKitMesh<Finish>();
  parts.block("deck", [3.1, 0.22, length], [0, -0.11, 0], 0);
  parts.block("steel", [3.1, 0.17, length], [0, 2.985, 0], 0);
  for (const x of [-1.55, 1.55]) {
    parts.block("cream", [0.17, 2.98, length], [x, 1.49, 0], 0);
    parts.block("seam", [0.1, 0.27, length], [x * 0.91, 0.135, 0], 0);
    for (let z = -length / 2 + 0.3; z < length / 2; z += 1.8) {
      parts.block("steel", [0.19, 2.98, 0.16], [x * 0.92, 1.49, z], 0);
      parts.block("safety", [0.065, 0.015, 0.58], [x * 0.7, 0.015, z + 0.19], 0);
    }
  }
  const serviceZ = -length * 0.25;
  parts.block("seam", [0.09, 2.17, 1.06], [1.425, 1.11, serviceZ], 0.015);
  parts.block("steel", [0.09, 1.98, 0.87], [1.379, 1.11, serviceZ], 0.015);
  parts.block("safety", [0.035, 0.11, 0.18], [1.323, 1.12, serviceZ + 0.25], 0);
  for (const [y, x, r, slot] of [
    [0.84, -1.23, 0.11, "red"],
    [1.21, -1.27, 0.074, "steel"],
    [2.62, 1.2, 0.1, "red"],
    [2.62, -1.17, 0.085, "steel"],
  ] as const) {
    tube(parts, slot, [x, y, -length / 2], [x, y, length / 2], r);
    for (let z = -length / 2 + 0.7; z < length / 2; z += 2.45)
      tube(parts, "steel", [x, y, z - 0.045], [x, y, z + 0.045], r + 0.031);
  }
  tube(parts, "red", [-1.23, 0.84, length * 0.27], [-1.23, 2.89, length * 0.27], 0.13);
  for (let z = -length / 2 + 1.8; z < length / 2 - 0.6; z += 3.4) fixture(parts, 0, 2.81, z);
  const group = parts.finish("engine-room-corridor", palette);
  anchor(group, "snap-front", [0, 0, length / 2]);
  anchor(group, "snap-back", [0, 0, -length / 2], Math.PI);
  return group;
}

function assembly(
  palette: Palette,
  seed: number,
  loadContainer: (accent: string, open?: boolean) => Group,
): Group {
  const group = new Group();
  seat(group, hull(palette), [0, 0, 0]);
  seat(group, bridge(palette), [0, deckHeight, bridgeZ]);
  seat(group, foredeck(palette), [0, deckHeight, 51]);
  seat(group, crane(palette, 32), [-11.7, deckHeight, 16], 1.66);
  seat(group, deckMark(palette, "A"), [3.1, deckHeight, -26], Math.PI / 2);
  seat(group, deckMark(palette, "B"), [-4.8, deckHeight, 16], Math.PI / 2);
  const cargo = hold(palette, true);
  for (const z of [-6, 16]) seat(group, cargo, [11.47, lowerDeck, z]);
  const passage = corridor(palette);
  for (const z of [-36, -24]) seat(group, passage, [14.7, lowerDeck, z]);
  seat(group, corridor(palette, 8), [14.7, lowerDeck, -14]);
  seat(group, corridor(palette, 14), [14.7, lowerDeck, 5]);
  seat(group, corridor(palette, 7.9), [14.7, lowerDeck, 29.95]);
  seat(group, corridor(palette, 6), [14.7, lowerDeck, 23]);
  const walkway = catwalk(palette);
  const companionway = stairs(palette);
  const dressing = new StaticKitMesh<Finish>();
  for (const z of [-29, -19, -9, 1, 11, 21, 31]) {
    seat(group, walkway, [-15.0, 9.75, z]);
    for (const x of [-15.7, -13.7]) {
      beam(dressing, "steel", [x, 7.01, z - 3.55], [x, 9.75, z - 3.55], 0.17);
      beam(dressing, "steel", [x, 7.01, z + 3.55], [x, 9.75, z - 3.55], 0.13);
    }
  }
  for (const z of [-21, -11, -1, 9, 19, 29]) seat(group, walkway, [14.77, 9.75, z]);
  seat(group, companionway, [-15.0, deckHeight, 38.6]);
  seat(group, companionway, [-15.0, deckHeight, -36.6], Math.PI);
  seat(group, companionway, [14.77, deckHeight, 36.6]);
  seat(group, companionway, [14.77, deckHeight, -28.6], Math.PI);
  seat(group, companionway, [-11.2, deckHeight, -32.1], 0).scale.y = 4.1 / 2.75;
  seat(group, companionway, [11.2, deckHeight, -32.1], 0).scale.y = 4.1 / 2.75;
  seat(group, companionway, [14.7, lowerDeck, 36.5], Math.PI).scale.y =
    (deckHeight - lowerDeck) / 2.75;
  // A cutout next to the lower stair is provided by the open deck edge. The lower route remains inside the beam.
  const colors = ["#9d4e3b", "#4d657e", "#4b6557", "#7b7665", "#854638"];
  const containers = colors.map((color) => loadContainer(color));
  // Adjoining rows shape the loading aisles. Their gaps align at the center and both marked pads.
  const slots = [
    [-10.3, 32.4, 1, true],
    [-10.3, 24.1, 0, true],
    [-10.3, 7.2, 2, true],
    [-10.3, -7.2, 4, true],
    [-10.3, -15.5, 1, false],
    [-6.15, 33.0, 4, true],
    [-6.15, 6.1, 4, false],
    [-6.15, -2.2, 1, true],
    [-6.15, -10.5, 0, true],
    [-6.15, -18.8, 2, false],
    [-1.1, 30.4, 2, false],
    [-1.1, 5.8, 2, true],
    [-1.1, -3.3, 1, true],
    [-1.1, -11.6, 1, true],
    [3.1, 31.3, 0, true],
    [3.1, 11.2, 4, true],
    [3.1, 2.9, 2, false],
    [3.1, -5.4, 3, true],
    [3.1, -13.7, 0, false],
    [7.5, 34, 1, false],
    [7.5, 25.7, 0, true],
    [7.5, 17.4, 3, true],
    [7.5, 9.1, 2, true],
    [7.5, -4.6, 4, true],
    [7.5, -12.9, 1, false],
    [7.5, -21.2, 2, true],
    [10.85, 31.8, 1, true],
    [10.85, 23.5, 4, true],
    [10.85, 15.2, 1, true],
    [10.85, 6.9, 2, false],
    [10.85, -6.8, 0, true],
    [10.85, -15.1, 2, true],
    [0.9, 22.8, 1, false, Math.PI / 2],
  ] as const;
  for (const [x, z, color, stacked, yaw = 0] of slots) {
    const length = yaw ? 1 : 1.29;
    const lower = containers[color];
    const upper = containers[(color + 2) % colors.length];
    if (!lower || !upper) throw new Error("Cargo layout has an invalid paint index");
    seat(group, lower, [x, deckHeight, z], yaw).scale.z = length;
    if (stacked) seat(group, upper, [x, deckHeight + 2.65, z], yaw + Math.PI).scale.z = length;
  }
  const box = crate(palette);
  const drum = barrels(palette);
  const crates = [
    [-7, -29],
    [-7, -24],
    [9, -27],
    [8.3, -32.5],
    [-3.72, -23],
    [0.1, -22],
    [0, -16.0],
    [-3.3, 5.5],
    [-8.5, 11.4],
    [1.3, 16.4],
    [-1.8, 17.7],
    [-6.2, 25.3],
    [6.4, 40],
    [-7.8, 41],
    [-11.8, 39.4],
  ] as const;
  for (const [i, [x, z]] of crates.entries()) {
    const yaw = ((seed + i * 17) % 37) / 80;
    seat(group, box, [x, deckHeight, z], yaw);
    if (i % 2 === 0) seat(group, box, [x + 1.25, deckHeight, z], -yaw);
    if (i % 3 === 0) seat(group, box, [x, deckHeight + 1.14, z], yaw);
    if (i % 3 === 1) seat(group, drum, [x + 1.1, deckHeight, z + 0.65], yaw);
  }
  for (let z = -31; z < 42; z += 2.2) {
    for (const x of [-11.9, 12.1])
      dressing.block("safety", [0.09, 0.012, 0.87], [x, deckHeight + 0.012, z], 0);
  }
  for (const side of [-1, 1]) {
    for (const z of [-31, -21, -11, -1, 9, 19, 29, 42, 50, 57]) {
      const x = side * Math.min(16.8, 16.8 - Math.max(0, z - 42) * 0.5);
      dressing.block("lamp", [0.22, 0.13, 0.47], [x, deckHeight + 0.66, z], 0);
      dressing.block("steel", [0.18, 0.71, 0.23], [x, deckHeight + 0.355, z], 0);
    }
    for (const z of [-61, -46, 48, 59]) {
      const x = side * (z > 54 ? 6.3 : 13.5);
      tube(dressing, "seam", [x, deckHeight, z], [x, deckHeight + 0.92, z], 0.43);
      tube(dressing, "safety", [x, deckHeight + 0.82, z], [x, deckHeight + 0.94, z], 0.45);
    }
  }
  group.add(dressing.finish("deck-fixtures-and-markings", palette));
  anchor(group, "waterline-origin", [0, 0, 0]);
  return group;
}

export async function buildCargoShip(id: Module, options: ICargoShipBuild): Promise<Group> {
  const { palette, map, normalMap } = await materials(options.accent, options.wet !== false);
  const container = (accent: string, open = false) => {
    const group = buildLogistics("container", { seed: options.seed, accent, scale: 1, open });
    for (const slot of ["accent", "lightPaint", "base"]) {
      for (const material of staticKitMaterials(group).get(slot) ?? []) {
        material.setValues({ map, normalMap, roughness: options.wet === false ? 0.68 : 0.44 });
        material.normalScale.setScalar(0.29);
      }
    }
    anchor(group, "stack-top", [0, 2.65, 0]);
    return group;
  };
  const builders: Record<Module, () => Group> = {
    scene: () => assembly(palette, options.seed, container),
    hull: () => hull(palette),
    foredeck: () => foredeck(palette),
    "deck-bay": () => deckBay(palette, options.length),
    bridge: () => bridge(palette),
    crane: () => crane(palette, options.boomAngle ?? cargoShipCraneAngle.default),
    catwalk: () => catwalk(palette, options.length),
    stairs: () => stairs(palette),
    hold: () => hold(palette, options.open !== false),
    corridor: () => corridor(palette, options.length),
    container: () => container(options.accent, options.open),
    crate: () => crate(palette),
    barrels: () => barrels(palette),
    "deck-mark": () => deckMark(palette, options.mark ?? "A"),
  };
  const group = builders[id]();
  group.name = `${cargoShipKind}-${id}`;
  group.scale.setScalar(options.scale);
  return group;
}
