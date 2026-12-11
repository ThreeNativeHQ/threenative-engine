import type { IPlaytestObservationSnapshot } from "./protocol.js";

/**
 * The in-process half of `--mode logic`: a game answers fixed steps and observations itself, with
 * no browser, no page and no WebSocket in the loop.
 *
 * A scenario that proves *simulation* state — a lap counter, a restart, an input transition — spent
 * its time in a Chromium boot and, on a GPU-less container, in a SwiftShader WebGPU device that dies
 * mid-run. This contract moves none of that: the game boots its own logic, the runner drives ticks
 * and reads one snapshot per step boundary, and every assertion is evaluated by the same
 * evaluators a browser run uses.
 *
 * `observe()` returns the bridge's own observation shape on purpose. A host therefore describes
 * what the scenario asserts in exactly the vocabulary `@threenative/core`'s playtest plugin
 * already produces, and a game that grew a bridge has a host's body already written.
 *
 * The host owns no appearance and no timing: it advances the simulation the game gives it and
 * reports. Anything it cannot observe it must leave out — an absent observation fails the
 * assertion that reads it, which is the harness's contract everywhere.
 *
 * @example
 * // src/logic.ts, in a game project
 * export function createLogicHost() {
 *   const race = createRaceSimulation();
 *   return {
 *     capabilities: ["runtime.fixedStep", "entity.observe", "browser.input"],
 *     advance: (ticks) => { for (let i = 0; i < ticks; i += 1) race.step(1 / 60); return ticks; },
 *     observe: () => ({ clock: { mode: "fixed-step", tick: race.tick },
 *       entities: [{ id: "player", transform: { position: [race.x, 0, race.z] } }] }),
 *     input: ({ type, value }) => race.setKey(value, type === "press"),
 *   };
 * }
 */
export interface ILogicHost {
  /** Capability names this host observes, in the bridge's vocabulary (`runtime.fixedStep`, …). */
  readonly capabilities: readonly string[];
  /**
   * Run exactly `ticks` fixed steps and return how many ran. A batch that comes up short is a
   * failed run, not a rounding: the scenario counted those ticks.
   */
  advance(ticks: number): number;
  /** The world as the assertions read it. Absent fields are unobserved, never zero. */
  observe(): IPlaytestObservationSnapshot;
  /** One input transition, applied before the next {@link advance}. */
  input?(event: ILogicHostInput): void;
  /** Return the game to its start — the scenario's explicit restart step. */
  restart?(): void;
}

export interface ILogicHostInput {
  readonly type: "press" | "release";
  readonly value: string;
}

export interface ILogicHostOptions {
  readonly projectPath: string;
  readonly scenarioPath: string;
}

/** A project's logic host factory. */
export type LogicHostFactoryFunction = (
  options: ILogicHostOptions,
) => ILogicHost | Promise<ILogicHost>;

/** What a project's `--logic` module exports. The named factory takes precedence. */
export type LogicHostFactory =
  | { readonly createLogicHost: LogicHostFactoryFunction; readonly default?: LogicHostFactoryFunction }
  | { readonly default: LogicHostFactoryFunction; readonly createLogicHost?: LogicHostFactoryFunction };
