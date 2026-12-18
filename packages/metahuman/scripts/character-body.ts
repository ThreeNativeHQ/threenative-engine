// Adapted from Humanoit character-body (MIT; see THIRD_PARTY_NOTICES.md).
import { createHash } from "node:crypto";
import { endianness } from "node:os";
import { gzipSync } from "fflate-staging";

interface IMetadata {
  joint_estimator: {
    jvR: number[];
    jvC: number[];
    jvV: number[];
    jjR: number[];
    jjC: number[];
    jjV: number[];
  };
  contours: { type: string; vertex: number[] }[];
  part_weights: Record<string, [number, number][]>;
  model_version: string;
  solve_hierarchy: unknown;
  keypoints: unknown;
}
// Read one publisher-pinned DNA 2.4 body. This is separate from the editor’s
// DNA 2.5 import for arbitrary user files. Validate the complete input before
// using any section lengths, vector counts or JSON in it.

class Layer {
  private offset = 0;
  constructor(private readonly data: Buffer) {}
  take(length: number) {
    const start = this.offset;
    this.offset += length;
    if (this.offset > this.data.length) throw Error("Body DNA section ended early.");
    return this.data.subarray(start, this.offset);
  }
  u16() {
    const n = this.data.readUInt16BE(this.offset);
    this.offset += 2;
    return n;
  }
  u32() {
    const n = this.data.readUInt32BE(this.offset);
    this.offset += 4;
    return n;
  }
  text() {
    return this.take(this.u32()).toString("utf8");
  }
  names() {
    return Array.from({ length: this.u32() }, () => this.text());
  }
  array<T extends Uint16Array | Uint32Array | Float32Array>(Type: {
    new (length: number): T;
    BYTES_PER_ELEMENT: number;
  }): T {
    const width = Type.BYTES_PER_ELEMENT;
    const n = this.u32();
    const bytes = this.take(n * width);
    const out = new Type(n);
    const little = Buffer.from(out.buffer);
    little.set(bytes);
    if (width === 4) little.swap32();
    else little.swap16();
    return out;
  }
  indices() {
    return this.array(Uint16Array);
  }
  vertexIds() {
    return this.array(Uint32Array);
  }
  floats() {
    return this.array(Float32Array);
  }
  xyz() {
    const x = this.floats();
    const y = this.floats();
    const z = this.floats();
    const points = new Float32Array(3 * x.length);
    for (let i = 0; i < x.length; i++) {
      points[i * 3] = x[i] as number;
      points[i * 3 + 1] = y[i] as number;
      points[i * 3 + 2] = z[i] as number;
    }
    return points;
  }
  skip(width: number) {
    this.take(width * this.u32());
  }
}

function readMetadata(r: Layer): IMetadata {
  r.text();
  r.take(6);
  for (let n = r.u32(); n > 0; n--) {
    if (r.text() === "pca_model") return JSON.parse(r.text());
    r.skip(1);
  }
  throw Error("Missing body model metadata.");
}

function definition(r: Layer) {
  // LOD lists for joints, shape channels, animated maps and meshes.
  for (let i = 0; i < 4; i++) {
    r.skip(2);
    for (let n = r.u32(); n > 0; n--) r.skip(2);
  }
  const gui = r.names();
  const rawNames = r.names();
  const jointNames = r.names();
  r.names();
  r.names();
  r.names();
  r.skip(2);
  r.skip(2);
  const parents = Int16Array.from(r.indices());
  parents[0] = -1;
  return {
    jointNames,
    rawNames,
    globalCount: gui.length - rawNames.length,
    parents,
    translation: r.xyz(),
    rotation: r.xyz(),
  };
}

