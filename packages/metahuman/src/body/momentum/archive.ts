import { Gunzip } from "fflate";
import { MetaHumanAssetError, type MetaHumanErrorCode } from "../../errors.js";
import { momentumPredictor, spatialDirections } from "./spatial.js";

/**
 * The gzipped `FMR1` archive Momentum Human Rig v1.2.2 is packed into: one aligned, compressed
 * collection of little-endian typed arrays with a JSON table header.
 *
 * Layout: magic `0x464d5231` (`FMR1`) big-endian, a little-endian uint32 header byte length, the
 * JSON header padded to four bytes, then every array at its declared offset. The whole file is
 * gzip. Format 1 stores arrays directly, as Humanoit's `scripts/body/pack.py` does.
 * Format 2 delta-codes the base mesh and spatially predicts the RLE direction tables.
 */
export interface IMomentumArchive {
  readonly source: string;
  readonly jointNames: readonly string[];
  readonly parameterNames: readonly string[];
  readonly parents: Int16Array;
  readonly offset: Float32Array;
  readonly preRot: Float32Array;
  readonly inverse: Float32Array;
  readonly nnRow: Uint16Array;
  readonly nnCol: Uint16Array;
  readonly nnData: Float32Array;
  readonly paramRow: Uint16Array;
  readonly paramCol: Uint16Array;
  readonly paramData: Float32Array;
  readonly limits: Float32Array;
  readonly uv: Float32Array;
  readonly baseIndex: Uint32Array;
  readonly indices: Uint32Array;
  readonly base: Float32Array;
  readonly weights: Float32Array;
  readonly jointIds: Uint8Array;
  readonly shapesScales: Float32Array;
  readonly shapesOffsets: Uint32Array;
  readonly shapesRanges: Uint32Array;
  readonly shapesData: Int16Array;
  readonly poseScales: Float32Array;
  readonly poseOffsets: Uint32Array;
  readonly poseRanges: Uint32Array;
  readonly poseData: Int16Array;
}

/** Where `readMomentumArchive` gets its bytes: a URL, a buffer, or a preloaded gzip stream. */
export interface IMomentumArchiveSource {
  readonly bytes?: Uint8Array | ArrayBuffer;
  readonly url?: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
}

const MAGIC = 0x464d5231;
const MAX_HEADER_BYTES = 1_000_000;
const JOINT_COUNT = 127;
const PARAMETER_COUNT = 204;
const IDENTITY_SHAPES = 45;
const EXPRESSION_SHAPES = 72;
const SHAPE_COUNT = IDENTITY_SHAPES + EXPRESSION_SHAPES;
const FEATURE_COUNT = (JOINT_COUNT - 2) * 6;
const HIDDEN_COUNT = 3000;

type MomentumArrayKind = "u8" | "i16" | "u16" | "u32" | "f32";

const ELEMENT_BYTES: Readonly<Record<MomentumArrayKind, number>> = {
  f32: 4,
  i16: 2,
  u16: 2,
  u32: 4,
  u8: 1,
};

const ARRAY_KINDS = {
  parents: "i16",
  offset: "f32",
  preRot: "f32",
  inverse: "f32",
  nnRow: "u16",
  nnCol: "u16",
  nnData: "f32",
  paramRow: "u16",
  paramCol: "u16",
  paramData: "f32",
  limits: "f32",
  uv: "f32",
  baseIndex: "u32",
  indices: "u32",
  base: "f32",
  weights: "f32",
  jointIds: "u8",
  shapesScales: "f32",
  shapesOffsets: "u32",
  shapesRanges: "u32",
  shapesData: "i16",
  poseScales: "f32",
  poseOffsets: "u32",
  poseRanges: "u32",
  poseData: "i16",
} as const satisfies Record<
  Exclude<keyof IMomentumArchive, "source" | "jointNames" | "parameterNames">,
  MomentumArrayKind
>;

const ARRAY_NAMES = Object.keys(ARRAY_KINDS) as (keyof typeof ARRAY_KINDS)[];

