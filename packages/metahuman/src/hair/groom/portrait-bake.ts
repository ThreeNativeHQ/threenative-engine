import { Vector3 } from "three";
import { N, stride } from "../curves.js";
import type { IGroomLock } from "./cluster.js";
import { closestHairView, sectionsPerFiber, viewDirections } from "./exposure.js";
import { type IGameHairClipOptions, gameHairClip } from "./game-clip.js";
import { bakePortraitPose, portraitByteLimit, validatePortraitPose } from "./portrait-pose.js";
import type { PreparedHairGroom } from "./prepare.js";

export type PortraitArray = Uint8Array | Uint16Array | Int16Array | Uint32Array | Float32Array;
const encodings = new Map<PortraitArray["constructor"], string>([
  [Uint8Array, "u8"],
  [Uint16Array, "u16"],
  [Int16Array, "i16"],
  [Uint32Array, "u32"],
  [Float32Array, "f32"],
]);
const byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255);
const align = (n: number) => Math.ceil(n / 4) * 4;

function cards(groom: PreparedHairGroom, size: number) {
  const strips = groom.locks.length * 2;
  const count = strips * N * 2;
  const cardLock = new Uint16Array(count);
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const path = new Float32Array(count * 4);
  const strip = new Float32Array(count * 3);
  const direction = new Int16Array(count * 3);
  const width = new Int16Array(count * 3);
  const dye = new Uint8Array(count);
  const indices = new Uint32Array(strips * (N - 1) * 6);
  const ranges = new Uint32Array(strips + 1);
  const orders = new Uint16Array(strips * 66);
  const p = new Vector3();
  const t = new Vector3();
  const n = new Vector3();
  const b = new Vector3();
  const centers: Vector3[] = [];
  const atlas = groom.atlas.levels[0] as PreparedHairGroom["atlas"]["levels"][number];
  for (let card = 0; card < strips; card++) {
    const id = card >>> 1;
    const lock = groom.locks[id] as IGroomLock;
    const cross = card & 1;
    const first = card * 2 * N;
    const indexStart = card * (N - 1) * 6;
    ranges[card] = indexStart;
    centers.push(new Vector3().fromArray(lock.centers, Math.floor(N / 2) * 3));
    for (let j = 0; j < N; j++) {
      const at = j * 3;
      t.fromArray(lock.tangents, at);
      n.fromArray(lock.normals, at).applyAxisAngle(t, lock.roll[j] as number);
      b.crossVectors(t, n);
      const radius = (cross ? (lock.depths[j] as number) : (lock.widths[j] as number)) + 0.00015;
      for (let u = 0; u < 2; u++) {
        const vertex = first + 2 * j + u;
        const shift = (2 * u - 1) * radius;
        const v = j / (N - 1);
        const [s, f] = groom.atlas.uv(card, u, v);
        cardLock[vertex] = id;
        p.fromArray(lock.centers, at)
          .addScaledVector(cross ? b : n, shift)
          .toArray(position, vertex * 3);
        uv.set([(s * atlas.width) / size, (f * atlas.height) / size], vertex * 2);
        path.set([cross ? 0 : shift, cross ? shift : 0, 0, j], vertex * 4);
        strip.set([u, Math.max(1, radius / 0.00015), v], vertex * 3);
        direction[vertex * 3 + 2] = 32767;
        width[vertex * 3 + cross] = 32767;
      }
      if (j) {
        const k = first + 2 * j;
        indices.set([k - 2, k - 1, k, k, k - 1, k + 1], indexStart + (j - 1) * 6);
      }
    }
  }
  ranges[strips] = indices.length;
  viewDirections().forEach((axis, view) => {
    const depths = centers.map((center) => center.dot(axis));
    const order = Uint16Array.from(depths, (_, i) => i);
    order.sort((a, b) => (depths[a] as number) - (depths[b] as number) || a - b);
    orders.set(order, view * strips);
  });
  return { cardLock, position, uv, path, strip, direction, width, dye, indices, ranges, orders };
}

