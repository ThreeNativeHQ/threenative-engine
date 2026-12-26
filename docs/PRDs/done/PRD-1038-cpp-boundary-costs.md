---
prd_contract: v1
---

# PRD-1038 — Reduce JS ↔ C++ argument, input and audio costs

**Status:** Experiments complete. Desktop conversion met 30%. Neither runtime met all three thresholds. Closed experiments record measured misses under the coordinator’s instruction. A checked box labelled closed does not claim the target passed.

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

- [x] Extend the no-argument control with scalar, handle, sliced typed-array, returned array and nested callback workloads on desktop V8 and browser Wasm. Report calls by direction, bytes copied, temporary allocations, fallback counts and exclusive conversion time per frame. Reject missing counters and mismatched work totals. proof: `pnpm bench:host-boundary` and the matching browser WebGPU playtest in the PR. The mixed trace on each host counted 896 calls, 128 callbacks and 1,536 bytes of Float32 input materialized. Warm temporary argument buffers and list fallbacks both fell from 128 to zero in the candidate. Desktop retains it. Web reverted to 128 of each after the frame regression.
- [x] Replay a fixed input burst and overlapping cues through InputMap and AudioBus. Separate event processing, user callback time and device submission. Capture action order, cue timestamps and frame CPU time. proof: same three ticks on Chromium and desktop Mystral, including repeat, pointer burst, listener removal, blur, overlapping cues, pause, resume and stop. See the measurement checkpoint.

### Phase 2 — Remove repeated conversions

- [x] Pass repeated scalar and handle calls without temporary heap allocations after warmup. Preserve return values, thrown errors and nested callback state. proof: `pnpm exec vitest run packages/three-native/__tests__/web-host-abi.spec.ts` and Phase 1 scalar traces on both targets. Native allocation probe and browser bridge malloc count both zero after warmup. Scope is ABI argument scratch, excluding the caller’s argument arrays and user-visible results.
- [x] Reuse resident buffers and batch independent work inside C++. Require zero payload copies for unchanged resident data and fewer crossings for the repeated workload. Exercise subarrays, detached buffers, memory growth, disposal and reads between writes. proof: Phase 1 bulk traces and native and Wasm conformance cases. The existing BufferAttribute.applyMatrix4 translated 128 resident positions in one call versus 256 scalar calls. Both hosts verified two passes with intermediate reads, zero ABI payload bytes or list fallbacks, a sliced source and rejection after handle release. The bridge suite covers detached views and memory growth. No observable calls were delayed.

### Phase 3 — Shrink platform glue

- [x] Route action state through C++ with identical ordered edges under key repeat, pointer bursts, focus loss and callback removal during dispatch. No additional tick of latency. proof: `pnpm exec vitest run packages/core/__tests__/input.spec.ts` and Phase 1 input replay on both targets. **Closed experiment, 15% missed.** Synchronous C++ edges kept tap and blur order but cost 1.1% more on desktop and 56.8% more on web in isolation. Removed the candidate.
- [x] Route voice and cue decisions through C++ with identical starts, stops, fades and completion counts across pause, resume and teardown. Keep blocking work and allocations off the audio callback. proof: `pnpm exec vitest run packages/core/__tests__/{audio,worker-audio}.spec.ts` and Phase 1 audio replay on both targets. **Closed experiment, 15% missed on web.** The isolated voice and cue policy cut desktop p95 by 20.2% but raised browser p95 by 67.8%. Removed the candidate. Completion and underrun parity remain unverified.

## Measurement checkpoint

The no-argument control now exits its frame loop after reporting. Under Xvfb it recorded 103.009 ns per crossing. Run the mixed workload separately against a release V8 engine host and the browser Wasm build.

