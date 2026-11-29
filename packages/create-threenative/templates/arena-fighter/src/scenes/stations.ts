// Playtest stations: each key sets up one mechanic in one tick, so a scenario proves it in seconds
// instead of a scripted fight. They answer only under a playtest runner (`UNDER_PLAYTEST` in
// `Play.ts`). Delete them with the playtests.
import { HIGH, LOW, MID } from "../sim/attacks.js";
import { LIFE_MAX, ROUND_SECONDS } from "../sim/constants.js";
import type { ICpuMemory } from "../sim/cpu.js";
import { startAttack } from "../sim/fighter.js";
import type { Match } from "../sim/match.js";

export interface IStationHost {
  readonly match: Match;
  readonly cpu: ICpuMemory;
}

/** Station `n` is `STATIONS[n - 1]`. */
export const STATIONS: readonly ((host: IStationHost) => void)[] = [
  // 1. A fresh round, fighting now: the CPU is a still bag 1.3 m in front of the player.
  ({ match, cpu }) => {
    match.place("p1", -0.65, 0);
    match.place("cpu", 0.65, 0);
    for (const f of Object.values(match.fighters)) {
      f.life = LIFE_MAX;
      f.wins = 0;
    }
    for (const stats of Object.values(match.stats))
      for (const key of Object.keys(stats)) stats[key as keyof typeof stats] = 0;
    match.round = 1;
    match.clock = ROUND_SECONDS * 60;
    match.startFight();
    cpu.dummy = true;
    cpu.holdGuard = false;
  },
  // 2. The CPU swings a mid now.
  ({ match }) => startAttack(match.fighters.cpu, MID, match.fighters.p1),
  // 3. The CPU swings a high now.
  ({ match }) => startAttack(match.fighters.cpu, HIGH, match.fighters.p1),
  // 4. The CPU swings a low now.
  ({ match }) => startAttack(match.fighters.cpu, LOW, match.fighters.p1),
  // 5. The CPU holds a standing guard.
  ({ cpu }) => {
    cpu.holdGuard = true;
  },
  // 6. The CPU has 5 life left: one hit ends the round.
  ({ match }) => {
    match.fighters.cpu.life = 5;
  },
  // 7. One second on the clock, the player ahead on life.
  ({ match }) => {
    match.clock = 60;
    match.fighters.cpu.life = 50;
  },
  // 8. Match point: the player has one round and the CPU 5 life.
  ({ match }) => {
    match.fighters.p1.wins = 1;
    match.fighters.cpu.life = 5;
  },
  // 9. A clash: the player swings a high and the CPU a mid, timed so both go live on the same frame.
  ({ match }) => {
    const { p1, cpu } = match.fighters;
    startAttack(p1, HIGH, cpu);
    startAttack(cpu, MID, p1);
    if (cpu.attack !== undefined) cpu.attack.frame = MID.startup - HIGH.startup;
  },
  // 10. A fair fight: the CPU wakes up.
  ({ cpu }) => {
    cpu.dummy = false;
    cpu.holdGuard = false;
  },
];
