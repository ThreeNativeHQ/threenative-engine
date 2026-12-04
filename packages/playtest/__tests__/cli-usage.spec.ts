import { makeTempDir } from "../../../test-support/temp-dir.js";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { main } from "../src/runner/cli.js";
import { CaptureLockTimeoutError } from "../src/runner/captureLock.js";
import { formatUsage, PLAYTEST_FLAGS } from "../src/runner/config.js";

const { runStandalonePlaytests } = vi.hoisted(() => ({ runStandalonePlaytests: vi.fn() }));

vi.mock("../src/runner/runner.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/runner/runner.js")>();
  return { ...actual, runStandalonePlaytests };
});

afterEach(() => {
  process.exitCode = undefined;
  runStandalonePlaytests.mockReset();
});

test("--help exits 0 and documents every validated flag", async () => {
  const output: string[] = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  let exitCode: number;
  try {
    exitCode = await main(["--help"]);
  } finally {
    process.stdout.write = originalWrite;
  }
  const stdout = output.join("");

  expect(exitCode).toBe(0);
  expect(stdout).toContain("init");
  expect(stdout).toContain("Exit codes:");
  for (const [flag, details] of Object.entries(PLAYTEST_FLAGS)) {
    expect(stdout).toContain(flag);
    expect(stdout).toContain(`default: ${details.default}`);
  }
  expect(stdout).toBe(formatUsage());
});

async function scenarioArguments(): Promise<string[]> {
  const project = await makeTempDir("playtest-cli-batch-");
  await writeFile(join(project, "one.playtest.json"), "{}");
  await writeFile(join(project, "two.playtest.json"), "{}");
  return ["--project", project, "--scenario", "*.playtest.json"];
}

function report(pass: boolean, diagnostics: Array<{ code: string; message?: string; severity?: string }> = []) {
  return { assertionResults: [{ id: "movement", pass }], diagnostics, pass };
}

test("the project's typecheck and lint run beside the scenarios, and a failing one still fails the run (PRD-958)", async () => {
  // An installed game's typecheck + lint took 5.9 s on racing before any browser started.
  const project = await makeTempDir("playtest-cli-check-");
  await writeFile(join(project, "one.playtest.json"), "{}");
  await writeFile(join(project, "package.json"), JSON.stringify({
    name: "checked",
    private: true,
    scripts: {
      lint: "node -e \"setTimeout(() => { console.error('lint: 1 error'); process.exit(1); }, 300)\"",
      typecheck: "node -e \"setTimeout(() => {}, 1500)\"",
    },
  }));
  const started = Date.now();
  let scenariosStartedAfterMs = -1;
  runStandalonePlaytests.mockImplementationOnce(async () => {
    scenariosStartedAfterMs = Date.now() - started;
    return [report(true)];
  });

  const { exitCode, stdout } = await runCapturing(["--project", project, "--scenario", "one.playtest.json"]);

  expect(scenariosStartedAfterMs).toBeGreaterThanOrEqual(0);
  expect(scenariosStartedAfterMs).toBeLessThan(1000);
  expect(exitCode).toBe(1);
  expect(stdout).not.toContain("\"pass\":true");
});

test("batch CLI verdict preserves the worst assertion exit code", async () => {
  runStandalonePlaytests.mockResolvedValueOnce([report(false), report(true)]);
  process.exitCode = 0;

  const exitCode = await main(await scenarioArguments());

  expect(exitCode).toBe(1);
  expect(process.exitCode).toBe(1);
});

test("batch CLI verdict preserves the framebuffer-window exit code", async () => {
  runStandalonePlaytests.mockResolvedValueOnce([
    report(true),
    report(false, [{ code: "TN_PLAYTEST_FRAMEBUFFER_WINDOW_NOT_REACHED" }]),
  ]);
  process.exitCode = 0;

  const exitCode = await main(await scenarioArguments());

  expect(exitCode).toBe(2);
  expect(process.exitCode).toBe(2);
});

test("CLI keeps capture-lock timeout at exit 75", async () => {
  runStandalonePlaytests.mockRejectedValueOnce(new CaptureLockTimeoutError("pid 7", 2, 500));
  const errors: string[] = [];
  const originalWrite = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    errors.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  process.exitCode = 0;
  try {
    const exitCode = await main(await scenarioArguments());
    expect(exitCode).toBe(75);
    expect(process.exitCode).toBe(75);
  } finally {
    process.stderr.write = originalWrite;
  }
  expect(errors.join("")).toContain("NOT a test failure");
});

