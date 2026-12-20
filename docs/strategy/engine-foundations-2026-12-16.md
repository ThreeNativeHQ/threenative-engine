# ThreeNative foundation health · 16 December 2026

**Health 73/100 · Optimization opportunity 79/100**

**Start with [PRD-991](../PRDs/BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md).** In the Strata baseline, roughly four fifths of the wait for a playable scene came after the framework was ready. Find the last blocking dependency before changing the asset format or adding more workers.

ThreeNative already delivers competitive browser throughput on a matched workload. Its biggest weakness is predictability. A scene can pass its functional checks while missing its frame budget, an API can behave differently across runtimes, and an agent can produce a game that builds but cannot finish its own scenario.

## How to read the scores

Health grades correctness, runtime cost, portability and repeatability of proof. Opportunity grades the likely value of the next improvement based on reach, severity and evidence that a fix is feasible. **Higher opportunity means higher priority.** It is independent of health and does not predict a percentage speedup.

Both headline grades are rounded, equal-weight means across 15 pillars. Individual grades are engineering judgments with roughly five-point precision. ✅ means strong evidence at the tested scope, ⚠️ means partial proof or a constraint, and ❌ marks a missed target or missing capability. Missing device proof lowers readiness without implying a measured failure.

## Runtime and portability

| Pillar | Health | Opportunity | Evidence and next decision |
| --- | ---: | ---: | --- |
| ✅ Scene lifecycle and game loop | 85 | 71 | Lifecycle and progress tests passed. An Object3D binding accounted for 6.3% of CPU samples. Identify its caller under [PRD-771](../PRDs/performance/stress-lab-2026-10-30/PRD-771-render-phase-cpu-attribution.md) before changing transform behavior under [PRD-508](../PRDs/native-engine/PRD-508-n06-native-scene-graph-transforms-cameras-geometry.md). |
| ❌ Three.js compatibility | 61 | 95 | 815 known sweep entries include 472 on material classes. Prioritize fields used by shipped kits under [PRD-961](../PRDs/BLOCKED/requires-owner-decision/PRD-961-owned-engine-renderer-fields-and-remaining-api-gaps.md) and [PRD-952](../PRDs/PRD-952-telemetry-owned-engine-threejs-api-parity-gaps.md). See proposal A. |
| ⚠️ Web runtime and renderer | 73 | 94 | Both Extended candidate runs missed the 20 ms frame-start p95 target. Profile submission and shadows under [PRD-978](../PRDs/done/PRD-978-stresslab-extended-60-30-fps.md). Preserve WebGPU selection under [PRD-984](../PRDs/PRD-984-webgl2-only-when-webgpu-is-absent.md). |
| ❌ Desktop native runtime | 69 | 91 | Linux shooter p99 rose 23.5% under load against a 15% limit. Test thread priorities under [PRD-986](../PRDs/BLOCKED/requires-physical-device/PRD-986-native-player-holds-frame-pacing-under-os-load.md) before pursuing [PRD-945](../PRDs/performance/stress-lab-2026-10-30/PRD-945-stress-lab-matched-runtime-wins.md) throughput gains. |
| ⚠️ Android and iOS | 52 | 89 | Android emulator evidence covers specific features. Refresh [PRD-066](../PRDs/performance/PRD-066-android-device-frame-rate.md) on hardware and complete physical qualification under [PRD-056](../PRDs/BLOCKED/requires-physical-device/PRD-056-physical-mobile-qualification.md) and iOS checks under [PRD-065](../PRDs/BLOCKED/requires-ios-ecossystem/PRD-065-ios-evidence-lane.md). Confidence is lowest here. |

## Content and simulation

