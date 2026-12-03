import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { parseStandalonePlaytestArgs } from "../src/runner/config.js";
import { runLogicPlaytest } from "../src/runner/logicRunner.js";

/**
 * `--mode logic` exists for the failure it replaces: a three-lap race proven on a headless WebGPU
 * page ran at 0.27 fps and crashed its SwiftShader device, and the agent spent 40 minutes proving
 * a lap counter. These cases prove the lane from the outside — a real `--logic` module loaded from
 * a project directory, real scenario JSON, real assertion evaluation — and that a scenario the
 * lane cannot observe is refused by name rather than passed.
 */

const HOST = `
const LAP_METRES = 100;
let tick, x, completed, restarts;
const keys = new Set();

function reset() { tick = 0; x = 0; completed = 0; keys.clear(); }
reset();
restarts = 0;

export function createLogicHost() {
  return {
    capabilities: ["runtime.fixedStep", "entity.observe", "runtime.components", "browser.input"],
    advance(ticks) {
      for (let index = 0; index < ticks; index += 1) {
        tick += 1;
        if (keys.has("KeyW")) x += 0.5;
        if (keys.has("KeyR")) { reset(); restarts += 1; continue; }
        const laps = Math.floor(x / LAP_METRES);
        if (laps > completed) completed = laps;
      }
      return ticks;
    },
    input({ type, value }) {
      if (type === "press") keys.add(value); else keys.delete(value);
    },
    observe() {
      return {
        clock: { mode: "fixed-step", tick },
        components: { race: { completed, restarts } },
        entities: [{ id: "player", transform: { position: [x, 0, 0] } }],
      };
    },
  };
}
`;

interface ILogicScenarioFile {
  readonly assert: Record<string, unknown>;
  readonly artifacts: { readonly screenshots: false };
  readonly name: string;
  readonly schemaVersion: 1;
  readonly steps: readonly unknown[];
  readonly subject: string;
  readonly target: string;
  readonly viewport: { readonly height: number; readonly width: number };
  readonly warmupFrames: number;
}

/** A scenario the logic lane can evaluate: fixed ticks, keys, simulation state. */
function logicScenario(name: string, steps: readonly unknown[]): ILogicScenarioFile {
  return {
    assert: {
      components: [{ component: "completed", entity: "race", gte: 0 }],
      diagnostics: {
        consoleErrorsOptOutReason:
          "Logic mode boots no page, so there is no browser console to read.",
        networkErrorsOptOutReason: "Logic mode opens no network; the lane has no network channel.",
        noConsoleErrors: false,
        noNetworkErrors: false,
        noRuntimeDiagnostics: false,
        runtimeDiagnosticsOptOutReason: "Logic mode presents no frames, so no runtime diagnostic exists.",
      },
    },
    artifacts: { screenshots: false },
    name,
    schemaVersion: 1,
    steps,
    subject: "player",
    target: "web",
    viewport: { height: 720, width: 1280 },
    warmupFrames: 0,
  };
}

/** A scenario that proves movement, so neither its assertion nor the run is vacuously green. */
function movingScenario(name: string): ILogicScenarioFile {
  const base = logicScenario(name, [{ holdTicks: 4, kind: "input", press: "KeyW", release: true }]);
  return {
    ...base,
    assert: { diagnostics: base.assert.diagnostics, movement: { entity: "player", minDistance: 1 } },
  };
}

async function project(
  scenarios: Readonly<Record<string, ILogicScenarioFile>>,
  host: string = HOST,
): Promise<string> {
  const directory = await makeTempDir("tn-logic-run-");
  await writeFile(join(directory, "logic-host.mjs"), host);
  await mkdir(join(directory, "playtests"), { recursive: true });
  for (const [file, scenario] of Object.entries(scenarios)) {
    await writeFile(join(directory, "playtests", file), `${JSON.stringify(scenario, null, 2)}\n`);
  }
  return directory;
}

