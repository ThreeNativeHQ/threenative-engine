import { gunzipSync } from "fflate";
import { headIndex } from "./indexed.js";

export const HEAD = 24_049;
export const JOINTS = 870;
export const LEFT = HEAD + 4_246;
export const RIGHT = LEFT + 770;
export const LIDS = RIGHT + 770;
const VERTICES = LIDS + 2_144;

export interface IFacePatch {
  readonly id: string;
  readonly modes: number;
  readonly origin?: readonly number[];
  readonly ids: Uint32Array | Uint16Array;
  readonly weights: Float32Array;
  readonly pca: Int16Array;
  readonly quant: Float32Array;
}

export interface IFaceRigTables {
  readonly bindLocal: Float32Array;
  readonly bindRot: Float32Array;
  readonly jointControlOffsets: Uint32Array;
  readonly jointChannels: Uint16Array;
  readonly jointValues: Float32Array;
  readonly psdRows: Uint16Array;
  readonly psdCols: Uint16Array;
  readonly psdValues: Float32Array;
}

export interface IFaceArchive {
  readonly jointNames?: readonly string[];
  readonly rig?: IFaceRigTables;
  readonly mirror?: Uint16Array;
  readonly anchor: Float32Array;
  readonly triangles: Uint32Array;
  readonly fit: Float32Array;
  readonly mask: Float32Array;
  readonly mean: Float32Array;
  readonly native: Float32Array;
  readonly bindOrigin: Float32Array;
  readonly parents: Int16Array | Uint16Array | Int32Array;
  readonly skinOffsets: Uint32Array;
  readonly skinIds: Uint16Array;
  readonly skinWeights: Float32Array;
  readonly patches: readonly IFacePatch[];
  readonly raw: readonly string[];
  readonly reliefIds?: Uint16Array;
  readonly reliefBase?: Float32Array;
  readonly reliefVariants?: Uint8Array;
  readonly reliefUnit?: Float32Array;
  readonly reliefMask?: Float32Array;
  readonly reliefIndex?: Uint16Array;
  readonly reliefRow?: Uint32Array;
  readonly reliefCount?: number;
  readonly stripCounts?: Uint16Array | Uint8Array;
  readonly strips?: Uint16Array;
  readonly rootOffsets?: Uint16Array | Uint32Array;
  readonly rootIds?: Uint16Array;
  readonly lashModes?: Float32Array;
  readonly assetLashes?: Float32Array;
  readonly lashModesScale?: Float32Array;
}

export interface IFaceTemplate {
  /** Welded neutral head positions in metres, in FACE vertex order. */
  readonly anchor: Float32Array;
  readonly triangles: Uint32Array;
}

export type HeadControls = Readonly<Record<string, number>>;
export interface IHeadSides {
  readonly left?: HeadControls;
  readonly right?: HeadControls;
}

export function checkFaceTemplate({ anchor, triangles }: IFaceTemplate): void {
  if (
    anchor.length < HEAD * 3 ||
    anchor.length % 3 ||
    !anchor.every(Number.isFinite) ||
    triangles.length % 3 ||
    triangles.some((id) => id >= anchor.length / 3)
  ) {
    throw new Error("Invalid FACE template geometry");
  }
}

type Table = Float32Array | Uint32Array | Uint16Array | Int16Array | Uint8Array;
const codecs = {
  f4: [4, Float32Array, "getFloat32"],
  u4: [4, Uint32Array, "getUint32"],
  u2: [2, Uint16Array, "getUint16"],
  i2: [2, Int16Array, "getInt16"],
  u1: [1, Uint8Array, "getUint8"],
} as const;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid FACE metadata");
  return value as Record<string, unknown>;
}

/**
 * Decode a caller-supplied FACE v1 archive against its welded head template.
 * @requires npm i @threenative/metahuman
 * @situation load gzip-compressed or raw parametric head tables from local creator data
 * @example const archive = readFaceArchive(bytes, { anchor, triangles });
 */