```sh
sh scripts/xvfb.sh pnpm bench:host-boundary
TN_NATIVE_JS_MATH=0 packages/runtime-native/build/bridge/tn-native-engine-host packages/runtime-native/scripts/bench-mixed-boundary.js --objects 128 --warmup 300 --frames 1200 --size 640x360
sh scripts/xvfb.sh pnpm exec tsx packages/runtime-native/scripts/bench-browser-boundary.mjs
```

Each update checks 128 sliced inputs, 128 returned arrays and 128 synchronous callbacks with a nested write. Both hosts recorded 896 method calls. Browser math goes through the ABI explicitly because a standalone browser Vector3 normally computes locally. The browser test checks the WebGPU adapter and submits a 640×360 frame after each timed update.

Before integrating 3c5bc8c49f, five alternating desktop pairs on RTX 2080 Vulkan gave mixed update p95 0.7730 → 0.7015 ms (−9.2%) and update plus submission 0.9390 → 0.8670 ms (−7.7%). The candidate recorded zero generic argument conversions in a separate run. Chromium on NVIDIA Turing varied from 0.7 to 5.3 ms across initial runs. These are noisy whole updates. Exclusive conversion timing, complete allocation and copy counts, full browser frames and paired platform timings remain open. Repeat after upstream changes.

The V8 slice test failed on the generic conversion count before the stack path. The Wasm test failed on the copied pointer before borrowing. Both passed after the changes. The real Wasm smoke passed under Node 20.19.6. Node 24.22.1 exposes an existing Float16 difference, also reproduced with the unmodified attribute class (11878 versus 11880). Attribute parity belongs to #1037.

The browser command above also runs the platform replay. For the desktop replay, run the same bundle on Mystral with the desktop audio session available.

```sh
packages/runtime-native/node_modules/.bin/esbuild packages/runtime-native/scripts/bench-platform-boundary.js --bundle --outfile=packages/runtime-native/build/bench-platform.js
XDG_RUNTIME_DIR=/run/user/$(id -u) SDL_AUDIO_DRIVER=pipewire sh scripts/xvfb.sh packages/runtime-native/build/tn-linux/mystral run packages/runtime-native/build/bench-platform.js --headless
```

Both replays produced pressed → released, pointer down → up, one callback, five source starts and six stops (the fade and teardown both stop the stolen source). Cue labels were first → second → third. The desktop PipeWire trace recorded cue times 545/546/547 ms, 1.150 ms input, 0.003 ms callback, 2.321 ms audio, 0.014 ms source submission and 3.488 ms total. Chromium recorded 1687/1687/1688 ms, 0.700 ms input, 1.500 ms audio and 2.200 ms total. Callback and source submission were below browser timer resolution. These are single scripted bursts with silent PCM. Submission measures the synchronous start/stop calls only. They do not measure audio thread underruns or establish a speedup.

After the develop merge, 127 native ABI and V8 tests and 173 focused Vitest cases passed. The second five-pair Chromium sample gave 3.2 → 2.0 ms median update p95 but individual runs varied from 1.5 to 4.9 ms. No threshold is claimed.

The second invocation of a nested Vector3.set and Vector3.add pair allocated before the scratch change. The native test named_read_allocates_nothing now counts zero operator new calls for the warmed pair. Each recursion depth retains separate storage through exceptions. The rebuilt desktop workload recorded 896 calls and zero generic conversions per update. Chromium reported 896 calls, including 256 set calls and 256 add calls, with zero adapter mallocs on a warmed update. This counter excludes C++ allocations inside Wasm. All 127 native ABI/V8 tests passed again, as did the Node 20 Wasm smoke.

## Shared scratch trial

At develop 3c5bc8c49f both arms used the same counters on top of a4ff2fd09c. A separate pass timed C++ method argument unpacking and result packing only, excluding execution, callback bodies and JS adapter time. Byte and allocation counts refer to ABI input payload and argument storage, excluding returned JS objects. The original nested allocation test failed when extended to a sliced Float32 input, then passed with per-depth typed slots. Desktop conversion p95 fell 0.1812 → 0.1089 ms (39.9%). Update plus submission fell 1.0897 → 0.9632 ms (11.6%). In Chromium the five baseline conversion p95s ranged from 4.275 to 26.335 ms and the candidate from 2.580 to 10.920 ms. Wall-clock CPU sections include preemption. The first baseline frame series had severe contention. Use the medians with care.

