import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const tempCreatorPattern = /\bmkdtemp(?:Sync)?\s*\(/u;

const allowedProductionCreators = new Map<string, string>([
  [
    "packages/assets/src/cook-cache.ts",
    "The cook cache stages one entry under its own version root as `.tmp-*`, renames it into the keyed directory, and removes the staging directory in finally.",
  ],
  [
    "packages/create-threenative/src/character-assets.ts",
    "The character-asset archive extracts into a sibling scratch directory renamed into the cache and removed in finally.",
  ],
  [
    "scripts/simready/seed.ts",
    "The SimReady seeder downloads and converts one package in one scratch folder and removes it in finally.",
  ],
  [
    "scripts/bench-lightmap-backends.ts",
    "The lightmap benchmark compiles the CUDA kernel into one cold cache directory and removes it in finally.",
  ],
  [
    "packages/terrain/src/cook/cook.ts",
    "A cook bakes its Arbor tree GLBs into one scratch folder, which the cooked world copies and the cook removes in finally.",
  ],
  [
    "packages/terrain/src/cook/relief.ts",
    "A relief bake compiles its CUDA kernel into one per-process scratch folder and removes it on process exit, or in the catch when the compile fails.",
  ],
  [
    "packages/terrain/src/kit.ts",
    "A kit bake stages the Arbor GLBs one kit row names in one scratch folder and removes it when the bake ends.",
  ],
  [
    "packages/terrain/src/kit-assets.ts",
    "The starter-asset archive extracts into a sibling scratch directory renamed into the cache and removed in finally.",
  ],
  [
    "packages/terrain/src/population/arbor-species.ts",
    "A kit bake writes its Arbor tree GLBs into one scratch folder that the cooked world copies and this module removes in finally.",
  ],
  [
    "packages/terrain/__tests__/alpine-world.spec.ts",
    "The spec bakes the alpine kit into one scratch world, reads the square and the far ring from it, and removes it in finally.",
  ],
  [
    "packages/terrain/__tests__/kit-arbor-art.spec.ts",
    "The spec bakes every kit's Arbor art into scratch folders an afterAll removes, so a failed assertion leaves nothing behind.",
  ],
  [
    "packages/create-threenative/__tests__/dashboard.spec.ts",
    "The dashboard suite writes one project root per test, and its afterEach removes the root the test used.",
  ],
  [
    "packages/create-threenative/src/index.ts",
    "Rendering the authoring layer writes one scratch folder per run, for the scaffold that stamps it and for doctor --fix that copies from it, and both remove it in finally.",
  ],
  [
    "scripts/check-budgets.ts",
    "The procedural-environment tarball budget packs into one scratch folder and removes it in finally.",
  ],
  [
    "packages/assets/src/watch.ts",
    "The dev watcher stages each changed input through a scratch project removed in finally.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-attribute-source.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-uniform-hooks.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-attribute-reads.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-exports.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-focus-input.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-handles.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-start-screen.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-keyboard.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-late-pipelines.mjs",
    "the process exit handler removes the bundled game's private directory",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-rate.mjs",
    "the process exit handler removes the test page's private directory",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-quit.mjs",
    "the process exit handler removes the test page's private directory",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-start.mjs",
    "the process exit handler removes the test page's private directory",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-resize.mjs",
    "the process exit handler removes the test page's private directory",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-select.mjs",
    "the process exit handler removes the test page's private directory",
  ],
  [
    "packages/runtime-native/tests/core-assets-exports.test.mjs",
    "The test removes its import directory in the finally block after bundling each name.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-target-change.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-latency.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-upload.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-warm-post-pipelines.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-web-loading.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-video.mjs",
    "The film fixture works under the package's untracked build directory and removes it on a passing exit; a failure keeps its films to look at.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-surface-size.mjs",
    "The standalone CTest fixture registers scratch cleanup on process exit before bundling.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-load-pacing.mjs",
    "The load-pacing gate stages its probe bundle under the package's untracked build directory and removes it on process exit.",
  ],
  [
    "packages/runtime-native/tests/native-engine/windows-scheduling-cross.mjs",
    "The Windows scheduling probe registers scratch cleanup on process exit before compiling.",
  ],
  ["packages/playtest/src/runner/android.ts", "Android mailbox staging is removed in finally."],
  [
    "packages/engine-mcp/src/references.ts",
    "A watch returns its frame folder to the agent that asked for it and removes it when the watch fails.",
  ],
  [
    "packages/runtime-native/scripts/verify-ui-cadence.ts",
    "The visible UI gate removes its owned probe after success and retains failed builds for diagnosis.",
  ],
  [
    "packages/playtest/src/runner/captureLock.ts",
    "The holder staging directory is removed immediately after the atomic rename.",
  ],
  [
    "packages/playtest/src/runner/explore.ts",
    "The generated explore scenario's directory is removed in finally.",
  ],
  ["packages/playtest/src/runner/ios.ts", "iOS device staging is removed in finally."],
  [
    "scripts/check-capability-examples.ts",
    "Each compile round writes its cases to one staging directory removed in finally.",
  ],
  [
    "scripts/load-bench.ts",
    "Each measured cycle needs a browser profile that never saw the site, and its three visits remove it in finally.",
  ],
  [
    "packages/playtest/src/runner/videoAnalysis.ts",
    "Video frames are removed by the analysis finally.",
  ],
  [
    "packages/playtest/src/runner/desktopRunner.ts",
    "The production desktop runner removes its owned mailbox root in finally.",
  ],
  [
    "scripts/check-publish-state.ts",
    "The tarball gate packs into a scratch directory removed in finally.",
  ],
  [
    "scripts/seed-cf-asset-library.ts",
    "A seed bake stages one scratch directory per run and the generator removes it in finally, whether its consumer finishes or fails.",
  ],
  ["scripts/profile-starter.ts", "The production profile removes its root in finally."],
  [
    "scripts/capability-search-ab.ts",
    "The search A/B removes its base checkout and each live arm workdir in finally.",
  ],
  ["scripts/sweep-proof.ts", "The production proof gate removes roots in finally."],
  [
    "scripts/performance-regression/cpu.ts",
    "CPU capture and comparison artifacts are deliberately retained outputs; the isolated comparison scratch is removed in finally.",
  ],
  ["scripts/template-baseline.ts", "The production baseline gate removes its root in finally."],
  ["scripts/bake-floor-assets.ts", "The forest-floor bake removes its scratch in finally."],
  ["scripts/verify-forest-playtest.ts", "The forest proof gate removes its root in finally."],
  ["scripts/verify-golden-path.ts", "The production golden-path gate removes roots in finally."],
  ["scripts/lib/cook-model.ts", "The library seeder removes its cook folder in finally."],
  [
    "packages/runtime-native/tests/physics-web-parity.node.mjs",
    "The standalone node:test parity run removes its scratch folder in finally.",
  ],
  ["scripts/verify-one-template.ts", "The production template gate owns its cleanup."],
  [
    "scripts/engine-page-gate.ts",
    "Without --out, the engine page gate writes its report, page and logs into a new folder and prints it: that folder is the evidence an operator reads after the run.",
  ],
  [
    "scripts/verify-one-template-desktop.ts",
    "The native half of that gate, for the same reason: the scaffold it builds is the artifact an operator reads after the run.",
  ],
  [
    "scripts/verify-template-playtests.ts",
    "The production template playtest gate owns its cleanup.",
  ],
  ["scripts/release.ts", "The release packer removes its temporary tarball directory in finally."],
  [
    "scripts/release-candidate-gate.ts",
    "The release-candidate gate removes its downloaded report staging directory in finally.",
  ],
  [
    "scripts/__tests__/release-candidate-gate.spec.ts",
    "The release-candidate tests remove their tarball fixture staging directory in finally.",
  ],
  [
    "scripts/verify-registry-install.ts",
    "The production registry probe removes its parent in finally.",
  ],
  ["scripts/visual-gate.ts", "The production visual gate removes its root in finally."],
  [
    "scripts/bake-delete-test.ts",
    "The delete-test gate removes the scaffold it created in finally.",
  ],
  ["scripts/scaffold-pin.ts", "The pin tool removes the scaffolds it measured in finally."],
  [
    "scripts/realism-effects-visual.ts",
    "The production realism-effects visual gate removes its bundle root in finally.",
  ],
  [
    "scripts/exposure-ab.ts",
    "The production exposure A/B gate removes its bundle root in finally.",
  ],
  [
    "packages/assets/src/passes/blender-import.ts",
    "Blender reads paths, not buffers; the per-input staging directory is removed in finally.",
  ],
  [
    "packages/blender-bridge/src/bridge.ts",
    "The Blender subprocess gets a private TMPDIR so its scratch files cannot outlive it; the directory is removed in finally.",
  ],
  [
    "packages/runtime-native/tests/async-image-decode.test.mjs",
    "The decode contract compiles a standalone probe with the system compiler into a scratch root and removes it in afterAll; the test runs under `node --test` as well as vitest, so it cannot import the workspace temp-dir helper.",
  ],
  [
    "packages/runtime-native/tests/resize-presentation-behavior.test.mjs",
    "The presentation contract compiles a standalone probe with the system compiler into a scratch root and removes it in a finally, for the same reason as the decode contract above.",
  ],
  [
    "scripts/capture-mcp-tools.ts",
    "The tool-snapshot gate packs and installs into scratch roots removed in finally.",
  ],
  [
    "scripts/capture-asset-mcp-tools.ts",
    "The asset-MCP tool snapshot installs the pinned published package into a scratch root it pushes onto `scratch` and removes in finally, for the same reason as the animation one above.",
  ],
  [
    "packages/runtime-native/tests/native-engine/post-normal-pass.ts",
    "The CTest probe writes its fixture and readback under its caller's build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/flip-reference.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-async-bridge.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-batched-mesh.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-free-run.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-gc.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-geometry-utils.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-imports.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-item-writes.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-render-target.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-textures.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-canvas-decal.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-canvas2d.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-compile-reentry.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-frame-per-present.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-real-input.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-thread-placement.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-thread-priority-desktop.mjs",
    "The release-lane probe stages its bundle under the package's untracked build directory, not the OS temp directory, and removes it on exit.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-overlay.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-window-title.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-compile-overlap.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-target-draw-present.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/playtest/src/runner/linuxCpuWindow.ts",
    "The CPU window collector removes its fixture directory in a finally block, and a killed run leaves only its own tagged directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-crossing-budget.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-host-projection.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/__tests__/starter-post-bundle.spec.ts",
    "The bundler resolves packages from the package directory, so the staging directory sits inside it and the spec removes it in afterAll.",
  ],
  [
    "packages/runtime-native/tests/distribution.test.mjs",
    "The packed cohort tarballs outlive the test that asks for them, so the suite removes them in afterAll.",
  ],
  [
    "packages/runtime-native/tests/native-engine/compute-harness.mjs",
    "The harness stages its bundle under the package's untracked build directory and removes it in a finally block.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-read-target-osr.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-tsl-values.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-bridge.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-ui-input.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/template-post-packages.ts",
    "The compiler CLI retains authored graphs, emitted modules and Tint outputs under its caller's build directory for diagnosis.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-frame-rule.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-gpu-stages.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "packages/runtime-native/tests/native-engine/player-temporal-aa.mjs",
    "The CTest probe stages its bundle and fixtures under the package's untracked build directory, not the OS temp directory.",
  ],
  [
    "scripts/unreal-look/giLocks.ts",
    "The offline compare root links a capture folder into a scratch root removed in finally.",
  ],
  [
    "packages/three-native/scripts/cpp-coverage.test.mjs",
    "the test's after hook removes its private directory",
  ],
  [
    "packages/three-native/tests/compatibility/run-native.ts",
    "The conformance CLI retains captured frames because failed pixel-comparison reports name their paths.",
  ],
  [
    "packages/runtime-native/__tests__/scriptw-captures.spec.ts",
    "The Scriptw capture spec writes its replay rows into one scratch root and removes it in finally.",
  ],
  [
    "packages/runtime-native/__tests__/scriptw-cold.spec.ts",
    "The Scriptw cold-start spec stages each probe in one scratch folder and removes it in finally.",
  ],
  [
    "packages/runtime-native/__tests__/scriptw-comparison.spec.ts",
    "The Scriptw comparison spec writes each paired report into one scratch folder and removes it in finally.",
  ],
  [
    "packages/runtime-native/__tests__/scriptw-desktop.spec.ts",
    "The Scriptw desktop spec stages each kit, pin repository and package in its own scratch folder and removes it in finally; nested HUD staging lives inside that folder.",
  ],
  [
    "packages/runtime-native/__tests__/scriptw-stress.spec.ts",
    "The Scriptw Stress Lab spec writes each lab run into one scratch folder and removes it in finally.",
  ],
  [
    "packages/runtime-native/__tests__/scriptw-timing.spec.ts",
    "The Scriptw timing spec stages each timed window in one scratch root and removes it in finally.",
  ],
]);

/** Other specs create and remove temporary projects under packages/ while this walk runs. */
function unlessGone<T>(fallback: T): (error: NodeJS.ErrnoException) => T {
  return (error) => {
    if (error.code === "ENOENT") return fallback;
    throw error;
  };
}

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(unlessGone([]));
  const files: string[] = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await sourceFiles(absolute)));
      continue;
    }
    const isTypeScript = entry.name.endsWith(".ts") || entry.name.endsWith(".tsx");
    const isRuntimeNativeTest =
      entry.name.endsWith(".mjs") &&
      (absolute.includes(`${path.sep}tests${path.sep}`) || entry.name.includes(".test."));
    if (isTypeScript || isRuntimeNativeTest) files.push(absolute);
  }
  return files;
}

