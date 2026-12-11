/**
 * `threenative-playtest explore --url <url> [--seed <n>] [--ticks <n>] [--subject <id>] [runner flags]`
 *
 * The universal smoke for any game with a playtest bridge, kit or not (PRD-958): read the InputMap
 * from the running page, drive every bound key with the seeded explorer, pause and resume, retry,
 * then fail closed on the invariants every game owes its player — no console, page, network or
 * runtime error (a manifest asset that does not load is a network error), a sharp non-blank last
 * frame, no NaN transform, and, with a subject, a subject that moved and that the camera can see.
 * The scenario is written beside the artifacts and run by the ordinary runner, so the report,
 * exit codes and flags are the ones every other scenario has.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlaytestCliUsageError } from "./config.js";
import type { IPlaytestProbe } from "./probe.js";

const CONTROL = /pause|restart|retry|menu|quit|exit|fullscreen|debug|screenshot/iu;
const DIAGNOSTICS = { noConsoleErrors: true, noNetworkErrors: true, noRuntimeDiagnostics: true, runtimeReady: true };

export interface IExploreOptions {
  seed: number;
  subject?: string;
  ticks: number;
}

interface IBinding {
  down?: readonly string[];
  keys?: readonly string[];
  left?: readonly string[];
  right?: readonly string[];
  up?: readonly string[];
}

/** Seeded steps from the game's own bindings; a game with no movement key cannot be explored. */
export function exploreScenario(probe: Pick<IPlaytestProbe, "entities" | "inputBindings" | "url">, options: IExploreOptions): Record<string, unknown> {
  const bindings = Object.entries((probe.inputBindings ?? {}) as Record<string, IBinding>);
  if (bindings.length === 0) {
    throw new PlaytestCliUsageError("explore: the page publishes no InputMap bindings, so there is nothing to press. A defineGame project publishes them through playtest(); pass a hand-written scenario otherwise.");
  }
  const unique = (keys: Array<readonly string[] | undefined>): string[] => [...new Set(keys.flatMap((list) => [...(list ?? [])]))];
  const move = unique(bindings.flatMap(([, binding]) => [binding.up, binding.down, binding.left, binding.right]));
  const controls = bindings.filter(([name]) => CONTROL.test(name));
  const actions = unique(bindings.filter(([name]) => !CONTROL.test(name)).map(([, binding]) => binding.keys)).filter((key) => !move.includes(key));
  const firstKey = (pattern: RegExp): string | undefined => controls.find(([name]) => pattern.test(name))?.[1].keys?.[0];
  const pause = firstKey(/pause/iu);
  const restart = firstKey(/restart|retry/iu);
  if (move.length === 0 && actions.length === 0) {
    throw new PlaytestCliUsageError(`explore: no binding names a key to press (${bindings.map(([name]) => name).join(", ")}).`);
  }
  const subject = options.subject ?? (probe.entities.some(({ id }) => id === "player") ? "player" : undefined);
  return {
    assert: {
      diagnostics: DIAGNOSTICS,
      ...(subject === undefined || move.length === 0 ? {} : { movement: { entity: subject, pathLength: 1 } }),
      ...(subject === undefined ? {} : { sightLine: { entity: subject, maxBlockedRatio: 0.02 } }),
      visual: [{ region: { height: 540, minSharpness: 0.3, width: 960, x: 160, y: 90 } }],
    },
    name: `explore-seed-${options.seed}`,
    schemaVersion: 1,
    steps: [
      { actions: actions.length === 0 ? undefined : actions, kind: "explore", label: "explored", move: move.length === 0 ? actions : move, seed: options.seed, ticks: options.ticks },
      ...(pause === undefined ? [] : [
        { holdTicks: 1, kind: "input", label: "paused", press: pause, release: true },
        { kind: "wait", label: "held-paused", release: true, waitTicks: 30 },
        { holdTicks: 1, kind: "input", label: "resumed", press: pause, release: true },
      ]),
      ...(restart === undefined ? [] : [
        { holdTicks: 1, kind: "input", label: "restarted", press: restart, release: true },
        { kind: "wait", label: "settled", release: true, waitTicks: 30 },
      ]),
    ].map((step) => Object.fromEntries(Object.entries(step).filter(([, value]) => value !== undefined))),
    ...(subject === undefined ? {} : { subject }),
    target: "web",
    viewport: { height: 720, width: 1280 },
    warmupFrames: 10,
  };
}

function integerFlag(name: string, value: string | undefined): number {
  const parsed = Number(value);
  if (value === undefined || !Number.isSafeInteger(parsed) || parsed < 0) throw new PlaytestCliUsageError(`explore: ${name} takes a non-negative integer.`);
  return parsed;
}

/** Splits explore's own flags from the runner flags it forwards, then runs the scenario through `run`. */
export async function exploreCommand(argv: readonly string[], run: (argv: string[]) => Promise<number>): Promise<number> {
  const options: IExploreOptions = { seed: 1, ticks: 1800 };
  const forwarded: string[] = [];
  let url: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    const value = argv[index + 1];
    if (flag === "--seed") options.seed = integerFlag(flag, value);
    else if (flag === "--ticks") options.ticks = Math.max(1, integerFlag(flag, value));
    else if (flag === "--subject") {
      if (value === undefined) throw new PlaytestCliUsageError("explore: --subject takes an entity id.");
      options.subject = value;
    } else if (flag === "--url") {
      url = value;
      forwarded.push(flag, value ?? "");
    } else {
      forwarded.push(flag);
      continue;
    }
    index += 1;
  }
  if (url === undefined || url === "") throw new PlaytestCliUsageError("explore: --url is required. Usage: threenative-playtest explore --url <url> [--seed <n>] [--ticks <n>] [--subject <id>]");
  const { probePage } = await import("./probe.js");
  const scenario = exploreScenario(await probePage(url), options);
  const directory = await mkdtemp(join(tmpdir(), "tn-explore-"));
  const file = join(directory, "explore.playtest.json");
  try {
    await writeFile(file, `${JSON.stringify(scenario, null, 2)}\n`);
    return await run(["--scenario", file, ...forwarded]);
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}
