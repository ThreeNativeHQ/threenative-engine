// Dig time and tool wear. Reference: luanti `dig-time-from-groups` (src/tool.cpp:367-406),
// `dig-progress-and-reach` (src/client/game.cpp:3261-3351) and `tool-wear` (src/tool.cpp:305-414).
import { BLOCKS, type BlockKind, type IToolDef } from "../world/items.js";
import { WEAR_RANGE } from "./inventory.js";

/** Crack stages across one dig. game.cpp:861. */
export const CRACK_FRAMES = 5;
/** The pause after a dig is one crack frame of time, at most 0.3 s. game.cpp:3349. */
export const COOLDOWN_MAX = 0.3;
/** Reach: 4 nodes. tool.cpp:497. */
export const REACH = 4;
/** A held place key repeats every 0.25 s. defaultsettings.cpp:374. */
export const REPEAT_PLACE = 0.25;

export interface IDigParams {
  /** Seconds to dig the block, or Infinity when the tool cannot dig it. */
  readonly time: number;
  /** The group that won, which also tells which cap wears. */
  readonly group: string;
  /** Wear points one dig adds, 0 for no wear. */
  readonly wear: number;
}

const NEVER: IDigParams = { group: "", time: Number.POSITIVE_INFINITY, wear: 0 };

/**
 * The fastest group time over the tool's capabilities. A capability whose maximum level is below
 * the node level is skipped; a missing rating means it cannot dig the node; a level difference
 * above 1 divides the time (tool.cpp:376-406).
 */
export function digParams(kind: BlockKind, tool: IToolDef, wear = 0): IDigParams {
  const block = BLOCKS[kind];
  let best = NEVER;
  for (const [group, rating] of Object.entries(block.groups)) {
    const cap = tool.caps[group as keyof typeof tool.caps];
    if (cap === undefined) continue;
    const level = 0;
    if (cap.maxLevel < level) continue;
    let time = cap.times[rating];
    if (time === undefined) continue;
    const difference = cap.maxLevel - level;
    if (difference > 1) time /= difference;
    if (time < best.time) {
      // Each level the tool is above the node multiplies its uses by 3 (tool.cpp:414).
      const uses = Math.min(cap.uses * 3 ** difference, WEAR_RANGE);
      best = {
        group,
        time,
        wear: wearFor(uses, wear),
      };
    }
  }
  return best;
}

/** The crack stage for dig progress `elapsed` of `time` seconds. */
export const crackFrame = (elapsed: number, time: number): number =>
  Math.min(CRACK_FRAMES, Math.floor((CRACK_FRAMES * elapsed) / time));

/** The pause after a dig: one crack frame of time, capped. */
export const cooldownFor = (time: number): number => Math.min(time / CRACK_FRAMES, COOLDOWN_MAX);

/** Use larger steps at the end so the tool breaks on its last use (tool.cpp:305-342). */
function wearFor(uses: number, wear: number): number {
  if (uses === 0) return 0;
  const base = Math.floor(WEAR_RANGE / uses);
  const remainder = WEAR_RANGE % uses;
  return wear >= base * (uses - remainder) ? base + 1 : base;
}
