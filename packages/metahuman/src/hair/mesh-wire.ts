import type { IGroomBuffers } from "./types.js";

export interface IAnyHairMesh {
  /** Indexed triangles and positions in +Y-up ThreeNative metres. UVs are per corner, +V up. */
  positions: Float32Array;
  indices: Int32Array | Uint32Array;
  triangleUv?: Float32Array;
}

export interface IAnyHairOptions {
  head?: IAnyHairMesh;
  strandCount?: number;
  seed?: number;
  /** 1 = +X, 2 = -X, 3 = -Z, 4 = +Z in ThreeNative coordinates. */
  frontAxis?: 0 | 1 | 2 | 3 | 4;
  parting?: 0 | 1 | 2 | 3 | 4;
  flowPrecision?: 0 | 1 | 2 | 3;
  headClearanceMm?: number;
  signal?: AbortSignal;
}

export type AnyHairGroom = Pick<
  IGroomBuffers,
  | "guideCount"
  | "renderCount"
  | "guideOffsets"
  | "renderOffsets"
  | "guidePositions"
  | "renderPositions"
  | "guidePointCount"
  | "renderPointCount"
  | "guideRadius"
  | "renderRadius"
  | "guideColor"
  | "renderColor"
  | "guideRootUv"
  | "renderRootUv"
  | "guideLockId"
  | "renderLockId"
>;

function meshCounts({ positions, indices, triangleUv }: IAnyHairMesh, useUv: boolean) {
  if (
    !(positions instanceof Float32Array) ||
    (!(indices instanceof Int32Array) && !(indices instanceof Uint32Array)) ||
    positions.length < 9 ||
    indices.length < 3 ||
    positions.length % 3 ||
    indices.length % 3 ||
    positions.length > 3_000_000 ||
    indices.length > 3_000_000 ||
    (useUv &&
      triangleUv !== undefined &&
      (!(triangleUv instanceof Float32Array) || triangleUv.length !== indices.length * 2))
  )
    throw new Error("Invalid AnyHair mesh buffers");
  return [positions.length / 3, indices.length / 3] as const;
}

export function encodeAnyHairRequest(mesh: IAnyHairMesh, options: IAnyHairOptions): ArrayBuffer {
  const [vertices, triangles] = meshCounts(mesh, true);
  const head = options.head;
  const [headVertices, headTriangles] = head ? meshCounts(head, false) : [0, 0];
  const strandCount = options.strandCount ?? 20_000;
  const seed = options.seed ?? 519201;
  const frontAxis = options.frontAxis ?? 0;
  const parting = options.parting ?? 0;
  const flow = options.flowPrecision ?? 0;
  const clearance = options.headClearanceMm ?? 1.5;
  if (
    ![strandCount, seed, frontAxis, parting, flow].every(Number.isInteger) ||
    strandCount < 1 ||
    strandCount > 20_000 ||
    seed < 0 ||
    seed > 0xffffffff ||
    frontAxis < 0 ||
    frontAxis > 4 ||
    parting < 0 ||
    parting > 4 ||
    flow < 0 ||
    flow > 3 ||
    !Number.isFinite(clearance) ||
    clearance < 0 ||
    clearance > 100
  )
    throw new Error("Invalid AnyHair solve parameters");
  const uv = mesh.triangleUv;
  const bytes = new ArrayBuffer(
    44 + 12 * (vertices + triangles + headVertices + headTriangles) + (uv?.byteLength ?? 0),
  );
  new Uint32Array(bytes, 0, 10).set([
    vertices,
    triangles,
    headVertices,
    headTriangles,
    strandCount,
    seed,
    frontAxis,
    parting,
    flow,
    Number(uv !== undefined),
  ]);
  new DataView(bytes).setFloat32(40, clearance, true);
  let offset = 44;
  for (const [input, triangleUv] of [
    [mesh, uv],
    [head, undefined],
  ] as const) {
    if (!input) continue;
    const { positions, indices } = input;
    const zUp = new Float32Array(bytes, offset, positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      zUp[i] = positions[i] as number;
      zUp[i + 1] = -(positions[i + 2] as number);
      zUp[i + 2] = positions[i + 1] as number;
    }
    offset += positions.byteLength;
    new Int32Array(bytes, offset, indices.length).set(indices);
    offset += indices.byteLength;
    if (triangleUv) {
      new Float32Array(bytes, offset, triangleUv.length).set(triangleUv);
      offset += triangleUv.byteLength;
    }
  }
  return bytes;
}

/** Raw AnyHair positions are Blender +Z-up metres, as consumed by the existing Ogawa writer. */
export function decodeAnyHairGroom(bytes: ArrayBuffer): AnyHairGroom {
  const [length, guideCount = 0, renderCount = 0, points = 0] = new Uint32Array(bytes, 0, 4);
  const curves = guideCount + renderCount;
  if (
    length !== bytes.byteLength ||
    !guideCount ||
    !renderCount ||
    length !== 4 * (4 + curves + 1 + 8 * points + 3 * curves)
  )
    throw new Error("Invalid AnyHair output");
  const offsets = new Int32Array(bytes, 16, curves + 1);
  const guidePointCount = offsets[guideCount] as number;
  if (
    offsets[0] !== 0 ||
    offsets[curves] !== points ||
    offsets.some((value, i) => i > 0 && value - (offsets[i - 1] as number) < 2)
  )
    throw new Error("Invalid AnyHair curve offsets");
  const guideOffsets = offsets.subarray(0, guideCount + 1);
  const renderOffsets = offsets.subarray(guideCount).map((value) => value - guidePointCount);
  let offset = 16 + offsets.byteLength;
  const positions = new Float32Array(bytes, offset, 3 * points);
  offset += positions.byteLength;
  const radius = new Float32Array(bytes, offset, points);
  offset += radius.byteLength;
  const color = new Float32Array(bytes, offset, 4 * points);
  offset += color.byteLength;
  const uv = new Float32Array(bytes, offset, 2 * curves);
  offset += uv.byteLength;
  const locks = new Int32Array(bytes, offset, curves);
  return {
    guideCount,
    renderCount,
    guideOffsets,
    renderOffsets,
    guidePointCount,
    renderPointCount: points - guidePointCount,
    guidePositions: positions.subarray(0, 3 * guidePointCount),
    renderPositions: positions.subarray(3 * guidePointCount),
    guideRadius: radius.subarray(0, guidePointCount),
    renderRadius: radius.subarray(guidePointCount),
    guideColor: color.subarray(0, 4 * guidePointCount),
    renderColor: color.subarray(4 * guidePointCount),
    guideRootUv: uv.subarray(0, 2 * guideCount),
    renderRootUv: uv.subarray(2 * guideCount),
    guideLockId: locks.subarray(0, guideCount),
    renderLockId: locks.subarray(guideCount),
  };
}