interface IArrayDescriptor {
  readonly kind: MomentumArrayKind;
  readonly offset: number;
  readonly count: number;
}

interface IFmrHeader {
  readonly source?: unknown;
  readonly format?: unknown;
  readonly arrays?: unknown;
  readonly jointNames?: unknown;
  readonly parameterNames?: unknown;
}

function fail(code: MetaHumanErrorCode, message: string): never {
  throw new MetaHumanAssetError(code, message);
}

function isArrayDescriptor(value: unknown): value is [MomentumArrayKind, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    typeof value[0] === "string" &&
    Object.hasOwn(ELEMENT_BYTES, value[0]) &&
    typeof value[1] === "number" &&
    Number.isSafeInteger(value[1]) &&
    value[1] >= 0 &&
    typeof value[2] === "number" &&
    Number.isSafeInteger(value[2]) &&
    value[2] >= 0
  );
}

function asStringList(value: unknown, length: number, label: string): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.length !== length ||
    !value.every((item) => typeof item === "string")
  )
    fail("TN_MH_FMR_TABLE", `${label} must be ${length} strings`);
  return value as readonly string[];
}

function viewFor(
  bytes: Uint8Array,
  descriptor: IArrayDescriptor,
  dataStart: number,
  name: string,
): Uint8Array | Int16Array | Uint16Array | Uint32Array | Float32Array {
  const elementBytes = ELEMENT_BYTES[descriptor.kind];
  const start = dataStart + descriptor.offset;
  const byteLength = descriptor.count * elementBytes;
  if (start + byteLength > bytes.byteLength)
    fail("TN_MH_FMR_TRUNCATED", `array ${name} runs past the end of the archive`);
  if ((bytes.byteOffset + start) % elementBytes !== 0)
    fail("TN_MH_FMR_TABLE", `array ${name} is not aligned to ${elementBytes} bytes`);
  const buffer = bytes.buffer;
  switch (descriptor.kind) {
    case "u8":
      return new Uint8Array(buffer, bytes.byteOffset + start, descriptor.count);
    case "i16":
      return new Int16Array(buffer, bytes.byteOffset + start, descriptor.count);
    case "u16":
      return new Uint16Array(buffer, bytes.byteOffset + start, descriptor.count);
    case "u32":
      return new Uint32Array(buffer, bytes.byteOffset + start, descriptor.count);
    case "f32":
      return new Float32Array(buffer, bytes.byteOffset + start, descriptor.count);
  }
}

/**
 * Validate one packed RLE blendshape table (`shapes*` or `pose*`): offsets address the flat
 * range list, every range is an ordered [start, end) span of output floats, and the spans
 * exactly cover the quantized data. Anything else is a malformed or out-of-range archive.
 */
function validatePacked(
  name: string,
  scales: Float32Array,
  offsets: Uint32Array,
  ranges: Uint32Array,
  data: Int16Array,
  valueLimit: number,
  spatial: boolean,
): void {
  if (offsets.length !== scales.length + 1)
    fail("TN_MH_FMR_RANGE", `${name}Offsets must hold one entry per vector plus the final offset`);
  if ((offsets[0] as number) !== 0) fail("TN_MH_FMR_RANGE", `${name}Offsets must start at zero`);
  let total = 0;
  for (let row = 0; row < scales.length; row += 1) {
    const start = offsets[row] as number;
    const end = offsets[row + 1] as number;
    if (end < start || end > ranges.length || (end - start) % 2 !== 0)
      fail("TN_MH_FMR_RANGE", `${name} vector ${row} has an out-of-range span list`);
    let previous = 0;
    for (let i = start; i < end; i += 2) {
      const from = ranges[i] as number;
      const to = ranges[i + 1] as number;
      if (from > to || to > valueLimit)
        fail("TN_MH_FMR_RANGE", `${name} vector ${row} spans past the mesh at ${from}..${to}`);
      if (spatial && (from < previous || from === to || from % 3 !== 0 || to % 3 !== 0))
        fail("TN_MH_FMR_RANGE", `${name} vector ${row} has unordered or misaligned XYZ spans`);
      previous = to;
      total += to - from;
    }
  }
  if (offsets[scales.length] !== ranges.length)
    fail("TN_MH_FMR_RANGE", `${name}Offsets must end at the range list length`);
  if (total !== data.length)
    fail("TN_MH_FMR_RANGE", `${name} spans cover ${total} values, the data holds ${data.length}`);
}

