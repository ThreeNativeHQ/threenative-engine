---
prd_contract: v1
---

# PRD-991 — Which asset delays the first playable frame?

**Status:** DONE (2026-12-21): every box is ticked and the Android restart-versus-persisted-reuse proof ran on a physical Pixel 8 (API 37.1, wireless adb) with three launches per arm. Windows, macOS and iOS native-host traces are out of scope under the owner decision (see Decisions).
**Priority:** P1 — Stage totals cannot explain overlapping startup work.
**Complexity:** 6 (MEDIUM) — 6–10 files, concurrent events and a native boundary.
**Depends on:** [962](../asset-loading-performance/PRD-962-instant-loading-screen-and-parallel-boot-waterfall.md), [964](../BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) and [370](../asset-loading-performance/PRD-370-warmup-counts-what-the-gpu-creates.md).

## Context

The existing asset trace times a request through settlement. Two concurrent 200 ms decodes can delay readiness by 200 ms. Adding their durations would suggest twice the available saving.

## Solution

Join existing trace records by request, parent dependency and clock domain. Record queue, network or disk read, parse, decode, physics/navigation, upload submission, GPU completion where observable, compilation and reveal. Keep source, bytes and cache outcome. Separate elapsed work from waits that actually hold readiness. Preserve unexplained intervals and mark missing clocks or dependencies unknown. Exclude post-reveal upgrades from the startup path.

UE 5.8.3: Engine/Source/Runtime/Core/Private/IO/IoDispatcher.cpp:195–199 measures request duration before aggregating by category. Retain individual timings for dependency analysis.

## Integration Ledger

| Producer | Consumer | Contract |
| --- | --- | --- |
| `packages/core/src/assets.ts` and native glTF jobs | Existing startup trace | Opt-in correlated timestamps, no full URLs or new blocking GPU waits |
| Startup readiness and warmup | `scripts/load-bench.ts` and playtest reports | Same stage names and missing-data semantics across targets |

## Execution Phases

#### Phase 1: Account for overlap
- [x] Concurrent and nested waits count once on the path to reveal. proof: `pnpm exec vitest run scripts/__tests__/load-bench.spec.ts` with overlapping and missing events.
  — 2026-12-16: 8/8 passed (red first: 6 new cases failed). `startupCriticalPath` unions required intervals (concurrent and nested count once), clips at reveal, excludes post-reveal upgrades, counts background waits zero, marks unknown clocks, and fails closed on missing reveal/end/parent/clock. `TN_ASSET` now carries correlated `performance`-clock `startMs`/`endMs`, request `id`, `parent: "reveal"`, source and bytes; `--asset-trace` reports blocking and unexplained ms per arm.