function behavior(r: Layer, def: ReturnType<typeof definition>) {
  r.u16();
  const inputs = r.indices();
  const outputs = r.indices();
  r.skip(4);
  r.skip(4);
  const slopes = r.floats();
  r.skip(4);
  const controls = def.rawNames.length;
  const globalBasis = new Float32Array(controls * def.globalCount);
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i] as number;
    if (input >= controls) {
      const index = (outputs[i] as number) * def.globalCount + input - controls;
      globalBasis[index] = (globalBasis[index] as number) + (slopes[i] as number);
    }
  }
  r.skip(2);
  r.skip(2);
  r.skip(4);
  r.u16();
  r.u16();
  const groups = [];
  for (let n = r.u32(); n > 0; n--) {
    const levels = r.indices();
    const cols = r.indices();
    const rows = r.indices();
    const values = r.floats();
    groups.push({ cols, rows: rows.subarray(0, levels[0] as number), values });
    r.skip(2);
  }
  r.skip(2);
  const raw = r.indices();
  const channels = r.indices();
  const targetIds = new Map();
  for (let j = 0; j < raw.length; j++) targetIds.set(channels[j] as number, raw[j] as number);
  return { globalBasis, groups, targetIds };
}

function geometry(r: Layer) {
  r.u32();
  r.u32();
  const base = r.xyz();
  const u = r.floats();
  const v = r.floats();
  r.skip(4);
  r.skip(4);
  r.skip(4); // Normals are calculated in the editor.
  const positions = r.vertexIds();
  const texcoords = r.vertexIds();
  r.skip(4);
  const faces = new Uint32Array(4 * r.u32());
  for (let i = 0; i < faces.length; i += 4) {
    if (r.u32() !== 4) throw Error("Body DNA requires quads.");
    for (let j = i; j < i + 4; j++) faces[j] = r.u32();
  }
  const limit = r.u16();
  const vertexCount = r.u32();
  const ids = new Uint16Array(limit * vertexCount);
  const w = new Float32Array(ids.length);
  const offsets = new Uint32Array(vertexCount + 1);
  for (let i = 0, cursor = 0; i < vertexCount; i++) {
    const weights = r.floats();
    const joints = r.indices();
    const order = Array.from(weights.keys()).sort(
      (a, b) => (weights[b] as number) - (weights[a] as number),
    );
    for (const k of order) {
      ids[cursor] = joints[k] as number;
      w[cursor++] = weights[k] as number;
    }
    offsets[i + 1] = cursor;
  }
  const used = offsets[vertexCount] as number;
  const skin = { jointIds: ids.subarray(0, used), weights: w.subarray(0, used), offsets };
  const shapes = Array.from({ length: r.u32() }, () => ({
    delta: r.xyz(),
    vertices: r.vertexIds(),
    channel: r.u16(),
  }));
  return { base, u, v, positions, texcoords, faces, vertexCount, skin, shapes };
}

function decodeBody(bytes: Buffer) {
  // Only the pinned and hash-verified UE 5.9 DNA 2.4 body reaches this reader.
  const r = new Layer(bytes);
  const layers = new Map<string, Layer>();
  r.take(7);
  for (let i = r.u32(); i > 0; i--) {
    const name = r.take(4).toString("ascii");
    r.u32();
    const start = r.u32();
    layers.set(name, new Layer(bytes.subarray(start, start + r.u32())));
  }
  const desc = layers.get("desc");
  const defn = layers.get("defn");
  const bhvr = layers.get("bhvr");
  const geom = layers.get("geom");
  if (!desc || !defn || !bhvr || !geom) throw new Error("Missing UE body DNA layer");
  const meta = readMetadata(desc);
  const def = definition(defn);
  return { meta, ...def, ...behavior(bhvr, def), ...geometry(geom) };
}
type Body = ReturnType<typeof decodeBody>;

// Choose a non-folding diagonal first and avoid skinny triangles second.
// Match the model's float32 precision when comparing near-symmetric quads.
const f = Math.fround;
function norm(x: number, y: number, z: number) {
  return f(Math.sqrt(f(f(f(x * x) + f(y * y)) + f(z * z))));
}

function triangle(p: Float32Array, a: number, b: number, c: number) {
  const ax = f((p[b] as number) - (p[a] as number));
  const ay = f((p[b + 1] as number) - (p[a + 1] as number));
  const az = f((p[b + 2] as number) - (p[a + 2] as number));
  const bx = f((p[c] as number) - (p[b] as number));
  const by = f((p[c + 1] as number) - (p[b + 1] as number));
  const bz = f((p[c + 2] as number) - (p[b + 2] as number));
  const nx = f(f(ay * bz) - f(az * by));
  const ny = f(f(az * bx) - f(ax * bz));
  const nz = f(f(ax * by) - f(ay * bx));
  const ab = norm(ax, ay, az);
  const bc = norm(bx, by, bz);
  const ca = norm(
    f((p[a] as number) - (p[c] as number)),
    f((p[a + 1] as number) - (p[c + 1] as number)),
    f((p[a + 2] as number) - (p[c + 2] as number)),
  );
  const area = norm(nx, ny, nz);
  const ratio = area
    ? f(f(f(f(ab * bc) * ca) / area) / Math.min(ab, bc, ca))
    : Number.POSITIVE_INFINITY;
  return { nx, ny, nz, ratio };
}

