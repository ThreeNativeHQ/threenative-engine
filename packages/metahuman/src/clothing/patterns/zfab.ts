/**
 * CLO3D / Marvelous Designer `.zfab` fabric property importer (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/wardrobe-zfab.js` (MIT): the `.zfab` container is a ZIP with a
 * variable-length preview prefix, read from its end record so a preview image containing `PK` bytes
 * cannot mislead it. Inside, a tagged CLO map stores parallel key-length, type and uint32 value-length
 * tables followed by tightly packed key/value pairs in little-endian order. Stiffness sliders map
 * logarithmically around each slider's neutral value; density converts from g/mm² to g/m².
 */
import { unzipSync } from "fflate";
import { MetaHumanAssetError } from "../../errors.js";

const decoder = new TextDecoder("utf-8", { fatal: true });
const view = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function schema(message: string, code: "TN_MH_SCHEMA" | "TN_MH_LENGTH" = "TN_MH_SCHEMA"): never {
  throw new MetaHumanAssetError(code, message);
}

function check(
  condition: unknown,
  message: string,
  code: "TN_MH_SCHEMA" | "TN_MH_LENGTH" = "TN_MH_SCHEMA",
): asserts condition {
  if (!condition) schema(message, code);
}

const number = (n: unknown): boolean =>
  typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1e9;
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** A .zfab nonlinear stiffness curve, stored as ascending `[lengthRatio, stiffnessRatio]` pairs. */
export type ZfabCurve = [number, number][];
/** One value in a normalized fabric record. */
export type ZfabValue = number | boolean | ZfabCurve;
/** The editable and saved values of one fabric. */
export interface IZfabFabric {
  readonly name: string;
  readonly values: Record<string, ZfabValue>;
}

/** Physical slider preview derived from the logarithmic stiffness curves. */
export interface IPhysicalPreview {
  weight: number;
  weft: number;
  warp: number;
  shear: number;
  bend: number;
  friction: number;
}

/** One garment region carrying its physical preview and optional imported fabric record. */
export interface IZfabRegion {
  physical: IPhysicalPreview;
  zfab?: IZfabFabric;
}

/** A pattern-bearing garment item that can receive a `.zfab` fabric. */
export interface IZfabItem {
  pattern?: unknown;
  regions: Record<string, IZfabRegion>;
}

const curves = [
  "listNonlinearSuK",
  "listNonlinearSvK",
  "listNonlinearHK",
  "listNonlinearLeftShearK",
] as const;
const required = [
  "fSuK",
  "fSvK",
  "fHK",
  "fBuK",
  "fBvK",
  "fDensity",
  "fThickness",
  "fFriction",
] as const;

/** Decoded value of a CLO tagged-map field. */
export type CloField = number | boolean | Uint8Array;
/** One decoded CLO tagged map. */
export type CloMap = Map<string, CloField>;

/** Extract the single inner record with `suffix` from a zip container that may carry a preview prefix. */
export function extractRecord(bytes: Uint8Array, suffix: string): Uint8Array {
  // The ZIP has a variable-length preview prefix. Read the directory offset
  // from the end record rather than matching PK inside a preview image.
  check(
    bytes.byteLength >= 22 && bytes.byteLength <= 32e6,
    "Invalid container length.",
    "TN_MH_LENGTH",
  );
  const data = view(bytes);
  let end = bytes.byteLength - 22;
  const lower = Math.max(0, end - 65535);
  while (
    end >= lower &&
    (data.getUint32(end, true) !== 0x06054b50 ||
      end + 22 + data.getUint16(end + 20, true) !== bytes.length)
  )
    end -= 1;
  check(
    end >= lower && data.getUint16(end + 10, true) <= 1024,
    "Invalid zip end record.",
    end >= lower ? "TN_MH_SCHEMA" : "TN_MH_LENGTH",
  );
  const start = end - data.getUint32(end + 12, true) - data.getUint32(end + 16, true);
  check(start >= 0 && data.getUint32(start, true) === 0x04034b50, "Invalid zip local header.");
  let name: string | undefined;
  const records = unzipSync(bytes.subarray(start), {
    filter(entry) {
      if (!entry.name.toLowerCase().endsWith(suffix)) return false;
      check(
        !name && entry.originalSize > 0 && entry.originalSize <= (suffix === ".blo" ? 16e6 : 2e6),
        "Invalid inner record.",
      );
      name = entry.name;
      return true;
    },
  });
  check(name !== undefined && Object.hasOwn(records, name), "Missing inner record.");
  return records[name as string] as Uint8Array;
}