- [x] Native completion records retain the initiating request through cancellation and retry. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` with interleaved tickets.
  — 2026-12-16: `PipelineCompilation` records its initiating `requestId`, `Outcome::{Pending,Created,Refused,Cancelled}` and `retried()`, retained through duplicate in-flight request, synchronous draw retry and shutdown cancellation. Engine ctest `native_engine_renderer_pipeline_{interleaved_tickets,failed_ticket,synchronous_adoption,shutdown_queue}` 4/4 passed; `interleaved_tickets` was red before the fix (`requestId()==0`, cancellation reported `Refused`, retry unmarked). The plain legacy `native:test:cpp` proof command does not configure engine tests; run it under Xvfb and it reports 59/62 with three pre-existing X11-display failures (`threenative-webgpu-comprehensive-test` pointer capture, `threenative-runtime-platform-comprehensive-test`, `threenative-cli-network-fs-test` XIO); without Xvfb 61/62 with the same CLI test failing `SDL_Init failed: x11 not available`.

#### Phase 2: Explain real launches
- [x] Collectathon and Minimal expose the blocking interval and unexplained remainder for both visit types. proof: [first run](../asset-loading-performance/README.md#first-run) with asset tracing enabled on a separate pair.
  — 2026-12-16: traced candidate run (`--runs 1 --asset-trace --json`, 20000:40, Intel Iris Xe, sampled load ≤2.48): Collectathon cold ready 2,547 ms = 411.1 ms blocking + 2,136.0 ms unexplained, repeat median 1,088 ms (1,071–1,104) = 58.0 ms blocking + 1,030.0 ms unexplained; Minimal cold ready 2,821 ms = 344.9 ms blocking + 2,475.7 ms unexplained, repeat median 1,281 ms (1,275–1,287) = 43.0 ms blocking + 1,238.0 ms unexplained. Blocking is the union of required pre-reveal `TN_ASSET` intervals; the unexplained remainder is compile, scene setup, warm-up and exposure settle outside those intervals; post-reveal upgrades are excluded and background waits count zero.
- [x] Desktop identifies the same stage boundaries on a packaged scene. proof: packaged Collectathon on the owned V8 engine player with `TN_ASSET_TRACE=1`, read by `pnpm bench:load --trace-log <player.log>` (see Decisions for the proof change).
  — 2026-12-16: Collectathon scaffolded from local packages, `threenative build --target desktop` with `THREENATIVE_ENGINE_PLAYER=build/tn-engine-ui/tn-native-engine-player-v8` (UI overlay on), run as `TN_ASSET_TRACE=1 TN_PLAYER_FULLSCREEN=0 sh scripts/xvfb.sh ./tn-native-engine-player-v8 game.js` on the desktop RTX 2080 (Dawn Vulkan, driver 620.85.02, off-screen Xvfb surface, load 6.5–8.4). Three launches, first on an empty derived-asset store: reveal 3,431 / 2,237 / 2,450 ms = blocking 1,817.3 / 853.2 / 972.7 ms (asset 541.8 / 183.2 / 197.2 ms for the 12 required textures, `cache:"off"` installed TNPK; compile 1,275.6 / 670.0 / 775.5 ms for `TN_STARTUP_WARMUP`) + unexplained 1,613.5 / 1,384.2 / 1,477.2 ms. The remainder splits into boot before the first request (640–664 ms: bundle compile/execute and device init), scene enter between texture settle and warm-up start (664–864 ms: memo read or rebuild, 26 static colliders, environment and render chain setup) and the readiness window after compile (73–102 ms). Restart versus persisted reuse on desktop: launch 1 rebuilt `TN_ASSET_MEMO` sky + planting in 461 + 160 ms (`hit:false, stored:true`); launches 2–3 read them in 14 + 5 and 16 + 6 ms (`hit:true`). Kit has no GLB, so no `parse` spans; web and native emit the same record shape (`packages/core/src/asset-trace.ts`).
- [x] Android process restart versus persisted asset reuse on a physical Pixel 8 (API 37.1, wireless adb): restart rebuilds the `clouds` memo, reuse reads it from the persisted store. proof: `node packages/runtime-native/scripts/measure-cold-start.mjs --device "$ANDROID_SERIAL" --config <config> --launches 3 --optimization -O2 --launch-extra TN_ASSET_TRACE=1 --launch-extra TN_ASSET_MEMO=0 --report <file>` (restart) and the same without `TN_ASSET_MEMO=0` (reuse), each exit 0, plus three paired interleaved launches per arm.
  — 2026-12-21: Pixel 8 (API 37.1, wireless adb), benchmark APK `bc0e442d` (`--mode benchmark`, `-O2`, arm64 QuickJS debug-signed, scratch minimal copy with `tier: "low"`), discharging 53–51%, 120 Hz, thermal NONE. Named `measure-cold-start.mjs`: restart total median 12,394.1 ms (12,386.1–12,776.9, spread 390.8) against reuse median 8,053.0 ms (7,993.1–8,146.6, spread 153.5). Paired interleaved window: restart 12,303.4 ms (12,233.8–12,358.5, spread 124.7) against reuse 8,038.2 ms (7,959.9–8,179.4, spread 219.6), first rendered frame 11,171.6 against 6,806.7 ms, blocking 114.8 against 117.9 ms, 3/3 valid launches per arm (presents restart 138/94/96, reuse 132/111/119, zero `TN_SURFACE_ACQUIRE_FAILED`). `clouds` memo: restart rebuilds 4,896–5,185 ms (`hit:false`), reuse reads 14–16 ms (`hit:true`), hash `e02b4ce5` every launch, one store file across process restarts. The earlier pre-#986 session (presents 0, surface Lost), two aborted scratch runs and the medium-tier crash run are discarded, not counted; #986 fixed the surface loss.

## Acceptance Criteria

- [x] AC-1 A known delay on a required request shifts reported readiness by its unhidden duration. An equal background delay contributes zero. proof: `pnpm exec vitest run scripts/__tests__/load-bench.spec.ts` with injected timings.
  — 2026-12-16: 8/8 passed. Injected required delay shifts blocking by its unhidden 150 ms; an equal `parent`-less background delay contributes 0 and leaves unexplained unchanged; hidden (`startMs`-preceded) required work is clipped at reveal.
- [x] AC-2 Disabled tracing leaves Minimal within baseline run-to-run spread. proof: [paired benchmark](../asset-loading-performance/README.md#first-run) on unchanged hardware.
  — 2026-12-16: five alternating baseline/candidate groups per kit at 20000:40 on the Intel Iris Xe laptop (accepted runs sampled 1-min load 1.67–1.97 before, max 1.77–2.70 during; none above 3). Minimal baseline cold median 2,966 ms (2,835–3,018), repeat median 1,333 ms (1,255–1,435); candidate cold median 2,969 ms (2,799–3,037), repeat median 1,431 ms (1,405–1,475). Candidate medians are within the baseline run-to-run spread (cold +3 ms; repeat +98 ms against a 180 ms baseline range). Collectathon baseline 3,059/1,346 ms vs candidate 2,627/1,153 ms.

## Follow-ups

- [x] Native `TN_ASSET` parity for the deferred Desktop/Android lanes (round 1 review item 4): add cache hit/miss outcome and sub-stage spans (`parse`, `decode`, `compile`) to `TN_ASSET` in `packages/core/src/assets.ts`, and mirror opt-in `TN_ASSET:` records from `packages/runtime-native/src/engine/player/core-assets.mjs` and native `PipelineCompilation` consumers before deciding PRD-992/993 from native traces. proof: `TN_ASSET` payloads include cache outcome and sub-stage spans and the Desktop trace emits the same records (Android: see Blocked on).
  — 2026-12-16: one emitter `packages/core/src/asset-trace.ts` serves the web loader, the startup warm-up and the native shim. Asset records carry `cache: hit|miss|off|unknown` (`asset-cache.ts` `outcomeOf`); `decode` spans cover ImageBitmap and streamed KTX2 textures and native audio; `parse` covers web GLB and native C++ glTF (`modelDecodeMs`); both warm-ups emit one `compile` span (`kind:"pipeline"`). The native pipeline compile is observed through core's warm-up, the one `PipelineCompilation` consumer on the readiness path. `TN_ASSET_TRACE=1` sets `__TN_ASSET_TRACE__` in the V8 player (`flags.h` `AssetTrace`); core prints `TN_ASSET_REVEAL` on the trace clock. Red first, then green: `pnpm exec vitest run packages/core/__tests__/asset-cache.spec.ts packages/core/__tests__/assets.spec.ts packages/core/__tests__/warmup-default.spec.ts scripts/__tests__/load-bench.spec.ts scripts/__tests__/ablation-flags-never-ship.spec.ts` and `vitest run --config vitest.config.ts tests/core-assets-trace.test.mjs tests/core-assets-exports.test.mjs` in `packages/runtime-native`. The desktop trace above emitted the records from a packaged build.

## Decisions

- 2026-12-16, PRD-991 lane: the desktop box's proof is the packaged Collectathon trace on the owned V8 engine player, not `pnpm native:verify:desktop`. That suite runs the legacy `mystral` host on `examples/native-smoke`. It packages no game and never loads `core-assets.mjs`, so it cannot show a packaged scene's asset records.
- owner 2026-12-20: closed, not pursued. Windows, macOS and iOS native-host traces need hardware other than the attached Pixel 8 and are out of scope; see the PRD-359 qualification follow-up under Blocked on.
- 2026-12-21, PRD-991 lane: the Pixel 8 proof copies the scaffolded minimal game and forces `tier: "low"` because the `mobile-high` medium render chain needs 40 bytes per sample and the Pixel 8 wgpu device limit is 32, so medium-tier pipeline creation fails and the following draw aborts the app. That is a separate template/look issue, not part of this PRD. `TN_ASSET_TRACE` forwarding on Android comes from #981; this lane adds `--launch-extra` and the `TN_ASSET_MEMO=0` handoff. `--mode benchmark` builds the `benchmark` build type, whose `src/benchmark/java` `AssetMemo` helper is the only code that reads `TN_ASSET_MEMO` from the launch intent; debug and release variants compile the no-op `src/standard/java` helper, and both their APKs carry no `TN_ASSET_MEMO` string in any dex. The earlier pre-#986 launches (presents 0, surface Lost) are discarded and not counted. The owned engine is the desktop default since 2026-10-15.

## Blocked on

- Follow-up: Windows, macOS and iOS native-host startup traces remain unverified and wait on PRD-359 qualification hardware. See [PRD-359](../networking/PRD-359-portable-multiplayer-transport.md).

## Non-Goals

No cache policy changes or new profiling application.