| Pillar | Health | Opportunity | Evidence and next decision |
| --- | ---: | ---: | --- |
| ⚠️ Startup and asset delivery | 70 | 98 | Strata takes about 12 seconds from scene load to ready. Trace blocking holds under [PRD-991](../PRDs/BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md), building on [PRD-962](../PRDs/asset-loading-performance/PRD-962-instant-loading-screen-and-parallel-boot-waterfall.md). Gate [PRD-992](../PRDs/BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) and [PRD-993](../PRDs/done/PRD-993-persistent-derived-assets.md) on measured costs. |
| ✅ Asset cooking and import | 84 | 65 | [PRD-515](../PRDs/done/PRD-515-n10-native-gltf-cooked-assets-and-decoders.md) covers native decoding and [PRD-964](../PRDs/BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) gained conformance passes. Keep lossless model checks from [PRD-980](../PRDs/done/PRD-980-lossless-web-models.md). Only prepare meshes ahead of time when reconstruction delays play. |
| ✅ Terrain, LOD and streaming | 81 | 83 | All 25 selected forest scenarios passed. A separate 2 km stream recorded 33 evictions. Check tile lifetime under [PRD-975](../PRDs/done/PRD-975-streaming-failure-and-release.md) and profile spawn work under [PRD-991](../PRDs/BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) before reducing detail. |
| ⚠️ Physics and navigation | 76 | 67 | Restart determinism and navigation tests passed. [PRD-899](../PRDs/done/PRD-899-web-physics-calls-rapier-without-javascript-glue.md) measured 51.6% less physics CPU time during forest load. Measure pose publication in mostly sleeping worlds before [PRD-763](../PRDs/engine-performance-architecture-2026-10-28/PRD-763-physics-publishes-only-changed-poses.md). Native navigation remains unverified. |
| ⚠️ Animation and skinning | 72 | 74 | Root motion passed locally. Skeleton update took 3.2% of CPU samples. Preserve mixer behavior under [PRD-516](../PRDs/native-engine/N11-native-animation/PRD-516-n11a-animation-mixer-semantics-in-native.md) and measure crowd scaling under [PRD-881 crowds](../PRDs/performance/PRD-881-the-crowds-engine-stages-fit-2-5-ms.md). |

## Player services and AI development

| Pillar | Health | Opportunity | Evidence and next decision |
| --- | ---: | ---: | --- |
| ❌ Multiplayer transports | 68 | 82 | Browser fallback works. Native lacks the WebSocket route when UDP is blocked. Finish [PRD-989](../PRDs/BLOCKED/requires-physical-device/PRD-989-native-host-has-websocket.md) using [PRD-988](../PRDs/done/PRD-988-core-net-falls-back-to-websocket.md) for the paired-client test. |
| ⚠️ Audio | 74 | 59 | Streaming tests passed. Android emulator playback has evidence. [PRD-979](../PRDs/BLOCKED/requires-ios-ecossystem/PRD-979-audio-streaming.md) still needs an iOS adapter and simulator proof. |
| ✅ Input and HUD | 83 | 52 | Input and loading-touch tests passed. Keep [PRD-970](../PRDs/done/PRD-970-ui-safe-area-controls-hint-loading-touch.md) safe-area and binding checks. Measure native layout differences under [PRD-843](../PRDs/native/tailwind-parity-2026-11-07/PRD-843-tailwind-parity-scene-and-meter.md) before expanding styling support. |
| ⚠️ AI discovery and playable results | 64 | 93 | Search passed its quality gate. The archived benchmark ranked the right result first for only 1 of 5 broad requests. Run pristine controls under [PRD-881](../PRDs/done/PRD-881-weak-model-benchmark-loop.md) and extend [PRD-865](../PRDs/done/PRD-865-capability-search-finds-by-name-and-answers-in-one-call.md) with proposal B. |
| ✅ Playtesting and diagnostics | 87 | 79 | Timelines and frame counters exposed missed budgets. The Strata pipeline census reported unsupported. Preserve unknown values under [PRD-370](../PRDs/asset-loading-performance/PRD-370-warmup-counts-what-the-gpu-creates.md) and close native crash coverage under [PRD-953](../PRDs/BLOCKED/requires-hosted-run/PRD-953-dev-telemetry-signal-quality-and-native-crash-coverage.md). |

## Five decisions supported by the traces

### 1. Identify what keeps the loading screen up

I parsed 25 Strata web reports from December 16 at 1280×720 on NVIDIA Turing. Each of five variants passed five scenarios. For timing I excluded the first base and pack pair because both had nonempty foreign-process logs. The table gives independent medians of runs 2–5.

| Variant | Load to framework ready | Framework ready to ready | Load to ready |
| --- | ---: | ---: | ---: |
| Base | 2.63 s | 9.73 s | 12.31 s |
| Pack | 2.92 s | 8.66 s | 11.52 s |

The [startup contract](../../packages/core/src/scene.ts) separates framework readiness from game holds. Strata registers [spawn](../../examples/strata-terrain-preview/src/spawnGate.ts), [prop and collar work](../../examples/strata-terrain-preview/src/game.ts). The timestamps locate the delay but cannot assign it to an individual hold or prove that packing saved 0.79 seconds.

