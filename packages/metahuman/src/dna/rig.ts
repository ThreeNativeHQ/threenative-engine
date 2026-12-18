/**
 * DNA 2.5 definition (`defn`) and joint behavior (`bhvr`) layers.
 *
 * DNA stores parent-relative translation in centimetres and XYZ Euler rotation in degrees.
 * Codec inputs and outputs stay in those DNA units; only quaternion math is local.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from "three";

import { Reader, Writer, equalBytes, requireDNA } from "./format.js";

const radians = Math.PI / 180;
export const BODY_BONE_COUNT = 342;
export const DEFINITION_SIZE = 6 * (4 + BODY_BONE_COUNT * 4);

export interface IDnaMapping {
  readonly ids: number[];
  readonly lists: number[][];
}

export interface IDnaDefinition {
  readonly joints: IDnaMapping;
  readonly mapsA: IDnaMapping;
  readonly mapsB: IDnaMapping;
  readonly levels: IDnaMapping;
  /** [list0, list1, jointNames, list3, list4, meshNames]. */
  readonly lists: readonly [string[], string[], string[], string[], string[], string[]];
  readonly parents: Uint16Array;
  readonly translation: Float32Array;
  readonly rotation: Float32Array;
}

export interface IBodyRigSource {
  /** Body joint parents; the root is `-1`. */
  readonly parents: ArrayLike<number>;
  /** Neutral quaternions used only for hemisphere alignment. */
  readonly jointRotation: Float32Array;
}

export interface IBodyRestPose {
  readonly restJoints: Float32Array;
  readonly restRotations: Float32Array;
}

export interface IDefinitionArchive {
  readonly combinedDef: Uint8Array;
  readonly bodyDef: Uint8Array;
}

export interface IDnaRig extends IBodyRestPose {
  readonly variant: "combined" | "body";
}

export interface IBehaviorRegressionMap {
  readonly slots: Int32Array;
  readonly coefficients: Float32Array;
  readonly rows: Uint16Array;
  readonly cols: Uint16Array;
  readonly count: number;
}

export function definitionNames(definition: IDnaDefinition): string[] {
  return definition.lists[2];
}

export function definitionMeshes(definition: IDnaDefinition): string[] {
  return definition.lists[5];
}

export function resolveMapping(mapping: IDnaMapping): number[][] {
  return mapping.ids.map((id) => {
    requireDNA(id >= 0 && id < mapping.lists.length, "Invalid level mapping.");
    return mapping.lists[id] as number[];
  });
}

function readShorts(r: Reader, max: number): number[] {
  const n = r.u32();
  requireDNA(n <= max, "An array exceeds the expected assembly limits.");
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) out.push(r.u16());
  return out;
}

function writeShorts(w: Writer, values: ArrayLike<number>, max: number): void {
  requireDNA(values.length <= max, "An array exceeds the expected assembly limits.");
  w.u32(values.length);
  for (let i = 0; i < values.length; i += 1) w.u16(values[i] as number);
}

function readMapping(r: Reader): IDnaMapping {
  const ids = readShorts(r, 8);
  const count = r.u32();
  requireDNA(count <= 8, "An array exceeds the expected assembly limits.");
  const lists: number[][] = [];
  for (let i = 0; i < count; i += 1) lists.push(readShorts(r, 4096));
  return { ids, lists };
}

function writeMapping(w: Writer, mapping: IDnaMapping): void {
  writeShorts(w, mapping.ids, 8);
  requireDNA(mapping.lists.length <= 8, "An array exceeds the expected assembly limits.");
  w.u32(mapping.lists.length);
  for (const list of mapping.lists) writeShorts(w, list, 4096);
}

/**
 * Parse the complete definition layer (hierarchy prefix plus translation and rotation xyz).
 */
