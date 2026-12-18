import { zlibSync } from "fflate/browser";
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  Matrix3,
  SRGBColorSpace,
  Vector3,
} from "three";
import {
  type IGlbAccessor,
  type IGlbBufferView,
  type IGlbJson,
  writeGlb,
} from "../../rig/sparse.js";
import { headIndex } from "../indexed.js";
import { enamelTint, gingivaTint } from "./dental-color.js";
import type { DentalJawPose } from "./dental-frame.js";
import { checkDentalMatrix } from "./dental-identity.js";
import type { IDentition } from "./types.js";

const size = 512;
const smooth = MathUtils.smoothstep;

export interface IDentalSurfaceOptions {
  readonly wear?: number;
  readonly plaque?: number;
  readonly roughness?: number;
}

function atlas(wear: number, roughness: number) {
  const base = new Uint8Array(size * size * 4);
  const detail = new Uint8Array(base.length);
  const surface = new Uint8Array(base.length);
  const height = new Float32Array(size * size);
  const byte = (x: number) => MathUtils.clamp(Math.round(x), 0, 255);
  const { sin, cos } = Math;
  let seed = 73;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    const enamel = v < 0.5;
    const wearRoughness = enamel ? 0.172 * wear * (1 - smooth((v - 0.055) / 0.337, 0.12, 0.86)) : 0;
    for (let x = 0; x < size; x++) {
      const i = x + y * size;
      const k = i * 4;
      const warp =
        1.1 * sin(0.065 * y + 0.017 * x) + 2.1 * sin(0.024 * x - 0.029 * y) + sin(0.037 * y);
      const lines = 0.37 * sin(0.21 * x + warp) + 0.32 * sin(0.099 * x + 0.024 * y + 0.47 * warp);
      const patches = sin(0.125 * y + 0.049 * x + warp) * cos(0.083 * x + 0.053 * y - warp);
      const ridge = sin(0.41 * y + 0.036 * x + 1.7 * patches);
      const grain = random();
      const pores = random();
      height[i] = enamel
        ? 0.045 * lines + 0.019 * patches + 0.014 * ridge + 0.018 * grain
        : 0.16 * grain + 0.068 * patches + 0.035 * pores;
      const pigment = enamel
        ? 247 + 3 * lines + 4 * patches + 5 * grain + 1.4 * ridge
        : 245 + 19 * grain + 5 * patches;
      base[k] = byte(pigment);
      base[k + 1] = byte(pigment);
      base[k + 2] = byte(pigment + (enamel ? 1.7 * patches : 0));
      base[k + 3] = 255;
      surface[k] = 255;
      surface[k + 1] = byte(
        255 *
          (roughness +
            (enamel ? -0.009 : 0.055) +
            grain * (enamel ? 0.064 : 0.135) +
            patches * 0.022 +
            wearRoughness),
      );
      surface[k + 3] = 255;
    }
  }
  for (let i = 0; i < height.length; i++) {
    const x = i % size;
    const y = Math.floor(i / size);
    const dx = headIndex(height, x ? i - 1 : i) - headIndex(height, x < size - 1 ? i + 1 : i);
    const dy = headIndex(height, y ? i - size : i) - headIndex(height, y < size - 1 ? i + size : i);
    const scale = 127.5 / Math.hypot(dx, dy, 1);
    const k = i * 4;
    detail[k] = byte(127.5 + dx * scale);
    detail[k + 1] = byte(127.5 + dy * scale);
    detail[k + 2] = byte(127.5 + scale);
    detail[k + 3] = 255;
  }
  return [base, detail, surface] as const;
}

function texture(pixels: Uint8Array<ArrayBuffer>, name: string, srgb = false) {
  const result = new DataTexture(pixels, size, size);
  result.name = name;
  if (srgb) result.colorSpace = SRGBColorSpace;
  result.generateMipmaps = true;
  result.magFilter = LinearFilter;
  result.minFilter = LinearMipmapLinearFilter;
  result.needsUpdate = true;
  return result;
}

/**
 * Prepare an indexed, textured dental surface with disjoint enamel, gingiva and throat UV bands.
 * @requires npm i @threenative/metahuman
 * @situation give a live oral material and its portable glTF export the same surface inputs
 * @example const surface = createDentalSurface(dentition, { wear: 0.3, plaque: 0.2 });
 */
