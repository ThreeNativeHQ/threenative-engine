import { zlibSync } from "fflate";
import { MathUtils, Vector3 } from "three";
import { smooth } from "../dna/mesh.js";
import { type IGlbAccessor, type IGlbBufferView, type IGlbJson, writeGlb } from "../rig/sparse.js";

type Rgb = readonly [number, number, number];

const size = 128;

// A seamless value-noise height field in the plate frame. One tile covers 24 mm on every digit.
// The longer correlation along the growth axis follows nail profilometry (PMID 29394012).
function field(x: number, y: number, w: number, h: number) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const ramp = (t: number) => t * t * (3 - 2 * t);
  const u = ramp(x - i);
  const v = ramp(y - j);
  const hash = (a: number, b: number) => {
    let n = Math.imul(a & (w - 1), 73856093) ^ Math.imul(b & (h - 1), 19349663);
    n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
    return (n ^ (n >>> 15)) / 2147483648;
  };
  return (
    ((1 - u) * hash(i, j) + u * hash(i + 1, j)) * (1 - v) +
    ((1 - u) * hash(i, j + 1) + u * hash(i + 1, j + 1)) * v
  );
}

let maps: { readonly size: number; readonly normal: Uint8Array; readonly finish: Uint8Array };

/**
 * Generate the shared 128² keratin profilometry normal map and its glTF finish map.
 * @requires npm i @threenative/metahuman
 * @situation Give every raised nail plate longitudinal ridges and a roughness variation.
 * @constraint The finish map stores roughness in G and leaves R and B at 255 for glTF reuse.
 * @example const { size, normal, finish } = keratinMaps();
 */
export function keratinMaps() {
  if (maps) return maps;
  const normal = new Uint8Array(size * size * 4);
  const finish = new Uint8Array(normal.length);
  const relief = new Float32Array(size * size);
  for (let i = 0; i < relief.length; i++) {
    const x = (i % size) / size;
    const y = Math.floor(i / size) / size;
    const drift = 0.52 * field(x * 4, y * 2, 4, 2);
    const grain = field(x * 64 + drift, y * 4, 64, 4);
    const wear = field(x * 8, y * 8, 8, 8);
    relief[i] =
      grain + 0.66 * field(x * 32 + drift, y * 2, 32, 2) + 0.17 * field(x * 64, y * 64, 64, 64);
    finish.set([255, Math.round(218 + 22 * wear + 14 * grain), 255, 255], i * 4);
  }
  const at = (x: number, y: number) => relief[(x & (size - 1)) + size * (y & (size - 1))] as number;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = 0.044 * (at(x - 1, y) - at(x + 1, y));
      const dy = 0.044 * (at(x, y - 1) - at(x, y + 1));
      const scale = 127.5 / Math.hypot(dx, dy, 1);
      normal.set(
        [
          Math.round(127.5 + dx * scale),
          Math.round(127.5 + dy * scale),
          Math.round(127.5 + scale),
          255,
        ],
        4 * (y * size + x),
      );
    }
  maps = { size, normal, finish };
  return maps;
}

// Effective keratin extinction including scatter, mm^-1, and the blanching gain under load.
// Longer wavelengths survive the path to the vascular bed (PMID 32533856). Artistic, not measured.
const KERATIN_LOSS: Rgb = [0.35, 0.55, 0.73];
const blanch: Rgb = [0.035, 0.28, 0.24];

/**
 * Attenuate the vascular bed colour through a keratin plate by Beer-Lambert over the round trip.
 * @requires npm i @threenative/metahuman
 * @situation Derive the nail body colour from the bed, the scatter colour and the plate thickness.
 * @override load: blanch the bed under fingertip pressure, from 0 to 1.
 * @example const body = keratinTransmission([0.78, 0.42, 0.4], [0.9, 0.86, 0.82], 0.5);
 */
export function keratinTransmission(bed: Rgb, scatter: Rgb, thicknessMm: number, load = 0): Rgb {
  if (
    ![...bed, ...scatter, thicknessMm, load].every(Number.isFinite) ||
    thicknessMm < 0 ||
    load < 0 ||
    load > 1
  )
    throw new RangeError("Invalid keratin transmission input");
  const path = 2 * thicknessMm;
  const mix = (i: 0 | 1 | 2) =>
    scatter[i] + (bed[i] * (1 + load * blanch[i]) - scatter[i]) * Math.exp(-KERATIN_LOSS[i] * path);
  return [mix(0), mix(1), mix(2)];
}

export interface IEnamelCardOptions {
  /** Catchlight power; 1 is the studio default. */
  readonly power?: number;
  /** Azimuth of the key card in degrees about +Y. */
  readonly angle?: number;
  readonly elevation?: number;
  /** Scale of the two compact cards, 0.45 to 1.8. */
  readonly size?: number;
  /** Fingernails take two catchlights; toenails take one rectangle and broad bounces. */
  readonly fingers?: boolean;
}

const rad = MathUtils.degToRad;
const valid = (x: number | undefined, min: number, max: number, fallback: number) =>
  x !== undefined && Number.isFinite(x) ? MathUtils.clamp(x, min, max) : fallback;

