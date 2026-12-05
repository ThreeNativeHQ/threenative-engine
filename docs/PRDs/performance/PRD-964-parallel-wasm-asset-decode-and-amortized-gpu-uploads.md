---
prd_contract: v1
---

# PRD-964 — Parallel C++/Wasm glTF decode, zero-copy shared image hits, and amortized GPU uploads

**Status:** IN PROGRESS
**Priority:** P1 — resolves AC-1 through AC-4: stops JS from fetching and copying already-cached shared atlases across Wasm, parallelizes C++ glTF loading/meshopt decode with event-driven wakeup, and budgets per-frame GPU texture uploads to prevent streaming hitches
**Complexity:** 8 (HIGH) — ~8 implementation files (+2), concurrent C++ glTF job pool & per-ticket error state (+2), C++/Wasm ABI v14 completion wake (+2), renderer-side budgeted GPU texture upload queue (+2); risk override: none
**Owner:** João
**Depends on:** Coordinates with [PRD-459](../open-world/PRD-459-smooth-streaming-one-admission-budget-per-frame.md) (shared admission budget) and [PRD-368](../assets/PRD-368-compiled-pipelines-survive-a-relaunch.md) (persistent native `WGPUPipelineCache`), and complements PRD-963.

## Context

Even when network bytes are already cached on disk or shared across models, loading and streaming models through the owned C++/Wasm engine hits three CPU and GPU bottlenecks:

1. **Redundant JS fetch, Wasm heap copy, and full-buffer FNV-1a hashing on shared atlases:**
   - `packages/runtime-native/src/engine/assets/gltf/loader.cpp:47-71,978-987,1161` caches decoded shared images in C++ (`decodedUriImage`) keyed by `uri + size + FNV-1a(bytes)`.
   - However, JavaScript has no way to ask whether C++ already holds a decoded image for a URI. Every time a second model (e.g., 10 spruce trees sharing six 2048 px atlases) loads in `packages/three-native/src/addons/gltf-loader-web.ts:390-405`, JS fetches/reads the multi-MB image bytes, `stageFiles()` (`packages/three-native/src/browser-abi-types.ts:325-335`) allocates Wasm heap and `memcpy`s the bytes via `_tnw_web_gltf_file`, `tnw_web_load_gltf_begin` (`packages/runtime-native/src/engine/wasm/web_host.cpp:1178-1180`) copies the map into `GltfJob::files`, and C++ hashes the entire 10 MB buffer (`loader.cpp:60-71`) just to discover `decodedUriImage(key)` is already a hit and discard the buffer.
2. **Single FIFO glTF loader thread + 4 ms JS polling:**
   - `packages/runtime-native/src/engine/wasm/web_host.cpp:1089-1127` spawns a single detached `GltfLoaderThread` that processes every `GltfJob` strictly sequentially in a FIFO queue (and runs synchronously on the main thread when `__EMSCRIPTEN_PTHREADS__` is off).
   - `web_host.cpp:1014` stores errors in a single shared `std::string loadFailure`, which prevents concurrent model finalization across jobs.
   - Inside `loader.cpp:1170`, `predecodeImages()` only uses `JobPool::shared()` when `jobs.size() >= 2` (so a single-texture model decodes on the single loader thread), and `meshopt` buffer-view decompression runs serially per buffer view.
   - On the JS side, `packages/three-native/src/browser-abi-types.ts:392-401` polls `_tnw_web_load_gltf_done(ticket)` on a `setTimeout(..., 4)` loop (`GLTF_POLL_MS = 4`), adding 4–8 ms of wakeup delay per model.
3. **Unbudgeted synchronous GPU texture uploads hitch streaming frames:**
   - `packages/runtime-native/src/engine/renderer/renderer_material.cpp:337-352,432-454,534-538` calls `uploadMaterialTexture()` / `uploadCompressedLevels()` synchronously inside `materialTexture(*texture)` on the frame a new model or mip is first bound (`packages/runtime-native/src/engine/renderer/renderer_frame.cpp:4564-4575`), executing `gpu_.sync()` and all `wgpuQueueWriteTexture` calls at once outside `AdmissionBudget` (`PRD-459` Phase 2).