function validateArchive(archive: IMomentumArchive, spatial: boolean): void {
  if (archive.jointNames.length !== JOINT_COUNT)
    fail("TN_MH_FMR_TABLE", `expected ${JOINT_COUNT} joints, found ${archive.jointNames.length}`);
  if (archive.parameterNames.length !== PARAMETER_COUNT)
    fail(
      "TN_MH_FMR_TABLE",
      `expected ${PARAMETER_COUNT} parameters, found ${archive.parameterNames.length}`,
    );
  if (
    archive.parents.length !== JOINT_COUNT ||
    archive.offset.length !== JOINT_COUNT * 3 ||
    archive.preRot.length !== JOINT_COUNT * 4 ||
    archive.inverse.length !== JOINT_COUNT * 8 ||
    archive.limits.length !== PARAMETER_COUNT * 2
  )
    fail("TN_MH_FMR_TABLE", "rig arrays do not match the MHR v1.2.2 joint and parameter counts");
  for (let joint = 0; joint < JOINT_COUNT; joint += 1) {
    const parent = archive.parents[joint] as number;
    if (parent < -1 || parent >= joint)
      fail("TN_MH_FMR_RANGE", `joint ${joint} names out-of-range parent ${parent}`);
  }
  if (
    archive.nnRow.length !== archive.nnCol.length ||
    archive.nnRow.length !== archive.nnData.length ||
    archive.paramRow.length !== archive.paramCol.length ||
    archive.paramRow.length !== archive.paramData.length
  )
    fail("TN_MH_FMR_TABLE", "sparse matrix row, column and data lengths disagree");
  for (let i = 0; i < archive.nnData.length; i += 1) {
    if (
      (archive.nnRow[i] as number) >= HIDDEN_COUNT ||
      (archive.nnCol[i] as number) >= FEATURE_COUNT
    )
      fail("TN_MH_FMR_RANGE", `sparse MLP entry ${i} addresses an unknown unit or feature`);
  }
  for (let i = 0; i < archive.paramData.length; i += 1) {
    if (
      (archive.paramRow[i] as number) >= JOINT_COUNT * 7 ||
      (archive.paramCol[i] as number) >= PARAMETER_COUNT
    )
      fail(
        "TN_MH_FMR_RANGE",
        `parameter transform entry ${i} addresses an unknown row or parameter`,
      );
  }
  if (archive.base.length === 0 || archive.base.length % 3 !== 0)
    fail("TN_MH_FMR_TABLE", "base mesh must be a non-empty triangle-mesh position array");
  const welded = archive.base.length / 3;
  if (
    archive.weights.length !== welded * 8 ||
    archive.jointIds.length !== welded * 8 ||
    archive.baseIndex.length === 0 ||
    archive.uv.length !== archive.baseIndex.length * 2 ||
    archive.indices.length % 3 !== 0
  )
    fail("TN_MH_FMR_TABLE", "mesh arrays disagree with the welded vertex count");
  const used = new Uint8Array(welded);
  for (let i = 0; i < archive.baseIndex.length; i += 1) {
    const index = archive.baseIndex[i] as number;
    if (index >= welded) fail("TN_MH_FMR_RANGE", `baseIndex[${i}] addresses vertex ${index}`);
    used[index] = 1;
  }
  if (used.includes(0)) fail("TN_MH_FMR_RANGE", "baseIndex does not cover every welded vertex");
  for (let i = 0; i < archive.indices.length; i += 1) {
    if ((archive.indices[i] as number) >= archive.baseIndex.length)
      fail("TN_MH_FMR_RANGE", `indices[${i}] addresses an unknown mesh vertex`);
  }
  for (let i = 0; i < archive.jointIds.length; i += 1) {
    if ((archive.jointIds[i] as number) >= JOINT_COUNT)
      fail(
        "TN_MH_FMR_RANGE",
        `jointIds[${i}] names bone ${archive.jointIds[i]}, past ${JOINT_COUNT}`,
      );
  }
  for (let vertex = 0; vertex < welded; vertex += 1) {
    let previous = Number.POSITIVE_INFINITY;
    for (let influence = 0; influence < 8; influence += 1) {
      const weight = archive.weights[vertex * 8 + influence] as number;
      if (!Number.isFinite(weight) || weight < 0)
        fail("TN_MH_FMR_RANGE", `vertex ${vertex} carries an invalid skin weight`);
      if (weight > previous)
        fail("TN_MH_FMR_RANGE", `vertex ${vertex} skin weights must be sorted in descending order`);
      previous = weight;
    }
    if (archive.weights[vertex * 8] === 0)
      fail("TN_MH_FMR_RANGE", `vertex ${vertex} has no skin influence`);
  }
  if (archive.shapesScales.length !== SHAPE_COUNT)
    fail("TN_MH_FMR_TABLE", `expected ${SHAPE_COUNT} blendshape scales`);
  if (archive.poseScales.length !== HIDDEN_COUNT)
    fail("TN_MH_FMR_TABLE", `expected ${HIDDEN_COUNT} pose-corrective scales`);
  validatePacked(
    "shapes",
    archive.shapesScales,
    archive.shapesOffsets,
    archive.shapesRanges,
    archive.shapesData,
    archive.base.length,
    spatial,
  );
  validatePacked(
    "pose",
    archive.poseScales,
    archive.poseOffsets,
    archive.poseRanges,
    archive.poseData,
    archive.base.length,
    spatial,
  );
}

