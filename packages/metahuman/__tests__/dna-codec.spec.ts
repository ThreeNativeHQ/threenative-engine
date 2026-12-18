import { describe, expect, it } from "vitest";

import { fixedHashes, fixedIdentity } from "../src/dna/compatibility.js";
import { type IEyeFitPart, type IEyeFitTemplate, fitEyes } from "../src/dna/eye-seam-fit.js";
import {
  FACE_JOINT_COUNT,
  FACE_LOD_COUNT,
  type IFaceDnaPart,
  type IFaceDnaSourcePart,
  buildFaceParts,
  decodeFaceDna,
  encodeFaceDna,
} from "../src/dna/face-dna.js";
import {
  DNA_FILE_LIMIT,
  type IDnaLayer,
  Writer,
  assemble,
  createDescriptor,
  descriptor,
  directory,
  equalBytes,
  fileBytes,
} from "../src/dna/format.js";
import {
  type IDnaGeometryMesh,
  type IDnaLodTransfer,
  type IDnaSkin,
  encodeTopologyLayer as encodeTopology,
  encodeUvLayer as encodeUv,
  polygonNormals,
  readDnaPart,
  reduceSkin,
  transferLod,
  writeDnaPart,
} from "../src/dna/geometry.js";
import { estimatePrior, fillHead, solvePositiveDefinite } from "../src/dna/identity.js";
import { type IBodyDnaArchive, decodeBodyDna, encodeBodyDna, sniffDna } from "../src/dna/index.js";
import { topology } from "../src/dna/mesh.js";
import {
  RBF_SOLVER_COUNT,
  compatiblePosedRBF,
  parseRbfSolvers,
  readPosedBehavior,
  writePosedTargets,
} from "../src/dna/rbf.js";
import {
  type IBodyRigSource,
  type IDnaDefinition,
  type IDnaMapping,
  buildBehaviorMap,
  encodeDefinition,
  readDefinition,
} from "../src/dna/rig.js";
import {
  type IBodyState,
  bodyMagic,
  readBodyState,
  stateType,
  writeBodyState,
} from "../src/dna/state/binary.js";
import { MetaHumanAssetError } from "../src/errors.js";

const BODY_VERTEX_COUNT = 54412;
const BODY_LOD_COUNTS = [54412, 13575, 4597, 1239] as const;
const BODY_INDEX_COUNTS = [30455, 7622, 3328, 985] as const;
const BODY_SKIN_LIMITS = [12, 8, 8, 4] as const;
const BODY_BONES = 342;

function expectCode(run: () => unknown, code: string): void {
  let error: unknown;
  try {
    run();
  } catch (caught) {
    error = caught;
  }
  expect(error, `expected MetaHumanAssetError ${code}`).toBeInstanceOf(MetaHumanAssetError);
  expect((error as MetaHumanAssetError).code).toBe(code);
}

async function expectCodeAsync(run: () => Promise<unknown>, code: string): Promise<void> {
  let error: unknown;
  try {
    await run();
  } catch (caught) {
    error = caught;
  }
  expect(error, `expected MetaHumanAssetError ${code}`).toBeInstanceOf(MetaHumanAssetError);
  expect((error as MetaHumanAssetError).code).toBe(code);
}

function spherePositions(count: number, radius: number): Float32Array {
  const out = new Float32Array(count * 3);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (2 * (i + 0.5)) / count;
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = i * golden;
    out[3 * i] = radius * ring * Math.cos(phi);
    out[3 * i + 1] = radius * y;
    out[3 * i + 2] = radius * ring * Math.sin(phi);
  }
  return out;
}

/** Quads where the count allows it, otherwise triangles, always covering every vertex. */
function polygonFaces(count: number): Int32Array {
  if (count % 4 === 0) {
    const out = new Int32Array(count);
    for (let k = 0; k < count / 4; k += 1) {
      const base = 4 * k;
      out[4 * k] = base;
      out[4 * k + 1] = base + 1;
      out[4 * k + 2] = base + 2;
      out[4 * k + 3] = base + 3;
    }
    return out;
  }
  const triangles = Math.floor(count / 3);
  const wrap = count - triangles * 3 > 0 ? 2 : 0;
  const out = new Int32Array((triangles + wrap) * 4);
  let cursor = 0;
  for (let k = 0; k < triangles; k += 1) {
    const base = 3 * k;
    out[cursor++] = base;
    out[cursor++] = base + 1;
    out[cursor++] = base + 2;
    out[cursor++] = -1;
  }
  if (wrap > 0) {
    out[cursor++] = count - 3;
    out[cursor++] = count - 2;
    out[cursor++] = count - 1;
    out[cursor++] = -1;
    out[cursor++] = count - 2;
    out[cursor++] = count - 1;
    out[cursor++] = 0;
    out[cursor++] = -1;
  }
  return out;
}

function triangleStride(triangles: Int32Array): Int32Array {
  const out = new Int32Array((triangles.length / 3) * 4);
  for (let i = 0, j = 0; i < triangles.length; i += 3, j += 4) {
    out[j] = triangles[i] as number;
    out[j + 1] = triangles[i + 1] as number;
    out[j + 2] = triangles[i + 2] as number;
    out[j + 3] = -1;
  }
  return out;
}

function polygonsOf(faces: Int32Array): number[][] {
  const out: number[][] = [];
  for (let k = 0; k < faces.length; k += 4) {
    const last = faces[k + 3] as number;
    out.push(
      last < 0
        ? [faces[k] as number, faces[k + 1] as number, faces[k + 2] as number]
        : [faces[k] as number, faces[k + 1] as number, faces[k + 2] as number, last],
    );
  }
  return out;
}

function topologyLayer(vertexCount: number, faces: Int32Array): Uint8Array {
  const identity = Uint32Array.from({ length: vertexCount }, (_, i) => i);
  return encodeTopology({
    vertex: identity,
    texture: identity,
    direction: identity,
    polygons: polygonsOf(faces),
  });
}

function uvLayer(vertexCount: number, offset = 0): Uint8Array {
  const uv = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i += 1) {
    uv[2 * i] = (i + offset) / Math.max(1, vertexCount);
    uv[2 * i + 1] = ((i * 7 + offset) % 101) / 101;
  }
  return encodeUv(uv);
}

