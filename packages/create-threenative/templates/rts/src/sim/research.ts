/** Factory research: spend power once, share progress, and unlock a component for the faction. */

import type { Game } from "./game.js";
import type { IEntity, IOrderResult } from "./types.js";

export const RESEARCH = {
  "track-drives": {
    name: "Track drives",
    role: "Raises tracked vehicle speed by 20%",
    // Warzone 2100 research-progress: data/base/stats/research.json:35.
    points: 7200,
    // Warzone 2100 research-progress: data/base/stats/research.json:36.
    ore: 225,
    gas: 0,
    tier: 1,
  },
  suspension: {
    name: "Suspension",
    role: "Halves tracked vehicles' slope penalty",
    // Kit balance for the follow-up topic.
    points: 8400,
    ore: 225,
    gas: 0,
    tier: 2,
  },
} as const;

export type ResearchTopic = keyof typeof RESEARCH;

export interface IPlayerResearch {
  active: ResearchTopic | null;
  points: number;
  tier: number;
  labs: Set<number>;
}

const POINTS_PER_SECOND = 1200;

export function researchFraction(research: IPlayerResearch): number {
  return research.active === null ? 0 : research.points / RESEARCH[research.active].points;
}

export function startResearch(
  game: Game,
  id: number | undefined,
  topic: string,
  team = 0,
): IOrderResult {
  const player = game.players[team];
  const lab = id === undefined ? undefined : game.get(id);
  if (game.paused || game.result || !player || player.eliminated) {
    return { ok: false, message: "The match is not running." };
  }
  if (lab?.type !== "factory" || lab.team !== team || !lab.built) {
    return { ok: false, message: "Select a completed friendly Vehicle Factory." };
  }
  if (topic !== "track-drives" && topic !== "suspension") {
    return { ok: false, message: "Choose a research topic." };
  }
  const research = player.research;
  const definition = RESEARCH[topic];
  if (definition.tier <= research.tier) {
    return { ok: false, message: `${definition.name} is already complete.` };
  }
  if (definition.tier > research.tier + 1) {
    return { ok: false, message: "Complete Track drives first." };
  }
  if (research.active === topic) {
    if (research.labs.has(lab.id)) {
      return { ok: false, message: `${definition.name} research is already underway here.` };
    }
    research.labs.add(lab.id);
    return { ok: true, message: `Factory assigned to ${definition.name}.` };
  }
  if (player.resources.ore < definition.ore) {
    return { ok: false, message: "Insufficient ore for research." };
  }
  // A topic reserves its power on the first contribution, and a replacement lab can resume it
  // for free. Warzone 2100 research-progress: src/structure.cpp:3538 and src/structure.cpp:3546.
  player.resources.ore -= definition.ore;
  player.spent.ore += definition.ore;
  research.active = topic;
  research.points = 0;
  research.labs.add(lab.id);
  return { ok: true, message: `${definition.name} research started.` };
}

export function updateResearch(game: Game, lab: IEntity, dt: number): void {
  const research = game.players[lab.team]?.research;
  if (!research || research.active === null || !research.labs.has(lab.id)) return;
  const definition = RESEARCH[research.active];
  research.points = Math.min(definition.points, research.points + POINTS_PER_SECOND * dt);
  if (research.points < definition.points) return;
  // Completion installs the component for the faction. Warzone 2100: src/research.cpp:2165.
  research.tier = definition.tier;
  research.active = null;
  research.labs.clear();
  game.emit("complete", { team: lab.team, name: definition.name });
}