function diagonal(p: Float32Array, a: number, b: number, c: number, d: number) {
  const u = triangle(p, a, b, c);
  const v = triangle(p, a, c, d);
  return {
    reversed: f(f(f(u.nx * v.nx) + f(u.ny * v.ny)) + f(u.nz * v.nz)) < 0,
    cost: Math.max(u.ratio, v.ratio),
  };
}

function surface({ base, faces, positions, texcoords, u, v }: Body) {
  // Weld seams by position and UV pair, preserving the editor's ordering.
  const keys = Uint32Array.from(positions, (id, i) => id * u.length + (texcoords[i] as number));
  const unique = Uint32Array.from(new Set(keys)).sort();
  const byKey = new Map<number, number>();
  const baseIndex = new Uint32Array(unique.length);
  const uv = new Float32Array(unique.length * 2);
  for (let i = 0; i < unique.length; i++) {
    const key = unique[i] as number;
    const tex = key % u.length;
    baseIndex[i] = (key - tex) / u.length;
    uv[i * 2] = u[tex] as number;
    uv[i * 2 + 1] = v[tex] as number;
    byKey.set(key, i);
  }
  const quads = Uint32Array.from(faces, (id) => byKey.get(keys[id] as number) as number);
  const flip = new Uint8Array(faces.length / 4);
  for (let i = 0; i < faces.length; i += 4) {
    const a = 3 * (positions[faces[i] as number] as number);
    const b = 3 * (positions[faces[i + 1] as number] as number);
    const c = 3 * (positions[faces[i + 2] as number] as number);
    const d = 3 * (positions[faces[i + 3] as number] as number);
    const ac = diagonal(base, a, b, c, d);
    const bd = diagonal(base, b, c, d, a);
    flip[i / 4] = Number(ac.reversed !== bd.reversed ? ac.reversed : ac.cost > bd.cost);
  }
  return { base, diagonal: flip, quads, baseIndex, uv };
}

function masks({ meta, vertexCount }: Body) {
  const regions = new Map<string, Float32Array>();
  for (const [key, points] of Object.entries(meta.part_weights)) {
    const name = key.replace(/_[lr]$/, "");
    if (!regions.has(name)) regions.set(name, new Float32Array(vertexCount));
    const values = regions.get(name) as Float32Array;
    for (const [i, w] of points) values[i] = (values[i] as number) + w;
  }
  const data = new Uint8ClampedArray(vertexCount * regions.size);
  let offset = 0;
  for (const values of regions.values()) {
    for (const value of values) data[offset++] = f(value * 255);
  }
  return { regionNames: Array.from(regions.keys()), masks: new Uint8Array(data.buffer) };
}

// Construct world transforms and the sparse vertex deformation basis in
// double precision, rounding once at the archive boundary. Use arithmetic
// for trig so the final bytes don't depend on the runtime's libm version.
// Half angles in this pinned model are in [-π/2, π/2]. At that bound
// 20 Taylor terms with 120 fractional bits suffice for binary64 results.
const scale = 1n << 120n;
function sincos(degrees: number): [number, number] {
  const x = BigInt(degrees * (Math.PI / 180) * Number(scale));
  const square = (-x * x) / scale;
  let s = x;
  let c = scale;
  let ds = x;
  let dc = scale;
  for (let i = 2n; i <= 40n; i += 2n) {
    ds = (ds * square) / (scale * i * (i + 1n));
    dc = (dc * square) / (scale * i * (i - 1n));
    s += ds;
    c += dc;
  }
  return [Number(s) / Number(scale), Number(c) / Number(scale)];
}

