import { describe, expect, it, test } from "vitest";
import { failureDoctor } from "../src/runner/scenario-summary.js";
import { flattenResources } from "../src/runner/probe.js";
import { exploreScenario } from "../src/runner/explore.js";
import { addNonFiniteTransformFailure } from "../src/runner/runner-support.js";
import { validatePlaytestScenario } from "../src/scenario.js";
import type { IStandalonePlaytestReport } from "../src/runner/shared.js";

import { classifyRunnerError, exitCodeForReport } from "../src/runner/cli.js";
import { PlaytestCliUsageError } from "../src/runner/config.js";
import { PlaytestScenarioError } from "../src/scenario.js";

test.each([
  [new PlaytestCliUsageError("Missing scenario path."), "TN_PLAYTEST_CLI_USAGE"],
  [new Error("browserType.launch: Target page, context or browser has been closed"), "TN_PLAYTEST_BROWSER_UNAVAILABLE"],
  [new Error("browserType.launch: Timeout 180000ms exceeded"), "TN_PLAYTEST_BROWSER_UNAVAILABLE"],
  [new Error("page.evaluate: Error: Cannot advance fixed-step clock"), "TN_PLAYTEST_RUNNER_FAILED"],
  [new Error("page.goto: Timeout 15000ms exceeded"), "TN_PLAYTEST_PAGE_UNREACHABLE"],
  [new Error("ENOENT: no such file or directory, open 'playtests/boot-to-play.playtest.json'"), "TN_PLAYTEST_SCENARIO_UNREADABLE"],
  [new Error("Playtest scenario 'playtests/boot-to-play.playtest.json' could not be read."), "TN_PLAYTEST_SCENARIO_UNREADABLE"],
  [new Error("TN_PLAYTEST_CPU_PROFILE_UNSUPPORTED: --cpu-prof is not supported on the android target; use the browser or desktop target."), "TN_PLAYTEST_CPU_PROFILE_UNSUPPORTED"],
  [new Error("TN_PLAYTEST_CPU_PROFILE_WRITE_FAILED: ENOENT: no such file or directory, open '/missing/out.cpuprofile'"), "TN_PLAYTEST_CPU_PROFILE_WRITE_FAILED"],
  [new Error("TN_PLAYTEST_HOST_DISPLAY_UNAVAILABLE: the requested host display requires DISPLAY."), "TN_PLAYTEST_HOST_DISPLAY_UNAVAILABLE"],
  [new Error("TN_PLAYTEST_HOST_DISPLAY_UNAVAILABLE: cannot verify DISPLAY=:0: xdpyinfo spawnSync xdpyinfo ENOENT."), "TN_PLAYTEST_HOST_DISPLAY_UNAVAILABLE"],
] as const)("classifies %s as %s", (error, code) => {
  expect(classifyRunnerError(error, { cwd: "/project" }).code).toBe(code);
});

test("an unavailable host display points to the display and probe rather than the scenario", () => {
  const result = classifyRunnerError(new Error("TN_PLAYTEST_HOST_DISPLAY_UNAVAILABLE: DISPLAY=:0 is unavailable."));
  expect(result.fix.instruction).toContain("DISPLAY");
  expect(result.fix.instruction).toContain("xdpyinfo");
});

test("an invalid scenario keeps its existing diagnostic code", () => {
  const error = new PlaytestScenarioError({
    code: "TN_PLAYTEST_SCENARIO_INVALID",
    message: "invalid scenario",
    severity: "error",
  });

  expect(classifyRunnerError(error).code).toBe("TN_PLAYTEST_SCENARIO_INVALID");
});

test("an unrecognised error gets the unrecognised fix lead", () => {
  const diagnostic = classifyRunnerError(new Error("page.evaluate: Error: Cannot advance"));

  expect(diagnostic.code).toBe("TN_PLAYTEST_RUNNER_FAILED");
  expect(diagnostic.fix.instruction).toContain("Unexpected runner error");
});

test.each([
  [{ pass: true, assertionResults: [] }, 0],
  [{ pass: false, assertionResults: [{ id: "assertion", pass: false }] }, 1],
  [{ pass: false, assertionResults: [{ details: { reason: "not-evaluated" }, id: "diagnostics", pass: false }] }, 2],
  [{ pass: false }, 2],
] as const)("report %o produces exit code %i", (report, exitCode) => {
  expect(exitCodeForReport(report)).toBe(exitCode);
});

