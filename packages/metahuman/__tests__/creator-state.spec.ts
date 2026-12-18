import { describe, expect, it } from "vitest";

import { type IDnaLodTransfer, polygonNormals, transferLod } from "../src/dna/geometry.js";
import {
  FACE_MARKER_COUNT,
  FACE_NORMAL_COUNT,
  FACE_PATCH_COUNTS,
  FACE_POINT_COUNT,
  type IBodyState,
  type IFacePatchState,
  type IFaceState,
  STATE_LOD_COUNTS,
  readBodyState,
  readFaceState,
  stateType,
  writeBodyState,
  writeFaceState,
} from "../src/dna/state/binary.js";
import {
  bodyAxesFromRotations,
  bodyRotationsFromAxes,
  writeBodyStatePreserving,
} from "../src/dna/state/body.js";
import {
  type INormalLodSource,
  alignQuaternionHemisphere,
  bodyNormals,
  writeFaceStatePreserving,
} from "../src/dna/state/index.js";
import { MetaHumanAssetError } from "../src/errors.js";

const BODY_VERTEX_COUNT = 54412;
const BODY_BONE_COUNT = 342;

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

function fillArray(length: number, seed: number, scale = 0.5): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = Math.fround((((i * 37 + seed) % 101) / 101) * scale);
  }
  return out;
}

function bodyStateFixture(version: 14 | 15): IBodyState {
  const gui = fillArray(580, 1, 10);
  const v = fillArray(3 * BODY_VERTEX_COUNT, 3, 1);
  const j = fillArray(3 * BODY_BONE_COUNT, 5, 1);
  const seam = fillArray(3 * BODY_VERTEX_COUNT, 7, 1);
  const positions = fillArray(3 * BODY_VERTEX_COUNT, 11, 1);
  const joints = fillArray(3 * BODY_BONE_COUNT, 13, 1);
  const axes = new Float32Array(3 * 3 * BODY_BONE_COUNT);
  for (let joint = 0; joint < BODY_BONE_COUNT; joint += 1) {
    axes[9 * joint] = 1;
    axes[9 * joint + 4] = 1;
    axes[9 * joint + 8] = 1;
  }
  return {
    version,
    gui,
    targets: [
      ["Height", 172.5],
      ["Arm span", 180.25],
    ],
    v,
    j,
    seam,
    positions,
    joints,
    axes,
    delta: 0.75,
    floor: true,
    locks: [0, 12, 579],
    faceBlend: 0.5,
    faceState: fillArray(1397, 17, 1),
    scale: 1.02,
    evaluatePose: version === 15,
    type: 18,
  };
}