// Emulate the original fused multiply-add without intermediate rounding.
// These components are products of two fixed-point trigonometric values.
// Even a one-ulp change here can affect thousands of skin coefficients.
function fma(a: number, b: number, c: number) {
  const unit = 1n << 240n;
  const f = (x: number) => BigInt(x * Number(unit));
  return Number(f(a) * f(b) + f(c) * unit) / Number(unit * unit);
}

function rotation(euler: Float32Array, offset: number) {
  const [sx, cx] = sincos((euler[offset] as number) / 2);
  const [sy, cy] = sincos((euler[offset + 1] as number) / 2);
  const [sz, cz] = sincos((euler[offset + 2] as number) / 2);
  const x = cz * (cy * sx) - sz * (sy * cx);
  const y = cz * (sy * cx) + sz * (cy * sx);
  const z = fma(-cz, sy * sx, sz * (cy * cx));
  const w = fma(sz, sy * sx, cz * (cy * cx));
  return [
    x * x - y * y - z * z + w * w,
    2 * (x * y - w * z),
    2 * (x * z + w * y),
    2 * (x * y + w * z),
    -x * x + y * y - z * z + w * w,
    2 * (y * z - w * x),
    2 * (x * z - w * y),
    2 * (y * z + w * x),
    -x * x - y * y + z * z + w * w,
  ];
}

// Select the dominant component to avoid singularities near a half turn.
function orientation(m: number[]) {
  const trace = (m[0] as number) + (m[4] as number) + (m[8] as number);
  const q: number[] = [];
  if (trace >= Math.max(m[0] as number, m[4] as number, m[8] as number)) {
    q.push(
      (m[7] as number) - (m[5] as number),
      (m[2] as number) - (m[6] as number),
      (m[3] as number) - (m[1] as number),
      1 + trace,
    );
  } else {
    const i =
      (m[0] as number) >= (m[4] as number) && (m[0] as number) >= (m[8] as number)
        ? 0
        : (m[4] as number) >= (m[8] as number)
          ? 1
          : 2;
    const j = (i + 1) % 3;
    const k = (i + 2) % 3;
    q[i] = 1 + 2 * (m[4 * i] as number) - trace;
    q[j] = (m[i * 3 + j] as number) + (m[j * 3 + i] as number);
    q[k] = (m[i * 3 + k] as number) + (m[k * 3 + i] as number);
    q[3] = (m[k * 3 + j] as number) - (m[j * 3 + k] as number);
  }
  const length = Math.sqrt(
    (q[0] as number) ** 2 + (q[1] as number) ** 2 + (q[2] as number) ** 2 + (q[3] as number) ** 2,
  );
  return q.map((x) => x / length);
}

// Apply a 3×3 rotation on the left to three rows in a larger matrix.
function compose(
  m: number[],
  fields: Float64Array | number[],
  start: number,
  width: number,
  parent?: number,
) {
  for (let i = start; i < start + width; i++) {
    const x = fields[i] as number;
    const y = fields[i + width] as number;
    const z = fields[i + 2 * width] as number;
    for (let k = 0; k < 3; k++) {
      const v = i + k * width;
      const translation = parent === undefined ? 0 : (fields[parent + v - start] as number);
      fields[v] =
        translation +
        ((m[3 * k] as number) * x + (m[3 * k + 1] as number) * y + (m[3 * k + 2] as number) * z);
    }
  }
}

function skeleton({ parents, translation, rotation: angles, groups, rawNames, shapes }: Body) {
  const count = parents.length;
  const width = rawNames.length - shapes.length;
  const positions = Float64Array.from(translation);
  const axes: number[][] = [];
  const jointRotation = new Float32Array(count * 4);
  const basis = new Float64Array(count * 3 * width);
  for (const { cols, rows, values } of groups) {
    for (let i = 0; i < rows.length; i++) {
      const joint = Math.floor((rows[i] as number) / 9);
      const axis = (rows[i] as number) % 9;
      if (axis > 2) continue;
      for (let j = 0; j < cols.length; j++) {
        const col = (cols[j] as number) - shapes.length;
        if (col >= 0 && col < width) {
          const index = (3 * joint + axis) * width + col;
          basis[index] = (basis[index] as number) + (values[i * cols.length + j] as number);
        }
      }
    }
  }
  for (let i = 0; i < count; i++) {
    const parent = parents[i] as number;
    const m = rotation(angles, i * 3);
    if (parent >= 0) {
      const parentAxes = axes[parent];
      if (!parentAxes) throw new Error("Unexpected UE body hierarchy");
      compose(parentAxes, positions, i * 3, 1, parent * 3);
      compose(parentAxes, basis, i * 3 * width, width, parent * 3 * width);
      compose(parentAxes, m, 0, 3);
    }
    axes.push(m);
    jointRotation.set(orientation(m), 4 * i);
  }
  return { jointBase: Float32Array.from(positions), jointRotation, basis, width };
}

