/**
 * Fails when a `threenative-*` package that this repo pins from npm is older than npm's `latest`.
 * Those packages ship from their own repos (the asset and sculpt MCP servers), so a release there
 * moves nothing here until somebody bumps the pin, and nobody was told when they forgot.
 * It runs in `release:prepare` and in the nightly audit, never on a pull request: a publish
 * elsewhere would turn every open PR red.
 */
import fs from "node:fs";
import path from "node:path";
import { type RegistryLookup, npmLookup } from "./check-publish-state.js";

const REPO = path.resolve(import.meta.dirname, "..");
const EXACT = /^\d+\.\d+\.\d+$/u;

export interface IStalePin {
  readonly name: string;
  readonly pinned: string;
  readonly latest: string;
}

/** Each pinned external package that npm has moved past. Unreachable npm throws. */
export function stalePins(repo: string, lookup: RegistryLookup): readonly IStalePin[] {
  const core = JSON.parse(
    fs.readFileSync(path.join(repo, "packages", "core", "package.json"), "utf8"),
  ) as { dependencies?: Record<string, string> };
  const stale: IStalePin[] = [];
  for (const [name, pinned] of Object.entries(core.dependencies ?? {})) {
    if (!name.startsWith("threenative-") || !EXACT.test(pinned)) continue;
    const facts = lookup(name);
    if (facts.state === "unreachable")
      throw new Error(
        `TN_EXTERNAL_PIN_REGISTRY_UNREACHABLE: could not read the npm latest version of ${name}.`,
      );
    if (facts.state === "present" && facts.version !== undefined && facts.version !== pinned)
      stale.push({ name, pinned, latest: facts.version });
  }
  return stale;
}

/** One line per pinned external package that npm has moved past. Unreachable npm throws. */
export function externalPinFindings(repo: string, lookup: RegistryLookup): readonly string[] {
  return stalePins(repo, lookup).map(
    ({ name, pinned, latest }) =>
      `${name} is pinned at ${pinned}, npm latest is ${latest}. Bump the pin in packages/core/package.json, then run pnpm install and pnpm tsx scripts/capture-asset-mcp-tools.ts.`,
  );
}

/** `release:prepare` moves each stale pin to npm latest, so an MCP release reaches the next cohort
 * without anybody being told. It rewrites the dependency and the `MCP_PACKAGES` fallback version. */
export function bumpExternalPins(repo: string, lookup: RegistryLookup): readonly IStalePin[] {
  const stale = stalePins(repo, lookup);
  const files = [
    path.join(repo, "packages", "core", "package.json"),
    path.join(repo, "packages", "core", "mcp", "servers.mjs"),
    // The no-install `npx -y <name>@<version>` commands (`scripts/__tests__/agent-guides.spec.ts`).
    path.join(repo, "docs", "guides", "agents.md"),
  ];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    let text = fs.readFileSync(file, "utf8");
    for (const { name, pinned, latest } of stale) {
      const at = (prefix: string) =>
        new RegExp(`(${prefix.replaceAll(".", "\\.")})"${pinned.replaceAll(".", "\\.")}"`, "u");
      text = text
        .replace(at(`"${name}"\\s*:\\s*`), `$1"${latest}"`)
        .replace(at(`name: "${name}", version: `), `$1"${latest}"`)
        .replaceAll(`${name}@${pinned}`, `${name}@${latest}`);
    }
    fs.writeFileSync(file, text);
  }
  return stale;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const findings = externalPinFindings(REPO, npmLookup(REPO));
  for (const finding of findings) process.stderr.write(`TN_EXTERNAL_PIN_STALE: ${finding}\n`);
  if (findings.length === 0) process.stdout.write("External pins match npm latest.\n");
  process.exitCode = findings.length === 0 ? 0 : 1;
}
