import { N } from "../curves.js";

export interface IGameHairClipOptions {
  /** Distinct keys in lock, station, xyz displacement and roll order. */
  motion?: readonly Float32Array[];
  /** Optional per-station fan codes, key-major, spanning 0 to 0.40. */
  fan?: readonly Uint8Array[];
  fps?: number;
  loop?: boolean;
  clipName?: string;
}

export function gameHairClip(locks: number, options: IGameHairClipOptions) {
  const { motion = [], fan, fps = 30, loop = false, clipName = "Hair motion" } = options;
  if (
    !Number.isFinite(fps) ||
    fps <= 0 ||
    fps > 1000 ||
    typeof clipName !== "string" ||
    !clipName ||
    clipName.length > 2048 ||
    typeof loop !== "boolean" ||
    motion.length > 30001 ||
    !Number.isFinite(Math.fround(Math.max(1, motion.length) / fps)) ||
    motion.some(
      (key) =>
        !(key instanceof Float32Array) ||
        key.length !== locks * N * 4 ||
        !key.every(Number.isFinite),
    ) ||
    (fan &&
      (fan.length !== motion.length ||
        fan.some((key) => !(key instanceof Uint8Array) || key.length !== locks * N)))
  )
    throw new Error("Invalid game hair motion clip.");
  return { motion, fan, fps, loop, clipName };
}