### Unreal reference (`UE 5.8.3` at `/home/joao/projects/UnrealEngine`)

- **Amortized CPU-to-GPU texture copies:** `r.Streaming.AmortizeCPUToGPUCopy` and `r.Streaming.MaxNumTexturesToStreamPerFrame` cap per-frame texture upload work during steady play. `UE 5.8.3: Engine/Source/Runtime/Engine/Private/Streaming/StreamingManagerTexture.cpp:1644-1662`.
- **Time-sliced async loading & high-priority startup allowance:** `s.AsyncLoadingTimeLimit` (5 ms default per frame) and `s.PriorityAsyncLoadingExtraTime` grant higher frame budgets behind loading screens and smaller caps during play. `UE 5.8.3: Engine/Source/Runtime/Engine/Private/CoreSettings.cpp:14,51-69`.

## Validation Scene & Controls

- **Benefit workloads:**
  - `examples/strata-terrain-preview/` (10+ tree/prop models sharing 2048 px atlases) — measures shared-image cache-hit savings and parallel C++ glTF throughput.
  - `examples/abyss-framework/playtests/world-flythrough.playtest.json` — measures frame-time p95 and max hitch while cells and textures stream into a 60 m/s camera.
- **Control workloads (must not regress):**
  - Single-model unique-texture load (`minimal` and `examples/native-smoke`) — verifies concurrent glTF workers and upload queue add zero extra frame latency when only 1 small model loads.
  - `packages/three-native/__tests__/web-host-abi.spec.ts` (single-threaded Node Wasm ABI check) — verifies single-thread fallback executes safely with zero deadlocks.
- **Hardware & Pass/Fail Bar:** RTX 2080 (desktop) and quiet laptop (Intel Iris Xe), headed WebGPU (`--browser-recipe webgpu`) + desktop native (`--target desktop`):
  - **0** JS image fetches or Wasm `stageFiles` copies for shared URIs already live in C++ `decodedUriImage`.
  - **≥2×** wall-clock speedup decoding a 10-model batch concurrently vs single-FIFO baseline on 4+ CPU cores, with **<1 ms** completion wakeup overhead (no `4 ms` polling).
  - `world-flythrough.playtest.json` holds frame p95 **≤16.7 ms** and max frame **≤33 ms** while new textures upload under budget; `pnpm parity` green.

## Solution

Eliminate redundant JS↔Wasm shared-image copies with a cheap URI residency probe, run C++ glTF decode jobs concurrently on `JobPool` with event-driven completion notification, and schedule GPU texture uploads through a per-frame upload budget.

```mermaid
flowchart LR
  JS["gltf-loader-web.ts: check tnw_web_has_decoded_image(uri)"] -->|hit| Skip["0 JS fetch, 0 Wasm copy, 0 hash"]
  JS -->|miss| Pool["Concurrent C++ GltfJobs (2-4 workers) + parallel meshopt/images"]
  Pool -->|Atomics / callback wake <1 ms| Ready["GltfResult ready (per-ticket error)"]
  Ready --> Queue{"Startup covered?"}
  Queue -- yes --> Fast["Uncapped / 8x GPU upload budget"]
  Queue -- no --> Budget["Play budget: max 2 ms or 4 MB / frame (coarse/tail draws meanwhile)"]
```

