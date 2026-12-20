# Engine foundations epic

**Start with [PRD-991](../BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) on native and [PRD-1001](../done/PRD-1001-player-footprint.md) phase 1 on web.** Reserve the first quiet RTX and Iris slots for [PRD-978](../done/PRD-978-stresslab-extended-60-30-fps.md). Run the [AI control](../done/PRD-881-weak-model-benchmark-loop.md) on another available host.

The goal is a lightweight engine that starts quickly, sustains its frame budget and lets an agent deliver the same playable game on web and native. This index selects existing PRDs without moving them. Their checkboxes remain authoritative. The new footprint PRD lives here.

**Planning baseline** · 16 December 2026 · `origin/develop` at `fe8c1ac34e`. The earlier foundation audit scored health 73/100 and opportunity 79/100. Since that snapshot the browser startup trace, generated-buffer reuse and model deduplication have landed. Use the remaining work below.

## P0 · No confirmed release blocker

No selected item meets the [P0 definition](../AGENTS.md#priority-header). If a supported release candidate cannot start or loses data, reproduce it on the affected target and promote the owning PRD with the failing gate. A missed optimization target alone stays below P0.

## P1 · Start here

Order reflects dependencies and scarce hardware. Independent work can proceed together. Priorities below are the epic's scheduling decisions. Differences from the source headers are marked explicitly.

| Order | Work | First action | Exit condition |
| --- | --- | --- | --- |
| 1 | [991 · Startup attribution](../BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) | Add cache outcome and parse, decode and compile spans to native asset records. Reuse the landed web trace on a dense scene. | A desktop trace explains the blocking interval and remainder. Verify restart versus persistent reuse separately on Android. |
| 2 | [1001 · Player footprint](../done/PRD-1001-player-footprint.md) · new | Establish cold and repeat bytes for Starter and Collectathon. Measure shipped Linux packages separately. | Delivery budgets are repeatable. Finish phase 2 after the restart scenario below is available. |
| 3 | [978 · Sustained web performance](../done/PRD-978-stresslab-extended-60-30-fps.md) | Qualify same-build noise before the candidate on both GPUs. Trace render submission on RTX and shadow GPU time on Iris. | Meet the full fixed-quality criteria including 60/30 FPS, RTX frame-start p95 ≤20 ms and unchanged replay. The earlier 58.87/35.28 FPS trial was unqualified. |
| 4 | [881 · AI-built games](../done/PRD-881-weak-model-benchmark-loop.md) | Reproduce the platformer goal on an untouched kit before scoring the model. Run the sealed FPS brief separately. | Two consecutive valid full passes per brief. Track cost per successful game. A failing pristine control invalidates attribution to the agent. |
| 5 | [986 · Native pacing](../BLOCKED/requires-physical-device/PRD-986-native-player-holds-frame-pacing-under-os-load.md) · source P2 | Recheck the Linux shooter with priority lowering limited to known background work. | Loaded p99 ≤1.15× idle without worsening idle beyond noise. The recorded real-game ratio of 1.235 justifies earlier scheduling. Keep the source Windows work open until tested. |

### P1 · Follow-ups and existing owners

| Order | Work | Dependency and scope |
| --- | --- | --- |
| 6 | [996 · Scene cleanup](../done/PRD-996-scene-cleanup.md) | Merged in [#944](https://github.com/ThreeNativeHQ/threenative-engine/pull/944). PRD-1001 phase 2 reuses its 20-restart workload (measured 2026-12-16 on the Starter). A stable object count alone cannot bound bytes. |
| 7 | [961 · Renderer compatibility](../BLOCKED/requires-owner-decision/PRD-961-owned-engine-renderer-fields-and-remaining-api-gaps.md) · source P2 | Promote only kit-visible failures for this epic. Reproduce the [964 matrix](../BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) at one revision. Classify reference, capture and engine failures before ranking fields. The earlier 60 desktop and 45 Wasm failures overlap unknown portions of the 815 sweep entries. |
| 8 | [213 · Mobile memory](../BLOCKED/requires-physical-device/PRD-213-gpu-memory-is-accounted-and-bounded.md) | When a physical Pixel is available, rerun the pending before/after with requested bytes, driver allocation and RSS reported separately. Keep [physical qualification](../BLOCKED/requires-physical-device/PRD-056-physical-mobile-qualification.md) open until measured. |

## P2 · Start when the prerequisite is met

| Order | Work | Start when | Acceptance focus |
| --- | --- | --- | --- |
| 9 | [993 · Persistent generated assets](../done/PRD-993-persistent-derived-assets.md) | Native cache outcomes from 991 are readable. | Verify reuse across two desktop processes and Android eviction recovery. The measured 305 ms repeat gain belongs to web Collectathon only. |
| 10 | [989 · Native WebSocket fallback](../BLOCKED/requires-physical-device/PRD-989-native-host-has-websocket.md) | A Linux host and the Go reference server are free. This can run during a GPU queue. | Join with WebTransport disabled and prove binary and close behavior. Preserve the Android leg. |
| 11 | [995 · Sky preparation](../done/PRD-995-sky-preparation.md) | The 996 owner has released shared template setup files. | Skip unused noise work, preserve seeded output and verify setup on re-entry. Measure readiness with 991. |
| 12 | [865 · Search baseline](../done/PRD-865-capability-search-finds-by-name-and-answers-in-one-call.md), [881 · Sealed briefs](../done/PRD-881-weak-model-benchmark-loop.md), [1002 · Unseen search recall](../done/PRD-1002-capability-search-recall-on-unseen-requests.md), [1022 · Broad request recall](../done/PRD-1022-capability-search-recall-follow-up.md) and [1023 · Whole-game kit routing](../done/PRD-1023-whole-game-requests-route-to-the-right-kit.md) | The pristine game passes. Scope a new search follow-up only if broad requests still miss. | Freeze 30 unseen requests across five genres and target ≥80% top-five recall. Report playability separately. The earlier 1/5 top-one result is too small to generalize. |

## P3 · CUDA experiment for offline asset cooking

**First measure the whole cook after threading.** [981](../done/assets/PRD-981-optional-cuda-lightmap-bake.md) shipped CUDA shading. [982](../done/assets/PRD-982-lightmap-bounce-light-and-ambient-occlusion.md) covers bounce light and ambient occlusion. [983](../done/assets/PRD-983-threaded-texture-encode-and-uv-unwrap.md) reduced the large CUDA cook from 56.3 to 41.5 s with threaded encoding and unwrap. The smaller cook changed by only 4%, inside noise.

The [current selector](../../../packages/assets/src/passes/lightmap-bake.ts) already tries CUDA from 512² direct or 64² indirect texels with CPU fallback in auto mode. The [CUDA implementation](../../../packages/assets/src/passes/lightmap-bake-cuda.ts) caches a compiled binary and starts a child for a bake. Measure repeated launch, data transfer and JavaScript border dilation before investing in another kernel.

1. Run the [existing benchmark](../../../scripts/bench-lightmap-backends.ts) on an isolated NVIDIA host after the runtime comparisons. Keep the GPU lock and record the adapter, driver, toolchain and input hashes.

   ```sh
   pnpm exec tsx scripts/bench-lightmap-backends.ts --reps 3
   pnpm exec tsx scripts/bench-lightmap-backends.ts --reps 3 --gi
   ```

2. Compare the warmed bake with the complete lightmap pass used in PRD-983. Time unwrap, transfers, shading, dilation and KTX2 encoding separately. The benchmark prepares UVs once. Its device span cannot establish end-to-end speedup.
3. If repeated process and transfer costs dominate, test batching independent atlases in one bounded job. If dilation dominates, test identical border filling before readback. If encoding dominates, retain the threaded encoder until a byte-identical faster path is demonstrated.
4. Open a dedicated implementation PRD only if the measured avoidable share can support a **10% whole-cook gain** beyond baseline noise. Require five paired comparisons, matching GLB and KTX2 hashes, bounded peak memory, CPU-only operation and explicit CUDA failure reporting. The 10% hurdle is a proposed investment threshold.

### Measured result (2026-12-20, `fleet/cuda-p3`)

Host: NVIDIA GeForce RTX 2080 8 GiB, driver 620.85.02, CUDA 13.5 (`V13.5.79`, `/opt/cuda/bin/nvcc`), Linux 7.3.8-1-cachyos, Node v22.22.0; shared host load 2 to 34 on 24 cores. Inputs: `lightmapRoomGlb` detail 0.5, 1, 2, 3 are 71,200, 206,648, 707,708, 1,515,700 bytes with SHA-256 `a192b77a5b990180620de3103a96178f17ed53f902367fa247304ebcaac7f423`, `6a5ff67fcbeaea6f5ce8f3ef4a1e5eb311f27b67548df169918b9b8f43ae0a71`, `4a6fee09c9802708c76f9aad1e130f0b4e9e1da34da989105fe9f0e2ba8c7ccc`, `381934e600657540595e2d0dc228239e01c002ac73768087f09caaa94a2abf2d`; kernel source `6dcee1ad44678ad538a5b59449ab363ccbb89fa249fe660ed7a5f010c76b85fb`, xatlas Wasm `a71411380f486d4bef114d59157d3075f8eb4d099c82d814517264b49b187b78`, threaded Basis `2e8a6982c7767e93033faaaae7254faf0bcf10f678e33497688c62aabce8fb53`, benchmark script `5340b005147d547c961d76257dd3f8a2161aa1eb5c47dc66e38dcf3fbf99bae3`. Cold `nvcc` compile 2.5 s direct, 3.8 s GI. 0 differing bytes at every size in both runs.

Step 1, `scripts/bench-lightmap-backends.ts --reps 3` and `--reps 3 --gi` (pass is one run, bake is the median of 3 reps after warm-up; CUDA bake includes spawn, transfer, spot check and dilation; device is the kernel span):

| Atlas | Direct CPU bake | Direct CUDA bake (device) | Direct CPU pass | Direct CUDA pass | GI CPU bake | GI CUDA bake (device) | GI CPU pass | GI CUDA pass |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 544x540 | 494 | 249 (109) | 1,900 | 1,087 | 11,284 | 2,963 (1,989) | 15,348 | 3,694 |
| 1036x1036 | 1,704 | 546 (228) | 3,431 | 2,173 | 67,443 | 9,565 (7,928) | 43,975 | 16,130 |
| 2056x2072 | 3,110 | 851 (250) | 8,463 | 6,736 | 161,790 | 35,541 (32,228) | 164,153 | 40,319 |
| 3692x4296 | 11,356 | 1,827 (283) | 28,518 | 19,508 | - | - | - | - |

Step 2, `scripts/bench-lightmap-cook.ts --atlas 4096 --detail 3 --pairs 5` (direct light, `bounces: 0`, one warm-up per arm, alternating pairs, median ms on the shared host). All 10 timed runs and both warm-ups wrote the same GLB SHA-256 `969d53433505d9a70c13dd6c014293858c0ed08ba0c1c53db78fae7cd50ed105` and KTX2 SHA-256 `b0a6a6db12440812803f9ca0b053ab39c7a1f9b641db280fbe9ef2843e6e672f`; metadata matched except the demanded CUDA backend label. CUDA whole cook 23,340 ms; CPU whole cook 35,456 ms (CPU shading 14,716 ms, CPU KTX2 encode 18,960 ms, CPU unwrap 1,732 ms, CPU dilation 284 ms).

| CUDA phase | ms | Share |
| --- | --- | --- |
| KTX2 encode | 19,418 | 83.2% |
| Unwrap (xatlas + remap) | 1,753 | 7.5% |
| Shading (kernel device span) | 596 | 2.6% |
| Dilation | 358 | 1.5% |
| Transfers (request encode, pipe write, pipe read, decode) | 299 | 1.3% |
| Child process launch and setup | 99 | 0.4% |
| Other (parse, scene, BVH, spot check, GLB write) | 817 | 3.5% |

Dominant share: KTX2 encode is 19.4 s, 83% of the CUDA cook. The avoidable CUDA overheads (launch, transfers, dilation) total 0.76 s, 3.3% of the CUDA cook and 2.1% of the CPU cook; dilation is the largest of them at 0.36 s. Step 3 says to retain the threaded encoder when encoding dominates until a byte-identical faster path is demonstrated, and none is measured here. No measured avoidable share can support a 10% whole-cook gain above noise. **Decision: no new implementation PRD.** Retain the threaded encoder and the current single-bake CUDA child; record this result.

Keep CUDA out of the browser, mobile and desktop player dependencies. This experiment targets build time. It cannot fix CPU submission, native thread scheduling or web startup holds.

## Deferred and completed work

- **P1, blocked** · [992 · Prepared meshes](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) measured at most 334 ms of forest geometry work against a 3,376 ms spread. Reopen only when a shipped scene exceeds noise and roughly 5% of cold readiness.
- **Complete** · [994 · Standalone asset reuse](../done/PRD-994-standalone-asset-reuse.md) and [997 · Model aliases](../done/PRD-997-model-alias-decode.md) are baseline behavior. Keep them in both comparison arms.

## Execution rules

Run `pnpm prd:progress <file>` on each selected source before implementation and after each phase. Keep one draft per implementation PRD. Reuse active branches. Record results beside the owning boxes. Serialize timed GPU work per host, including CUDA. A blocked device stays visible even when every available target passes.
