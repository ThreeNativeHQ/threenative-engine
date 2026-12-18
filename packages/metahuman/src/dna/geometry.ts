/**
 * DNA 2.5 geometry layers: TBN lower-LOD transfer, polygon normals, skin reduction and the
 * shared mesh-part reader/writer used by both body and face DNA.
 */
import { Reader, Writer, equalBytes, requireDNA } from "./format.js";

export interface IDnaSkin {
  readonly offsets: Uint32Array;
  readonly jointIds: Uint16Array;
  readonly weights: Float32Array;
  readonly maxInfluences?: number;
}

export interface IDnaGeometryMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly skin: IDnaSkin;
}

export interface IDnaPartData extends IDnaGeometryMesh {
  readonly name: string;
  readonly uv: Uint8Array;
  readonly topology: Uint8Array;
}

export interface IDnaLodTransfer {
  readonly ids: Uint32Array;
  readonly w: Float32Array;
  readonly delta: Float32Array;
  readonly seam?: Int32Array;
}

export type DnaJointRules = readonly (readonly (readonly [number, number])[])[];
export type DnaBodyVariant = "combined" | "body";

export interface IDnaBodyArchive {
  readonly counts: readonly [number, number, number, number];
  readonly limits: readonly [number, number, number, number];
  readonly faces: readonly [Int32Array, Int32Array, Int32Array, Int32Array];
  readonly transfers: readonly [null, IDnaLodTransfer, IDnaLodTransfer, IDnaLodTransfer];
  readonly jointRules: readonly [DnaJointRules, DnaJointRules, DnaJointRules];
  readonly bodyIndex: readonly [Uint32Array, Uint32Array, Uint32Array, Uint32Array];
  readonly uv: Readonly<
    Record<DnaBodyVariant, readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array]>
  >;
  readonly topology: Readonly<
    Record<DnaBodyVariant, readonly [Uint8Array, Uint8Array, Uint8Array, Uint8Array]>
  >;
}

export interface IDnaGeometryWriteInput {
  /** Welded neutral positions in centimetres (DNA units). */
  readonly restPositions: Float32Array;
  readonly skin: IDnaSkin;
  readonly parents: ArrayLike<number>;
}

/**
 * A lower-LOD point has a barycentric anchor and a displacement in the tangent / bitangent /
 * normal frame of that exact LOD-0 driver triangle.
 */
export function transferLod(lattice: IDnaLodTransfer, p: Float32Array): Float32Array {
  const { ids, w, delta } = lattice;
  requireDNA(
    w.length === ids.length && delta.length === ids.length && ids.length % 3 === 0,
    "Invalid LOD transfer lattice.",
  );
  const out = new Float32Array(ids.length);
  for (let k = 0; k < ids.length; k += 3) {
    const a = 3 * (ids[k] as number);
    const b = 3 * (ids[k + 1] as number);
    const c = 3 * (ids[k + 2] as number);
    let tx = (p[b] as number) - (p[a] as number);
    let ty = (p[b + 1] as number) - (p[a + 1] as number);
    let tz = (p[b + 2] as number) - (p[a + 2] as number);
    const vx = (p[c] as number) - (p[a] as number);
    const vy = (p[c + 1] as number) - (p[a + 1] as number);
    const vz = (p[c + 2] as number) - (p[a + 2] as number);
    let nx = ty * vz - tz * vy;
    let ny = tz * vx - tx * vz;
    let nz = tx * vy - ty * vx;
    const length = Math.hypot(tx, ty, tz);
    const area = Math.hypot(nx, ny, nz);
    requireDNA(length > 1e-10 && area > 1e-12, "A driver triangle collapsed on the neutral mesh.");
    tx /= length;
    ty /= length;
    tz /= length;
    nx /= area;
    ny /= area;
    nz /= area;
    const u = w[k] as number;
    const v = w[k + 1] as number;
    const s = w[k + 2] as number;
    const x = delta[k] as number;
    const y = delta[k + 1] as number;
    const z = delta[k + 2] as number;
    out[k] =
      (p[a] as number) * u +
      (p[b] as number) * v +
      (p[c] as number) * s +
      tx * x +
      (ny * tz - nz * ty) * y +
      nx * z;
    out[k + 1] =
      (p[a + 1] as number) * u +
      (p[b + 1] as number) * v +
      (p[c + 1] as number) * s +
      ty * x +
      (nz * tx - nx * tz) * y +
      ny * z;
    out[k + 2] =
      (p[a + 2] as number) * u +
      (p[b + 2] as number) * v +
      (p[c + 2] as number) * s +
      tz * x +
      (nx * ty - ny * tx) * y +
      nz * z;
  }
  return out;
}

