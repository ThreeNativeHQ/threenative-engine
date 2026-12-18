import type { IBodyBindOffsets } from "./blend.js";
import type { IMomentumBody } from "./momentum/index.js";
import type { IBodyBindFrame } from "./pipeline.js";
import { type BodyTape, type BodyVector, validateBodyTapes } from "./tables.js";

export interface IBodyTopology {
  readonly source: "FMR1" | "FRMA";
  readonly vertexCount: number;
  /** Welded triangle indices and neutral positions in ThreeNative metres. */
  readonly triangles: Uint32Array;
  readonly neutral: Float32Array;
  readonly tapes: readonly BodyTape[];
  /** Converts expanded render positions into welded tape/survey positions. */
  weld(positions: Float32Array): Float32Array;
}

export interface IFrmaBodyTopology extends IBodyTopology {
  readonly source: "FRMA";
  readonly channelNames: readonly string[];
  readonly jointNames: readonly string[];
  evaluateBind(channels?: ArrayLike<number>, offsets?: IBodyBindOffsets): IBodyBindFrame;
  updateBind(frame: IBodyBindFrame): void;
}

function topology(
  source: IBodyTopology["source"],
  neutral: Float32Array,
  baseIndex: Uint32Array,
  indices: Uint32Array,
  tapes: readonly BodyTape[],
): IBodyTopology {
  const vertexCount = neutral.length / 3;
  if (
    !Number.isInteger(vertexCount) ||
    vertexCount === 0 ||
    !neutral.every(Number.isFinite) ||
    indices.length % 3 !== 0 ||
    !indices.length ||
    indices.some((i) => i >= baseIndex.length) ||
    baseIndex.some((i) => i >= vertexCount)
  )
    throw new RangeError("Invalid body topology");
  validateBodyTapes(tapes, vertexCount);
  const representatives = new Int32Array(vertexCount).fill(-1);
  baseIndex.forEach((welded, expanded) => {
    if ((representatives[welded] as number) === -1) representatives[welded] = expanded;
  });
  if (representatives.includes(-1)) throw new RangeError("Body topology has unmapped vertices");
  return {
    source,
    vertexCount,
    neutral,
    tapes,
    triangles: Uint32Array.from(indices, (index) => baseIndex[index] as number),
    weld(positions) {
      if (positions.length !== baseIndex.length * 3)
        throw new RangeError("Body position count does not match topology");
      const welded = new Float32Array(neutral.length);
      representatives.forEach((expanded, i) => {
        for (let axis = 0; axis < 3; axis++)
          welded[3 * i + axis] = positions[3 * expanded + axis] as number;
      });
      return welded;
    },
  };
}

/**
 * Adapt an evaluated Momentum mesh without duplicating seam vertices in walks or slices.
 * @situation Reuse an evaluated Momentum character in body tapes and survey sections.
 * @requires npm i @threenative/metahuman
 * @override tapes: provide the weld-space tape definitions for the rig.
 * @example const topology = momentumBodyTopology(body);
 */
export function momentumBodyTopology(
  body: IMomentumBody,
  tapes: readonly BodyTape[] = [],
): IBodyTopology {
  let count = 0;
  for (const i of body.baseIndex) count = Math.max(count, i + 1);
  const neutral = new Float32Array(count * 3);
  body.baseIndex.forEach((welded, i) => {
    for (let axis = 0; axis < 3; axis++)
      neutral[3 * welded + axis] = body.anchor[3 * i + axis] as number;
  });
  return topology("FMR1", neutral, body.baseIndex, body.indices, tapes);
}

/**
 * Decode the topology-bearing tables from an inflated, locally supplied FRMA v1 archive.
 * @situation Read welded topology and authored tape definitions from inflated BYO FRMA v1 bytes.
 * @requires npm i @threenative/metahuman
 * @example const topology = unpackFrmaTopology(inflatedBytes);
 */