function transferLattice(lowCount: number, driverCount: number, shift = 0): IDnaLodTransfer {
  const ids = new Uint32Array(lowCount * 3);
  const w = new Float32Array(lowCount * 3);
  const delta = new Float32Array(lowCount * 3);
  for (let i = 0; i < lowCount; i += 1) {
    const base = 7 * i + shift;
    ids[3 * i] = base % driverCount;
    ids[3 * i + 1] = (base + 1) % driverCount;
    ids[3 * i + 2] = (base + 2) % driverCount;
    w[3 * i] = 1 / 3;
    w[3 * i + 1] = 1 / 3;
    w[3 * i + 2] = 1 / 3;
    delta[3 * i] = 0.1;
    delta[3 * i + 1] = -0.05;
    delta[3 * i + 2] = 0.02;
  }
  return { ids, w, delta, seam: new Int32Array(0) };
}

function bodySkin(): IDnaSkin {
  const offsets = new Uint32Array(BODY_VERTEX_COUNT + 1);
  const jointIds = new Uint16Array(BODY_VERTEX_COUNT * 3);
  const weights = new Float32Array(BODY_VERTEX_COUNT * 3);
  for (let i = 0; i < BODY_VERTEX_COUNT; i += 1) {
    offsets[i] = 3 * i;
    jointIds[3 * i] = i % BODY_BONES;
    jointIds[3 * i + 1] = (i + 1) % BODY_BONES;
    jointIds[3 * i + 2] = (i + 2) % BODY_BONES;
    weights[3 * i] = 0.5;
    weights[3 * i + 1] = 0.3;
    weights[3 * i + 2] = 0.2;
  }
  offsets[BODY_VERTEX_COUNT] = 3 * BODY_VERTEX_COUNT;
  return { offsets, jointIds, weights };
}

function mappingOf(lists: number[][]): IDnaMapping {
  return { ids: lists.map((_, index) => index), lists };
}

function emptyMapping(): IDnaMapping {
  return { ids: [], lists: [] };
}

function bodyDefinition(kind: "combined" | "body"): IDnaDefinition {
  const names = Array.from({ length: BODY_BONES }, (_, i) => `joint_${i}`);
  const meshes = [0, 1, 2, 3].map((lod) => `${kind}_lod${lod}_mesh`);
  const parents = new Uint16Array(BODY_BONES);
  parents[0] = 0;
  for (let i = 1; i < BODY_BONES; i += 1) parents[i] = Math.floor((i - 1) / 3);
  const joints = new Float32Array(BODY_BONES * 3);
  for (let i = 0; i < BODY_BONES; i += 1) {
    joints[3 * i] = i % 17;
    joints[3 * i + 1] = 0.5 * (i % 7);
    joints[3 * i + 2] = 0.25 * (i % 5);
  }
  const rotation = new Float32Array(BODY_BONES * 3);
  const levels = [0, 1, 2, 3].map((lod) => [lod]);
  return {
    joints: mappingOf([[0], [1], [2], [3]]),
    mapsA: emptyMapping(),
    mapsB: emptyMapping(),
    levels: mappingOf(levels),
    lists: [[], [], names, [], [], meshes],
    parents,
    translation: joints,
    rotation,
  };
}

function bodyRigSource(): IBodyRigSource {
  const parents = new Int32Array(BODY_BONES);
  parents[0] = -1;
  for (let i = 1; i < BODY_BONES; i += 1) parents[i] = Math.floor((i - 1) / 3);
  const jointRotation = new Float32Array(BODY_BONES * 4);
  for (let i = 0; i < BODY_BONES; i += 1) jointRotation[4 * i + 3] = 1;
  return { parents, jointRotation };
}

function definitionPrefix(kind: "combined" | "body"): Uint8Array {
  const full = encodeDefinition(bodyDefinition(kind));
  return full.subarray(0, full.length - 6 * (4 + BODY_BONES * 4));
}

function bodyRestPose(): { restJoints: Float32Array; restRotations: Float32Array } {
  const def = bodyDefinition("combined");
  const restRotations = new Float32Array(BODY_BONES * 4);
  for (let i = 0; i < BODY_BONES; i += 1) restRotations[4 * i + 3] = 1;
  return { restJoints: def.translation, restRotations };
}

function buildBehaviorFixture(): {
  template: Uint8Array;
  regression: ReturnType<typeof buildBehaviorMap>;
} {
  const w = new Writer();
  w.u16(0);
  for (let i = 0; i < 9; i += 1) w.u32(0);
  w.u16(3078);
  w.u16(390);
  w.u32(RBF_SOLVER_COUNT);
  for (let i = 0; i < RBF_SOLVER_COUNT; i += 1) {
    w.u32(4);
    w.u16(1);
    w.u16(0);
    w.u16(0);
    w.u16(0);
    w.u32(1);
    w.u16(176);
    w.u32(1);
    w.u16(i);
    w.u32(1);
    w.float(0);
    w.u32(0);
  }
  const template = w.result();
  const rows = Uint16Array.from({ length: RBF_SOLVER_COUNT }, (_, i) => i);
  const cols = new Uint16Array(RBF_SOLVER_COUNT);
  const coefficients = new Float32Array(RBF_SOLVER_COUNT * 16);
  for (let i = 0; i < RBF_SOLVER_COUNT; i += 1) {
    coefficients[16 * i] = 0.001 * i;
    for (let j = 0; j < 15; j += 1) coefficients[16 * i + 1 + j] = 0.0001 * (i + 1) * (j + 1);
  }
  return { template, regression: buildBehaviorMap(rows, cols, coefficients) };
}