export function transfer(
  archive: Pick<IDnaBodyArchive, "transfers">,
  lod: number,
  p: Float32Array,
): Float32Array {
  requireDNA(lod >= 1 && lod <= 3, "This detail level has no transfer lattice.");
  const lattice = archive.transfers[lod] as IDnaLodTransfer;
  return transferLod(lattice, p);
}

/** Accumulate polygon area normals before any headless body index slicing. */
export function polygonNormals(p: Float32Array, faces: Int32Array): Float32Array {
  requireDNA(faces.length % 4 === 0, "Invalid polygon face layout.");
  const out = new Float32Array(p.length);
  for (let k = 0; k < faces.length; k += 4) {
    const i = (faces[k] as number) * 3;
    const j = (faces[k + 1] as number) * 3;
    const h = (faces[k + 2] as number) * 3;
    const end = (faces[k + 3] as number) < 0 ? 3 : 4;
    const l = end === 3 ? h : (faces[k + 3] as number) * 3;
    const ax = (p[h] as number) - (p[i] as number);
    const ay = (p[h + 1] as number) - (p[i + 1] as number);
    const az = (p[h + 2] as number) - (p[i + 2] as number);
    const bx = (p[l] as number) - (p[j] as number);
    const by = (p[l + 1] as number) - (p[j + 1] as number);
    const bz = (p[l + 2] as number) - (p[j + 2] as number);
    const x = ay * bz - az * by;
    const y = az * bx - ax * bz;
    const z = ax * by - ay * bx;
    for (let q = 0; q < end; q += 1) {
      const a = (faces[k + q] as number) * 3;
      out[a] = (out[a] as number) + x;
      out[a + 1] = (out[a + 1] as number) + y;
      out[a + 2] = (out[a + 2] as number) + z;
    }
  }
  for (let i = 0; i < out.length; i += 3) {
    const len = Math.hypot(out[i] as number, out[i + 1] as number, out[i + 2] as number);
    requireDNA(len > 1e-11, "A neutral body vertex has no usable area normal.");
    out[i] = (out[i] as number) / len;
    out[i + 1] = (out[i + 1] as number) / len;
    out[i + 2] = (out[i + 2] as number) / len;
  }
  return out;
}

export function checkSkin(skin: IDnaSkin | null | undefined, n: number): void {
  if (skin === null || skin === undefined) {
    requireDNA(false, "Expected the complete welded body skin.");
  }
  const { offsets, jointIds, weights } = skin;
  requireDNA(
    offsets.length === n + 1 &&
      offsets[0] === 0 &&
      offsets[n] === weights.length &&
      jointIds.length === weights.length &&
      weights.length <= 12 * n,
    "Expected the complete welded body skin.",
  );
  for (let v = 0; v < n; v += 1) {
    const first = offsets[v] as number;
    const end = offsets[v + 1] as number;
    requireDNA(end > first && end - first <= 12, "Invalid influence count.");
    let total = 0;
    for (let k = first; k < end; k += 1) {
      requireDNA(
        Number.isInteger(jointIds[k]) &&
          (jointIds[k] as number) >= 0 &&
          (jointIds[k] as number) < 342 &&
          (weights[k] as number) >= 0 &&
          (weights[k] as number) <= 1.001,
        "Invalid bone index or weight.",
      );
      total += weights[k] as number;
    }
    requireDNA(Math.abs(total - 1) < 0.001, "Body weights must sum to one.");
  }
}

