import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { N, guides, hasLockIds, stride } from "./curves.js";
import { validFlowMap } from "./flow-map.js";
import { smooth } from "./math.js";
import type { IHairAsset, IHairFit, IHairRecipe, IStrandAsset } from "./types.js";

// HAI2 inserts signed per-curve lock IDs before the 16-bit links so the
// arrays stay 4-byte aligned even for odd strand counts. Keep HAI1 exact
// for legacy assets, whose bytes are used as content-addressed keys.
// Textured imports use HAI3. Append packed UVs and luminance after the
// regular curve payload. The 3 additional words describe dimensions and IDs.
// HAI4 adds one coverage byte per face. Bit 0 stores lock presence, bit 1
// enables the per-station taper on a solved scalp-supported groom.
export const HAI1 = 0x48414931;
export const HAI2 = 0x48414932;
export const HAI3 = 0x48414933;
export const HAI4 = 0x48414934;
// HAI5 contains portrait-local curves only. The header records samples per
// curve, guide count, follower count and the presence of signed lock labels.
// Follicle IDs are source metadata and may repeat. Only links index guides.
export const HAI5 = 0x48414935;
export const followers = 20000;
export const maxStrandFollowers = 20000;
export const maxGuides = guides;

function checkStrands(obj: { src: Float32Array; fibers: Float32Array; links: Uint16Array }): void {
  if (obj.links.some((id) => id >= guides)) throw new Error("Invalid hair guide reference.");
  // Apply the same metre bounds as resample() to directly authored curves.
  for (const paths of [obj.src, obj.fibers]) {
    for (let i = 0; i < paths.length; i += 1) {
      if (!(Math.abs(paths[i] ?? 0) <= 5)) throw new Error("Invalid curve coordinates.");
    }
  }
}

function strandSize(locked: boolean): number {
  return (
    20 +
    (guides * stride + followers * stride + followers + (locked ? guides + followers : 0)) * 4 +
    followers * 2
  );
}

export function encodeStrands(obj: IStrandAsset): ArrayBuffer {
  if (
    (obj as IHairAsset).positions !== undefined ||
    (obj as IHairAsset).indices !== undefined ||
    (obj as IHairAsset).flowMap !== undefined ||
    (obj as IHairAsset).widths !== undefined
  )
    throw new Error("A strand-only asset cannot contain a wig mesh, flow map or width samples.");
  const locked = hasLockIds(obj, guides, followers);
  if (!(obj.src instanceof Float32Array) || obj.src.length !== guides * stride)
    throw new Error("Invalid strand-only hair src.");
  if (!(obj.fibers instanceof Float32Array) || obj.fibers.length !== followers * stride)
    throw new Error("Invalid strand-only hair fibers.");
  if (!(obj.follicleIds instanceof Uint32Array) || obj.follicleIds.length !== followers)
    throw new Error("Invalid strand-only hair follicleIds.");
  if (!(obj.links instanceof Uint16Array) || obj.links.length !== followers)
    throw new Error("Invalid strand-only hair links.");
  if (locked) {
    if (!(obj.guideLockId instanceof Int32Array) || obj.guideLockId.length !== guides)
      throw new Error("Invalid strand-only hair guideLockId.");
    if (!(obj.renderLockId instanceof Int32Array) || obj.renderLockId.length !== followers)
      throw new Error("Invalid strand-only hair renderLockId.");
  }
  checkStrands(obj as { src: Float32Array; fibers: Float32Array; links: Uint16Array });
  const buf = new ArrayBuffer(strandSize(locked));
  new Uint32Array(buf, 0, 5).set([HAI5, N, guides, followers, Number(locked)]);
  let pos = 20;
  const putF32 = (value: Float32Array): void => {
    new Float32Array(buf, pos, value.length).set(value);
    pos += value.byteLength;
  };
  const putU32 = (value: Uint32Array): void => {
    new Uint32Array(buf, pos, value.length).set(value);
    pos += value.byteLength;
  };
  const putI32 = (value: Int32Array): void => {
    new Int32Array(buf, pos, value.length).set(value);
    pos += value.byteLength;
  };
  putF32(obj.src);
  putF32(obj.fibers);
  putU32(obj.follicleIds);
  if (locked) {
    putI32(obj.guideLockId as Int32Array);
    putI32(obj.renderLockId as Int32Array);
  }
  const links = new Uint16Array(buf, pos, obj.links.length);
  links.set(obj.links);
  return buf;
}