The reports flag 3.21 MB of 24.07 MB awaited as potentially offscreen. Merged geometry can lose source attribution. Verify each candidate against the spawn view before deferring it. In contrast, the [PRD-962](../PRDs/asset-loading-performance/PRD-962-instant-loading-screen-and-parallel-boot-waterfall.md) Collectathon repeat trace transferred only 526 bytes before ready and still took 1.46 seconds.

**[PRD-991](../PRDs/BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md)** should record the last blocking dependency, its exclusive wait and the first interactive frame. Compare five interleaved pairs at fixed quality. Require a gain beyond baseline noise with unchanged spawn visibility, collision readiness and first movement. Pursue [PRD-992](../PRDs/BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) for measured mesh reconstruction or [PRD-993](../PRDs/done/PRD-993-persistent-derived-assets.md) for costly repeat generation.

### 2. Budget the slow frames separately from average FPS

The December 14 RTX 2080 StressLab Extended reports show why average throughput alone is risky. Each mean averages two run statistics, including for percentiles.

| Metric | Baseline mean | Candidate 1 | Candidate 2 | Candidate mean | [PRD-978](../PRDs/done/PRD-978-stresslab-extended-60-30-fps.md) target |
| --- | ---: | ---: | ---: | ---: | ---: |
| Drawn FPS | 41.86 | 70.47 | 47.26 | 58.87 | ≥60 |
| Frame-start p95, ms | 41.31 | 24.09 | 37.17 | 30.63 | ≤20 |
| CPU frame p50, ms | 22.38 | 14.84 | 18.81 | 16.83 | ≤12 |
| CPU render p50, ms | 14.96 | 10.09 | 12.33 | 11.21 | ≤8 |
| GPU p50, ms | 6.57 | 4.34 | 4.70 | 4.52 | Monitor |
| Shadow draws | 467.5 | 74 | 74 | 74 | Monitor |

The candidate removed about 84% of shadow draws, yet even the 70 FPS run missed the pacing target. [Ledger entry 415](../stress-loop/ledger.json) recorded 52.00 and 49.09 FPS on an earlier build. The December 14 Iris Xe trial improved from 21.2 to 35.28 FPS as shadow GPU time fell from 20.08 to 4.30 ms. Host load and thermal conditions prevented formal qualification.

I counted 32,999 samples in the separate named CPU profile. Leading leaf functions included renderPrepared (7.36%), an Object3D binding (6.32%), RenderDatabase projection (3.30%), skeleton update (3.20%) and writeBuffer (2.68%). These shares identify where to investigate. They do not predict frame-time savings.

**[PRD-771](../PRDs/performance/stress-lab-2026-10-30/PRD-771-render-phase-cpu-attribution.md) and [PRD-978](../PRDs/done/PRD-978-stresslab-extended-60-30-fps.md)** should repeat same-build noise and candidate tests on quiet hosts. Trace CPU submission on RTX and shadow GPU time on Iris separately. Preserve quality and include worst-frame counts. Under [PRD-964](../PRDs/BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) the Iris flythrough met the 33 ms maximum in only 3 of 11 runs despite ten runs at 16.700 ms p95.

### 3. Make portability a release metric

[PRD-964](../PRDs/BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) recorded the following 164-row comparison at revision `8c768e241b`. All 15 targeted rows passed on both owned runtimes with zero new failures versus the earlier baseline.

| Runtime | Passed | Failed | Blocked or unimplemented |
| --- | ---: | ---: | ---: |
| Upstream reference | 158 | 4 | 2 |
| Owned browser Wasm | 117 | 45 | 2 |
| Owned Linux V8 | 98 | 60 | 6 |

These are test rows. Reference failures, harness faults and engine defects require separate triage. The [API sweep baseline](../../packages/three-native/tests/compatibility/sweep-baseline.json) is a separate inventory. Adding its 815 entries to the matrix would risk double counting. [PRD-960](../PRDs/done/PRD-960-threejs-api-parity-sweep.md) established the sweep and [PRD-961](../PRDs/BLOCKED/requires-owner-decision/PRD-961-owned-engine-renderer-fields-and-remaining-api-gaps.md) owns outstanding behavior.

[PRD-945](../PRDs/performance/stress-lab-2026-10-30/PRD-945-stress-lab-matched-runtime-wins.md) shows why runtime scores differ. In the matched browser comparison ThreeNative drew 171.46 FPS against Godot Web at 100.85. On desktop, shared staging delivered 205.07 against 274.13 FPS. Those comparisons apply to one scene. They establish no general Unreal performance or visual parity claim.

