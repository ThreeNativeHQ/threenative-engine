/**
 * Big-endian DNA generation 2, version 5 container reader and writer.
 *
 * Every length, offset, index and float in a DNA file is big endian. The codec never trusts a
 * vector length or offset from an imported file: every read is bounded and every rejection is a
 * typed {@link MetaHumanAssetError}.
 */
import { MetaHumanAssetError, type MetaHumanErrorCode } from "../errors.js";

export const DNA_FILE_LIMIT = 32 * 1024 * 1024;
/** Kept as the historical name from the Humanoit port. */
export const FILE_LIMIT = DNA_FILE_LIMIT;
export const DNA_FORMAT_GENERATION = 2;
export const DNA_FORMAT_VERSION = 5;
export const DNA_LAYER_REVISION = 0x10001;
export const DNA_REQUIRED_LAYERS = ["desc", "defn", "bhvr", "geom"] as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export interface IDnaLayer {
  readonly key: string;
  readonly revision: number;
  readonly payload: Uint8Array;
}

export interface IDnaDirectory {
  readonly version: string;
  readonly layers: Map<string, IDnaLayer>;
}

export interface IDnaDescriptor {
  readonly name: string;
  readonly identity: Uint8Array;
  readonly meta: Map<string, string>;
  readonly units: readonly [number, number];
  readonly axes: readonly [number, number, number];
  readonly lods: number;
  readonly complexity: string;
  readonly database: string;
  readonly settings: Uint8Array;
}

export function requireDNA(
  ok: boolean,
  message: string,
  code: MetaHumanErrorCode = "TN_MH_DNA_FORMAT",
): asserts ok {
  if (!ok) throw new MetaHumanAssetError(code, `DNA · ${message}`);
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** Synchronous byte view for callers holding bytes already. */
export function toBytes(input: ArrayBuffer | ArrayBufferView): Uint8Array {
  const bytes = ArrayBuffer.isView(input)
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : null;
  requireDNA(
    bytes !== null && bytes.byteLength > 0 && bytes.byteLength <= DNA_FILE_LIMIT,
    "Choose a body DNA file under 32 MB.",
    "TN_MH_DNA_LIMIT",
  );
  return bytes;
}

/** Accepts a File/Blob-like, ArrayBuffer or typed-array view, bounded to the 32 MB DNA limit. */
export async function fileBytes(input: unknown): Promise<Uint8Array> {
  if (
    typeof input === "object" &&
    input !== null &&
    "arrayBuffer" in input &&
    typeof (input as { arrayBuffer?: unknown }).arrayBuffer === "function"
  ) {
    const size = (input as { size?: unknown }).size;
    requireDNA(
      typeof size !== "number" || (size > 0 && size <= DNA_FILE_LIMIT),
      "Choose a body DNA file under 32 MB.",
      "TN_MH_DNA_LIMIT",
    );
    const buffer = await (input as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer();
    return toBytes(buffer);
  }
  requireDNA(
    input instanceof ArrayBuffer || ArrayBuffer.isView(input),
    "Choose a body DNA file under 32 MB.",
    "TN_MH_DNA_LIMIT",
  );
  return toBytes(input as ArrayBuffer | ArrayBufferView);
}

export class Reader {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  p = 0;

  constructor(bytes: Uint8Array) {
    requireDNA(
      bytes.byteLength > 0 && bytes.byteLength <= DNA_FILE_LIMIT,
      "Choose a body DNA file under 32 MB.",
      "TN_MH_DNA_LIMIT",
    );
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  take(size: number): Uint8Array {
    requireDNA(Number.isInteger(size) && size >= 0, "Invalid byte length.");
    const end = this.p + size;
    requireDNA(end <= this.bytes.length, "Truncated or damaged file.");
    const begin = this.p;
    this.p = end;
    return this.bytes.subarray(begin, end);
  }

  u16(): number {
    const at = this.p;
    this.p += 2;
    requireDNA(this.p <= this.bytes.length, "Missing 16-bit value.");
    return this.view.getUint16(at);
  }

  u32(): number {
    const at = this.p;
    this.p += 4;
    requireDNA(this.p <= this.bytes.length, "Missing 32-bit value.");
    return this.view.getUint32(at);
  }

  float(limit = 1e4): number {
    const at = this.p;
    this.p += 4;
    requireDNA(this.p <= this.bytes.length, "Missing float.");
    const value = this.view.getFloat32(at);
    requireDNA(Math.abs(value) <= limit, "Invalid coordinate, weight or rotation.");
    return value;
  }

  text(max = 1024): string {
    const size = this.u32();
    requireDNA(size <= max, "Text entry exceeds the safety limit.");
    let text: string;
    try {
      text = decoder.decode(this.take(size));
    } catch {
      requireDNA(false, "Invalid UTF-8 text.");
      throw new MetaHumanAssetError("TN_MH_DNA_FORMAT", "DNA · Invalid UTF-8 text.");
    }
    return text;
  }

  expect(n: number, what = "vector"): void {
    requireDNA(this.u32() === n, `Wrong ${what} count.`);
  }

  xyz(n: number, limit = 1e4): Float32Array {
    const data = new Float32Array(n * 3);
    for (let axis = 0; axis < 3; axis += 1) {
      this.expect(n, "XYZ coordinate");
      for (let i = axis; i < data.length; i += 3) data[i] = this.float(limit);
    }
    return data;
  }

  done(): void {
    requireDNA(this.p === this.bytes.length, "Unexpected bytes at end of layer.");
  }
}

export class Writer {
  bytes: Uint8Array;
  view: DataView;
  p = 0;

  constructor(size = 1024) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
  }

  grow(n: number): void {
    if (n + this.p <= this.bytes.length) return;
    requireDNA(n + this.p <= DNA_FILE_LIMIT, "Result too large.", "TN_MH_DNA_LIMIT");
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.p + n));
    next.set(this.bytes);
    this.bytes = next;
    this.view = new DataView(next.buffer);
  }

  raw(b: Uint8Array): void {
    this.grow(b.length);
    this.bytes.set(b, this.p);
    this.p += b.length;
  }

  u16(n: number): void {
    requireDNA(Number.isInteger(n) && n >= 0 && n <= 0xffff, "16-bit value out of range.");
    this.grow(2);
    this.view.setUint16(this.p, n);
    this.p += 2;
  }

  u32(n: number): void {
    requireDNA(Number.isInteger(n) && n >= 0 && n <= 0xffffffff, "32-bit value out of range.");
    this.grow(4);
    this.view.setUint32(this.p, n);
    this.p += 4;
  }

  float(v: number): void {
    requireDNA(Number.isFinite(v) && Math.abs(v) <= 1e4, "Invalid coordinate, weight or rotation.");
    this.grow(4);
    this.view.setFloat32(this.p, v);
    this.p += 4;
  }

  text(t: string): void {
    const x = encoder.encode(t);
    this.u32(x.length);
    this.raw(x);
  }

  xyz(v: ArrayLike<number>, ids?: ArrayLike<number>): void {
    const n = ids ? ids.length : v.length / 3;
    requireDNA(Number.isInteger(n), "Invalid XYZ vector length.");
    this.grow(12 * n + 12);
    for (let axis = 0; axis < 3; axis += 1) {
      this.u32(n);
      for (let i = 0; i < n; i += 1) {
        const source = (ids ? (ids[i] as number) : i) * 3 + axis;
        this.float(v[source] as number);
      }
    }
  }

  result(): Uint8Array {
    return this.bytes.slice(0, this.p);
  }
}

