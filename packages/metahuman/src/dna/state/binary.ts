/**
 * MetaHuman Creator `.body` and `.face` little-endian binary records (Eigen column-major
 * layouts). Every file-facing function validates against the pinned template dimensions and
 * preserves exact bytes when a state is rewritten unchanged.
 */
import { MetaHumanAssetError, type MetaHumanErrorCode } from "../../errors.js";

export const bodyMagic = 0x8c3b5f5e;
export const faceMagic = 0x8c3b5f6e;
export const BODY_VERTEX_COUNT = 54412;
export const BODY_BONE_COUNT = 342;
export const BODY_GUI_COUNT = 580;
export const BODY_MODEL = "0.5.0";
export const FACE_MODEL = "xB32EJPg";
export const STATE_FILE_LIMIT = 6_000_000;
export const STATE_LOD_COUNTS = [54412, 13575, 4597, 1239] as const;
export const FACE_POINT_COUNT = 30705;
export const FACE_MARKER_COUNT = 24049;
export const FACE_NORMAL_COUNT = 73823;
export const FACE_PATCH_COUNTS: readonly (readonly [number, number])[] = [
  [38, 1817],
  [54, 1915],
  [53, 1915],
  [50, 1200],
  [41, 1934],
  [54, 2098],
  [53, 2098],
  [45, 3360],
  [44, 3360],
  [56, 2123],
  [56, 2123],
  [82, 2529],
  [82, 2529],
  [69, 4961],
  [40, 879],
  [40, 879],
  [75, 11300],
  [46, 1315],
  [52, 1741],
  [64, 3191],
  [52, 1225],
  [52, 1225],
];

export interface IBodyState {
  readonly version: 14 | 15;
  readonly gui: Float32Array;
  readonly targets: readonly (readonly [string, number])[];
  readonly v: Float32Array;
  readonly j: Float32Array;
  readonly seam: Float32Array;
  readonly positions: Float32Array;
  readonly joints: Float32Array;
  readonly axes: Float32Array;
  readonly delta: number;
  readonly floor: boolean;
  readonly locks: readonly number[];
  readonly faceBlend: number;
  readonly faceState: Float32Array | null;
  readonly scale: number;
  readonly evaluatePose: boolean;
  readonly type: number;
}

export interface IFacePatchState {
  readonly scale: number;
  readonly center: Float32Array;
  readonly quaternion: Float32Array;
  readonly weights: Float32Array;
  readonly offsets: Float32Array;
}

export interface IFaceState {
  readonly version: 2 | 3;
  readonly patches: readonly IFacePatchState[];
  readonly points: Float32Array;
  readonly markers: readonly number[];
  readonly factor: number;
  readonly symmetry: boolean;
  readonly evaluateBody: boolean;
  readonly orientation: number;
  readonly normals: Float32Array;
  readonly lods: readonly number[];
}

const strings = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function check(
  ok: boolean,
  label = "data",
  code: MetaHumanErrorCode = "TN_MH_STATE_FORMAT",
): asserts ok {
  if (!ok) throw new MetaHumanAssetError(code, `Unsupported or damaged Creator state · ${label}`);
}