export function decodeStrands(buf: ArrayBuffer): IStrandAsset {
  if (buf.byteLength < 20) throw new Error("Invalid strand-only hair file.");
  const [magic, samples, n, m, flag] = new Uint32Array(buf, 0, 5);
  const locked = flag === 1;
  if (
    magic !== HAI5 ||
    samples !== N ||
    n !== guides ||
    m !== followers ||
    (flag !== 0 && flag !== 1) ||
    buf.byteLength !== strandSize(locked)
  )
    throw new Error("Invalid strand-only hair file.");
  const obj: IStrandAsset = { strandOnly: true };
  let pos = 20;
  const readF32 = (count: number): Float32Array => {
    const a = new Float32Array(buf, pos, count);
    pos += a.byteLength;
    return a;
  };
  const readU32 = (count: number): Uint32Array => {
    const a = new Uint32Array(buf, pos, count);
    pos += a.byteLength;
    return a;
  };
  const readI32 = (count: number): Int32Array => {
    const a = new Int32Array(buf, pos, count);
    pos += a.byteLength;
    return a;
  };
  obj.src = readF32(guides * stride);
  obj.fibers = readF32(followers * stride);
  obj.follicleIds = readU32(followers);
  if (locked) {
    obj.guideLockId = readI32(guides);
    obj.renderLockId = readI32(followers);
  }
  const links = new Uint16Array(buf, pos, followers);
  obj.links = links;
  checkStrands(obj as { src: Float32Array; fibers: Float32Array; links: Uint16Array });
  return obj;
}

// Pair the decoded geometry with the recipe before installing either one.
export function validateGroomAsset(g: IHairRecipe, asset: IHairAsset | undefined): void {
  if (
    (g.cut === "custom") !== Boolean(asset) ||
    Boolean(g.strandOnly) !== Boolean(asset?.strandOnly) ||
    (g.strandOnly && g.pending)
  )
    throw new Error("The hairstyle and its source asset do not match.");
  if (asset && !g.pending && !asset.src) throw new Error("The hairstyle has no solved strands.");
  // Older solved meshes can contain fewer guides than the recipe limit.
  if (asset?.src && asset.src.length < guides * stride) {
    const count = asset.src.length / stride;
    const missing = (id: number): boolean => id >= count;
    if (
      g.lockGroups?.some((group) => group.guides.some((id) => id >= count)) ||
      g.guideWidths?.some((v, i) => i >= count && v !== 100) ||
      g.edits?.some(
        (e) =>
          (e.op === "Shape" && (e.hits as [number, number[]][]).some((hit) => missing(hit[0]))) ||
          (e.op === "Refine" && e.locks?.some((row) => missing(row[0] as number))),
      )
    )
      throw new Error("The hairstyle references a missing hair guide.");
  }
}

function assetSize(v: number, f: number, n: number, m: number, locked: boolean): number {
  return 20 + (v + f + n + m * stride + (locked ? n / stride + m : 0)) * 4 + m * 2;
}

