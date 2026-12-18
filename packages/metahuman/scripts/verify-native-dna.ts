import { writeFileSync } from "node:fs";
import { decodeFaceDna } from "../src/dna/face-dna.js";
import {
  Reader,
  Writer,
  assemble,
  createDescriptor,
  descriptor,
  directory,
} from "../src/dna/format.js";
import { encodeTopologyLayer, encodeUvLayer, writeDnaPart } from "../src/dna/geometry.js";
import { encodeDefinition, parseDefinition } from "../src/dna/rig.js";
import {
  BODY_BONE_COUNT,
  BODY_GUI_COUNT,
  BODY_VERTEX_COUNT,
  FACE_PATCH_COUNTS,
  FACE_POINT_COUNT,
  readBodyState,
  readFaceState,
  writeBodyState,
  writeFaceState,
} from "../src/dna/state/binary.js";

const cases: { name: string; kind: string; bytes: string; code: string }[] = [];

function check(name: string, kind: string, data: Uint8Array, validate: () => unknown) {
  let code = "";
  try {
    validate();
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error)) throw error;
    code = String(error.code);
  }
  cases.push({ name, kind, bytes: Buffer.from(data).toString("hex"), code });
}

for (const lods of [4, 8]) {
  const joints = lods === 4 ? 342 : 870;
  const mapping = { ids: Array<number>(lods).fill(0), lists: [[0]] };
  const empty = { ids: [], lists: [] };
  const desc = createDescriptor({ name: "Synthetic rig", lods });
  const defn = encodeDefinition({
    joints: mapping,
    levels: mapping,
    mapsA: empty,
    mapsB: empty,
    lists: [
      [],
      [],
      Array.from({ length: joints }, (_, i) => `joint_${i}`),
      [],
      [],
      Array.from({ length: lods }, (_, i) => `mesh_${i}`),
    ],
    parents: new Uint16Array(joints),
    translation: new Float32Array(joints * 3),
    rotation: new Float32Array(joints * 3),
  });

  const geom = new Writer();
  const part = writeDnaPart({
    positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0),
    normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1),
    uv: encodeUvLayer(Float32Array.of(0, 0, 1, 0, 0, 1)),
    topology: encodeTopologyLayer({
      vertex: [0, 1, 2],
      texture: [0, 1, 2],
      direction: [0, 1, 2],
      polygons: [[0, 1, 2]],
    }),
    skin: {
      offsets: Uint32Array.of(0, 1, 2, 3),
      jointIds: Uint16Array.of(0, 0, 0),
      weights: Float32Array.of(1, 1, 1),
    },
  });
  geom.u32(lods);
  for (let lod = 0; lod < lods; lod++) {
    geom.u32(part.length);
    geom.raw(part);
  }
  const entries = { desc, defn, geom: geom.result(), bhvr: Uint8Array.of(0) };
  const revisions = { desc: 0x10001, defn: 0x10001, geom: 0x10001, bhvr: 0x10001 };
  const dna = assemble(revisions, entries);
  const validate = (bytes: Uint8Array) => {
    const { layers } = directory(bytes);
    const descLayer = layers.get("desc");
    const defnLayer = layers.get("defn");
    if (!descLayer || !defnLayer) throw new Error("Required fixture layer is missing");
    descriptor(descLayer.payload, lods);
    parseDefinition(defnLayer.payload, lods === 8);
    if (lods === 8) {
      if (decodeFaceDna(bytes).parts.length !== 8) throw new Error("Missing fixture face meshes");
    } else {
      const geomLayer = layers.get("geom");
      if (!geomLayer) throw new Error("Missing fixture geometry");
      const geometry = new Reader(geomLayer.payload);
      geometry.expect(lods);
      for (let lod = 0; lod < lods; lod++) {
        new Reader(geometry.take(geometry.u32())).xyz(3, 1000);
      }
      geometry.done();
    }
  };

  check(`DNA ${lods} LODs`, "dna", dna, () => validate(dna));
  const badOffset = dna.slice();
  new DataView(badOffset.buffer).setUint32(19, 1);
  check("invalid layer offset", "dna", badOffset, () => validate(badOffset));
  const badRig = defn.slice();
  const parentStart = defn.length - 6 * (4 + 4 * joints) - 2 * joints;
  new DataView(badRig.buffer).setUint16(parentStart + 2, 1);
  const corrupt = assemble(revisions, { ...entries, defn: badRig });
  check("invalid parent", "dna", corrupt, () => validate(corrupt));
  const badGeometry = entries.geom.slice();
  new DataView(badGeometry.buffer).setUint32(0, lods + 1);
  const invalidLods = assemble(revisions, { ...entries, geom: badGeometry });
  check("unexpected LOD mesh count", "dna", invalidLods, () => validate(invalidLods));
}

for (const version of [14, 15] as const) {
  const body = writeBodyState({
    version,
    gui: new Float32Array(BODY_GUI_COUNT),
    targets: [["Height", 180]],
    v: new Float32Array(3 * BODY_VERTEX_COUNT),
    j: new Float32Array(3 * BODY_BONE_COUNT),
    seam: new Float32Array(0),
    positions: new Float32Array(3 * BODY_VERTEX_COUNT),
    joints: new Float32Array(3 * BODY_BONE_COUNT),
    axes: new Float32Array(9 * BODY_BONE_COUNT),
    delta: 0,
    floor: false,
    locks: [0],
    faceBlend: 0,
    faceState: null,
    scale: 1,
    evaluatePose: true,
    type: 0,
  });
  check(`Creator body v${version}`, "body", body, () => readBodyState(body));
  if (version === 15) {
    new DataView(body.buffer).setUint32(17, 42, true);
    check("invalid body matrix dimensions", "body", body, () => readBodyState(body));
  }
}

for (const version of [2, 3] as const) {
  const face = writeFaceState({
    version,
    patches: FACE_PATCH_COUNTS.map(([modes]) => ({
      scale: 1,
      center: new Float32Array(3),
      quaternion: Float32Array.of(0, 0, 0, 1),
      weights: new Float32Array(modes),
      offsets: new Float32Array(0),
    })),
    points: new Float32Array(3 * FACE_POINT_COUNT),
    markers: [0],
    factor: 0,
    symmetry: true,
    evaluateBody: true,
    orientation: 0,
    normals: new Float32Array(0),
    lods: [],
  });
  check(`Creator face v${version}`, "face", face, () => readFaceState(face));
  if (version === 3) {
    const truncated = face.subarray(0, -1);
    check("truncated face", "face", truncated, () => readFaceState(truncated));
  }
}

const output = process.argv[2];
if (!output) throw new Error("Specify an interchange fixture output path");
writeFileSync(output, JSON.stringify(cases));