function deformations(
  { shapes, targetIds, skin, vertexCount }: Body,
  matrix: Float64Array,
  width: number,
) {
  // First count all nonzero contributions for each vertex. Morph channels
  // precede the weighted translation channels, so no global sort is needed.
  const counts = new Uint32Array(vertexCount);
  const row = new Float64Array(3 * width);
  const { jointIds, weights, offsets } = skin;
  for (const shape of shapes)
    for (const vertex of shape.vertices) counts[vertex] = (counts[vertex] as number) + 1;
  function visit(
    insert: (vertex: number, control: number, x: number, y: number, z: number) => void,
  ) {
    for (let v = 0; v < vertexCount; v++) {
      row.fill(0);
      for (let j = offsets[v] as number; j < (offsets[v + 1] as number); j++) {
        const start = (jointIds[j] as number) * row.length;
        const weight = weights[j] as number;
        for (let k = 0; k < row.length; k++)
          row[k] = (row[k] as number) + weight * (matrix[start + k] as number);
      }
      for (let col = 0; col < width; col++) {
        const x = row[col] as number;
        const y = row[col + width] as number;
        const z = row[col + 2 * width] as number;
        if (x || y || z) insert(v, shapes.length + col, x, y, z);
      }
    }
  }
  visit((v) => {
    counts[v] = (counts[v] as number) + 1;
  });
  const basisOffsets = new Uint32Array(vertexCount + 1);
  for (let v = 0; v < vertexCount; v++)
    basisOffsets[v + 1] = (basisOffsets[v] as number) + (counts[v] as number);
  const n = basisOffsets[vertexCount] as number;
  const basisIds = new Uint16Array(n);
  const basis = new Float32Array(3 * n);
  const next = basisOffsets.slice();
  function insert(v: number, col: number, x: number, y: number, z: number) {
    const p = next[v] as number;
    next[v] = p + 1;
    basisIds[p] = col;
    basis[3 * p] = x;
    basis[3 * p + 1] = y;
    basis[3 * p + 2] = z;
  }
  for (const { channel, vertices, delta } of shapes) {
    const col = targetIds.get(channel) as number;
    for (let i = 0; i < vertices.length; i++)
      insert(
        vertices[i] as number,
        col,
        delta[3 * i] as number,
        delta[3 * i + 1] as number,
        delta[3 * i + 2] as number,
      );
  }
  visit(insert);
  return { basisOffsets, basisIds, basis };
}

function rig(dna: Body) {
  const { jointBase, jointRotation, basis, width } = skeleton(dna);
  const { parents, globalBasis, skin } = dna;
  return {
    globalBasis,
    parents,
    jointBase,
    jointRotation,
    jointBasis: Float32Array.from(basis),
    ...skin,
    ...deformations(dna, basis, width),
  };
}

// FRMA v1. The header describes aligned little-endian typed array slices.
// Keep numeric formatting stable for existing projects and content digests.