function buildRbfLayer(): { bytes: Uint8Array; targets: Float32Array } {
  const w = new Writer();
  w.u32(0);
  w.u32(0);
  w.u32(RBF_SOLVER_COUNT);
  const nativeTargets: number[] = [];
  for (let i = 0; i < RBF_SOLVER_COUNT; i += 1) {
    const samples = i < 2 ? 3 : 4;
    const start = w.p;
    w.u32(0);
    w.u32(0);
    w.u32(4);
    w.u16(i);
    w.raw(new Uint8Array(6));
    w.u32(samples);
    for (let pose = 0; pose < samples; pose += 1) w.u16(pose);
    w.u32(samples * 4);
    for (let q = 0; q < samples * 4; q += 1) {
      const value = q % 4 === 3 ? 1 : 0;
      w.float(value);
      nativeTargets.push(value);
    }
    w.raw(new Uint8Array(20));
    w.view.setUint32(start, w.p - start - 4);
  }
  w.u32(215);
  return { bytes: w.result(), targets: Float32Array.from(nativeTargets) };
}

function buildBodyFixture(): {
  archive: IBodyDnaArchive;
  body: IBodyRigSource;
  positions: Float32Array;
  skin: IDnaSkin;
  rest: { restJoints: Float32Array; restRotations: Float32Array };
  globals: Float32Array;
  rbf: { bytes: Uint8Array; targets: Float32Array };
} {
  const positions = spherePositions(BODY_VERTEX_COUNT, 100);
  const faces = BODY_LOD_COUNTS.map((count) => polygonFaces(count));
  const transfers = [
    null,
    transferLattice(13575, BODY_VERTEX_COUNT),
    transferLattice(4597, BODY_VERTEX_COUNT, 1),
    transferLattice(1239, BODY_VERTEX_COUNT, 2),
  ] as const;
  const bodyIndex = BODY_INDEX_COUNTS.map((count) =>
    Uint32Array.from({ length: count }, (_, i) => i),
  ) as unknown as readonly [Uint32Array, Uint32Array, Uint32Array, Uint32Array];
  const uv = (variant: "combined" | "body") =>
    BODY_LOD_COUNTS.map((count, lod) =>
      uvLayer(
        variant === "combined" ? count : (BODY_INDEX_COUNTS[lod] as 30455 | 7622 | 3328 | 985),
        lod + (variant === "body" ? 17 : 0),
      ),
    ) as unknown as readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  const topology = (variant: "combined" | "body") =>
    BODY_LOD_COUNTS.map((count, lod) => {
      const vertexCount =
        variant === "combined" ? count : (BODY_INDEX_COUNTS[lod] as 30455 | 7622 | 3328 | 985);
      return topologyLayer(vertexCount, polygonFaces(vertexCount));
    }) as unknown as readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  const jointRules = [1, 2, 3].map(() => {
    const rules: [number, number][][] = [];
    for (let joint = 0; joint < BODY_BONES; joint += 1) {
      rules.push([
        [joint, 0.5],
        [(joint + 1) % BODY_BONES, 0.3],
        [(joint + 2) % BODY_BONES, 0.2],
      ]);
    }
    return rules;
  }) as unknown as IBodyDnaArchive["jointRules"];
  const behavior = buildBehaviorFixture();
  const rbf = buildRbfLayer();
  const globals = Float32Array.from({ length: 15 }, (_, i) => 0.01 * (i + 1));
  const archive: IBodyDnaArchive = {
    counts: BODY_LOD_COUNTS,
    limits: BODY_SKIN_LIMITS,
    faces: faces as unknown as readonly [Int32Array, Int32Array, Int32Array, Int32Array],
    transfers,
    jointRules,
    bodyIndex,
    uv: { combined: uv("combined"), body: uv("body") },
    topology: { combined: topology("combined"), body: topology("body") },
    defs: {
      combinedDef: definitionPrefix("combined"),
      bodyDef: definitionPrefix("body"),
    },
    behavior: {
      template: behavior.template,
      regression: behavior.regression,
      rbfb: rbf.bytes,
      rbfe: Uint8Array.from([1, 2, 3]),
      jbmd: Uint8Array.from([4, 5]),
      twsw: Uint8Array.from([6]),
      mlbh: Uint8Array.from([7, 8, 9]),
    },
    parts: {
      desc: 0x10001,
      defn: 0x10001,
      bhvr: 0x10001,
      geom: 0x10001,
      rbfb: 0x20001,
      rbfe: 0x20001,
      jbmd: 0x20001,
      twsw: 0x20001,
      mlbh: 0x20001,
    },
    descriptorSource: createDescriptor({ name: "Synthetic body", lods: 4 }),
  };
  return {
    archive,
    body: bodyRigSource(),
    positions,
    skin: bodySkin(),
    rest: bodyRestPose(),
    globals,
    rbf,
  };
}

function tinySkin(vertexCount: number, joints?: number): IDnaSkin {
  const offsets = new Uint32Array(vertexCount + 1);
  const weights = new Float32Array(vertexCount);
  const jointIds = new Uint16Array(vertexCount);
  for (let i = 0; i < vertexCount; i += 1) {
    offsets[i] = i;
    weights[i] = 1;
    jointIds[i] = joints === undefined ? 0 : (joints + i) % FACE_JOINT_COUNT;
  }
  offsets[vertexCount] = vertexCount;
  return { offsets, weights, jointIds };
}

const TETRA_POSITIONS = Float32Array.from([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]);
const TETRA_FACES = Int32Array.from([0, 1, 2, -1, 0, 1, 3, -1, 0, 2, 3, -1, 1, 2, 3, -1]);

function faceDefinition(levelSizes: readonly number[]): {
  definition: IDnaDefinition;
  levels: number[][];
} {
  const names = Array.from({ length: FACE_JOINT_COUNT }, (_, i) => `head_joint_${i}`);
  const levels: number[][] = [];
  let meshIndex = 0;
  const meshes: string[] = [];
  for (let lod = 0; lod < FACE_LOD_COUNT; lod += 1) {
    const level: number[] = [];
    for (let part = 0; part < (levelSizes[lod] ?? 0); part += 1) {
      level.push(meshIndex);
      meshes.push(`head_lod${lod}_part${part}`);
      meshIndex += 1;
    }
    levels.push(level);
  }
  const parents = new Uint16Array(FACE_JOINT_COUNT);
  parents[0] = 0;
  for (let i = 1; i < FACE_JOINT_COUNT; i += 1) parents[i] = Math.floor((i - 1) / 2);
  const translation = new Float32Array(FACE_JOINT_COUNT * 3);
  const rotation = new Float32Array(FACE_JOINT_COUNT * 3);
  for (let i = 0; i < FACE_JOINT_COUNT; i += 1) {
    translation[3 * i] = i % 11;
    translation[3 * i + 1] = 0.5 * (i % 5);
    translation[3 * i + 2] = 0.25 * (i % 3);
  }
  const definition: IDnaDefinition = {
    joints: mappingOf(levels.map((_, lod) => [lod])),
    mapsA: emptyMapping(),
    mapsB: emptyMapping(),
    levels: mappingOf(levels),
    lists: [[], [], names, [], [], meshes],
    parents,
    translation,
    rotation,
  };
  return { definition, levels };
}

