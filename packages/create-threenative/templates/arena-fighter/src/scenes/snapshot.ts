import { angleDelta, headingTo } from "../sim/fighter.js";
import type { Match } from "../sim/match.js";
import type { IFighter } from "../sim/types.js";
import type { FighterState, GameState } from "../state.js";

export const round = (value: number, scale = 100): number => Math.round(value * scale) / scale;

export function fighterState(f: IFighter, foe: IFighter, match: Match): FighterState {
  return {
    ...match.stats[f.id],
    attack: f.attack?.def.id ?? "",
    combo: f.combo,
    facingError: round(Math.abs(angleDelta(f.heading, headingTo(f, foe)))),
    grounded: f.y === 0 ? 1 : 0,
    hitlag: f.hitlag,
    life: f.life,
    mode: f.mode,
    phase: f.mode === "attack" ? (f.attack?.phase ?? "") : "",
    reaction: f.reaction,
    wins: f.wins,
    x: round(f.x),
    y: round(f.y),
    z: round(f.z),
  };
}

/** The published state of a whole match: what the HUD draws and the playtests read. */
export function matchState(
  match: Match,
  extra: { camera: GameState["camera"]; cpuDummy: boolean; message: string; time: number },
): Omit<GameState, "paused" | "uiReady"> {
  const { p1, cpu } = match.fighters;
  return {
    camera: extra.camera,
    clock: match.time,
    cpu: fighterState(cpu, p1, match),
    cpuDummy: extra.cpuDummy ? 1 : 0,
    last: { ...match.last },
    message: extra.message,
    p1: fighterState(p1, cpu, match),
    phase: match.winner === undefined ? "playing" : match.winner === "p1" ? "won" : "lost",
    round: match.round,
    roundPhase: match.phase,
    roundWinner: match.roundWinner,
    separation: round(Math.hypot(p1.x - cpu.x, p1.z - cpu.z)),
    time: round(extra.time, 10),
  };
}