test("CLI includes the original callsite when report serialization throws", async () => {
  function serializeEvidence(): never {
    throw new RangeError("Invalid string length while serializing report");
  }
  runStandalonePlaytests.mockResolvedValueOnce([{
    ...report(true),
    evidence: { toJSON: serializeEvidence },
  }]);
  const errors: string[] = [];
  const originalWrite = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    errors.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  let exitCode: number;
  try {
    exitCode = await main(await scenarioArguments());
  } finally {
    process.stderr.write = originalWrite;
  }

  const diagnostic = JSON.parse(errors.join("")) as { diagnostics: Array<{ code: string; message: string }> };
  expect(exitCode).toBe(2);
  expect(diagnostic.diagnostics[0]?.code).toBe("TN_PLAYTEST_RUNNER_FAILED");
  expect(diagnostic.diagnostics[0]?.message).toContain("Invalid string length while serializing report");
  expect(diagnostic.diagnostics[0]?.message).toContain("serializeEvidence");
});

test("CLI includes the original callsite when an async runner operation rejects", async () => {
  async function failAsyncRunnerOperation(): Promise<never> {
    throw new Error("async settlement operation failed");
  }
  const failure = await failAsyncRunnerOperation().catch((error: unknown) => error);
  runStandalonePlaytests.mockRejectedValueOnce(failure);
  const errors: string[] = [];
  const originalWrite = process.stderr.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    errors.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  let exitCode: number;
  try {
    exitCode = await main(await scenarioArguments());
  } finally {
    process.stderr.write = originalWrite;
  }

  const diagnostic = JSON.parse(errors.join("")) as { diagnostics: Array<{ code: string; message: string }> };
  expect(exitCode).toBe(2);
  expect(diagnostic.diagnostics[0]?.code).toBe("TN_PLAYTEST_RUNNER_FAILED");
  expect(diagnostic.diagnostics[0]?.message).toContain("async settlement operation failed");
  expect(diagnostic.diagnostics[0]?.message).toContain("failAsyncRunnerOperation");
});

async function runCapturing(args: string[]): Promise<{ exitCode: number; stdout: string }> {
  const output: string[] = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    return { exitCode: await main(args), stdout: output.join("") };
  } finally {
    process.stdout.write = originalWrite;
  }
}

// Each test gets its own directory: the CLI writes report.full.json there, and a directory shared
// across tests is recreated by that write after the earlier test removed it.
let artifactRoot = "";
beforeEach(async () => {
  artifactRoot = await makeTempDir("playtest-cli-artifacts-");
});
function bigReport(pass: boolean) {
  return {
    ...report(pass, [
      { code: "TN_WARN", message: "same", severity: "warning" },
      { code: "TN_WARN", message: "same", severity: "warning" },
    ]),
    after: { frame: 9, position: [1, 2, 3] },
    artifactDirectory: artifactRoot,
    frames: 9,
    movementDelta: [1, 0, 0],
    observations: { console: [], resources: { score: { after: { points: 3 } } }, blob: "x".repeat(200_000) },
    scenario: "big",
  };
}

test("--summary prints a compact verdict, --out keeps the report under 64 KB and the full one beside the artifacts", async () => {
  runStandalonePlaytests.mockResolvedValueOnce([bigReport(false)]);
  const outFile = join(await makeTempDir("playtest-cli-out-"), "full.json");

  const { exitCode, stdout } = await runCapturing([...await scenarioArguments(), "--summary", "--out", outFile]);

  expect(exitCode).toBe(1);
  expect(Buffer.byteLength(stdout)).toBeLessThan(4096);
  const summary = JSON.parse(stdout) as { out: string; pass: boolean; scenarios: Array<Record<string, unknown>> };
  expect(summary.pass).toBe(false);
  expect(summary.out).toBe(outFile);
  expect(summary.scenarios[0]).toMatchObject({
    artifactDirectory: artifactRoot,
    diagnosticDetails: [{ code: "TN_WARN", count: 2, message: "same" }],
    failed: ["movement"],
    finalState: { after: { frame: 9 }, resources: { score: '{"points":3}' } },
    movementDelta: [1, 0, 0],
  });
  const out = await readFile(outFile, "utf8");
  expect(Buffer.byteLength(out)).toBeLessThanOrEqual(64 * 1024);
  const slim = JSON.parse(out) as { fullReport: string; omittedObservations: Record<string, number> };
  expect(slim.omittedObservations).toHaveProperty("blob");
  expect(slim.fullReport).toBe(join(artifactRoot, "report.full.json"));
  const full = JSON.parse(await readFile(slim.fullReport, "utf8")) as { observations: { blob: string } };
  expect(full.observations.blob).toHaveLength(200_000);
});

test("--summary stays under 4 KB for a failing run with 50+ long error diagnostics and many failed assertions", async () => {
  const diagnostics = Array.from({ length: 60 }, (_, index) => ({ code: `TN_ERR_${index}`, message: `error ${index} ${"m".repeat(500)}`, severity: "error" }));
  const failing = {
    ...bigReport(false),
    assertionResults: Array.from({ length: 40 }, (_, index) => ({ details: { why: "d".repeat(500) }, id: `assertion-${index}-${"i".repeat(200)}`, pass: false })),
    diagnostics,
  };
  runStandalonePlaytests.mockResolvedValueOnce([failing]);

  const { stdout } = await runCapturing([...await scenarioArguments(), "--summary"]);

  expect(Buffer.byteLength(stdout)).toBeLessThan(4096);
  const [scenario] = (JSON.parse(stdout) as { scenarios: Array<Record<string, unknown>> }).scenarios;
  expect(scenario).not.toHaveProperty("reasons");
  expect(scenario).not.toHaveProperty("diagnostics");
  expect(scenario).toMatchObject({ failedTotal: 40, diagnosticKinds: 60 });
});