function facePart(name: string, positions: Float32Array, skin = tinySkin(4)): IFaceDnaSourcePart {
  return {
    name,
    positions,
    polygons: TETRA_FACES,
    skin,
    uv: uvLayer(4, name.length),
    topology: topologyLayer(4, TETRA_FACES),
  };
}

function octahedron(): { positions: Float32Array; faces: Int32Array } {
  const r = 12;
  const positions = Float32Array.from([r, 0, 0, -r, 0, 0, 0, r, 0, 0, -r, 0, 0, 0, r, 0, 0, -r]);
  const faces = Int32Array.from([
    0, 2, 4, 2, 1, 4, 1, 3, 4, 3, 0, 4, 2, 0, 5, 1, 2, 5, 3, 1, 5, 0, 3, 5,
  ]);
  return { positions, faces };
}

function eyePart(
  positions: Float32Array,
  ids: Uint32Array,
  weights: Float32Array,
  match: Uint32Array,
): IEyeFitPart {
  const points = new Float32Array(ids.length * 3);
  for (let i = 0; i < ids.length; i += 1) {
    points.set(positions.subarray(3 * (ids[i] as number), 3 * (ids[i] as number) + 3), 3 * i);
  }
  return {
    side: ids,
    points,
    weights,
    match,
    tris: Uint32Array.from([0, 1, 2]),
  };
}

function eyeTemplate(shell: Float32Array, edge: Float32Array): IEyeFitTemplate {
  const eye = octahedron();
  const zeros = Float32Array.from([0, 0, 0]);
  const sideIds = Uint32Array.from([0, 1, 2]);
  const none = Uint32Array.from([]);
  const params = { offset: 0.05, regularity: 0.2, alignment: 1, contact: 1, tear: 0.5 };
  return {
    faces0: eye.faces,
    faces1: eye.faces,
    eye0: eye.positions,
    eye1: eye.positions.slice(),
    shell: [
      eyePart(shell, sideIds, Float32Array.from([1, 1, 0]), none),
      eyePart(shell, sideIds, zeros, none),
    ],
    edge: [eyePart(edge, sideIds, zeros, none), eyePart(edge, sideIds, zeros, none)],
    meshes: {
      5: { eye: params },
      7: { eye: params },
    },
    locks5: Uint32Array.from([2]),
    locks7: Uint32Array.from([]),
    tear5: Uint32Array.from([0]),
    tear7: Uint32Array.from([0]),
  };
}

function seamGap(shell: Float32Array, edge: Float32Array): number {
  const ax = (shell[3] as number) - (shell[0] as number);
  const ay = (shell[4] as number) - (shell[1] as number);
  const az = (shell[5] as number) - (shell[2] as number);
  const bx = (shell[6] as number) - (shell[0] as number);
  const by = (shell[7] as number) - (shell[1] as number);
  const bz = (shell[8] as number) - (shell[2] as number);
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const length = Math.hypot(nx, ny, nz) || 1;
  const dx = (shell[0] as number) - (edge[0] as number);
  const dy = (shell[1] as number) - (edge[1] as number);
  const dz = (shell[2] as number) - (edge[2] as number);
  return Math.abs((dx * nx + dy * ny + dz * nz) / length);
}

function syntheticBodyState(): IBodyState {
  return {
    version: 15,
    gui: new Float32Array(580),
    targets: [],
    v: new Float32Array(3 * BODY_VERTEX_COUNT),
    j: new Float32Array(3 * BODY_BONES),
    seam: new Float32Array(3 * BODY_VERTEX_COUNT),
    positions: new Float32Array(3 * BODY_VERTEX_COUNT),
    joints: new Float32Array(3 * BODY_BONES),
    axes: new Float32Array(3 * 3 * BODY_BONES),
    delta: 1,
    floor: false,
    locks: [],
    faceBlend: 1,
    faceState: null,
    scale: 1,
    evaluatePose: false,
    type: 18,
  };
}