export function reduceSkin(
  archive: Pick<IDnaBodyArchive, "transfers" | "jointRules" | "limits">,
  lod: number,
  skin: IDnaSkin,
  parents: ArrayLike<number>,
): IDnaSkin {
  requireDNA(lod >= 1 && lod <= 3, "Cannot reduce the welded LOD 0 skin.");
  const lattice = archive.transfers[lod] as IDnaLodTransfer;
  const ids = lattice.ids;
  const w = lattice.w;
  const rules = archive.jointRules[lod - 1] as DnaJointRules;
  const n = ids.length / 3;
  const limit = archive.limits[lod] as number;
  const offsets = new Uint32Array(n + 1);
  const weights = new Float32Array(n * limit);
  const jointIds = new Uint16Array(n * limit);
  const local = new Float64Array(342);
  const active: number[] = [];
  const snap = lattice.seam ?? new Int32Array(0);
  requireDNA(snap.length % 2 === 0, "Invalid seam mapping.");
  const match = new Int32Array(n).fill(-1);
  for (let j = 0; j < snap.length; j += 2) {
    const source = snap[j] as number;
    const target = snap[j + 1] as number;
    requireDNA(
      source >= 0 && source < n && target >= 0 && target < skin.offsets.length - 1,
      "Invalid seam mapping.",
    );
    match[source] = target;
  }
  let cursor = 0;
  for (let i = 0; i < n; i += 1) {
    const locked = (match[i] as number) >= 0;
    const endA = i * 3 + (locked ? 1 : 3);
    for (let a = i * 3; a < endA; a += 1) {
      const id = locked ? (match[i] as number) : (ids[a] as number);
      const scale = locked ? 1 : (w[a] as number);
      if (scale <= 0) continue;
      for (let j = skin.offsets[id] as number; j < (skin.offsets[id + 1] as number); j += 1) {
        const value = scale * (skin.weights[j] as number);
        if (!value) continue;
        let src = skin.jointIds[j] as number;
        while (src > 0 && (rules[src] as readonly (readonly [number, number])[]).length === 0)
          src = parents[src] as number;
        const targets = rules[src] as readonly (readonly [number, number])[];
        for (const [joint, ratio] of targets) {
          if (ratio <= 0) continue;
          if (!local[joint]) active.push(joint);
          local[joint] = (local[joint] as number) + value * ratio;
        }
      }
    }
    active.sort((a, b) => (local[b] as number) - (local[a] as number) || a - b);
    let sum = 0;
    for (let j = 0; j < active.length && j < limit; j += 1) {
      const joint = active[j] as number;
      const value = local[joint] as number;
      if (j && value < 0.0001) break;
      sum += value;
      weights[cursor] = value;
      jointIds[cursor] = joint;
      cursor += 1;
    }
    requireDNA(sum > 0, "A lower LOD lost its joint influences.");
    for (let j = offsets[i] as number; j < cursor; j += 1)
      weights[j] = (weights[j] as number) / sum;
    offsets[i + 1] = cursor;
    for (const joint of active) local[joint] = 0;
    active.length = 0;
  }
  return {
    offsets,
    weights: weights.subarray(0, cursor),
    jointIds: jointIds.subarray(0, cursor),
  };
}

function writeSkin(
  w: Writer,
  skin: IDnaSkin,
  ids: ArrayLike<number> | null | undefined,
  n: number,
  limit: number,
): void {
  const { offsets, jointIds, weights } = skin;
  w.u16(limit);
  w.u32(n);
  for (let i = 0; i < n; i += 1) {
    const vertex = ids ? (ids[i] as number) : i;
    const start = offsets[vertex] as number;
    const end = offsets[vertex + 1] as number;
    w.u32(end - start);
    for (let j = start; j < end; j += 1) w.float(weights[j] as number);
    w.u32(end - start);
    for (let j = start; j < end; j += 1) w.u16(jointIds[j] as number);
  }
}

