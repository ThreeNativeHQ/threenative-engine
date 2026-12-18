import { deflateSync, inflateSync } from "fflate";
import { headIndex } from "../indexed.js";

export const SKULL_BONES = [
  "ethmoid",
  "frontal",
  "leftLacrimal",
  "leftMaxilla",
  "leftNasal",
  "leftPalatine",
  "leftZygoma",
  "rightLacrimal",
  "rightMaxilla",
  "rightNasal",
  "rightPalatine",
  "rightZygoma",
  "sphenoid",
] as const;

export interface ISkullMesh {
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
}
export type SkullAtlas = Readonly<Record<string, ISkullMesh>>;

// BodyParts3D 4.0 estimates in the scleral midpoint frame, in millimetres.
export const skullLandmarks = {
  leftEye: [29.814, -0.007, 0.025],
  rightEye: [-29.814, 0.007, -0.025],
  nasion: [0, 14.1, 22],
  glabella: [0, 31.9, 25.3],
  leftOrbitalSuperior: [29.81, 24.26, 16.3],
  rightOrbitalSuperior: [-29.81, 24.26, 16.33],
  leftOrbitalInferior: [29.81, -19.83, 8.64],
  rightOrbitalInferior: [-29.81, -19.54, 7.45],
  leftZygion: [63.9, -18.03, -26.56],
  rightZygion: [-63.92, -17.58, -26.23],
} as const;

/**
 * Check an atlas bone for oriented watertight triangles and return its volume in mm³.
 * @requires npm i @threenative/metahuman
 * @situation check a local atlas mesh after quantization or before registering a tissue cage
 * @example const volume = validateSkullMesh({ positions, triangles });
 */
export function validateSkullMesh({ positions: p, triangles: t }: ISkullMesh): number {
  const count = p.length / 3;
  if (
    !Number.isInteger(count) ||
    count < 4 ||
    !p.every(Number.isFinite) ||
    !t.length ||
    t.length % 3 ||
    t.some((i) => i >= count)
  )
    throw new Error("Invalid skull atlas topology");
  const keys = new Set<string>();
  for (let i = 0; i < p.length; i += 3) {
    const key = `${headIndex(p, i)},${headIndex(p, i + 1)},${headIndex(p, i + 2)}`;
    if (keys.has(key)) throw new Error("Duplicate skull atlas vertex");
    keys.add(key);
  }
  const edges = new Set<number>();
  let volume = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = headIndex(t, i) * 3;
    const b = headIndex(t, i + 1) * 3;
    const c = headIndex(t, i + 2) * 3;
    const x = headIndex(p, b) - headIndex(p, a);
    const y = headIndex(p, b + 1) - headIndex(p, a + 1);
    const z = headIndex(p, b + 2) - headIndex(p, a + 2);
    const u = headIndex(p, c) - headIndex(p, a);
    const v = headIndex(p, c + 1) - headIndex(p, a + 1);
    const w = headIndex(p, c + 2) - headIndex(p, a + 2);
    const nx = y * w - z * v;
    const ny = z * u - x * w;
    const nz = x * v - y * u;
    if (!(nx * nx + ny * ny + nz * nz > 0)) throw new Error("Degenerate skull atlas triangle");
    for (let j = 0; j < 3; j++) {
      const from = headIndex(t, i + j);
      const to = headIndex(t, i + ((j + 1) % 3));
      const edge = from * count + to;
      if (edges.has(edge))
        throw new Error("Skull atlas must be watertight with consistent winding");
      edges.add(edge);
    }
    volume += headIndex(p, a) * nx + headIndex(p, a + 1) * ny + headIndex(p, a + 2) * nz;
  }
  for (const edge of edges) {
    if (!edges.has((edge % count) * count + Math.floor(edge / count)))
      throw new Error("Skull atlas must be watertight");
  }
  if (!(volume > 0)) throw new Error("Skull atlas must have positive volume");
  return volume / 6;
}

function unpack(name: string, part: unknown): ISkullMesh {
  if (
    !Array.isArray(part) ||
    part.length !== 2 ||
    !Number.isInteger(part[0]) ||
    part[0] < 4 ||
    part[0] >= 65536 ||
    typeof part[1] !== "string" ||
    part[1].length > 5_000_000
  ) {
    throw new Error(`Invalid skull atlas bone ${name}`);
  }
  const [count, encoded] = part;
  const packed = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  // An oriented closed triangular mesh from the builder has fewer than six indices per vertex per component,
  // with spare capacity here for anatomical foramina. One overflow byte distinguishes an oversized stream.
  const limit = 30 * count;
  const bytes = inflateSync(packed, { out: new Uint8Array(limit + 1) });
  if (bytes.length > limit || bytes.length <= 6 * count || (bytes.length - 6 * count) % 6)
    throw new Error(`Invalid skull atlas length ${name}`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const positions = new Float32Array(3 * count);
  const triangles = new Uint32Array((bytes.length - 6 * count) / 2);
  for (let i = 0; i < positions.length; i++) positions[i] = view.getInt16(2 * i, true) / 256;
  for (let i = 0; i < triangles.length; i++) triangles[i] = view.getUint16(6 * count + 2 * i, true);
  const mesh = { positions, triangles };
  validateSkullMesh(mesh);
  return mesh;
}

/**
 * Decode the 13 supplied BodyParts3D bones in their scleral midpoint frame.
 * @requires npm i @threenative/metahuman
 * @situation load a locally built or caller-hosted skull atlas for upper-face tissue
 * @example const atlas = readSkullAtlas(await response.text());
 */
export function readSkullAtlas(json: string): SkullAtlas {
  const data: unknown = JSON.parse(json);
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).length !== SKULL_BONES.length
  )
    throw new Error("Expected 13 skull atlas bones");
  const parts = data as Record<string, unknown>;
  return Object.fromEntries(SKULL_BONES.map((name) => [name, unpack(name, parts[name])]));
}

export function packSkullPart(mesh: ISkullMesh): [number, string] {
  validateSkullMesh(mesh);
  const { positions, triangles } = mesh;
  const count = positions.length / 3;
  if (count >= 65536 || positions.some((x) => Math.abs(x) >= 127))
    throw new Error("Skull bone exceeds atlas quantization range");
  const bytes = new Uint8Array(2 * (positions.length + triangles.length));
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < positions.length; i++)
    view.setInt16(i * 2, Math.round(headIndex(positions, i) * 256), true);
  for (let i = 0; i < triangles.length; i++)
    view.setUint16(6 * count + i * 2, headIndex(triangles, i), true);
  const packed = deflateSync(bytes, { level: 9 });
  let binary = "";
  for (let i = 0; i < packed.length; i += 8192)
    binary += String.fromCharCode(...packed.subarray(i, i + 8192));
  return [count, btoa(binary)];
}
