import { Matrix4, Quaternion, Vector3 } from "three";
import { N } from "../curves.js";
import { fitLockFrames } from "./frames.js";
import type { gameHairClip } from "./game-clip.js";
import type { PreparedHairGroom } from "./prepare.js";

export interface IPortraitPoseLayout {
  origin: number[];
  step: number[];
  locks: number;
  stations: number;
  keys: number;
  fps: number;
  loop: boolean;
  clipName: string;
  fixed: number;
  stride: number;
  samples: number;
  width: number;
  height: number;
}

export interface IPortraitPose extends IPortraitPoseLayout {
  data: Uint16Array;
  index: Uint32Array;
}

const textureSize = 4096;
export const portraitByteLimit = 64 * 1024 * 1024;
const maxSamples = portraitByteLimit / 16;
const maxFan = 0.4;
const maxSlip = 0.45;
const f32 = Math.fround;

function evaluate(groom: PreparedHairGroom, motion?: Float32Array, spread?: Uint8Array) {
  const values = new Float32Array(groom.locks.length * N * 8);
  const t = new Vector3();
  const n = new Vector3();
  const b = new Vector3();
  const restT = new Vector3();
  const restN = new Vector3();
  const prevT = new Vector3();
  const prevN = new Vector3();
  const prevRestT = new Vector3();
  const prevRestN = new Vector3();
  const offset = new Quaternion();
  const matrix = new Matrix4();
  const rotation = new Quaternion();
  groom.locks.forEach((lock, id) => {
    const first = id * N;
    const centers = lock.centers.map(
      (value, i) => value + (motion?.[(first + Math.floor(i / 3)) * 4 + (i % 3)] ?? 0),
    );
    const translated = motion && centers.some((value, i) => value !== lock.centers[i]);
    const frame = translated ? fitLockFrames(centers, [0], 0) : lock;
    let slip = 0;
    // Keep the same root reference when the moving tangent crosses the frame seed threshold.
    let rootRoll = 0;
    if (translated) {
      restT.fromArray(lock.tangents);
      t.fromArray(frame.tangents);
      restN.fromArray(lock.normals).applyQuaternion(offset.setFromUnitVectors(restT, t));
      n.fromArray(frame.normals);
      rootRoll = Math.atan2(b.crossVectors(n, restN).dot(t), n.dot(restN));
    }
    for (let j = 0; j < N; j++) {
      const at = j * 3;
      const station = first + j;
      const roll = lock.roll[j] as number;
      t.fromArray(frame.tangents, at);
      n.fromArray(frame.normals, at).applyAxisAngle(
        t,
        roll + rootRoll + (motion?.[station * 4 + 3] ?? 0),
      );
      b.crossVectors(t, n);
      restT.fromArray(lock.tangents, at);
      restN.fromArray(lock.normals, at).applyAxisAngle(restT, roll);
      if (j) {
        // Integrated change in bending slides the width rail along the strand.
        const bend = t.dot(prevN) - prevT.dot(n) - restT.dot(prevRestN) + prevRestT.dot(restN);
        slip = Math.max(-maxSlip, Math.min(maxSlip, 0.96 * slip + 0.5 * bend));
      }
      prevT.copy(t);
      prevN.copy(n);
      prevRestT.copy(restT);
      prevRestN.copy(restN);
      matrix.makeBasis(n, b, t);
      rotation.setFromRotationMatrix(matrix).normalize();
      const i = station * 8;
      values.set(centers.subarray(at, at + 3), i);
      values[i + 3] = ((128 + Math.round((slip * 127) / maxSlip)) << 8) | (spread?.[station] ?? 0);
      rotation.toArray(values, i + 4);
    }
  });
  if (!values.every(Number.isFinite)) throw new Error("Invalid UHP1 portrait motion.");
  return values;
}

