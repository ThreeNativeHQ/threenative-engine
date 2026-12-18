import { zlibSync } from "fflate";
import { BufferAttribute, BufferGeometry, type Vector3 } from "three";
import { type IGlbBufferView, type IGlbJson, type IGlbNode, writeGlb } from "../../rig/sparse.js";
import type { IGameHairLod } from "./game.js";
import type { PreparedHairGroom } from "./prepare.js";

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function pngChunk(tag: string, data: Uint8Array) {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(tag), 4);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++)
    crc = (crc >>> 8) ^ (crcTable[(crc ^ (bytes[i] as number)) & 255] as number);
  view.setUint32(8 + data.length, crc ^ 0xffffffff);
  return bytes;
}

function coveragePng(level: PreparedHairGroom["atlas"]["levels"][number]) {
  const { width, height, data } = level;
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 4], 8);
  const row = 1 + width * 2;
  const scan = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      scan[y * row + 1 + x * 2] = 255;
      scan[y * row + 2 + x * 2] = data[(y * width + x) * 4] as number;
    }
  }
  const chunks = [
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    pngChunk("IHDR", header),
    pngChunk("IDAT", zlibSync(scan)),
    pngChunk("IEND", new Uint8Array()),
  ];
  const result = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export function gameHairGlb(
  lod: IGameHairLod,
  groom: PreparedHairGroom,
  color: readonly [number, number, number],
  clipName: string,
) {
  const meshNode: IGlbNode = { name: lod.id, mesh: 0 };
  const nodes = [meshNode];
  const roots = [0];
  const accessors: NonNullable<IGlbJson["accessors"]> = [];
  const bufferViews: NonNullable<IGlbJson["bufferViews"]> = [];
  const parts: Uint8Array[] = [];
  let length = 0;
  function view(input: ArrayBufferView) {
    parts.push(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    const at =
      bufferViews.push({ buffer: 0, byteOffset: length, byteLength: input.byteLength }) - 1;
    length += Math.ceil(input.byteLength / 4) * 4;
    return at;
  }
  function accessor(
    input: Float32Array | Uint8Array | Uint16Array,
    count: number,
    type: string,
    min?: number[],
    max?: number[],
  ) {
    const componentType =
      input instanceof Float32Array ? 5126 : input instanceof Uint16Array ? 5123 : 5121;
    return accessors.push({ bufferView: view(input), componentType, count, type, min, max }) - 1;
  }
  const count = lod.positions.length / 3;
  const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  lod.positions.forEach((value, i) => {
    min[i % 3] = Math.min(min[i % 3] as number, value);
    max[i % 3] = Math.max(max[i % 3] as number, value);
  });
  const geometry = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(lod.positions, 3))
    .setIndex(new BufferAttribute(lod.indices, 1));
  geometry.computeVertexNormals();
  const attributes: Record<string, number> = {
    POSITION: accessor(lod.positions, count, "VEC3", min, max),
    NORMAL: accessor(new Float32Array(geometry.getAttribute("normal").array), count, "VEC3"),
  };
  geometry.dispose();
  const json: IGlbJson = {
    asset: { version: "2.0", generator: "ThreeNative hair baker" },
    scene: 0,
    scenes: [{ nodes: roots }],
    nodes,
    accessors,
    bufferViews,
  };
  if (lod.rig) {
    const { bones, pivots, weights, joints, times } = lod.rig;
    meshNode.skin = 0;
    roots.push(1);
    const inverse = new Float32Array(bones.length * 16);
    bones.forEach(({ rest, parent }, i) => {
      const node = { name: i ? `Hair_${i}` : "Head", translation: rest.toArray() };
      nodes.push(node);
      if (parent >= 0) {
        const parentNode = nodes[parent + 1] as IGlbNode;
        parentNode.children ??= [];
        parentNode.children.push(i + 1);
      }
      const at = i * 16;
      inverse[at] = inverse[at + 5] = inverse[at + 10] = inverse[at + 15] = 1;
      (pivots[i] as Vector3)
        .clone()
        .negate()
        .toArray(inverse, at + 12);
    });
    json.skins = [
      {
        skeleton: 1,
        joints: bones.map((_, i) => i + 1),
        inverseBindMatrices: accessor(inverse, bones.length, "MAT4"),
      },
    ];
    attributes.JOINTS_0 = accessor(joints, count, "VEC4");
    attributes.WEIGHTS_0 = accessor(weights, count, "VEC4");
    if (times.length > 0) {
      const input = accessor(
        times,
        times.length,
        "SCALAR",
        [0],
        [times[times.length - 1] as number],
      );
      const samplers: { input: number; output: number }[] = [];
      const channels: { sampler: number; target: { node: number; path: string } }[] = [];
      bones.slice(1).forEach(({ translations, rotations }, i) => {
        for (const [path, output] of [
          ["translation", accessor(translations, times.length, "VEC3")],
          ["rotation", accessor(rotations, times.length, "VEC4")],
        ] as const) {
          channels.push({
            sampler: samplers.push({ input, output }) - 1,
            target: { node: i + 2, path },
          });
        }
      });
      const animation = { name: clipName, channels, samplers };
      json.animations = [animation];
    }
  }

  const material = { baseColorFactor: [...color, 1], metallicFactor: 0, roughnessFactor: 0.55 };
  const materials: Record<string, unknown>[] = [
    { name: "Hair volume", pbrMetallicRoughness: material },
  ];
  const primitives: { attributes: Record<string, number>; indices: number; material: number }[] =
    [];
  function primitive(start: number, end: number, slot: number, uv?: number) {
    const indices = new Uint16Array(lod.indices.subarray(start, end));
    primitives.push({
      attributes: uv === undefined ? attributes : { ...attributes, TEXCOORD_0: uv },
      indices: accessor(indices, indices.length, "SCALAR"),
      material: slot,
    });
  }
  primitive(0, lod.coreIndexCount, 0);
  if (lod.detailIndexStart > lod.coreIndexCount) {
    const image = coveragePng(
      groom.atlas.levels[0] as PreparedHairGroom["atlas"]["levels"][number],
    );
    json.images = [{ mimeType: "image/png", bufferView: view(image) }];
    json.samplers = [{ wrapS: 33071, wrapT: 33071, magFilter: 9729, minFilter: 9729 }];
    json.textures = [{ source: 0, sampler: 0 }];
    materials.push({
      name: "Lock cards",
      doubleSided: true,
      alphaMode: lod.id === "mid" ? "MASK" : "BLEND",
      alphaCutoff: 0.24,
      pbrMetallicRoughness: { ...material, baseColorTexture: { index: 0 } },
    });
    primitive(lod.coreIndexCount, lod.detailIndexStart, 1, accessor(lod.uv, count, "VEC2"));
  }
  if (lod.indices.length > lod.detailIndexStart) {
    const slot =
      materials.push({ name: "Fine hair", doubleSided: true, pbrMetallicRoughness: material }) - 1;
    primitive(lod.detailIndexStart, lod.indices.length, slot);
  }
  Object.assign(json, { meshes: [{ primitives }], materials, buffers: [{ byteLength: length }] });
  const bin = new Uint8Array(length);
  parts.forEach((part, i) =>
    bin.set(part, (bufferViews[i] as IGlbBufferView).byteOffset as number),
  );
  return writeGlb(json, bin);
}