export function writeGeometry(
  input: IDnaGeometryWriteInput,
  archive: IDnaBodyArchive,
  variant: DnaBodyVariant,
): Uint8Array {
  const w = new Writer();
  const welded = archive.counts[0] as number;
  requireDNA(
    input.restPositions.length === 3 * welded,
    "Expected 54,412 welded neutral positions.",
  );
  const rest = Float32Array.from(input.restPositions);
  requireDNA(
    rest.every((v) => Math.abs(v) <= 1000),
    "Invalid neutral surface coordinates.",
  );
  checkSkin(input.skin, welded);
  w.u32(4);
  for (let lod = 0; lod < 4; lod += 1) {
    const ids =
      variant === "body" ? (archive.bodyIndex[lod] as Uint32Array<ArrayBufferLike>) : null;
    const pos = lod === 0 ? rest : transfer(archive, lod, rest);
    const normals = polygonNormals(pos, archive.faces[lod] as Int32Array<ArrayBufferLike>);
    const skin = lod === 0 ? input.skin : reduceSkin(archive, lod, input.skin, input.parents);
    const size = w.p;
    w.u32(0);
    w.xyz(pos, ids ?? undefined);
    w.raw(archive.uv[variant][lod] as Uint8Array<ArrayBufferLike>);
    w.xyz(normals, ids ?? undefined);
    w.raw(archive.topology[variant][lod] as Uint8Array<ArrayBufferLike>);
    writeSkin(w, skin, ids, ids ? ids.length : pos.length / 3, archive.limits[lod] as number);
    w.u32(0); // No facial blend shapes in either body archetype.
    w.view.setUint32(size, w.p - size - 4);
  }
  return w.result();
}

function readSkin(r: Reader, n: number, expected: number, fixed: boolean): IDnaSkin {
  const limit = r.u16();
  requireDNA(fixed || limit === expected, "Invalid skin maximum for this LOD.");
  r.expect(n, "skin vertex");
  const capacity = fixed
    ? Math.max(0, Math.floor((r.bytes.length - r.p - 8 * n - 4) / 6))
    : n * limit;
  const offsets = new Uint32Array(n + 1);
  const jointIds = new Uint16Array(capacity);
  const weights = new Float32Array(capacity);
  let cursor = 0;
  const seen = new Uint32Array(342);
  for (let i = 0; i < n; i += 1) {
    const count = r.u32();
    requireDNA(
      count > 0 && count <= (fixed ? 342 : limit) && cursor + count <= capacity,
      `Invalid influence count at vertex ${i}.`,
    );
    let sum = 0;
    for (let j = 0; j < count; j += 1) {
      const value = r.float(1.001);
      requireDNA(value >= (fixed ? -1e-6 : 0), "Negative skin influence.");
      weights[cursor + j] = value;
      sum += value;
    }
    // One vertex on the stock combined LOD 1 has total weight .99863946.
    requireDNA(
      Math.abs(sum - 1) < (limit === 12 ? 0.001 : 0.002),
      "Skin influences do not sum to one.",
    );
    r.expect(count, "skin joint");
    for (let j = 0; j < count; j += 1) {
      const joint = r.u16();
      requireDNA(joint < 342 && seen[joint] !== i + 1, "Unknown or duplicate skin joint.");
      seen[joint] = i + 1;
      jointIds[cursor] = joint;
      cursor += 1;
    }
    offsets[i + 1] = cursor;
  }
  return {
    offsets,
    jointIds: jointIds.subarray(0, cursor),
    weights: weights.subarray(0, cursor),
  };
}

export function readGeometry(
  data: Uint8Array,
  archive: Pick<IDnaBodyArchive, "counts" | "limits" | "uv" | "topology" | "bodyIndex">,
  variant: DnaBodyVariant,
  fixed = false,
): IDnaGeometryMesh[] {
  const r = new Reader(data);
  const meshes: IDnaGeometryMesh[] = [];
  r.expect(4, "LOD mesh");
  for (let lod = 0; lod < 4; lod += 1) {
    const part = new Reader(r.take(r.u32()));
    const count =
      variant === "body"
        ? (archive.bodyIndex[lod] as Uint32Array<ArrayBufferLike>).length
        : (archive.counts[lod] as number);
    const positions = part.xyz(count, 1000);
    const uv = archive.uv[variant][lod] as Uint8Array<ArrayBufferLike>;
    requireDNA(
      equalBytes(part.take(uv.length), uv) || fixed,
      `Unexpected UV layout at LOD ${lod}.`,
    );
    const normals = part.xyz(count, 1.01);
    const topology = archive.topology[variant][lod] as Uint8Array<ArrayBufferLike>;
    requireDNA(
      equalBytes(part.take(topology.length), topology) || fixed,
      `Unexpected face topology at LOD ${lod}.`,
    );
    const skin = readSkin(part, count, archive.limits[lod] as number, fixed);
    part.expect(0, "blend shape");
    part.done();
    meshes.push({ positions, normals, skin });
  }
  r.done();
  return meshes;
}

