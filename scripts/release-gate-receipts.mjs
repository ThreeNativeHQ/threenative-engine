#!/usr/bin/env node
// PRD-987: `npm-release.yml` runs on a hosted runner with no GPU, so `pnpm release` refuses to
// qualify the Zero Build and the engine folder without a hardware gate receipt. The promotion
// proof's GPU job attaches those receipts; this resolves them for the exact tree being released
// before any setup step (JDK, Android SDK, `pnpm install`, `pnpm build`) has started. A missing
// receipt fails here in seconds instead of after the setup was already paid for.

import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gh } from "./lib/gh.mjs";

export const RECEIPT_PREFIX = "release-gate-receipts-";
export const ZERO_BUILD_RECEIPT = "zero-build-report.json";
export const ENGINE_PAGE_RECEIPT = "engine-page-report.json";

/** The artifact name binds a receipt to the exact source tree, not to a merge-commit sha. */
export function receiptArtifactName(tree) {
  return `${RECEIPT_PREFIX}${tree}`;
}

/** The newest unexpired receipt artifact for this tree, or undefined. */
export function receiptArtifact(listed, tree) {
  const artifacts = listed?.artifacts;
  if (!Array.isArray(artifacts)) return undefined;
  const name = receiptArtifactName(tree);
  return artifacts
    .filter(
      (artifact) =>
        artifact?.name === name &&
        artifact?.expired !== true &&
        Number.isSafeInteger(artifact?.workflow_run?.id),
    )
    .sort((left, right) => String(right?.created_at).localeCompare(String(left?.created_at)))[0];
}

/**
 * The receipt paths this environment already names, when both exist. Returns undefined when either
 * is unset or missing, so the caller falls back to resolving the attached artifact.
 */
export function suppliedReceipts(env = process.env) {
  const zeroBuild = env.TN_ZERO_BUILD_GATE_REPORT;
  const enginePage = env.TN_ENGINE_PAGE_GATE_REPORT;
  if (!zeroBuild || !enginePage) return undefined;
  if (!existsSync(zeroBuild) || !existsSync(enginePage)) return undefined;
  return { zeroBuild, enginePage };
}

/**
 * Resolve the tied gate receipts for `tree`, exporting their paths through `GITHUB_ENV` when the
 * step asks for it. Every miss throws a named refusal; nothing here trusts a report's content,
 * which `release.ts` re-validates against the packed bytes.
 */
export function resolveReceipts({
  tree,
  repository,
  outDir,
  env = process.env,
  run = gh,
  log = console,
}) {
  if (!/^[0-9a-f]{40}$/u.test(tree ?? ""))
    throw new Error(
      `TN_RELEASE_GATE_RECEIPTS_USAGE: tree ${String(tree)} is not a 40-character sha.`,
    );
  const supplied = suppliedReceipts(env);
  if (supplied !== undefined) {
    log.log(`TN_RELEASE_GATE_RECEIPTS: using supplied receipts for tree ${tree}.`);
    return supplied;
  }
  const name = receiptArtifactName(tree);
  const listed = JSON.parse(
    run(["api", `repos/${repository}/actions/artifacts?name=${name}&per_page=10`]),
  );
  const artifact = receiptArtifact(listed, tree);
  if (artifact === undefined)
    throw new Error(
      `TN_RELEASE_GATE_RECEIPTS_MISSING: no ${name} artifact exists for tree ${tree}. Nothing was published and no setup ran. Produce the receipts on a GPU runner (\`pnpm zero-build:gate\` and \`pnpm exec tsx scripts/engine-page-gate.ts --engine <packed dist/engine>\`) and pass them as TN_ZERO_BUILD_GATE_REPORT and TN_ENGINE_PAGE_GATE_REPORT, or attach them from the promotion proof's GPU job.`,
    );
  mkdirSync(outDir, { recursive: true });
  run([
    "run",
    "download",
    String(artifact.workflow_run.id),
    "--repo",
    repository,
    "-n",
    name,
    "-D",
    outDir,
  ]);
  const zeroBuild = join(outDir, ZERO_BUILD_RECEIPT);
  const enginePage = join(outDir, ENGINE_PAGE_RECEIPT);
  for (const [file, variable] of [
    [zeroBuild, "TN_ZERO_BUILD_GATE_REPORT"],
    [enginePage, "TN_ENGINE_PAGE_GATE_REPORT"],
  ]) {
    if (!existsSync(file))
      throw new Error(
        `TN_RELEASE_GATE_RECEIPTS_INCOMPLETE: artifact ${name} has no ${file.slice(outDir.length + 1)} (${variable}). Nothing was published.`,
      );
  }
  if (env.GITHUB_ENV) {
    appendFileSync(env.GITHUB_ENV, `TN_ZERO_BUILD_GATE_REPORT=${zeroBuild}\n`);
    appendFileSync(env.GITHUB_ENV, `TN_ENGINE_PAGE_GATE_REPORT=${enginePage}\n`);
  }
  log.log(`TN_RELEASE_GATE_RECEIPTS: resolved ${name} from artifact ${String(artifact.id)}.`);
  return { zeroBuild, enginePage };
}

function argument(argv, flag) {
  const index = argv.indexOf(flag);
  return index < 0 ? undefined : argv[index + 1];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const tree = argument(argv, "--tree") ?? "";
  const outDir = argument(argv, "--out");
  const repository = process.env.GITHUB_REPOSITORY ?? "";
  try {
    if (outDir === undefined)
      throw new Error("TN_RELEASE_GATE_RECEIPTS_USAGE: --out <directory> is required.");
    resolveReceipts({ tree, repository, outDir });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
