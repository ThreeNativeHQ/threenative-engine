# Engine foundations epic

**Start with [PRD-991](../BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) on native and [PRD-1001](../done/PRD-1001-player-footprint.md) phase 1 on web.** Reserve the first quiet RTX and Iris slots for [PRD-978](../done/PRD-978-stresslab-extended-60-30-fps.md). Run the [AI control](../PRD-881-weak-model-benchmark-loop.md) on another available host.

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
| 4 | [881 · AI-built games](../PRD-881-weak-model-benchmark-loop.md) | Reproduce the platformer goal on an untouched kit before scoring the model. Run the sealed FPS brief separately. | Two consecutive valid full passes per brief. Track cost per successful game. A failing pristine control invalidates attribution to the agent. |
| 5 | [986 · Native pacing](../native/PRD-986-native-player-holds-frame-pacing-under-os-load.md) · source P2 | Recheck the Linux shooter with priority lowering limited to known background work. | Loaded p99 ≤1.15× idle without worsening idle beyond noise. The recorded real-game ratio of 1.235 justifies earlier scheduling. Keep the source Windows work open until tested. |

### P1 · Follow-ups and existing owners

| Order | Work | Dependency and scope |
| --- | --- | --- |
| 6 | [996 · Scene cleanup](../done/PRD-996-scene-cleanup.md) | Merged in [#944](https://github.com/ThreeNativeHQ/threenative-engine/pull/944). PRD-1001 phase 2 reuses its 20-restart workload (measured 2026-12-16 on the Starter). A stable object count alone cannot bound bytes. |
| 7 | [961 · Renderer compatibility](../PRD-961-owned-engine-renderer-fields-and-remaining-api-gaps.md) · source P2 | Promote only kit-visible failures for this epic. Reproduce the [964 matrix](../BLOCKED/requires-dependent-prds/PRD-964-parallel-wasm-asset-decode-and-amortized-gpu-uploads.md) at one revision. Classify reference, capture and engine failures before ranking fields. The earlier 60 desktop and 45 Wasm failures overlap unknown portions of the 815 sweep entries. |
| 8 | [213 · Mobile memory](../performance/PRD-213-gpu-memory-is-accounted-and-bounded.md) | When a physical Pixel is available, rerun the pending before/after with requested bytes, driver allocation and RSS reported separately. Keep [physical qualification](../BLOCKED/requires-physical-device/PRD-056-physical-mobile-qualification.md) open until measured. |

## P2 · Start when the prerequisite is met

| Order | Work | Start when | Acceptance focus |
| --- | --- | --- | --- |
| 9 | [993 · Persistent generated assets](../done/PRD-993-persistent-derived-assets.md) | Native cache outcomes from 991 are readable. | Verify reuse across two desktop processes and Android eviction recovery. The measured 305 ms repeat gain belongs to web Collectathon only. |
| 10 | [989 · Native WebSocket fallback](../networking/PRD-989-native-host-has-websocket.md) | A Linux host and the Go reference server are free. This can run during a GPU queue. | Join with WebTransport disabled and prove binary and close behavior. Preserve the Android leg. |
| 11 | [995 · Sky preparation](../done/PRD-995-sky-preparation.md) | The 996 owner has released shared template setup files. | Skip unused noise work, preserve seeded output and verify setup on re-entry. Measure readiness with 991. |
| 12 | [865 · Search baseline](../done/PRD-865-capability-search-finds-by-name-and-answers-in-one-call.md), [881 · Sealed briefs](../PRD-881-weak-model-benchmark-loop.md), [1002 · Unseen search recall](../done/PRD-1002-capability-search-recall-on-unseen-requests.md) and [1022 · Broad request recall](../done/PRD-1022-capability-search-recall-follow-up.md) | The pristine game passes. Scope a new search follow-up only if broad requests still miss. | Freeze 30 unseen requests across five genres and target ≥80% top-five recall. Report playability separately. The earlier 1/5 top-one result is too small to generalize. |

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

Keep CUDA out of the browser, mobile and desktop player dependencies. This experiment targets build time. It cannot fix CPU submission, native thread scheduling or web startup holds.

## Deferred and completed work

- **P1, blocked** · [992 · Prepared meshes](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) measured at most 334 ms of forest geometry work against a 3,376 ms spread. Reopen only when a shipped scene exceeds noise and roughly 5% of cold readiness.
- **Complete** · [994 · Standalone asset reuse](../done/PRD-994-standalone-asset-reuse.md) and [997 · Model aliases](../done/PRD-997-model-alias-decode.md) are baseline behavior. Keep them in both comparison arms.

## Execution rules

Run `pnpm prd:progress <file>` on each selected source before implementation and after each phase. Keep one draft per implementation PRD. Reuse active branches. Record results beside the owning boxes. Serialize timed GPU work per host, including CUDA. A blocked device stays visible even when every available target passes.
