#!/usr/bin/env node
// ThreeNative Zero Build: the browser-ready ESM artifact behind
// `import { THREE, defineGame, Scene } from ".../threenative.mjs"`.
//
// It bundles the built main entry (`dist/index.js`, the code npm ships) with Three.js, three-mesh-bvh
// and zustand, and re-exports the bundled `three/webgpu` namespace as `THREE`, so a game and the
// engine share one Three.js. Three.js is the copy this workspace installs: `three@0.187.0` with the
// engine's patch, the same bytes a generated project's `pnpm build:web` ships on `engine: "threejs"`.
// Loaders the engine imports on demand (GLTF, KTX2, Draco, meshopt) are inlined, so the artifact is
// one file. It ships without a source map: the map is 12 MB, four times the file, and npm ships this
// folder. The KTX2 and Draco decoders stay outside it: the engine loads them from `basis/` and
// `draco/` next to the page, as in a generated project.
//
// The build fails closed: a Node-only input (an MCP server, a `node:` module), a second copy of the
// Three.js core or a missing export stops it. `manifest.json` records every file with its size and
// sha256 for the release staging step (`scripts/zero-build-release.mjs`).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ZERO_BUILD_DIR = path.join(PACKAGE_ROOT, "dist", "zero-build");
export const ZERO_BUILD_ENTRY = "threenative.mjs";

/** Packages that must never reach the browser graph: they are Node processes, not game code. */
export const NODE_ONLY_PACKAGES = Object.freeze([
  "chrome-devtools-mcp",
  "threenative-asset-mcp",
  "threenative-sculpt-mcp",
  "threenative-engine-mcp",
  "threenative-animation-mcp",
  "@modelcontextprotocol/sdk",
]);

/** Inputs of one build that break the browser contract, as messages. Empty means the graph is clean. */
export function graphViolations(inputs) {
  const paths = Object.keys(inputs);
  const violations = [];
  for (const input of paths) {
    if (input.startsWith("node:") || /^(fs|path|os|child_process|crypto|module|url)$/u.test(input))
      violations.push(`TN_ZERO_BUILD_NODE_INPUT: ${input}`);
    for (const name of NODE_ONLY_PACKAGES)
      if (input.includes(`node_modules/${name}/`))
        violations.push(`TN_ZERO_BUILD_NODE_INPUT: ${name} (${input})`);
  }
  const cores = paths.filter((input) =>
    /node_modules\/three\/build\/three\.core(\.min)?\.js$/u.test(input),
  );
  if (cores.length !== 1)
    violations.push(
      `TN_ZERO_BUILD_THREE_COPIES: expected one three.core.js, found ${cores.length} (${cores.join(", ")})`,
    );
  if (paths.some((input) => /node_modules\/three\/(src\/|build\/three\.cjs)/u.test(input)))
    violations.push(
      "TN_ZERO_BUILD_THREE_COPIES: a second Three.js entry (src/ or three.cjs) entered the graph",
    );
  return violations;
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

function listFiles(dir, prefix = "") {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    return statSync(file).isDirectory()
      ? listFiles(file, `${prefix}${name}/`)
      : [`${prefix}${name}`];
  });
}

export async function buildZeroBuild({ outdir = ZERO_BUILD_DIR } = {}) {
  const coreEntry = path.join(PACKAGE_ROOT, "dist", "index.js");
  if (!existsSync(coreEntry))
    throw new Error(`TN_ZERO_BUILD_NO_DIST: ${coreEntry} is missing; run tsup first.`);
  const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8"));
  rmSync(outdir, { recursive: true, force: true });
  const result = await build({
    stdin: {
      contents: 'export * as THREE from "three/webgpu";\nexport * from "./dist/index.js";\n',
      resolveDir: PACKAGE_ROOT,
      sourcefile: "zero-build-entry.js",
      loader: "js",
    },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    // One file: the engine's on-demand loaders are inlined rather than split into chunks, so the
    // artifact is a single self-contained request and a mirror cannot lose a sibling file.
    splitting: false,
    outdir,
    entryNames: "threenative",
    outExtension: { ".js": ".mjs" },
    minify: true,
    legalComments: "eof",
    metafile: true,
    logLevel: "warning",
    // A no-build page has no bundler to define these; zustand reads `import.meta.env` defensively.
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const violations = graphViolations(result.metafile.inputs);
  if (violations.length > 0) {
    rmSync(outdir, { recursive: true, force: true });
    throw new Error(violations.join("\n"));
  }
  const threePkg = JSON.parse(
    readFileSync(
      path.join(
        path.dirname(
          Object.keys(result.metafile.inputs).find((input) =>
            input.endsWith("three/build/three.core.js"),
          ),
        ),
        "..",
        "package.json",
      ),
      "utf8",
    ),
  );
  // The guide promises the engine's Three.js patch; pnpm's patchedDependencies applies it in the
  // workspace, so an unpatched copy means a broken install, not a choice.
  if (!readFileSync(path.join(outdir, ZERO_BUILD_ENTRY), "utf8").includes("_tnPmremSwaps")) {
    rmSync(outdir, { recursive: true, force: true });
    throw new Error(
      "TN_ZERO_BUILD_THREE_UNPATCHED: the bundled three lacks the engine patch; reinstall with pnpm.",
    );
  }
  const files = listFiles(outdir)
    .sort()
    .map((file) => ({
      path: file,
      bytes: statSync(path.join(outdir, file)).size,
      sha256: sha256(path.join(outdir, file)),
    }));
  const manifest = {
    name: "threenative-zero-build",
    version: pkg.version,
    entry: ZERO_BUILD_ENTRY,
    three: threePkg.version,
    threePatched: true,
    files,
  };
  writeFileSync(path.join(outdir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await buildZeroBuild();
  const entry = manifest.files.find((file) => file.path === ZERO_BUILD_ENTRY);
  process.stdout.write(
    `zero-build: ${ZERO_BUILD_ENTRY} ${(entry.bytes / 1024).toFixed(0)} KiB, ${manifest.files.length} files, three@${manifest.three}${manifest.threePatched ? " (patched)" : ""}\n`,
  );
}