1. **Zero-copy shared-image cache hits (`Phase 1`):** Key `decodedUriImage` (`loader.cpp:47-71`) directly by canonical content-addressed URI when the filename carries a content digest (skipping full-buffer FNV-1a hashing while keeping byte-hash fallback for unhashed paths). Export `tnw_web_has_decoded_image(const char* uri)` from `web_host.cpp` (bumping `kWebHostAbi` from `13` to `14` and updating `web-host-abi.spec.ts`), and check it in `gltf-loader-web.ts:390-405` before calling `imageBytes()` or `stageFiles()` so cache hits skip JS reads, Wasm heap allocations, and `memcpy` completely.
2. **Parallel C++ glTF decode + event-driven wake (`Phase 2`):** Replace the single FIFO `GltfLoaderThread` (`web_host.cpp:1089-1127`) with bounded concurrent glTF workers (`min(4, max(1, workers / 2))`) so inner `JobPool` tasks (`predecodeImages()` and parallel `meshopt` buffer-view decompression) cannot deadlock. Move `loadFailure` off the global static string onto each `GltfJob` ticket for thread safety, and replace the `setTimeout(..., 4)` poll in `browser-abi-types.ts:392-401` with immediate completion notification (`Atomics.waitAsync` on a shared completion slot or an Emscripten main-thread callback).
3. **Budgeted per-frame GPU texture upload queue (`Phase 3`):** Queue newly created/upgraded texture uploads in `Renderer` (`renderer_material.cpp`, `renderer_frame.cpp`) under a per-frame budget (default 2 ms / 4 MB during play; uncapped/8× while `startupCovered`), keeping a material on its resident tail/coarse texture until its upload slice commits, and surface `uploadQueueDepth` / `uploadBytesPerFrame` in frame telemetry.

## Non-Goals

- Changing HTML/CSS loading splash rendering or `StartupReadiness` frame counts (`PRD-962`).
- Implementing KTX2 HTTP `Range` requests or camera mip-selection math (`PRD-963`).
- Implementing persistent disk serialization of `WGPUPipelineCache` (`PRD-368`).

## Acceptance Criteria