export function readFaceArchive(bytes: Uint8Array, template?: IFaceTemplate): IFaceArchive {
  const byteLimit = 256 * 1024 * 1024;
  if (bytes.length > byteLimit) throw new Error("FACE archive exceeds the byte limit");
  let data = bytes;
  if (bytes[0] === 31 && bytes[1] === 139) {
    if (bytes.length < 18) throw new Error("Invalid FACE gzip header");
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
      bytes.length - 4,
      true,
    );
    if (size < 8 || size > byteLimit) throw new Error("Invalid FACE gzip size");
    data = gunzipSync(bytes, { out: new Uint8Array(size + 1) });
    if (data.length !== size) throw new Error("Invalid FACE gzip size");
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (
    view.byteLength < 8 ||
    (view.getUint32(0) !== 0x46414345 && view.getUint32(0, true) !== 0x46414345)
  ) {
    throw new Error("Invalid FACE signature");
  }
  const size = view.getUint32(4, true);
  const start = 8 + Math.ceil(size / 4) * 4;
  if (start > data.length) throw new Error("Truncated FACE metadata");
  let header: Record<string, unknown>;
  try {
    header = record(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(8, 8 + size))),
    );
  } catch {
    throw new Error("Invalid FACE metadata JSON");
  }
  if (
    header.version !== 1 ||
    !Array.isArray(header.patches) ||
    header.patches.length !== 22 ||
    !Array.isArray(header.raw) ||
    header.raw.length > 263 ||
    !header.raw.every((name) => typeof name === "string")
  ) {
    throw new Error("Unsupported FACE archive");
  }
  const descriptors = Object.entries(record(header.tables)).map(([key, descriptor]) => {
    if (!Array.isArray(descriptor) || descriptor.length !== 3)
      throw new Error(`Invalid FACE table ${key}`);
    const [type, offset, count] = descriptor;
    if (
      !Object.hasOwn(codecs, type) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isSafeInteger(count) ||
      count < 0
    )
      throw new Error(`Invalid FACE table ${key}`);
    const [width, Constructor, read] = codecs[type as keyof typeof codecs];
    if (offset > data.length - start || count > (data.length - start - offset) / width)
      throw new Error(`Truncated FACE table ${key}`);
    return { key, width, Constructor, read, offset: Number(offset), count: Number(count) };
  });
  let end = 0;
  for (const { key, width, offset, count } of descriptors.sort((a, b) => a.offset - b.offset)) {
    if (count === 0) continue;
    if (offset < end) throw new Error(`Overlapping FACE table ${key}`);
    end = offset + count * width;
  }
  const tables = new Map<string, Table>();
  for (const { key, width, Constructor, read, offset, count } of descriptors) {
    const array = new Constructor(count);
    for (let i = 0; i < count; i++) array[i] = view[read](start + offset + i * width, true);
    if (array instanceof Float32Array && !array.every(Number.isFinite))
      throw new Error(`Nonfinite FACE table ${key}`);
    tables.set(key, array);
  }
  function table<T extends Table>(
    name: string,
    ctor: { new (length: number): T },
    length?: number,
  ): T {
    const value = tables.get(name);
    if (!(value instanceof ctor) || (length !== undefined && value.length !== length))
      throw new Error(`Invalid FACE table ${name}`);
    return value;
  }
  function optional<T extends Table>(
    name: string,
    ctor: { new (length: number): T },
  ): T | undefined {
    return tables.has(name) ? table(name, ctor) : undefined;
  }
  function ids(name: string): Uint16Array | Uint32Array {
    return tables.get(name) instanceof Uint16Array
      ? table(name, Uint16Array)
      : table(name, Uint32Array);
  }
  const jointNames = header.jointNames;
  if (
    jointNames !== undefined &&
    (!Array.isArray(jointNames) ||
      jointNames.length !== JOINTS ||
      jointNames.some((name) => typeof name !== "string" || !name.length) ||
      new Set(jointNames).size !== JOINTS)
  )
    throw new Error("Invalid FACE joint names");
  const native = table("native", Float32Array, VERTICES * 3);
  const mask = table("mask", Float32Array, HEAD);
  const mean = table("mean", Float32Array);
  if (mean.length < (HEAD + JOINTS) * 3 || mean.length % 3)
    throw new Error("Invalid FACE PCA mean");
  const parents =
    tables.get("parents") instanceof Int16Array
      ? table("parents", Int16Array, JOINTS)
      : table("parents", Uint16Array, JOINTS);
  const skinOffsets = table("skinOffsets", Uint32Array);
  const skinIds = table("skinIds", Uint16Array);
  if (
    parents.length !== JOINTS ||
    skinOffsets.length !== VERTICES + 1 ||
    headIndex(skinOffsets, 0) !== 0 ||
    skinOffsets.some((n, i) => n > skinIds.length || (i > 0 && n < (skinOffsets[i - 1] ?? 0))) ||
    skinIds.some((id) => id >= JOINTS) ||
    mask.some((w) => w < 0 || w > 1)
  )
    throw new Error("Invalid FACE rig layout");
  const names = new Set<string>();
  const patches = header.patches.map((entry): IFacePatch => {
    const { id, modes, origin } = record(entry);
    if (
      typeof id !== "string" ||
      !id ||
      names.has(id) ||
      typeof modes !== "number" ||
      !Number.isInteger(modes) ||
      modes < 0 ||
      modes > 1198
    )
      throw new Error("Invalid FACE patch");
    names.add(id);
    const rows = ids(`${id}Ids`);
    if (
      rows.some((point) => point >= mean.length / 3 || point >= VERTICES + JOINTS) ||
      new Set(rows).size !== rows.length
    )
      throw new Error("Invalid FACE patch indices");
    if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite))
      throw new Error("Invalid FACE patch origin");
    return {
      id,
      modes,
      origin,
      ids: rows,
      weights: table(`${id}Weights`, Float32Array, rows.length),
      pca: table(`${id}Pca`, Int16Array, modes * rows.length * 3),
      quant: table(`${id}PcaScale`, Float32Array, modes),
    };
  });
  if (patches.reduce((sum, p) => sum + p.modes, 0) !== 1198)
    throw new Error("Invalid FACE mode count");
  if (!template) throw new Error("FACE requires a welded head template");
  checkFaceTemplate(template);
  const fit = table("fit", Float32Array, 12);
  const reliefIds = optional("reliefIds", Uint16Array);
  const reliefCount = typeof header.reliefCount === "number" ? header.reliefCount : 0;
  if (!Number.isInteger(reliefCount) || reliefCount < 0 || reliefCount > 153)
    throw new Error("Invalid FACE relief count");
  const relief = reliefIds
    ? {
        reliefIds,
        reliefCount,
        reliefBase: table("reliefBase", Float32Array, reliefIds.length * 3),
        reliefVariants: table("reliefVariants", Uint8Array, reliefCount * reliefIds.length * 3),
        reliefUnit: table("reliefUnit", Float32Array, reliefIds.length * 3),
        reliefMask: table("reliefMask", Float32Array, reliefIds.length),
        reliefIndex: table("reliefIndex", Uint16Array),
        reliefRow: table("reliefRow", Uint32Array, HEAD + 1),
      }
    : {};
  if (
    relief.reliefIndex &&
    relief.reliefRow &&
    (reliefIds?.some((id) => id >= HEAD) ||
      relief.reliefIndex.some((id) => id >= HEAD) ||
      relief.reliefRow.some(
        (n, i) => n > relief.reliefIndex.length || (i > 0 && n < (relief.reliefRow[i - 1] ?? 0)),
      ))
  ) {
    throw new Error("Invalid FACE relief topology");
  }
  const mirror = table("mirror", Uint16Array, HEAD);
  if (mirror.some((id) => id >= HEAD)) throw new Error("Invalid FACE mirror index");
  const jointChannels = table("jointChannels", Uint16Array);
  const psdRows = table("psdRows", Uint16Array);
  const rig = {
    jointChannels,
    psdRows,
    bindLocal: table("bindLocal", Float32Array, JOINTS * 9),
    bindRot: table("bindRot", Float32Array, JOINTS * 9),
    jointControlOffsets: table("jointControlOffsets", Uint32Array),
    jointValues: table("jointValues", Float32Array, jointChannels.length),
    psdCols: table("psdCols", Uint16Array, psdRows.length),
    psdValues: table("psdValues", Float32Array, psdRows.length),
  };
  if (
    jointChannels.some((id) => id >= JOINTS * 9) ||
    psdRows.some((id) => id < 263 || id >= 826) ||
    rig.psdCols.some((id) => id >= 826) ||
    rig.jointControlOffsets.length < 809 ||
    rig.jointControlOffsets.some(
      (n, i) => n > jointChannels.length || n < (rig.jointControlOffsets[i - 1] ?? 0),
    ) ||
    parents.some((parent, i) => i > 0 && (parent < 0 || parent >= i))
  )
    throw new Error("Invalid FACE expression rig");
  const stripCounts =
    tables.get("stripCounts") instanceof Uint16Array
      ? table("stripCounts", Uint16Array)
      : optional("stripCounts", Uint8Array);
  const strips = optional("strips", Uint16Array);
  const rootOffsets =
    tables.get("rootOffsets") instanceof Uint32Array
      ? table("rootOffsets", Uint32Array)
      : optional("rootOffsets", Uint16Array);
  const rootIds = optional("rootIds", Uint16Array);
  if (stripCounts || strips || rootOffsets || rootIds) {
    if (
      !stripCounts ||
      !strips ||
      !rootOffsets ||
      !rootIds ||
      Array.from(stripCounts).reduce((sum, count) => sum + 2 * count, 0) !== strips.length ||
      strips.some((id) => id >= VERTICES - LIDS) ||
      rootIds.some((id) => id >= HEAD) ||
      rootOffsets.length !== stripCounts.length + 1 ||
      rootOffsets[0] !== 0 ||
      rootOffsets[rootOffsets.length - 1] !== rootIds.length ||
      rootOffsets.some((offset, i) => i > 0 && offset <= headIndex(rootOffsets, i - 1))
    ) {
      throw new Error("Invalid FACE lash attachments");
    }
  }
  const lashModes = optional("lashModes", Float32Array);
  const lashModesScale = optional("lashModesScale", Float32Array);
  const assetLashes = optional("assetLashes", Float32Array);
  const lashSize = 3 * (VERTICES - LIDS);
  if (
    (assetLashes && assetLashes.length !== lashSize) ||
    ((lashModes || lashModesScale) &&
      (!lashModes || !lashModesScale || lashModes.length !== lashModesScale.length * lashSize))
  ) {
    throw new Error("Invalid FACE lash modes");
  }
  return {
    ...template,
    ...relief,
    rig,
    jointNames,
    mirror,
    fit: Float32Array.from(fit),
    native,
    mean,
    mask,
    skinOffsets,
    skinIds,
    parents,
    patches,
    raw: header.raw,
    bindOrigin: table("bindOrigin", Float32Array, JOINTS * 3),
    skinWeights: table("skinWeights", Float32Array, skinIds.length),
    stripCounts,
    strips,
    rootOffsets,
    rootIds,
    lashModes,
    lashModesScale,
    assetLashes,
  };
}