/**
 * Lay out four elliptical-Gaussian studio cards as twelve vec4 values for a nail shader.
 * @requires npm i @threenative/metahuman
 * @situation Give polished plates catchlights without an environment texture or shadow samplers.
 * @constraint Each card is (direction, radiance), (right axis, sin half-width), (up axis, sin half-height) in world space.
 * @override options: power, angle, elevation and size move or scale the cards.
 * @example material.cards.value = enamelCards({ power: 1, fingers: true });
 */
export function enamelCards(options: IEnamelCardOptions = {}) {
  const power = valid(options.power, 0, 2, 1);
  const angle = valid(options.angle, -180, 180, 0);
  const elevation = valid(options.elevation, -80, 80, 28);
  const scale = valid(options.size, 0.45, 1.8, 1);
  const cards = new Float32Array(48);
  const axis = new Vector3();
  const right = new Vector3();
  const up = new Vector3();
  const panel = (
    i: number,
    az: number,
    el: number,
    w: number,
    h: number,
    radiance: number,
    roll = 0,
  ) => {
    axis.setFromSphericalCoords(1, rad(90 - el), rad(az + angle));
    right.set(0, 1, 0).cross(axis).normalize().applyAxisAngle(axis, rad(roll));
    up.crossVectors(axis, right);
    cards.set([...axis.toArray(), power * radiance], 4 * i);
    cards.set([...right.toArray(), Math.sin(rad(w))], 4 * i + 4);
    cards.set([...up.toArray(), Math.sin(rad(h))], 4 * i + 8);
  };
  const area = scale * scale;
  if (options.fingers) {
    panel(0, 0, elevation, 8 * scale, 17.5 * scale, 29 / area, 20);
    panel(3, 55, 29, 6.7 * scale, 5 * scale, 9 / area, -17);
    panel(6, -49, -17, 24, 8, 2.2, 10);
    panel(9, -97, -73, 20, 6.8, 1.46, 47);
  } else {
    panel(0, 0, elevation, 7 * scale, 11 * scale, 26 / area, -30);
    panel(3, -60, 9, 16, 14, 1.2);
    panel(6, -107, -51, 19, 18, 0.63);
    panel(9, 5, -22, 19, 7.5, 1.8, -14);
  }
  return cards;
}

interface INailPlate {
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
  readonly normals: Float32Array;
  readonly chart: Float32Array;
  readonly halfWidth: number;
  readonly halfLength: number;
}

/**
 * Derive the nail film vertex data: free-edge distance, top mask, tip parameter and thickness.
 * @requires npm i @threenative/metahuman
 * @situation Feed a raised plate's `nailFilm` vec4 and 24 mm keratin tile UVs to the nail shader.
 * @override freeEdge: plate chart position of the hyponychium line, from -1 to 1.
 * @example const { film, uv } = nailFilmAttributes(createNailPlate(bed, { id: "index" }));
 */
export function nailFilmAttributes(plate: INailPlate, freeEdge = 0.62) {
  const count = plate.positions.length / 3;
  if (
    plate.chart.length !== count * 2 ||
    count % 2 ||
    !Number.isFinite(freeEdge) ||
    freeEdge <= -1 ||
    freeEdge >= 1
  )
    throw new RangeError("Invalid nail film chart");
  const half = count / 2;
  const film = new Float32Array(count * 4);
  const uv = new Float32Array(count * 2);
  const a = new Vector3();
  const b = new Vector3();
  for (let i = 0; i < count; i++) {
    const u = plate.chart[2 * i] as number;
    const v = plate.chart[2 * i + 1] as number;
    const top = i < half ? 1 : 0;
    const thickness = a
      .fromArray(plate.positions, 3 * (i % half))
      .distanceTo(b.fromArray(plate.positions, 3 * ((i % half) + half)));
    const gap = (v - freeEdge) * plate.halfLength * 1000;
    const tip = 1 + (0.15 * Math.max(0, v - freeEdge)) / (1 - freeEdge);
    film.set([gap, top, tip, thickness * 1000], 4 * i);
    uv.set([(u * plate.halfWidth) / 0.024, (v * plate.halfLength) / 0.024], 2 * i);
  }
  return { film, uv };
}

/** The air-backed fraction across the about one-millimetre free-edge transition. */
export function nailAir(gapMm: number) {
  return 0.69 * smooth(-0.88, 0.88, gapMm) + 0.31 * smooth(-3.2, 3.2, gapMm);
}

