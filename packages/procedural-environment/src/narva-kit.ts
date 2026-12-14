import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { createCanvas } from "@napi-rs/canvas";
import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  type Group,
  Mesh,
  MeshStandardMaterial,
  type Texture,
  Vector3,
} from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { referenceAnchor } from "./desert-reference-materials.js";
import {
  type IStaticKitMaterialOptions,
  readKitScan,
  staticKitTexture,
} from "./static-kit-materials.js";
import { StaticKitMesh, type XYZ } from "./static-kit-mesh.js";

export const narvaKind = "narva";
export const narvaSeasons = ["summer", "autumn", "winter", "thaw"] as const;
export const narvaStates = ["intact", "damaged", "ruined"] as const;
export const narvaFinishes = ["scanned", "solid"] as const;
export const narvaTint = "#ffffff";

const finish = {
  "civic-mural": ["#ffffff", 0.94],
  concrete: ["#c5c0b6", 0.9, "plastered_wall_04"],
  aggregate: ["#9b9180", 0.94, "concrete_layers_02"],
  brick: ["#a69d94", 0.94, "brick_wall_001"],
  stone: ["#d0cebd", 0.94, "rustic_stone_wall_02"],
  roof: ["#5b5d5a", 0.86, "asphalt_02"],
  tile: ["#918984", 0.87, "clay_roof_tiles_02"],
  asphalt: ["#828182", 0.88, "asphalt_02"],
  marking: ["#c6c5b9", 0.92, "white_rough_plaster"],
  steel: ["#666e6f", 0.59, "metal_plate_02"],
  rust: ["#a9a8a3", 1, "rusty_metal_04"],
  plaster: ["#c9c4b6", 0.9, "white_plaster_02"],
  paint: ["#d5d8cb", 1, "green_metal_rust"],
  frame: ["#a7aaa2", 0.78],
  glass: ["#141d20", 0.09],
  void: ["#242322", 0.96],
  wood: ["#91816b", 0.88, "rough_wood"],
  ground: ["#d8d3c8", 0.94, "brown_mud_leaves_01"],
  birch: ["#aaa79a", 0.96, "bark_brown_01"],
  canvas: ["#cec4aa", 0.94, "hessian_230"],
  rubber: ["#3b3937", 0.95, "rubber_tiles"],
  water: ["#394c55", 0.34],
  foam: ["#b9c1c0", 0.71],
  snow: ["#d9dedc", 0.84, "snow_03"],
  ice: ["#d0e1e2", 0.38, "Ice003"],
  "ice-edge": ["#577d88", 0.17],
  "sign-blue": ["#1e4a83", 0.57],
  "signal-red": ["#9c221a", 0.3],
  "signal-amber": ["#9f6019", 0.3],
  "signal-green": ["#1b6144", 0.3],
} as const;

export type NarvaSlot = keyof typeof finish;
export type NarvaState = (typeof narvaStates)[number];
export type NarvaSeason = (typeof narvaSeasons)[number];

export interface IBakeNarvaOptions extends IStaticKitMaterialOptions<NarvaSlot> {
  readonly module: string;
  readonly out: string;
  readonly seed?: number;
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
  readonly floors?: number;
  readonly state?: NarvaState;
  readonly season?: NarvaSeason;
  readonly finish?: (typeof narvaFinishes)[number];
  readonly tint?: string;
}

export const narvaGrid = 40;
export type NarvaDimension = "width" | "height" | "depth" | "floors";
export interface INarvaRange {
  readonly min: number;
  readonly max: number;
  readonly default: number;
  readonly step: number;
}
export const range = (min: number, value: number, max: number, step = 0.25): INarvaRange => ({
  min,
  max,
  default: value,
  step,
});
export interface INarvaModule {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly dimensions?: Partial<Record<NarvaDimension, INarvaRange>>;
  readonly state?: NarvaState;
  readonly seasonal?: boolean;
  readonly settings?: readonly ("modern" | "industrial" | "medieval")[];
}
export interface INarvaDimensions {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly floors: number;
}
export interface INarvaAnchor {
  readonly name: string;
  readonly position: XYZ;
  readonly yaw: number;
}

const mapFiles = new Map<string, Promise<Texture>>();
let glazingRoughness: Promise<Texture> | undefined;

function glassRoughness() {
  if (glazingRoughness) return glazingRoughness;
  const canvas = createCanvas(128, 128);
  const context = canvas.getContext("2d");
  const pixels = context.createImageData(128, 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const edge = Math.min(x, y, 127 - x, 127 - y) / 128;
      const dirt = Math.exp(-edge * 52);
      const drip = Math.max(0, Math.sin(x * 0.19 + 0.7) - 0.82) * Math.exp(-y / 34);
      const roughness = 0.075 + dirt * 0.4 + drip * 0.32;
      const index = (y * 128 + x) * 4;
      pixels.data.set([255, Math.round(roughness * 255), 255, 255], index);
    }
  }
  context.putImageData(pixels, 0, 0);
  glazingRoughness = staticKitTexture(canvas.toBuffer("image/png"), false, "glazing-edge-dirt");
  return glazingRoughness;
}
const modernMaps = new Set([
  "white_plaster_02",
  "plastered_wall_04",
  "green_metal_rust",
  "rusty_metal_04",
  "hessian_230",
  "asphalt_02",
  "concrete_layers_02",
  "brick_wall_001",
  "clay_roof_tiles_02",
  "rustic_stone_wall_02",
  "brown_mud_leaves_01",
  "snow_03",
  "Ice003",
]);
const oldMaps = new Set([
  "bark_brown_01",
  "metal_plate_02",
  "rough_wood",
  "rusty_painted_metal",
  "rubber_tiles",
]);

