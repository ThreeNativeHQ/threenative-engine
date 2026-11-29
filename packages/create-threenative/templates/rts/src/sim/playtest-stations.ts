/** Seeded playtest stations. The scene only dispatches these from a playtest runner. */

import type { Game } from "./game.js";
import { baseMoveSpeed } from "./movement.js";
import { HALF } from "./terrain.js";
import { type IEntity, type IPoint, TYPES, dist } from "./types.js";

export type MechanicStation = "terrain" | "formation" | "research" | "fog";

const FOG_START = { x: -10, z: 33 };
const FOG_CONTACT = { x: 27, z: 33 };
const FORMATION_GOAL = { x: -51, z: 77 };

function travelRate(unit: IEntity, start: IPoint, elapsed: number): number {
  return elapsed > 0 ? dist(unit, start) / elapsed : 0;
}

/** Entity debug reads the rules' outcomes, from the same fixed clock the scene uses. */
export class RtsMechanicProbe {
  #observe: (() => Record<string, unknown>) | undefined;
  #scout: IEntity | undefined;
  #recalled = false;

  constructor(private readonly game: Game) {}

  start(station: MechanicStation): number[] {
    this.game.ai = false;
    switch (station) {
      case "terrain":
        return this.#terrain();
      case "formation":
        return this.#formation();
      case "research":
        return this.#research();
      case "fog":
        return this.#fog();
    }
  }

  debug(): Record<string, unknown> {
    return this.#observe?.() ?? {};
  }

  #terrain(): number[] {
    const game = this.game;
    const slopeStart = { x: 40, z: 19 };
    const hoverStart = { x: 40, z: 22 };
    const firmStart = { x: -54, z: 72 };
    const slopeTank = game.spawn("tank", 0, slopeStart.x, slopeStart.z);
    const looseHover = game.spawn("hover", 0, hoverStart.x, hoverStart.z);
    const firmTank = game.spawn("tank", 0, firmStart.x, firmStart.z);
    game.command([slopeTank.id], "move", { x: 34, z: 19 });
    game.command([looseHover.id], "move", { x: 40, z: 29 });
    game.command([firmTank.id], "move", { x: -43, z: 72 });
    const started = game.time;
    this.#observe = () => {
      const elapsed = game.time - started;
      return {
        slopeTankRatio: travelRate(slopeTank, slopeStart, elapsed) / (TYPES.tank.speed ?? 1),
        looseHoverRatio: travelRate(looseHover, hoverStart, elapsed) / (TYPES.hover.speed ?? 1),
        firmTankRatio: travelRate(firmTank, firmStart, elapsed) / (TYPES.tank.speed ?? 1),
      };
    };
    return [firmTank.id];
  }

  #formation(): number[] {
    const game = this.game;
    const rifleStart = { x: -59, z: 77 };
    const hoverStart = { x: -64, z: 80 };
    const tankStart = { x: -82, z: 76 };
    const rifle = game.spawn("ranger", 0, rifleStart.x, rifleStart.z);
    const hover = game.spawn("hover", 0, hoverStart.x, hoverStart.z);
    const tank = game.spawn("tank", 0, tankStart.x, tankStart.z);
    game.damage(tank, tank.maxHp * 0.75, 1);
    const ids = [rifle.id, hover.id, tank.id];
    game.command(ids, "move", FORMATION_GOAL);
    const started = game.time;
    this.#observe = () => {
      const elapsed = game.time - started;
      return {
        groupPace: hover.order.kind === "move" ? hover.order.pace : null,
        formationLeash: tank.order.kind === "move" ? dist(tank.order, FORMATION_GOAL) : null,
        rifleTravelRate: travelRate(rifle, rifleStart, elapsed),
        hoverTravelRate: travelRate(hover, hoverStart, elapsed),
        damagedTankTravelRate: travelRate(tank, tankStart, elapsed),
      };
    };
    return ids;
  }

  #research(): number[] {
    const game = this.game;
    game.command(
      game
        .own()
        .filter((unit) => unit.type === "worker")
        .map((unit) => unit.id),
      "stop",
    );
    game.resources.ore = 500;
    const lab = game.spawn("factory", 0, -54, 75);
    const tank = game.spawn("tank", 0, -52, 69);
    this.#observe = () => ({
      tankDriveSpeed: Math.round(baseMoveSpeed(game, tank) * 100) / 100,
    });
    return [lab.id];
  }

  #fog(): number[] {
    const game = this.game;
    if (this.#scout !== undefined) {
      game.command([this.#scout.id], "move", this.#recalled ? FOG_START : { x: 12, z: 33 });
      this.#recalled = !this.#recalled;
      return [this.#scout.id];
    }
    const scout = game.spawn("ranger", 0, FOG_START.x, FOG_START.z);
    this.#scout = scout;
    // An incomplete relay would see the opponent if it erroneously contributed vision.
    game.spawn("relay", 0, 34, 28, false);
    const rival = game.spawn("relay", 1, FOG_CONTACT.x, FOG_CONTACT.z);
    game.updateVision();
    const unfinishedRelaySees = game.visibleAt(rival.x, rival.z);
    const blindAttackAccepted = game.command([scout.id], "attack", { id: rival.id }).ok;
    const cell =
      Math.floor((rival.z + HALF) / game.cell) * game.gridSize +
      Math.floor((rival.x + HALF) / game.cell);
    this.#observe = () => ({
      blindAttackAccepted,
      unfinishedRelaySees,
      enemyCell: game.visibleAt(rival.x, rival.z)
        ? "visible"
        : game.explored[cell] === 1
          ? "explored"
          : "unseen",
    });
    return [scout.id];
  }
}