/** Decode one tagged CLO map. */
export function fields(bytes: Uint8Array): CloMap {
  check(bytes.byteLength >= 1, "Truncated field table.", "TN_MH_LENGTH");
  const n = bytes[0] as number;
  const data = view(bytes);
  const result: CloMap = new Map();
  let at = 1 + 6 * n;
  check(at <= bytes.length, "Truncated field table.", "TN_MH_LENGTH");
  for (let i = 0; i < n; i += 1) {
    const keySize = bytes[1 + i] as number;
    const type = bytes[1 + n + i] as number;
    const length = data.getUint32(1 + 2 * n + 4 * i, true);
    check(
      keySize !== 0 && at + keySize + length <= bytes.length,
      "Truncated field value.",
      "TN_MH_LENGTH",
    );
    let name: string;
    try {
      name = decoder.decode(bytes.subarray(at, at + keySize));
    } catch {
      schema("Invalid field name encoding.");
    }
    at += keySize;
    check(!result.has(name), "Duplicate field name.");
    const value = bytes.subarray(at, at + length);
    if (type === 6 && length === 4) result.set(name, data.getFloat32(at, true));
    else if ((type === 4 || type === 5) && length === 4) result.set(name, data.getInt32(at, true));
    else if (type === 1 && length === 1) result.set(name, Boolean(bytes[at]));
    else result.set(name, value);
    at += length;
  }
  check(at === bytes.length, "Trailing bytes after field table.");
  return result;
}

/** Decode a list of tagged maps. */
export function fieldList(bytes: Uint8Array, max = 256): CloMap[] {
  check(bytes.byteLength >= 4, "Truncated field list.", "TN_MH_LENGTH");
  const data = view(bytes);
  const n = data.getUint32(0, true);
  if (!n) {
    check(bytes.length === 4, "Invalid empty field list.");
    return [];
  }
  let at = 5 + 4 * n;
  check(n <= max && at < bytes.length && bytes[4] === 22, "Invalid field list header.");
  const points: CloMap[] = [];
  for (let i = 0; i < n; i += 1) {
    const end = at + data.getUint32(5 + 4 * i, true);
    check(end <= bytes.length, "Truncated field list entry.", "TN_MH_LENGTH");
    points.push(fields(bytes.subarray(at, end)));
    at = end;
  }
  check(at === bytes.length, "Trailing bytes after field list.");
  return points;
}

/** Keep the original numerical mapPhysical values apart from the editable preview sliders. */
export function normalizeZfab(input: unknown): IZfabFabric {
  const source = input as { name?: unknown; values?: unknown } | null | undefined;
  check(
    typeof source?.name === "string" && source.values && typeof source.values === "object",
    "Invalid fabric record.",
  );
  const values: Record<string, ZfabValue> = {};
  for (const [key, value] of Object.entries(source.values as Record<string, unknown>)) {
    if ((curves as readonly string[]).includes(key)) {
      check(Array.isArray(value) && value.length <= 256, "Invalid stiffness curve.");
      const points: ZfabCurve = [];
      for (const [i, point] of (value as unknown[]).entries()) {
        check(
          Array.isArray(point) &&
            point.length === 2 &&
            point.every(number) &&
            (point[0] as number) > 0 &&
            (point[1] as number) >= 0 &&
            (!i ||
              Math.fround(point[0] as number) >
                Math.fround((value as [number, number][])[i - 1]?.[0] as number)),
          "Invalid stiffness curve point.",
        );
        points.push([point[0] as number, point[1] as number]);
      }
      values[key] = points;
    } else if (/^(?:f|b|en)[A-Za-z0-9_]{1,63}$/.test(key)) {
      check(number(value) || typeof value === "boolean", "Invalid fabric value.");
      values[key] = value as number | boolean;
    }
  }
  check(Object.keys(values).length <= 128, "Too many fabric values.");
  check(
    required.every((key) => number(values[key]) && (values[key] as number) >= 0),
    "Missing required fabric property.",
  );
  return { name: source.name.trim().slice(0, 96) || "Imported fabric", values };
}