export function directory(bytes: Uint8Array): IDnaDirectory {
  requireDNA(
    bytes.byteLength <= DNA_FILE_LIMIT,
    "Choose a body DNA file under 32 MB.",
    "TN_MH_DNA_LIMIT",
  );
  const r = new Reader(bytes);
  const magic = r.take(3);
  requireDNA(
    magic[0] === 0x44 && magic[1] === 0x4e && magic[2] === 0x41,
    "This is not an Epic DNA file.",
  );
  const version = `${r.u16()}.${r.u16()}`;
  requireDNA(version === "2.5", `Expected MetaHuman body DNA 2.5. Received ${version}.`);
  const count = r.u32();
  requireDNA(count >= 4 && count <= 32, "Invalid section count.");
  const layers = new Map<string, IDnaLayer>();
  const spans: [number, number][] = [];
  for (let i = 0; i < count; i += 1) {
    let key: string;
    try {
      key = decoder.decode(r.take(4));
    } catch {
      requireDNA(false, "Invalid section name.");
      throw new MetaHumanAssetError("TN_MH_DNA_FORMAT", "DNA · Invalid section name.");
    }
    const revision = r.u32();
    const offset = r.u32();
    const size = r.u32();
    requireDNA(!layers.has(key) && /^[a-z0-9]{4}$/.test(key), "Repeated or invalid section.");
    requireDNA(
      offset >= 11 + 16 * count && offset + size <= bytes.length,
      "Invalid section offset.",
      "TN_MH_DNA_OFFSET",
    );
    spans.push([offset, offset + size]);
    layers.set(key, { key, revision, payload: bytes.subarray(offset, offset + size) });
  }
  spans.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < spans.length; i += 1) {
    requireDNA(
      (spans[i - 1] as [number, number])[1] <= (spans[i] as [number, number])[0],
      "Overlapping sections.",
      "TN_MH_DNA_OFFSET",
    );
  }
  for (const key of DNA_REQUIRED_LAYERS) {
    requireDNA(
      layers.get(key)?.revision === DNA_LAYER_REVISION,
      `Missing or incompatible ${key} layer.`,
      "TN_MH_DNA_LAYER",
    );
  }
  return { version, layers };
}

