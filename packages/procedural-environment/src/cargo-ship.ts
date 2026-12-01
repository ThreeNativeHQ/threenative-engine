import { readFile } from "node:fs/promises";
import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Matrix4,
  MeshStandardMaterial,
  Object3D,
  Path,
  PlaneGeometry,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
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
export const cargoShipAccent = "#e1a12b";
export const cargoShipModules = [
  { id: "scene", name: "Cargo ship at sea", category: "Scenes" },
  { id: "hull", name: "Freighter hull and weather deck", category: "Hull and deck" },
  { id: "foredeck", name: "Foredeck mast and anchor winch", category: "Hull and deck" },
  { id: "deck-bay", name: "Container deck bay", category: "Hull and deck" },
  { id: "bridge", name: "Bridge and aft superstructure", category: "Ship systems" },
  { id: "bridge-service", name: "Aft service deck and workshop", category: "Interiors" },
  { id: "bridge-operations", name: "Aft operations deck and radio room", category: "Interiors" },
  { id: "bridge-crew", name: "Aft crew deck and accommodation", category: "Interiors" },
  { id: "bridge-pilothouse", name: "Glazed wheelhouse and bridge wings", category: "Interiors" },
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
  | "tread"
  | "seam"
  | "steel"
  | "cream"
  | "hatch"
  | "safety"
  | "glass"
  | "interior-floor"
  | "red"
  | "instrument"
  | "interior-lamp"
  | "lamp"
  | "wall-lamp"
  | "beacon"
  | "starboard-beacon"
  | "timber"
  | "stencil"
  | "rubber"
  | "grime";
type Palette = Record<Finish, MeshStandardMaterial>;
type Parts = StaticKitMesh<Finish>;
type LengthModule = "catwalk" | "corridor" | "deck-bay";

export const cargoShipLengths = {
  catwalk: { min: 4, max: 16, default: 10 },
  corridor: { min: 6, max: 24, default: 12 },
  "deck-bay": { min: 8, max: 24, default: 12 },
} satisfies Record<LengthModule, { min: number; max: number; default: number }>;

export const cargoShipCraneAngle = { min: 18, max: 52, default: 32 };
export const cargoShipHatchAngle = { min: 0, max: 145, default: 112 };
export const cargoShipHatchModules = [
  "scene",
  "bridge",
  "bridge-service",
  "bridge-operations",
  "bridge-crew",
  "bridge-pilothouse",
] as const;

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
  /** Inward swing in degrees for the hinged weather doors. The service portal stays clear. */
  readonly hatchAngle?: number;
  /** Container doors or cargo bay doors. The complete ship has open holds. */
  readonly open?: boolean;
  /** Deck mark letter. */
  readonly mark?: "A" | "B";
  /** Rain-wet steel. The default is dry paint, which does not mirror the sky. */
  readonly wet?: boolean;
}

export interface ICargoShipBuild {
  readonly seed: number;
  readonly scale: number;
  readonly accent: string;
  readonly length?: number;
  readonly boomAngle?: number;
  readonly hatchAngle?: number;
  readonly open?: boolean;
  readonly mark?: "A" | "B";
  readonly wet?: boolean;
}

const deckHeight = 7;
const lowerDeck = 2.7;
const bridgeZ = -48;

async function scan(asset: string, kind: "color" | "normal" | "rough", source = "Poly Haven") {
  return staticKitTexture(
    await readFile(new URL(`../scans/${asset}-${kind}.webp`, import.meta.url)),
    kind === "color",
    `${source} ${asset} ${kind}`,
  );
}

async function materials(accent: string, wet: boolean) {
  const [
    map,
    normalMap,
    containerMap,
    containerNormalMap,
    wood,
    plate,
    plateNormal,
    plateRough,
    paint,
    paintNormal,
    tread,
    treadNormal,
    streaks,
  ] = await Promise.all([
    scan("rusty_metal_02", "color"),
    scan("rusty_metal_02", "normal"),
    scan("rusty_painted_metal", "color"),
    scan("rusty_painted_metal", "normal"),
    resolveWoodFinish("rough-wood"),
    scan("metal_plate_02", "color"),
    scan("metal_plate_02", "normal"),
    scan("metal_plate_02", "rough"),
    scan("blue_metal_plate", "color"),
    scan("blue_metal_plate", "normal"),
    scan("metal_plate", "color"),
    scan("metal_plate", "normal"),
    scan("Leaking012A", "color", "ambientCG"),
  ]);
  const bare = (name: Finish, color: number, roughness = 0.63, metalness = 0.28) =>
    new MeshStandardMaterial({ name, color, roughness, metalness });
  const metal = (name: Finish, color: number | string, roughness: number, metalness = 0.08) => {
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
    hull: metal("hull", 0x434d56, wet ? 0.5 : 0.86),
    antifouling: metal("antifouling", 0x8e3a2f, 0.78),
    deck: new MeshStandardMaterial({
      name: "deck",
      color: 0xc5ccd1,
      roughness: wet ? 0.46 : 0.84,
      metalness: 0.12,
      map: plate,
      normalMap: plateNormal,
      roughnessMap: wet ? plateRough : null,
    }),
    tread: new MeshStandardMaterial({
      name: "tread",
      color: 0xc4c7c8,
      roughness: wet ? 0.5 : 0.78,
      metalness: 0.3,
      map: tread,
      normalMap: treadNormal,
    }),
    seam: metal("seam", 0x604639, 0.92, 0.14),
    steel: metal("steel", 0x6d7675, 0.62, 0.3),
    cream: new MeshStandardMaterial({
      name: "cream",
      color: 0xe3e6df,
      roughness: 0.66,
      metalness: 0.04,
      map: paint,
      normalMap: paintNormal,
    }),
    hatch: new MeshStandardMaterial({
      name: "hatch",
      color: 0x3e464b,
      roughness: 0.64,
      metalness: 0.06,
      map: paint,
      normalMap: paintNormal,
    }),
    safety: new MeshStandardMaterial({
      name: "safety",
      color: accent,
      roughness: 0.86,
      metalness: 0.03,
      map: paint,
      normalMap: paintNormal,
    }),
    glass: bare("glass", 0x507985, 0.19, 0.37),
    "interior-floor": bare("interior-floor", 0x4f5755, 0.82, 0.08),
    red: metal("red", 0x9b4436, 0.64),
    instrument: new MeshStandardMaterial({
      name: "instrument",
      color: 0x274c68,
      roughness: 0.42,
      emissive: 0x174466,
      emissiveIntensity: 0.78,
    }),
    "interior-lamp": new MeshStandardMaterial({
      name: "interior-lamp",
      color: 0xffe7cf,
      emissive: 0xffcb97,
      emissiveIntensity: 1.65,
    }),
    lamp,
    "wall-lamp": new MeshStandardMaterial({
      name: "wall-lamp",
      color: 0xffe8ca,
      emissive: 0xffb974,
      emissiveIntensity: 3.6,
    }),
    beacon,
    "starboard-beacon": new MeshStandardMaterial({
      name: "starboard-beacon",
      color: 0x25da5c,
      emissive: 0x14d94f,
      emissiveIntensity: 2,
    }),
    timber: new MeshStandardMaterial({
      name: "timber",
      color: 0xa37e4e,
      roughness: 0.84,
      map: wood.maps?.color,
      normalMap: wood.maps?.normal,
    }),
    stencil: bare("stencil", 0xd7d3be, 0.57, 0.03),
    rubber: bare("rubber", 0x202326, 0.92, 0),
    // Rust runs down the hull sides: the texture alpha carries the streaks, the color tints them.
    grime: new MeshStandardMaterial({
      name: "grime",
      color: 0x6a3b22,
      roughness: 0.86,
      metalness: 0.1,
      map: streaks,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    }),
  };
  palette.deck.normalScale.setScalar(0.49);
  palette.tread.normalScale.setScalar(0.72);
  palette.cream.normalScale.setScalar(0.28);
  palette.hatch.normalScale.setScalar(0.29);
  palette.safety.normalScale.setScalar(0.28);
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
  const segments = Math.max(top, radius) >= 0.18 ? 48 : 10;
  const shape = new CylinderGeometry(top, radius, axis.length(), segments);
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

function rails(
  parts: Parts,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  startY: number,
  endY = startY,
): void {
  const posts = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 1.8));
  for (let n = 0; n <= posts; n++) {
    const y = startY + ((endY - startY) * n) / posts;
    const x = x0 + ((x1 - x0) * n) / posts;
    const z = z0 + ((z1 - z0) * n) / posts;
    parts.block("steel", [0.15, 0.07, 0.15], [x, y + 0.035, z], 0);
    tube(parts, "safety", [x, y, z], [x, y + 1.05, z], 0.033);
    tube(parts, "steel", [x, y + 0.06, z], [x, y + 0.16, z], 0.049);
  }
  for (const height of [0.52, 1.05])
    tube(parts, "safety", [x0, startY + height, z0], [x1, endY + height, z1], 0.032);
}

// +Z is bow, with the main deck at +7 m above the design waterline.
const baseStations = [
  [-97, 10.1],
  [-95, 13.1],
  [-90, 15.8],
  [-84, 17.2],
  [-68, 17.5],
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
  [46.5, 15.0],
  [50, 13.8],
  [55, 11.3],
  [60, 7.8],
  [64, 4.6],
  [67, 1.8],
  [68, 0.36],
] as const;
type Station = readonly [z: number, halfBeam: number];
/** The cargo section from bayStart to bayEnd repeats once ahead of itself to extend the parallel midbody. */
const cargoBay = 40;
const bayStart = -6;
const bayEnd = 34;
/** Moves a z laid out aft of the bow forward when it lies on the bow side of the inserted bay. */
const fore = (z: number) => (z >= bayEnd ? z + cargoBay : z);
/** Copies of a z in the repeated band: itself, and once more ahead of the band. */
const bay = (z: number) => (z >= bayStart && z < bayEnd ? [z, z + cargoBay] : [fore(z)]);
const stations: readonly Station[] = [
  ...baseStations.map(([z, width]): Station => [fore(z), width]),
  ...baseStations
    .filter(([z]) => z >= bayStart && z < bayEnd)
    .map(([z, width]): Station => [z + cargoBay, width]),
].sort((a, b) => a[0] - b[0]);
const stern = baseStations[0];

/** Half beam of the vertical hull side (y 2.7 to 7) at a station. */
function halfBeam(z: number): number {
  for (const [n, [z1, w1]] of stations.slice(1).entries()) {
    const [z0, w0] = stations[n] as Station;
    if (z <= z1) return w0 + ((w1 - w0) * (Math.max(z, z0) - z0)) / (z1 - z0);
  }
  return stations[stations.length - 1]?.[1] ?? 0;
}

// Painted hull letters as straight strokes on a unit-high grid: x0, y0, x1, y1.
type Stroke = readonly [number, number, number, number];
const segments: Record<string, Stroke> = {
  a: [0, 1, 0.5, 1],
  b: [0.5, 1, 0.5, 0.5],
  c: [0.5, 0.5, 0.5, 0],
  d: [0, 0, 0.5, 0],
  e: [0, 0.5, 0, 0],
  f: [0, 1, 0, 0.5],
  g: [0, 0.5, 0.5, 0.5],
};
const digits = [
  "abcdef",
  "bc",
  "abdeg",
  "abcdg",
  "bcfg",
  "acdfg",
  "acdefg",
  "abc",
  "abcdefg",
  "abcdfg",
];
const glyphs: Record<string, readonly Stroke[]> = {
  A: [
    [0, 0, 0.35, 1],
    [0.35, 1, 0.7, 0],
    [0.15, 0.36, 0.55, 0.36],
  ],
  E: [
    [0, 0, 0, 1],
    [0, 1, 0.58, 1],
    [0, 0.5, 0.5, 0.5],
    [0, 0, 0.58, 0],
  ],
  I: [[0, 0, 0, 1]],
  K: [
    [0, 0, 0, 1],
    [0, 0.42, 0.62, 1],
    [0.22, 0.62, 0.66, 0],
  ],
  L: [
    [0, 1, 0, 0],
    [0, 0, 0.56, 0],
  ],
  M: [
    [0, 0, 0, 1],
    [0, 1, 0.4, 0.36],
    [0.4, 0.36, 0.8, 1],
    [0.8, 1, 0.8, 0],
  ],
  N: [
    [0, 0, 0, 1],
    [0, 1, 0.66, 0],
    [0.66, 0, 0.66, 1],
  ],
  T: [
    [0, 1, 0.7, 1],
    [0.35, 1, 0.35, 0],
  ],
  V: [
    [0, 1, 0.35, 0],
    [0.35, 0, 0.7, 1],
  ],
  ...Object.fromEntries(
    digits.map((on, n) => [String(n), [...on].map((id) => segments[id] as Stroke)]),
  ),
};