/** Decode one inner `.fab` record's physical properties into a normalized fabric. */
export function physicalRecord(file: CloMap): IZfabFabric {
  const raw = fields(file.get("mapPhysical") as Uint8Array);
  const nameBytes = (file.get("qsFabricNameUTF8") ?? raw.get("qsPhysicalPropertyNameUTF8")) as
    | Uint8Array
    | undefined;
  check(nameBytes instanceof Uint8Array, "Missing fabric name.");
  let name: string;
  try {
    name = decoder.decode(nameBytes);
  } catch {
    schema("Invalid fabric name encoding.");
  }
  const values: Record<string, ZfabValue> = {};
  for (const [key, value] of raw) {
    if (typeof value === "number" || typeof value === "boolean") values[key] = value;
    if ((curves as readonly string[]).includes(key))
      values[key] = fieldList(value as Uint8Array).map((sample) => [
        sample.get("fLengthRatio") as number,
        sample.get("fStiffnessRatio") as number,
      ]);
  }
  return normalizeZfab({ name, values });
}

/** Read a `.zfab` fabric's physical properties; malformed buffers fail with `MetaHumanAssetError`. */
export function readZfab(input: Uint8Array | ArrayBuffer): IZfabFabric {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  try {
    return physicalRecord(fields(extractRecord(bytes, ".fab")));
  } catch (error) {
    if (error instanceof MetaHumanAssetError) throw error;
    schema(
      `Cannot read the physical properties. Choose a supported .zfab fabric. ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

// Map stiffness logarithmically around each slider's neutral value.
// Convert density from g/mm² to g/m². Fabric thickness and collision
// clearance are independent. Preserve separation, damping and self-collision.
/** Derive the editable slider preview from a fabric's logarithmic stiffness and density values. */
export function physicalPreview({ values: v }: IZfabFabric): IPhysicalPreview {
  const stiffness = (key: string, base: number, neutral: number, scale = 1000): number => {
    const k = v[key];
    if (typeof k !== "number") return neutral;
    return clamp(Math.round(neutral + (100 * Math.log(k / base)) / Math.log(scale)), 0, 100);
  };
  const density = typeof v.fDensity === "number" ? v.fDensity : 0;
  const friction = typeof v.fFriction === "number" ? v.fFriction : 0;
  const bu = typeof v.fBuK === "number" ? v.fBuK : 0;
  const bv = typeof v.fBvK === "number" ? v.fBvK : 0;
  const bendK = (bu + bv) / 2;
  const bend =
    bendK > 0 ? clamp(Math.round(25 + (100 * Math.log(bendK / 2000)) / Math.log(1e5)), 0, 100) : 0;
  return {
    weight: clamp(Math.round(density * 1e6), 10, 1200),
    weft: stiffness("fSuK", 100000, 75),
    warp: stiffness("fSvK", 100000, 85),
    shear: stiffness("fHK", 10000, 35),
    bend,
    friction: clamp(Math.round(friction * 100), 0, 100),
  };
}

/** Apply a `.zfab` fabric to one garment region (or every region when `key` is "whole"). */
export function applyZfab<T extends IZfabItem>(
  item: T,
  key: string,
  bytes: Uint8Array | ArrayBuffer,
): IZfabRegion {
  if (!item.pattern || !Object.hasOwn(item.regions, key))
    throw new Error("Select a pattern or panel to load a fabric.");
  const source = readZfab(bytes);
  const preview = physicalPreview(source);
  for (const region of key === "whole"
    ? Object.values(item.regions)
    : [item.regions[key] as IZfabRegion]) {
    region.zfab = structuredClone(source);
    Object.assign(region.physical, preview);
  }
  return item.regions[key] as IZfabRegion;
}