### 4. Fix native scheduling and missing services first

[PRD-986](../PRDs/BLOCKED/requires-physical-device/PRD-986-native-player-holds-frame-pacing-under-os-load.md) passed the Linux synthetic load test, while the shooter moved from 24.72 to 30.52 ms p99. Temporarily disabling priority lowering produced 26.09 to 25.44 ms. The [player](../../packages/runtime-native/src/engine/player/run.cpp) still lowers background threads. Test a policy limited to known background work. Require both the relative load gate and absolute idle p99 so slower idle performance cannot manufacture a win.

The [December 15 native stall test](../verification/prd-359-task7stall-2026-12-15.md) found zero drops and 67–71 ms added p99 under a forced 100 ms stall. The [browser fallback proof](../verification/prd-988-websocket-fallback-2026-12-15.md) joined WebSocket and WebTransport clients in one session. Prioritize [PRD-989](../PRDs/BLOCKED/requires-physical-device/PRD-989-native-host-has-websocket.md) over a new I/O thread.

### 5. Grade AI by playable results

The November 26 search candidate returned the expected result first for 33/50 held-out queries and in the top five for 40/50. Exact symbols scored 7/7 first, mechanics 25/38 and broad requests 1/5. Five broad requests are too few for a reliable population estimate. The local rerun confirmed the [thresholds](../../scripts/capability-search-ab.ts) of 65% and 80% without producing a fresh category breakdown.

In [PRD-881](../PRDs/done/PRD-881-weak-model-benchmark-loop.md) the platformer missed the goal in multiple valid runs, and the pristine kit also failed. Isolate that control before attributing the loss to the model. The platformer and FPS criteria still require consecutive complete passes.

[PRD-942](../PRDs/PRD-942-smaller-scaffold-download.md) measured a 110.2 MB compressed cold starter install against 160.9 MB previously. It missed its 110 MB goal by 0.2 MB. Installation size says little about player download or peak memory.

## Proposed PRDs for uncovered work

No numbers reserved. Extend the linked PRD where it can own the acceptance criteria.

| Proposal | Related work | Definition of done |
| --- | --- | --- |
| **A · Cross-runtime failure inventory** | [PRD-964](../PRDs/BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) and [PRD-961](../PRDs/BLOCKED/requires-owner-decision/PRD-961-owned-engine-renderer-fields-and-remaining-api-gaps.md) | Reproduce failed and blocked rows at one revision. Separate reference, harness, unsupported and engine outcomes. Group by root cause and affected kit, prevent new failures and close the largest shared engine cluster with a real-game replay. |
| **B · From player request to playable kit** | [PRD-865](../PRDs/done/PRD-865-capability-search-finds-by-name-and-answers-in-one-call.md) and [PRD-881](../PRDs/done/PRD-881-weak-model-benchmark-loop.md) | Freeze at least 30 unseen broad requests across five genres. Require 80% top-five recall on this subset and two consecutive passes per sealed brief with a green pristine control. Record time, calls and cost per successful game. |
| **C · Lightweight runtime budget** | [PRD-942](../PRDs/PRD-942-smaller-scaffold-download.md) and [PRD-991](../PRDs/BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) | Pin one minimal kit and one dense world. Measure cold transfer, installed native size, peak resident and GPU memory, and retained memory after ten reloads on web, desktop, Android and iOS. Establish noise before setting limits. Mark unavailable counters explicitly. |

## Audit scope

- **Checkout** — local develop at `8ba078a0d2` with existing uncommitted work. Benchmark revisions differ. Results describe their recorded builds.
- **Local checks** — 245 tests passed across 16 files in 66.48 seconds. Coverage included lifecycle, loading, renderer surface, streaming, root motion, input, audio, networking, navigation, restart determinism, asset and terrain budgets, touch, search and frame budgets.
- **Local inputs** — `artifacts/native-performance-loop/strata/raw/tn998-{base,field,height,paint,pack}-{1..5}/report.full.json`, the adjacent Strata results summary, `~/.cache/tmp-tn/prd978/runs/fair-rtx-candw13-v2-*`, `~/.cache/tmp-tn/prd978/prof-named.cpuprofile` and `artifacts/capability-search-ab.json`. Local traces may expire.
- **Unverified** — no new GPU benchmark, device run, visual comparison, full conformance run, production telemetry query or agent game build. The desktop was busy. Existing traces support prioritization only.
