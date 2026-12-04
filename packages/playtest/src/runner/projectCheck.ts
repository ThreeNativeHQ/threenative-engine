import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { playtestDiagnostic, type IPlaytestProtocolDiagnostic } from "../diagnostics.js";

/** The project's own scripts a scenario run waits on, in order. */
const CHECK_SCRIPTS = ["typecheck", "lint"] as const;
const OUTPUT_TAIL_BYTES = 4000;

function insideWorkspace(projectPath: string): boolean {
  for (let directory = projectPath; ; directory = dirname(directory)) {
    if (existsSync(join(directory, "pnpm-workspace.yaml"))) return true;
    if (dirname(directory) === directory) return false;
  }
}

/**
 * An installed game's typecheck and lint carry the framework's guardrails (hot-callback allocation,
 * hand-written engine seams, unselected UI state). An agent that only ever runs playtests skips them,
 * so a playtest of an installed project runs them first and a failure fails the run: a weak model
 * finished a "passing" game with two lint errors it never saw (wm-platformer-2, 2026-11-13).
 *
 * A project inside a pnpm workspace (this repository's examples) keeps its own gates, and a project
 * with neither script (plain Three.js) has nothing to run.
 */
export async function runProjectCheck(projectPath: string): Promise<IPlaytestProtocolDiagnostic | undefined> {
  if (insideWorkspace(projectPath)) return undefined;
  const manifestPath = join(projectPath, "package.json");
  if (!existsSync(manifestPath)) return undefined;
  const scripts = (JSON.parse(readFileSync(manifestPath, "utf8")) as { scripts?: Record<string, string> }).scripts ?? {};
  const manager = existsSync(join(projectPath, "pnpm-lock.yaml")) ? "pnpm" : "npm";
  // The scripts are independent, so they run at once; the first failing one, in order, is reported.
  const runs = await Promise.all(CHECK_SCRIPTS.filter((script) => scripts[script] !== undefined).map(async (script) => ({ script, ...await runScript(manager, script, projectPath) })));
  const failed = runs.find(({ status }) => status !== 0);
  if (failed === undefined) return undefined;
  return playtestDiagnostic(
    "TN_PLAYTEST_CHECK_FAILED",
    `\`${manager} run ${failed.script}\` failed (exit ${failed.status ?? "none"}), so the run fails whatever its scenarios reported:\n${failed.output.slice(-OUTPUT_TAIL_BYTES)}`,
    `Fix what \`${manager} run ${failed.script}\` reports, then rerun. \`--skip-check\` skips this check and says so.`,
  );
}

/** Never rejects: a script that cannot start is a failed check with the error as its output. */
function runScript(manager: string, script: string, cwd: string): Promise<{ output: string; status: number | null }> {
  return new Promise((resolve) => {
    const chunks: string[] = [];
    const child = spawn(manager, ["run", "--silent", script], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => chunks.push(String(chunk)));
    child.stderr.on("data", (chunk) => chunks.push(String(chunk)));
    child.once("error", (error) => resolve({ output: `${chunks.join("")}${String(error)}`.trim(), status: null }));
    child.once("close", (status) => resolve({ output: chunks.join("").trim(), status }));
  });
}