function describeBody(
  { meta, base, rawNames, jointNames, shapes, vertexCount, globalCount }: Body,
  regionNames: string[],
) {
  const { jvR, jvC, jvV, jjR, jjC, jjV } = meta.joint_estimator;
  const surface = [];
  const dependent = new Map<number, [number, number][]>();
  for (let i = 0; i < jvR.length; i++)
    if ((jvV[i] as number) === 1) surface.push([jvR[i] as number, jvC[i] as number]);
  for (let i = 0; i < jjR.length; i++)
    if ((jjR[i] as number) !== (jjC[i] as number)) dependent.set(jjC[i] as number, []);
  for (let i = 0; i < jjR.length; i++)
    dependent.get(jjC[i] as number)?.push([jjR[i] as number, jjV[i] as number]);
  // Resolve axis endpoints left unspecified by the source measurements.
  const ends = [0, 0];
  for (let i = 1; i < vertexCount; i++) {
    if ((base[3 * i + 1] as number) < (base[3 * (ends[0] as number) + 1] as number)) ends[0] = i;
    if ((base[3 * i + 1] as number) > (base[3 * (ends[1] as number) + 1] as number)) ends[1] = i;
  }
  const contours = meta.contours.map((c) =>
    c.type === "Axis"
      ? { ...c, vertex: c.vertex.map((v, i) => (v < 0 ? (ends[i] as number) : v)) }
      : c,
  );
  return {
    version: 1,
    upstream: meta.model_version,
    vertexCount,
    boneCount: jointNames.length,
    rawNames,
    shapeCount: shapes.length,
    jointNames,
    globalCount,
    contours,
    hierarchy: meta.solve_hierarchy,
    keypoints: meta.keypoints,
    surface,
    dependent: [...dependent].sort(([a], [b]) => a - b),
    regionNames,
    arrays: {} as Record<string, [string, number, number]>,
  };
}

function json(value: unknown): string {
  // Legacy v1 writes 0 < |x| < 1e-4 as scientific notation with at least
  // two exponent digits. Do this only for numeric fields, never for strings.
  if (Array.isArray(value)) return `[${value.map(json).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .map(([key, v]) => `${JSON.stringify(key)}:${json(v)}`)
      .join(",")}}`;
  if (typeof value === "number" && value !== 0 && Math.abs(value) < 1e-4)
    return value.toExponential().replace(/e-(\d)$/, "e-0$1");
  const text = JSON.stringify(value);
  if (text === undefined) throw new Error("Missing body archive field");
  return text;
}

const codes = new Map<unknown, string>([
  [Uint8Array, "u1"],
  [Int16Array, "i2"],
  [Uint16Array, "u2"],
  [Uint32Array, "u4"],
  [Float32Array, "f4"],
]);
const align = (n: number) => (n + 3) & ~3;

function encodeBody(
  dna: Body,
  arrays: Record<string, Uint8Array | Int16Array | Uint16Array | Uint32Array | Float32Array>,
  regionNames: string[],
) {
  const header = describeBody(dna, regionNames);
  let size = 0;
  for (const [key, data] of Object.entries(arrays)) {
    size = align(size);
    const code = codes.get(data.constructor);
    if (!code) throw new Error("Unknown archive element type");
    header.arrays[key] = [code, size, data.length];
    size += data.byteLength;
  }
  const text = Buffer.from(json(header));
  const start = 8 + align(text.length);
  const out = Buffer.alloc(start + size);
  out.write("FRMA");
  out.writeUInt32LE(text.length, 4);
  out.set(text, 8);
  for (const [key, data] of Object.entries(arrays)) {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    out.set(bytes, start + (header.arrays[key] as [string, number, number])[1]);
  }
  // Compare the entire uncompressed payload with the previous development
  // converter, including every skeleton transform and all sparse weights.
  if (
    createHash("sha256").update(out).digest("hex") !==
    "9d026cf90e634d18f8049bb7becc7dd3bd1922589b3d2ce102c87bc150a79198"
  )
    throw Error("Body archive did not match the reference model.");
  return gzipSync(out, { level: 5, mtime: 0 });
}

export function stageBody(bytes: Buffer) {
  if (
    endianness() !== "LE" ||
    bytes.length !== 65123071 ||
    createHash("sha256").update(bytes).digest("hex") !==
      "a3e2041d6b3f283de63a81a0473788213cdf1074090c51e88dd7ba56c33e4803"
  ) {
    throw new Error("Expected the pinned UE 5.9 body DNA on a little-endian machine");
  }
  const dna = decodeBody(bytes);
  const mesh = surface(dna);
  const regions = masks(dna);
  return {
    bytes: encodeBody(dna, { ...mesh, ...rig(dna), masks: regions.masks }, regions.regionNames),
    mesh,
  };
}