function octCode(axis: Vector3): number {
  const sum = Math.abs(axis.x) + Math.abs(axis.y) + Math.abs(axis.z);
  if (!sum) return 32896;
  let x = axis.x / sum;
  let y = axis.y / sum;
  if (axis.z < 0)
    [x, y] = [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)];
  return byte(x * 0.5 + 0.5) | (byte(y * 0.5 + 0.5) << 8);
}

function fine(groom: PreparedHairGroom) {
  const fibers = groom.paths.length / stride;
  const detail = new Uint16Array(Math.ceil(fibers / 8) * 8 * N * 4);
  const info = new Float32Array(Math.ceil(fibers / 256) * 256 * 4);
  const local = new Float32Array(detail.length);
  const scale = [1e-8, 1e-8, 1e-8];
  const flags = new Uint8Array(fibers * sectionsPerFiber);
  const n = new Vector3();
  const b = new Vector3();
  const t = new Vector3();
  const p = new Vector3();
  const tangent = new Vector3();
  const center = new Vector3();
  groom.locks.forEach((lock, id) => {
    for (const fiber of lock.members) {
      const seed = (Math.imul(fiber + 1, 0x9e3779b1) >>> 0) / 4294967296;
      info.set([id, seed, 0, 0], fiber * 4);
      for (let j = 0; j < N; j++) {
        const at = j * 3;
        const base = fiber * stride;
        const texel = (fiber * N + j) * 4;
        t.fromArray(lock.tangents, at);
        n.fromArray(lock.normals, at).applyAxisAngle(t, lock.roll[j] as number);
        b.crossVectors(t, n);
        p.fromArray(groom.paths, base + at).sub(center.fromArray(lock.centers, at));
        local.set([p.dot(n), p.dot(b), p.dot(t)], texel);
        for (let d = 0; d < 3; d++)
          scale[d] = Math.max(scale[d] as number, Math.abs(local[texel + d] as number) / 32767);
        p.fromArray(groom.paths, base + Math.min(N - 1, j + 1) * 3)
          .sub(center.fromArray(groom.paths, base + Math.max(0, j - 1) * 3))
          .normalize();
        tangent.set(p.dot(n), p.dot(b), p.dot(t));
        detail[texel + 3] = octCode(tangent);
      }
    }
  });
  for (let i = 0; i < detail.length; i += 4) {
    for (let d = 0; d < 3; d++)
      detail[i + d] = 32768 + Math.round((local[i + d] as number) / (scale[d] as number));
  }
  const cells = new Uint8Array(8 * 4 * 4 * 2 * 3);
  for (let octant = 0; octant < 8; octant++) {
    const signed = (x: number, y: number, z: number) =>
      closestHairView(p.set(octant & 1 ? -x : x, octant & 2 ? -y : y, octant & 4 ? -z : z));
    for (let x = 0; x < 4; x++) {
      for (let y = 0; x + y < 4; y++) {
        const z = 4 - x - y;
        const at = ((octant * 4 + x) * 4 + y) * 6;
        const a = signed(x + 1, y, z - 1);
        const b = signed(x, y + 1, z - 1);
        cells.set([signed(x, y, z), a, b], at);
        if (z > 1) cells.set([signed(x + 1, y + 1, z - 2), a, b], at + 3);
      }
    }
  }
  const masks = new Uint32Array(
    groom.exposure.length * (groom.exposure[0] as Uint32Array<ArrayBufferLike>).length,
  );
  groom.exposure.forEach((mask, i) => masks.set(mask, i * mask.length));
  return { scale, arrays: { detail, info, flags, cells, masks } };
}

