import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Finds the create-threenative package.json in the project's own node_modules chain. */
function findThreenativeManifest(root) {
  // Search the project's node_modules chain only: `createRequire(...).resolve` also sees the
  // build host's NODE_PATH, so a checkout's hoisted package could validate a project that has none.
  for (let directory = root; ; directory = dirname(directory)) {
    const candidate = join(directory, 'node_modules', 'create-threenative', 'package.json');
    if (existsSync(candidate)) return candidate;
    // A fixture that lives inside this package resolves create-threenative through Node's package
    // self-reference; that is the project's own node_modules chain, not the build host's.
    const own = join(directory, 'package.json');
    if (existsSync(own)) {
      try {
        if (JSON.parse(readFileSync(own, 'utf8')).name === 'create-threenative') return own;
      } catch {
        // A malformed ancestor manifest is not this project's loader; keep walking.
      }
    }
    if (dirname(directory) === directory) return undefined;
  }
}

/**
 * Loads a game project's `threenative.config.ts` through the loader `threenative build`, the Vite
 * plugin and `threenative doctor` use: `loadConfig` from the project's own `create-threenative`.
 * A native bundle writes the project init record (`globalThis.__TN_INIT__`, which `game.start()`
 * checks) only from the config this returns. A file that exists but fails to parse, throws, or
 * fails validation stops the build with that loader's `TN_CONFIG_*` error.
 *
 * The loader is resolved from the project, not imported by this package: create-threenative
 * already runs these scripts, and a dependency back would be a cycle. A project with no
 * create-threenative is not a create-threenative project, so it is refused by name.
 *
 * Returns the loader module too: the engine bundler compiles the game's C++ kernels with it.
 */
export async function loadProject(project) {
  const root = resolve(project);
  if (!existsSync(join(root, 'threenative.config.ts'))) {
    throw new Error(
      `TN_CONFIG_MISSING: '${root}' has no threenative.config.ts, and a game does not build or start without it. Scaffold a project with \`npm create threenative@latest my-game\` and build with \`threenative build\`.`,
    );
  }
  const manifestPath = findThreenativeManifest(root);
  if (manifestPath === undefined) {
    throw new Error(
      `TN_CONFIG_LOADER_MISSING: '${root}' has a threenative.config.ts but no create-threenative that can load it, so the config cannot be validated. Install it in the project (\`npm install -D create-threenative@latest\`), or scaffold with \`npm create threenative@latest my-game\`, then build with \`threenative build\`.`,
    );
  }
  // An installed but broken loader is its own failure, with its cause: "install it" would mislead.
  let loader;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const entry = manifest.exports?.['.']?.import ?? manifest.main;
    loader = await import(pathToFileURL(join(dirname(manifestPath), entry)).href);
  } catch (error) {
    throw new Error(
      `TN_CONFIG_LOADER_FAILED: the create-threenative at '${dirname(manifestPath)}' did not load, so '${root}/threenative.config.ts' cannot be validated: ${error instanceof Error ? error.message : String(error)}. Reinstall it (in an engine checkout, rebuild it: \`pnpm --filter create-threenative build\`).`,
      { cause: error },
    );
  }
  const { loadConfig } = loader;
  if (typeof loadConfig !== 'function') {
    throw new Error(
      `TN_CONFIG_LOADER_MISSING: the create-threenative at '${dirname(manifestPath)}' exports no loadConfig, so it is too old to validate '${root}/threenative.config.ts' for a native build. Update it (\`npm install -D create-threenative@latest\`; in an engine checkout, \`pnpm --filter create-threenative build\`).`,
    );
  }
  return { loader, config: await loadConfig(root) };
}

/** The validated config alone. */
export async function loadProjectConfig(project) {
  return (await loadProject(project)).config;
}

/**
 * The `define` values of the game's own Vite config, which its web and Android builds apply.
 * A project with no Vite or no Vite config has none.
 */
export async function loadProjectDefines(project) {
  const root = resolve(project);
  let vite;
  try {
    vite = createRequire(join(root, 'package.json')).resolve('vite');
  } catch {
    return {};
  }
  const { loadConfigFromFile } = await import(pathToFileURL(vite).href);
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, undefined, root);
  return Object.fromEntries(
    Object.entries(loaded?.config.define ?? {}).map(([name, value]) => [
      name,
      typeof value === 'string' ? value : JSON.stringify(value),
    ]),
  );
}

/** Whether esbuild takes `value` as it is: a dotted name or a JSON literal. */
function isLiteral(value) {
  if (/^[\w$]+(?:\.[\w$]+)*$/u.test(value)) return true;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * The same values in the form esbuild accepts, as Vite's own build applies them. esbuild takes only a
 * literal or a dotted name, so any other expression becomes a global that `head` sets before the game.
 * `const env = import.meta.env` reads the whole object, so `head` builds that from its members.
 */
export function esbuildDefines(values) {
  const define = {};
  const head = [];
  const env = [];
  for (const [name, value] of Object.entries(values)) {
    define[name] = value;
    if (!isLiteral(value)) {
      define[name] = `globalThis.__TN_DEFINE_${head.length}__`;
      head.push(`${define[name]} = (${value});`);
    }
    // The object reads the global too, so an expression runs once.
    const member = /^import\.meta\.env\.(\w+)$/u.exec(name)?.[1];
    if (member !== undefined) env.push(`${member}: ${define[name]}`);
  }
  if (define['import.meta.env'] === undefined) {
    define['import.meta.env'] = env.length === 0 ? '{}' : 'globalThis.__TN_ENV__';
    if (env.length > 0) head.push(`globalThis.__TN_ENV__ = { ${env.join(', ')} };`);
  }
  return { define, head };
}