describe("failure doctor and probe readout (PRD-958)", () => {
  const failing = (code: string) => ({
    capture: { adapter: { description: "SwiftShader" }, rendererKind: "webgl" },
    diagnostics: [{ code, message: "m", severity: "error" }],
    frames: 3,
    pass: false,
    startup: { phase: "loading", progress: 0.4, rule: "ready" },
  }) as unknown as IStandalonePlaytestReport;

  it("attaches a scene and machine readout to crash, blank, unobserved and no-motion failures only", () => {
    const checks = [{ detail: "no DISPLAY", name: "display", status: "warn" }, { detail: "v22", name: "node", status: "ok" }];
    for (const code of ["TN_PLAYTEST_PAGE_CRASHED", "TN_CAPTURE_BLANK", "TN_PLAYTEST_SCENE_UNOBSERVED", "TN_PLAYTEST_MOVEMENT_ASSERTION_FAILED"]) {
      const doctor = failureDoctor(failing(code), checks);
      expect(doctor?.trigger).toEqual([code]);
      expect(doctor?.machine.map(({ name }) => name)).toEqual(["display"]);
      expect(doctor?.scene).toMatchObject({ adapter: { description: "SwiftShader" }, frames: 3, startup: { phase: "loading" } });
    }
    expect(failureDoctor(failing("TN_PLAYTEST_RESOURCE_ASSERTION_FAILED"), checks)).toBeUndefined();
    expect(failureDoctor({ ...failing("TN_CAPTURE_BLANK"), pass: true }, checks)).toBeUndefined();
  });

  it("flattens resources to dot paths and says when it stopped listing", () => {
    const { paths, truncated } = flattenResources({ Race: { lap: 1, car: { speed: 3 } }, Hud: { lines: Array.from({ length: 20 }, () => 1) } }, 2);
    expect(paths).toEqual({ "Race.car.speed": 3, "Race.lap": 1 });
    expect(truncated).toBe(1);
    expect(flattenResources({ Hud: { lines: Array.from({ length: 20 }, () => 1) } }).paths).toEqual({ "Hud.lines": { length: 20 } });
  });
});

describe("explore and the finite-transform invariant (PRD-958)", () => {
  const probe = {
    entities: [{ id: "player" }, { id: "rival" }],
    inputBindings: {
      jump: { keys: ["Space"] },
      move: { down: ["KeyS"], left: ["KeyA"], right: ["KeyD"], up: ["KeyW", "ArrowUp"] },
      pause: { keys: ["Escape"] },
      restart: { keys: ["KeyR"] },
    },
    url: "http://127.0.0.1:5173",
  };

  it("drives the game's own keys, then pauses, resumes and retries, and the same seed replays the same run", () => {
    const scenario = exploreScenario(probe, { seed: 7, ticks: 600 }) as { assert: Record<string, unknown>; steps: Array<Record<string, unknown>>; subject?: string };
    expect(scenario.steps[0]).toEqual({ actions: ["Space"], kind: "explore", label: "explored", move: ["KeyW", "ArrowUp", "KeyS", "KeyA", "KeyD"], seed: 7, ticks: 600 });
    expect(scenario.steps.slice(1).map(({ label }) => label)).toEqual(["paused", "held-paused", "resumed", "restarted", "settled"]);
    expect(scenario.subject).toBe("player");
    expect(Object.keys(scenario.assert).sort()).toEqual(["diagnostics", "movement", "sightLine", "visual"]);
    const expand = (seed: number) => validatePlaytestScenario(exploreScenario(probe, { seed, ticks: 600 }), "explore.json").steps;
    expect(expand(7)).toEqual(expand(7));
    expect(expand(7)).not.toEqual(expand(8));
  });

  it("refuses a page with no bindings instead of exploring nothing", () => {
    expect(() => exploreScenario({ entities: [], url: "u" }, { seed: 1, ticks: 10 })).toThrow("publishes no InputMap bindings");
  });

  it("fails a run whose last sample holds a NaN or infinite transform, and leaves a finite one alone", () => {
    const report = { assertionResults: [], diagnostics: [], pass: true } as unknown as IStandalonePlaytestReport;
    const broken = addNonFiniteTransformFailure(report, { entities: [{ id: "player", transform: { position: [0, Number.NaN, 0] } }, { id: "rival", transform: { position: [1, 2, 3] } }] });
    expect(broken.pass).toBe(false);
    expect(broken.assertionResults).toEqual([{ details: { entities: ["player"] }, id: "invariants.finiteTransforms", pass: false }]);
    expect(broken.diagnostics[0]?.code).toBe("TN_PLAYTEST_TRANSFORM_NON_FINITE");
    expect(addNonFiniteTransformFailure(report, { entities: [{ id: "rival", transform: { position: [1, 2, 3] } }] })).toBe(report);
  });
});
