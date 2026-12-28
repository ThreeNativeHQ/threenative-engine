import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MANIFESTS = ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock"];

// It does not say "add create-threenative": an agent would do that and still have no kit, no
// AGENTS.md, no playtests and no build wiring.
const MESSAGE =
  "TN_SCAFFOLD_REQUIRED: @threenative/core does not install on its own. A ThreeNative game starts from create-threenative, which wires the engine, the build, the asset cook, the MCP servers, the agent instructions and the playtests.\n" +
  "Run `npx -y create-threenative@latest my-game`, then work in my-game. Add `--template <name>` or `--genre <name>` to pick a kit; `--help` lists them. Already have game code? Scaffold first, then move its src/, public/ and assets/ into the new project.\n" +
  "For one HTML file with no npm install, use https://threenative.com/docs/zero-build/ instead.";

/**
 * Refuses an install of core into a project that create-threenative did not make (owner,
 * 2026-12-24). npm hides a dependency's install output unless the script fails, so a notice would
 * reach nobody. Where a package manager skips install scripts, `game.start()` still refuses the
 * game (TN_CONFIG_MISSING).
 */
export function requireScaffold(
  environment = process.env,
  packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
) {
  const parts = packageRoot.split(path.sep);
  const modules = parts.indexOf("node_modules");
  if (modules === -1) return; // The engine checkout.
  const root = parts.slice(0, modules).join(path.sep) || path.sep;
  // npx and global installs put core outside the folder they were called from: no game there.
  const intoProject = [environment.INIT_CWD, environment.npm_config_local_prefix].some(
    (directory) => directory !== undefined && existsSync(directory) && isWithin(directory, root),
  );
  if (!intoProject || omitsDev(environment) || isScaffolded(root)) return;
  throw new Error(MESSAGE);
}

function isWithin(directory, root) {
  const relative = path.relative(root, realpathSync(directory));
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** A production install leaves the dev dependency out, and it ships a game that is already made. */
function omitsDev(environment) {
  return (
    environment.NODE_ENV === "production" ||
    environment.npm_config_production === "true" || // pnpm install --prod
    /\bdev\b/u.test(environment.npm_config_omit ?? "")
  );
}

/**
 * `@threenative/backend` marks a server or a test client, which has no screen to wire. A game that
 * lists it without a scaffold is still refused by `threenative()` and `game.start()`.
 */
function isScaffolded(root) {
  const store = path.join(root, "node_modules", ".pnpm");
  return (
    // The folders too: npm writes package.json after the install scripts of a first install.
    ["create-threenative", "@threenative/backend"].some((name) =>
      existsSync(path.join(root, "node_modules", name)),
    ) ||
    (existsSync(store) &&
      readdirSync(store).some((entry) =>
        /^(?:create-threenative|@threenative\+backend)@/u.test(entry),
      )) ||
    MANIFESTS.some((name) => {
      const file = path.join(root, name);
      return (
        existsSync(file) &&
        /create-threenative|@threenative\/backend/u.test(readFileSync(file, "utf8"))
      );
    })
  );
}
