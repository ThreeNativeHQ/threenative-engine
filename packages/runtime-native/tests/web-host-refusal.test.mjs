import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

/**
 * A read the frame pass cannot serve fails one call, never the host. A scene the engine refuses is the
 * same: `refuse()` names the call in tnw_web_error, prints it once, and leaves `tnw_web_poll` answering
 * Ready so the renderer keeps drawing and the page's next start reports its own result. `fail()` sets
 * `state = Failed`, which stops every later tnw_web_* call of the page — wrong for a call the game makes
 * with a slot name the frame pass may not write, and wrong for content the engine cannot draw (PRD-894).
 *
 * This loads the real Wasm host in Chromium (WebGPU, under a private Xvfb), asks it to read a colour
 * attachment no frame pass wrote, then asks it to prepare a scene whose background it refuses and to
 * prepare the same scene once fixed. It checks the answers: no read id, each refusal named in the error,
 * and the host still Ready after every one of them. It needs the built engine (`pnpm wasm:build`),
 * Chromium and Xvfb, so a tree without them skips it; `TN_WEB_HOST_REQUIRE=1` makes that a failure.
 */
const web = (file) => fileURLToPath(new URL(`../build/web/${file}`, import.meta.url));
const xvfb = fileURLToPath(new URL("../../../scripts/xvfb.sh", import.meta.url));
const probe = fileURLToPath(new URL("./fixtures/web-host-refusal-probe.mjs", import.meta.url));
const built =
  existsSync(web("tn-native-engine-web.mjs")) && existsSync(web("tn-native-engine-web.wasm"));
if (process.env.TN_WEB_HOST_REQUIRE === "1") {
  assert.ok(
    built,
    "TN_WEB_HOST_REQUIRE=1 needs build/web/tn-native-engine-web.{mjs,wasm}: run pnpm wasm:build",
  );
}
const hostTest = built && process.platform === "linux" ? test : test.skip;