export function parseDefinition(data: Uint8Array, face: boolean): IDnaDefinition {
  const r = new Reader(data);
  const joints = readMapping(r);
  const mapsA = readMapping(r);
  const mapsB = readMapping(r);
  const levels = readMapping(r);
  const readList = (): string[] => {
    const count = r.u32();
    requireDNA(count <= 4096, "An array exceeds the expected assembly limits.");
    const out: string[] = [];
    for (let i = 0; i < count; i += 1) out.push(r.text());
    return out;
  };
  const list0 = readList();
  const list1 = readList();
  const names = readList();
  const list3 = readList();
  const list4 = readList();
  const meshes = readList();
  r.expect(0);
  r.expect(0);
  const parents = Uint16Array.from(readShorts(r, 4096));
  const n = names.length;
  requireDNA(n === (face ? 870 : 342) && parents.length === n, "Unexpected bind skeleton.");
  const resolvedJoints = resolveMapping(joints);
  const resolvedLevels = resolveMapping(levels);
  requireDNA(
    resolvedLevels.length === (face ? 8 : 4) && resolvedLevels.length === resolvedJoints.length,
    "Unexpected number of levels.",
  );
  const translation = r.xyz(n, 1e4);
  const rotation = r.xyz(n, 1e4);
  for (let i = 1; i < n; i += 1)
    requireDNA((parents[i] as number) < i, "Invalid parent in bind pose.");
  r.done();
  return {
    joints,
    mapsA,
    mapsB,
    levels,
    lists: [list0, list1, names, list3, list4, meshes],
    parents,
    translation,
    rotation,
  };
}

/** Encode a complete definition layer in big-endian DNA 2.5 layout. */
export function encodeDefinition(definition: IDnaDefinition): Uint8Array {
  const [list0, list1, names, list3, list4, meshes] = definition.lists;
  const n = names.length;
  requireDNA(n === 342 || n === 870, "Unexpected bind skeleton.");
  requireDNA(definition.parents.length === n, "Invalid parent in bind pose.");
  for (let i = 1; i < n; i += 1) {
    requireDNA((definition.parents[i] as number) < i, "Invalid parent in bind pose.");
  }
  requireDNA(
    definition.translation.length === 3 * n && definition.rotation.length === 3 * n,
    "Unexpected bind pose length.",
  );
  const face = n === 870;
  requireDNA(
    resolveMapping(definition.levels).length === (face ? 8 : 4) &&
      resolveMapping(definition.levels).length === resolveMapping(definition.joints).length,
    "Unexpected number of levels.",
  );
  const w = new Writer();
  writeMapping(w, definition.joints);
  writeMapping(w, definition.mapsA);
  writeMapping(w, definition.mapsB);
  writeMapping(w, definition.levels);
  for (const list of [list0, list1, names, list3, list4, meshes]) {
    requireDNA(list.length <= 4096, "An array exceeds the expected assembly limits.");
    w.u32(list.length);
    for (const entry of list) w.text(entry);
  }
  w.u32(0);
  w.u32(0);
  writeShorts(w, definition.parents, 4096);
  w.xyz(definition.translation);
  w.xyz(definition.rotation);
  return w.result();
}

const prefixCache = new WeakMap<Uint8Array, Uint8Array>();

/**
 * Expand empty second/third mappings to four references to one empty row, matching the
 * reference DNA writer.
 */
export function nativePrefix(prefix: Uint8Array): Uint8Array {
  const cached = prefixCache.get(prefix);
  if (cached) return cached;
  const r = new Reader(prefix);
  r.take(r.u32() * 2);
  const lists = r.u32();
  requireDNA(lists <= 8, "An array exceeds the expected assembly limits.");
  for (let i = 0; i < lists; i += 1) r.take(r.u32() * 2);
  const boundary = r.p;
  const w = new Writer(prefix.length + 24);
  w.raw(prefix.subarray(0, boundary));
  for (let i = 0; i < 2; i += 1) {
    r.expect(0);
    r.expect(0);
    w.u32(4);
    w.u32(0);
    w.u32(0);
    w.u32(1);
    w.u32(0);
  }
  w.raw(prefix.subarray(r.p));
  const normalized = w.result();
  prefixCache.set(prefix, normalized);
  return normalized;
}