function viewOf(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

export function stateType(input: ArrayBuffer | ArrayBufferView): "body" | "face" | null {
  const a = viewOf(input);
  if (a.length < 8) return null;
  const tag = new DataView(a.buffer, a.byteOffset, a.length).getUint32(0, true);
  return tag === bodyMagic ? "body" : tag === faceMagic ? "face" : null;
}

class Reader {
  readonly a: Uint8Array;
  readonly v: DataView;
  pos = 0;

  constructor(bytes: ArrayBuffer | ArrayBufferView) {
    this.a = viewOf(bytes);
    this.v = new DataView(this.a.buffer, this.a.byteOffset, this.a.length);
    check(this.a.length <= STATE_FILE_LIMIT && little, "buffer length");
  }

  at(n: number): number {
    const p = this.pos;
    check(Number.isInteger(n) && n >= 0 && p + n <= this.a.length, "truncated file");
    this.pos += n;
    return p;
  }

  u(): number {
    return this.v.getUint32(this.at(4), true);
  }

  byte(): number {
    return this.v.getUint8(this.at(1));
  }

  flag(): boolean {
    const value = this.byte();
    check(value <= 1, "boolean");
    return value === 1;
  }

  f(limit = 1000): number {
    const value = this.v.getFloat32(this.at(4), true);
    check(Math.abs(value) <= limit, "numeric range");
    return value;
  }

  string(): string {
    const n = this.u();
    check(n > 0 && n <= 256, "string");
    const p = this.at(n);
    try {
      return strings.decode(this.a.subarray(p, p + n));
    } catch {
      check(false, "string");
      throw new MetaHumanAssetError(
        "TN_MH_STATE_FORMAT",
        "Unsupported or damaged Creator state · string",
      );
    }
  }

  vec(n: number, limit = 1000): Float32Array {
    const p = this.at(4 * n);
    const out = new Float32Array(n);
    new Uint8Array(out.buffer).set(this.a.subarray(p, p + n * 4));
    check(
      out.every((x) => Math.abs(x) <= limit),
      "vector range",
    );
    return out;
  }

  matrix(rows: number, cols: number, optional = false, limit = 1000): Float32Array {
    const h = this.u();
    const w = this.u();
    check(
      h === rows && (w === cols || (optional && !w)),
      `matrix ${h} × ${w}`,
      "TN_MH_STATE_DIMENSION",
    );
    return this.vec(h * w, limit);
  }

  array(max: number, limit: number): number[] {
    const n = this.u();
    check(n <= max, "index count");
    const a = Array.from({ length: n }, () => this.u());
    check(
      a.every((i) => i < limit),
      "index range",
    );
    return a;
  }

  done(): void {
    check(this.pos === this.a.length, "unexpected trailing data");
  }
}

class Writer {
  data = new Uint8Array(1024);
  dv = new DataView(this.data.buffer);
  pos = 0;

  ensure(n: number): void {
    if (this.pos + n <= this.data.length) return;
    check(this.pos + n <= STATE_FILE_LIMIT, "buffer length");
    const next = new Uint8Array(Math.max(this.data.length * 2, this.pos + n));
    next.set(this.data);
    this.data = next;
    this.dv = new DataView(next.buffer);
  }

  u(n: number): void {
    check(Number.isInteger(n) && n >= 0 && n <= 0xffffffff, "numeric range");
    this.ensure(4);
    this.dv.setUint32(this.pos, n, true);
    this.pos += 4;
  }

  byte(n: number): void {
    check(Number.isInteger(n) && n >= 0 && n <= 255, "boolean");
    this.ensure(1);
    this.dv.setUint8(this.pos, n);
    this.pos += 1;
  }

  f(v: number): void {
    this.ensure(4);
    this.dv.setFloat32(this.pos, v, true);
    this.pos += 4;
  }

  raw(bytes: Uint8Array): void {
    this.ensure(bytes.length);
    this.data.set(bytes, this.pos);
    this.pos += bytes.length;
  }

  string(s: string): void {
    const a = encoder.encode(s);
    this.u(a.length);
    this.raw(a);
  }

  matrix(a: Float32Array, rows: number): void {
    check(
      Number.isInteger(rows) && rows > 0 && a.length % rows === 0,
      "matrix dimensions",
      "TN_MH_STATE_DIMENSION",
    );
    this.u(rows);
    this.u(a.length / rows);
    this.floats(a);
  }

  floats(a: Float32Array): void {
    this.raw(viewOf(a));
  }

  array(a: readonly number[]): void {
    this.u(a.length);
    for (const k of a) this.u(k);
  }

  output(): Uint8Array {
    return this.data.slice(0, this.pos);
  }
}

// The body identity appends the body type after the shape data.
export function readBodyState(data: ArrayBuffer | ArrayBufferView): IBodyState {
  const r = new Reader(data);
  check(r.u() === bodyMagic, "body header");
  const version = r.u();
  check(version === 14 || version === 15, "body version");
  check(r.string() === BODY_MODEL, "body model");
  const gui = r.matrix(BODY_GUI_COUNT, 1, false, 499);
  const count = r.u();
  check(r.u() === 0 && count <= 30, "targets");
  const targets: [string, number][] = [];
  const names = new Set<string>();
  for (let i = 0; i < count; i += 1) {
    const name = r.string();
    const value = r.f();
    check(/^[\w /()'-]{1,96}$/.test(name) && !names.has(name), "measurement name");
    names.add(name);
    targets.push([name, value]);
  }
  const v = r.matrix(3, BODY_VERTEX_COUNT);
  const j = r.matrix(3, BODY_BONE_COUNT);
  const seam = r.matrix(3, BODY_VERTEX_COUNT, true);
  const positions = r.matrix(3, BODY_VERTEX_COUNT);
  const joints = r.matrix(3, BODY_BONE_COUNT);
  const axes = r.matrix(3, 3 * BODY_BONE_COUNT, false, 3);
  const delta = r.f(10);
  const floor = r.flag();
  const locks = r.array(BODY_GUI_COUNT, BODY_GUI_COUNT);
  const faceBlend = r.f(10);
  const faceState = r.flag() ? r.matrix(1397, 1) : null;
  const scale = r.f(10);
  const evaluatePose = version === 15 ? r.flag() : false;
  const type = r.byte();
  check(delta >= 0 && scale > 0.05 && type <= 18, "body attributes");
  r.done();
  return {
    version: version as 14 | 15,
    gui,
    targets,
    v,
    j,
    seam,
    positions,
    joints,
    axes,
    delta,
    floor,
    locks,
    faceBlend,
    faceState,
    scale,
    evaluatePose,
    type,
  };
}

export function writeBodyState(state: IBodyState): Uint8Array {
  check(state.version === 14 || state.version === 15, "body version");
  const w = new Writer();
  w.u(bodyMagic);
  w.u(state.version);
  w.string(BODY_MODEL);
  w.matrix(state.gui, BODY_GUI_COUNT);
  w.u(state.targets.length);
  w.u(0);
  for (const [name, value] of state.targets) {
    w.string(name);
    w.f(value);
  }
  for (const matrix of [state.v, state.j, state.seam, state.positions, state.joints, state.axes]) {
    w.matrix(matrix, 3);
  }
  w.f(state.delta);
  w.byte(state.floor ? 1 : 0);
  w.array(state.locks);
  w.f(state.faceBlend);
  w.byte(state.faceState ? 1 : 0);
  if (state.faceState) w.matrix(state.faceState, 1397);
  w.f(state.scale);
  if (state.version === 15) w.byte(state.evaluatePose ? 1 : 0);
  w.byte(state.type);
  const bytes = w.output();
  readBodyState(bytes);
  return bytes;
}

export function readFaceState(data: ArrayBuffer | ArrayBufferView): IFaceState {
  const r = new Reader(data);
  check(r.u() === faceMagic, "face header");
  const version = r.u();
  check(version === 2 || version === 3, "face version");
  check(r.string() === FACE_MODEL && r.u() === FACE_PATCH_COUNTS.length, "face model");
  const patches = FACE_PATCH_COUNTS.map(([modes, count]) => {
    const scale = r.f(50);
    const center = r.matrix(3, 1);
    const quaternion = r.matrix(4, 1, false, 2);
    check(
      scale > 0.01 &&
        Math.abs(
          Math.hypot(
            quaternion[0] as number,
            quaternion[1] as number,
            quaternion[2] as number,
            quaternion[3] as number,
          ) - 1,
        ) < 0.001,
      "patch transformation",
    );
    const weights = r.matrix(modes, 1);
    const offsets = r.matrix(3, count, true);
    return { scale, center, quaternion, weights, offsets };
  });
  const points = r.matrix(3, FACE_POINT_COUNT);
  const markers = r.array(FACE_MARKER_COUNT, FACE_MARKER_COUNT);
  check(markers.length === new Set(markers).size, "duplicate markers");
  const factor = r.f(10);
  const symmetry = r.flag();
  const evaluateBody = version === 3 ? r.flag() : true;
  const orientation = r.byte();
  const count = r.u();
  check(orientation < 2 && (count === FACE_NORMAL_COUNT || count === 0), "body normal count");
  const normals = r.vec(count * 3, 2);
  const lods = r.array(4, 60000);
  check(
    (!count && lods.length === 0) ||
      (lods.length === 4 && lods.every((n, i) => n === STATE_LOD_COUNTS[i]) && count > 0),
    "face LODs",
  );
  r.done();
  return {
    version: version as 2 | 3,
    patches,
    points,
    markers,
    factor,
    symmetry,
    evaluateBody,
    orientation,
    normals,
    lods,
  };
}

export function writeFaceState(state: IFaceState): Uint8Array {
  check(state.version === 2 || state.version === 3, "face version");
  check(
    state.patches.length === FACE_PATCH_COUNTS.length,
    "face patch count",
    "TN_MH_STATE_DIMENSION",
  );
  check(state.normals.length % 3 === 0, "body normals", "TN_MH_STATE_DIMENSION");
  const w = new Writer();
  w.u(faceMagic);
  w.u(state.version);
  w.string(FACE_MODEL);
  w.u(state.patches.length);
  for (const patch of state.patches) {
    w.f(patch.scale);
    w.matrix(patch.center, 3);
    w.matrix(patch.quaternion, 4);
    w.matrix(patch.weights, patch.weights.length);
    w.matrix(patch.offsets, 3);
  }
  w.matrix(state.points, 3);
  w.array(state.markers);
  w.f(state.factor);
  w.byte(state.symmetry ? 1 : 0);
  if (state.version === 3) w.byte(state.evaluateBody ? 1 : 0);
  w.byte(state.orientation);
  w.u(state.normals.length / 3);
  w.floats(state.normals);
  w.array(state.lods);
  const bytes = w.output();
  readFaceState(bytes);
  return bytes;
}
