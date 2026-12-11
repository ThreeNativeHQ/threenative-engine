# PRD-968 — Two web device errors: a Firefox render bundle and a query set that cannot allocate

**Status:** DONE
**Priority:** P1 — AC-1 and AC-3 stop two device errors that end the game on the default web engine (wasm). In AC-3, the error ends the start itself.
**Complexity:** 1 (LOW)
**Owner:** Claude (Opus 5.5)
**Depends on:** None

## Context

Dev and prod engine telemetry, 2026-12-07 to 2026-12-10 (`tn-telemetry.mjs engine|code --days 3 --level error`), shows two engine errors. No commit on `origin/develop` since 2026-12-01 touches either cause (`git log -S`/`-G` on `RenderBundle`, `depthReadOnly`, `QuerySet`). Every other recent error is either fixed (`313edb772a` for `TN_STARTUP_STALLED`, PRD-951 for `TN_NO_RENDERER`) or game-side.

1. **`TN_WASM_DEVICE_ERROR`: "Render bundle has incompatible read-only flags"** (in `CommandEncoder::finish`, `execute_bundle`).
   - Seen in 3 sessions: 0.3.37 `wasm` (`my-game`, dev, at `TN_START_FAILED`) and 0.3.22 `threenative` (a third-party game, prod).
   - The `Caused by:` text is in wgpu format, so the browser is Firefox. Dawn (Chrome) does not reject the same frames.
   - Bundles: `packages/runtime-native/src/engine/renderer/renderer.cpp`. Read-only replay bundles set `depthReadOnly = true` and leave `stencilReadOnly` false (`:1543-1546`). The other bundles leave both flags false (`:1173`, `:1338`, `:1408`).
   - Passes: the aux pass (`:1623`) and the velocity pass (`:1686`) set `depthReadOnly = true`. They run the replay bundles (`:1628`, `:1708`).
   - The telemetry message is cut before it names the flags. So the mismatched pass, the mismatched aspect (depth or stencil) and the bundle are not yet known.
2. **`TN_WASM_RENDERER_LOST`: "Error creating query set: Cannot allocate sample buffer"** (`CreateQuerySet`).
   - Seen in 2 sessions, 0.3.27 and 0.3.22. The text is a Dawn Metal message, so the browser is Chrome on macOS.
   - The query set is created in `FrameGpuTimer::FrameGpuTimer` (`frame_gpu_timer.h:38-46`). The renderer constructs one at `renderer.cpp:238`. It runs whenever the device has `timestamp-query`, even when GPU timing is never turned on. Only `setGpuTimer` (`renderer.h:1017`) and adaptive shadow refresh (`renderer_shadow.cpp:63`) enable timing.
   - The failed creation is an uncaptured device error. `web_host.cpp:287` turns every uncaptured error into `fail("TN_WASM_DEVICE_ERROR: …")`, so the renderer draws nothing after it. Optional instrumentation should not do that.

## Solution

1. **Query set.**
   - Create the query set on the first enable, not at construction.
   - Wrap the creation in an error scope (`OutOfMemory` and `Validation`).
   - If the scope reports an error, release the query set and keep `queries == nullptr`. `active()` and `measurePass()` already treat that as untimed. Name the refusal once as a warning.
   - Adaptive shadow refresh already runs untimed when the timer is inactive, so it needs no new fallback.
2. **Render bundle.**
   - Reproduce the error in local Firefox 161 (`/usr/bin/firefox`) on the wasm engine. Read the full wgpu message to learn the pass, the aspect and the bundle.
   - Make each bundle's `depthReadOnly`/`stencilReadOnly` match the pass that runs it, at the one place that records that bundle. Use the root cause; do not add a per-browser branch.
   - Depth32Float has no stencil aspect, so setting `stencilReadOnly` changes nothing on Dawn.
   - **Repro result (2026-12-10): the stencil guess was wrong.** Firefox 153 and 161 drop `depthReadOnly` from `createRenderBundleEncoder`, so every bundle reaches wgpu as depth-writable. A spec-correct read-only bundle in a read-only pass is refused, with or without `stencilReadOnly`. No flag value can fix it. The fix: no bundle runs in a depth-read-only pass. The aux and velocity passes load and store depth, and their bundles are recorded depth-writable. Their pipelines write no depth, so the depth is unchanged.

## Non-Goals