function config(projectPath: string, scenarioPath: string) {
  return {
    artifactDirectory: join(projectPath, "artifacts"),
    headless: true,
    logicPath: "logic-host.mjs",
    mode: "logic" as const,
    projectPath,
    scenarioPath,
    timeoutMs: 5_000,
    trace: false,
    url: "",
  };
}

test("a three-lap scenario runs its fixed steps in this process, well under ten seconds", async () => {
  const directory = await project({
    "laps.playtest.json": {
      ...logicScenario("laps", [{ holdTicks: 600, kind: "input", press: "KeyW", release: true }]),
      assert: {
        ...logicScenario("laps", []).assert,
        components: [{ component: "completed", entity: "race", gte: 3 }],
        movement: { entity: "player", minDistance: 200 },
      },
    },
  });
  const startedAt = Date.now();
  const report = await runLogicPlaytest(config(directory, "playtests/laps.playtest.json"));
  const wallMs = Date.now() - startedAt;

  expect(report.pass, JSON.stringify(report.assertionResults)).toBe(true);
  expect(report.target).toBe("logic");
  // No page booted, so nothing about a browser is on the report: a logic run is not a render run
  // pretending to be one.
  expect(report.capture).toBeUndefined();
  expect(report.startup).toBeUndefined();
  expect(report.logic?.ticks).toBe(600);
  expect(report.logic?.entry).toBe("logic-host.mjs");
  expect(report.frames).toBe(600);
  // The report names the movement bound the scenario asked for, and the tick count it actually
  // advanced: a reader comparing `after.frame` with `before.frame` must not be told the scenario
  // had one step and the world moved a metre in it.
  expect(report.movementThreshold).toBe(200);
  expect(report.before?.frame).toBe(0);
  expect(report.after?.frame).toBe(600);
  expect(wallMs).toBeLessThan(10_000);
  expect(report.logic?.elapsedMs).toBeLessThan(10_000);
});

test("counts hold plus wait ticks and replaces held keys with an input array", async () => {
  const directory = await project({
    "keys.playtest.json": logicScenario("keys", [
      { holdTicks: 2, kind: "input", press: "KeyW", waitTicks: 2 },
      { holdTicks: 2, kind: "input", press: ["KeyA"], release: true },
      { kind: "wait", waitTicks: 2 },
    ]),
  });
  const report = await runLogicPlaytest(config(directory, "playtests/keys.playtest.json"));
  expect(report.logic?.ticks).toBe(8);
  expect(report.movementDelta).toEqual([2, 0, 0]);
});

test("refuses keyboard steps if the host has no input method", async () => {
  const withoutInput = HOST.replace("export function createLogicHost", "function createLogicHost");
  const directory = await project(
    { "keys.playtest.json": movingScenario("keys") },
    `${withoutInput}\nexport default () => ({ ...createLogicHost(), input: undefined });\n`,
  );
  const report = await runLogicPlaytest(config(directory, "playtests/keys.playtest.json"));
  expect(report.diagnostics.map(({ code }) => code)).toContain("TN_PLAYTEST_CAPABILITY_MISSING");
  expect(report.logic?.ticks).toBe(0);
});

test("loads TypeScript logic without starting the game's Vite preview plugins", async () => {
  const directory = await project({
    "step.playtest.json": logicScenario("step", [
      { holdTicks: 1, kind: "input", press: "KeyW", release: true },
    ]),
  });
  const resolve = createRequire(import.meta.url).resolve;
  await mkdir(join(directory, "node_modules"));
  await symlink(dirname(resolve("vite/package.json")), join(directory, "node_modules", "vite"));
  await writeFile(join(directory, "fixture.ts"), HOST);
  await writeFile(join(directory, "logic-host.ts"), 'export { createLogicHost } from "./fixture.js";\n');
  await writeFile(join(directory, "vite.config.mjs"), 'throw new Error("preview config ran");\n');

  const report = await runLogicPlaytest({
    ...config(directory, "playtests/step.playtest.json"),
    logicPath: "logic-host.ts",
  });
  expect(report.logic?.ticks).toBe(1);
  expect(report.capture).toBeUndefined();
});