export function bakePortraitArchive(
  groom: PreparedHairGroom,
  options: IGameHairClipOptions = {},
  tint: readonly [number, number, number] = [0.06, 0.03, 0.02],
) {
  if (!tint.every((value) => Number.isFinite(value) && value >= 0 && value <= 1))
    throw new Error("Invalid UHP1 hair color.");
  const {
    data: poseData,
    index: poseIndex,
    ...pose
  } = bakePortraitPose(groom, gameHairClip(groom.locks.length, options));
  validatePortraitPose({ ...pose, data: poseData, index: poseIndex });
  const base = groom.atlas.levels[0] as PreparedHairGroom["atlas"]["levels"][number];
  const size = Math.max(128, 2 ** Math.ceil(Math.log2(Math.max(base.width, base.height))));
  const rails = cards(groom, size);
  const visibility = new Uint8Array(pose.locks * N * 4);
  const sheen = new Uint8Array(visibility.length);
  const t = new Vector3();
  const n = new Vector3();
  const b = new Vector3();
  const axis = new Vector3();
  groom.lighting.forEach((lighting, id) => {
    const lock = groom.locks[id] as IGroomLock;
    visibility.set(Uint8Array.from(lighting.visibility, byte), id * N * 4);
    for (let j = 0; j < N; j++) {
      const at = j * 3;
      t.fromArray(lock.tangents, at);
      n.fromArray(lock.normals, at).applyAxisAngle(t, lock.roll[j] as number);
      b.crossVectors(t, n);
      axis.fromArray(lighting.sheen, at);
      sheen.set(
        [byte(0.5 + axis.dot(n) * 0.5), byte(0.5 + axis.dot(b) * 0.5), 255, 255],
        (id * N + j) * 4,
      );
    }
  });
  const { scale, arrays: fibers } = fine(groom);
  const arrays: Record<string, PortraitArray> = {
    poseData,
    poseIndex,
    ...rails,
    visibility,
    sheen,
    ...fibers,
  };
  for (const [i, mip] of groom.atlas.levels.entries()) {
    const side = size >> i;
    const coverage = new Uint8Array(side * side * 4);
    const flow = new Uint8Array(coverage.length);
    for (let y = 0; y < mip.height; y++) {
      coverage.set(mip.data.subarray(y * mip.width * 4, (y + 1) * mip.width * 4), y * side * 4);
      for (let x = 0; x < mip.width; x++) flow.set([128, 255, 255, 128], (y * side + x) * 4);
    }
    arrays[`coverage${i}`] = coverage;
    arrays[`flow${i}`] = flow;
  }
  const layout: Record<string, { type: string; count: number; offset: number }> = {};
  let length = 0;
  for (const [name, array] of Object.entries(arrays)) {
    layout[name] = {
      type: encodings.get(array.constructor) as string,
      count: array.length,
      offset: length,
    };
    length += align(array.byteLength);
  }
  const header = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      pose,
      scale,
      fibers: groom.paths.length / stride,
      cards: pose.locks * 2,
      vertices: rails.cardLock.length,
      triangles: rails.indices.length / 3,
      size,
      levels: groom.atlas.levels.length,
      support: false,
      scalp: false,
      tint,
      accent: tint,
      coverage: 1,
      finish: [0.00015, 0.35, 0, 0],
      layout,
    }),
  );
  const start = align(8 + header.length);
  if (start + length > portraitByteLimit)
    throw new Error("UHP1 portrait exceeds 64 MiB. Shorten the motion clip.");
  const bytes = new Uint8Array(start + length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x31504855, true);
  view.setUint32(4, header.length, true);
  bytes.set(header, 8);
  if (new Uint8Array(Uint16Array.of(1).buffer)[0] !== 1)
    throw new Error("UHP1 encoding requires a little-endian host.");
  for (const [name, array] of Object.entries(arrays))
    bytes.set(
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
      start + (layout[name] as (typeof layout)[string]).offset,
    );
  return {
    bytes,
    rails,
    size,
    info: {
      file: "portrait.bin",
      format: "UHP1",
      bytes: bytes.length,
      locks: pose.locks,
      stations: pose.stations,
      keys: pose.keys,
      fixedStations: pose.fixed,
      movingStations: pose.stride,
      garmentSupport: false,
      cards: pose.locks * 2,
      views: 66,
    },
  };
}

export function writePortraitArchive(
  groom: PreparedHairGroom,
  options: IGameHairClipOptions = {},
  tint?: readonly [number, number, number],
): Uint8Array {
  return bakePortraitArchive(groom, options, tint).bytes;
}