/** Write the definition layer from a neutral rest pose (centimetres and unit quaternions). */
export function writeDefinition(
  body: IBodyRigSource,
  rest: IBodyRestPose,
  prefix: Uint8Array,
): Uint8Array {
  requireDNA(
    body.parents.length === BODY_BONE_COUNT && body.jointRotation.length === BODY_BONE_COUNT * 4,
    "Invalid body hierarchy.",
  );
  const normalized = nativePrefix(prefix);
  const w = new Writer(normalized.length + DEFINITION_SIZE);
  w.raw(normalized);
  const translation = new Float32Array(BODY_BONE_COUNT * 3);
  const rotation = new Float32Array(translation.length);
  const p = new Vector3();
  const parent = new Quaternion();
  const q = new Quaternion();
  const matrix = new Matrix4();
  const joints = rest.restJoints;
  const rotations = rest.restRotations;
  requireDNA(
    joints.length === translation.length && rotations.length === 4 * BODY_BONE_COUNT,
    "Missing neutral skeleton.",
  );
  for (let i = 0; i < BODY_BONE_COUNT; i += 1) {
    const j = body.parents[i] as number;
    p.fromArray(joints, 3 * i);
    q.fromArray(rotations, 4 * i);
    requireDNA(
      p.length() <= 2000 && Math.abs(q.lengthSq() - 1) < 0.01,
      `Invalid bind transform for joint ${i}.`,
    );
    q.normalize();
    if (j >= 0) {
      const h = 3 * j;
      parent
        .fromArray(rotations, 4 * j)
        .normalize()
        .conjugate();
      p.x -= joints[h] as number;
      p.y -= joints[h + 1] as number;
      p.z -= joints[h + 2] as number;
      p.applyQuaternion(parent);
      q.premultiply(parent).normalize();
    }
    p.toArray(translation, i * 3);
    // atan2 with an explicit cosine preserves near-vertical rotations.
    const a = matrix.makeRotationFromQuaternion(q).elements;
    const cosY = Math.hypot(a[0] as number, a[1] as number);
    rotation[i * 3] = cosY > 1e-10 ? Math.atan2(a[6] as number, a[10] as number) / radians : 0;
    rotation[i * 3 + 1] = Math.atan2(-(a[2] as number), cosY) / radians;
    rotation[i * 3 + 2] =
      (cosY > 1e-10
        ? Math.atan2(a[1] as number, a[0] as number)
        : Math.atan2(-(a[4] as number), a[5] as number)) / radians;
  }
  w.xyz(translation);
  w.xyz(rotation);
  return w.result();
}

export function readDefinition(
  body: IBodyRigSource,
  data: Uint8Array,
  archive: IDefinitionArchive,
  fixed: string | null,
): IDnaRig {
  requireDNA(data.length >= DEFINITION_SIZE, "Truncated definition layer.");
  requireDNA(
    body.parents.length === BODY_BONE_COUNT && body.jointRotation.length === BODY_BONE_COUNT * 4,
    "Invalid body hierarchy.",
  );
  const prefix = data.subarray(0, data.length - DEFINITION_SIZE);
  const matches = (field: Uint8Array): boolean =>
    equalBytes(prefix, field) || equalBytes(prefix, nativePrefix(field));
  const variant = fixed
    ? "combined"
    : matches(archive.combinedDef)
      ? "combined"
      : matches(archive.bodyDef)
        ? "body"
        : null;
  requireDNA(
    variant === "combined" || variant === "body",
    "Expected the matching 342-joint MetaHuman body hierarchy and mesh definitions.",
    "TN_MH_DNA_LAYER",
  );
  const r = new Reader(data.subarray(prefix.length));
  const t = r.xyz(BODY_BONE_COUNT, 1e4);
  const e = r.xyz(BODY_BONE_COUNT, 1e4);
  r.done();
  const restJoints = new Float32Array(t.length);
  const restRotations = new Float32Array(BODY_BONE_COUNT * 4);
  const q = new Quaternion();
  const parent = new Quaternion();
  const xyz = new Euler(0, 0, 0, "ZYX");
  const p = new Vector3();
  const fullPrecision = new Float64Array(BODY_BONE_COUNT * 4);
  const world = new Float64Array(t.length);
  for (let i = 0; i < BODY_BONE_COUNT; i += 1) {
    const j = body.parents[i] as number;
    q.setFromEuler(
      xyz.set(
        (e[i * 3] as number) * radians,
        (e[i * 3 + 1] as number) * radians,
        (e[i * 3 + 2] as number) * radians,
        "ZYX",
      ),
    );
    p.fromArray(t, i * 3);
    if (j >= 0) {
      parent.fromArray(fullPrecision, j * 4);
      p.applyQuaternion(parent);
      p.x += world[j * 3] as number;
      p.y += world[j * 3 + 1] as number;
      p.z += world[j * 3 + 2] as number;
      q.premultiply(parent).normalize();
    }
    requireDNA(p.length() <= 2000, "Joint hierarchy outside supported body bounds.");
    q.toArray(fullPrecision, i * 4);
    p.toArray(world, i * 3);
    const h = i * 4;
    const b = body.jointRotation;
    if (
      (b[h] as number) * q.x +
        (b[h + 1] as number) * q.y +
        (b[h + 2] as number) * q.z +
        (b[h + 3] as number) * q.w <
      0
    ) {
      q.set(-q.x, -q.y, -q.z, -q.w);
    }
    q.toArray(restRotations, i * 4);
    p.toArray(restJoints, i * 3);
  }
  return { variant, restJoints, restRotations };
}