test("a module that defaults its factory on the namespace still loads", async () => {
  const directory = await project(
    { "default.playtest.json": movingScenario("default") },
    HOST.replace("export function createLogicHost()", "export default function createLogicHost()"),
  );
  const report = await runLogicPlaytest(config(directory, "playtests/default.playtest.json"));
  expect(report.pass, JSON.stringify(report.assertionResults)).toBe(true);
  expect(report.logic?.ticks).toBe(4);
});

test("a named createLogicHost wins over the module default", async () => {
  const directory = await project(
    { "named.playtest.json": movingScenario("named") },
    `${HOST}\nexport default () => {\n  throw new Error("the default factory ran beside a named export");\n};\n`,
  );
  const report = await runLogicPlaytest(config(directory, "playtests/named.playtest.json"));
  expect(report.pass, JSON.stringify(report.assertionResults)).toBe(true);
  expect(report.logic?.ticks).toBe(4);
});

test("a host that does not declare a capabilities string array is a module-contract error", async () => {
  const scenario = { "caps.playtest.json": logicScenario("caps", [{ kind: "wait", waitTicks: 1 }]) };
  const missing = await project(
    scenario,
    HOST.replace('    capabilities: ["runtime.fixedStep", "entity.observe", "runtime.components", "browser.input"],\n', ""),
  );
  await expect(runLogicPlaytest(config(missing, "playtests/caps.playtest.json")))
    .rejects.toThrow(/TN_PLAYTEST_LOGIC_MODULE.*array of strings/u);
  const notStrings = await project(
    scenario,
    HOST.replace(
      '"runtime.fixedStep", "entity.observe", "runtime.components", "browser.input"',
      '"runtime.fixedStep", 42',
    ),
  );
  await expect(runLogicPlaytest(config(notStrings, "playtests/caps.playtest.json")))
    .rejects.toThrow(/TN_PLAYTEST_LOGIC_MODULE.*array of strings/u);
});

test("the logic module loader declares no HMR websocket", async () => {
  const directory = await project({
    "serve.playtest.json": logicScenario("serve", [{ kind: "wait", waitTicks: 1 }]),
  });
  await mkdir(join(directory, "node_modules", "vite"), { recursive: true });
  await writeFile(
    join(directory, "node_modules", "vite", "package.json"),
    JSON.stringify({ exports: "./index.js", name: "vite", type: "module", version: "0.0.0" }),
  );
  // A recorder, not a bundler: this pins the options the loader hands Vite. Vite's own
  // `server.hmr: false` leaves the WebSocket server bound (measured: :24678 still open on
  // 8.2.0), and `server.ws: false` is what closes it, so both must be declared.
  const recorded = join(directory, "node_modules", "vite", "recorded-options.json");
  await writeFile(
    join(directory, "node_modules", "vite", "index.js"),
    [
      'import { writeFileSync } from "node:fs";',
      'import { pathToFileURL } from "node:url";',
      "export async function createServer(options) {",
      `  writeFileSync(${JSON.stringify(recorded)}, JSON.stringify(options));`,
      "  return {",
      "    close: async () => {},",
      "    ssrLoadModule: (url) => import(pathToFileURL(url).href),",
      "  };",
      "}",
      "",
    ].join("\n"),
  );
  const report = await runLogicPlaytest(config(directory, "playtests/serve.playtest.json"));
  expect(report.logic?.ticks).toBe(1);
  const options = JSON.parse(await readFile(recorded, "utf8")) as { server?: Record<string, unknown> };
  expect(options.server).toMatchObject({ hmr: false, middlewareMode: true, ws: false });
});