- [x] AC-1 [local]: When a shared content-addressed URI is already resident in `decodedUriImage`, `gltf-loader-web.ts` makes **0** `imageBytes()` fetches and **0** `stageFiles()` Wasm copies, and `loader.cpp` performs **0** FNV-1a re-hashes on that URI. proof: `pnpm exec vitest run packages/three-native/__tests__/gltf-loader-web.spec.ts packages/three-native/__tests__/gltf-files-scratch.spec.ts packages/three-native/__tests__/web-host-abi.spec.ts` — Evidence: All 24 facade tests passed, including zero calls to fetch a resident image and a zero-byte URI lease through the Wasm bridge. Five Chromium tests passed. In both actual Wasm builds the cold external-atlas model staged 83 bytes, the host reported the URI resident, and a second model loaded with no image payload. Before the first decode the host refused that same empty lease. Native and both Node Wasm glTF hierarchy tests passed, including the C++ assertion that a cooked cache hit shares the decoded pixel source without calling readUri. With no input bytes read on the hit, the FNV-1a fallback has no buffer to hash.
- [ ] AC-2 [local]: Concurrent C++ glTF loading achieves ≥2× throughput on a 10-model multi-model decode test on 4+ threads, preserves thread-safe per-ticket error messages, wakes JS in <1 ms without `setTimeout(4)` polling, and stays deadlock-free in single-thread Node Wasm builds. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` plus concurrent Wasm load benchmark — Evidence: 24 facade/ABI tests, single-thread and threaded Wasm builds, and a Chromium test with 10 successful tickets and 2 distinct interleaved errors passed. A paired Chromium 151 diagnostic on a 24-logical-core host with eight engine workers measured five batches of ten copies of the 139,580-byte Strata mannequin GLB. The batch median was 49.9 ms baseline and 87.8 ms candidate with cold workers, and 24.8 ms baseline and 38.5 ms candidate after one warm-up load. After the worker-pool fix, the paired medians were 49.8/74.3 ms cold and 24.8/34.7 ms warm (baseline/candidate). The candidate improved against its earlier samples and still missed the ≥2× goal. In Chromium, a same-build diagnostic compared feeding ten distinct cooked Abyss models one ticket at a time or all together across five paired runs. Cold medians were 58.9/58.8 ms and warm medians were 18.1/14.7 ms (one at a time/all together). In the queued cold trace all 12 worker starts were lazy, with median worker-ready bounds of 18.6–29.2 ms from batch start. Two separate one-variable A/Bs used that same ten-model workload. Keeping four loader threads and disabling only their shared inner fork/join pool measured 57.5/50.1 ms cold and 17.6/17.2 ms warm (control/diagnostic). Moving only transform slot reset work outside the allocator mutex measured 63.7/61.1 ms cold and 16.3/17.9 ms warm. Both diagnostics were reverted. Neither A/B shows a material warm throughput gain. A diagnostic build timestamped the worker immediately before releasing its completion word and the JS promise immediately after Atomics.waitAsync resumed, using timeOrigin + performance.now() in both realms. In five cold and five warm batches of ten distinct models, all 100 live waits resumed in under 1 ms. Observed p95 was 0.025 ms cold and 0.030 ms warm, with a 0.125 ms overall maximum. The timestamp hook was removed after the measurement. An exact FIFO baseline (d6cb74348) versus candidate (f646daee3) run on those same ten distinct models measured 50.81/76.76 ms cold and 16.88/17.96 ms warm across five interleaved batches per mode on Chromium 151. A timed build found that the four animation-heavy models spent 3.0–6.4 ms each in generic JSON parsing and 0.2–0.3 ms in meshopt with warm workers. A follow-up disabled the inner pool in both variants and compared one loader worker against four. The warm batch improved from 22.14 to 16.16 ms while the median post-start time across the four largest jobs rose from 4.58 to 11.46 ms. Cold batch latency changed from 50.39 to 54.75 ms, first worker start from 12.18 to 14.72 ms, and the four largest jobs’ median post-start time from 4.59 to 37.55 ms. Timed source edits were reverted. A heavier batch used ten actual Strata preview GLBs with 36 embedded JPEG/PNG images (17.19 MB of files). Across five interleaved batches per mode with the exact two builds, medians improved from 208.50 to 158.19 ms cold (1.32×) and 158.54 to 96.48 ms warm (1.64×). These assets exercise embedded image decode. The separate cooked shared-URI proof uses fixtures. The ≥2× throughput requirement remains open.
- [ ] AC-3 [local]: `Renderer` amortizes post-reveal GPU texture uploads to ≤2 ms / 4 MB per frame (uncapped/8× while `startupCovered`), keeps coarse/tail textures bound until upload completes, and passes `world-flythrough.playtest.json` at p95 ≤16.7 ms and max ≤33 ms. proof: `node packages/playtest/dist/runner/cli.js examples/abyss-framework/playtests/world-flythrough.playtest.json --browser-recipe webgpu` — Evidence: pending.
- [ ] AC-4 [local]: Desktop native and Wasm conformance suites pass with the updated ABI and upload queue (`minimal` / `native-smoke` control shows zero regression). proof: `pnpm native:build && pnpm wasm:build && pnpm parity` — Evidence: pending.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Shared URI residency check (`kWebHostAbi = 14`) | `gltf-loader-web.ts:390` → `browser-abi-types.ts` → `web_host.cpp` `tnw_web_has_decoded_image` → `loader.cpp` `decodedUriImage` | Replaces blind JS fetch + Wasm `stageFiles` memcpy + full-buffer hash on shared atlases | AC-1 |
| Bounded parallel glTF jobs & instant wakeup | `web_host.cpp:1089-1222` + `loader.cpp` + `browser-abi-types.ts:392` | Replaces single FIFO `GltfLoaderThread`, global `loadFailure`, and `GLTF_POLL_MS = 4` loop | AC-2 |
| Budgeted GPU texture upload queue | `renderer_material.cpp:515-538` + `renderer_frame.cpp:4564` + `game-frame-loop.ts` | Replaces synchronous unbounded `gpu_.sync()` + `wgpuQueueWriteTexture` on first draw | AC-3, AC-4 |

## Execution Phases

#### Phase 1: Zero-copy shared-image cache hits (`tnw_web_has_decoded_image`)

**Status:** IN PROGRESS
**Files:** `packages/runtime-native/src/engine/assets/gltf/loader.cpp`, `packages/runtime-native/src/engine/wasm/web_host.cpp`, `packages/three-native/src/browser-abi-types.ts`, `packages/three-native/src/browser-renderer.ts`, `packages/three-native/src/addons/gltf-loader-web.ts`, `packages/three-native/__tests__/web-host-abi.spec.ts`, `packages/three-native/__tests__/gltf-files-scratch.spec.ts`.
**Implementation:** In `loader.cpp:47-71`, key `decodedUriImage` directly by canonical URI when the URI carries a content digest, keeping the FNV-1a byte hash only as fallback for unhashed paths. Export `tnw_web_has_decoded_image(const char* uri)` in `web_host.cpp` (bumping `kWebHostAbi` and updating `web-host-abi.spec.ts`), and query it in `gltf-loader-web.ts:390-405` to skip `imageBytes()` and `stageFiles()` whenever C++ already holds the decoded `TextureSource`.
- [x] Key content-addressed URIs in `loader.cpp` without hashing buffers, export `tnw_web_has_decoded_image` (`kWebHostAbi = 14`), and skip JS fetch/`stageFiles` on cache hits in `gltf-loader-web.ts`. proof: `pnpm exec vitest run packages/three-native/__tests__/web-host-abi.spec.ts packages/three-native/__tests__/gltf-files-scratch.spec.ts packages/three-native/__tests__/gltf-loader-web.spec.ts` — 24 facade, scratch and ABI tests passed. Both Wasm builds succeeded.
- [ ] Verify single-thread and multi-thread C++ glTF cache hit behavior on Strata shared-atlas models. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` — The real browser Wasm tests verified the shared-image lease in both builds with two models using the existing external-atlas fixture. A cooked Strata scene still needs its own run.