/** Decode one decompressed `FMR1` payload into typed-array views over the same buffer. */
export function unpackMomentumArchive(buffer: ArrayBuffer | ArrayBufferView): IMomentumArchive {
  const bytes =
    buffer instanceof Uint8Array
      ? buffer
      : ArrayBuffer.isView(buffer)
        ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
        : new Uint8Array(buffer);
  if (bytes.byteLength < 12)
    fail("TN_MH_FMR_TRUNCATED", `FMR1 archive is ${bytes.byteLength} bytes, shorter than a header`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, false) !== MAGIC)
    fail(
      "TN_MH_FMR_MAGIC",
      `expected the FMR1 magic 0x464d5231, found ${hex32(view.getUint32(0))}`,
    );
  const headerSize = view.getUint32(4, true);
  if (headerSize > MAX_HEADER_BYTES || headerSize % 4 !== 0)
    fail("TN_MH_FMR_TABLE", `FMR1 header size ${headerSize} is not a padded table`);
  const dataStart = 8 + headerSize;
  if (dataStart >= bytes.byteLength)
    fail("TN_MH_FMR_TRUNCATED", "FMR1 header or array data is cut short");
  let header: IFmrHeader;
  try {
    header = JSON.parse(
      new TextDecoder().decode(new Uint8Array(bytes.buffer, bytes.byteOffset + 8, headerSize)),
    ) as IFmrHeader;
  } catch (error) {
    fail("TN_MH_FMR_TABLE", `FMR1 header is not JSON: ${errorMessage(error)}`);
  }
  if (typeof header !== "object" || header === null || Array.isArray(header))
    fail("TN_MH_FMR_TABLE", "FMR1 header must be a JSON object");
  if (header.format !== 1 && header.format !== 2)
    fail("TN_MH_FMR_TABLE", `unsupported FMR1 format ${String(header.format)}`);
  const spatial = header.format === 2;
  const rawArrays = header.arrays;
  if (typeof rawArrays !== "object" || rawArrays === null || Array.isArray(rawArrays))
    fail("TN_MH_FMR_TABLE", "FMR1 header carries no array table");
  const arrays: Record<string, Uint8Array | Int16Array | Uint16Array | Uint32Array | Float32Array> =
    {};
  for (const name of ARRAY_NAMES) {
    const descriptor = (rawArrays as Record<string, unknown>)[name];
    if (descriptor === undefined)
      fail("TN_MH_FMR_TABLE", `FMR1 archive is missing the ${name} array`);
    if (!isArrayDescriptor(descriptor))
      fail("TN_MH_FMR_TABLE", `FMR1 array ${name} has a malformed descriptor`);
    const kind = descriptor[0];
    if (kind !== ARRAY_KINDS[name])
      fail("TN_MH_FMR_TABLE", `FMR1 array ${name} has kind ${kind}, expected ${ARRAY_KINDS[name]}`);
    const parsed: IArrayDescriptor = { kind, offset: descriptor[1], count: descriptor[2] };
    arrays[name] = viewFor(bytes, parsed, dataStart, name);
  }
  const archive: IMomentumArchive = {
    source: typeof header.source === "string" ? header.source : "",
    jointNames: asStringList(header.jointNames, JOINT_COUNT, "jointNames"),
    parameterNames: asStringList(header.parameterNames, PARAMETER_COUNT, "parameterNames"),
    parents: arrays.parents as Int16Array,
    offset: arrays.offset as Float32Array,
    preRot: arrays.preRot as Float32Array,
    inverse: arrays.inverse as Float32Array,
    nnRow: arrays.nnRow as Uint16Array,
    nnCol: arrays.nnCol as Uint16Array,
    nnData: arrays.nnData as Float32Array,
    paramRow: arrays.paramRow as Uint16Array,
    paramCol: arrays.paramCol as Uint16Array,
    paramData: arrays.paramData as Float32Array,
    limits: arrays.limits as Float32Array,
    uv: arrays.uv as Float32Array,
    baseIndex: spatial
      ? wordDeltas(arrays.baseIndex as Uint32Array, 1, false)
      : (arrays.baseIndex as Uint32Array),
    indices: spatial
      ? wordDeltas(arrays.indices as Uint32Array, 3, false)
      : (arrays.indices as Uint32Array),
    base: spatial ? baseDeltas(arrays.base as Float32Array, false) : (arrays.base as Float32Array),
    weights: arrays.weights as Float32Array,
    jointIds: arrays.jointIds as Uint8Array,
    shapesScales: arrays.shapesScales as Float32Array,
    shapesOffsets: arrays.shapesOffsets as Uint32Array,
    shapesRanges: arrays.shapesRanges as Uint32Array,
    shapesData: arrays.shapesData as Int16Array,
    poseScales: arrays.poseScales as Float32Array,
    poseOffsets: arrays.poseOffsets as Uint32Array,
    poseRanges: arrays.poseRanges as Uint32Array,
    poseData: arrays.poseData as Int16Array,
  };
  validateArchive(archive, spatial);
  return spatial ? transcodeSpatial(archive, false) : archive;
}