/** Encode a big-endian UV layer: u32 n, U floats, u32 n, V floats. */
export function encodeUvLayer(uv: Float32Array): Uint8Array {
  requireDNA(uv.length % 2 === 0, "UV data must be pairs.");
  const n = uv.length / 2;
  const w = new Writer();
  w.u32(n);
  for (let i = 0; i < n; i += 1) w.float(uv[2 * i] as number);
  w.u32(n);
  for (let i = 0; i < n; i += 1) w.float(uv[2 * i + 1] as number);
  return w.result();
}

export interface ITopologyLayerInput {
  readonly vertex: ArrayLike<number>;
  readonly texture: ArrayLike<number>;
  readonly direction: ArrayLike<number>;
  readonly polygons: readonly (readonly number[])[];
}

/** Encode a big-endian mesh topology layer shared by body and face DNA parts. */
export function encodeTopologyLayer(topology: ITopologyLayerInput): Uint8Array {
  const { vertex, texture, direction, polygons } = topology;
  const size = vertex.length;
  requireDNA(texture.length === size && direction.length === size, "Index lists must match.");
  const w = new Writer();
  w.u32(size);
  for (let i = 0; i < size; i += 1) w.u32(vertex[i] as number);
  w.u32(size);
  for (let i = 0; i < size; i += 1) w.u32(texture[i] as number);
  w.u32(size);
  for (let i = 0; i < size; i += 1) w.u32(direction[i] as number);
  w.u32(polygons.length);
  for (const polygon of polygons) {
    const degree = polygon.length;
    requireDNA(degree === 3 || degree === 4, "Invalid polygon degree.");
    w.u32(degree);
    for (let j = 0; j < degree; j += 1) {
      const index = polygon[j] as number;
      requireDNA(index >= 0 && index < size, "Polygon index out of range.");
      w.u32(index);
    }
  }
  return w.result();
}

function partVectors(r: Reader, n: number, max: number): Float32Array {
  const out = new Float32Array(n * 3);
  for (let axis = 0; axis < 3; axis += 1) {
    if (axis) r.expect(n);
    for (let i = axis; i < out.length; i += 3) out[i] = r.float(max);
  }
  return out;
}

function partIndices(r: Reader, n: number, limit: number): Uint32Array {
  r.expect(n);
  const out = new Uint32Array(n);
  for (let j = 0; j < n; j += 1) {
    const value = r.u32();
    requireDNA(value < limit, "Vertex layout points outside the mesh.");
    out[j] = value;
  }
  return out;
}