function png(pixels: Uint8Array) {
  const header = new Uint8Array(13);
  const dimensions = new DataView(header.buffer);
  dimensions.setUint32(0, size);
  dimensions.setUint32(4, size);
  header.set([8, 6], 8);
  const row = size * 4 + 1;
  const scan = new Uint8Array(row * size);
  for (let y = 0; y < size; y++)
    scan.set(pixels.subarray(y * size * 4, (y + 1) * size * 4), y * row + 1);
  const parts = [
    ["IHDR", header],
    ["IDAT", zlibSync(scan)],
    ["IEND", new Uint8Array()],
  ] as const;
  const bytes = new Uint8Array(8 + parts.reduce((sum, [, data]) => sum + data.length + 12, 0));
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  let offset = 8;
  for (const [name, data] of parts) {
    view.setUint32(offset, data.length);
    bytes.set(new TextEncoder().encode(name), offset + 4);
    bytes.set(data, offset + 8);
    let crc = 0xffffffff;
    for (let i = offset + 4; i < offset + 8 + data.length; i++) {
      crc ^= bytes[i] as number;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    view.setUint32(offset + 8 + data.length, crc ^ 0xffffffff);
    offset += 12 + data.length;
  }
  return bytes;
}

export interface IPortableNailFilm {
  /** Vascular bed colour seen through the plate, linear RGB. */
  readonly bed: Rgb;
  /** Air-backed free-edge colour, linear RGB. */
  readonly edge: Rgb;
  /** Keratin scatter colour that a thick plate converges to, linear RGB. */
  readonly scatter: Rgb;
  /** Fraction of background transmitted beyond the fingertip, 0 to 1. */
  readonly clarity: number;
  readonly roughness?: number;
}

/**
 * Bake the live nail film into a standard glTF plate: RGBA vertex colour plus the keratin maps.
 * @requires npm i @threenative/metahuman
 * @situation Export raised nails to a renderer that has no nail shader, keeping the edge and tip.
 * @constraint Camera, reflected lights and palm bounce stay out of albedo; only normal incidence is baked.
 * @example const { glb } = portableNailFilm(plate, nailFilmAttributes(plate), film);
 */
export function portableNailFilm(
  plate: INailPlate,
  attributes: ReturnType<typeof nailFilmAttributes>,
  film: IPortableNailFilm,
) {
  const count = plate.positions.length / 3;
  if (
    attributes.film.length !== count * 4 ||
    attributes.uv.length !== count * 2 ||
    ![...film.bed, ...film.edge, ...film.scatter, film.clarity].every(Number.isFinite) ||
    film.clarity < 0 ||
    film.clarity > 1
  )
    throw new RangeError("Invalid portable nail film");
  const color = new Float32Array(count * 4);
  let transparent = false;
  for (let i = 0; i < count; i++) {
    const [gap = 0, top = 0, tip = 0, thickness = 0] = attributes.film.subarray(4 * i, 4 * i + 4);
    const body = keratinTransmission(film.bed, film.scatter, thickness);
    const air = nailAir(gap) * top;
    const pass = top * 0.48 * film.clarity * smooth(1, 1.15, tip);
    if (pass > 0) transparent = true;
    color.set(
      [0, 1, 2].map((k) =>
        MathUtils.clamp(MathUtils.lerp(body[k] as number, film.edge[k] as number, air), 0, 1),
      ),
      4 * i,
    );
    color[4 * i + 3] = 1 - pass;
  }
  const { normal, finish } = keratinMaps();
  const parts: Uint8Array[] = [];
  const bufferViews: IGlbBufferView[] = [];
  let length = 0;
  const append = (data: ArrayBufferView) => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    parts.push(bytes);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    length += Math.ceil(bytes.length / 4) * 4;
    return bufferViews.length - 1;
  };
  const min = [0, 1, 2].map((k) => Math.min(...plate.positions.filter((_, i) => i % 3 === k)));
  const max = [0, 1, 2].map((k) => Math.max(...plate.positions.filter((_, i) => i % 3 === k)));
  const accessors: IGlbAccessor[] = [
    { bufferView: append(plate.positions), componentType: 5126, count, type: "VEC3", min, max },
    { bufferView: append(plate.normals), componentType: 5126, count, type: "VEC3" },
    { bufferView: append(attributes.uv), componentType: 5126, count, type: "VEC2" },
    { bufferView: append(color), componentType: 5126, count, type: "VEC4" },
    {
      bufferView: append(plate.triangles),
      componentType: 5125,
      count: plate.triangles.length,
      type: "SCALAR",
    },
  ];
  const images = [normal, finish].map((pixels, i) => ({
    name: i ? "Keratin finish" : "Keratin normal",
    mimeType: "image/png",
    bufferView: append(png(pixels)),
  }));
  const bin = new Uint8Array(length);
  parts.forEach((part, i) => bin.set(part, bufferViews[i]?.byteOffset ?? 0));
  const json: IGlbJson = {
    asset: { version: "2.0", generator: "ThreeNative nail film baker" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
    images,
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    textures: images.map((_, source) => ({ source, sampler: 0 })),
    materials: [
      {
        name: "Nail plate",
        alphaMode: transparent ? "BLEND" : "OPAQUE",
        normalTexture: { index: 0 },
        pbrMetallicRoughness: {
          metallicRoughnessTexture: { index: 1 },
          metallicFactor: 0,
          roughnessFactor: film.roughness ?? 0.32,
        },
      },
    ],
  };
  const primitive = {
    attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, COLOR_0: 3 },
    indices: 4,
  };
  Object.assign(json, { meshes: [{ primitives: [{ ...primitive, material: 0 }] }] });
  return { color, transparent, glb: writeGlb(json, bin) };
}
