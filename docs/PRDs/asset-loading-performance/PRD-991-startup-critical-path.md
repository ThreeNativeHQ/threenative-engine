---
prd_contract: v1
---

# PRD-991 — Which asset delays the first playable frame?

**Status:** PARTIAL — Phase 1 landed; Collectathon and Minimal measurements recorded; desktop and Android boxes blocked on unavailable host/device.
**Priority:** P1 — Stage totals cannot explain overlapping startup work.
**Complexity:** 6 (MEDIUM) — 6–10 files, concurrent events and a native boundary.
**Depends on:** [962](PRD-962-instant-loading-screen-and-parallel-boot-waterfall.md), [964](../BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) and [370](PRD-370-warmup-counts-what-the-gpu-creates.md).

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
- [x] Collectathon and Minimal expose the blocking interval and unexplained remainder for both visit types. proof: [first run](README.md#first-run) with asset tracing enabled on a separate pair.
  — 2026-12-16: traced candidate run (`--runs 1 --asset-trace --json`, 20000:40, Intel Iris Xe, sampled load ≤2.48): Collectathon cold ready 2,547 ms = 411.1 ms blocking + 2,136.0 ms unexplained, repeat median 1,088 ms (1,071–1,104) = 58.0 ms blocking + 1,030.0 ms unexplained; Minimal cold ready 2,821 ms = 344.9 ms blocking + 2,475.7 ms unexplained, repeat median 1,281 ms (1,275–1,287) = 43.0 ms blocking + 1,238.0 ms unexplained. Blocking is the union of required pre-reveal `TN_ASSET` intervals; the unexplained remainder is compile, scene setup, warm-up and exposure settle outside those intervals; post-reveal upgrades are excluded and background waits count zero.
- [ ] Desktop identifies the same stage boundaries on a packaged scene. proof: `pnpm native:verify:desktop` with the trace enabled.
  — 2026-12-16: BLOCKED on this Debian laptop: no RTX desktop host; Intel/Xvfb presentation cannot pass, and the UI-overlay build lacks webkit2gtk-4.1 development files here. Exact command for a desktop lane: `pnpm native:verify:desktop` with the asset trace enabled. Not claimed.
- [ ] Android distinguishes process restart from persisted asset reuse. proof: `node packages/runtime-native/scripts/measure-cold-start.mjs --device "$serial" --config "$config" --launches 3 --optimization -O2` with the same APK and three paired launches.
  — 2026-12-16: BLOCKED: `adb devices` shows no attached physical device; the available AVDs (`threenative_api35`, `threenative_ps16k`) are refused by the proof script (`measure-cold-start.mjs:301` `TN_COLD_START_EMULATOR_BLOCKED`). Exact command above recorded for a device lane. Not claimed.

## Acceptance Criteria

- [x] AC-1 A known delay on a required request shifts reported readiness by its unhidden duration. An equal background delay contributes zero. proof: `pnpm exec vitest run scripts/__tests__/load-bench.spec.ts` with injected timings.
  — 2026-12-16: 8/8 passed. Injected required delay shifts blocking by its unhidden 150 ms; an equal `parent`-less background delay contributes 0 and leaves unexplained unchanged; hidden (`startMs`-preceded) required work is clipped at reveal.
- [x] AC-2 Disabled tracing leaves Minimal within baseline run-to-run spread. proof: [paired benchmark](README.md#first-run) on unchanged hardware.
  — 2026-12-16: five alternating baseline/candidate groups per kit at 20000:40 on the Intel Iris Xe laptop (accepted runs sampled 1-min load 1.67–1.97 before, max 1.77–2.70 during; none above 3). Minimal baseline cold median 2,966 ms (2,835–3,018), repeat median 1,333 ms (1,255–1,435); candidate cold median 2,969 ms (2,799–3,037), repeat median 1,431 ms (1,405–1,475). Candidate medians are within the baseline run-to-run spread (cold +3 ms; repeat +98 ms against a 180 ms baseline range). Collectathon baseline 3,059/1,346 ms vs candidate 2,627/1,153 ms.

## Follow-ups

- [ ] Native `TN_ASSET` parity for the deferred Desktop/Android lanes (round 1 review item 4): add cache hit/miss outcome and sub-stage spans (`parse`, `decode`, `compile`) to `TN_ASSET` in `packages/core/src/assets.ts`, and mirror opt-in `TN_ASSET:` records from `packages/runtime-native/src/engine/player/core-assets.mjs` and native `PipelineCompilation` consumers before deciding PRD-992/993 from native traces. proof: `TN_ASSET` payloads include cache outcome and sub-stage spans and the Desktop/Android traces emit the same records on a suitable host/device.

## Non-Goals

No cache policy changes or new profiling application.