/** Read one DNA mesh part, preserving the exact UV and topology layer bytes. */
export function readDnaPart(bytes: Uint8Array, name: string, jointCount: number): IDnaPartData {
  const r = new Reader(bytes);
  const points = r.u32();
  requireDNA(points > 0 && points <= 60000, "An array exceeds the expected assembly limits.");
  const positions = partVectors(r, points, 2000);

  const uvStart = r.p;
  const uvCount = r.u32();
  requireDNA(uvCount > 0 && uvCount <= 75000, "An array exceeds the expected assembly limits.");
  const uv = new Float32Array(uvCount * 2);
  for (let i = 0; i < uvCount; i += 1) uv[2 * i] = r.float();
  r.expect(uvCount);
  for (let i = 0; i < uvCount; i += 1) uv[2 * i + 1] = r.float();
  const uvBytes = bytes.slice(uvStart, r.p);

  const normalCount = r.u32();
  requireDNA(
    normalCount > 0 && normalCount <= 75000,
    "An array exceeds the expected assembly limits.",
  );
  const normals = partVectors(r, normalCount, 1.01);

  const topologyStart = r.p;
  const size = r.u32();
  requireDNA(size > 0 && size <= 80000, "An array exceeds the expected assembly limits.");
  r.p -= 4;
  partIndices(r, size, points);
  partIndices(r, size, uvCount);
  partIndices(r, size, normalCount);
  const polygons = r.u32();
  requireDNA(polygons <= 125000, "An array exceeds the expected assembly limits.");
  for (let i = 0; i < polygons; i += 1) {
    const degree = r.u32();
    const a = r.u32();
    const b = r.u32();
    const c = r.u32();
    requireDNA(
      (degree === 3 || degree === 4) && a < size && b < size && c < size,
      "Invalid triangle.",
    );
    if (degree === 4) {
      const d = r.u32();
      requireDNA(d < size, "Invalid quad.");
    }
  }
  const topologyBytes = bytes.slice(topologyStart, r.p);

  const limit = r.u16();
  requireDNA(limit >= 1 && limit <= 16, "Unexpected skin influence limit.");
  r.expect(points);
  const offsets = new Uint32Array(points + 1);
  const jointIds = new Uint16Array(points * limit);
  const weights = new Float32Array(points * limit);
  let next = 0;
  for (let i = 0; i < points; i += 1) {
    const used = r.u32();
    requireDNA(used > 0 && used <= limit, "Unexpected skin influence count.");
    let sum = 0;
    for (let j = next; j < next + used; j += 1) {
      weights[j] = r.float(1.01);
      requireDNA((weights[j] as number) >= 0, "Invalid skin weight.");
      sum += weights[j] as number;
    }
    requireDNA(Math.abs(sum - 1) < 0.002, "Invalid skin influence sum.");
    r.expect(used);
    for (let j = next; j < next + used; j += 1) {
      const joint = r.u16();
      requireDNA(joint < jointCount, "Invalid joint binding.");
      jointIds[j] = joint;
    }
    next += used;
    offsets[i + 1] = next;
  }
  r.expect(0);
  r.done();
  return {
    name,
    positions,
    normals,
    skin: {
      offsets,
      jointIds: jointIds.subarray(0, next),
      weights: weights.subarray(0, next),
      maxInfluences: limit,
    },
    uv: uvBytes,
    topology: topologyBytes,
  };
}

export interface IDnaSkinnedPart {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly skin: IDnaSkin;
  readonly uv: Uint8Array;
  readonly topology: Uint8Array;
}

/** Write one DNA mesh part in the assembly layout shared by body and face DNA. */
export function writeDnaPart(part: IDnaSkinnedPart): Uint8Array {
  const points = part.positions.length / 3;
  requireDNA(
    Number.isInteger(points) && points > 0 && points <= 60000,
    "Invalid mesh point count.",
  );
  const normalCount = part.normals.length / 3;
  requireDNA(
    Number.isInteger(normalCount) && normalCount > 0 && normalCount <= 75000,
    "Invalid mesh normal count.",
  );
  const { offsets, jointIds, weights } = part.skin;
  requireDNA(
    offsets.length === points + 1 &&
      offsets[0] === 0 &&
      offsets[points] === weights.length &&
      jointIds.length === weights.length,
    "Invalid part skin dimensions.",
  );
  let limit = 1;
  for (let i = 0; i < points; i += 1) {
    const count = (offsets[i + 1] as number) - (offsets[i] as number);
    requireDNA(count >= 1 && count <= 16, "Unexpected skin influence count.");
    limit = Math.max(limit, count);
  }
  const declaredLimit = part.skin.maxInfluences;
  if (declaredLimit !== undefined) {
    requireDNA(
      Number.isInteger(declaredLimit) && declaredLimit >= 1 && declaredLimit <= 16,
      "Unexpected skin influence limit.",
    );
    limit = Math.max(limit, declaredLimit);
  }
  const w = new Writer();
  w.xyz(part.positions);
  w.raw(part.uv);
  w.xyz(part.normals);
  w.raw(part.topology);
  w.u16(limit);
  w.u32(points);
  for (let i = 0; i < points; i += 1) {
    const start = offsets[i] as number;
    const end = offsets[i + 1] as number;
    w.u32(end - start);
    for (let j = start; j < end; j += 1) w.float(weights[j] as number);
    w.u32(end - start);
    for (let j = start; j < end; j += 1) w.u16(jointIds[j] as number);
  }
  w.u32(0);
  return w.result();
}