test("restart resets the state the laps were counted on", async () => {
  const directory = await project({
    "restart.playtest.json": {
      ...logicScenario("restart", []),
      assert: {
        ...logicScenario("restart", []).assert,
        components: [
          // The proof of the reset is the counter that moved: `restarts` was 0 and is now 1.
          { component: "restarts", entity: "race", gte: 1 },
          // `completed` is the state the reset must clear, and it is asserted at zero rather than
          // watched: a lap counter left at 2 after a restart is the defect this scenario exists for.
          {
            allowTrivial:
              "The reset's movement is proven by `restarts`; this assertion states the value it must clear to.",
            component: "completed",
            entity: "race",
            lte: 0,
          },
        ],
      },
      steps: [
        { holdTicks: 420, kind: "input", press: "KeyW", release: true },
        { holdTicks: 1, kind: "input", press: "KeyR", release: true },
        { kind: "wait", waitTicks: 2 },
      ],
    },
  });
  const report = await runLogicPlaytest(config(directory, "playtests/restart.playtest.json"));
  expect(report.pass, JSON.stringify(report.assertionResults)).toBe(true);
  expect(report.after?.position[0]).toBe(0);
});

test("an assertion the lane cannot observe fails by name instead of passing", async () => {
  const directory = await project({
    "visual.playtest.json": {
      ...logicScenario("visual", [{ kind: "wait", waitTicks: 2 }]),
      assert: {
        diagnostics: {
          consoleErrorsOptOutReason: "Logic mode boots no page, so there is no browser console to read.",
          noConsoleErrors: false,
        },
        visual: [{ region: { height: 720, minNonblankPixelRatio: 0.01, width: 1280, x: 0, y: 0 } }],
      },
    },
  });
  const report = await runLogicPlaytest(config(directory, "playtests/visual.playtest.json"));
  expect(report.pass).toBe(false);
  expect(report.diagnostics[0]?.code).toBe("TN_PLAYTEST_CAPABILITY_MISSING");
  expect(report.diagnostics[0]?.message).toContain("browser.screenshot");
});

test("a browser-only step is refused naming the step and the field", async () => {
  const directory = await project({
    "click.playtest.json": logicScenario("click", [
      { at: { x: 10, y: 10 }, kind: "click", release: true },
    ]),
  });
  const report = await runLogicPlaytest(config(directory, "playtests/click.playtest.json"));
  expect(report.pass).toBe(false);
  expect(report.diagnostics[0]?.code).toBe("TN_PLAYTEST_UNSUPPORTED_ON_TARGET");
  expect(report.diagnostics[0]?.message).toContain("click");
});

test("a host that advances fewer ticks than the scenario counted fails the run", async () => {
  const directory = await project({
    "short.playtest.json": logicScenario("short", [{ kind: "wait", waitTicks: 10 }]),
  });
  await writeFile(
    join(directory, "logic-host.mjs"),
    `${HOST.replace("return ticks;", "return Math.max(0, ticks - 1);")}`,
  );
  await expect(runLogicPlaytest(config(directory, "playtests/short.playtest.json")))
    .rejects.toThrow(/TN_PLAYTEST_LOGIC_ADVANCE_SHORT/u);
});

test("--mode logic needs a module, and --logic needs the mode", () => {
  const base = ["playtests/laps.playtest.json", "--url", "http://127.0.0.1:5173"];
  expect(parseStandalonePlaytestArgs([...base, "--mode", "logic", "--logic", "src/logic.ts"], "/project"))
    .toMatchObject({ logicPath: "src/logic.ts", mode: "logic" });
  expect(() => parseStandalonePlaytestArgs([...base, "--logic", "src/logic.ts"], "/project"))
    .toThrow(/--logic needs --mode logic/u);
  expect(() => parseStandalonePlaytestArgs([...base, "--mode", "browserless"], "/project"))
    .toThrow(/Unknown mode 'browserless'/u);
  // `--mode scenario` is the advertised name of the default lane, not an unknown mode.
  const scenarioMode = parseStandalonePlaytestArgs([...base, "--mode", "scenario"], "/project");
  expect(scenarioMode.mode).toBeUndefined();
  expect(scenarioMode.logicPath).toBeUndefined();
  expect(() => parseStandalonePlaytestArgs([...base, "--mode", "scenario", "--logic", "src/logic.ts"], "/project"))
    .toThrow(/--logic needs --mode logic/u);
  expect(() => parseStandalonePlaytestArgs([...base, "--target", "desktop", "--mode", "logic", "--logic", "src/logic.ts"], "/project"))
    .toThrow(/cannot follow --target desktop/u);
});