// Source bundles in the Cloudflare shared library. Each texture bundle maps filenames to WebP bytes.
const narvaTextureBundles = [
  {
    id: "068731c8-a5b3-487a-ac89-ca2676517137",
    materials: ["Ice003", "asphalt_02", "brown_mud_leaves_01", "snow_03"],
  },
  {
    id: "3781dfe9-7da1-478b-99da-4a36ccc4cca6",
    materials: [
      "brick_wall_001",
      "clay_roof_tiles_02",
      "concrete_layers_02",
      "plastered_wall_04",
      "rustic_stone_wall_02",
    ],
  },
  {
    id: "66073e6e-5db1-4bd5-8bd9-b5b40d5b7764",
    materials: [
      "green_metal_rust",
      "hessian_230",
      "narva_civic_mural",
      "rusty_metal_04",
      "white_plaster_02",
    ],
  },
];
const narvaDonors = ["narva-car-wreck.glb", "narva-van-wreck.glb", "narva-sack.bin"];
const narvaTextureSources = new Map<string, Promise<Record<string, string>>>();

/**
 * Aborts after `ms` of time the event loop was free to read the socket. A bake blocks the loop
 * for 10-14 s at a time; a wall-clock timeout then fires on resume, before libuv reads the body
 * that already arrived, so a loaded CI runner failed a healthy gateway. Each tick counts at most
 * one interval, so a stall caused by our own CPU work does not count as network time.
 */
export function narvaNetworkTimeout(
  ms: number,
  tickMs = 250,
): { signal: AbortSignal; clear(): void } {
  const controller = new AbortController();
  let last = performance.now();
  let alive = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    alive += Math.min(now - last, tickMs);
    last = now;
    if (alive >= ms) {
      clearInterval(timer);
      controller.abort(new DOMException(`no response in ${ms} ms`, "TimeoutError"));
    }
  }, tickMs);
  timer.unref();
  return { signal: controller.signal, clear: () => clearInterval(timer) };
}