export function unpackFrmaTopology(bytes: ArrayBuffer | ArrayBufferView): IFrmaBodyTopology {
  const view = ArrayBuffer.isView(bytes)
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new DataView(bytes);
  if (view.byteLength < 8 || view.getUint32(0) !== 0x46524d41)
    throw new RangeError("Invalid FRMA magic");
  const length = view.getUint32(4, true);
  const start = 8 + Math.ceil(length / 4) * 4;
  if (start > view.byteLength || length > 8_000_000)
    throw new RangeError("Invalid FRMA header length");
  const header = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(
      new Uint8Array(view.buffer, view.byteOffset + 8, length),
    ),
  );
  if (header?.version !== 1 || !Number.isInteger(header.vertexCount) || header.vertexCount <= 0) {
    throw new RangeError("Unsupported FRMA header");
  }
  function table(key: string, kind: "u4" | "f4" | "u1" | "u2") {
    const desc: unknown = header.arrays?.[key];
    if (!Array.isArray(desc) || desc.length !== 3)
      throw new RangeError(`Missing FRMA table ${key}`);
    const [type, offset, count] = desc;
    const width = kind === "u1" ? 1 : kind === "u2" ? 2 : 4;
    if (
      type !== kind ||
      !Number.isSafeInteger(offset) ||
      offset % 4 !== 0 ||
      offset < 0 ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      count > (view.byteLength - start - offset) / width
    ) {
      throw new RangeError(`Invalid FRMA table ${key}`);
    }
    return { offset: start + offset, count };
  }
  const base = table("base", "f4");
  const map = table("baseIndex", "u4");
  const quad = table("quads", "u4");
  const diagonal = header.arrays?.diagonal === undefined ? undefined : table("diagonal", "u1");
  if (
    base.count !== 3 * header.vertexCount ||
    quad.count % 4 !== 0 ||
    (diagonal && diagonal.count !== quad.count / 4)
  )
    throw new RangeError("Invalid FRMA topology dimensions");
  const neutral = new Float32Array(base.count);
  const baseIndex = new Uint32Array(map.count);
  const triangles = new Uint32Array((quad.count / 4) * 6);
  for (let i = 0; i < base.count; i++)
    neutral[i] = view.getFloat32(base.offset + i * 4, true) * 0.01;
  for (let i = 0; i < map.count; i++) baseIndex[i] = view.getUint32(map.offset + i * 4, true);
  for (let i = 0; i < quad.count / 4; i++) {
    const at = quad.offset + i * 16;
    const a = view.getUint32(at, true);
    const b = view.getUint32(at + 4, true);
    const c = view.getUint32(at + 8, true);
    const d = view.getUint32(at + 12, true);
    const flip = diagonal ? view.getUint8(diagonal.offset + i) : 0;
    if (flip > 1) throw new RangeError("Invalid FRMA diagonal");
    triangles.set(flip ? [a, b, d, b, c, d] : [a, b, c, a, c, d], 6 * i);
  }
  const contours: unknown = header.contours ?? [];
  if (!Array.isArray(contours)) throw new RangeError("Invalid FRMA contours");
  const tapes = contours.map((entry): BodyTape => {
    if (!entry || typeof entry.type !== "string") throw new RangeError("Invalid FRMA contour");
    if (entry.type === "Semantic") {
      if (!Array.isArray(entry.weights)) throw new RangeError("Missing FRMA semantic weights");
      return { type: "Semantic", weights: entry.weights };
    }
    if (
      !Array.isArray(entry.vertex) ||
      (entry.normal !== undefined && !Array.isArray(entry.normal))
    ) {
      throw new RangeError("Invalid FRMA contour geometry");
    }
    const type =
      entry.type === "Axis" || entry.type === "IndexedLine" || entry.type === "Circumference"
        ? entry.type
        : "Geodesic";
    return { type, vertices: entry.vertex, normal: entry.normal as BodyVector } as BodyTape;
  });
  const mesh = topology("FRMA", neutral, baseIndex, triangles, tapes);
  const names = (input: unknown): readonly string[] => {
    if (input === undefined) return [];
    if (!Array.isArray(input) || !input.every((name) => typeof name === "string"))
      throw new RangeError("Invalid FRMA names");
    return input;
  };
  const channelNames = names(header.rawNames);
  const jointNames = names(header.jointNames);
  const shapeCount: unknown = header.shapeCount ?? 0;
  if (
    typeof shapeCount !== "number" ||
    !Number.isInteger(shapeCount) ||
    shapeCount < 0 ||
    shapeCount > channelNames.length
  )
    throw new RangeError("Invalid FRMA shape count");
  const f32 = (key: string) => {
    const desc = table(key, "f4");
    const data = Float32Array.from({ length: desc.count }, (_, i) =>
      view.getFloat32(desc.offset + 4 * i, true),
    );
    if (!data.every(Number.isFinite)) throw new RangeError(`Invalid FRMA values in ${key}`);
    return data;
  };
  const basis = channelNames.length ? f32("basis") : new Float32Array();
  const offsets = channelNames.length ? table("basisOffsets", "u4") : undefined;
  const ids = channelNames.length ? table("basisIds", "u2") : undefined;
  const row = offsets
    ? Uint32Array.from({ length: offsets.count }, (_, i) =>
        view.getUint32(offsets.offset + 4 * i, true),
      )
    : new Uint32Array(mesh.vertexCount + 1);
  const columns = ids
    ? Uint16Array.from({ length: ids.count }, (_, i) => view.getUint16(ids.offset + 2 * i, true))
    : new Uint16Array();
  if (
    row.length !== mesh.vertexCount + 1 ||
    row[0] !== 0 ||
    row.at(-1) !== columns.length ||
    row.some((v, i) => i > 0 && v < (row[i - 1] as number)) ||
    basis.length !== 3 * columns.length ||
    columns.some((i) => i >= channelNames.length)
  )
    throw new RangeError("Invalid FRMA sparse basis");
  const jointBase = jointNames.length ? f32("jointBase") : new Float32Array();
  const jointBasis = jointNames.length ? f32("jointBasis") : new Float32Array();
  const jointChannels = channelNames.length - shapeCount;
  if (
    jointBase.length !== jointNames.length * 3 ||
    jointBasis.length !== jointBase.length * jointChannels
  )
    throw new RangeError("Invalid FRMA joint basis");
  const validIndex = (index: unknown, count: number): index is number =>
    typeof index === "number" && Number.isInteger(index) && index >= 0 && index < count;
  const surface: unknown = header.surface ?? [];
  const dependent: unknown = header.dependent ?? [];
  if (
    !Array.isArray(surface) ||
    surface.some(
      (pair) =>
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !validIndex(pair[0], mesh.vertexCount) ||
        !validIndex(pair[1], jointNames.length),
    ) ||
    !Array.isArray(dependent) ||
    dependent.some(
      (pair) =>
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !validIndex(pair[0], jointNames.length) ||
        !Array.isArray(pair[1]) ||
        pair[1].some(
          (source) =>
            !Array.isArray(source) ||
            source.length !== 2 ||
            !validIndex(source[0], jointNames.length) ||
            !Number.isFinite(source[1]),
        ),
    )
  )
    throw new RangeError("Invalid FRMA helper joints");
  const surfacePairs = surface as [number, number][];
  const dependencies = dependent as [number, [number, number][]][];
  const baseCm = f32("base");
  function updateBind({ positions, joints }: IBodyBindFrame, jointResiduals?: Float32Array) {
    if (positions.length !== neutral.length || joints.length !== jointBase.length)
      throw new RangeError("Invalid FRMA bind dimensions");
    const previous = joints.slice();
    for (const [joint, source] of dependencies) {
      for (let axis = 0; axis < 3; axis++) {
        let v = 0;
        for (const [i, weight] of source) v += weight * (previous[3 * i + axis] as number);
        joints[3 * joint + axis] = v;
      }
    }
    for (const [vertex, joint] of surfacePairs) {
      for (let axis = 0; axis < 3; axis++) {
        const i = 3 * joint + axis;
        joints[i] = (positions[3 * vertex + axis] as number) + 0.01 * (jointResiduals?.[i] ?? 0);
      }
    }
  }
  return {
    ...mesh,
    source: "FRMA",
    channelNames,
    jointNames,
    updateBind,
    evaluateBind(channels = new Float64Array(channelNames.length), { residuals, scale = 1 } = {}) {
      if (
        !Number.isFinite(scale) ||
        scale <= 0 ||
        (residuals &&
          (residuals.vertices.length !== baseCm.length ||
            residuals.joints.length !== jointBase.length ||
            (residuals.seam.length !== 0 && residuals.seam.length !== baseCm.length) ||
            ![residuals.vertices, residuals.joints, residuals.seam].every((a) =>
              a.every(Number.isFinite),
            )))
      ) {
        throw new RangeError("Invalid FRMA bind offsets");
      }
      if (
        channels.length !== channelNames.length ||
        Array.prototype.some.call(channels, (v: unknown) => !Number.isFinite(v))
      )
        throw new RangeError("Invalid FRMA raw channels");
      const positions = baseCm.map((base, i) => {
        const vertex = Math.floor(i / 3);
        const axis = i % 3;
        let sum = 0;
        for (let j = row[vertex] as number; j < (row[vertex + 1] as number); j++) {
          sum = Math.fround(
            sum +
              Math.fround(
                (basis[3 * j + axis] as number) * (channels[columns[j] as number] as number),
              ),
          );
        }
        return (
          0.01 *
          (Math.fround(base + sum) + (residuals?.vertices[i] ?? 0) + (residuals?.seam[i] ?? 0))
        );
      });
      const joints = jointBase.map((base, i) => {
        let v = base;
        for (let j = 0; j < jointChannels; j++)
          v += (jointBasis[i * jointChannels + j] as number) * (channels[shapeCount + j] as number);
        return (v + (residuals?.joints[i] ?? 0)) * 0.01;
      });
      const frame = { positions, joints, jointNames, channels };
      updateBind(frame, residuals?.joints);
      if (scale !== 1) {
        for (const data of [positions, joints])
          for (let i = 0; i < data.length; i++) data[i] = (data[i] as number) * scale;
      }
      return frame;
    },
  };
}

/**
 * Open a caller-provided gzipped FRMA; no network request or archive asset is implicit.
 * @situation Open a locally supplied gzip body archive for FRMA tapes and survey work.
 * @requires npm i @threenative/metahuman
 * @example const topology = await readFrmaTopology(gzipBytes);
 */
export async function readFrmaTopology(bytes: Uint8Array): Promise<IFrmaBodyTopology> {
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return unpackFrmaTopology(await new Response(stream).arrayBuffer());
}