// Store signed deltas in byte planes, preserving all 32 bits of each input word.
function wordDeltas(values: Uint32Array, stride: number, encode: boolean): Uint32Array {
  const result = new Uint32Array(values.length);
  const planes = encode
    ? new Uint8Array(result.buffer)
    : new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  for (let i = 0; i < values.length; i += 1) {
    const previous = i < stride ? 0 : ((encode ? values : result)[i - stride] as number);
    if (encode) {
      const delta = (values[i] as number) - previous;
      const zigzag = (delta << 1) ^ (delta >> 31);
      for (let byte = 0; byte < 4; byte += 1)
        planes[byte * values.length + i] = zigzag >>> (8 * byte);
    } else {
      let zigzag = 0;
      for (let byte = 0; byte < 4; byte += 1)
        zigzag |= (planes[byte * values.length + i] as number) << (8 * byte);
      result[i] = previous + ((zigzag >>> 1) ^ -(zigzag & 1));
    }
  }
  return result;
}

function baseDeltas(values: Float32Array, encode: boolean): Float32Array {
  const bits = new Uint32Array(values.buffer, values.byteOffset, values.length);
  return new Float32Array(wordDeltas(bits, 3, encode).buffer);
}

function transcodeSpatial(archive: IMomentumArchive, encode: boolean): IMomentumArchive {
  if (!archive.base.every(Number.isFinite))
    fail("TN_MH_FMR_RANGE", "spatial prediction requires finite base vertices");
  const predictor = momentumPredictor(archive);
  return {
    ...archive,
    shapesData: spatialDirections(
      archive.shapesData,
      archive.shapesOffsets,
      archive.shapesRanges,
      archive.base.length,
      predictor,
      encode,
    ),
    poseData: spatialDirections(
      archive.poseData,
      archive.poseOffsets,
      archive.poseRanges,
      archive.base.length,
      predictor,
      encode,
    ),
  };
}