describe("DNA 2.5 body and face codec", () => {
  it("round-trips synthetic body and head DNA bit-identically with LOD transfer and skin reduction", async () => {
    const fixture = buildBodyFixture();
    const input = {
      name: "Synthetic body",
      variant: "combined" as const,
      globals: fixture.globals,
      rig: {
        restPositions: fixture.positions,
        skin: fixture.skin,
        restJoints: fixture.rest.restJoints,
        restRotations: fixture.rest.restRotations,
      },
    };
    const bytes = encodeBodyDna(input, fixture.archive, fixture.body);
    const found = directory(bytes);
    expect(found.version).toBe("2.5");
    expect(found.layers.size).toBe(9);
    const desc = descriptor((found.layers.get("desc") as IDnaLayer).payload, 4);
    expect(desc.name).toBe("Synthetic body");
    expect(desc.units).toEqual([0, 0]);
    expect(desc.axes).toEqual([0, 2, 4]);
    expect(desc.lods).toBe(4);
    expect(await sniffDna(bytes)).toBe("combined");

    const doc = decodeBodyDna(bytes, fixture.archive, fixture.body);
    expect(doc.variant).toBe("combined");
    expect(doc.meshes.map((mesh: IDnaGeometryMesh) => mesh.positions.length / 3)).toEqual([
      54412, 13575, 4597, 1239,
    ]);
    for (let lod = 0; lod < 4; lod += 1) {
      const mesh = doc.meshes[lod] as IDnaGeometryMesh;
      const expectedNormals = polygonNormals(
        mesh.positions,
        fixture.archive.faces[lod] as Int32Array<ArrayBufferLike>,
      );
      for (let k = 0; k < expectedNormals.length; k += 1) {
        expect(Math.abs((mesh.normals[k] as number) - (expectedNormals[k] as number))).toBeLessThan(
          1e-5,
        );
      }
      for (let vertex = 0; vertex < mesh.positions.length / 3; vertex += 1) {
        const start = mesh.skin.offsets[vertex] as number;
        const end = mesh.skin.offsets[vertex + 1] as number;
        expect(end - start).toBeGreaterThan(0);
        expect(end - start).toBeLessThanOrEqual(BODY_SKIN_LIMITS[lod] as 4 | 12 | 8);
        let sum = 0;
        for (let k = start; k < end; k += 1) sum += mesh.skin.weights[k] as number;
        expect(Math.abs(sum - 1)).toBeLessThan(1e-3);
      }
    }
    const transferred1 = transferLod(
      fixture.archive.transfers[1] as IDnaLodTransfer,
      fixture.positions,
    );
    expect((doc.meshes[1] as IDnaGeometryMesh).positions.length).toBe(transferred1.length);
    for (let k = 0; k < transferred1.length; k += 1) {
      expect(
        Math.abs(
          ((doc.meshes[1] as IDnaGeometryMesh).positions[k] as number) -
            (transferred1[k] as number),
        ),
      ).toBeLessThan(1e-4);
    }
    expect((doc.meshes[3] as IDnaGeometryMesh).skin.offsets[0]).toBe(0);
    expect((doc.meshes[3] as IDnaGeometryMesh).skin.weights.length).toBeLessThanOrEqual(4 * 1239);

    const reencoded = encodeBodyDna(
      {
        name: doc.name,
        variant: doc.variant,
        globals: fixture.globals,
        descriptor: doc.descriptor,
        rig: {
          restPositions: (doc.meshes[0] as IDnaGeometryMesh).positions,
          skin: (doc.meshes[0] as IDnaGeometryMesh).skin,
          restJoints: doc.rig.restJoints,
          restRotations: doc.rig.restRotations,
        },
      },
      fixture.archive,
      fixture.body,
    );
    expect(equalBytes(reencoded, bytes)).toBe(true);

    const bodyBytes = encodeBodyDna({ ...input, variant: "body" }, fixture.archive, fixture.body);
    expect(await sniffDna(bodyBytes)).toBe("body");
    const bodyDoc = decodeBodyDna(bodyBytes, fixture.archive, fixture.body);
    expect(bodyDoc.variant).toBe("body");
    expect(bodyDoc.meshes.map((mesh) => mesh.positions.length / 3)).toEqual([
      30455, 7622, 3328, 985,
    ]);
    for (const lod of [0, 1, 3]) {
      const combined = doc.meshes[lod] as IDnaGeometryMesh;
      const separate = bodyDoc.meshes[lod] as IDnaGeometryMesh;
      const ids = fixture.archive.bodyIndex[lod] as Uint32Array<ArrayBufferLike>;
      expect(separate.normals.length).toBe(ids.length * 3);
      for (const sample of [0, Math.floor(ids.length / 2), ids.length - 1]) {
        const welded = ids[sample] as number;
        expect(separate.normals[3 * sample]).toBe(combined.normals[3 * welded]);
        expect(separate.normals[3 * sample + 1]).toBe(combined.normals[3 * welded + 1]);
        expect(separate.normals[3 * sample + 2]).toBe(combined.normals[3 * welded + 2]);
        expect(separate.positions[3 * sample]).toBe(combined.positions[3 * welded]);
      }
    }

    // Head DNA: eight LODs, transfer from the unsnapped LOD 0, eye fit, then seam snap last.
    const levelSizes = [9, 9, 8, 7, 5, 4, 4, 4];
    const { definition, levels } = faceDefinition(levelSizes);
    const lod0Parts: IFaceDnaSourcePart[] = [];
    const eye = octahedron();
    for (let part = 0; part < 9; part += 1) {
      if (part === 3 || part === 4) {
        const octFaces = triangleStride(eye.faces);
        lod0Parts.push({
          name: `head_lod0_part${part}`,
          positions: eye.positions.slice(),
          polygons: octFaces,
          skin: tinySkin(6),
          uv: uvLayer(6, part),
          topology: encodeTopology({
            vertex: Uint32Array.from({ length: 6 }, (_, i) => i),
            texture: Uint32Array.from({ length: 6 }, (_, i) => i),
            direction: Uint32Array.from({ length: 6 }, (_, i) => i),
            polygons: polygonsOf(octFaces),
          }),
        });
        continue;
      }
      const positions = TETRA_POSITIONS.slice();
      if (part === 5) {
        // Shell and edge parts share a world frame near the +Z eye pole.
        positions.set([0, 0, 13, 0.5, 0, 12.5, 0, 0.5, 12.5, 0.2, 0.2, 12.8]);
      }
      if (part === 7) {
        positions.set([0, 0, 13.02, 0.5, 0, 12.5, 0, 0.5, 12.5, 0.2, 0.2, 12.8]);
      }
      lod0Parts.push(facePart(`head_lod0_part${part}`, positions));
    }
    const driverPositions = spherePositions(64, 50);
    const sourceParts: IFaceDnaSourcePart[] = [...lod0Parts];
    for (let lod = 1; lod < FACE_LOD_COUNT; lod += 1) {
      for (let part = 0; part < (levelSizes[lod] ?? 0); part += 1) {
        const name = `head_lod${lod}_part${part}`;
        const base = facePart(name, TETRA_POSITIONS.slice());
        sourceParts.push({
          ...base,
          positions: undefined,
          transfer: transferLattice(4, driverPositions.length / 3, lod + part),
        });
      }
    }
    const shell = (lod0Parts[5] as IFaceDnaSourcePart).positions as Float32Array;
    const edge = (lod0Parts[7] as IFaceDnaSourcePart).positions as Float32Array;
    const seamTarget = (lod0Parts[8] as IFaceDnaSourcePart).positions as Float32Array;
    const resolved = buildFaceParts({
      driverPositions,
      parts: sourceParts,
      eyeFit: {
        template: eyeTemplate(shell.slice(), edge.slice()),
        slots: { 3: 3, 4: 4, 5: 5, 7: 7 },
      },
      seamSnaps: [{ part: 5, vertex: 0, targetPart: 8, targetVertex: 0 }],
    });
    // The unsnapped LOD 0 snapshot drives LOD 1..7 transfer, not the fitted shell.
    const expectedLod1 = transferLod(
      transferLattice(4, driverPositions.length / 3, 1),
      driverPositions,
    );
    const firstLod1Part = resolved[9] as IFaceDnaPart;
    expect(firstLod1Part.positions.length).toBe(expectedLod1.length);
    for (let k = 0; k < expectedLod1.length; k += 1) {
      expect(
        Math.abs((firstLod1Part.positions[k] as number) - (expectedLod1[k] as number)),
      ).toBeLessThan(1e-4);
    }
    // Seam snap ran last on the eye-fitted vertex.
    expect((resolved[5] as IFaceDnaPart).positions[0]).toBe(seamTarget[0]);
    expect((resolved[5] as IFaceDnaPart).positions[1]).toBe(seamTarget[1]);
    expect((resolved[5] as IFaceDnaPart).positions[2]).toBe(seamTarget[2]);

    const baseDesc = createDescriptor({ name: "Synthetic head", lods: FACE_LOD_COUNT });
    const faceLayers = new Map(
      ["bhvr", "rbfb", "rbfe", "jbmd", "twsw", "mlbh"].map((key) => [
        key,
        {
          key,
          revision: key === "bhvr" ? 0x10001 : 0x20001,
          payload: Uint8Array.from([
            key.charCodeAt(0),
            key.charCodeAt(1),
            key.charCodeAt(2),
            key.charCodeAt(3),
          ]),
        },
      ]),
    );
    const faceBytes = encodeFaceDna({
      name: "Synthetic head",
      descriptor: descriptor(baseDesc, FACE_LOD_COUNT),
      definition,
      parts: resolved,
      layers: faceLayers,
    });
    expect(await sniffDna(faceBytes)).toBe("face");
    const faceFound = directory(faceBytes);
    expect(faceFound.version).toBe("2.5");
    expect(
      descriptor((faceFound.layers.get("desc") as IDnaLayer).payload, FACE_LOD_COUNT).lods,
    ).toBe(8);
    const faceDoc = decodeFaceDna(faceBytes);
    expect(faceDoc.parts.length).toBe(levelSizes.reduce((sum, count) => sum + count, 0));
    expect(faceDoc.parts.map((part: IFaceDnaPart) => part.normals.length)).toEqual(
      faceDoc.parts.map((part) => part.positions.length),
    );
    expect(faceDoc.definition.lists[5]).toHaveLength(
      levelSizes.reduce((sum, count) => sum + count, 0),
    );
    expect(levels).toHaveLength(8);
    const faceReencoded = encodeFaceDna({
      name: faceDoc.name,
      descriptor: faceDoc.descriptor,
      definition: faceDoc.definition,
      parts: faceDoc.parts,
      layers: faceDoc.layers,
    });
    expect(equalBytes(faceReencoded, faceBytes)).toBe(true);

    // Eye seam error stays below 0.05 mm (0.005 cm).
    const fittedShell = shell.slice();
    const fittedEdge = edge.slice();
    const gapBefore = seamGap(fittedShell, fittedEdge);
    fitEyes(eyeTemplate(shell.slice(), edge.slice()), {
      3: octahedron().positions,
      4: octahedron().positions.slice(),
      5: fittedShell,
      7: fittedEdge,
    });
    expect(gapBefore).toBeGreaterThan(0.005);
    expect(seamGap(fittedShell, fittedEdge)).toBeLessThanOrEqual(0.005);
  });

  it("fits the eye shell without moving locked vertices", () => {
    const shell = Float32Array.from([0, 0, 13, 0.5, 0, 12.5, 0, 0.5, 12.5, 0.2, 0.2, 12.8]);
    const edge = Float32Array.from([0, 0, 13.02, 0.5, 0, 12.5, 0, 0.5, 12.5, 0.2, 0.2, 12.8]);
    const template = eyeTemplate(shell.slice(), edge.slice());
    const sphere = octahedron();
    const lockedBefore = shell.slice(6, 9);
    const initialDistance = Math.hypot(shell[0] as number, shell[1] as number, shell[2] as number);
    fitEyes(template, {
      3: sphere.positions,
      4: sphere.positions.slice(),
      5: shell,
      7: edge,
    });
    expect(shell[6]).toBe(lockedBefore[0]);
    expect(shell[7]).toBe(lockedBefore[1]);
    expect(shell[8]).toBe(lockedBefore[2]);
    expect(Math.hypot(shell[0] as number, shell[1] as number, shell[2] as number)).not.toBe(
      initialDistance,
    );
  });

  it("rejects corrupt DNA and state inputs with typed MetaHumanAssetError codes", async () => {
    const fixture = buildBodyFixture();
    const bytes = encodeBodyDna(
      {
        name: "Synthetic body",
        variant: "combined",
        globals: fixture.globals,
        rig: {
          restPositions: fixture.positions,
          skin: fixture.skin,
          restJoints: fixture.rest.restJoints,
          restRotations: fixture.rest.restRotations,
        },
      },
      fixture.archive,
      fixture.body,
    );

    const offsetCorrupt = bytes.slice();
    new DataView(offsetCorrupt.buffer).setUint32(11 + 8, bytes.length, false);
    expectCode(() => directory(offsetCorrupt), "TN_MH_DNA_OFFSET");

    const overlap = bytes.slice();
    const overlapView = new DataView(overlap.buffer);
    const firstOffset = overlapView.getUint32(11 + 8, false);
    overlapView.setUint32(11 + 16 + 8, firstOffset, false);
    expectCode(() => directory(overlap), "TN_MH_DNA_OFFSET");

    const endian = bytes.slice();
    const endianView = new DataView(endian.buffer);
    endianView.setUint16(3, 2, true);
    endianView.setUint16(5, 5, true);
    expectCode(() => directory(endian), "TN_MH_DNA_FORMAT");

    await expectCodeAsync(
      () =>
        fileBytes({
          size: DNA_FILE_LIMIT + 1,
          arrayBuffer: async () => new ArrayBuffer(0),
        }),
      "TN_MH_DNA_LIMIT",
    );
    expectCode(() => directory(new Uint8Array(DNA_FILE_LIMIT + 1)), "TN_MH_DNA_LIMIT");
    expectCode(() => new Writer().grow(DNA_FILE_LIMIT + 1), "TN_MH_DNA_LIMIT");

    const missingLayer = assemble(
      { desc: 0x10001, defn: 0x10001, geom: 0x10001, rbfb: 0x20001 },
      {
        desc: (directory(bytes).layers.get("desc") as IDnaLayer).payload,
        defn: (directory(bytes).layers.get("defn") as IDnaLayer).payload,
        geom: (directory(bytes).layers.get("geom") as IDnaLayer).payload,
        rbfb: Uint8Array.from([1]),
      },
    );
    expectCode(() => directory(missingLayer), "TN_MH_DNA_LAYER");

    const badGeom = bytes.slice();
    const geomOffset = (directory(badGeom).layers.get("geom") as IDnaLayer).payload.byteOffset;
    new DataView(badGeom.buffer, badGeom.byteOffset).setUint32(geomOffset, 0xffffffff, false);
    expectCode(() => decodeBodyDna(badGeom, fixture.archive, fixture.body), "TN_MH_DNA_FORMAT");

    const truncated = bytes.slice(0, bytes.length - 1);
    expectCode(() => directory(truncated), "TN_MH_DNA_OFFSET");

    const state = syntheticBodyState();
    const validState = writeBodyState(state);
    expect(stateType(validState)).toBe("body");
    expect(new DataView(validState.buffer).getUint32(0, true)).toBe(bodyMagic);
    const badVersion = validState.slice();
    new DataView(badVersion.buffer).setUint32(4, 99, true);
    expectCode(() => readBodyState(badVersion), "TN_MH_STATE_FORMAT");
    const badMatrix = validState.slice();
    new DataView(badMatrix.buffer).setUint32(17, 579, true);
    expectCode(() => readBodyState(badMatrix), "TN_MH_STATE_DIMENSION");
  });

  it("ports fixed-compatibility hashes, prior estimation, head diffusion, and RBF regression guards", () => {
    expect(Object.keys(fixedHashes)).toHaveLength(18);
    expect(Object.values(fixedHashes).every((name) => /^[f|m]_[a-z]{3}_[a-z]{3}$/.test(name))).toBe(
      true,
    );
    const layers = new Map<string, { key: string; revision: number; payload: Uint8Array }>();
    expect(fixedIdentity(layers, { parts: {} })).toBeNull();
    const partial = new Map([
      ["defn", { key: "defn", revision: 1, payload: Uint8Array.from([1]) }],
    ]);
    expect(fixedIdentity(partial, { parts: { defn: 1 } })).toBeNull();

    const matrix = Float64Array.from([4, 0, 1, 3]);
    const solved = solvePositiveDefinite(matrix, Float64Array.from([6, 7]));
    expect(solved[0] as number).toBeCloseTo(1, 6);
    expect(solved[1] as number).toBeCloseTo(2, 6);

    const vertexCount = 64;
    const base = new Float32Array(vertexCount * 3);
    const positions = new Float32Array(vertexCount * 3);
    const basis = new Float32Array(vertexCount * 2 * 3);
    const basisIds = new Uint16Array(vertexCount * 2);
    const basisOffsets = new Uint32Array(vertexCount + 1);
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      basisOffsets[vertex] = 2 * vertex;
      basis[6 * vertex] = 1;
      basis[6 * vertex + 3] = 0;
      basis[6 * vertex + 2] = 0;
      basis[6 * vertex + 5] = 1;
      basisIds[2 * vertex] = 0;
      basisIds[2 * vertex + 1] = 1;
      positions[3 * vertex] = 3;
      positions[3 * vertex + 1] = 7;
      positions[3 * vertex + 2] = -4;
    }
    basisOffsets[vertexCount] = 2 * vertexCount;
    const prior = estimatePrior({ base, basis, basisIds, basisOffsets, dimensions: 2 }, positions);
    expect(prior).toHaveLength(2);
    expect(Math.abs((prior[0] as number) - 3)).toBeLessThan(0.1);
    expect(Math.abs((prior[1] as number) + 4)).toBeLessThan(0.1);
    positions.fill(20);
    const clamped = estimatePrior(
      {
        base,
        basis,
        basisIds,
        basisOffsets,
        dimensions: 2,
        fromRaw: (raw) => Float32Array.from(raw, (v) => v * 2),
      },
      positions,
    );
    expect(clamped[0] as number).toBeCloseTo(12, 5);
    expect(clamped[1] as number).toBeCloseTo(12, 5);

    // fillHead: body vertices are Dirichlet boundaries; 20 rings diffuse into missing head vertices.
    const chain = 100;
    const triangles = new Uint32Array((chain - 2) * 3);
    for (let i = 0; i < chain - 2; i += 1) {
      triangles[3 * i] = i;
      triangles[3 * i + 1] = i + 1;
      triangles[3 * i + 2] = i + 2;
    }
    const graph = topology(chain, triangles);
    const baselinePositions = new Float32Array(chain * 3);
    const baselineJoints = new Float32Array(3);
    const rigJoints = Float32Array.from([10, 0, 0]);
    const identity = Float32Array.from([0, 0, 0, 1]);
    const lookup = new Int32Array(chain).fill(-1);
    lookup[0] = 0;
    const headPositions = new Float32Array(chain * 3);
    headPositions[0] = 12;
    fillHead({
      headJoint: 0,
      baseline: {
        restPositions: baselinePositions,
        restJoints: baselineJoints,
        restRotations: identity,
      },
      rig: { restJoints: rigJoints, restRotations: identity },
      lookup,
      positions: headPositions,
      topology: graph,
      exact: false,
    });
    expect(headPositions[0]).toBe(12);
    expect(headPositions[3 * 90] as number).toBeCloseTo(10, 5);
    expect(headPositions[3 * 1] as number).toBeGreaterThan(10);
    expect(headPositions[3 * 1] as number).toBeLessThan(12);

    const rbf = buildRbfLayer();
    const solvers = parseRbfSolvers(rbf.bytes);
    expect(solvers).toHaveLength(RBF_SOLVER_COUNT);
    expect(solvers.reduce((sum, solver) => sum + solver.poses.length, 0)).toBe(286);
    expect(compatiblePosedRBF(rbf.bytes.slice(), rbf.bytes)).toBe(true);
    const brokenRbf = rbf.bytes.slice();
    brokenRbf[brokenRbf.length - 1] = (brokenRbf[brokenRbf.length - 1] as number) ^ 1;
    expect(compatiblePosedRBF(brokenRbf, rbf.bytes)).toBe(false);
    const rewritten = rbf.bytes.slice();
    writePosedTargets(rewritten, rbf.targets);
    expect(equalBytes(rewritten, rbf.bytes)).toBe(true);
    const fixture = buildBodyFixture();
    const posed = readPosedBehavior(
      { bhvr: fixture.archive.behavior.template, rbfb: fixture.archive.behavior.rbfb },
      { rbfb: fixture.archive.behavior.rbfb },
    );
    expect(posed.drivers).toHaveLength(72);
    expect(posed.rows.length).toBe(72);
    expect(posed.values.every(Number.isFinite)).toBe(true);
  });

  it("accepts a non-null fixed identity and seam targets past the joint range", () => {
    const fixture = buildBodyFixture();
    const definition = encodeDefinition(bodyDefinition("combined"));
    const rig = readDefinition(fixture.body, definition, fixture.archive.defs, "f_med_nrw");
    expect(rig.variant).toBe("combined");
    expect(rig.restJoints).toHaveLength(BODY_BONES * 3);

    const lod3 = fixture.archive.transfers[3] as IDnaLodTransfer;
    const seamArchive = {
      ...fixture.archive,
      transfers: [
        null,
        fixture.archive.transfers[1],
        fixture.archive.transfers[2],
        { ...lod3, seam: Int32Array.from([0, 400]) },
      ] as unknown as IBodyDnaArchive["transfers"],
    };
    const skin = reduceSkin(seamArchive, 3, fixture.skin, new Int32Array(BODY_BONES));
    expect(skin.offsets.length).toBe(1239 + 1);
  });

  it("keeps obtuse eye triangles numerically regular, supports split normals, and rejects non-UTF-8 magic", () => {
    const eye = octahedron();
    const sideIds = Uint32Array.from([0, 1, 2]);
    const none = Uint32Array.from([]);
    const zeros = Float32Array.from([0, 0, 0]);
    const params = { offset: 0.05, regularity: 0.2, alignment: 1, contact: 1, tear: 0.5 };
    const shell = Float32Array.from([0, 0, 13, 1, 0, 12.9, -1, 0, 12.9]);
    const edge = Float32Array.from([0, 0, 13.02, 1, 0, 12.9, -1, 0, 12.9]);
    const empty = Uint32Array.from([]);
    const emptyWeights = Float32Array.from([]);
    const template: IEyeFitTemplate = {
      faces0: eye.faces,
      faces1: eye.faces,
      eye0: eye.positions,
      eye1: eye.positions.slice(),
      shell: [
        eyePart(shell, sideIds, Float32Array.from([1, 1, 0]), none),
        eyePart(shell, empty, emptyWeights, none),
      ],
      edge: [eyePart(edge, empty, emptyWeights, none), eyePart(edge, empty, emptyWeights, none)],
      meshes: { 5: { eye: params }, 7: { eye: params } },
      locks5: Uint32Array.from([2]),
      locks7: Uint32Array.from([]),
      tear5: Uint32Array.from([0]),
      tear7: Uint32Array.from([0]),
    };
    const shellCopy = shell.slice();
    const edgeCopy = edge.slice();
    fitEyes(template, { 3: eye.positions, 4: eye.positions.slice(), 5: shellCopy, 7: edgeCopy });
    expect(shellCopy[2] as number).toBeGreaterThan(13.02);

    const base = facePart("head_lod0_part0", TETRA_POSITIONS.slice());
    const splitNormals = new Float32Array(6 * 3);
    for (let i = 0; i < 6; i += 1) splitNormals[3 * i + 2] = 1;
    const splitPart = {
      name: base.name,
      positions: base.positions as Float32Array,
      normals: splitNormals,
      skin: base.skin,
      uv: base.uv,
      topology: base.topology,
    };
    const partBytes = writeDnaPart(splitPart);
    const part = readDnaPart(partBytes, base.name, FACE_JOINT_COUNT);
    expect(part.normals).toHaveLength(18);

    const { definition } = faceDefinition([1, 0, 0, 0, 0, 0, 0, 0]);
    const faceBytes = encodeFaceDna({
      name: "Split normals",
      descriptor: descriptor(
        createDescriptor({ name: "Split normals", lods: FACE_LOD_COUNT }),
        FACE_LOD_COUNT,
      ),
      definition,
      parts: [splitPart],
      layers: new Map([
        [
          "bhvr",
          {
            key: "bhvr",
            revision: 0x10001,
            payload: Uint8Array.from([1, 2, 3, 4]),
          },
        ],
      ]),
    });
    expect(decodeFaceDna(faceBytes).parts[0]?.normals).toHaveLength(18);

    expectCode(
      () => directory(Uint8Array.from([0xff, 0xfe, 0xfd, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
      "TN_MH_DNA_FORMAT",
    );

    const rbf = buildRbfLayer();
    const original = rbf.bytes.slice();
    expectCode(() => writePosedTargets(original, rbf.targets.subarray(0, 4)), "TN_MH_DNA_FORMAT");
    expect(equalBytes(original, rbf.bytes)).toBe(true);
  });
});