function faceStateFixture(version: 2 | 3): IFaceState {
  const patches = FACE_PATCH_COUNTS.map(([modes, points], index) => {
    const weights = fillArray(modes, index, 5);
    const offsets = fillArray(3 * points, index + 1, 0.05);
    const center = fillArray(3, index + 2, 5);
    center[2] = Math.fround((center[2] as number) + 12);
    const rotation = index % 2 === 0 ? [0, 0, 0, 1] : [0, 0.3, 0, 0.9539392];
    return {
      scale: 0.9 + index * 0.005,
      center,
      quaternion: Float32Array.from(rotation),
      weights,
      offsets,
    };
  });
  const markers = Array.from({ length: FACE_MARKER_COUNT }, (_, i) => FACE_MARKER_COUNT - 1 - i);
  const normals = new Float32Array(FACE_NORMAL_COUNT * 3);
  for (let i = 0; i < FACE_NORMAL_COUNT; i += 1) {
    normals[3 * i] = 0;
    normals[3 * i + 1] = 0;
    normals[3 * i + 2] = 1;
  }
  return {
    version,
    patches,
    points: fillArray(FACE_POINT_COUNT * 3, 19, 100),
    markers,
    factor: 1,
    symmetry: true,
    evaluateBody: version === 3,
    orientation: 0,
    normals,
    lods: [...STATE_LOD_COUNTS],
  };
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

function triangleFaces(count: number): Int32Array {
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

function normalSource(): INormalLodSource {
  const transfers = [
    null,
    lattice(13575),
    lattice(4597),
    lattice(1239),
  ] as unknown as INormalLodSource["transfers"];
  return {
    counts: STATE_LOD_COUNTS,
    faces: [
      triangleFaces(54412),
      triangleFaces(13575),
      triangleFaces(4597),
      triangleFaces(1239),
    ] as unknown as INormalLodSource["faces"],
    transfers,
  };
}

function lattice(lowCount: number): IDnaLodTransfer {
  const ids = new Uint32Array(lowCount * 3);
  const w = new Float32Array(lowCount * 3);
  const delta = new Float32Array(lowCount * 3);
  for (let i = 0; i < lowCount; i += 1) {
    const base = 3 * i;
    ids[3 * i] = base % 54412;
    ids[3 * i + 1] = (base + 1) % 54412;
    ids[3 * i + 2] = (base + 2) % 54412;
    w[3 * i] = 1 / 3;
    w[3 * i + 1] = 1 / 3;
    w[3 * i + 2] = 1 / 3;
    delta[3 * i] = 0.05;
    delta[3 * i + 1] = 0.02;
    delta[3 * i + 2] = -0.03;
  }
  return { ids, w, delta, seam: new Int32Array(0) };
}

function rmsDelta(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const diff = (a[i] as number) - (b[i] as number);
    sum += diff * diff;
  }
  return Math.sqrt(sum / a.length);
}

describe("Creator .body and .face state codecs", () => {
  it("round-trips .body v14 and v15 states bit-identically and preserves exact unmodified bytes", () => {
    const state = bodyStateFixture(15);
    const bytes15 = writeBodyState(state);
    expect(stateType(bytes15)).toBe("body");
    const parsed = readBodyState(bytes15);
    expect(parsed.version).toBe(15);
    expect(parsed.evaluatePose).toBe(true);
    expect(parsed.delta).toBe(state.delta);
    expect(parsed.floor).toBe(true);
    expect(parsed.targets).toEqual(state.targets);
    expect(parsed.locks).toEqual(state.locks);
    expect(parsed.faceState?.length).toBe(1397);
    expect(Buffer.from(writeBodyState(parsed)).equals(Buffer.from(bytes15))).toBe(true);

    const bytes14 = writeBodyState({ ...state, version: 14 });
    expect(bytes14.length).toBe(bytes15.length - 1);
    const parsed14 = readBodyState(bytes14);
    expect(parsed14.version).toBe(14);
    expect(parsed14.evaluatePose).toBe(false);
    expect(Buffer.from(writeBodyState(parsed14)).equals(Buffer.from(bytes14))).toBe(true);
    const upgraded = writeBodyState({ ...parsed14, version: 15 });
    expect(upgraded.length).toBe(bytes14.length + 1);
    expect(readBodyState(upgraded).version).toBe(15);

    const preserved = writeBodyStatePreserving(readBodyState(bytes15), bytes15);
    expect(preserved).toBe(bytes15);
    const changed = { ...readBodyState(bytes15), delta: 0.5 };
    const edited = writeBodyStatePreserving(changed, bytes15);
    expect(edited).not.toBe(bytes15);
    expect(readBodyState(edited).delta).toBe(0.5);
  });

  it("round-trips .face v2 and v3 states with 4-LOD normals within 5e-5 RMS and preserves exact bytes", () => {
    const state = faceStateFixture(3);
    const bytes3 = writeFaceState(state);
    expect(stateType(bytes3)).toBe("face");
    const parsed = readFaceState(bytes3);
    expect(parsed.version).toBe(3);
    expect(parsed.patches).toHaveLength(22);
    expect(parsed.evaluateBody).toBe(true);
    expect(parsed.markers).toEqual(state.markers);
    expect(Buffer.from(writeFaceState(parsed)).equals(Buffer.from(bytes3))).toBe(true);

    const bytes2 = writeFaceState({ ...state, version: 2 });
    expect(bytes2.length).toBe(bytes3.length - 1);
    const parsed2 = readFaceState(bytes2);
    expect(parsed2.version).toBe(2);
    expect(parsed2.evaluateBody).toBe(true);
    expect(Buffer.from(writeFaceState(parsed2)).equals(Buffer.from(bytes2))).toBe(true);

    const preserved = writeFaceStatePreserving(readFaceState(bytes3), bytes3);
    expect(preserved).toBe(bytes3);
    const editedState = {
      ...readFaceState(bytes3),
      patches: readFaceState(bytes3).patches.map((patch, index) =>
        index === 0 ? { ...patch, scale: patch.scale + 0.01 } : patch,
      ),
    };
    const edited = writeFaceStatePreserving(editedState, bytes3);
    expect(edited).not.toBe(bytes3);
    expect((readFaceState(edited).patches[0] as IFacePatchState).scale).toBeCloseTo(
      (editedState.patches[0] as IFacePatchState).scale,
      6,
    );

    const positionsCm = spherePositions(BODY_VERTEX_COUNT, 100);
    const source = normalSource();
    const computed = bodyNormals(positionsCm, source);
    expect(computed.lods).toEqual([...STATE_LOD_COUNTS]);
    expect(computed.normals.length).toBe(FACE_NORMAL_COUNT * 3);
    const lod0Normals = polygonNormals(positionsCm, source.faces[0] as Int32Array<ArrayBufferLike>);
    const lod1Transfer = transferLod(source.transfers[1] as IDnaLodTransfer, positionsCm);
    const lod1Normals = polygonNormals(
      lod1Transfer,
      source.faces[1] as Int32Array<ArrayBufferLike>,
    );
    expect(rmsDelta(computed.normals.subarray(0, lod0Normals.length), lod0Normals)).toBeLessThan(
      1e-6,
    );
    expect(
      rmsDelta(
        computed.normals.subarray(lod0Normals.length, lod0Normals.length + lod1Normals.length),
        lod1Normals,
      ),
    ).toBeLessThan(1e-6);

    const withNormals = writeFaceState({
      ...readFaceState(bytes3),
      normals: computed.normals,
      orientation: 0,
    });
    const roundTripped = readFaceState(withNormals);
    expect(rmsDelta(roundTripped.normals, computed.normals)).toBeLessThan(5e-5);
  });

  it("aligns quaternion hemispheres and converts body axes without flipping signs", () => {
    const axes = new Float32Array(BODY_BONE_COUNT * 9);
    for (let joint = 0; joint < BODY_BONE_COUNT; joint += 1) {
      axes[9 * joint] = 1;
      axes[9 * joint + 4] = 1;
      axes[9 * joint + 8] = 1;
    }
    const angle = Math.PI / 6;
    const c = Math.cos(angle / 2);
    const s = Math.sin(angle / 2);
    const rotation = Float32Array.from([0, s, 0, c]);
    const rotations = Float32Array.from({ length: BODY_BONE_COUNT * 4 }, (_, i) => {
      if (i >= 4 * 5 && i < 4 * 5 + 4) return rotation[i - 4 * 5] as number;
      return i % 4 === 3 ? 1 : 0;
    });
    axes.set(bodyAxesFromRotations(rotations), 0);
    expect(axes[0]).toBe(1);
    expect(axes[4]).toBe(1);
    expect(axes[8]).toBe(1);
    const reference = Float32Array.from({ length: BODY_BONE_COUNT * 4 }, (_, i) => {
      if (i >= 4 * 5 && i < 4 * 5 + 4) return -(rotation[i - 4 * 5] as number);
      return i % 4 === 3 ? 1 : 0;
    });
    const restored = bodyRotationsFromAxes(axes, reference);
    const dot =
      (restored[4 * 5] as number) * (reference[4 * 5] as number) +
      (restored[4 * 5 + 1] as number) * (reference[4 * 5 + 1] as number) +
      (restored[4 * 5 + 2] as number) * (reference[4 * 5 + 2] as number) +
      (restored[4 * 5 + 3] as number) * (reference[4 * 5 + 3] as number);
    expect(dot).toBeGreaterThan(0);
    expect(Math.abs(dot)).toBeCloseTo(1, 4);

    const aligned = alignQuaternionHemisphere(
      Float32Array.from([0, 0, 0, 1]),
      Float32Array.from([0, 0, 0, -1]),
    );
    expect(aligned[3]).toBeLessThan(0);
    expect(Math.hypot(...aligned)).toBeCloseTo(1, 5);

    const degenerate = axes.slice();
    degenerate[0] = 2;
    expectCode(() => bodyRotationsFromAxes(degenerate, reference), "TN_MH_STATE_FORMAT");
  });

  it("rejects malformed state records with typed MetaHumanAssetError codes", () => {
    const body = writeBodyState(bodyStateFixture(15));
    const badVersion = body.slice();
    new DataView(badVersion.buffer).setUint32(4, 99, true);
    expectCode(() => readBodyState(badVersion), "TN_MH_STATE_FORMAT");
    const badGui = body.slice();
    new DataView(badGui.buffer).setUint32(17, 579, true);
    expectCode(() => readBodyState(badGui), "TN_MH_STATE_DIMENSION");
    const trailing = new Uint8Array(body.length + 1);
    trailing.set(body);
    expectCode(() => readBodyState(trailing), "TN_MH_STATE_FORMAT");
    const duplicate = {
      ...bodyStateFixture(15),
      targets: [
        ["Height", 170],
        ["Height", 174],
      ] as [string, number][],
    };
    expectCode(() => writeBodyState(duplicate), "TN_MH_STATE_FORMAT");
    const badLock = { ...bodyStateFixture(15), locks: [580] };
    expectCode(() => writeBodyState(badLock), "TN_MH_STATE_FORMAT");

    const face = writeFaceState(faceStateFixture(3));
    const baseFace = faceStateFixture(3);
    const badQuaternion = {
      ...baseFace,
      patches: baseFace.patches.map((patch, index) =>
        index === 0 ? { ...patch, quaternion: Float32Array.from([0, 0, 0, 2]) } : patch,
      ),
    };
    expectCode(() => writeFaceState(badQuaternion), "TN_MH_STATE_FORMAT");
    const baseMarkers = faceStateFixture(3);
    const duplicateMarkers = {
      ...baseMarkers,
      markers: baseMarkers.markers.map((marker, index) =>
        index === 1 ? (baseMarkers.markers[0] as number) : marker,
      ),
    };
    expectCode(() => writeFaceState(duplicateMarkers), "TN_MH_STATE_FORMAT");
    const wrongMarkers = { ...faceStateFixture(3), markers: [24049] };
    expectCode(() => writeFaceState(wrongMarkers), "TN_MH_STATE_FORMAT");
    expectCode(() => readFaceState(face.subarray(0, 77)), "TN_MH_STATE_FORMAT");
    expect(stateType(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