The common baseline already includes the adapter and warm vector changes. No separate percentage is attributed to them. The rebuilt Node 22 Wasm browser backend check passed, as did 127 ABI and V8 tests and 173 focused Vitest cases across the bridge, browser entry, web ABI, input, audio and worker audio.

## Platform experiments

The trial called one C++ kernel directly through V8 and compiled it to Wasm for Chromium. Input packed 16 held or latched actions at a time, computed both edge masks in C++ and dispatched callbacks synchronously. Audio selected the first eligible voice by mask and advanced a 200-cue ring in C++. The existing clock and source calls stayed in place. No change to device scheduling, worker delivery or callback threads ships.

Five alternating pairs per isolated policy used 300 warmups and 1,200 measured bursts per run. The first burst alone wrapped source calls. Timed p95 includes the real event callbacks and device submissions. Frame here means the combined three-tick input and cue burst. It excludes rendering.

| Isolated policy | Processing p95 ms | Burst p95 ms | Burst change |
| --- | --- | --- | --- |
| Desktop input | 0.1476 → 0.1492 | 1.2384 → 1.4173 | +14.4% |
| Desktop audio | 1.1630 → 0.9279 | 1.7018 → 1.3290 | −21.9% |
| Chromium input | 0.185 → 0.290 | 2.825 → 2.915 | +3.2% |
| Chromium audio | 0.870 → 1.460 | 1.735 → 2.255 | +30.0% |

The combined trial also missed at least one target per host. Desktop input was 0.1524 → 0.1451 ms, audio 1.4135 → 0.8076 ms and burst 1.6408 → 1.0476 ms. Chromium input was 0.545 → 0.305 ms, audio 1.730 → 1.870 ms and burst 3.150 → 2.790 ms. All 60 runs retained the action order, one listener invocation per burst and the traced five starts, six stops and ordered cues. Contention made the timings variable. These are observed limits for the tested designs, not general speed limits. Neither policy met the shared requirements. Keep the shipped InputMap and AudioBus.

## Acceptance criteria

The original thresholds remain unchanged. Use five alternating baseline and candidate pairs per target on the same machine, release settings, scene, seed and adapter. Warm up 300 frames and measure 1,200 per run. Compare medians of per-run p95s. Time with detailed tracing off and collect counters separately. Report absolute milliseconds alongside percentages in this PRD or PR. A noisy or missing baseline cannot establish a pass.

- [x] Desktop V8 reduces p95 conversion CPU time by at least 30% on the mixed argument workload and p95 input and audio processing time by at least 15% each on their replays. proof: paired desktop benchmark and playtest results on the PR. **Closed, aggregate target missed.** Conversion improved 39.9% and frame CPU improved 11.6%. Isolated input regressed 1.1%. Audio improved 20.2% on desktop but lacked shared parity and was removed.
- [x] Browser Wasm meets the same three thresholds independently. proof: paired WebGPU playtest results with adapter identity on the PR. **Closed, target missed.** Chromium on NVIDIA Turing measured conversion 7.210 → 7.615 ms (+5.6%) and frame CPU 17.200 → 18.065 ms (+5.0%). Isolated input and audio rose 56.8% and 67.8%. Reverted typed slots on Wasm and removed both platform experiments.

Both gates require unchanged observable results, no dropped events or cues, no additional audio underruns and no more than 2% regression in p95 whole-frame CPU time. Report the frame delta separately from the boundary win. Revert a failed optimization independently and mark the measured miss beside its box. Rebaseline after upstream implementation changes.
