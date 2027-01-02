import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const exampleRoot = path.join(repoRoot, "examples/strata-terrain-preview");
const specsRoot = path.join(exampleRoot, "__tests__");

/** The vitest instance's CLI filters: undefined when the run selects the whole config. */
interface IProject {
  readonly vitest?: { readonly filenamePattern?: readonly string[] };
}

/** Whether this run selects any of the Strata example's specs, the only files that read its bake. */
function selectsStrata(filters: readonly string[] | undefined): boolean {
  if (filters === undefined) return true;
  const specs = readdirSync(specsRoot)
    .filter((name) => name.endsWith(".spec.ts"))
    .map((name) => path.relative(repoRoot, path.join(specsRoot, name)).toLowerCase());
  return filters.some((filter) => {
    const absolute = path.isAbsolute(filter) ? path.relative(repoRoot, filter) : filter;
    const needle = absolute.toLowerCase();
    return specs.some((spec) => spec.includes(needle));
  });
}

/**
 * The Strata example's specs read generated world files (`baked.json`, `horizon.json`). `pnpm test`
 * and CI bake them before running vitest; a bare root `vitest run` does not, so bake here when
 * none exist or the recipe moved on. `bake.mjs` compares its own stamp and skips when fresh.
 */
export default function bakeStrata(project: IProject): void {
  if (!selectsStrata(project.vitest?.filenamePattern)) return;
  execFileSync(process.execPath, [path.join(exampleRoot, "scripts/bake/bake.mjs")], {
    cwd: exampleRoot,
    stdio: ["ignore", "inherit", "inherit"],
  });
}
