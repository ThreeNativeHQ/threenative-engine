import type { Document, Material, Primitive, Texture } from "@gltf-transform/core";
import { decodeImageBytes } from "./passes/decode-image.js";

/**
 * How much of what a material covers has no relief, and how much has one shine value. 0 to 1.
 * Undefined when the map is a KTX2, which only the game's own transcoder reads.
 */
export interface IMaterialSurface {
  readonly material: string;
  readonly flat: number | undefined;
  readonly uniform: number | undefined;
}

/** The sheet is judged in tiles, so one bare part in a shared atlas shows up beside good ones. */
const TILES = 32;
/** 8-bit steps from the neutral normal, about 0.7 degrees: above what a lossy codec adds. */
const TILT_STEPS = 1.5;
const FLAT_PIXELS = 0.95;
/** Standard deviation in 8-bit steps. */
const SHINE_SPREAD = 1.5;
const MODE_TRIANGLES = 4;

type TileJudge = (pixels: Uint8Array, offsets: readonly number[]) => boolean;

const isFlat: TileJudge = (pixels, offsets) => {
  let flat = 0;
  for (const at of offsets) {
    const x = (pixels[at] ?? 0) - 127.5;
    const y = (pixels[at + 1] ?? 0) - 127.5;
    if (Math.hypot(x, y) < TILT_STEPS) flat += 1;
  }
  return flat / offsets.length > FLAT_PIXELS;
};

const isUniform: TileJudge = (pixels, offsets) => {
  let sum = 0;
  let squares = 0;
  for (const at of offsets) {
    const roughness = pixels[at + 1] ?? 0;
    sum += roughness;
    squares += roughness * roughness;
  }
  const mean = sum / offsets.length;
  return Math.sqrt(Math.max(0, squares / offsets.length - mean * mean)) < SHINE_SPREAD;
};

/** One verdict per tile. Without a map, every tile is bare. */
async function judgeTiles(
  texture: Texture | null,
  judge: TileJudge,
  logicalPath: string,
): Promise<readonly boolean[] | "unread"> {
  const image = texture?.getImage();
  if (texture?.getMimeType() === "image/ktx2") return "unread";
  if (!image) return Array.from({ length: TILES * TILES }, () => true);
  const { data, height, width } = await decodeImageBytes(Buffer.from(image), logicalPath);
  const stepX = Math.max(1, Math.floor(width / TILES / 16));
  const stepY = Math.max(1, Math.floor(height / TILES / 16));
  const tiles: boolean[] = [];
  for (let row = 0; row < TILES; row += 1) {
    for (let column = 0; column < TILES; column += 1) {
      const offsets: number[] = [];
      const right = Math.max(1, Math.ceil(((column + 1) * width) / TILES));
      const bottom = Math.max(1, Math.ceil(((row + 1) * height) / TILES));
      for (let y = Math.floor((row * height) / TILES); y < bottom; y += stepY) {
        for (let x = Math.floor((column * width) / TILES); x < right; x += stepX) {
          offsets.push((y * width + x) * 4);
        }
      }
      tiles.push(judge(data, offsets));
    }
  }
  return tiles;
}

const wrap = (value: number): number => value - Math.floor(value);

/** Calls `each` with the area of every triangle and the tile its middle samples. */
function eachTriangle(primitive: Primitive, each: (area: number, tile: number) => void): void {
  const position = primitive.getAttribute("POSITION");
  const uv = primitive.getAttribute("TEXCOORD_0");
  if (!position || !uv || primitive.getMode() !== MODE_TRIANGLES) return;
  const indices = primitive.getIndices();
  const count = indices?.getCount() ?? position.getCount();
  const [a, b, c] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const [ta, tb, tc] = [
    [0, 0],
    [0, 0],
    [0, 0],
  ];
  for (let i = 0; i + 2 < count; i += 3) {
    const corners = [i, i + 1, i + 2].map((k) => indices?.getScalar(k) ?? k);
    [a, b, c].forEach((target, k) => position.getElement(corners[k] ?? 0, target ?? []));
    [ta, tb, tc].forEach((target, k) => uv.getElement(corners[k] ?? 0, target ?? []));
    const at = (v: number[] | undefined, k: number): number => v?.[k] ?? 0;
    const u = [0, 1, 2].map((k) => at(b, k) - at(a, k));
    const v = [0, 1, 2].map((k) => at(c, k) - at(a, k));
    const area = Math.hypot(
      at(u, 1) * at(v, 2) - at(u, 2) * at(v, 1),
      at(u, 2) * at(v, 0) - at(u, 0) * at(v, 2),
      at(u, 0) * at(v, 1) - at(u, 1) * at(v, 0),
    );
    const column = Math.floor(wrap((at(ta, 0) + at(tb, 0) + at(tc, 0)) / 3) * TILES);
    const row = Math.floor(wrap((at(ta, 1) + at(tb, 1) + at(tc, 1)) / 3) * TILES);
    each(area, Math.min(row, TILES - 1) * TILES + Math.min(column, TILES - 1));
  }
}

/** Opaque materials that carry a color picture. A plain-color material is a choice. */
function picturedMaterials(document: Document): ReadonlyMap<Material, readonly Primitive[]> {
  const covers = new Map<Material, Primitive[]>();
  for (const primitive of document
    .getRoot()
    .listMeshes()
    .flatMap((mesh) => mesh.listPrimitives())) {
    const material = primitive.getMaterial();
    if (!material?.getBaseColorTexture() || material.getAlphaMode() !== "OPAQUE") continue;
    covers.set(material, [...(covers.get(material) ?? []), primitive]);
  }
  return covers;
}

/** The share of the covered area whose tile is bare. Undefined when nobody could read the map. */
function bareShare(
  primitives: readonly Primitive[],
  tiles: readonly boolean[] | "unread",
): number | undefined {
  if (tiles === "unread") return undefined;
  let total = 0;
  let bare = 0;
  for (const primitive of primitives) {
    eachTriangle(primitive, (area, tile) => {
      total += area;
      if (tiles[tile] === true) bare += area;
    });
  }
  return total > 0 ? bare / total : undefined;
}

export async function measureSurfaces(
  document: Document,
  logicalPath: string,
): Promise<readonly IMaterialSurface[]> {
  const surfaces: IMaterialSurface[] = [];
  for (const [material, primitives] of picturedMaterials(document)) {
    const relief = await judgeTiles(material.getNormalTexture(), isFlat, logicalPath);
    const shine = await judgeTiles(material.getMetallicRoughnessTexture(), isUniform, logicalPath);
    surfaces.push({
      flat: bareShare(primitives, relief),
      material: material.getName(),
      uniform: bareShare(primitives, shine),
    });
  }
  return surfaces;
}