test("--summary over 10+ scenarios keeps stdout under 4 KB, failing scenarios first, with a count and an --out pointer", async () => {
  const many = Array.from({ length: 40 }, (_, index) => ({ ...bigReport(index % 5 !== 0), scenario: `s${index}` }));
  runStandalonePlaytests.mockResolvedValueOnce(many);
  const outFile = join(await makeTempDir("playtest-cli-out-"), "full.json");

  const { stdout } = await runCapturing([...await scenarioArguments(), "--summary", "--out", outFile]);

  expect(Buffer.byteLength(stdout)).toBeLessThan(4096);
  const summary = JSON.parse(stdout) as { omitted: number; note: string; out: string; scenarios: Array<{ pass: boolean; scenario: string }> };
  expect(summary.out).toBe(outFile);
  expect(summary.omitted).toBeGreaterThan(0);
  expect(summary.scenarios.length + summary.omitted).toBe(40);
  expect(summary.note).toContain("--out");
  // Eight of the forty fail, and every failing scenario is listed before any passing one.
  expect(summary.scenarios.slice(0, 8).map(({ scenario }) => scenario).sort()).toEqual(["s0", "s10", "s15", "s20", "s25", "s30", "s35", "s5"]);
  expect(summary.scenarios.slice(0, 8).every(({ pass }) => !pass)).toBe(true);
});

test("--no-observations drops observations from stdout and --out, exit code is kept", async () => {
  runStandalonePlaytests.mockResolvedValueOnce([bigReport(true)]);
  const outFile = join(await makeTempDir("playtest-cli-out-"), "slim.json");

  const { exitCode, stdout } = await runCapturing([...await scenarioArguments(), "--no-observations", "--out", outFile]);

  expect(exitCode).toBe(0);
  expect(stdout).not.toContain("observations");
  expect(await readFile(outFile, "utf8")).not.toContain("observations");
});

test("--full-report keeps every observation inline; the default slims the same report", async () => {
  runStandalonePlaytests.mockResolvedValueOnce([bigReport(true)]);
  const { stdout } = await runCapturing([...await scenarioArguments(), "--full-report"]);
  expect(JSON.parse(stdout)).toMatchObject({ observations: { blob: "x".repeat(200_000) } });
  runStandalonePlaytests.mockResolvedValueOnce([bigReport(true)]);
  const slim = JSON.parse((await runCapturing(await scenarioArguments())).stdout) as { observations: Record<string, unknown> };
  expect(slim.observations).not.toHaveProperty("blob");
});

test("validate parses scenarios without a browser and exits 2 on the first invalid one (PRD-958)", async () => {
  const directory = await makeTempDir("playtest-validate-");
  const base = { assert: { diagnostics: { noConsoleErrors: true } }, name: "ok", schemaVersion: 1, steps: [{ holdTicks: 4, press: "KeyW", release: true }] };
  await writeFile(join(directory, "ok.json"), JSON.stringify(base));
  await writeFile(join(directory, "bad.json"), JSON.stringify({ ...base, assert: { resources: [{ id: "Race", path: "lap", gte: 0, atSteps: [{ label: "x", atLeast: 1 }] }] } }));
  const output: string[] = [];
  const originalWrite = process.stdout.write;
  process.stdout.write = ((chunk: string | Uint8Array) => {
    output.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  try {
    expect(await main(["validate", join(directory, "ok.json")])).toBe(0);
    expect(await main(["validate", join(directory, "ok.json"), join(directory, "bad.json")])).toBe(2);
  } finally {
    process.stdout.write = originalWrite;
  }
  const last = JSON.parse(output.at(-1)!) as { pass: boolean; scenarios: Array<{ error?: { message: string }; pass: boolean }> };
  expect(last.pass).toBe(false);
  expect(last.scenarios.map(({ pass }) => pass)).toEqual([true, false]);
  expect(last.scenarios[1]!.error!.message).toContain("atLeast");
  expect(runStandalonePlaytests).not.toHaveBeenCalled();
});

test("the validate module never reaches Playwright, so the bin answers before it loads (PRD-958)", async () => {
  const source = await readFile(new URL("../src/runner/validate.ts", import.meta.url), "utf8");
  expect(source).not.toMatch(/from "(playwright|\.\/runner\.js|\.\/cli\.js)"/u);
  const bin = await readFile(new URL("../src/runner/bin.ts", import.meta.url), "utf8");
  expect(bin).toMatch(/argv\[0\] === "validate"/u);
});