/** A surface point and the reading direction at an offset in metres from the text center. */
type Surface = (offset: number) => readonly [Vector3, Vector3];

/** Paints `text` centered on a surface, `height` metres tall, one tangent plane per glyph. */
function lettering(parts: Parts, text: string, height: number, surface: Surface): void {
  const weight = 0.14;
  const gap = 0.3;
  const glyphWidth = (char: string) =>
    char === " " ? 0.5 : Math.max(...(glyphs[char] ?? []).flatMap(([x0, , x1]) => [x0, x1]));
  const total = [...text].reduce((sum, char) => sum + glyphWidth(char) + gap, -gap);
  const up = new Vector3(0, 1, 0);
  let left = -total / 2;
  for (const char of text) {
    const width = glyphWidth(char);
    const strokes = glyphs[char];
    if (char !== " " && !strokes) throw new Error(`Hull lettering has no glyph for "${char}"`);
    const [point, along] = surface((left + width / 2) * height);
    const u = along.clone().normalize();
    const basis = new Matrix4().makeBasis(u, up, u.clone().cross(up)).setPosition(point);
    for (const [x0, y0, x1, y1] of strokes ?? []) {
      const length = Math.hypot(x1 - x0, y1 - y0) * height;
      const stroke = new BoxGeometry(length + weight * height, weight * height, 0.03);
      stroke.rotateZ(Math.atan2(y1 - y0, x1 - x0));
      stroke.translate(((x0 + x1) / 2 - width / 2) * height, ((y0 + y1) / 2 - 0.5) * height, 0);
      parts.add("stencil", stroke.applyMatrix4(basis));
    }
    left += width + gap;
  }
}

/** The vertical hull side: starboard text reads toward the stern, port text toward the bow. */
function hullSide(side: number, z: number, y: number): Surface {
  return (offset) => {
    const at = z - side * offset;
    const slope = halfBeam(at + 0.25) - halfBeam(at - 0.25);
    return [new Vector3(side * (halfBeam(at) + 0.006), y, at), new Vector3(-2 * slope, 0, -side)];
  };
}

function hullLivery(parts: Parts): void {
  for (const side of [-1, 1]) {
    lettering(parts, "ATLANTIK", 1.5, hullSide(side, fore(42.5), 5.35));
    // Draft marks from the keel at -4.6 m: metre numbers with an M and even decimetres between.
    for (const z of [fore(35.2), 3]) {
      for (let tenths = 74; tenths <= 112; tenths += 2) {
        const metre = tenths % 10 === 0;
        const height = metre ? 0.2 : 0.1;
        const label = metre ? `${tenths / 10}M` : String(tenths % 10);
        lettering(parts, label, height, hullSide(side, z, tenths / 10 - 4.6 + height / 2));
      }
    }
  }
  // Name and port of registry across the flat transom.
  const transom =
    (y: number): Surface =>
    (offset) => [new Vector3(-offset, y, stern[0] - 0.006), new Vector3(-1, 0, 0)];
  lettering(parts, "ATLANTIK", 1.2, transom(5.3));
  lettering(parts, "VALLETTA", 0.75, transom(3.85));
}

function forecastleRise(z: number): number {
  return Math.min(1, Math.max(0, (z - fore(46.5)) / 3.5));
}