/**
 * Pack an archive into its uncompressed `FMR1` payload: padded JSON table followed by the
 * 4-byte-aligned typed arrays, in the order `pack.py` writes them.
 */
export function packMomentumArchiveBytes(archive: IMomentumArchive, spatial = false): Uint8Array {
  if (spatial) validateArchive(archive, true);
  const encoded = spatial ? transcodeSpatial(archive, true) : archive;
  const descriptors: Record<string, [MomentumArrayKind, number, number]> = {};
  const chunks: Array<Uint8Array> = [];
  let offset = 0;
  for (const name of ARRAY_NAMES) {
    let array = encoded[name];
    if (spatial && name === "base") array = baseDeltas(encoded.base, true);
    if (spatial && (name === "baseIndex" || name === "indices"))
      array = wordDeltas(encoded[name], name === "indices" ? 3 : 1, true);
    const kind: MomentumArrayKind =
      array instanceof Float32Array
        ? "f32"
        : array instanceof Int16Array
          ? "i16"
          : array instanceof Uint16Array
            ? "u16"
            : array instanceof Uint32Array
              ? "u32"
              : "u8";
    descriptors[name] = [kind, offset, array.length];
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    chunks.push(bytes);
    const padding = (4 - (bytes.byteLength % 4)) % 4;
    if (padding > 0) chunks.push(new Uint8Array(padding));
    offset += bytes.byteLength + padding;
  }
  const headerBytes = new TextEncoder().encode(
    JSON.stringify({
      source: archive.source,
      format: spatial ? 2 : 1,
      arrays: descriptors,
      jointNames: archive.jointNames,
      parameterNames: archive.parameterNames,
    }),
  );
  const paddedHeader = new Uint8Array((headerBytes.byteLength + 3) & ~3);
  paddedHeader.set(headerBytes);
  paddedHeader.fill(0x20, headerBytes.byteLength);
  const out = new Uint8Array(8 + paddedHeader.byteLength + offset);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, false);
  view.setUint32(4, paddedHeader.byteLength, true);
  out.set(paddedHeader, 8);
  let cursor = 8 + paddedHeader.byteLength;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return out;
}

/** Gzip a `FMR1` payload the way a distributable `momentum.fmr` is stored. */
export async function writeMomentumArchive(archive: IMomentumArchive): Promise<Uint8Array> {
  return await gzipBytes(packMomentumArchiveBytes(archive));
}

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const body = new Response(new Uint8Array(bytes)).body;
  if (body === null) fail("TN_MH_FMR_TABLE", "this runtime cannot stream a gzip payload");
  const compressed = body.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(compressed).arrayBuffer());
}