export function assemble(
  parts: Readonly<Record<string, number>>,
  values: Readonly<Record<string, Uint8Array>>,
): Uint8Array {
  const keys = Object.keys(parts);
  requireDNA(keys.length >= 4 && keys.length <= 32, "Invalid section count.", "TN_MH_DNA_LAYER");
  let offset = 11 + 16 * keys.length;
  let total = 0;
  for (const key of keys) {
    const value = values[key];
    requireDNA(value instanceof Uint8Array, `Missing ${key} layer.`, "TN_MH_DNA_LAYER");
    total += value.length;
  }
  requireDNA(offset + total <= DNA_FILE_LIMIT, "Result too large.", "TN_MH_DNA_LIMIT");
  const w = new Writer(offset + total);
  w.raw(encoder.encode("DNA"));
  w.u16(DNA_FORMAT_GENERATION);
  w.u16(DNA_FORMAT_VERSION);
  w.u32(keys.length);
  for (const key of keys) {
    const value = values[key] as Uint8Array<ArrayBufferLike>;
    w.raw(encoder.encode(key));
    w.u32(parts[key] as number);
    w.u32(offset);
    w.u32(value.length);
    offset += value.length;
  }
  for (const key of keys) w.raw(values[key] as Uint8Array<ArrayBufferLike>);
  return w.result();
}

export function descriptor(data: Uint8Array, expectedLods = 4): IDnaDescriptor {
  const r = new Reader(data);
  const name = r.text(4096);
  const identity = r.take(6);
  const n = r.u32();
  const meta = new Map<string, string>();
  requireDNA(n <= 256, "Too many descriptor fields.");
  for (let i = 0; i < n; i += 1) {
    const key = r.text();
    const value = r.text(1024 * 1024);
    requireDNA(!meta.has(key), "Repeated metadata field.");
    meta.set(key, value);
  }
  const start = r.p;
  const units: [number, number] = [r.u16(), r.u16()];
  const axes: [number, number, number] = [r.u16(), r.u16(), r.u16()];
  const lods = r.u16();
  const first = r.u16();
  const complexity = r.text();
  const database = r.text();
  requireDNA(
    units.join() === "0,0" && axes.join() === "0,2,4",
    "Expected centimetres, degrees and Y-up coordinates.",
  );
  requireDNA(
    lods === expectedLods && first === 0,
    expectedLods === 8
      ? "Expected all eight face LODs."
      : "This editor needs four body LODs including LOD 0.",
  );
  r.done();
  return {
    name,
    identity: identity.slice(),
    meta,
    units,
    axes,
    lods,
    complexity,
    database,
    settings: data.subarray(start),
  };
}

export function encodeDescriptorDocument(
  source: IDnaDescriptor,
  name: string = source.name,
  metadata: ReadonlyMap<string, string> = source.meta,
): Uint8Array {
  const w = new Writer();
  w.text(name);
  requireDNA(source.identity.length === 6, "Descriptor identity must be six bytes.");
  w.raw(source.identity);
  w.u32(metadata.size);
  for (const [key, value] of metadata) {
    w.text(key);
    w.text(value);
  }
  w.raw(source.settings);
  return w.result();
}

export function writeDescriptor(
  source: Uint8Array,
  name: string,
  metadata: ReadonlyMap<string, string>,
  expectedLods = 4,
): Uint8Array {
  return encodeDescriptorDocument(descriptor(source, expectedLods), name, metadata);
}

export function createDescriptor(init: {
  readonly name: string;
  readonly identity?: Uint8Array;
  readonly metadata?: ReadonlyMap<string, string>;
  readonly lods: number;
  readonly complexity?: string;
  readonly database?: string;
  readonly includeLodsField?: number;
}): Uint8Array {
  const w = new Writer();
  w.text(init.name);
  const identity = init.identity ?? new Uint8Array(6);
  requireDNA(identity.length === 6, "Descriptor identity must be six bytes.");
  w.raw(identity);
  const metadata = init.metadata ?? new Map<string, string>();
  w.u32(metadata.size);
  for (const [key, value] of metadata) {
    w.text(key);
    w.text(value);
  }
  w.u16(0);
  w.u16(0);
  w.u16(0);
  w.u16(2);
  w.u16(4);
  w.u16(init.lods);
  w.u16(init.includeLodsField ?? 0);
  w.text(init.complexity ?? "Medium");
  w.text(init.database ?? "MetaHuman");
  return w.result();
}