hostTest("a frame pass that writes no MRT slot refuses its read and the host keeps running", () => {
  const run = spawnSync("sh", [xvfb, process.execPath, probe], {
    encoding: "utf8",
    timeout: 120_000,
  });
  const line = run.stdout.split("\n").find((entry) => entry.startsWith("TN_WEB_HOST_PROBE:"));
  assert.ok(
    line,
    `the probe printed no result\n${run.stdout.slice(-800)}\n${run.stderr.slice(-800)}`,
  );
  const host = JSON.parse(line.slice("TN_WEB_HOST_PROBE:".length));
  const ready = 1;
  assert.equal(host.state, ready, `the host never became ready: ${host.error}`);
  // PRD-968: the device refused the timestamp query set. Timing stays off, named once; the host stays Ready.
  assert.equal(host.querySetsRefused, 1, "the host must try the query set once, when timing is first enabled");
  assert.deepEqual(host.timerFrames, Array(10).fill(ready), `a refused query set must not fail the host: ${host.timerError}`);
  assert.doesNotMatch(host.timerError, /TN_WASM_DEVICE_ERROR/u);
  assert.equal(host.timerAvailable, 0, "a refused query set leaves the GPU timer unavailable");
  assert.equal(host.timerWarnings.length, 1, `one warning names the refused timer: ${host.timerWarnings}`);
  assert.match(host.timerWarnings[0], /^TN_GPU_TIMER_REFUSED: /u);
  assert.equal(host.readId, 0, "a slot nothing wrote returns no read id");
  assert.match(
    host.error,
    /TN_WASM_READ_TARGET: the frame pass writes no 'no-such-slot' colour attachment/u,
  );
  assert.equal(host.stateAfterRead, ready, "one refused read must not fail the host");
  assert.equal(host.stateAfterSecondRead, ready);

  // PRD-966: a flat (UVMapping) background is skipped and named, as PRD-895 skips a refused mesh. The
  // bake and the frame go on — the frame clears to the clear colour — and the host stays Ready, so a
  // start after the refusal answers for itself.
  assert.equal(host.created, 0, "the probe could not create a context");
  assert.equal(host.background, 0, "the probe could not set the scene background");
  assert.equal(host.prepared, 1, "a UVMapping background is skipped, and the bake goes on");
  assert.match(
    host.prepareError,
    /^TN_NATIVE_BACKGROUND_UNSUPPORTED: scene\.background\.mapping is 300;/u,
    `the refusal must name the property and its value: ${host.prepareError}`,
  );
  assert.equal(host.stateAfterPrepare, ready, "a refused scene must not fail the host");
  assert.equal(host.rendered, 0, "a frame with a UVMapping background draws the rest of the scene");
  assert.match(
    host.renderError,
    /^TN_NATIVE_BACKGROUND_UNSUPPORTED: scene\.background\.mapping is 300;/u,
    `the frame's refusal must name the property and its value: ${host.renderError}`,
  );
  assert.equal(host.stateAfterRender, ready, "a refused frame must not fail the host");
  assert.equal(host.mapping, 0, "the probe could not set the texture mapping");
  assert.equal(host.replaced, 0, "the probe could not replace the background");
  assert.equal(host.recovered, 1, `the fixed scene must prepare: ${host.prepareError}`);
  assert.equal(host.cleared, 0, "the probe could not clear the sky");
  assert.equal(host.drawn, 0, `the frame after the refusal must draw: ${host.drawnError}`);
  assert.deepEqual(host.meshBuilt, [0, 0, 0, 0], "the probe could not build the refused mesh");
  // PRD-895: the frame drew everything but the refused mesh, so it counts. Answering 1 made the page throw
  // from every frame the mesh stayed in, and a warm-up waiting on the bake waited out its timeout.
  assert.deepEqual(
    host.refusedMesh,
    [0, 0],
    "a frame that skipped a refused mesh must still answer drawn",
  );
  assert.match(
    host.refusedMeshError,
    /TN_NATIVE_MATERIAL_APPROXIMATED MeshPhysicalMaterial: TN_MATERIAL_UNSUPPORTED sheen, drawn as plain PBR/u,
  );
  assert.equal(host.stateAfterRefusedMesh, ready, "a refused mesh must not fail the host");
  // The startup environment bake skips the refused mesh too. It answered -1 for every call, so the bake never
  // finished and the game failed to start with an empty frame (a transmissive asset-library model, 2026-12-02).
  assert.equal(
    host.preparedWithRefusedMesh,
    1,
    `a refused mesh must not refuse the environment bake: ${host.preparedWithRefusedMeshError}`,
  );
  assert.deepEqual(
    host.glassBuilt,
    [0, 0, 0, 0],
    "the probe could not build the transmissive mesh",
  );
  assert.equal(
    host.preparedGlass,
    1,
    `a transmissive mesh must not refuse the bake: ${host.preparedGlassError}`,
  );
  // Skipped, never silently: the bake names the refusal once, as a frame does.
  assert.match(
    host.preparedGlassError,
    /TN_NATIVE_MATERIAL_APPROXIMATED MeshPhysicalMaterial: TN_MATERIAL_UNSUPPORTED transmission, drawn as plain PBR/u,
  );
  assert.deepEqual(
    host.materialDiagnostics,
    ["sheen", "transmission"].map((layer) => ({
      type: "warning",
      message: `TN_RENDERER: TN_NATIVE_MATERIAL_APPROXIMATED MeshPhysicalMaterial: TN_MATERIAL_UNSUPPORTED ${layer}, drawn as plain PBR`,
    })),
  );
  assert.equal(host.stateAfterGlass, ready, "a transmissive mesh must not fail the host");
  assert.ok(
    host.compiledGlass > 0,
    `a transmissive mesh must not cancel the warm-up compile: ${host.compiledGlassError}`,
  );
  // Every refusal is named, never only the first: a later one (a failed onBeforeRender, a second refused
  // material) stayed silent behind the first. tnw_web_error keeps the last one named.
  assert.deepEqual(
    host.mixedBuilt,
    [0, 0, 0, 0, 0, 0],
    "the probe could not build the two refused meshes",
  );
  assert.equal(
    host.preparedMixed,
    1,
    `two refused meshes must not refuse the bake: ${host.preparedMixedError}`,
  );
  assert.match(
    host.preparedMixedError,
    /TN_MATERIAL_UNSUPPORTED transmission/u,
    "the bake named only the first refusal",
  );
  assert.equal(
    host.renderedMixed,
    0,
    `a frame that skipped two refused meshes still draws: ${host.renderedMixedError}`,
  );
  assert.match(
    host.renderedMixedError,
    /TN_MATERIAL_UNSUPPORTED transmission/u,
    "the frame named only the first refusal",
  );
  assert.equal(host.targetBuilt, 0);
  assert.equal(host.targetCleared, 0);
  assert.equal(host.failedReadIds.length, 2);
  assert.ok(host.failedReadIds.every((id) => id > 0));
  assert.deepEqual(host.failedTargetRead, {
    status: -1,
    error:
      "TN_WASM_READ_TARGET: GpuStatus::DeviceError: WGPUMapAsyncStatus_Error: injected read failure",
  });
  assert.deepEqual(host.abortedTargetRead, {
    status: -2,
    error:
      "TN_WASM_READ_TARGET: GpuStatus::DeviceError: WGPUMapAsyncStatus_Aborted: injected read abort",
  });
  assert.equal(host.disposedTarget, 0);
  assert.equal(
    host.recoveredTargetRead.status,
    1,
    "disposing a target must leave its pending copy readable",
  );
  // A default RenderTarget stores bytes, as three's (PRD-964): the cleared colour comes back within one 8-bit step.
  const half = (bits) =>
    (bits & 0x3ff ? 1 + (bits & 0x3ff) / 1024 : 1) * 2 ** (((bits >> 10) & 0x1f) - 15);
  host.readPixels
    .map(half)
    .forEach((value, i) =>
      assert.ok(Math.abs(value - [0.25, 0.5, 0.75, 1][i]) <= 1 / 255, `channel ${i} read ${value}`),
    );
  assert.equal(host.disposedReadId, 0, "a new read from the disposed target fails immediately");
  assert.equal(host.disposedReadError, "TN_WASM_READ_TARGET: GpuStatus::InvalidHandle");
  assert.equal(host.stateAfterTargetReads, ready);
  // PRD-966: the page's own pagehide destroys the device (browser-renderer.ts). That is not a device loss: the host
  // stays Ready and names no TN_WASM_DEVICE_LOST, as the desktop host already rules (webgpu/context.cpp).
  assert.equal(host.deviceCaptured, true, "the probe could not capture the host's device");
  assert.equal(host.stateAfterDestroy, ready, `destroying the device must not fail the host: ${host.destroyError}`);
  assert.doesNotMatch(host.destroyError, /TN_WASM_DEVICE_LOST/u);
});