export type IBehaviorGroupVisitor = (
  row: number,
  column: number,
  byteOffset: number,
  value: number,
) => void;

/** Visit every sparse body behavior coefficient in a 72-solver joint group table. */
export function visitGroups(data: Uint8Array, callback: IBehaviorGroupVisitor): void {
  const r = new Reader(data);
  requireDNA(r.u16() === 0, "Unexpected PSD controls.");
  for (let i = 0; i < 9; i += 1) r.expect(0, "conditional control");
  requireDNA(r.u16() === 3078 && r.u16() === 390, "Unrecognized joint matrix.");
  r.expect(72, "joint group");
  const indices = (max: number): number[] => {
    const n = r.u32();
    requireDNA(n <= max, "Invalid joint matrix size.");
    const out: number[] = [];
    for (let i = 0; i < n; i += 1) out.push(r.u16());
    return out;
  };
  for (let i = 0; i < 72; i += 1) {
    const lods = indices(4);
    const cols = indices(215);
    const rows = indices(3078);
    requireDNA(
      lods.length === 4 &&
        lods[0] === rows.length &&
        cols.every((v) => v >= 176 && v <= 390) &&
        rows.every((v) => v < 3078),
      "Invalid joint group.",
    );
    r.expect(cols.length * rows.length, "joint matrix element");
    for (const row of rows) {
      for (const col of cols) {
        const pos = r.p;
        callback(row, col - 176, pos, r.float());
      }
    }
    indices(342);
  }
}

export function buildBehaviorMap(
  rows: Uint16Array,
  cols: Uint16Array,
  coefficients: Float32Array,
): IBehaviorRegressionMap {
  const count = rows.length;
  requireDNA(
    cols.length === count && coefficients.length === 16 * count,
    "Invalid RBF regression table.",
  );
  const slots = new Int32Array(342 * 9 * 215).fill(-1);
  for (let k = 0; k < count; k += 1) {
    const slot = (rows[k] as number) * 215 + (cols[k] as number);
    requireDNA(
      (rows[k] as number) < 342 * 9 && (cols[k] as number) < 215,
      "Regression slot out of range.",
    );
    slots[slot] = k * 16;
  }
  return { slots, coefficients, rows, cols, count };
}

export function writeBehavior(
  source: Uint8Array,
  globals: Float32Array,
  map: IBehaviorRegressionMap,
): Uint8Array {
  requireDNA(
    globals?.length === 15 && globals.every((v) => Math.abs(v) < 1000),
    "Expected 15 valid global body controls.",
  );
  const data = Uint8Array.from(source);
  const view = new DataView(data.buffer);
  const values = new Float64Array(map.count);
  const b = map.coefficients;
  for (let i = 0, k = 0; i < map.count; i += 1, k += 16) {
    let value = b[k] as number;
    for (let j = 0; j < 15; j += 1) value += (b[k + j + 1] as number) * (globals[j] as number);
    values[i] = value;
  }
  visitGroups(data, (row, col, offset) => {
    const k = map.slots[row * 215 + col] as number;
    const value = k < 0 ? 0 : (values[k / 16] as number);
    const dof = row % 9;
    const native = value * (dof < 3 ? 100 : dof < 6 ? 1 / radians : 1);
    requireDNA(Math.abs(native) < 1e4, "Joint correction outside supported range.");
    view.setFloat32(offset, native);
  });
  return data;
}

export function checkBehavior(bytes: Uint8Array, source: Uint8Array): void {
  requireDNA(bytes.length === source.length, "Unexpected body behavior table.");
  const template = Uint8Array.from(bytes);
  visitGroups(bytes, (_row, _col, offset) => {
    for (let j = 0; j < 4; j += 1) template[offset + j] = source[offset + j] as number;
  });
  requireDNA(equalBytes(template, source), "Incompatible control or joint layouts.");
}
