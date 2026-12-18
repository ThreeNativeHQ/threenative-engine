import { unpackLockMotion } from "../../hair/groom/codec.js";

const positionScales = { body: 20_000, face: 100_000 } as const;

export interface IMotionKey {
  readonly body: Float32Array | Int16Array;
  readonly face: Float32Array | Int16Array;
  /** Baked L1 lock motion for this key, produced with packLockMotion. */
  readonly hair?: Int16Array;
}

export interface IMotionStreamLayout {
  readonly frameCount: number;
  readonly fps: number;
  readonly keyStride: number;
  readonly pageKeys: number;
  readonly bodyWidth: number;
  readonly faceWidth: number;
  readonly hairLocks?: number;
}

export interface IMotionPose {
  readonly body: Float32Array;
  readonly face: Float32Array;
  readonly hair?: Float32Array;
}

export type MotionPageLoader = (
  page: number,
  signal: AbortSignal,
) => Promise<readonly IMotionKey[]>;

export interface IPagedMotionStream {
  sample(timeSeconds: number): Promise<IMotionPose>;
  dispose(): void;
}

interface ISeek {
  readonly frame: number;
  readonly resolve: (pose: IMotionPose) => void;
  readonly reject: (error: unknown) => void;
}

type PositionTrack = keyof typeof positionScales;

function origin(track: PositionTrack, axis: number): number {
  return track === "body" && axis % 3 === 1 ? 0.8 : 0;
}

export function packMotionPositions(
  positions: Float32Array,
  track: PositionTrack,
): Float32Array | Int16Array {
  const scale = positionScales[track];
  if (!scale || positions.length % 3 !== 0 || !positions.every(Number.isFinite))
    throw new Error("Invalid motion positions.");
  const packed = new Int16Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    const word = Math.round(((positions[i] as number) - origin(track, i)) * scale);
    if (Math.abs(word) > 32767) return positions.slice();
    packed[i] = word;
  }
  return packed;
}

function mix(
  left: Float32Array | Int16Array,
  right: Float32Array | Int16Array,
  fraction: number,
  track: PositionTrack,
): Float32Array {
  const scale = positionScales[track];
  return Float32Array.from(left, (value, i) => {
    const offset = origin(track, i);
    const a = left instanceof Int16Array ? value / scale + offset : value;
    const other = right[i] as number;
    const b = right instanceof Int16Array ? other / scale + offset : other;
    return a + (b - a) * fraction;
  });
}

function abortError(message: string): Error {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

export function createPagedMotionStream(
  layout: IMotionStreamLayout,
  loadPage: MotionPageLoader,
): IPagedMotionStream {
  const { frameCount, fps, keyStride, pageKeys, bodyWidth, faceWidth, hairLocks = 0 } = layout;
  if (
    ![frameCount, keyStride, pageKeys].every((value) => Number.isSafeInteger(value) && value > 0) ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    ![bodyWidth, faceWidth].every(
      (value) => Number.isSafeInteger(value) && value >= 0 && value % 3 === 0,
    ) ||
    !Number.isInteger(hairLocks) ||
    hairLocks < 0 ||
    hairLocks > 960 ||
    (!bodyWidth && !faceWidth && !hairLocks)
  ) {
    throw new Error("Invalid motion stream layout.");
  }
  const lastFrame = frameCount - 1;
  const lastKey = Math.ceil(lastFrame / keyStride);
  if (lastKey >= 30_000) throw new Error("Motion stream exceeds 30,000 keys.");
  const controller = new AbortController();
  const pages = new Map<number, readonly IMotionKey[]>();
  let seek: ISeek | undefined;
  let loading = false;

  function validTrack(values: unknown, width: number): boolean {
    return (
      (values instanceof Float32Array || values instanceof Int16Array) &&
      values.length === width &&
      (values instanceof Int16Array || values.every(Number.isFinite))
    );
  }

  async function keyAt(index: number): Promise<IMotionKey> {
    const page = Math.floor(index / pageKeys);
    const cached = pages.get(page);
    if (cached) {
      pages.delete(page);
      pages.set(page, cached);
      return cached[index % pageKeys] as IMotionKey;
    }
    const rows = await loadPage(page, controller.signal);
    controller.signal.throwIfAborted();
    const count = Math.min(pageKeys, lastKey + 1 - page * pageKeys);
    if (!Array.isArray(rows) || rows.length !== count)
      throw new Error(`Invalid motion page ${page} length.`);
    for (const key of rows) {
      if (
        !key ||
        !validTrack(key.body, bodyWidth) ||
        !validTrack(key.face, faceWidth) ||
        (hairLocks
          ? !(key.hair instanceof Int16Array) || key.hair[1] !== hairLocks
          : key.hair !== undefined)
      ) {
        throw new Error(`Invalid motion page ${page} layout.`);
      }
    }
    pages.set(page, rows);
    if (pages.size > 2) pages.delete(pages.keys().next().value as number);
    return rows[index % pageKeys] as IMotionKey;
  }

  function decodeHair(packet: Int16Array, key: number): Float32Array {
    try {
      return unpackLockMotion(packet);
    } catch (error) {
      pages.delete(Math.floor(key / pageKeys));
      throw error;
    }
  }

  async function drain(): Promise<void> {
    loading = true;
    while (seek) {
      const active = seek;
      try {
        const { frame } = active;
        const left = frame === lastFrame ? lastKey : Math.floor(frame / keyStride);
        const first = await keyAt(left);
        if (seek !== active) continue;
        const start = Math.min(lastFrame, left * keyStride);
        let last = first;
        let fraction = 0;
        if (frame > start) {
          // The page owning the boundary key is authoritative, even on a cold seek.
          last = await keyAt(left + 1);
          if (seek !== active) continue;
          fraction = (frame - start) / (Math.min(lastFrame, (left + 1) * keyStride) - start);
        }
        const body = mix(first.body, last.body, fraction, "body");
        const face = mix(first.face, last.face, fraction, "face");
        if (first.hair && last.hair) {
          const hair = decodeHair(first.hair, left);
          if (last !== first) {
            const next = decodeHair(last.hair, left + 1);
            for (let i = 0; i < hair.length; i++) {
              const a = hair[i] as number;
              hair[i] = a + ((next[i] as number) - a) * fraction;
            }
          }
          active.resolve({ body, face, hair });
        } else active.resolve({ body, face });
      } catch (error) {
        active.reject(error);
      }
      if (seek === active) seek = undefined;
    }
    loading = false;
  }

  return {
    sample(timeSeconds) {
      if (controller.signal.aborted) return Promise.reject(controller.signal.reason);
      if (!Number.isFinite(timeSeconds))
        return Promise.reject(new Error("Invalid motion sample time."));
      const frame = Math.max(0, Math.min(lastFrame, timeSeconds * fps));
      seek?.reject(abortError("Motion seek superseded."));
      return new Promise((resolve, reject) => {
        seek = { frame, resolve, reject };
        if (!loading) void drain();
      });
    },
    dispose() {
      const error = abortError("Motion stream disposed.");
      seek?.reject(error);
      seek = undefined;
      pages.clear();
      controller.abort(error);
    },
  };
}
