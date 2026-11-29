// The CPU plays through the same pad as the player (card `cpu-defend-and-attack`): a reaction
// delay from its skill, a guard reflex when an attack comes inside the guard range, and an
// attack picked by how well each move's range fits the real distance, with a little noise.
import { ATTACKS, type AttackDef } from "./attacks.js";
import {
  CPU_DEFENCE_CHANCE,
  CPU_DELAY,
  CPU_GUARD_RANGE,
  CPU_NOISE,
  HURT_RADIUS,
} from "./constants.js";
import type { IFighter, Pad } from "./types.js";
import { neutralPad } from "./types.js";

export interface ICpuMemory {
  /** Frames until the next decision. */
  wait: number;
  /** Frames it keeps holding its guard. */
  guardFor: number;
  /** The attack it presses on the next frame. */
  press: AttackDef["id"] | "";
  /** A playtest punching bag: it never decides. `holdGuard` keeps it guarding. */
  dummy: boolean;
  holdGuard: boolean;
}

/** The first decision of every round is to guard (fighter_ai.c:434). */
export const newCpuMemory = (): ICpuMemory => ({
  dummy: false,
  guardFor: CPU_DELAY,
  holdGuard: false,
  press: "",
  wait: CPU_DELAY,
});

/** The middle of a move's lane, measured centre to centre. */
const preferred = (def: AttackDef): number => (def.reach0 + def.reach1) / 2 + HURT_RADIUS;

export function cpuPad(
  self: IFighter,
  foe: IFighter,
  memory: ICpuMemory,
  random: () => number,
): Pad {
  const pad = neutralPad();
  if (memory.press !== "") {
    pad[memory.press] = true;
    memory.press = "";
    return pad;
  }
  if (memory.dummy) {
    if (memory.holdGuard) pad.toward = -1;
    return pad;
  }
  const distance = Math.hypot(foe.x - self.x, foe.z - self.z);
  // Priority check first: an attack whose active frames are not over, inside the guard range,
  // and a defence roll that passes (fighter_ai.c:334, 354).
  const threat =
    foe.mode === "attack" && foe.attack !== undefined && foe.attack.phase !== "recovery";
  if (
    threat &&
    memory.guardFor === 0 &&
    distance <= CPU_GUARD_RANGE + HURT_RADIUS * 2 &&
    random() < CPU_DEFENCE_CHANCE
  )
    memory.guardFor = CPU_DELAY + 24;
  if (memory.guardFor > 0) {
    memory.guardFor -= 1;
    pad.toward = -1;
    return pad;
  }
  memory.wait -= 1;
  if (memory.wait > 0) return pad;
  memory.wait = CPU_DELAY;
  const longest = Math.max(...ATTACKS.map((def) => def.reach1 + HURT_RADIUS));
  if (distance > longest) {
    pad.toward = 1;
    memory.wait = 1;
    return pad;
  }
  // Lowest score plays: range fit plus noise that shrinks with skill (fighter_ai.c:694).
  let best: AttackDef = ATTACKS[0];
  let bestScore = Number.POSITIVE_INFINITY;
  for (const def of ATTACKS) {
    const score = Math.abs(preferred(def) - distance) + random() * CPU_NOISE;
    if (score < bestScore) {
      best = def;
      bestScore = score;
    }
  }
  pad[best.id] = true;
  return pad;
}
