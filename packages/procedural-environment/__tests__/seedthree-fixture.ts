// Minimal synthetic donor asset set for SeedThree tests. The real prepared bundle is ~15 MB and
// only present locally, so the always-run spec generates 8x8 WebPs and a small fruit GLB instead.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { seedThreeAssetPlan } from "../src/seedthree-assets.js";
import { SPECIES } from "../vendor/seedthree/bake-api.js";

function align4(value: number): number {
  return (value + 3) & ~3;
}

async function textureBytes(kind: string): Promise<Buffer> {
  const width = 8;
  const height = 8;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const normal = kind.includes("_normal");
      const translucency = kind.includes("_translucency");
      const roughness = kind.includes("_roughness");
      const heightMap = kind.includes("_height");
      if (normal) {
        raw[at] = 128;
        raw[at + 1] = 128;
        raw[at + 2] = 255;
      } else if (translucency) {
        raw[at] = 90;
        raw[at + 1] = 150;
        raw[at + 2] = 40;
      } else if (roughness) {
        raw[at] = 170;
        raw[at + 1] = 170;
        raw[at + 2] = 170;
      } else if (heightMap) {
        const value = 90 + y * 12;
        raw[at] = value;
        raw[at + 1] = value;
        raw[at + 2] = value;
      } else if (kind.startsWith("leaves/")) {
        raw[at] = 35 + x * 9;
        raw[at + 1] = 135 + y * 8;
        raw[at + 2] = 45;
      } else {
        raw[at] = 105 + x * 6;
        raw[at + 1] = 72 + y * 4;
        raw[at + 2] = 48;
      }
      raw[at + 3] = 255;
    }
  return sharp(raw, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
}

export async function syntheticFruitGlb(): Promise<Buffer> {
  const texture = await sharp({
    create: { width: 4, height: 4, channels: 4, background: "#d07a32" },
  })
    .png()
    .toBuffer();
  const normal = await sharp({
    create: { width: 4, height: 4, channels: 4, background: "#8080ff" },
  })
    .png()
    .toBuffer();
  const rough = await sharp({
    create: { width: 4, height: 4, channels: 4, background: "#b0b0b0" },
  })
    .png()
    .toBuffer();
  const corners = [
    [0.05, 0, 0],
    [-0.05, 0, 0],
    [0, 0, 0.05],
    [0, 0.12, 0],
  ] as const;
  const faces = [
    [0, 2, 1],
    [0, 1, 3],
    [1, 2, 3],
    [2, 0, 3],
  ] as const;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (const face of faces) {
    const [a, b, c] = face.map((index) => corners[index] as readonly [number, number, number]) as [
      readonly [number, number, number],
      readonly [number, number, number],
      readonly [number, number, number],
    ];
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [
      (ab[1] as number) * (ac[2] as number) - (ab[2] as number) * (ac[1] as number),
      (ab[2] as number) * (ac[0] as number) - (ab[0] as number) * (ac[2] as number),
      (ab[0] as number) * (ac[1] as number) - (ab[1] as number) * (ac[0] as number),
    ];
    const length = Math.hypot(n[0] as number, n[1] as number, n[2] as number) || 1;
    for (const [point, uv] of [
      [a, [0, 0]],
      [b, [1, 0]],
      [c, [0.5, 1]],
    ] as const) {
      positions.push(...point);
      normals.push((n[0] as number) / length, (n[1] as number) / length, (n[2] as number) / length);
      uvs.push(uv[0], uv[1]);
    }
  }
  const indices = Array.from({ length: positions.length / 3 }, (_, vertex) => vertex);
  const bufferViews: {
    buffer: number;
    byteOffset: number;
    byteLength: number;
    target?: number;
  }[] = [];
  const bufferChunks: Buffer[] = [];
  let offset = 0;
  const add = (bytes: Buffer, target?: number): number => {
    const padding = align4(offset) - offset;
    if (padding > 0) {
      bufferChunks.push(Buffer.alloc(padding));
      offset += padding;
    }
    const byteOffset = offset;
    bufferChunks.push(bytes);
    offset += bytes.byteLength;
    const view: { buffer: number; byteOffset: number; byteLength: number; target?: number } = {
      buffer: 0,
      byteOffset,
      byteLength: bytes.byteLength,
      ...(target === undefined ? {} : { target }),
    };
    bufferViews.push(view);
    return bufferViews.length - 1;
  };
  const indexView = add(Buffer.from(Uint16Array.from(indices).buffer), 34963);
  const positionView = add(Buffer.from(Float32Array.from(positions).buffer), 34962);
  const normalView = add(Buffer.from(Float32Array.from(normals).buffer), 34962);
  const uvView = add(Buffer.from(Float32Array.from(uvs).buffer), 34962);
  const imageViews = [add(texture), add(normal), add(rough)];
  const binLength = align4(offset);
  if (binLength > offset) bufferChunks.push(Buffer.alloc(binLength - offset));
  const bin = Buffer.concat(bufferChunks);
  const json = {
    asset: { version: "2.0", generator: "seedthree test fixture" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "synthetic_fruit" }],
    meshes: [
      {
        name: "synthetic_fruit",
        primitives: [
          {
            attributes: {
              POSITION: 0,
              NORMAL: 1,
              TEXCOORD_0: 2,
            },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        name: "synthetic_fruit_bake",
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorFactor: [0.9, 0.5, 0.2, 1],
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
          roughnessFactor: 0.8,
          metallicRoughnessTexture: { index: 2 },
        },
        normalTexture: { index: 1, scale: 0.75 },
      },
    ],
    accessors: [
      {
        bufferView: positionView,
        componentType: 5126,
        count: positions.length / 3,
        type: "VEC3",
        min: [-0.05, 0, 0],
        max: [0.05, 0.12, 0.05],
      },
      {
        bufferView: normalView,
        componentType: 5126,
        count: normals.length / 3,
        type: "VEC3",
      },
      {
        bufferView: uvView,
        componentType: 5126,
        count: uvs.length / 2,
        type: "VEC2",
      },
      {
        bufferView: indexView,
        componentType: 5123,
        count: indices.length,
        type: "SCALAR",
      },
    ],
    bufferViews,
    buffers: [{ byteLength: bin.byteLength }],
    images: imageViews.map((view, index) => ({
      bufferView: view,
      mimeType: "image/png",
      name: ["fruit_albedo", "fruit_normal", "fruit_roughness"][index],
    })),
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    textures: [0, 1, 2].map((source) => ({ source, sampler: 0 })),
  };
  const jsonBytes = Buffer.from(JSON.stringify(json));
  const jsonPadded = Buffer.concat([
    jsonBytes,
    Buffer.alloc(align4(jsonBytes.byteLength) - jsonBytes.byteLength, 0x20),
  ]);
  const total = 12 + 8 + jsonPadded.byteLength + 8 + bin.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonPadded.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonPadded, binHeader, bin]);
}

/** Writes the required maps for the fixture species plus synthetic fruit GLBs. */
export async function makeSeedThreeFixture(root: string): Promise<string> {
  const files = new Set<string>();
  for (const key of ["whiteOak", "englishOak", "apple", "pawpaw"]) {
    const species = SPECIES[key];
    if (!species) throw new Error(`SeedThree fixture species missing: ${key}`);
    for (const rel of seedThreeAssetPlan(species).required) files.add(rel);
  }
  for (const rel of files) {
    const file = path.join(root, rel);
    await mkdir(path.dirname(file), { recursive: true });
    if (rel.endsWith(".glb")) await writeFile(file, await syntheticFruitGlb());
    else await writeFile(file, await textureBytes(rel));
  }
  return root;
}