export function bakePortraitPose(
  groom: PreparedHairGroom,
  clip: ReturnType<typeof gameHairClip>,
): IPortraitPose {
  const locks = groom.locks.length;
  if (locks < 1 || locks > 4096) throw new Error("Invalid UHP1 lock count.");
  // The console player expects two key indices even when all stations are fixed.
  const keys = Math.max(2, clip.motion.length);
  const first = evaluate(groom, clip.motion[0], clip.fan?.[0]);
  const count = locks * N;
  const index = new Uint32Array(count);
  const origin = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const high = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  let stride = 0;
  for (let key = 0; key < keys; key++) {
    const values =
      clip.motion[key] && key ? evaluate(groom, clip.motion[key], clip.fan?.[key]) : first;
    for (let station = 0; station < count; station++) {
      const at = station * 8;
      for (let d = 0; d < 8; d++) {
        const value = values[at + d] as number;
        if (d < 3) {
          origin[d] = Math.min(origin[d] as number, value);
          high[d] = Math.max(high[d] as number, value);
        }
        if (value !== first[at + d] && !index[station]) {
          index[station] = 1;
          if (count + ++stride * (keys - 1) > maxSamples)
            throw new Error("UHP1 portrait exceeds 64 MiB. Shorten the motion clip.");
        }
      }
    }
  }
  const step = high.map((value, d) => f32(Math.max(1e-6, value - (origin[d] as number)) / 65535));
  const fixed = count - stride;
  const samples = fixed + stride * keys;
  const width = Math.min(textureSize, samples * 2);
  const height = Math.ceil((samples * 2) / textureSize);
  if (width * height * 8 > portraitByteLimit)
    throw new Error("UHP1 portrait exceeds 64 MiB. Shorten the motion clip.");
  const data = new Uint16Array(width * height * 4);
  let pin = 0;
  let free = fixed;
  for (let i = 0; i < count; i++) index[i] = index[i] ? 2 * free++ + 1 : 2 * pin++;
  for (let key = 0; key < (stride ? keys : 1); key++) {
    const values =
      clip.motion[key] && key ? evaluate(groom, clip.motion[key], clip.fan?.[key]) : first;
    for (let station = 0; station < count; station++) {
      const entry = index[station] as number;
      if (key && !(entry & 1)) continue;
      const at = ((entry >>> 1) + key * stride) * 8;
      const src = station * 8;
      for (let d = 0; d < 3; d++)
        data[at + d] = Math.min(
          65535,
          Math.round(((values[src + d] as number) - (origin[d] as number)) / (step[d] as number)),
        );
      data[at + 3] = values[src + 3] as number;
      for (let d = 4; d < 8; d++)
        data[at + d] = Math.round(((values[src + d] as number) + 1) * 32767.5);
    }
  }
  return {
    data,
    index,
    origin,
    step,
    keys,
    locks,
    fixed,
    stride,
    samples,
    width,
    height,
    stations: N,
    fps: clip.fps,
    loop: clip.loop,
    clipName: clip.clipName,
  };
}

export function validPortraitLayout(value: unknown): value is IPortraitPoseLayout {
  if (!value || typeof value !== "object") return false;
  const p = value as IPortraitPoseLayout;
  const validClip =
    Number.isInteger(p.keys) &&
    p.keys >= 1 &&
    p.keys <= 30001 &&
    Number.isFinite(p.fps) &&
    p.fps > 0 &&
    p.fps <= 1000 &&
    typeof p.loop === "boolean" &&
    typeof p.clipName === "string" &&
    p.clipName.length > 0 &&
    p.clipName.length <= 2048;
  const bounds =
    Array.isArray(p.origin) &&
    p.origin.length === 3 &&
    Array.isArray(p.step) &&
    p.step.length === 3 &&
    p.origin.every(
      (value, d) =>
        Number.isFinite(f32(value)) &&
        f32(p.step[d] as number) > 0 &&
        Number.isFinite(f32(value + f32(65535 * (p.step[d] as number)))),
    );
  const count = p.locks * N;
  return (
    validClip &&
    bounds &&
    p.stations === N &&
    Number.isInteger(p.locks) &&
    p.locks >= 1 &&
    p.locks <= 4096 &&
    Number.isInteger(p.fixed) &&
    p.fixed >= 0 &&
    p.fixed <= count &&
    p.stride === count - p.fixed &&
    p.samples === p.fixed + p.stride * p.keys &&
    p.samples <= maxSamples &&
    p.width === Math.min(textureSize, 2 * p.samples) &&
    p.height === Math.ceil((2 * p.samples) / textureSize)
  );
}

