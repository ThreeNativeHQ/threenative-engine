---
prd_contract: v1
---

# PRD-1038 — Reduce JS ↔ C++ argument, input and audio costs

**Status:** NOT STARTED

**Priority:** P1 — argument conversion first, platform glue second. Cost ranking is provisional until measured.

**Complexity:** 7 (HIGH) — shared runtime changes, reentrant state and separate native and Wasm builds.

**Depends on:** Existing engine ABI. Coordinate trace identifiers with [PRD-1037](https://github.com/ThreeNativeHQ/threenative-engine/pull/1037). Baselines can start independently.

## Goal

Keep frame data and repeated work in the owned C++ engine, compiled to Wasm on web. A game using the same Three.js imports, InputMap and AudioBus should spend less CPU time moving data and processing events without delaying a frame, input edge or sound.

PRD-1037 owns which Three.js operations execute in C++, their signatures and observable parity. This PRD owns the cost of reaching those operations and returning results, even when coverage is already 100%. Reuse its receiver and overload identifiers where available. Keep registry changes, missing methods and transform return fixes in #1037. Compare both arms at the same coverage revision.

## Where work moves

| Priority and entry point | C++ responsibility | What stays at the boundary |
| --- | --- | --- |
| High · Three.js calls through packages/three-native/src/browser-wasm-runtime.ts and desktop V8 | Reuse storage for scalar arguments and results. Keep bulk data by handle across calls. Fuse repeated engine-owned operations before crossing. Audit list materialization in packages/runtime-native/src/engine/abi/abi.cpp. | Public object identity, argument checks and synchronous results. Borrow valid views only during their lifetime. Copy external data once when ownership requires it. |
| Medium · callbacks and packages/core/src/input.ts | Decode events, map actions and maintain pressed, released and held state in shared C++. Reuse packages/runtime-native/src/platform/input.cpp on native. | Browser listeners, permissions, event cancellation and user callbacks. Dispatch synchronous callbacks immediately. Batch only events already consumed together. |
| Medium · packages/core/src/audio.ts and worker-audio.ts | Move voice selection, cue bookkeeping and scheduling decisions to shared C++. Reuse native audio bindings and device clock. | Web Audio node calls, unlock gestures, device access and JS completion handlers. Preserve timestamps across worker delivery. |

The Wasm adapter already caches names, refreshes heap views and uses an arena. Extend those paths. Validate offsets, lengths, alignment and handle generation before access. Reacquire views after memory growth. Keep scratch storage separate across nested callbacks. Retain the existing conversion path for unsupported layouts and count each use. Do not defer reads, exceptions or observable writes. Keep existing public APIs and game source unchanged.

## Execution phases

### Phase 1 — Measure the real boundary

- [ ] Extend the no-argument control with scalar, handle, sliced typed-array, returned array and nested callback workloads on desktop V8 and browser Wasm. Report calls by direction, bytes copied, temporary allocations, fallback counts and exclusive conversion time per frame. Reject missing counters and mismatched work totals. proof: `pnpm bench:host-boundary` and the matching browser WebGPU playtest in the PR.
- [ ] Replay a fixed input burst and overlapping cues through InputMap and AudioBus. Separate event processing, user callback time and device submission. Capture action order, cue timestamps and frame CPU time. proof: browser and desktop playtest traces for the same scripted ticks.

### Phase 2 — Remove repeated conversions

- [ ] Pass repeated scalar and handle calls without temporary heap allocations after warmup. Preserve return values, thrown errors and nested callback state. proof: `pnpm exec vitest run packages/three-native/__tests__/web-host-abi.spec.ts` and Phase 1 scalar traces on both targets.
- [ ] Reuse resident buffers and batch independent work inside C++. Require zero payload copies for unchanged resident data and fewer crossings for the repeated workload. Exercise subarrays, detached buffers, memory growth, disposal and reads between writes. proof: Phase 1 bulk traces and native and Wasm conformance cases.

### Phase 3 — Shrink platform glue

- [ ] Route action state through C++ with identical ordered edges under key repeat, pointer bursts, focus loss and callback removal during dispatch. No additional tick of latency. proof: `pnpm exec vitest run packages/core/__tests__/input.spec.ts` and Phase 1 input replay on both targets.
- [ ] Route voice and cue decisions through C++ with identical starts, stops, fades and completion counts across pause, resume and teardown. Keep blocking work and allocations off the audio callback. proof: `pnpm exec vitest run packages/core/__tests__/{audio,worker-audio}.spec.ts` and Phase 1 audio replay on both targets.

## Acceptance criteria

Proposed targets, with no speedup measured yet. Use five alternating baseline and candidate pairs per target on the same machine, release settings, scene, seed and adapter. Warm up 300 frames and measure 1,200 per run. Compare medians of per-run p95s. Time with detailed tracing off and collect counters separately. Report absolute milliseconds alongside percentages in this PRD or PR. A noisy or missing baseline leaves the result open.

- [ ] Desktop V8 reduces p95 conversion CPU time by at least 30% on the mixed argument workload and p95 input and audio processing time by at least 15% each on their replays. proof: paired desktop benchmark and playtest results on the PR.
- [ ] Browser Wasm meets the same three thresholds independently. proof: paired WebGPU playtest results with adapter identity on the PR.

Both gates require unchanged observable results, no dropped events or cues, no additional audio underruns and no more than 2% regression in p95 whole-frame CPU time. Report the frame delta separately from the boundary win. If a path fails, revert that optimization independently and keep its box open. Rebaseline after upstream implementation changes.