#### Phase 2: Parallel C++ glTF decode jobs and event-driven completion

**Status:** IN PROGRESS
**Files:** `packages/runtime-native/src/engine/wasm/web_host.cpp`, `packages/runtime-native/src/engine/assets/gltf/loader.cpp`, `packages/three-native/src/browser-abi-types.ts`, `packages/runtime-native/tests/`.
**Implementation:** Replace the single FIFO `GltfLoaderThread` (`web_host.cpp:1089-1127`) with bounded concurrent glTF jobs (`min(4, max(1, workers / 2))`) and parallelize `meshopt` buffer-view decompression across views in `loader.cpp` so inner `JobPool` image decodes remain deadlock-free. Move `loadFailure` onto each `GltfJob` ticket for thread safety, and replace the 4 ms `setTimeout` loop in `browser-abi-types.ts:392` with `Atomics.waitAsync` / Emscripten callback wakeup.
- [x] Run bounded concurrent C++ `GltfJob` workers with parallel `meshopt` view decode and per-ticket error strings (preserving deadlock-free single-thread fallback). proof: `pnpm --filter @threenative/runtime-native native:test:cpp` and `pnpm wasm:build` — Both Wasm builds passed. The decoder browser suite passed on threaded and single-thread hosts, including 10 valid concurrent tickets and 2 distinct interleaved errors. The focused native glTF hierarchy test passed. A three-caller stress test reproduced nested job errors reaching the wrong caller. The pool now captures the local exception before accepting another job and parks idle worker threads until another generation. All seven native pool tests passed, the stress case passed 25 consecutive runs, and all three Chromium decoder tests passed on the rebuilt Wasm.
- [ ] Replace `GLTF_POLL_MS = 4` polling in `browser-abi-types.ts` with immediate completion notification (<1 ms wakeup) and verify ≥2× throughput on a 10-model decode batch. proof: `pnpm exec vitest run packages/three-native/__tests__/gltf-files-scratch.spec.ts` plus 10-model concurrent Wasm decode timing run

#### Phase 3: Budgeted per-frame GPU texture upload queue

