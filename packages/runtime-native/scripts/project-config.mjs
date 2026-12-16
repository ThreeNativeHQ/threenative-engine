import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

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
 */
export async function loadProjectConfig(project) {
  const root = resolve(project);
  if (!existsSync(join(root, 'threenative.config.ts'))) {
    throw new Error(
      `TN_CONFIG_MISSING: '${root}' has no threenative.config.ts, and a game does not build or start without it. Scaffold a project with \`npm create threenative@latest my-game\` and build with \`threenative build\`.`,
    );
  }
  let loadConfig;
  try {
    const manifestPath = createRequire(join(root, 'package.json')).resolve('create-threenative/package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const entry = manifest.exports?.['.']?.import ?? manifest.main;
    ({ loadConfig } = await import(pathToFileURL(join(dirname(manifestPath), entry)).href));
  } catch {
    // Absent, or unreadable: the next check names the fix for both.
  }
  if (typeof loadConfig !== 'function') {
    throw new Error(
      `TN_CONFIG_LOADER_MISSING: '${root}' has a threenative.config.ts but no create-threenative that can load it, so the config cannot be validated. Install it in the project (\`npm install -D create-threenative@latest\`), or scaffold with \`npm create threenative@latest my-game\`, then build with \`threenative build\`.`,
    );
  }
  return loadConfig(root);
}
