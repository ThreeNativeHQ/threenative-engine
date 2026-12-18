import { Inflate } from "fflate";

export const projectZipLimit = 256e6;
const maxEntries = 256;
const maxRatio = 200;
const entrySizes: Readonly<Record<string, number>> = {
  "project.json": 2.7e6,
  "faces.json": 48e6,
  "wardrobe.json": 32e6,
  "lips.json": 25e6,
  "thumbnail.jpg": 512_000,
};
export const projectHash = /^[a-f0-9]{64}$/;
const assetPath = /^assets\/[a-f0-9]{64}$/;

export function checkProjectEntries(entries: Iterable<readonly [string, number]>) {
  let total = 0;
  const seen = new Set<string>();
  for (const [name, size] of entries) {
    if (seen.has(name) || seen.size >= maxEntries) throw Error("Duplicate or excess ZIP entry.");
    seen.add(name);
    if (!Object.hasOwn(entrySizes, name) && !assetPath.test(name))
      throw Error(`Unexpected project ZIP entry: ${name}`);
    total += size;
    if (
      size > (Object.hasOwn(entrySizes, name) ? (entrySizes[name] as number) : projectZipLimit) ||
      total > projectZipLimit
    )
      throw Error(`Project ZIP entry size exceeds budget: ${name}`);
  }
  if (!seen.has("project.json")) throw Error("Missing project.json ZIP entry.");
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let i = index;
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});

interface IEntry {
  name: string;
  size: number;
  start: number;
  end: number;
  offset: number;
  next: number;
  method: number;
  crc: number;
}

function directory(bytes: Uint8Array): IEntry[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => v.getUint16(at, true);
  const u32 = (at: number) => v.getUint32(at, true);
  const invalid = () => Error("Invalid project ZIP directory or entry.");
  let eocd = bytes.length - 22;
  const first = Math.max(0, eocd - 65_535);
  while (eocd >= first && (u32(eocd) !== 0x06054b50 || eocd + 22 + u16(eocd + 20) !== bytes.length))
    eocd--;
  if (eocd < first) throw invalid();

  const count = u16(eocd + 10);
  const central = u32(eocd + 16);
  if (count > maxEntries) throw Error("Project ZIP entry count exceeds 256.");
  if (
    u16(eocd + 4) ||
    u16(eocd + 6) ||
    count !== u16(eocd + 8) ||
    central + u32(eocd + 12) !== eocd
  )
    throw invalid();

  const entries: IEntry[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let at = central;
  for (let i = 0; i < count; i++) {
    if (at + 46 > eocd || u32(at) !== 0x02014b50) throw invalid();
    const flags = u16(at + 8);
    const method = u16(at + 10);
    const crc = u32(at + 16);
    const packed = u32(at + 20);
    const size = u32(at + 24);
    const length = u16(at + 28);
    const offset = u32(at + 42);
    const nextCentral = at + 46 + length + u16(at + 30) + u16(at + 32);
    if (
      flags & ~0x080e ||
      (method !== 0 && method !== 8) ||
      u16(at + 34) ||
      nextCentral > eocd ||
      offset + 30 > central ||
      u32(offset) !== 0x04034b50 ||
      u16(offset + 6) !== flags ||
      u16(offset + 8) !== method ||
      u16(offset + 26) !== length
    )
      throw invalid();
    const start = offset + 30 + length + u16(offset + 28);
    const end = start + packed;
    if (end > central || (method === 0 && packed !== size)) throw invalid();
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + length));
    if (name !== decoder.decode(bytes.subarray(offset + 30, offset + 30 + length))) throw invalid();
    let next = end;
    if (flags & 8) {
      if (end + 16 <= central && u32(end) === 0x08074b50) next += 4;
      if (
        next + 12 > central ||
        u32(next) !== crc ||
        u32(next + 4) !== packed ||
        u32(next + 8) !== size
      )
        throw invalid();
      next += 12;
    } else if (
      u32(offset + 14) !== crc ||
      u32(offset + 18) !== packed ||
      u32(offset + 22) !== size
    ) {
      throw invalid();
    }
    entries.push({ name, size, start, end, offset, next, method, crc });
    at = nextCentral;
  }
  if (at !== eocd) throw invalid();
  let offset = 0;
  for (const entry of [...entries].sort((a, b) => a.offset - b.offset)) {
    if (entry.offset !== offset) throw invalid();
    offset = entry.next;
  }
  if (offset !== central) throw invalid();
  checkProjectEntries(entries.map(({ name, size }) => [name, size]));
  for (const { name, size, start, end } of entries)
    if (size > (end - start) * maxRatio)
      throw Error(`Project ZIP entry exceeds 200× inflation: ${name}`);
  return entries;
}

function inflateEntry(compressed: Uint8Array, size: number): Uint8Array {
  if (compressed.length === 0) throw Error("Invalid empty deflate stream.");
  let length = 0;
  const output = new Uint8Array(size);
  const inflate = new Inflate((chunk) => {
    if (length + chunk.length > size)
      throw Error("Project ZIP entry size exceeds its declaration.");
    output.set(chunk, length);
    length += chunk.length;
  });
  // Bound each inflate call independently of the size claimed in the ZIP directory.
  for (let offset = 0; offset < compressed.length; offset += 4096)
    inflate.push(compressed.subarray(offset, offset + 4096), offset + 4096 >= compressed.length);
  if (length !== size) throw Error("Project ZIP entry size does not match its declaration.");
  return output;
}

export function readProjectZip(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length > projectZipLimit) throw Error("Project ZIP exceeds 256 MB.");
  return new Map(
    directory(bytes).map(({ name, size, start, end, method, crc }) => {
      const data =
        method === 0 ? bytes.slice(start, end) : inflateEntry(bytes.subarray(start, end), size);
      let actual = 0xffffffff;
      for (const byte of data)
        actual = (actual >>> 8) ^ (crcTable[(actual ^ byte) & 255] as number);
      if (~actual >>> 0 !== crc) throw Error(`Project ZIP checksum mismatch: ${name}`);
      return [name, data];
    }),
  );
}