async function unregisteredTempCreators(): Promise<string[]> {
  return creatorsIn([
    ...(await sourceFiles(path.join(repositoryRoot, "packages"))),
    ...(await sourceFiles(path.join(repositoryRoot, "scripts"))),
    path.join(repositoryRoot, "playwright.config.ts"),
  ]);
}

async function creatorsIn(files: readonly string[]): Promise<string[]> {
  const offenders: string[] = [];
  for (const file of files) {
    const relative = path.relative(repositoryRoot, file).split(path.sep).join("/");
    if (relative === "test-support/temp-dir.ts" || allowedProductionCreators.has(relative))
      continue;
    const source = await readFile(file, "utf8").catch(unlessGone(""));
    if (tempCreatorPattern.test(source)) offenders.push(relative);
  }
  return offenders.sort();
}

describe("temporary directory guard", () => {
  it("requires every test-owned temporary directory to register cleanup", async () => {
    const offenders = await unregisteredTempCreators();
    expect(offenders, "unregistered temporary directory creators").toEqual([]);
  });

  it("does not fail on a temporary project another spec removes during the walk", async () => {
    const gone = path.join(repositoryRoot, "packages", ".temp-dir-guard-gone");
    await expect(sourceFiles(gone)).resolves.toEqual([]);
    await expect(creatorsIn([path.join(gone, "entry.ts")])).resolves.toEqual([]);
  });
});
