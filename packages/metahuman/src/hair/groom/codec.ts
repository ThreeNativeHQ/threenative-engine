import { N } from "../curves.js";

const magic = 0x4c31;
const width = N * 4;
const raw = -32768;
const scale = [65536, 65536, 65536, 32768] as const;

function invalid(): never {
  throw new Error("Invalid L1 lock motion packet.");
}

/** Sparse XYZT motion with optional aliases to the representative of each parent lock. */
export function packLockMotion(motion: Float32Array, leaders?: ArrayLike<number>): Int16Array {
  const count = motion.length / width;
  if (!Number.isInteger(count) || count < 1 || count > 960 || !motion.every(Number.isFinite))
    invalid();
  if (leaders && leaders.length !== count) invalid();
  const words = new Int16Array(2 + count * (2 * width + 1));
  words.set([magic, count]);
  let p = 2 + count;
  for (let i = 0; i < count; i++) {
    const start = i * width;
    const leader = leaders?.[i] ?? i;
    if (
      !Number.isInteger(leader) ||
      leader < 0 ||
      leader >= count ||
      (leaders && (leaders[leader] as number) !== leader)
    )
      invalid();
    const row = motion.subarray(start, start + width);
    if (
      leader !== i &&
      row.every((value, j) => Math.abs(value - (motion[leader * width + j] as number)) <= 1e-6)
    ) {
      words[2 + i] = -1 - leader;
      continue;
    }
    const low = p++;
    let mask = 0;
    for (let j = 0; j < width; j += 4) {
      const xyzt = scale.map((factor, d) => Math.round((row[j + d] as number) * factor));
      if (xyzt.some((value) => Math.abs(value) > 32767)) {
        const data = new DataView(words.buffer);
        for (let k = 0; k < width; k++) data.setFloat32((low + 2 * k) * 2, row[k] as number, true);
        p = low + 2 * width;
        mask = -1;
        break;
      }
      if (xyzt.every((value) => value === 0)) continue;
      mask |= 1 << (j / 4);
      words.set(xyzt, p);
      p += 4;
    }
    if (mask === -1) words[2 + i] = raw;
    else if (mask) {
      words[2 + i] = (mask >>> 16) + 1;
      words[low] = mask;
    } else p = low;
  }
  return words.slice(0, p);
}

export function unpackLockMotion(packet: Int16Array, target?: Float32Array): Float32Array {
  const count = packet[1] ?? 0;
  if ((packet[0] as number) !== magic || count < 1 || count > 960 || packet.length < count + 2)
    invalid();
  if (target && (target.length !== count * width || target.buffer === packet.buffer)) invalid();
  const motion = new Float32Array(count * width);
  let p = count + 2;
  for (let i = 0; i < count; i++) {
    const tag = packet[2 + i] as number;
    const start = i * width;
    if (tag === raw) {
      if (p + 2 * width > packet.length) invalid();
      const data = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
      for (let j = 0; j < width; j++) {
        const value = data.getFloat32(p * 2, true);
        p += 2;
        if (!Number.isFinite(value)) invalid();
        motion[start + j] = value;
      }
    } else if (tag > 0) {
      if (tag > 256 || p >= packet.length) invalid();
      let mask = ((tag - 1) << 16) | ((packet[p++] as number) & 0xffff);
      if (mask === 0) invalid();
      for (; mask; mask &= mask - 1) {
        const station = 31 - Math.clz32(mask & -mask);
        if (p + 4 > packet.length) invalid();
        for (let j = 0; j < 4; j++)
          motion[start + station * 4 + j] = (packet[p++] as number) / (scale[j] as 65536 | 32768);
      }
    }
  }
  if (p !== packet.length) invalid();
  for (let i = 0; i < count; i++) {
    const tag = packet[2 + i] as number;
    if (tag >= 0 || tag === raw) continue;
    const leader = -1 - tag;
    const source = packet[2 + leader] as number;
    if (leader >= count || (source < 0 && source !== raw)) invalid();
    motion.copyWithin(i * width, leader * width, (leader + 1) * width);
  }
  target?.set(motion);
  return target ?? motion;
}

/** Reduce excess speed over a loop boundary without duplicating the endpoint. */
export function smoothLockSeam(samples: readonly Float32Array[]): void {
  if (samples.length < 5) return;
  const previous = samples.at(-2) as Float32Array<ArrayBufferLike>;
  const end = samples.at(-1) as Float32Array<ArrayBufferLike>;
  const start = samples[0] as Float32Array<ArrayBufferLike>;
  const next = samples[1] as Float32Array<ArrayBufferLike>;
  if (start.length % width || ![previous, end, next].every((k) => k.length === start.length))
    invalid();
  for (let i = 0; i < start.length; i++) {
    if (i % width < 4) continue;
    const jump = (start[i] as number) - (end[i] as number);
    const error =
      jump -
      0.5 *
        ((end[i] as number) - (previous[i] as number) + (next[i] as number) - (start[i] as number));
    if (error * jump <= 0 || Math.abs(error) < 0.0005) continue;
    const shift =
      Math.sign(error) *
      Math.min(i % 4 === 3 ? 0.035 : 0.005, Math.abs(jump) * 0.5, Math.abs(error) / 2.75);
    previous[i] = (previous[i] as number) + shift * 0.25;
    end[i] = (end[i] as number) + shift;
    start[i] = (start[i] as number) - shift;
    next[i] = (next[i] as number) - shift * 0.25;
  }
}
