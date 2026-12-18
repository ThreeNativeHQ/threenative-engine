import { gunzipSync } from "three/addons/libs/fflate.module.js";
import type { IMultiWeightSkinSource } from "../multi.js";
import type { WeightInfluence } from "../reduce.js";

export interface IPoseSkin {
  readonly offsets: Uint32Array;
  readonly jointIds: Uint16Array;
  readonly coefficients: Float32Array;
}

const TAG = 0x314e4b53;
const MAX_BYTES = 16 + 4 * 54413 + 66 * 243038;

/**
 * Reads a bounded little-endian SKN1 table, optionally gzip compressed.
 * @situation load shape-dependent skin weight coefficients for a fitted body
 * @requires npm i @threenative/metahuman
 * @example const table = loadPoseSkin(bytes);
 */
export function loadPoseSkin(input: Uint8Array): IPoseSkin {
  const invalid = () => new Error("Invalid SKN1 skin model.");
  let bytes = input;
  if (bytes[0] === 31 && bytes[1] === 139) {
    if (bytes.length < 18 || bytes.length > MAX_BYTES) throw invalid();
    const packed = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size = packed.getUint32(bytes.length - 4, true);
    if (size < 20 || size > MAX_BYTES) throw invalid();
    bytes = gunzipSync(bytes, { out: new Uint8Array(size) });
  }
  if (bytes.length < 20 || bytes.length > MAX_BYTES) throw invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = view.getUint32(0, true);
  const vertices = view.getUint32(4, true);
  const bones = view.getUint32(8, true);
  const entries = view.getUint32(12, true);
  const jointsAt = 16 + 4 * (vertices + 1);
  const coefficientsAt = jointsAt + 2 * entries;
  if (
    tag !== TAG ||
    vertices < 1 ||
    vertices > 54412 ||
    bones !== 342 ||
    entries < vertices ||
    entries > 243038 ||
    coefficientsAt + entries * 64 !== bytes.length
  ) {
    throw invalid();
  }
  const offsets = Uint32Array.from({ length: vertices + 1 }, (_, i) =>
    view.getUint32(16 + 4 * i, true),
  );
  if (
    offsets[0] !== 0 ||
    offsets[vertices] !== entries ||
    offsets.some((offset, i) => i > 0 && offset <= (offsets[i - 1] as number))
  )
    throw invalid();
  const jointIds = Uint16Array.from({ length: entries }, (_, i) =>
    view.getUint16(jointsAt + 2 * i, true),
  );
  const coefficients = Float32Array.from({ length: entries * 16 }, (_, i) =>
    view.getFloat32(coefficientsAt + 4 * i, true),
  );
  if (jointIds.some((id) => id >= bones) || coefficients.some((c) => !Number.isFinite(c)))
    throw invalid();
  return { offsets, jointIds, coefficients };
}

/**
 * Evaluates skin weights for 15 body coordinates and keeps the strongest 12 per vertex.
 * @situation regenerate skin weights after changing a character's body shape
 * @requires npm i @threenative/metahuman
 * @example const skin = skinForShape(table, coordinates, baseSkin);
 */
export function skinForShape(
  table: IPoseSkin,
  globals: ArrayLike<number>,
  base: IMultiWeightSkinSource,
) {
  if (
    globals.length !== 15 ||
    !Array.from(globals).every(Number.isFinite) ||
    table.offsets.length !== base.offsets.length
  )
    throw new Error("Invalid SKN1 shape input.");
  const offsets = new Uint32Array(table.offsets.length);
  const ids: number[] = [];
  const weights: number[] = [];
  for (let vertex = 1; vertex < offsets.length; vertex++) {
    const row: WeightInfluence[] = [];
    for (let j = table.offsets[vertex - 1] as number; j < (table.offsets[vertex] as number); j++) {
      let value = table.coefficients[j * 16] as number;
      for (let i = 0; i < 15; i++)
        value += (table.coefficients[j * 16 + i + 1] as number) * (globals[i] as number);
      if (!Number.isFinite(value)) throw new Error("Non-finite SKN1 weight.");
      if (value >= 0.005) row.push([table.jointIds[j] as number, value]);
    }
    row.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    row.length = Math.min(12, row.length);
    if (row.length === 0) {
      const joint = base.jointIds[base.offsets[vertex - 1] as number];
      if (joint === undefined) throw new Error("Missing SKN1 bind influence.");
      row.push([joint, 1]);
    }
    const sum = row.reduce((total, [, weight]) => total + weight, 0);
    for (const [id, weight] of row) {
      ids.push(id);
      weights.push(weight / sum);
    }
    offsets[vertex] = ids.length;
  }
  return { offsets, jointIds: Uint16Array.from(ids), weights: Float32Array.from(weights) };
}