function hullRailAndSeams(parts: Parts, before: Station, after: Station): void {
  for (const side of [-1, 1]) {
    const [x, , z] = [side * before[1], deckHeight, before[0]];
    const [nextX, , nextZ] = [side * after[1], deckHeight, after[0]];
    const start = deckHeight + forecastleRise(z);
    const end = deckHeight + forecastleRise(nextZ);
    rails(parts, x * 0.98, z, nextX * 0.98, nextZ, start, end);
    if (before[0] < fore(37))
      beam(parts, "seam", [x * 1.001, 1.65, z], [nextX * 1.001, 1.65, nextZ], 0.06);
    // A plate strake seam between draft marks, broken at the starboard hull doors.
    if (before[0] < fore(37) && !(side === 1 && [-10, 12].includes(z)))
      beam(parts, "seam", [x * 1.001, 3.95, z], [nextX * 1.001, 3.95, nextZ], 0.05);
    if (before[0] >= -60 && before[0] <= fore(37)) {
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
  const at = (station: Station, ring: number, side: number): XYZ => {
    const [z, width] = station;
    const [y, beam] = rings[ring] as (typeof rings)[number];
    const flare = Math.max(0, Math.min(1, (z - fore(39)) / 20));
    return [
      side * width * beam * (1 - flare * 0.23 * Math.min(1, Math.max(0, (2.7 - y) / 5.4))),
      y + (ring >= 4 ? forecastleRise(z) : 0),
      z - Math.max(0, z - fore(38)) * Math.max(0, 4 - y) * 0.049,
    ];
  };
  for (const [n, after] of stations.slice(1).entries()) {
    const before = stations[n] as Station;
    const aftStarboard = at(before, 5, 1);
    const forwardStarboard = at(after, 5, 1);
    if (before[0] === 33.9 + cargoBay) {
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
    // The module-level stern station.
    const bow = stations[stations.length - 1] as Station;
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
  // Rust-streak strips just proud of the vertical side, from the stern to the bow shoulder.
  const streaks: number[] = [];
  const streakUv: number[] = [];
  for (const [n, after] of stations.slice(1).entries()) {
    const before = stations[n] as Station;
    if (after[0] > fore(34)) break;
    for (const side of [-1, 1]) {
      if (side === 1 && [-10, 12].includes(before[0])) continue;
      const corner = ([z, width]: Station, top: number): XYZ => [
        side * (width + 0.008),
        top ? 6.95 : 2.75,
        z,
      ];
      const [a, b, c, d] = [
        corner(before, 0),
        corner(before, 1),
        corner(after, 1),
        corner(after, 0),
      ];
      for (const point of side === 1 ? [a, b, c, a, c, d] : [d, c, b, d, b, a]) {
        streaks.push(...point);
        streakUv.push(point[2] / 4.2, (point[1] - 2.75) / 4.2);
      }
    }
  }
  const streakStrip = new BufferGeometry()
    .setAttribute("position", new Float32BufferAttribute(streaks, 3))
    .setAttribute("uv", new Float32BufferAttribute(streakUv, 2));
  streakStrip.computeVertexNormals();
  parts.add("grime", streakStrip);
  // Bulbous bow below the waterline. Its aft half stays inside the raked stem.
  const bulb = new SphereGeometry(1, 28, 16);
  bulb.scale(2.3, 1.65, 6.7).translate(0, -2.95, fore(59.8));
  // Match the hull's 3.3 m texture tile instead of one tile over the whole bulb.
  const bulbUv = bulb.getAttribute("uv");
  for (let n = 0; n < bulbUv.count; n++)
    bulbUv.setXY(n, bulbUv.getX(n) * 4.5, bulbUv.getY(n) * 1.5);
  parts.add("antifouling", bulb);
  hullLivery(parts);
  const group = parts.finish("hull", palette);
  // Under way the bower anchors are hove up tight, with their shanks entering the hawsepipes.
  const tackle = new StaticKitMesh<Finish>();
  tackle.add("hatch", new CylinderGeometry(0.65, 0.65, 0.11, 28).rotateX(Math.PI / 2));
  tackle.add("steel", new TorusGeometry(0.62, 0.105, 10, 28).translate(0, 0, 0.05));
  const shank = new Shape();
  shank.moveTo(-0.22, -2.53);
  shank.lineTo(-0.145, -0.81);
  shank.lineTo(-0.24, -0.54);
  shank.absarc(0, -0.54, 0.24, Math.PI, 0, true);
  shank.lineTo(0.145, -0.81);
  shank.lineTo(0.22, -2.53);
  shank.closePath();
  const pinBore = new Path();
  pinBore.absarc(0, -0.54, 0.11, 0, Math.PI * 2, false);
  shank.holes.push(pinBore);
  tackle.add(
    "steel",
    new ExtrudeGeometry(shank, {
      depth: 0.18,
      bevelSegments: 2,
      bevelSize: 0.028,
      bevelThickness: 0.028,
    }).translate(0, 0, 0.22),
  );
  // A cross pin carries the shank eye; the bow of its shackle disappears inside the hawse lip.
  tube(tackle, "steel", [0, -0.54, 0.09], [0, -0.54, 0.57], 0.088);
  tube(tackle, "hatch", [0, -0.54, 0.54], [0, -0.54, 0.6], 0.13);
  const yoke = new CatmullRomCurve3([
    new Vector3(0, -0.54, 0.13),
    new Vector3(-0.19, -0.24, 0.14),
    new Vector3(-0.18, 0.31, -0.07),
    new Vector3(0.04, 0.48, -0.16),
    new Vector3(0.21, 0.23, 0.11),
    new Vector3(0.19, -0.21, 0.44),
    new Vector3(0, -0.54, 0.51),
  ]);
  tackle.add("steel", new TubeGeometry(yoke, 36, 0.077, 10, false));
  tube(tackle, "hatch", [-1.04, -2.43, 0.32], [1.04, -2.43, 0.32], 0.27);
  for (const hand of [-1, 1]) {
    const fluke = new Shape();
    fluke.moveTo(hand * 0.47, -2.68);
    fluke.lineTo(hand * 1.23, -2.56);
    fluke.lineTo(hand * 1.48, -0.87);
    fluke.lineTo(hand * 0.59, -1.67);
    fluke.closePath();
    const casting = new ExtrudeGeometry(fluke, {
      depth: 0.19,
      bevelEnabled: true,
      bevelSize: 0.055,
      bevelThickness: 0.055,
      bevelSegments: 2,
    });
    // Fluke tips bear on the shell; the thicker crown stands proud of it.
    casting.rotateX(-0.14).translate(0, 0, -0.08);
    tackle.add("steel", casting);
  }
  const bower = tackle.finish("bower-anchor", palette);
  const hawseZ = fore(64.4);
  const slope = (halfBeam(hawseZ + 0.25) - halfBeam(hawseZ - 0.25)) / 0.5;
  for (const side of [-1, 1]) {
    const mounted = seat(
      group,
      bower,
      [side * halfBeam(hawseZ), 5.85, hawseZ],
      Math.atan2(side, -slope),
    );
    mounted.name = side < 0 ? "port-bower-anchor" : "starboard-bower-anchor";
  }
  anchor(group, "waterline-origin", [0, 0, 0]);
  anchor(group, "foredeck-mount", [0, deckHeight + forecastleRise(fore(51)), fore(51)]);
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
  // Two cable lifters share a driven shaft; each chain leads forward through its own stopper.
  winch.block("hull", [7.8, 0.18, 2.1], [0, 0.09, 0], 0.035);
  winch.block("safety", [1.45, 1.55, 1.7], [0, 0.94, -0.12], 0.16);
  winch.block("hull", [1.13, 1.14, 0.045], [0, 0.99, 0.736], 0.05);
  winch.block("safety", [1.07, 1.08, 0.055], [0, 0.99, 0.76], 0.04);
  for (const x of [-0.45, 0.45])
    for (const y of [0.56, 1.42]) tube(winch, "steel", [x, y, 0.782], [x, y, 0.81], 0.042);
  for (const y of [0.78, 0.92, 1.06, 1.2])
    winch.block("safety", [0.75, 0.035, 0.095], [0, y, 0.79], 0.01);
  tube(winch, "steel", [-4.1, 1.31, 0], [4.1, 1.31, 0], 0.23);
  for (const side of [-1, 1]) {
    const x = side * 1.75;
    for (const dx of [-0.55, 0.55]) {
      winch.block("hull", [0.24, 1.26, 1.25], [x + dx, 0.81, 0], 0.06);
      tube(winch, "red", [x + dx - 0.09, 1.31, 0], [x + dx + 0.09, 1.31, 0], 0.83);
    }
    tube(winch, "steel", [x - 0.45, 1.31, 0], [x + 0.45, 1.31, 0], 0.59);
    // A turned warping head has a concave barrel and rolled lips to guide a mooring line.
    const profile = [
      [0, 0],
      [0.55, 0],
      [0.575, 0.025],
      [0.575, 0.065],
      [0.55, 0.095],
      [0.47, 0.16],
      [0.408, 0.26],
      [0.386, 0.37],
      [0.386, 0.58],
      [0.408, 0.69],
      [0.47, 0.79],
      [0.55, 0.855],
      [0.575, 0.885],
      [0.575, 0.925],
      [0.55, 0.95],
      [0, 0.95],
    ] as const;
    winch.add(
      "hatch",
      new LatheGeometry(
        profile.map(([r, d]) => new Vector2(r, d)),
        64,
      )
        .rotateZ((-side * Math.PI) / 2)
        .translate(side * 3.03, 1.31, 0),
    );
    tube(winch, "steel", [side * 3.98, 1.31, 0], [side * 4.015, 1.31, 0], 0.37);
    for (let bolt = 0; bolt < 6; bolt++) {
      const t = (bolt * Math.PI) / 3;
      const y = 1.31 + 0.3 * Math.cos(t),
        z = 0.3 * Math.sin(t);
      tube(winch, "seam", [side * 4.014, y, z], [side * 4.052, y, z], 0.041);
    }
    const wheelX = side * 2.56;
    tube(winch, "steel", [wheelX, 0.18, 0.54], [wheelX, 1.84, 0.54], 0.085);
    winch.add(
      "red",
      new TorusGeometry(0.38, 0.036, 8, 24).rotateX(Math.PI / 2).translate(wheelX, 1.84, 0.54),
    );
    for (const t of [0, Math.PI / 3, -Math.PI / 3])
      tube(
        winch,
        "red",
        [wheelX - 0.38 * Math.cos(t), 1.84, 0.54 - 0.38 * Math.sin(t)],
        [wheelX + 0.38 * Math.cos(t), 1.84, 0.54 + 0.38 * Math.sin(t)],
        0.018,
      );
    // Space links along the cable's length, including its wrap around the wildcat.
    // Both link planes follow the same tangent through the slope onto the deck.
    const wheelRadius = 0.67;
    const departure = 0.52;
    const wrap = wheelRadius * (departure + 2.1);
    const top = 1.31 + wheelRadius * Math.cos(departure);
    const incline = (top - 0.19) / Math.sin(departure);
    for (let i = 0; ; i++) {
      const distance = i * 0.305;
      const slope = Math.max(0, Math.min(distance - wrap, incline));
      const angle = distance < wrap ? distance / wheelRadius - 2.1 : departure;
      const z =
        wheelRadius * Math.sin(angle) +
        slope * Math.cos(departure) +
        Math.max(0, distance - wrap - incline);
      if (z > 11.85) break;
      const y = 1.31 + wheelRadius * Math.cos(angle) - slope * Math.sin(departure);
      const tilt = distance > wrap + incline ? 0 : angle;
      const link = new TorusGeometry(0.185, 0.043, 8, 18);
      link
        .scale(0.8, 1.29, 1)
        .rotateX(Math.PI / 2)
        .rotateZ(i % 2 ? 0 : Math.PI / 2)
        .rotateX(tilt)
        .translate(x, y, z);
      winch.add("steel", link);
      const stud = new CylinderGeometry(0.026, 0.026, 0.29, 8);
      stud
        .rotateZ(i % 2 ? Math.PI / 2 : 0)
        .rotateX(tilt)
        .translate(x, y, z);
      winch.add("steel", stud);
    }
    winch.block("hull", [1.12, 0.18, 1.35], [x, 0.09, 3.25], 0.04);
    for (const dx of [-0.32, 0.32])
      winch.block("safety", [0.22, 0.52, 0.77], [x + dx, 0.36, 3.25], 0.045);
    winch.add(
      "hatch",
      new TorusGeometry(0.32, 0.085, 8, 24)
        .scale(1, 1.6, 1)
        .rotateX(Math.PI / 2)
        .translate(x, 0.08, 11.81),
    );
  }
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

function stairs(palette: Palette, rise = 2.75, run = 5.2): Group {
  const parts = new StaticKitMesh<Finish>();
  const count = Math.ceil(rise / (2.75 / 14));
  const tread = run / count;
  for (let n = 0; n < count; n++) {
    const z = run / 2 - ((n + 0.5) * run) / count;
    const y = ((n + 1) * rise) / count;
    // Serrated grating has open drainage between the crossbars.
    for (let bar = 0; bar < 5; bar++)
      parts.block(
        "tread",
        [1.72, 0.055, tread * 0.095],
        [0, y - 0.028, z + (bar - 2) * tread * 0.19],
        0,
      );
    for (const x of [-0.77, -0.39, 0, 0.39, 0.77])
      parts.block("steel", [0.035, 0.055, tread - 0.015], [x, y - 0.065, z], 0);
    parts.block(
      "safety",
      [1.72, 0.035, 0.075],
      [0, y - 0.019, z + (tread - 5.2 / 14) / 2 + 0.134],
      0,
    );
  }
  for (const x of [-0.87, 0.87]) {
    // An inclined channel carries the tread ends; its flanges catch the raking light.
    for (const dy of [-0.24, -0.04])
      beam(parts, "steel", [x, dy, run / 2], [x, rise + dy, -run / 2], 0.096);
    beam(parts, "seam", [x, -0.15, run / 2], [x, rise - 0.15, -run / 2], 0.15);
    for (const y of [0.52, 1.05])
      tube(parts, "safety", [x, y, run / 2], [x, y + rise, -run / 2], 0.032);
    for (let n = 0; n <= 4; n++)
      tube(
        parts,
        "safety",
        [x, (n * rise) / 4 - 0.15, run / 2 - (n * run) / 4],
        [x, 1.05 + (n * rise) / 4, run / 2 - (n * run) / 4],
        0.032,
      );
  }
  const group = parts.finish("companionway", palette);
  anchor(group, "lower-landing", [0, 0, run / 2]);
  anchor(group, "upper-landing", [0, rise, -run / 2], Math.PI);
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

/** A box whose cross-section narrows linearly from `foot` at z = 0 to `tip` at z = length. */
function taperedBox(length: number, foot: [number, number], tip: [number, number]): BufferGeometry {
  const shape = new BoxGeometry(1, 1, length).translate(0, 0, length / 2);
  const points = shape.getAttribute("position");
  for (let n = 0; n < points.count; n++) {
    const t = points.getZ(n) / length;
    points.setXY(
      n,
      points.getX(n) * (foot[0] + (tip[0] - foot[0]) * t),
      points.getY(n) * (foot[1] + (tip[1] - foot[1]) * t),
    );
  }
  shape.computeVertexNormals();
  return shape;
}

// A pedestal deck crane: round column, slewing house with a side cab, A-frame and plated box boom.
function crane(palette: Palette, angle: number): Group {
  const base = new StaticKitMesh<Finish>();
  base.add("safety", new CylinderGeometry(1.7, 1.85, 6, 36).translate(0, 3, 0));
  for (const [y, radius, height] of [
    [0.15, 2.15, 0.3],
    [6.05, 2.0, 0.2],
  ] as const)
    base.add("steel", new CylinderGeometry(radius, radius, height, 36).translate(0, y, 0));
  for (const y of [2, 4]) {
    const radius = 1.85 - y * 0.025;
    base.add(
      "seam",
      new CylinderGeometry(radius + 0.02, radius + 0.02, 0.04, 36).translate(0, y, 0),
    );
    // The scan's alpha breaks the weld runoff into individual streaks. Match the column taper.
    const drop = y === 4 ? 0.93 : 0.6;
    const runs = new CylinderGeometry(
      radius + 0.004,
      radius + drop * 0.025 + 0.004,
      drop,
      36,
      1,
      true,
    );
    const uv = runs.getAttribute("uv");
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * 3 + y * 0.17);
    base.add("grime", runs.translate(0, y - drop / 2, 0));
  }
  // Caged access ladder on the aft face of the column.
  for (const x of [-0.25, 0.25]) tube(base, "steel", [x, 0.3, -1.98], [x, 6.2, -1.98], 0.03);
  for (let y = 0.55; y < 6.1; y += 0.3)
    tube(base, "steel", [-0.25, y, -1.98], [0.25, y, -1.98], 0.022);
  for (let y = 2.4; y < 6.1; y += 0.9) {
    const hoop = new TorusGeometry(0.38, 0.02, 4, 16, Math.PI)
      .rotateX(-Math.PI / 2)
      .translate(0, y, -1.98);
    base.add("safety", hoop);
  }
  for (const x of [-0.25, 0.25])
    for (const y of [0.75, 2.4, 4.2, 6]) tube(base, "steel", [x, y, -1.98], [x, y, -1.62], 0.038);
  for (const x of [-0.32, 0, 0.32])
    tube(
      base,
      "steel",
      [x, 2.4, -1.98 - Math.sqrt(0.38 ** 2 - x ** 2)],
      [x, 6, -1.98 - Math.sqrt(0.38 ** 2 - x ** 2)],
      0.022,
    );
  for (let i = 0; i < 24; i++) {
    const theta = (i * Math.PI) / 12;
    base.add(
      "steel",
      new CylinderGeometry(0.085, 0.085, 0.12, 6).translate(
        1.98 * Math.sin(theta),
        0.36,
        1.98 * Math.cos(theta),
      ),
    );
  }
  const group = base.finish("crane-base", palette);

  const house = new StaticKitMesh<Finish>();
  house.add("seam", new CylinderGeometry(1.95, 1.95, 0.35, 36).translate(0, 0.175, 0));
  house.block("steel", [4.6, 0.14, 6.6], [0, 0.42, -0.6], 0.02);
  rails(house, -2.3, -3.9, 2.3, -3.9, 0.49);
  rails(house, -2.3, -3.9, -2.3, 2.7, 0.49);
  rails(house, 2.3, -3.9, 2.3, -0.1, 0.49);
  rails(house, -2.3, 2.7, -0.95, 2.7, 0.49);
  // Machinery house with intake louvres and the hoist winch hump on its roof.
  house.block("safety", [3.4, 2.9, 5.0], [-0.35, 1.95, -1.2], 0.22);
  for (const x of [-2.06, 1.36])
    for (let y = 1.15; y < 2.9; y += 0.16) house.block("seam", [0.05, 0.05, 1.6], [x, y, -2.4], 0);
  // Gasketed inspection doors beside the motor cooling louvres.
  for (const [side, x] of [
    [-1, -2.06],
    [1, 1.36],
  ] as const) {
    house.block("seam", [0.055, 1.94, 1.45], [x, 1.84, -0.4], 0);
    house.block("safety", [0.06, 1.88, 1.38], [x + side * 0.038, 1.84, -0.4], 0.025);
    for (const y of [1.23, 2.43])
      tube(
        house,
        "steel",
        [x + side * 0.09, y - 0.09, -1.06],
        [x + side * 0.09, y + 0.09, -1.06],
        0.046,
      );
    tube(house, "steel", [x + side * 0.12, 1.75, 0.13], [x + side * 0.12, 2, 0.13], 0.032);
    for (const y of [1.75, 2])
      tube(house, "steel", [x + side * 0.055, y, 0.13], [x + side * 0.12, y, 0.13], 0.032);
    for (const [z, width, height, top] of [
      [-2.4, 1.58, 0.42, 1.13],
      [-1.06, 0.23, 0.32, 2.34],
      [0.13, 0.17, 0.27, 1.73],
    ] as const) {
      const surface = z === -2.4 ? x - side * 0.006 : x + side * 0.07;
      house.add(
        "grime",
        new PlaneGeometry(width, height)
          .rotateY((side * Math.PI) / 2)
          .translate(surface, top - height / 2, z),
      );
    }
    house.block("stencil", [0.015, 0.13, 0.33], [x + side * 0.074, 2.42, -0.39], 0);
  }
  house.block("safety", [2.4, 0.7, 2.2], [-0.35, 3.75, -2.4], 0.18);
  house.block("seam", [3.46, 0.1, 5.06], [-0.35, 0.62, -1.2], 0.02);
  // Operator cab on the starboard side with a front screen, side window and sun visor.
  for (const z of [0.32, 1.68]) beam(house, "steel", [1.28, 0.49, z], [2.7, 0.98, z], 0.16);
  house.block("safety", [1.55, 2.2, 2.0], [2.15, 2.05, 1.0], 0.14);
  house.block("glass", [1.35, 1.2, 0.05], [2.15, 2.35, 2.01], 0.02);
  house.block("glass", [0.05, 1.0, 1.5], [2.93, 2.35, 1.0], 0.02);
  house.block("seam", [1.7, 0.08, 0.4], [2.15, 3.2, 2.08], 0.02);
  for (const x of [-0.85, 0.85]) house.block("safety", [0.25, 1.4, 1.2], [x, 1.2, 1.9], 0.05);
  const apex: XYZ = [0, 6.9, -1.7];
  for (const x of [-1.4, 1.4])
    for (const z of [-0.4, -3.4]) beam(house, "safety", [x, 3.4, z], apex, 0.22);
  tube(house, "steel", [-0.45, apex[1], apex[2]], [0.45, apex[1], apex[2]], 0.32);
  house.block("beacon", [0.16, 0.2, 0.16], [0, apex[1] + 0.42, apex[2]], 0);
  house.block("lamp", [0.5, 0.25, 0.2], [-0.35, 3.45, 1.36], 0);
  const turret = house.finish("crane-slew", palette);
  turret.position.y = 6.15;
  group.add(turret);

  const boomParts = new StaticKitMesh<Finish>();
  const length = 21;
  const foot: [number, number] = [1.5, 1.25];
  const end: [number, number] = [0.62, 0.6];
  boomParts.add("safety", taperedBox(length, foot, end));
  // Plate joints every 2.5 m read the boom as welded sections.
  for (let z = 2.5; z < length - 1; z += 2.5) {
    const t = z / length;
    const width = foot[0] + (end[0] - foot[0]) * t;
    const height = foot[1] + (end[1] - foot[1]) * t;
    boomParts.block("seam", [width + 0.04, height + 0.04, 0.07], [0, 0, z], 0.01);
  }
  tube(boomParts, "steel", [-1.04, 0, 0], [1.04, 0, 0], 0.24);
  boomParts.block("safety", [0.7, 0.95, 1.0], [0, -0.1, length + 0.25], 0.1);
  tube(boomParts, "seam", [-0.38, -0.2, length + 0.6], [0.38, -0.2, length + 0.6], 0.42);
  tube(boomParts, "seam", [-0.3, 0.32, length - 0.2], [0.3, 0.32, length - 0.2], 0.28);
  boomParts.block("lamp", [0.36, 0.2, 0.18], [0, -0.42, length - 0.6], 0);
  const boom = boomParts.finish("crane-boom-pivot", palette);
  boom.position.set(0, 1.3, 1.9);
  boom.rotation.x = (-angle * Math.PI) / 180;
  turret.add(boom);
  anchor(boom, "boom-tip", [0, -0.2, length + 0.6]);
  const toTurret = (point: XYZ) =>
    new Vector3(...point).applyEuler(boom.rotation).add(boom.position);
  const sheave = toTurret([0, -0.62, length + 0.6]);
  const luff = toTurret([0, 0.6, length - 0.2]);
  const hookTop = 3.3;
  const line = new StaticKitMesh<Finish>();
  for (const x of [-0.18, 0.18]) {
    tube(line, "seam", [x, apex[1], apex[2]], [x, luff.y, luff.z], 0.03);
    tube(line, "seam", [x, sheave.y, sheave.z], [x, hookTop, sheave.z], 0.022);
  }
  turret.add(line.finish("crane-rigging", palette));
  const hook = new StaticKitMesh<Finish>();
  hook.block("safety", [0.62, 0.8, 0.42], [0, -0.4, 0], 0.08);
  for (const x of [-0.33, 0.33]) hook.block("seam", [0.05, 0.62, 0.5], [x, -0.36, 0], 0.03);
  tube(hook, "steel", [0, -0.8, 0], [0, -1.15, 0], 0.07);
  const bend = new TorusGeometry(0.24, 0.07, 8, 20, Math.PI * 1.45);
  bend.rotateZ(Math.PI * 0.95).translate(0.02, -1.35, 0);
  hook.add("steel", bend);
  const hookGroup = hook.finish("crane-hook", palette);
  hookGroup.position.set(0, hookTop, sheave.z);
  anchor(hookGroup, "load-hook", [0, -1.58, 0]);
  turret.add(hookGroup);
  return group;
}

function fixture(parts: Parts, x: number, y: number, z: number, interior = false): void {
  parts.block("seam", [1.1, 0.1, 0.31], [x, y + 0.045, z], 0);
  parts.block(interior ? "interior-lamp" : "lamp", [0.92, 0.07, 0.19], [x, y, z], 0);
}

type BridgeDeck = "service" | "operations" | "crew";
type IBridgeDeckSpec = {
  id: BridgeDeck;
  half: number;
  aft: number;
  bow: number;
  height: number;
  y: number;
  stairArrival?: number;
};
const bridgeDecks: Record<BridgeDeck, IBridgeDeckSpec> = {
  service: { id: "service", half: 12.6, aft: -13.6, bow: 11.7, height: 4.1, y: 0 },
  operations: {
    id: "operations",
    half: 10.9,
    aft: -12.6,
    bow: 9.44,
    height: 3,
    y: 4.1,
    stairArrival: -1.13,
  },
  crew: { id: "crew", half: 9.6, aft: -11.8, bow: 7.08, height: 3, y: 7.1, stairArrival: 1.13 },
};
const bridgeStairRun = 6.4;
const bridgeStairHalfRun = bridgeStairRun / 2;
const bridgeStairWellHalfWidth = 0.96;
const bridgeSlabThickness = 0.2;
const bridgeWalkways = {
  service: { half: 14.08, aft: -14.36, bow: 13.28 },
  operations: { half: 13.55, aft: -14.33, bow: 13.3 },
  crew: { half: 11.95, aft: -13.45, bow: 10.45 },
};

function bridgeFloor(
  parts: Parts,
  half: number,
  aft: number,
  bow: number,
  openingX?: number,
  interior = false,
): void {
  const outline = new Shape();
  outline.moveTo(-half, -bow).lineTo(half, -bow).lineTo(half, -aft).lineTo(-half, -aft).closePath();
  if (openingX !== undefined) {
    const left = openingX - bridgeStairWellHalfWidth;
    const right = openingX + bridgeStairWellHalfWidth;
    const opening = new Path();
    opening
      .moveTo(left, -bridgeStairHalfRun)
      .lineTo(left, bridgeStairHalfRun)
      .lineTo(right, bridgeStairHalfRun)
      .lineTo(right, -bridgeStairHalfRun)
      .closePath();
    outline.holes.push(opening);
    if (!interior)
      for (const x of [left, right]) rails(parts, x, -bridgeStairHalfRun, x, bridgeStairHalfRun, 0);
  }
  const slab = new ExtrudeGeometry(outline, {
    depth: interior ? 0.026 : bridgeSlabThickness,
    bevelEnabled: false,
  });
  slab.rotateX(-Math.PI / 2).translate(0, interior ? -0.012 : -bridgeSlabThickness, 0);
  const uv = slab.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 3.3, uv.getY(i) / 3.3);
  parts.add(interior ? "interior-floor" : "deck", slab);
}

interface IBridgeWallOpening {
  at: number;
  width: number;
  bottom: number;
  top: number;
}
interface IBridgeHatches {
  group: Group;
  palette: Palette;
  angle: number;
}
type BridgeWall = (
  slot: Finish,
  at: number,
  y: number,
  width: number,
  height: number,
  depth: number,
  offset?: number,
) => void;

function bridgeWall(
  parts: Parts,
  panes: Parts,
  direction: "x" | "z",
  plane: number,
  start: number,
  end: number,
  height: number,
  openings: IBridgeWallOpening[],
  interior = false,
  hatches?: IBridgeHatches,
): void {
  const panel =
    (target: Parts): BridgeWall =>
    (slot, at, y, width, h, thick, offset = 0) => {
      const face = plane + Math.sign(plane) * offset;
      if (direction === "x") target.block(slot, [width, h, thick], [at, y, face], 0);
      else target.block(slot, [thick, h, width], [face, y, at], 0);
    };
  const paint = panel(parts);
  const sheet = (from: number, to: number, bottom: number, top: number) => {
    if (to - from <= 0.005 || top - bottom <= 0.005) return;
    const size: XYZ = [to - from, top - bottom, 0.18];
    const center: XYZ = [(from + to) / 2, (top + bottom) / 2, plane];
    const localSize: XYZ = direction === "x" ? size : [size[2], size[1], size[0]];
    const slab = new BoxGeometry(...localSize);
    if (direction === "x") slab.translate(...center);
    else slab.translate(center[2], center[1], center[0]);
    const positions = slab.getAttribute("position");
    const normals = slab.getAttribute("normal");
    const uv = slab.getAttribute("uv");
    for (let i = 0; i < positions.count; i++) {
      if (Math.abs(direction === "x" ? normals.getZ(i) : normals.getX(i)) < 0.5) continue;
      uv.setXY(
        i,
        (direction === "x" ? positions.getX(i) : positions.getZ(i)) / 2.7,
        positions.getY(i) / 2.7,
      );
    }
    parts.add("cream", slab);
    if (!interior && bottom === 0 && to - from > 1.25) {
      for (let joint = from + 0.7; joint < to - 0.55; joint += 2.45) {
        paint("seam", joint, top / 2, 0.008, top - 0.31, 0.012, 0.091);
        for (const y of [0.29, 0.56, top - 0.24])
          if (y > 0.23 && y < top - 0.15)
            paint("steel", joint + 0.035, y, 0.032, 0.028, 0.017, 0.095);
      }
    }
  };
  const baseTrim = (from: number, to: number) => {
    if (to - from > 0.005) paint("steel", (from + to) / 2, 0.21, to - from, 0.065, 0.045, 0.12);
  };
  let trimStart = start;
  let cursor = start;
  for (const { at, width, bottom, top } of openings.sort((a, b) => a.at - b.at)) {
    const left = at - width / 2;
    const right = at + width / 2;
    sheet(cursor, left, 0, height);
    sheet(left, right, 0, bottom);
    sheet(left, right, top, height);
    for (const x of [left, right])
      paint("steel", x, (top + bottom) / 2, 0.099, top - bottom + 0.12, 0.26);
    paint("steel", at, top + 0.029, width + 0.12, 0.09, 0.27);
    paint("steel", at, bottom + 0.028, width + 0.08, 0.055, 0.25);
    if (bottom > 0) {
      for (const x of [left, right])
        paint("seam", x, (top + bottom) / 2, 0.048, top - bottom, 0.273);
      panel(panes)("glass", at, (top + bottom) / 2, width, top - bottom, 0.035);
    } else {
      baseTrim(trimStart, left);
      trimStart = right;
      paint("tread", at, 0.019, width + 0.06, 0.035, 0.46);
      for (let x = left + 0.065; x < right - 0.04; x += 0.14)
        paint("safety", x, 0.039, 0.065, 0.005, 0.42);
      paint("seam", at, top + 0.19, 0.57, 0.22, 0.15, 0.155);
      paint(interior ? "interior-lamp" : "wall-lamp", at, top + 0.18, 0.41, 0.11, 0.074, 0.25);
      for (const x of [at - 0.24, at + 0.24])
        paint("steel", x, top + 0.18, 0.034, 0.2, 0.09, 0.252);
      for (const x of [left, right])
        for (const y of [0.25, 0.84, 1.4, top - 0.04])
          paint("seam", x, y, 0.028, 0.028, 0.031, 0.135);
      if (hatches && width < 2) {
        const facing = Math.sign(plane);
        const yaw = direction === "x" ? (facing < 0 ? Math.PI : 0) : (facing * Math.PI) / 2;
        const hinge = at - (width / 2 - 0.048) * facing * (direction === "x" ? 1 : -1);
        const position: XYZ = direction === "x" ? [hinge, 0, plane] : [plane, 0, hinge];
        const leaf = weatherHatch(width - 0.096, top, hatches.palette);
        leaf.name = `weather-hatch-hinge-${hatches.group.children.length + 1}`;
        seat(hatches.group, leaf, position, yaw + (hatches.angle * Math.PI) / 180);
        const signX = hinge + (direction === "x" ? -facing : facing) * 0.23;
        paint("seam", signX, 1.61, 0.205, 0.236, 0.026, 0.106);
        paint("stencil", signX, 1.635, 0.11, 0.018, 0.016, 0.125);
        paint("stencil", signX, 1.58, 0.086, 0.018, 0.016, 0.125);
      }
    }
    cursor = right;
  }
  sheet(cursor, end, 0, height);
  baseTrim(trimStart, end);
  paint("steel", (start + end) / 2, height - 0.14, end - start, 0.065, 0.045, 0.12);
}

function weatherHatch(width: number, top: number, palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  const bottom = 0.058;
  const head = top - 0.062;
  const chamfer = 0.072;
  const shape = new Shape();
  shape
    .moveTo(0.018, bottom + chamfer)
    .lineTo(chamfer, bottom)
    .lineTo(width - chamfer, bottom)
    .lineTo(width, bottom + chamfer)
    .lineTo(width, head - chamfer)
    .lineTo(width - chamfer, head)
    .lineTo(chamfer, head)
    .lineTo(0.018, head - chamfer)
    .closePath();
  const vision = new Path();
  const lensX = width * 0.51;
  const lensY = top * 0.73;
  vision
    .moveTo(lensX - 0.134, lensY - 0.19)
    .lineTo(lensX - 0.134, lensY + 0.19)
    .lineTo(lensX + 0.134, lensY + 0.19)
    .lineTo(lensX + 0.134, lensY - 0.19)
    .closePath();
  shape.holes.push(vision);
  const panel = new ExtrudeGeometry(shape, { depth: 0.073, bevelEnabled: false });
  panel.translate(0, 0, -0.0365);
  parts.add("hatch", panel);
  for (const z of [-0.046, 0.046]) {
    for (const x of [lensX - 0.142, lensX + 0.142])
      parts.block("seam", [0.052, 0.432, 0.05], [x, lensY, z], 0.012);
    for (const y of [lensY - 0.197, lensY + 0.197])
      parts.block("steel", [0.326, 0.048, 0.052], [lensX, y, z], 0.012);
    parts.block("hatch", [width - 0.16, 0.12, 0.031], [width / 2, 0.25, z], 0.012);
    const hand = width - 0.19;
    tube(parts, "steel", [hand, 1.02, z], [hand, 1.02, z * 2.15], 0.042);
    tube(parts, "steel", [hand, 1.02, z * 2.15], [hand - 0.21, 0.97, z * 2.15], 0.024);
    for (const y of [0.56, 1.37]) {
      parts.block("steel", [0.078, 0.094, 0.043], [width - 0.034, y, z], 0.014);
      tube(parts, "seam", [width - 0.086, y, z * 1.46], [width - 0.169, y - 0.12, z * 1.46], 0.021);
    }
  }
  parts.block("glass", [0.272, 0.383, 0.025], [lensX, lensY, 0], 0);
  for (const y of [0.38, head - 0.24]) {
    tube(parts, "steel", [0, y - 0.082, 0], [0, y + 0.082, 0], 0.046);
    parts.block("steel", [0.145, 0.115, 0.045], [0.079, y, 0.041], 0.012);
  }
  return parts.finish("weather-door", palette);
}

function bridgeDoor(at: number, width = 1.38, top = 2.19): IBridgeWallOpening {
  return { at, width, bottom: 0, top };
}

function bridgeWindow(at: number, height: number): IBridgeWallOpening {
  const bottom = Math.min(1.5, height - 1.62);
  return { at, width: 1, bottom, top: bottom + 0.8 };
}

function bridgeRoom(
  id: BridgeDeck,
  palette: Palette,
  hatchAngle: number,
  hasExteriorStair = false,
  onHull = false,
): Group {
  const spec = bridgeDecks[id];
  const { half, aft, bow, height } = spec;
  // The wall ends inside the overhead slab so its top face stays hidden.
  const ceiling = height - bridgeSlabThickness / 2;
  const parts = new StaticKitMesh<Finish>();
  const panes = new StaticKitMesh<Finish>();
  const hatches = { group: new Group(), palette, angle: hatchAngle };
  hatches.group.name = "weather-hatches";
  const walkway = bridgeWalkways[id];
  if (!(id === "service" && onHull))
    bridgeFloor(parts, walkway.half, walkway.aft, walkway.bow, spec.stairArrival);
  bridgeFloor(parts, half - 0.04, aft + 0.04, bow - 0.04, spec.stairArrival, true);
  const edge = walkway.half - 0.12;
  const back = walkway.aft + 0.12;
  rails(parts, -edge, back, -edge, walkway.bow, 0);
  if (id === "crew" && hasExteriorStair) {
    rails(parts, edge, back, edge, -9.02, 0);
    rails(parts, edge, -7.71, edge, walkway.bow, 0);
  } else {
    rails(parts, edge, back, edge, walkway.bow, 0);
  }
  rails(parts, -edge, back, edge, back, 0);
  const front =
    id === "service"
      ? [bridgeDoor(0, 4.62, 2.92), ...[-9.5, -6.1, 6.1, 9.5].map((x) => bridgeWindow(x, height))]
      : [
          bridgeDoor(-8.1),
          bridgeDoor(8.1),
          ...[-5.8, -3.8, -1.8, 1.8, 3.8, 5.8].map((x) => bridgeWindow(x, height)),
        ];
  if (id === "operations") {
    for (const [left, right] of [
      [-edge, -12.13],
      [-10.27, 10.27],
      [12.13, edge],
    ] as const)
      rails(parts, left, walkway.bow, right, walkway.bow, 0);
  }
  if (id === "crew") rails(parts, -edge, walkway.bow, edge, walkway.bow, 0);
  if (id !== "service") {
    safetyStation(parts, -3.15, bow + 0.29);
    safetyStation(parts, 3.15, bow + 0.29);
  }
  for (const x of [-half, half]) {
    bridgeWall(
      parts,
      panes,
      "z",
      x,
      aft,
      bow,
      ceiling,
      [bridgeDoor(-5.3), ...[-10.5, -8.1, -2.0, 1, 4.8].map((z) => bridgeWindow(z, height))],
      false,
      hatches,
    );
    // External stiffeners, pipe runs, emergency grilles and rain gutters.
    for (const z of [-11.5, -7.4, -3.5, 2.8, 5.7]) {
      parts.block("steel", [0.075, height - 0.28, 0.08], [x * 1.006, height / 2, z], 0);
      parts.block("steel", [0.086, 0.37, 0.64], [x + Math.sign(x) * 0.092, 0.68, z + 0.35], 0.015);
      parts.block("seam", [0.045, 0.29, 0.56], [x + Math.sign(x) * 0.142, 0.68, z + 0.35], 0.012);
      for (const y of [0.57, 0.638, 0.706, 0.774])
        parts.block("steel", [0.042, 0.026, 0.5], [x + Math.sign(x) * 0.168, y, z + 0.35], 0);
    }
    for (const z of [3.38, 3.55]) {
      const pipeX = x + Math.sign(x) * 0.19;
      tube(parts, "steel", [pipeX, 0.19, z], [pipeX, height - 0.43, z], 0.05);
      for (const y of [0.31, height - 0.66]) {
        tube(parts, "seam", [pipeX, y - 0.024, z], [pipeX, y + 0.024, z], 0.064);
        parts.block("steel", [0.11, 0.086, 0.13], [x + Math.sign(x) * 0.125, y, z], 0.008);
      }
    }
    for (const z of [-10.5, -1.41, 4.32]) {
      const drain = [x + Math.sign(x) * 0.41, z] as const;
      parts.block("seam", [0.27, 0.026, 0.37], [drain[0], 0.014, drain[1]], 0.009);
      for (const dz of [-0.12, -0.06, 0, 0.06, 0.12])
        parts.block("steel", [0.216, 0.009, 0.023], [drain[0], 0.028, drain[1] + dz], 0);
    }
  }
  bridgeWall(parts, panes, "x", bow, -half, half, ceiling, front, false, hatches);
  for (const x of [-7.02, -4.72, 4.72, 7.02])
    parts.block("steel", [0.043, height - 0.27, 0.044], [x, height / 2, bow + 0.096], 0);
  if (id === "service") {
    for (const x of [-2.49, 2.49])
      parts.block("hull", [0.33, 3.41, 0.69], [x, 1.705, bow + 0.12], 0.025);
    parts.block("hull", [5.31, 0.46, 0.78], [0, 3.18, bow + 0.18], 0.034);
    for (let y = 3.015; y < 3.37; y += 0.095)
      parts.block("steel", [4.58, 0.025, 0.024], [0, y, bow + 0.58], 0);
    fixture(parts, 0, 2.98, bow + 0.49);
  }
  bridgeWall(
    parts,
    panes,
    "x",
    aft,
    -half,
    half,
    ceiling,
    [bridgeDoor(0), ...[-7.2, -4.8, 4.8, 7.2].map((x) => bridgeWindow(x, height))],
    false,
    hatches,
  );
  for (const x of [-6.3, 6.3]) {
    for (const z of [-7.8, -1.8, 4.4]) fixture(parts, x, height - 0.3, z, true);
  }
  for (const z of [-10.8, -5.9, 4.35]) {
    parts.block("steel", [half * 1.97, 0.18, 0.21], [0, height - 0.295, z], 0.015);
  }
  for (const x of [-half + 0.27, half - 0.27])
    tube(parts, "steel", [x, height - 0.43, aft + 0.12], [x, height - 0.43, bow - 0.12], 0.075);
  if (id === "crew") {
    for (const x of [-3.75, 3.75])
      bridgeWall(
        parts,
        panes,
        "z",
        x,
        -9.6,
        3.8,
        ceiling,
        [bridgeDoor(-4.9), bridgeDoor(0.55)],
        true,
      );
  }
  if (id === "operations") {
    bridgeWall(
      parts,
      panes,
      "x",
      -6.2,
      3.5,
      half,
      ceiling,
      [bridgeDoor(4.65), { at: 7.84, width: 3.62, bottom: 1.04, top: 2.47 }],
      true,
    );
  }

  const room = parts.finish(`bridge-${id}-deck`, palette);
  room.add(panes.finish(`bridge-${id}-windows`, palette));
  room.add(bridgeFurnishings(id, palette), hatches.group);
  anchor(room, "aft-deck-entry", [0, 0, aft], Math.PI);
  anchor(room, id === "service" ? "weather-deck-entry" : "forward-deck-entry", [
    id === "service" ? 0 : 8.1,
    0,
    bow,
  ]);
  anchor(room, "port-deck-entry", [-half, 0, -5.3], -Math.PI / 2);
  anchor(room, "starboard-deck-entry", [half, 0, -5.3], Math.PI / 2);
  return room;
}

function bridgeFurnishings(id: BridgeDeck, palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  const room = new Group();
  room.name = `bridge-${id}-furnishings`;
  if (id === "service") {
    for (const x of [-8.6, 8.6]) {
      parts.block("steel", [4.8, 0.25, 3.2], [x, 0.125, -5.9], 0.025);
      tube(parts, "hull", [x, 0.96, -7.1], [x, 0.96, -4.7], 0.64);
      tube(parts, "steel", [x, 0.96, -7.26], [x, 0.96, -6.98], 0.71);
      for (const z of [-6.75, -5.1]) parts.block("seam", [0.79, 0.25, 0.25], [x, 0.375, z], 0.015);
      for (const dx of [-1.15, 1.15]) {
        tube(parts, "red", [x + dx, 0.32, -7.3], [x + dx, 2.68, -7.3], 0.105);
        tube(parts, "red", [x + dx, 2.68, -7.3], [x + dx, 2.68, -12.5], 0.105);
        for (const y of [0.58, 1.56, 2.62])
          tube(parts, "steel", [x + dx, y - 0.04, -7.3], [x + dx, y + 0.04, -7.3], 0.15);
        parts.block("steel", [0.58, 0.37, 0.38], [x + dx, 1.16, -4.75], 0.02);
        tube(parts, "steel", [x + dx * 0.44, 1.16, -4.75], [x + dx, 1.16, -4.75], 0.09);
      }
      parts.block("seam", [4.2, 1.04, 0.71], [x, 0.52, -10.68], 0.035);
      parts.block("timber", [4.25, 0.09, 0.84], [x, 1.08, -10.68], 0.02);
      for (const dx of [-1.55, -0.53, 0.49, 1.51]) {
        parts.block("steel", [0.92, 0.65, 0.062], [x + dx, 0.61, -10.28], 0.012);
        parts.block("seam", [0.23, 0.035, 0.067], [x + dx, 0.82, -10.24], 0);
      }
      const valve = new TorusGeometry(0.25, 0.035, 8, 20);
      valve.translate(x - 1.15, 1.13, -7.14);
      parts.add("safety", valve);
      parts.block("safety", [0.42, 0.046, 0.046], [x - 1.15, 1.13, -7.14], 0);
      parts.block("rubber", [3.32, 0.022, 1.58], [x, 0.021, -3.41], 0.01);
      parts.block("steel", [3.75, 0.75, 0.075], [x, 1.61, -10.98], 0.015);
      for (const dx of [-1.44, -0.88, 0.2, 0.72, 1.38]) {
        tube(parts, "seam", [x + dx, 1.33, -10.9], [x + dx + 0.14, 1.84, -10.9], 0.032);
        parts.block("steel", [0.14, 0.085, 0.052], [x + dx + 0.14, 1.84, -10.88], 0.012);
      }
    }
    for (const x of [-2.48, 2.48]) parts.block("safety", [0.065, 0.012, 7.25], [x, 0.021, 7.63], 0);
    for (let x = -1.85; x < 2; x += 0.125)
      parts.block("steel", [0.045, 0.018, 0.31], [x, 0.018, 6.77], 0);
    seat(room, storageRack(palette), [11.28, 0.014, 0.42], -Math.PI / 2);
    seat(room, storageRack(palette), [-10.78, 0.014, 4.56], Math.PI / 2);
    seat(room, crate(palette), [7.12, 0.014, 0.88], 0.22).scale.setScalar(0.73);
    seat(room, barrels(palette), [-9.67, 0.014, -9.1], 0.31).scale.setScalar(0.8);
  } else if (id === "operations") {
    for (const x of [-6.9, 6.9]) {
      parts.block("hull", [3.7, 0.96, 1.3], [x, 0.48, -2.4], 0.035);
      parts.block("timber", [4.1, 0.11, 1.53], [x, 1.01, -2.4], 0.02);
      paperChart(parts, x + 0.58, 1.065, -2.4);
      parts.block("seam", [0.52, 0.19, 0.37], [x - 1.13, 1.16, -2.49], 0.021);
      parts.block("instrument", [0.29, 0.055, 0.025], [x - 1.19, 1.17, -2.295], 0);
      tube(parts, "steel", [x - 1.33, 1.25, -2.62], [x - 1.33, 1.52, -2.62], 0.013);
      for (const dx of [-1.25, 0, 1.25]) {
        parts.block("seam", [1.09, 2.03, 0.7], [x + dx, 1.015, -9.5], 0.027);
        parts.block("steel", [0.98, 1.75, 0.045], [x + dx, 1.09, -9.126], 0);
        parts.block("instrument", [0.55, 0.33, 0.024], [x + dx, 1.51, -9.087], 0);
        for (const y of [0.64, 0.88, 1.1])
          parts.block("seam", [0.72, 0.06, 0.027], [x + dx, y, -9.084], 0);
      }
      bridgeChair(parts, x - 0.75, -1.19, Math.PI);
      bridgeChair(parts, x + 0.75, -1.19, Math.PI);
    }
    seat(room, storageRack(palette), [9.97, 0.014, 1.57], -Math.PI / 2);
    seat(room, storageRack(palette), [-9.73, 0.014, -4.05], Math.PI / 2);
    parts.block("seam", [0.06, 0.89, 1.38], [10.77, 1.48, 2.67], 0.012);
    for (const z of [2.3, 2.65, 2.99])
      parts.block("stencil", [0.014, 0.57, 0.25], [10.731, 1.54, z], 0);
  } else {
    for (const x of [-6.75, 6.75]) {
      for (const z of [-7.5, 1.7]) {
        for (const y of [0.48, 1.55]) {
          parts.block("steel", [0.89, 0.11, 2.02], [x, y, z], 0.018);
          parts.block("stencil", [0.8, 0.13, 1.92], [x, y + 0.1, z], 0.025);
          parts.block("hull", [0.77, 0.13, 1.34], [x, y + 0.17, z + 0.23], 0.026);
          parts.block("stencil", [0.66, 0.14, 0.35], [x, y + 0.224, z - 0.72], 0.065);
          parts.block("red", [0.71, 0.069, 0.3], [x, y + 0.26, z + 0.72], 0.023);
        }
        for (const dx of [-0.46, 0.46])
          for (const dz of [-1.01, 1.01])
            parts.block("steel", [0.06, 1.76, 0.07], [x + dx, 0.88, z + dz], 0);
        for (let y = 0.27; y <= 1.6; y += 0.24)
          parts.block("steel", [0.42, 0.045, 0.065], [x, y, z - 1.035], 0);
        for (const dx of [-0.21, 0.21])
          parts.block("steel", [0.051, 1.76, 0.07], [x + dx, 0.88, z - 1.035], 0);
        parts.block("timber", [0.088, 2.62, 1.22], [x * 1.35, 1.32, z], 0.018);
        parts.block("seam", [0.68, 0.29, 0.51], [x + 0.02, 0.193, z + 0.54], 0.031);
        parts.block("steel", [0.14, 0.04, 0.032], [x + 0.02, 0.27, z + 0.806], 0.01);
      }
      for (const dx of [-0.82, 0, 0.82]) {
        parts.block("steel", [0.79, 1.9, 0.52], [x + dx, 0.95, -10.35], 0.022);
        parts.block("seam", [0.07, 0.18, 0.035], [x + dx + 0.22, 1.02, -10.067], 0);
      }
      parts.block("timber", [1.94, 0.09, 0.78], [x, 0.81, -2.75], 0.018);
      for (const dx of [-0.86, 0.86])
        parts.block("steel", [0.075, 0.79, 0.7], [x + dx, 0.395, -2.75], 0.012);
      bridgeChair(parts, x, -1.88, Math.PI);
      parts.block("cream", [0.17, 0.072, 0.16], [x - 0.32, 0.89, -2.83], 0.02);
    }
    parts.block("rubber", [0.99, 0.022, 2.4], [-6.75, 0.022, 4.46], 0.012);
    seat(room, storageRack(palette), [8.9, 0.014, 4.23], -Math.PI / 2);
  }
  room.add(parts.finish("fixed-fittings", palette));
  return room;
}

function safetyStation(parts: Parts, x: number, z: number): void {
  const y = 0.94;
  for (const dy of [-0.25, 0.25]) {
    parts.block("steel", [0.68, 0.075, 0.048], [x, y + dy, z - 0.183], 0.009);
    for (const dx of [-0.315, 0.315])
      parts.block("steel", [0.027, 0.028, 0.036], [x + dx, y + dy, z - 0.163], 0.004);
  }
  parts.block("red", [0.62, 0.75, 0.2], [x, y, z - 0.069], 0.012);
  parts.block("red", [0.65, 0.037, 0.236], [x, y + 0.377, z - 0.058], 0.008);
  parts.block("rubber", [0.573, 0.706, 0.022], [x, y, z + 0.033], 0.005);
  parts.block("red", [0.553, 0.684, 0.035], [x, y, z + 0.052], 0.008);
  for (const dy of [-0.225, 0.225]) {
    parts.block("seam", [0.047, 0.082, 0.02], [x - 0.263, y + dy, z + 0.074], 0.004);
    tube(
      parts,
      "steel",
      [x - 0.278, y + dy - 0.042, z + 0.084],
      [x - 0.278, y + dy + 0.042, z + 0.084],
      0.013,
    );
  }
  parts.block("seam", [0.07, 0.126, 0.017], [x + 0.214, y - 0.015, z + 0.075], 0.008);
  parts.block("steel", [0.022, 0.087, 0.019], [x + 0.213, y - 0.006, z + 0.09], 0.004);
  parts.block("seam", [0.23, 0.084, 0.01], [x - 0.031, y + 0.223, z + 0.071], 0.004);
  const legend = [
    ["111", "100", "110", "100", "100"],
    ["111", "010", "010", "010", "111"],
    ["110", "101", "110", "101", "101"],
    ["111", "100", "110", "100", "111"],
  ];
  for (const [letter, rows] of legend.entries())
    for (const [row, pixels] of rows.entries())
      for (const [column, pixel] of [...pixels].entries())
        if (pixel === "1")
          parts.block(
            "stencil",
            [0.0108, 0.0108, 0.002],
            [x - 0.113 + letter * 0.044 + column * 0.011, y + 0.245 - row * 0.011, z + 0.077],
            0,
          );
  parts.block("steel", [0.19, 0.041, 0.01], [x - 0.012, y - 0.233, z + 0.071], 0.004);
  for (const dy of [-0.226, -0.24])
    parts.block("seam", [0.12, 0.004, 0.002], [x - 0.012, y + dy, z + 0.077], 0);
}

function storageRack(palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  for (const x of [-0.94, 0.94])
    for (const z of [-0.29, 0.29]) parts.block("steel", [0.064, 1.81, 0.063], [x, 0.905, z], 0);
  for (const y of [0.18, 0.7, 1.22, 1.77]) {
    parts.block("steel", [1.89, 0.068, 0.62], [0, y, 0], 0);
    parts.block("steel", [1.89, 0.105, 0.036], [0, y + 0.045, 0.293], 0);
  }
  for (const [x, floor, width, height, finish] of [
    [-0.43, 0.214, 0.7, 0.34, "hull"],
    [0.43, 0.214, 0.63, 0.36, "red"],
    [-0.46, 0.734, 0.55, 0.3, "safety"],
    [0.34, 0.734, 0.79, 0.29, "hull"],
    [-0.35, 1.254, 0.94, 0.29, "timber"],
    [0.56, 1.254, 0.49, 0.25, "steel"],
  ] as const) {
    parts.block(finish, [width, height, 0.46], [x, floor + height / 2, 0.02], 0.024);
    parts.block("seam", [width * 0.43, 0.045, 0.029], [x, floor + height * 0.65, 0.258], 0);
  }
  return parts.finish("secured-storage-rack", palette);
}

function paperChart(parts: Parts, x: number, y: number, z: number): void {
  parts.block("stencil", [1.18, 0.014, 0.79], [x, y + 0.007, z], 0);
  for (const dx of [-0.36, -0.12, 0.12, 0.36])
    parts.block("steel", [0.009, 0.008, 0.61], [x + dx, y + 0.017, z], 0);
  for (const dz of [-0.22, 0, 0.22])
    parts.block("steel", [0.98, 0.008, 0.009], [x, y + 0.019, z + dz], 0);
  beam(parts, "red", [x - 0.42, y + 0.026, z - 0.19], [x + 0.32, y + 0.026, z + 0.22], 0.014);
  parts.block("seam", [0.124, 0.02, 0.3], [x + 0.62, y + 0.012, z + 0.2], 0.012);
}

function bridgeChair(parts: Parts, x: number, z: number, yaw = 0): void {
  tube(parts, "steel", [x, 0.044, z], [x, 0.565, z], 0.093);
  tube(parts, "rubber", [x, 0.039, z], [x, 0.086, z], 0.24);
  parts.block("rubber", [0.53, 0.13, 0.56], [x, 0.63, z], 0.045);
  parts.block("rubber", [0.52, 0.54, 0.1], [x, 0.89, z - 0.23 * Math.cos(yaw)], 0.045);
  for (const dx of [-0.29, 0.29]) {
    parts.block("steel", [0.038, 0.16, 0.035], [x + dx, 0.68, z], 0);
    parts.block("rubber", [0.06, 0.044, 0.32], [x + dx, 0.762, z], 0.012);
  }
}

function bridgeConsole(parts: Parts, x: number, z: number): void {
  parts.block("seam", [2.04, 0.71, 0.78], [x, 0.37, z], 0.045);
  parts.block("steel", [2.12, 0.15, 1.05], [x, 0.8, z], 0.028, 0);
  const screen = new BoxGeometry(1.48, 0.41, 0.068);
  screen.rotateX(-0.67);
  screen.translate(x - 0.05, 1.05, z + 0.19);
  parts.add("seam", screen);
  for (const side of [-0.45, 0.4]) {
    const display = new BoxGeometry(0.58, 0.26, 0.025);
    display.rotateX(-0.67);
    display.translate(x + side, 1.055, z + 0.153);
    parts.add("instrument", display);
    const screenMark = (slot: Finish, sx: number, sy: number, width: number, height: number) => {
      const detail = new BoxGeometry(width, height, 0.002);
      detail.translate(sx, sy, slot === "steel" ? -0.014 : -0.016).rotateX(-0.67);
      detail.translate(x + side, 1.055, z + 0.153);
      parts.add(slot, detail);
    };
    if (side < 0) {
      for (const y of [-0.07, -0.018, 0.036, 0.087]) screenMark("steel", -0.067, y, 0.35, 0.004);
      for (const u of [-0.221, -0.12, -0.016, 0.082]) screenMark("steel", u, 0.006, 0.004, 0.167);
      for (const [u, y] of [
        [-0.207, -0.042],
        [-0.13, -0.013],
        [-0.047, -0.035],
        [0.04, 0.015],
        [0.112, 0.064],
      ] as const)
        screenMark("safety", u, y, 0.02, 0.012);
    } else {
      for (const [i, height] of [0.03, 0.074, 0.06, 0.117, 0.088, 0.133].entries())
        screenMark("stencil", -0.22 + 0.052 * i, -0.071 + height / 2, 0.025, height);
      screenMark("steel", -0.09, -0.079, 0.37, 0.006);
    }
    for (const [i, width] of [0.1, 0.067, 0.08, 0.052].entries())
      screenMark("stencil", 0.198, 0.068 - i * 0.038, width, 0.006);
    for (let column = 0; column < 5; column++)
      parts.block(
        "safety",
        [0.023, 0.012, 0.026],
        [x + side - 0.19 + column * 0.075, 0.885, z - 0.321],
        0,
      );
  }
  for (const dx of [-0.77, 0.81]) {
    tube(parts, "steel", [x + dx, 0.88, z - 0.21], [x + dx, 0.94, z - 0.21], 0.057);
  }
}

function pilothouse(palette: Palette, hatchAngle: number): Group {
  const parts = new StaticKitMesh<Finish>();
  const panes = new StaticKitMesh<Finish>();
  const hatches = { group: new Group(), palette, angle: hatchAngle };
  hatches.group.name = "weather-hatches";
  bridgeFloor(parts, 12.65, -12.7, 7.32, -1.13);
  bridgeFloor(parts, 10.96, -5.81, 5.84, -1.13, true);
  parts.block("cream", [22.3, 0.27, 11.95], [0, 3.06, 0.0], 0.045);
  parts.block("cream", [23.14, 0.14, 12.25], [0, 3.22, 0.13], 0.04);
  const roof = new BoxGeometry(23.14, 0.052, 12.25);
  roof.translate(0, 3.314, 0.13);
  const roofUv = roof.getAttribute("uv");
  const roofPosition = roof.getAttribute("position");
  const roofNormal = roof.getAttribute("normal");
  for (let i = 0; i < roofUv.count; i++) {
    if (Math.abs(roofNormal.getY(i)) > 0.5)
      roofUv.setXY(i, roofPosition.getX(i) / 3.3, roofPosition.getZ(i) / -3.3);
  }
  parts.add("deck", roof);
  parts.block("cream", [22.15, 0.69, 0.26], [0, 0.345, 5.73], 0.02);
  parts.block("cream", [22.15, 0.32, 0.56], [0, 2.9, 5.99], 0.02);
  parts.block("steel", [22.76, 0.11, 0.64], [0, 2.88, 6.37], 0.023);
  for (const x of [-11, 11]) {
    bridgeWall(
      parts,
      panes,
      "z",
      x,
      -5.86,
      5.74,
      3.04,
      [
        bridgeDoor(-4.65),
        ...[-2.6, -0.6, 1.4, 3.4, 4.97].map((z) => ({
          at: z,
          width: 1.31,
          bottom: 0.69,
          top: 2.64,
        })),
      ],
      false,
      hatches,
    );
    beam(parts, "steel", [x, 0.68, 5.73], [x, 2.74, 6.28], 0.17);
    rails(parts, x * 1.13, -12.55, x * 1.13, 7.16, 0);
    for (const z of [-8.6, -3.2, 2.8, 5.1])
      beam(parts, "steel", [x * 1.1, -0.17, z], [x * 0.881, -1.1, z], 0.17);
    parts.block("seam", [0.63, 0.12, 3.16], [x * 1.105, 0.016, -2.85], 0.02);
  }
  rails(parts, -12.43, -12.55, 12.43, -12.55, 0);
  rails(parts, -12.43, 7.16, 12.43, 7.16, 0);
  bridgeWall(parts, panes, "x", -5.86, -11, 11, 3.04, [bridgeDoor(0)], false, hatches);
  for (let x = -11; x <= 11.01; x += 2.2)
    beam(parts, "steel", [x, 0.68, 5.73], [x, 2.74, 6.28], 0.104);
  const front = new BoxGeometry(21.97, 2.13, 0.036);
  front.rotateX(0.261);
  front.translate(0, 1.71, 6.005);
  panes.add("glass", front);
  for (const z of [-3.25, 0.28, 3.84])
    parts.block("steel", [21.96, 0.15, 0.24], [0, 2.85, z], 0.02);
  const helm = new TorusGeometry(0.25, 0.035, 8, 24);
  helm.rotateX(-0.24);
  helm.translate(0, 1.16, 4.37);
  parts.add("steel", helm);
  parts.block("steel", [0.48, 0.038, 0.07], [0, 1.16, 4.37], 0.015);
  for (const x of [-8.8, -2.2, 0, 2.2, 8.8]) bridgeConsole(parts, x, 4.83);
  for (const x of [-8.8, 0, 8.8]) {
    bridgeChair(parts, x, 3.64);
    fixture(parts, x, 2.87, 1.89, true);
  }
  for (const x of [-6.9, 6.9]) {
    parts.block("seam", [3.05, 0.87, 1.34], [x, 0.435, -3.36], 0.034);
    parts.block("timber", [3.21, 0.1, 1.49], [x, 0.92, -3.36], 0.03);
    paperChart(parts, x - 0.25, 0.97, -3.37);
    parts.block("seam", [0.43, 0.14, 0.36], [x + 0.98, 1.04, -3.7], 0.024);
    parts.block("instrument", [0.26, 0.06, 0.024], [x + 0.98, 1.05, -3.513], 0);
    bridgeChair(parts, x + 0.42, -2.08, Math.PI);
    fixture(parts, x, 2.87, -3.22, true);
  }
  for (const x of [-5.25, 5.25]) {
    parts.block("steel", [0.82, 0.11, 0.75], [x, 0.067, 3.95], 0.015);
    tube(parts, "seam", [x, 0.115, 3.95], [x, 1.01, 3.95], 0.14);
    parts.block("steel", [0.86, 0.18, 0.54], [x, 1.01, 3.95], 0.033);
    parts.block("instrument", [0.38, 0.014, 0.245], [x, 1.104, 3.97], 0.019);
  }
  const cabin = parts.finish("bridge-wheelhouse", palette);
  cabin.add(panes.finish("bridge-panoramic-glazing", palette), hatches.group);
  anchor(cabin, "conning-position", [0, 1.75, 2.0]);
  anchor(cabin, "pilothouse-port-door", [-11, 0, -4.65], -Math.PI / 2);
  anchor(cabin, "pilothouse-starboard-door", [11, 0, -4.65], Math.PI / 2);
  return cabin;
}

function bridgeRoof(palette: Palette): Group {
  const roof = new StaticKitMesh<Finish>();
  // Stack plinth lands on the crew-deck roof. The pilothouse has its own lower aft wall.
  roof.block("steel", [5.63, 0.32, 4.4], [5.7, 10.26, -8.75], 0.035);
  roof.block("red", [4.57, 6.14, 4.18], [5.7, 13.48, -8.75], 0.085);
  roof.block("seam", [4.82, 2.08, 4.34], [5.7, 17.56, -8.75], 0.075);
  // Livery band above the starboard louver: white paint with the safety accent stripe.
  roof.block("cream", [4.6, 0.76, 4.21], [5.7, 16.02, -8.75], 0.06);
  roof.block("safety", [4.62, 0.17, 4.23], [5.7, 16.02, -8.75], 0.03);
  roof.block("red", [0.105, 1.59, 2.64], [7.99, 14.76, -8.74], 0.025);
  roof.block("seam", [0.09, 1.41, 2.44], [8.05, 14.76, -8.74], 0.018);
  for (let y = 14.14; y < 15.41; y += 0.15)
    roof.block("red", [0.14, 0.04, 2.39], [8.118, y, -8.74], 0.01);
  for (const x of [4.35, 7.05]) {
    const exhaust = new CylinderGeometry(0.59, 0.65, 1.02, 16, 1, true);
    exhaust.translate(x, 18.79, -8.75);
    roof.add("steel", exhaust);
    tube(roof, "seam", [x, 18.43, -8.75], [x, 18.56, -8.75], 0.69);
    tube(roof, "seam", [x, 18.37, -8.75], [x, 18.5, -8.75], 0.53);
  }
  for (const y of [10.8, 12.7, 14.6, 16.38]) {
    roof.block("steel", [4.7, 0.058, 0.045], [5.7, y, -6.64], 0);
    for (const x of [3.375, 8.025]) roof.block("steel", [0.046, 0.056, 4.24], [x, y, -8.75], 0);
  }
  for (let z = -4; z < 3.9; z += 2.02) {
    for (const x of [-8.8, 8.8]) {
      roof.block("cream", [0.94, 0.31, 0.83], [x, 13.58, z], 0.025);
      for (let y = 13.47; y < 13.71; y += 0.075)
        roof.block("seam", [0.76, 0.024, 0.038], [x, y, z + 0.43], 0);
    }
  }
  const mastZ = -1.8;
  tube(roof, "cream", [-3.2, 13.36, mastZ], [-3.2, 22.7, mastZ], 0.46, 0.08);
  for (const height of [16.1, 18.55, 21.4]) {
    beam(roof, "cream", [-6.0, height, mastZ], [-0.42, height, mastZ], 0.08);
    beam(roof, "steel", [-5.75, height, mastZ], [-3.2, height - 1.1, mastZ], 0.046);
    beam(roof, "steel", [-0.72, height, mastZ], [-3.2, height - 1.1, mastZ], 0.046);
    for (const x of [-5.55, -0.91]) {
      tube(roof, "steel", [x, height, mastZ], [x, height + 1.4, mastZ], 0.031);
      roof.block("beacon", [0.15, 0.18, 0.15], [x, height + 0.13, mastZ], 0);
    }
  }
  roof.block("beacon", [0.23, 0.25, 0.23], [-3.2, 22.75, mastZ], 0);
  roof.block("cream", [5.16, 0.18, 0.33], [1.78, 16.38, 1.8], 0.02);
  tube(roof, "steel", [1.78, 13.38, 1.8], [1.78, 16.43, 1.8], 0.27, 0.18);
  for (const [x, z] of [
    [5.88, 1.8],
    [-7.78, -2.9],
  ] as const) {
    tube(roof, "steel", [x, 13.38, z], [x, 13.93, z], 0.38, 0.24);
    const dome = new SphereGeometry(0.68, 16, 10);
    dome.scale(1, 0.82, 1);
    dome.translate(x, 14.2, z);
    roof.add("cream", dome);
  }
  rails(roof, -11.35, 6.05, 11.35, 6.05, 13.44);
  for (const x of [-11.35, 11.35]) {
    rails(roof, x, -5.71, x, 6.05, 13.44);
    for (const z of [-4.82, 4.9]) fixture(roof, x * 0.96, 13.65, z);
    roof.block(x < 0 ? "beacon" : "starboard-beacon", [0.22, 0.27, 0.22], [x, 13.71, 5.95], 0);
  }
  for (const x of [-12.9, 12.9]) {
    const raftZ = -9.4;
    const side = Math.sign(x);
    const canister = new CapsuleGeometry(0.36, 1.96, 5, 16, 1);
    canister.rotateX(Math.PI / 2).translate(x, 4.82, raftZ);
    roof.add("cream", canister);
    for (const z of [raftZ - 0.78, raftZ + 0.78]) {
      tube(roof, "seam", [x, 4.82, z - 0.042], [x, 4.82, z + 0.042], 0.375);
      roof.block("steel", [0.57, 0.11, 0.16], [x, 4.42, z], 0.014);
      roof.block("steel", [0.26, 0.075, 0.19], [x, 4.135, z], 0.01);
      beam(roof, "steel", [x + side * 0.15, 4.43, z], [x, 4.16, z], 0.072);
      beam(roof, "steel", [x - side * 0.15, 4.43, z], [x, 4.16, z], 0.072);
      roof.block("steel", [0.048, 0.093, 0.12], [x + side * 0.374, 4.82, z], 0.008);
    }
    roof.block("red", [0.048, 0.14, 0.33], [x + side * 0.354, 4.84, raftZ], 0.008);
    roof.block("stencil", [0.012, 0.023, 0.244], [x + side * 0.38, 4.86, raftZ], 0);
  }
  return roof.finish("funnel-mast-and-deck-equipment", palette);
}

function bridgeExteriorStair(palette: Palette): Group {
  const parts = new StaticKitMesh<Finish>();
  const x = 12.83;
  const foot = -13.1;
  const head = -9.02;
  parts.block("deck", [2.0, 0.2, 1.32], [12.95, 7.0, -8.36], 0);
  parts.block("deck", [0.28, 0.2, 1.26], [13.69, 4.0, -13.57], 0);
  rails(parts, 13.79, head, 13.79, -7.71, 7.1);
  rails(parts, 11.82, -7.71, 13.79, -7.71, 7.1);
  beam(parts, "steel", [13.77, 6.92, -8.36], [11.04, 4.13, -8.36], 0.18);
  const landing = parts.finish("starboard-companionway", palette);
  seat(landing, stairs(palette, 3, head - foot), [x, 4.1, (foot + head) / 2], Math.PI);
  return landing;
}

function bridgePalette(palette: Palette): Palette {
  const glass = palette.glass.clone();
  glass.setValues({ roughness: 0.21, transparent: true, opacity: 0.23, depthWrite: false });
  const red = palette.red.clone();
  red.setValues({
    color: 0xa73728,
    roughness: 0.62,
    metalness: 0.05,
    map: palette.cream.map,
    normalMap: palette.cream.normalMap,
  });
  return { ...palette, glass, red };
}

function bridge(palette: Palette, hatchAngle: number, onHull = false): Group {
  const group = new Group();
  group.name = "bridge-superstructure";
  for (const deck of Object.values(bridgeDecks))
    seat(group, bridgeRoom(deck.id, palette, hatchAngle, true, onHull), [0, deck.y, 0]);
  seat(group, pilothouse(palette, hatchAngle), [0, 10.1, 0]);
  for (const [x, y, rise, yaw] of [
    [-1.13, 0, 4.1, 0],
    [1.13, 4.1, 3.0, Math.PI],
    [-1.13, 7.1, 3.0, 0],
  ] as const) {
    const flight = seat(group, stairs(palette, rise, bridgeStairRun), [x, y, 0], yaw);
    flight.name = `bridge-stair-flight-${y}`;
  }
  group.add(bridgeRoof(palette), bridgeExteriorStair(palette));
  anchor(group, "funnel-outlet", [5.7, 19.3, -8.75]);
  anchor(group, "navigation-beacon", [-3.2, 22.75, -1.8]);
  anchor(group, "entry", [-10.5, 0, 13.45]);
  return group;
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
  aft: Group,
): Group {
  const group = new Group();
  seat(group, hull(palette), [0, 0, 0]);
  seat(group, aft, [0, deckHeight, bridgeZ]);
  seat(group, foredeck(palette), [0, deckHeight + forecastleRise(fore(51)), fore(51)]);
  const deckCrane = crane(palette, 32);
  for (const z of bay(16)) seat(group, deckCrane, [-11.7, deckHeight, z], 1.66);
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
  seat(group, corridor(palette, cargoBay), [14.7, lowerDeck, 33.9 + cargoBay / 2]);
  const walkway = catwalk(palette);
  const companionway = stairs(palette);
  const dressing = new StaticKitMesh<Finish>();
  for (const [center, centers] of [
    [-15, [-29, -19, -9, 1, 11, 21, 31]],
    [14.77, [-21, -11, -1, 9, 19, 29]],
  ] as const) {
    for (const z of centers.flatMap(bay)) {
      seat(group, walkway, [center, 9.75, z]);
      for (const x of [center - 1.15, center + 1.15]) {
        for (const dz of [-3.55, 3.55])
          beam(dressing, "steel", [x, deckHeight, z + dz], [x, 9.75, z + dz], 0.13);
      }
    }
  }
  seat(group, companionway, [-15.0, deckHeight, fore(38.6)]);
  seat(group, companionway, [-15.0, deckHeight, -36.6], Math.PI);
  seat(group, companionway, [14.77, deckHeight, fore(36.6)]);
  seat(group, companionway, [14.77, deckHeight, -28.6], Math.PI);
  const aftStair = stairs(palette, 4.1);
  for (const x of [-11.2, 11.2]) seat(group, aftStair, [x, deckHeight, -32.1]);
  seat(group, companionway, [14.7, lowerDeck, fore(36.5)], Math.PI).scale.y =
    (deckHeight - lowerDeck) / 2.75;
  // Guard and coaming around the starboard deck opening over the lower flight. Its forward end is the way in.
  // Forward of z 37.2 the flight handrail guards the edge.
  const well = 33.9 + cargoBay;
  rails(dressing, 13.72, well, 13.72, well + 3.3, deckHeight);
  rails(dressing, 13.72, well, 17.0, well, deckHeight);
  dressing.block("steel", [0.06, 0.25, 5.2], [13.72, deckHeight + 0.125, well + 2.6], 0.01);
  dressing.block("steel", [3.28, 0.25, 0.06], [15.36, deckHeight + 0.125, well], 0.01);
  // Each flight's handrails step out to the wider catwalk rails at its top landing.
  for (const [x, z] of [
    [-15, fore(36)],
    [-15, -34],
    [14.77, fore(34)],
    [14.77, -26],
  ] as const)
    for (const side of [-1, 1])
      for (const height of [0.52, 1.05])
        tube(
          dressing,
          "safety",
          [x + side * 0.87, 9.75 + height, z],
          [x + side * 1.15, 9.75 + height, z],
          0.032,
        );
  const colors = [
    "#9d4e3b",
    "#4d657e",
    "#4b6557",
    "#7b7665",
    "#854638",
    "#2c5684",
    "#b9b6ac",
    "#c06a2c",
  ];
  const containers = colors.map((color, i) => {
    const container = loadContainer(color);
    const marks = new StaticKitMesh<Finish>();
    for (const side of [-1, 1]) {
      // The owner plate sits on the rib crowns, keeping the stencil legible across corrugations.
      marks.block("hatch", [0.022, 0.68, 1.52], [side * 1.25, 1.84, 1.72], 0);
      lettering(marks, i % 2 ? "ATL" : "TN", 0.44, (u) => [
        new Vector3(side * 1.265, 1.84, 1.72 - side * u),
        new Vector3(0, 0, -side),
      ]);
    }
    container.add(marks.finish("owner-plates", palette));
    return container;
  });
  const tierHeight = containers[0]?.getObjectByName("stack-top")?.position.y;
  if (!tierHeight) throw new Error("Missing container stack contact");
  // Forty-foot bays leave a continuous inspection aisle and a transverse passage under each bridge.
  const rows = [-10.4, -7.65, -4.9, -2.15, 0.6, 3.35, 7.35, 10.1];
  const bays = [-86, -72.5, -25, -11.5, 2, 15.5, 29, 42.5, 56, 69.5, 83];
  const gantry = new StaticKitMesh<Finish>();
  gantry.block("steel", [24, 0.18, 0.88], [0, 4.32, 0], 0);
  for (const z of [-0.39, 0.39]) {
    rails(gantry, -11.9, z, 11.9, z, 4.41);
    for (const x of [-11.6, -5.8, 0, 8.9, 11.6]) beam(gantry, "hull", [x, 0, z], [x, 4.3, z], 0.16);
    for (const x of [-11.6, -5.8, 0]) beam(gantry, "steel", [x, 1.9, z], [x + 2.7, 4.26, z], 0.12);
  }
  for (const x of [-12.05, -11.55]) tube(gantry, "steel", [x, 0, 0], [x, 5.46, 0], 0.03);
  for (let y = 0.3; y <= 4.45; y += 0.3)
    tube(gantry, "steel", [-12.05, y, 0], [-11.55, y, 0], 0.025);
  const bridgeFrame = gantry.finish("lashing-bridge", palette);
  for (const [i, z] of bays.entries()) {
    if (bays[i + 1] === z + 13.5) {
      const center = z + 6.75;
      seat(group, bridgeFrame, [0, deckHeight, center]);
      dressing.block("hatch", [1.45, 0.48, 0.08], [5.35, deckHeight + 4.69, center + 0.39], 0.02);
      lettering(dressing, String(i * 2 + 2).padStart(2, "0"), 0.3, (u) => [
        new Vector3(5.35 + u, deckHeight + 4.69, center + 0.44),
        new Vector3(1, 0, 0),
      ]);
      dressing.block("lamp", [0.54, 0.07, 0.24], [5.35, deckHeight + 4.19, center], 0);
    }
    for (const [row, x] of rows.entries()) {
      const craneBay = z === 15.5 || z === 56;
      if ((craneBay && x < -6) || (z === 83 && x > 4)) continue;
      const tiers = craneBay || z === 83 ? 2 : 3 + Number((i + row) % 4 !== 0 && Math.abs(x) < 9);
      for (let tier = 0; tier < tiers; tier++) {
        const paint = (i * 7 + row * 3 + tier * tier + seed) % colors.length;
        const box = containers[paint];
        if (!box) throw new Error("Missing container finish");
        seat(group, box, [x, deckHeight + tier * tierHeight, z], (row % 2) * Math.PI).scale.z =
          z === 83 ? 1 : 2;
      }
      for (const end of [-1, 1]) {
        const face = z + end * (z === 83 ? 3.04 : 6.08);
        for (const side of [-1, 1])
          tube(
            dressing,
            "steel",
            [x - side * 1.1, deckHeight, face + end * 0.2],
            [x + side * 1.18, deckHeight + 2.55, face],
            0.022,
          );
      }
    }
  }
  const box = crate(palette);
  const drum = barrels(palette);
  for (const x of [-7.15, 7.15]) {
    dressing.block("steel", [2.2, 0.17, 1.33], [x, deckHeight + 0.085, -94], 0.025);
    tube(dressing, "steel", [x - 0.88, 7.49, -94], [x + 0.88, 7.49, -94], 0.29);
    tube(dressing, "timber", [x - 0.53, 7.49, -94], [x + 0.53, 7.49, -94], 0.35);
    for (const dx of [-0.85, 0.85])
      dressing.block("hull", [0.255, 0.63, 0.81], [x + dx, 7.477, -94], 0.025);
  }
  seat(group, drum, [-9.8, deckHeight, -62.94], 0.53);
  seat(group, box, [9.98, deckHeight, -63.35], -0.13);
  for (let z = -31; z < fore(42); z += 2.2) {
    for (const x of [-11.9, 4.79, 5.97, 12.1])
      dressing.block("safety", [0.09, 0.012, 0.87], [x, deckHeight + 0.012, z], 0);
  }
  for (const side of [-1, 1]) {
    for (const z of [-31, -21, -11, -1, 9, 19, 29, 42, 50, 57].flatMap(bay)) {
      const x = side * (halfBeam(z) - 0.69);
      const y = deckHeight + forecastleRise(z);
      dressing.block("lamp", [0.22, 0.13, 0.47], [x, y + 0.66, z], 0);
      dressing.block("steel", [0.18, 0.71, 0.23], [x, y + 0.355, z], 0);
    }
    for (const z of [-61, -46, 48, 59].map(fore)) {
      const x = side * (z > fore(54) ? 6.3 : z > fore(44) ? 11.5 : 13.5);
      tube(
        dressing,
        "seam",
        [x, deckHeight + forecastleRise(z), z],
        [x, deckHeight + forecastleRise(z) + 0.92, z],
        0.43,
      );
      tube(
        dressing,
        "safety",
        [x, deckHeight + forecastleRise(z) + 0.82, z],
        [x, deckHeight + forecastleRise(z) + 0.94, z],
        0.45,
      );
    }
  }
  group.add(dressing.finish("deck-fixtures-and-markings", palette));
  anchor(group, "waterline-origin", [0, 0, 0]);
  return group;
}

export async function buildCargoShip(id: Module, options: ICargoShipBuild): Promise<Group> {
  const { palette, map, normalMap } = await materials(options.accent, options.wet === true);
  const container = (accent: string, open = false) => {
    const group = buildLogistics("container", { seed: options.seed, accent, scale: 1, open });
    for (const slot of ["accent", "lightPaint", "base"]) {
      for (const material of staticKitMaterials(group).get(slot) ?? []) {
        material.setValues({
          map,
          normalMap,
          roughness: options.wet === true ? 0.5 : 0.88,
          metalness: 0.08,
        });
        material.normalScale.setScalar(0.29);
      }
    }
    anchor(group, "stack-top", [0, new Box3().setFromObject(group).max.y, 0]);
    return group;
  };
  const aft = bridgePalette(palette);
  const hatchAngle = options.hatchAngle ?? cargoShipHatchAngle.default;
  const builders: Record<Module, () => Group> = {
    scene: () => assembly(palette, options.seed, container, bridge(aft, hatchAngle, true)),
    hull: () => hull(palette),
    foredeck: () => foredeck(palette),
    "deck-bay": () => deckBay(palette, options.length),
    bridge: () => bridge(aft, hatchAngle),
    "bridge-service": () => bridgeRoom("service", aft, hatchAngle),
    "bridge-operations": () => bridgeRoom("operations", aft, hatchAngle),
    "bridge-crew": () => bridgeRoom("crew", aft, hatchAngle),
    "bridge-pilothouse": () => pilothouse(aft, hatchAngle),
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