export function validatePortraitPose(pose: IPortraitPose): void {
  if (
    !validPortraitLayout(pose) ||
    !(pose.data instanceof Uint16Array) ||
    pose.data.length !== pose.width * pose.height * 4 ||
    !(pose.index instanceof Uint32Array) ||
    pose.index.length !== pose.locks * N
  )
    throw new Error("Invalid UHP1 pose layout.");
  let pin = 0;
  let free = pose.fixed;
  for (const entry of pose.index) {
    if (entry !== (entry & 1 ? 2 * free++ + 1 : 2 * pin++))
      throw new Error("Invalid UHP1 station lookup.");
  }
  if (pin !== pose.fixed || free !== pose.locks * N)
    throw new Error("Invalid UHP1 fixed station count.");
  for (let at = 0; at < pose.samples * 8; at += 8) {
    let norm = 0;
    for (let d = 4; d < 8; d++) norm += ((pose.data[at + d] as number) / 32767.5 - 1) ** 2;
    if ((pose.data[at + 3] as number) < 256 || Math.abs(norm - 1) >= 0.0001)
      throw new Error("Invalid UHP1 pose sample.");
  }
}

export function expandPortraitPalette(pose: IPortraitPose, seconds: number): Float32Array {
  validatePortraitPose(pose);
  const time = f32(seconds * pose.fps);
  if (!Number.isFinite(time)) throw new Error("Invalid UHP1 playback time.");
  const at = pose.loop
    ? time - pose.keys * Math.floor(time / pose.keys)
    : Math.max(0, Math.min(pose.keys - 1, time));
  const key = Math.floor(at);
  const next = (key + 1) % pose.keys;
  const mix = at - key;
  const position = new Vector3();
  const other = new Vector3();
  const q = new Quaternion();
  const q1 = new Quaternion();
  const n = new Vector3();
  const b = new Vector3();
  const t = new Vector3();
  const palette = new Float32Array(pose.index.length * 12);
  function read(sample: number, p: Vector3, rotation: Quaternion) {
    const i = sample * 8;
    p.setComponent(
      0,
      f32((pose.origin[0] as number) + f32((pose.data[i] as number) * (pose.step[0] as number))),
    );
    p.setComponent(
      1,
      f32(
        (pose.origin[1] as number) + f32((pose.data[i + 1] as number) * (pose.step[1] as number)),
      ),
    );
    p.setComponent(
      2,
      f32(
        (pose.origin[2] as number) + f32((pose.data[i + 2] as number) * (pose.step[2] as number)),
      ),
    );
    rotation
      .set(
        (pose.data[i + 4] as number) / 32767.5 - 1,
        (pose.data[i + 5] as number) / 32767.5 - 1,
        (pose.data[i + 6] as number) / 32767.5 - 1,
        (pose.data[i + 7] as number) / 32767.5 - 1,
      )
      .normalize();
    return pose.data[i + 3] as number;
  }
  pose.index.forEach((entry, station) => {
    const base = entry >>> 1;
    const stride = (entry & 1) * pose.stride;
    const width = read(base + stride * key, position, q);
    let fan = ((width & 255) * maxFan) / 255;
    let slip = (((width >>> 8) - 128) * maxSlip) / 127;
    if (stride && mix) {
      const second = read(base + stride * next, other, q1);
      position.lerp(other, mix);
      const sign = q.dot(q1) < 0 ? -1 : 1;
      q.set(
        q.x * (1 - mix) + q1.x * mix * sign,
        q.y * (1 - mix) + q1.y * mix * sign,
        q.z * (1 - mix) + q1.z * mix * sign,
        q.w * (1 - mix) + q1.w * mix * sign,
      ).normalize();
      fan += (((second & 255) * maxFan) / 255 - fan) * mix;
      slip += ((((second >>> 8) - 128) * maxSlip) / 127 - slip) * mix;
    }
    n.set(1, 0, 0).applyQuaternion(q);
    b.set(0, 1, 0).applyQuaternion(q);
    t.crossVectors(n, b);
    n.multiplyScalar(1 + fan).addScaledVector(t, slip);
    palette.set(
      [n.x, n.y, n.z, position.x, b.x, b.y, b.z, position.y, t.x, t.y, t.z, position.z],
      station * 12,
    );
  });
  return palette;
}
