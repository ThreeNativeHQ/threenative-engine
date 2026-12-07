#!/usr/bin/env node
// ThreeNative Zero Build: the browser-ready ESM artifact behind
// `import { THREE, defineGame, Scene } from ".../threenative.mjs"`.
//
// The artifact ships in its own npm package, `threenative` (`packages/threenative`), whose `build`
// script runs this file: `@threenative/core` stays lean, and a CDN serves
// `threenative@<version>/dist/threenative.mjs`. The script lives here because it bundles core's
// built entry with the patched Three.js that core resolves. The two packages release in lockstep:
// the build refuses a `threenative` version that is not core's.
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
import { builtinModules, createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** The `threenative` package: it owns the artifact and ships `dist/` to npm. */
export const ARTIFACT_PACKAGE_ROOT = path.resolve(PACKAGE_ROOT, "..", "threenative");
export const ARTIFACT_PACKAGE_NAME = "threenative";
export const ZERO_BUILD_DIR = path.join(ARTIFACT_PACKAGE_ROOT, "dist");
export const ZERO_BUILD_ENTRY = "threenative.mjs";
export const ZERO_BUILD_MANIFEST = "manifest.json";
/** A string the engine's Three.js patch adds; its absence means stock three was bundled. */
export const THREE_PATCH_MARKER = "_tnPmremSwaps";
const THREE_CORE = /node_modules\/three\/build\/three\.core(\.min)?\.js$/u;
const NODE_BUILTINS = new Set(builtinModules);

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
    if (input.startsWith("node:") || NODE_BUILTINS.has(input.split("/")[0]))
      violations.push(`TN_ZERO_BUILD_NODE_INPUT: ${input}`);
    for (const name of NODE_ONLY_PACKAGES)
      if (input.includes(`node_modules/${name}/`))
        violations.push(`TN_ZERO_BUILD_NODE_INPUT: ${name} (${input})`);
  }
  const cores = paths.filter((input) => THREE_CORE.test(input));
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

export const sha256Of = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha256 = (file) => sha256Of(readFileSync(file));

/** The version of the `three` this package resolves: the copy the artifact bundles. */
export function installedThreeVersion() {
  const entry = createRequire(path.join(PACKAGE_ROOT, "package.json")).resolve("three");
  let dir = path.dirname(entry);
  while (!existsSync(path.join(dir, "package.json"))) dir = path.dirname(dir);
  return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version;
}

const versionOf = (root) =>
  JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;

/**
 * The version of the `threenative` package, read now rather than trusted from a manifest. It must
 * equal `@threenative/core`'s: the artifact is that core release, so a skew throws.
 */
export function artifactVersion() {
  const version = versionOf(ARTIFACT_PACKAGE_ROOT);
  const core = versionOf(PACKAGE_ROOT);
  if (version !== core)
    throw new Error(
      `TN_ZERO_BUILD_VERSION_SKEW: ${ARTIFACT_PACKAGE_NAME} is ${version} and @threenative/core is ${core}; they release in lockstep.`,
    );
  return version;
}

/**
 * Checks a built or packed Zero Build folder against its real bytes. The manifest is a claim; this
 * hashes the artifact on disk and compares size, sha256, version, Three.js cohort and patch to what
 * the caller expects, so a stale, truncated or rebuilt file never passes on its manifest alone.
 * Returns the verified `{ sha256, bytes, version, three }`; throws `TN_ZERO_BUILD_VERIFY` otherwise.
 */
export function verifyZeroBuildArtifact(dir, expected = {}) {
  const problems = [];
  const artifactFile = path.join(dir, ZERO_BUILD_ENTRY);
  const manifestFile = path.join(dir, ZERO_BUILD_MANIFEST);
  if (!existsSync(artifactFile)) problems.push(`${artifactFile} is missing`);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  } catch {
    problems.push(`${manifestFile} is missing or not JSON`);
  }
  if (problems.length > 0) throw new Error(`TN_ZERO_BUILD_VERIFY: ${problems.join("; ")}`);
  const bytes = readFileSync(artifactFile);
  const sha256 = sha256Of(bytes);
  const entry = Array.isArray(manifest.files)
    ? manifest.files.find((file) => file?.path === ZERO_BUILD_ENTRY)
    : undefined;
  if (manifest.name !== "threenative-zero-build")
    problems.push(`manifest name is ${manifest.name}`);
  if (manifest.entry !== ZERO_BUILD_ENTRY) problems.push(`manifest entry is ${manifest.entry}`);
  if (bytes.length === 0) problems.push("the artifact is empty");
  if (entry === undefined) problems.push(`the manifest lists no ${ZERO_BUILD_ENTRY}`);
  else {
    if (entry.bytes !== bytes.length)
      problems.push(`size ${bytes.length} B on disk, ${entry.bytes} B in the manifest`);
    if (entry.sha256 !== sha256)
      problems.push(`sha256 ${sha256} on disk, ${entry.sha256} in the manifest`);
  }
  if (expected.version !== undefined && manifest.version !== expected.version)
    problems.push(`manifest version ${manifest.version}, expected ${expected.version}`);
  if (expected.three !== undefined && manifest.three !== expected.three)
    problems.push(`manifest three ${manifest.three}, expected ${expected.three}`);
  if (manifest.threePatched !== true)
    problems.push("the manifest does not claim the Three.js patch");
  if (!bytes.includes(THREE_PATCH_MARKER)) problems.push("the artifact lacks the Three.js patch");
  if (expected.sha256 !== undefined && sha256 !== expected.sha256)
    problems.push(`sha256 ${sha256}, expected ${expected.sha256}`);
  if (problems.length > 0) throw new Error(`TN_ZERO_BUILD_VERIFY: ${problems.join("; ")}`);
  return { sha256, bytes: bytes.length, version: manifest.version, three: manifest.three };
}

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
  const version = artifactVersion();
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
        path.dirname(Object.keys(result.metafile.inputs).find((input) => THREE_CORE.test(input))),
        "..",
        "package.json",
      ),
      "utf8",
    ),
  );
  // The guide promises the engine's Three.js patch; pnpm's patchedDependencies applies it in the
  // workspace, so an unpatched copy means a broken install, not a choice.
  if (!readFileSync(path.join(outdir, ZERO_BUILD_ENTRY), "utf8").includes(THREE_PATCH_MARKER)) {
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
    version,
    entry: ZERO_BUILD_ENTRY,
    three: threePkg.version,
    threePatched: true,
    files,
  };
  writeFileSync(path.join(outdir, ZERO_BUILD_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  verifyZeroBuildArtifact(outdir, { version, three: threePkg.version });
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await buildZeroBuild();
  const entry = manifest.files.find((file) => file.path === ZERO_BUILD_ENTRY);
  process.stdout.write(
    `zero-build: ${ZERO_BUILD_ENTRY} ${(entry.bytes / 1024).toFixed(0)} KiB, ${manifest.files.length} files, three@${manifest.three}${manifest.threePatched ? " (patched)" : ""}\n`,
  );
}
