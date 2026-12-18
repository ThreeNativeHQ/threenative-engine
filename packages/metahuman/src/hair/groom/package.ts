import { strToU8, zipSync } from "fflate";
import { stride } from "../curves.js";
import { scalpOrigin } from "../scalp-field.js";
import { type IGameHairClipOptions, gameHairClip } from "./game-clip.js";
import { gameHairGlb } from "./game-glb.js";
import { bakeGameHairLods } from "./game.js";
import { bakePortraitArchive } from "./portrait-bake.js";
import type { PreparedHairGroom } from "./prepare.js";
import { hairRuntimeFiles } from "./runtime.js";

export interface IGameHairPackageOptions extends IGameHairClipOptions {
  name?: string;
  /** Linear RGB used by the exported glTF materials. */
  color?: readonly [number, number, number];
  signal?: AbortSignal;
}

export async function packageGameHair(
  groom: PreparedHairGroom,
  options: IGameHairPackageOptions = {},
): Promise<Uint8Array> {
  const { name = "Game hair", color = [0.06, 0.03, 0.02], signal } = options;
  signal?.throwIfAborted();
  const clip = gameHairClip(groom.locks.length, options);
  const levels = await bakeGameHairLods(groom, options);
  signal?.throwIfAborted();
  const portrait = bakePortraitArchive(groom, options, color);
  const files = hairRuntimeFiles(groom, portrait);
  files[portrait.info.file] = portrait.bytes;
  const details = levels.map((level) => {
    const file = `${level.id}.glb`;
    const glb = gameHairGlb(level, groom, color, clip.clipName);
    files[file] = glb;
    return {
      id: level.id,
      file,
      minHeadPixels: level.minHeadPixels,
      budget: level.budget,
      vertices: level.positions.length / 3,
      triangles: level.indices.length / 3,
      bytes: glb.length,
      animatedJoints: level.rig ? level.rig.bones.length - 1 : 0,
      cards: level.cardLocks.length * (level.id === "portrait" ? 2 : 1),
      strands: level.strands,
    };
  });
  const frames = portrait.info.keys + Number(clip.loop);
  const manifest = {
    version: 2,
    name,
    units: "metres",
    up: "+Y",
    forward: "+Z",
    pivot: "scalp centre",
    originInPortrait: scalpOrigin,
    attachment: "whole scene to head socket",
    motion: {
      name: clip.clipName,
      frames,
      fps: clip.fps,
      duration: (frames - 1) / clip.fps,
      loop: clip.loop,
    },
    source: { fibers: groom.paths.length / stride, locks: groom.locks.length },
    levels: details,
    portrait: portrait.info,
    runtime: "locks/manifest.json",
  };
  files["manifest.json"] = strToU8(JSON.stringify(manifest));
  return zipSync(files, { level: 1 });
}