// Native hosts have no Compression Streams API. fflate inflates without reserving
// memory based on the untrusted GZIP trailer, so validate that trailer ourselves.
function gunzipPortable(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 18) fail("TN_MH_FMR_TRUNCATED", "gzip header or trailer is missing");
  const chunks: Uint8Array[] = [];
  const decoder = new Gunzip((chunk) => {
    if (chunk.length > 0) chunks.push(chunk);
  });
  decoder.onmember = () => fail("TN_MH_FMR_TABLE", "FMR1 expects a single gzip member");
  decoder.push(bytes, true);
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const trailer = new DataView(bytes.buffer, bytes.byteOffset + bytes.byteLength - 8, 8);
  if (length !== trailer.getUint32(4, true))
    fail("TN_MH_FMR_TRUNCATED", "gzip size trailer disagrees with the payload");

  const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
    let entry = index;
    for (let bit = 0; bit < 8; bit += 1) entry = (entry >>> 1) ^ (0xedb88320 & -(entry & 1));
    return entry;
  });
  let crc = 0xffffffff;
  for (const chunk of chunks)
    for (const byte of chunk) crc = (crc >>> 8) ^ Number(crcTable[(crc ^ byte) & 0xff]);
  if ((crc ^ 0xffffffff) >>> 0 !== trailer.getUint32(0, true))
    fail("TN_MH_FMR_TRUNCATED", "gzip checksum disagrees with the payload");

  if (chunks.length === 1) return chunks[0] as Uint8Array;
  const decoded = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    decoded.set(chunk, offset);
    offset += chunk.length;
  }
  return decoded;
}

async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    if (typeof DecompressionStream !== "function") return gunzipPortable(bytes);
    const body = new Response(new Uint8Array(bytes)).body;
    if (body === null) fail("TN_MH_FMR_TRUNCATED", "this runtime cannot stream a gzip payload");
    const decompressed = body.pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(decompressed).arrayBuffer());
  } catch (error) {
    if (error instanceof MetaHumanAssetError) throw error;
    fail("TN_MH_FMR_TRUNCATED", `FMR1 gzip stream is truncated or corrupt: ${errorMessage(error)}`);
  }
}

async function fetchArchive(url: string, source: IMomentumArchiveSource): Promise<Uint8Array> {
  const unavailable = (error: unknown): never =>
    fail("TN_MH_FMR_UNAVAILABLE", `cannot load ${url}: ${errorMessage(error)}`);
  const response = await fetch(url, { signal: source.signal }).catch(unavailable);
  if (!response.ok)
    fail("TN_MH_FMR_UNAVAILABLE", `model unavailable (HTTP ${response.status}) at ${url}`);
  const total = Number(response.headers.get("Content-Length")) || 0;
  source.onProgress?.(0);
  if (response.body === null || total <= 0) {
    const bytes = new Uint8Array(await response.arrayBuffer().catch(unavailable));
    source.onProgress?.(0.9);
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let seen = 0;
  let prior = -1;
  for (;;) {
    const { done, value } = await reader.read().catch(unavailable);
    if (done) break;
    chunks.push(value);
    seen += value.byteLength;
    const part = Math.min(90, Math.floor((90 * seen) / total));
    if (part !== prior) {
      source.onProgress?.(part / 100);
      prior = part;
    }
  }
  const bytes = new Uint8Array(seen);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/** Read and validate a gzipped `FMR1` archive from bytes or a URL. */
export async function readMomentumArchive(
  source: IMomentumArchiveSource = {},
): Promise<IMomentumArchive> {
  source.onProgress?.(0);
  const compressed =
    source.bytes !== undefined
      ? source.bytes instanceof Uint8Array
        ? source.bytes
        : new Uint8Array(source.bytes)
      : source.url !== undefined
        ? await fetchArchive(source.url, source)
        : fail("TN_MH_FMR_UNAVAILABLE", "a Momentum archive needs either bytes or a url");
  const payload = await gunzipBytes(compressed);
  source.onProgress?.(0.93);
  return unpackMomentumArchive(payload);
}

function hex32(value: number): string {
  return `0x${value.toString(16).padStart(8, "0")}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