async function fetchNarvaMember(id: string, index: number): Promise<Buffer<ArrayBuffer>> {
  const timeout = narvaNetworkTimeout(20_000);
  try {
    const response = await fetch(
      `https://gateway.threenative.com/api/assets/public/${id}/members/${index}`,
      { signal: timeout.signal },
    );
    if (!response.ok) throw new Error(`Narva source ${id}/${index}: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } finally {
    timeout.clear();
  }
}

export async function readNarvaInput(filename: string): Promise<Buffer<ArrayBuffer>> {
  const index = narvaDonors.indexOf(filename);
  if (index === -1) throw new Error(`Unknown Narva donor: ${filename}`);
  const bytes = await fetchNarvaMember("f7c9c2b5-3f48-4c20-9639-d585456a8ff0", index);
  return filename.endsWith(".glb")
    ? gunzipSync(bytes, { maxOutputLength: 8 * 1024 * 1024 })
    : bytes;
}

async function readNarvaTexture(name: string, filename: string): Promise<Buffer> {
  const bundle = narvaTextureBundles.find(({ materials }) => materials.includes(name));
  if (!bundle) {
    try {
      return await readFile(new URL(`../scans/${filename}`, import.meta.url));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return readKitScan(filename);
    }
  }
  let pending = narvaTextureSources.get(bundle.id);
  if (!pending) {
    pending = fetchNarvaMember(bundle.id, 0)
      .then((source) =>
        JSON.parse(gunzipSync(source, { maxOutputLength: 5 * 1024 * 1024 }).toString("utf8")),
      )
      .catch((error: unknown) => {
        narvaTextureSources.delete(bundle.id);
        throw error;
      });
    narvaTextureSources.set(bundle.id, pending);
  }
  const encoded = (await pending)[filename];
  if (typeof encoded !== "string") throw new Error(`Narva source has no texture ${filename}`);
  return Buffer.from(encoded, "base64");
}

function texture(name: string, role: "color" | "normal" | "rough" | "metal") {
  const suffix = oldMaps.has(name)
    ? role
    : { color: "diff", normal: "nor_gl", rough: "rough", metal: "metal" }[role];
  const file = `${name}-${suffix}`;
  let pending = mapFiles.get(file);
  if (!pending) {
    pending = readNarvaTexture(name, `${file}.webp`)
      .then((bytes) => staticKitTexture(bytes, role === "color", file))
      .catch((error: unknown) => {
        mapFiles.delete(file);
        throw error;
      });
    mapFiles.set(file, pending);
  }
  return pending;
}

export class NarvaMesh {
  private readonly mesh = new StaticKitMesh<NarvaSlot>();
  private readonly anchors: INarvaAnchor[] = [];
  private readonly slots = new Set<NarvaSlot>();
  constructor(
    private random: number,
    readonly season: NarvaSeason,
  ) {}

  next() {
    this.random = (Math.imul(this.random, 1664525) + 1013904223) >>> 0;
    return this.random / 0x100000000;
  }

  add(
    slot: NarvaSlot,
    geometry: BufferGeometry,
    uvMetres = slot === "paint" ? 1 : slot === "rust" ? 2 : 2.7,
    shade: number | ((x: number, y: number, z: number) => number) = 1,
    preserveUv = false,
  ) {
    const metres = slot === "plaster" ? 1 : slot === "concrete" ? 3.2 : uvMetres;
    const position = geometry.getAttribute("position");
    const normal = geometry.getAttribute("normal");
    const uv = geometry.getAttribute("uv");
    const tint = new Float32Array(position.count * 3);
    const randomPhase = this.next() * Math.PI * 2;
    const continuousWall = slot === "plaster" || slot === "concrete";
    const phase = continuousWall ? 0 : randomPhase;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      const nx = Math.abs(normal.getX(i));
      const ny = Math.abs(normal.getY(i));
      const nz = Math.abs(normal.getZ(i));
      const u = continuousWall && ny < Math.max(nx, nz) ? x + z : nx > ny && nx > nz ? z : x;
      const v = ny >= nx && ny >= nz ? z : y;
      if (!preserveUv) uv.setXY(i, u / metres + phase, v / metres - phase * 0.7);
      const tone = Math.min(
        1,
        (typeof shade === "number" ? shade : shade(x, y, z)) *
          (continuousWall ? 1 : 0.94 + 0.035 * Math.sin(x * 1.4 + z * 0.56 + y * 0.2 + phase)),
      );
      tint.set([tone, tone, tone], i * 3);
    }
    geometry.setAttribute("color", new Float32BufferAttribute(tint, 3));
    this.slots.add(slot);
    this.mesh.add(slot, geometry);
  }

  box(slot: NarvaSlot, size: XYZ, center: XYZ, turn = 0, shade = 1) {
    this.add(slot, new BoxGeometry(...size).rotateY(turn).translate(...center), undefined, shade);
  }

  cylinder(
    slot: NarvaSlot,
    radius: number,
    height: number,
    center: XYZ,
    segments = 24,
    top = radius,
  ) {
    this.add(slot, new CylinderGeometry(top, radius, height, segments).translate(...center));
  }

  beam(slot: NarvaSlot, from: XYZ, to: XYZ, width: number, depth = width) {
    const axis = new Vector3(...to).sub(new Vector3(...from));
    const midpoint = new Vector3(...from).addScaledVector(axis, 0.5);
    const geometry = new BoxGeometry(width, depth, axis.length());
    geometry.lookAt(axis.normalize());
    geometry.translate(...midpoint.toArray());
    this.add(slot, geometry);
  }

  anchor(name: string, position: XYZ, yaw = 0) {
    this.anchors.push({ name, position, yaw });
  }

  async finish(id: string, scanned: boolean, tint: string): Promise<Group> {
    const materials = await Promise.all(
      [...this.slots].map(async (slot) => {
        const [color, roughness, scan] = finish[slot] as readonly [string, number, string?];
        const material = new MeshStandardMaterial({
          name: slot,
          color,
          roughness,
          vertexColors: true,
          metalness: slot === "water" ? 0.22 : slot === "steel" ? 0.4 : slot === "rust" ? 1 : 0,
        });
        material.color.multiply(new Color(tint));
        if (slot === "civic-mural" && scanned) {
          material.map = await texture("narva_civic_mural", "color");
          material.vertexColors = false;
        }
        if (slot === "glass" && scanned) {
          material.roughness = 1;
          material.roughnessMap = await glassRoughness();
        }
        if (scan && scanned) {
          [material.map, material.normalMap] = await Promise.all([
            texture(scan, "color"),
            texture(scan, "normal"),
          ]);
          if (modernMaps.has(scan)) material.roughnessMap = await texture(scan, "rough");
          if (scan === "rusty_metal_04") material.metalnessMap = await texture(scan, "metal");
          material.normalScale.setScalar(
            slot === "ice" ? 0.17 : slot === "paint" || slot === "rust" ? 0.3 : 0.62,
          );
        }
        return [slot, material] as const;
      }),
    );
    const group = this.mesh.finish(
      id,
      Object.fromEntries(materials) as Record<NarvaSlot, MeshStandardMaterial>,
    );
    for (const child of group.children) {
      if (!(child instanceof Mesh)) continue;
      const raw = child.geometry;
      child.geometry = mergeVertices(raw);
      raw.dispose();
    }
    for (const { name, position, yaw } of this.anchors) referenceAnchor(group, name, position, yaw);
    group.userData = {
      units: "m",
      up: "+Y",
      front: "+Z",
      anchors: this.anchors,
    };
    return group;
  }
}