export function createDentalSurface(
  shape: IDentition,
  { wear = 0, plaque = 0, roughness = 0.28 }: IDentalSurfaceOptions = {},
) {
  if ([wear, plaque, roughness].some((value) => !Number.isFinite(value) || value < 0 || value > 1))
    throw new Error("Invalid dental surface controls");

  const count = shape.positions.length / 3;
  const uv = new Float32Array(count * 2);
  const colors = shape.colors.slice();
  const ids = new Float32Array(count).fill(-1);
  shape.crowns.forEach(({ start, end }, i) => ids.fill(i, start, end));
  for (let i = 0; i < count; i++) {
    const x = headIndex(shape.positions, i * 3) * 1000;
    const y = (headIndex(shape.positions, i * 3 + 1) - 1.536) * 1000;
    const z = (headIndex(shape.positions, i * 3 + 2) - 0.092) * 1000;
    const kind = headIndex(shape.tissue, i * 4);
    const level = headIndex(shape.tissue, i * 4 + 1);
    const side = headIndex(shape.tissue, i * 4 + 2);
    const distance = headIndex(shape.tissue, i * 4 + 3);
    let tint: readonly [number, number, number] = [1, 1, 1];
    if (kind === 0) {
      uv[i * 2] = 0.5 + 0.426 * side + 0.043 * Math.sin(0.42 * z + 0.34 * x + 0.21 * y);
      uv[i * 2 + 1] = 0.337 * level + 0.055 + 0.011 * Math.sin(x * 0.51 + z * 0.33);
      tint = enamelTint(level, side, distance, x, plaque);
    } else if (kind === 1) {
      uv[i * 2] = 0.5 + ((0.178 * Math.atan2(x, z + 5)) / Math.PI) * 2;
      uv[i * 2 + 1] = 0.627 + 0.093 * level + 0.012 * Math.sin(x * 0.42 - z * 0.34);
      tint = gingivaTint(side, distance);
    } else {
      uv[i * 2] = 0.5 + 0.01 * x;
      uv[i * 2 + 1] = 0.869 + 0.00165 * z + 0.0008 * y;
    }
    for (let channel = 0; channel < 3; channel++)
      colors[i * 3 + channel] = headIndex(colors, i * 3 + channel) * headIndex(tint, channel);
  }
  const geometry = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(shape.positions.slice(), 3))
    .setAttribute("color", new BufferAttribute(colors, 3))
    .setAttribute("uv", new BufferAttribute(uv, 2))
    .setAttribute("tissue", new BufferAttribute(shape.tissue.slice(), 4))
    .setAttribute("crownId", new BufferAttribute(ids, 1))
    .setIndex(new BufferAttribute(shape.indices.slice(), 1));
  geometry.computeVertexNormals();
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const restNormals = normal.array.slice();
  const normalMatrix = new Matrix3();
  const point = new Vector3();
  const [base, detail, orm] = atlas(wear, roughness);
  const map = texture(base, "Enamel and gingiva pigment", true);
  const normalMap = texture(detail, "Dental surface normal");
  const roughnessMap = texture(orm, "Dental roughness");
  return {
    geometry,
    map,
    normalMap,
    roughnessMap,
    /** Move both arches from the fitted rest frame into one head-local draw. */
    pose(jaws: DentalJawPose) {
      for (const jaw of jaws) checkDentalMatrix(jaw);
      shape.arches.forEach(({ start, end }, arch) => {
        const jaw = headIndex(jaws, arch);
        normalMatrix.getNormalMatrix(jaw);
        for (let i = start; i < end; i++) {
          point.fromArray(shape.positions, i * 3).applyMatrix4(jaw);
          position.setXYZ(i, point.x, point.y, point.z);
          point.fromArray(restNormals, i * 3).applyNormalMatrix(normalMatrix);
          normal.setXYZ(i, point.x, point.y, point.z);
        }
      });
      position.needsUpdate = true;
      normal.needsUpdate = true;
      geometry.boundingBox = null;
      geometry.boundingSphere = null;
    },
    dispose() {
      geometry.dispose();
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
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
      crc ^= headIndex(bytes, i);
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    view.setUint32(offset + 8 + data.length, crc ^ 0xffffffff);
    offset += 12 + data.length;
  }
  return bytes;
}

/**
 * Embed the prepared oral mesh and its three 512² PNG material textures in a glTF binary.
 * @requires npm i @threenative/metahuman
 * @situation export a self-contained enamel and gingiva material for a standard glTF renderer
 * @example const glb = bakeEnamelGlb(createDentalSurface(dentition));
 */
export function bakeEnamelGlb({
  geometry,
  map,
  normalMap,
  roughnessMap,
}: ReturnType<typeof createDentalSurface>) {
  const parts: Uint8Array[] = [];
  const bufferViews: IGlbBufferView[] = [];
  const accessors: IGlbAccessor[] = [];
  let length = 0;
  const append = (data: ArrayBufferView) => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    parts.push(bytes);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    length += Math.ceil(bytes.length / 4) * 4;
    return bufferViews.length - 1;
  };
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const index = geometry.getIndex();
  if (!box || !index) throw new Error("Dental export requires indexed geometry");
  for (const name of ["position", "normal", "uv", "color"] as const) {
    const attribute = geometry.getAttribute(name);
    accessors.push({
      bufferView: append(attribute.array),
      componentType: 5126,
      count: attribute.count,
      type: name === "uv" ? "VEC2" : "VEC3",
      ...(name === "position" ? { min: box.min.toArray(), max: box.max.toArray() } : {}),
    });
  }
  accessors.push({
    bufferView: append(index.array),
    componentType: 5125,
    count: index.count,
    type: "SCALAR",
  });
  const images = [map, normalMap, roughnessMap].map(({ image, name }) => ({
    name,
    mimeType: "image/png",
    bufferView: append(png(image.data as Uint8Array)),
  }));
  const bin = new Uint8Array(length);
  parts.forEach((part, i) => bin.set(part, headIndex(bufferViews, i).byteOffset ?? 0));
  const primitives = [
    {
      attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, COLOR_0: 3 },
      indices: 4,
      material: 0,
    },
  ];
  const json: IGlbJson = {
    asset: { version: "2.0", generator: "ThreeNative dental baker" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
    images,
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    textures: images.map((_, source) => ({ source, sampler: 0 })),
    materials: [
      {
        name: "Enamel and gingiva",
        doubleSided: true,
        normalTexture: { index: 1 },
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicRoughnessTexture: { index: 2 },
          metallicFactor: 0,
          roughnessFactor: 1,
        },
      },
    ],
  };
  Object.assign(json, { meshes: [{ primitives }] });
  return writeGlb(json, bin);
}