**Status:** IN PROGRESS
**Files:** `packages/runtime-native/src/engine/renderer/renderer_material.cpp`, `packages/runtime-native/src/engine/renderer/renderer_frame.cpp`, `packages/runtime-native/src/engine/renderer/renderer.h`, `packages/core/src/game-frame-loop.ts`.
**Implementation:** Queue new/upgraded texture uploads in `Renderer` (`renderer_material.cpp:515-538`, `renderer_frame.cpp:4564`) with a per-frame play budget (2 ms / 4 MB default; uncapped/8× while `startupCovered`), retaining the existing coarse/tail texture view until the pending upload slice commits. Expose `uploadQueueDepth` and `uploadBytesPerFrame` counters, then run `world-flythrough` and `pnpm parity`.
- [ ] Add budgeted per-frame GPU texture upload queue in `Renderer` (2 ms / 4 MB play cap, uncapped/8× behind startup cover) keeping tail/coarse views active until commit. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` and `pnpm native:build && pnpm wasm:build` — A focused Dawn test reproduced a single bulk upload exceeding 4 MiB. On the RTX 2080, the revised renderer uploaded 1 MiB in the first play frame for both a new BC7 chain and a 16 MiB RGBA image. The BC7 coarse mip remained drawable until the fine mip committed, and the RGBA placeholder was replaced after all rows arrived. All four native compressed-texture tests, three Chromium Wasm decoder tests, and 145 focused TypeScript tests passed. Both Wasm builds and the Linux V8 player build succeeded. Upload queue depth and bytes per frame are reported by the owned-engine facades. Explicit texture operations and special texture paths can still upload synchronously. The 2 ms cutoff is checked before each slice and does not preempt a queue write. A paired browser fixture on headed RTX 2080 attached a new 2,048 px RGBA texture after 60 warm frames. In two candidate runs the full 16 MiB arrived across five submitted frames. The peak was 4 MiB in each run, and the queue drained. Peak CPU time in the render call was 11.8/12.7 ms on exact Develop and 4.4/6.2 ms on the candidate. All four browser frame-gap maxima rounded to 16.7 ms. The two settled captures matched pixel for pixel and were independently rated NEUTRAL. This fixture measured per-frame upload bytes and CPU render-call time. World flythrough frame pacing and the 2 ms upload-time budget still need qualification.
- [ ] Qualify `world-flythrough` frame pacing (p95 ≤16.7 ms, max ≤33 ms), `native-smoke` control, and cross-target parity (AC-3, AC-4). proof: `node packages/playtest/dist/runner/cli.js examples/abyss-framework/playtests/world-flythrough.playtest.json --browser-recipe webgpu` and `pnpm parity` — Abyss selects Three.js WebGPU, so these two pairs are control runs. Candidate p95 was 1.0 ms in both and worst frames were 85.6 and 85.0 ms (baseline 55.4 and 83.4 ms). The same eight terrain and shadow checks failed in all runs. Two candidate runs and one baseline also failed the diagnostic check. An independent reviewer judged all four screenshot pairs NEUTRAL and identified minor camera drift at B and C. The focused texture-material conformance row passed on owned Wasm and V8 desktop, with zero pixel mismatch against the independent Three.js browser reference on desktop. The owned native-smoke attempt failed at startup because the fixture bundle needs the legacy host canvas. The owned compressed-texture-preparation conformance row was rejected at desktop bundle time for unbound imports. Full suite and owned-renderer representative flythrough are still open.

The renderer now advances in row slices when adding finer compressed mips to an existing texture. The 4 MiB play cap and cover-time completion passed the native test with an 8 MiB BC7 level. The previous view stays active until a whole mip uploads. Both Wasm targets built and all five focused native codec tests passed. Newly allocated texture uploads and queue telemetry remain open.

The headed NVIDIA Turing world flythrough reported 1.9 ms p95 and 82.5 ms maximum from its latest 1,024 frame samples. The maximum missed the 33 ms threshold. Eight terrain and shadow assertions failed. The run saved five gameplay captures.