export function encodeAsset(obj: IHairAsset): ArrayBuffer {
  if (obj.strandOnly === true) return encodeStrands(obj);
  if (obj.strandOnly || obj.follicleIds !== undefined)
    throw new Error("Invalid strand-only hair asset.");
  if (!(obj.positions instanceof Float32Array) || !(obj.indices instanceof Uint32Array))
    throw new Error("Invalid wig file.");
  const n = obj.src?.length ?? 0;
  const m = obj.links?.length ?? 0;
  const locked = hasLockIds(obj, n / stride, m);
  if (
    n % stride ||
    n > guides * stride ||
    m > 20000 ||
    !m !== !n ||
    (obj.fibers?.length ?? 0) !== m * stride
  )
    throw new Error("Invalid hair curve counts.");
  const map = obj.flowMap;
  if (map && !validFlowMap(map, obj.indices.length)) throw new Error("Invalid hair flow map.");
  if (
    obj.widths !== undefined &&
    (!map?.coverage || !m || !(obj.widths instanceof Uint8Array) || obj.widths.length !== m * N)
  )
    throw new Error("Invalid hair width samples.");
  const extra = map
    ? 12 +
      map.uv.byteLength +
      map.gray.byteLength +
      (map.coverage?.length ?? 0) +
      (obj.widths?.length ?? 0)
    : 0;
  const buf = new ArrayBuffer(
    assetSize(obj.positions.length, obj.indices.length, n, m, locked) + extra,
  );
  const magic = map?.coverage ? HAI4 : map ? HAI3 : locked ? HAI2 : HAI1;
  new Uint32Array(buf, 0, 5).set([magic, obj.positions.length, obj.indices.length, n, m]);
  let pos = 20;
  if (map) {
    new Uint32Array(buf, pos, 3).set([
      map.width,
      map.height,
      Number(locked) + (obj.widths ? 2 : 0),
    ]);
    pos += 12;
  }
  const putF32 = (value: Float32Array): void => {
    new Float32Array(buf, pos, value.length).set(value);
    pos += value.byteLength;
  };
  const putU32 = (value: Uint32Array): void => {
    new Uint32Array(buf, pos, value.length).set(value);
    pos += value.byteLength;
  };
  const putI32 = (value: Int32Array): void => {
    new Int32Array(buf, pos, value.length).set(value);
    pos += value.byteLength;
  };
  const putU16 = (value: Uint16Array): void => {
    new Uint16Array(buf, pos, value.length).set(value);
    pos += value.byteLength;
  };
  const putU8 = (value: Uint8Array): void => {
    new Uint8Array(buf, pos, value.length).set(value);
    pos += value.byteLength;
  };
  putF32(obj.positions);
  putU32(obj.indices);
  if (n) {
    putF32(obj.src as Float32Array);
    putF32(obj.fibers as Float32Array);
    if (locked) {
      putI32(obj.guideLockId as Int32Array);
      putI32(obj.renderLockId as Int32Array);
    }
    putU16(obj.links as Uint16Array);
  }
  if (map) {
    putU16(map.uv);
    putU8(map.gray);
    if (magic === HAI4) putU8(map.coverage as Uint8Array);
  }
  if (obj.widths) putU8(obj.widths);
  return buf;
}

export function decodeAsset(bytes: ArrayBuffer | Uint8Array): IHairAsset {
  const buf =
    bytes instanceof ArrayBuffer
      ? bytes
      : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  if (buf.byteLength < 20) throw new Error("Invalid wig file.");
  const [magic, v, f, n, m] = new Uint32Array(buf, 0, 5);
  if (magic === HAI5) return decodeStrands(buf);
  const mapped = magic === HAI3 || magic === HAI4;
  if (mapped && buf.byteLength < 32) throw new Error("Invalid hair flow map.");
  const [width, height, flag] = mapped ? new Uint32Array(buf, 20, 3) : [0, 0, 0];
  if (
    mapped &&
    (!width ||
      !height ||
      (width as number) > 1024 ||
      (height as number) > 1024 ||
      (flag as number) > (magic === HAI4 ? 3 : 1) ||
      (!m && flag))
  )
    throw new Error("Invalid hair flow map.");
  const locked = magic === HAI2 || Boolean((flag as number) & 1);
  const extra = mapped
    ? 12 +
      (f as number) * 4 +
      (width as number) * (height as number) +
      (magic === HAI4 ? (f as number) / 3 + ((flag as number) & 2 ? N * (m as number) : 0) : 0)
    : 0;
  if (
    (magic !== HAI1 && !mapped && !locked) ||
    (locked && !n) ||
    !v ||
    !f ||
    (v as number) % 3 ||
    (f as number) % 3 ||
    (v as number) > 18e6 ||
    (f as number) > 6e6 ||
    (n as number) % stride ||
    (n as number) > guides * stride ||
    (m as number) > 20000 ||
    !m !== !n ||
    buf.byteLength !== assetSize(v as number, f as number, n as number, m as number, locked) + extra
  )
    throw new Error("Invalid wig file.");
  let pos = mapped ? 32 : 20;
  const readF32 = (count: number): Float32Array => {
    const a = new Float32Array(buf, pos, count);
    pos += a.byteLength;
    return a;
  };
  const readU32 = (count: number): Uint32Array => {
    const a = new Uint32Array(buf, pos, count);
    pos += a.byteLength;
    return a;
  };
  const readI32 = (count: number): Int32Array => {
    const a = new Int32Array(buf, pos, count);
    pos += a.byteLength;
    return a;
  };
  const readU16 = (count: number): Uint16Array => {
    const a = new Uint16Array(buf, pos, count);
    pos += a.byteLength;
    return a;
  };
  const readU8 = (count: number): Uint8Array => {
    const a = new Uint8Array(buf, pos, count);
    pos += a.byteLength;
    return a;
  };
  const obj: IHairAsset = {
    positions: readF32(v as number),
    indices: readU32(f as number),
  };
  if (n) {
    obj.src = readF32(n as number);
    obj.fibers = readF32((m as number) * stride);
    if (locked) {
      obj.guideLockId = readI32((n as number) / stride);
      obj.renderLockId = readI32(m as number);
    }
    obj.links = readU16(m as number);
  }
  if (mapped) {
    const map = {
      width: width as number,
      height: height as number,
      uv: readU16(2 * (f as number)),
      gray: readU8((width as number) * (height as number)),
    } as {
      width: number;
      height: number;
      uv: Uint16Array;
      gray: Uint8Array;
      coverage?: Uint8Array;
    };
    obj.flowMap = map;
  }
  if (magic === HAI4 && obj.flowMap) obj.flowMap.coverage = readU8((f as number) / 3);
  if ((flag as number) & 2) obj.widths = readU8((m as number) * N);
  if (
    (obj.indices ?? new Uint32Array(0)).some((i) => i >= (v as number) / 3) ||
    obj.links?.some((i) => i >= (n as number) / stride) ||
    [obj.positions, obj.src, obj.fibers].some((a) => a?.some((x) => !Number.isFinite(x)))
  )
    throw new Error("Corrupt hair geometry.");
  return obj;
}