- Mini Rally (0.3.22, prod, 14 `TN_NO_RENDERER` events). It is a third-party game on an old build, and PRD-951 fixed the engine side.
- River Rascals faults. The bad `interactionGroups` mask, the virtual-shadow options that the wasm backend refuses, the physics 403 and the unresolved GLB/WAV paths are all game or hosting faults.
- The River Rascals stall at 26.7% while 4 GLBs load (5 sessions, 0.3.37). The cause is unverified. File it separately if it continues on 0.3.39 or later, which ignores hidden-tab time.
- GPU timing on devices that cannot allocate the query set. Timing stays off there.

## Acceptance Criteria

- [x] AC-1 [local]: When `createQuerySet` fails on the device, the Wasm host stays Ready and renders frames. `tnw_web_error` holds no `TN_WASM_DEVICE_ERROR`, and one warning names the refused timer. proof: a new step in `tests/fixtures/web-host-refusal-probe.mjs` makes `GPUDevice.prototype.createQuerySet` produce a device error, then `pnpm wasm:build && TN_WEB_HOST_REQUIRE=1 pnpm --filter @threenative/runtime-native exec vitest run tests/web-host-refusal.test.mjs`. Red on the base source. Evidence: 2026-12-10, red on the pre-fix `build/web` (`TN_WASM_DEVICE_ERROR: Query count (8192) exceeds the maximum query count (4096).` failed the host); green after `pnpm wasm:build` (1/1 passed): host Ready for 10 polls, GPU timer field 0, one `TN_GPU_TIMER_REFUSED` warning.
- [x] AC-2 [local]: A device with `timestamp-query` and no enabled timing creates no query set. The first enable creates exactly one. proof: a new case in `tests/native-engine/frame_gpu_timer_test.cpp`, run with `ctest --test-dir build/tn-engine-render -R frame_gpu_timer`. Evidence: 2026-12-10, run in `build/tn-engine-only` (this checkout has no `tn-engine-render`): `native_engine_frame_gpu_timer_lazy_query_set` passed, 4/4 frame_gpu_timer tests passed. Red on base: the base timer has no `enable()`; its constructor created the set.
- [x] AC-3 [local]: The scene that reproduces the Firefox bundle error starts and renders in Firefox 161 on the wasm engine, with no `TN_WASM_DEVICE_ERROR`. proof: a playtest run with Firefox against the repro example (named in Phase 2). It must fail on the base source with "incompatible read-only flags". Evidence: 2026-12-10. The playtest runner drives no Firefox, so Playwright Firefox 153 (`firefoxUserPrefs` `dom.webgpu.enabled`) ran the scaffolded **starter** kit (TRAA at 4x, so the velocity pass replays a bundle) on `:0`. Base: `TN_WASM_DEVICE_ERROR: In a execute_bundle command, caused by: Render bundle has incompatible read-only flags: bundle has flags depth = false and stencil = true, while the pass has flags depth = true and stencil = true`, then `TN_WASM_RENDERER_LOST` and `TN_WORKER_FAILED`. Fix: 6 `TN_FRAME_BUDGET` windows, no `TN_WASM_*` error, the scene and HUD render. System Firefox 161.0.1 runs a minimal WebGPU page: read-only bundle in a read-only pass REFUSED (also with `stencilReadOnly`), writable bundle in a writable pass ok. That message matches the telemetry text (`In CommandEncoder::finish`). The game itself did not run in 161, because no driver attaches to it.
- [x] AC-4 [local]: The same scene in Chromium WebGPU renders the same as the base: same pass count and no new errors. A fresh visual judge rates it NEUTRAL or IMPROVEMENT (engine `CLAUDE.md` visual-judge rule). proof: `pnpm playtest:game --browser-recipe webgpu`, 2 runs per arm, `adapter.info` checked. Evidence: 2026-12-10. The kit has no `playtest:game` script, so its own `survives` scenario ran (`threenative-playtest --browser-recipe webgpu --headed`) on the scaffolded starter: BEFORE from the pre-fix packages, AFTER re-scaffolded from the fixed ones. All 4 runs exit 0 on adapter NVIDIA `turing` (RTX 2080), with 0 console errors and the same passes, `main` 34 draws and `shadow` 12 draws (p50 of the last `TN_FRAME_BUDGET`). A fresh read-only visual judge returned **NEUTRAL**: the BEFORE/AFTER mean pixel difference is 0.90 and 0.93, the run-to-run noise is 0.62 and 0.75 (0-255), and the motion-vector pass shows no ghosting or trails. Frames: `prd-968-screenshots` branch (https://github.com/ThreeNativeHQ/threenative-engine/blob/prd-968-screenshots/before-run1.png, https://github.com/ThreeNativeHQ/threenative-engine/blob/prd-968-screenshots/after-run1.png).

## Blocked on

- A Chrome-on-macOS device that really fails the allocation. None is on the LAN. AC-1 injects the failure instead, and the release follow-up below confirms it in the field. Unblocked by: the first release that carries Phase 1.

## Follow-up after release

- `tn-telemetry.mjs code TN_WASM_RENDERER_LOST --days 7 --engine <version>` shows no "Cannot allocate sample buffer".
- `tn-telemetry.mjs code TN_WASM_DEVICE_ERROR --days 7 --engine <version>` shows no "incompatible read-only flags".

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| GPU pass timer | `Renderer` constructor (`renderer.cpp:238`), then `setGpuTimer` / adaptive shadow refresh enables it | Eager creation at construction becomes creation on first enable | AC-1, AC-2 |
| Render bundle read-only flags | `replay` in `renderer.cpp` (the aux pass and the velocity pass, the only passes that ran a bundle with read-only depth) | Read-only depth in those two passes becomes load and store, and their bundles are recorded depth-writable | AC-3, AC-4, `examples/wasm-engine-boot` `playtest:post-firefox-bundles` |

## Execution Phases

#### Phase 1: A query set that cannot allocate leaves timing off, not the renderer lost
**Status:** DONE
**Files:** `packages/runtime-native/src/engine/renderer/frame_gpu_timer.h` (create on first enable, in an error scope), `renderer.h` / `renderer_shadow.cpp` (enable through one call that creates the set), `tests/native-engine/frame_gpu_timer_test.cpp`, `tests/fixtures/web-host-refusal-probe.mjs`, `tests/web-host-refusal.test.mjs`.
**Implementation:** Replace the two `passTimer_->enabled = …` writes with one `enable(bool)` that creates the query set the first time. The error scope pops asynchronously on Wasm. Until the pop reports success, the timer stays inactive. On an error, the timer releases the set and stays off.
- [x] Lazy creation: no query set until timing is enabled. proof: `ctest --test-dir build/tn-engine-only -R frame_gpu_timer`, 4/4 passed. Covers AC-2.
- [x] A failed creation keeps the Wasm host Ready. proof: the AC-1 command, red on the pre-fix build, 1/1 passed on the fix. `gpuTimerAvailable` now means "supported and not refused": `browser-renderer.ts` reads it once at start, before the Wasm error scope settles. Covers AC-1.

#### Phase 2: Bundle read-only flags match their pass in Firefox
**Status:** DONE
**Files:** `packages/runtime-native/src/engine/renderer/renderer.cpp` (the bundle record site or sites that the repro names).
**Implementation:**
1. Run a wasm-engine example (`examples/wasm-engine-boot` first, then a kit with post effects) in Firefox 161 until the error reproduces.
2. Record the full message here, with the pass, the aspect and the flags.
3. Fix the flags at the record site.
4. If no example reproduces it, record which examples were tried. Then move the phase under `## Blocked on` with the missing repro.
- [x] Firefox reproduction recorded, with the full message and the example. proof: the AC-3 base run (starter kit, Firefox 153), and the minimal page in Firefox 161. The aux and velocity passes were the only ones to replay a read-only bundle. `post.html`, `ssgi.html` and `index.html` of `wasm-engine-boot` did not reproduce, because at 1x the aux targets join the main pass (PRD-914). Covers AC-3 red.
- [x] Firefox renders the repro scene with no device error. proof: the same run on the fix (starter re-scaffolded from the fixed packages, `cmp` showed the same Wasm). Lock for Chromium: `pnpm --filter wasm-engine-boot playtest:post-firefox-bundles` (`post.html?antialias=1&firefoxBundles=1`, which strips the bundle flags as Firefox does). It is red on the pre-fix engine, where Dawn says `DepthReadOnly (0) of renderBundles[0] is not compatible with DepthReadOnly (1)` and the renderer is lost. It is green on the fix (exit 0, 0 failed assertions). The scenario asserts no steady counters: the pre-fix engine already makes 86 bind groups per steady window at 4x (the fix makes 83), a separate issue. Covers AC-3.
- [x] Chromium renders the same, and the visual judge passes. proof: the AC-4 runs, same passes, 0 errors, judge NEUTRAL. Native (Dawn desktop) was not run: the change is the same C API on that host, and it gives up only a read-only depth that no pipeline there needed. Covers AC-4.