export const fitDefaults = {
  scale: 100,
  height: 100,
  depth: 100,
  x: 0,
  y: 0,
  z: 0,
  pitch: 0,
  yaw: 0,
  parting: 0,
  follow: true,
  comb: false,
  bangs: false,
} as const;

export function fittedGeometry(
  data: { positions: Float32Array; indices: Uint32Array | Int32Array },
  s: Partial<IHairFit> = {},
): BufferGeometry {
  const fit = { ...fitDefaults, ...s } as Required<
    Pick<IHairFit, "scale" | "height" | "depth" | "x" | "y" | "z" | "pitch" | "yaw">
  > &
    IHairFit;
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(data.positions.slice(), 3));
  geo.setIndex(new BufferAttribute(data.indices, 1));
  geo.rotateX(((fit.pitch - (fit.up === "z" ? 90 : 0)) * Math.PI) / 180);
  geo.rotateY((fit.yaw * Math.PI) / 180);
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  if (!box) throw new Error("The wig needs three-dimensional volume.");
  const center = box.getCenter(new Vector3());
  const size = box.getSize(new Vector3());
  if (size.x < 1e-7 || size.y < 1e-7 || size.z < 1e-7)
    throw new Error("The wig needs three-dimensional volume.");
  const scale = (0.22 / size.x) * fit.scale * 0.01;
  geo.translate(-center.x, -box.max.y, -center.z);
  geo.scale(scale, scale * fit.height * 0.01, scale * fit.depth * 0.01);
  geo.translate(fit.x * 0.001, 1.737 + fit.y * 0.001, fit.z * 0.001);
  if (fit.hairline || fit.drape || fit.sweep) {
    // Work in head-local meters. Fade the two corrections before they meet
    // at the nape so adjusting the chest never drags the roots forward.
    const p = geo.attributes.position as BufferAttribute;
    const v = new Vector3();
    for (let i = 0; i < p.count; i += 1) {
      v.fromBufferAttribute(p, i);
      const below = 1.61 - v.y;
      const front = smooth(-0.028, 0.064, v.z);
      const lower = smooth(0.075, 0.36, below) * front;
      const angle =
        (((fit.hairline ?? 0) * Math.PI) / 180) *
        (1 - smooth(-0.05, 0.03, below)) *
        smooth(-0.07, 0.04, v.z);
      const radius = v.y - 1.61;
      v.y = 1.61 + radius * Math.cos(angle) - v.z * Math.sin(angle);
      v.z = radius * Math.sin(angle) + v.z * Math.cos(angle) + (fit.drape ?? 0) * 0.001 * lower;
      v.x += (fit.sweep ?? 0) * 0.001 * lower;
      p.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeBoundingBox();
  }
  geo.computeVertexNormals();
  return geo;
}
