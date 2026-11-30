# PRD-945 — Stress Lab wins against Godot on desktop and web

**Status:** PARTIAL — ThreeNative Wasm beats Godot Web on both acceptance metrics. Godot still leads the native comparison.
**Priority:** P1 — the current rows mix desktop and browser runtimes and cannot establish either requested win.
**Complexity:** 4 (medium)
**Owner:** João · 2026-11-29
**Depends on:** PRD-770, PRD-944

## Workload and evidence

Use the sandbox Stress Lab `real` scene on João's Ryzen 9 5900X desktop with an RTX 2080 and NVIDIA driver 620.70.06. Pin both executables or bundles, the orbit, the preset counts, and 1280×720 at native scale. Use the shared quiet-host gate and two valid repetitions per arm. Keep refresh/pacing, warmup, observation duration, and percentile reduction consistent within each comparison. Report CPU, GPU and presented frame tails and main/shadow work where measured. The historical Unreal rows remain references.

For desktop, Godot 4.7.1 uses Vulkan Forward+ and four sun cascades. Historical PRD-944 row #414 averages 192.160 fps and 6.845 ms presented p95 with 15-second windows. Fresh 30-second runs from the same Godot binary (SHA-256 prefix `1c61519048bd`) give a substantially higher reference. ThreeNative 0.3.29 desktop runs the real preset on the RTX 2080 with immediate presentation, 1280×720 at scale 1 and 4× MSAA. The first two gated runs used 60 seconds of warmup followed by six complete frame-budget windows over 30 seconds. Both passed the foreign-load check.

| ThreeNative desktop | Frames | FPS | Presented p95 | CPU p95 | GPU p95 | Foreign load mean / peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Run 1 | 4,629 | 154.685 | 9.665 ms | 6.990 ms | 5.620 ms | 2.85 / 4.19 |
| Run 2 | 4,655 | 156.745 | 9.500 ms | 6.760 ms | 5.635 ms | 1.25 / 1.83 |
| Mean | | 155.715 | 9.583 ms | 6.875 ms | 5.628 ms | |

| Godot native 30-second window | Frames | FPS | Frame-time p95 | CPU p95 | GPU p95 | Foreign load mean / peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default display backend | 8,005 | 266.842 | 4.669 ms | 3.688 ms | 2.873 ms | 3.72 / 4.52 |
| X11 run 1, foreground PID verified | 8,213 | 273.773 | 4.689 ms | 3.711 ms | 2.899 ms | 2.03 / 2.91 |
| X11 run 2, foreground PID verified | 8,181 | 272.720 | 4.610 ms | 3.690 ms | 2.899 ms | 1.89 / 2.48 |
| X11 mean | | 273.246 | 4.649 ms | 3.700 ms | 2.899 ms | |

All three runs kept the eight scene counts, uncapped 1280×720 Vulkan Forward+ and 60 seconds of warmup. Godot's per-frame samples were reduced to the median 5-second-window p95. The cause of the difference from the historical runs remains unverified. The two X11 runs reproduced the higher throughput on the same display backend as the ThreeNative player.

The first two ThreeNative runs used the original high tier. It activates SSR, local exposure, vignette and SMAA on top of 4× MSAA. The Godot desktop reference uses 4× MSAA, ambient occlusion, screen-space indirect lighting, glow and automatic exposure. The common-preset run disables the four extra effects. Two gated common-preset runs reached 172.265 and 170.940 fps (171.603 mean), with presented p95 of 8.885 and 9.240 ms (9.063 ms mean). CPU p95 was 6.130 and 6.565 ms, and GPU p95 was 4.730 and 4.780 ms. There were 5,162 and 5,129 draws. Foreign load mean / peak was 1.43 / 1.99 and 1.27 / 1.60. Godot remains ahead of this candidate. Disabling the native render thread on the same package reduced throughput to 161.030 fps and raised presented p95 to 8.965 ms (foreign load 1.48 mean / 2.34 peak). Keep the render thread enabled. Freezing stationary scenery transforms reached 170.425 fps with 9.200 ms presented p95. Turning off the depth prepass reached 172.420 fps with 9.045 ms presented p95. The common preset retains both original behaviors. Removing the native HUD also offered no gain (168.495 fps, 9.295 ms presented p95). Half-resolution ThreeNative ambient occlusion matched Godot's default SSAO buffer scale and measured 172.270 fps, 9.375 ms presented p95 and 4.560 ms GPU p95. It saved GPU time within the measured run and did not improve the presentation tail. [Godot ProjectSettings](https://docs.godotengine.org/en/4.7/classes/class_projectsettings.html#class-projectsettings-property-rendering-environment-ssao-half-size)

A diagnostic build recorded about 0.8 ms for screen-space indirect lighting and 1.2 ms for shadows, with a whole GPU frame around 4.55 ms. A separate V8 profile attributed 9.89% of sampled time after warmup to the draw and triangle getters inside synchronous pass instrumentation. The native host publishes a scene during that callback and submits it later, so those before-and-after reads both refer to the previous completed frame. A focused regression reproduced the counter read on the deferred host, and the fix passed 27 tests across the pass-budget and draw-source suites. Three paired runs retained the matched preset. The candidate uses the same native executable and assets byte for byte, with game bundle SHA-256 prefix `0ebea720c971`.

| Native counter trial order | Baseline FPS / p95 | Candidate FPS / p95 | Candidate frames | Candidate foreign load mean / peak |
| --- | ---: | ---: | ---: | ---: |
| Baseline then candidate | 170.940 / 9.240 ms | 188.505 / 8.310 ms | 5,627 | 1.71 / 2.23 |
| Candidate then baseline | 174.370 / 8.915 ms | 187.115 / 8.255 ms | 5,654 | 1.34 / 1.85 |
| Baseline then candidate | 168.930 / 9.190 ms | 190.120 / 8.325 ms | 5,654 | 1.20 / 1.91 |
| Mean | 171.413 / 9.115 ms | 188.580 / 8.297 ms | | |

Paired median improvement was 10.28% for FPS and 9.41% for presented p95. Mean presented p50 fell from 5.508 to 4.903 ms and p99 fell from 10.977 to 10.128 ms. The single worst interval rose from 65.34 to 99.99 ms. All 36 sampled windows reported zero hitches and no pipeline compilation. Mean CPU p95 fell from 6.458 to 5.738 ms. Mean GPU p95 moved from 4.777 to 4.847 ms. A software thermal limit was momentarily reported near the end of the third baseline. The last candidate reported no thermal slowdowns in 28 GPU-load samples taken every three seconds. The candidate remains behind Godot's 273.246 fps and 4.649 ms frame-time p95.

The profile also attributed 21.00% of V8 samples to synchronous offscreen target submission, chiefly from bloom and the exposure meter. A diagnostic that disabled both effects reached 223.215 fps, 7.360 ms presented p95, 2.550 ms CPU p95 and 4.400 ms GPU p95. It reduced the scene workload. The result is excluded from the matched comparison. A separate candidate skipped shadow setup only for standalone fullscreen offscreen draws, while retaining visible shadows and the two effects. This one probe reached 187.445 fps and 8.390 ms presented p95, within the counter-fix run spread and a little slower than its mean. The candidate was discarded.

An independent Opus 5.5 High review ranked batching the existing bloom and exposure passes first, measuring where CPU and GPU work stops overlapping on long frames second, and attributing shadow-page work to camera motion or moving casters third. The GPU p95 alone already approximates Godot's frame p95. The flat matrix profile includes parallel worker samples, so the percentage cannot estimate savings on the critical path. The review also called for a common Vulkan present clock and pooled frame-time tails alongside the existing window summaries.

The native GPU worker bypassed the offscreen queue batching already used on the inline path. A candidate extends the existing batching to the worker while retaining queue ordering and exposure readback. The worker test reproduced four submission-count failures on the original code. Six focused GPU resource cases and four render-thread handoff cases passed on the candidate. The frozen Stress Lab bundle and RTX 2080 stayed the same. The first gated candidate run measured 205.345 fps, 7.530 ms presented p95, 5.075 ms CPU p95 and 4.785 ms GPU p95 across 6,159 frames. A fresh local baseline measured 189.255 fps, 8.355 ms presented p95, 5.805 ms CPU p95 and 4.805 ms GPU p95 across 5,668 frames. This one pair is provisional. A separate immediate-present overlap candidate measured 192.125 fps and 8.330 ms presented p95, inside the 3% screening margin. It was discarded.

The current Godot interval comes from `RenderingServer.frame_post_draw`. The ThreeNative sample follows its successful native present call. A 30-second diagnostic used the same MangoHud 0.8.4 Vulkan layer on both X11 builds after 60 seconds of warmup. Godot recorded 7,942 frames, 264.710 fps and a pooled p95 of 4.906 ms. ThreeNative recorded 4,652 frames, 155.013 fps and a pooled p95 of 13.030 ms. ThreeNative's own meter also slowed in that run (median 158.980 fps and 13.530 ms window p95). The overlay therefore changes the measured workload asymmetrically and is excluded from the acceptance comparison. An overlay-free Vulkan layer recorded each successful single-swapchain `vkQueuePresentKHR` return on the same monotonic clock. The first quiet-gate reference runs recorded 8,280 calls at 276.000 fps and 4.586 ms pooled p95 for Godot, and 5,546 calls at 184.867 fps and 8.339 ms pooled p95 for ThreeNative. Window p95s were 4.564 and 8.386 ms. Both clocked results stayed within 3% of the prior uninstrumented FPS references. Present-call p95 was 0.067 ms for Godot and 0.207 ms for ThreeNative. This measures returned present calls before the display refreshes. A second Godot run recorded 8,168 calls at 272.267 fps and 4.579 ms pooled p95. Godot averaged 274.134 fps and 4.583 ms pooled p95. Three alternating-order pairs on ThreeNative recorded:

| Queue batching pair | Baseline FPS / p95 | Candidate FPS / p95 | Baseline / candidate p99 | Baseline / candidate max |
| --- | ---: | ---: | ---: | ---: |
| Baseline then candidate | 184.867 / 8.339 ms | 198.900 / 7.515 ms | 9.979 / 8.749 ms | 19.015 / 22.187 ms |
| Candidate then baseline | 187.033 / 7.956 ms | 198.867 / 7.583 ms | 9.211 / 9.271 ms | 13.973 / 23.444 ms |
| Baseline then candidate | 189.400 / 7.826 ms | 196.633 / 7.501 ms | 9.072 / 8.784 ms | 19.152 / 43.951 ms |
| Mean | 187.100 / 8.040 ms | 198.133 / 7.533 ms | 9.421 / 8.935 ms | 17.380 / 29.861 ms |

All six runs passed the foreign-load check. The median paired FPS gain was 6.33%, exceeding the 3% noise margin. The median paired p95 gain was 4.69%, within the 9.63% noise margin, twice the largest baseline deviation from its median. The longest interval rose in every pair. In the candidate’s three longest intervals, 22.040, 23.364 and 43.867 ms elapsed before the present call. The calls themselves took 0.148, 0.080 and 0.084 ms. The candidate remains provisional because of the inconclusive p95 and longer maximum intervals. Both throughput and p95 remain behind Godot.

Separate instrumented runs measured 28.18 versus 3.79 engine queue submits per frame, based on the median of three steady-window means. The visual judge returned NEUTRAL on each of two fixed-pose before/after pairs. It found matching shadows, geometry, exposure, fire glow and HUD, with minor animated phase differences. These captures cover the fixed 10-second pose. The final 53 baseline and 54 candidate readings in the first gated timing pair all reported settled exposure, with median applied exposure of 1.291 and 1.306 stops. Midway Open Pacific’s existing live-clock desktop takeoff scenario passed on both binaries. A private accessibility bus repaired a shared desktop transport error on both arms. The takeoff test observed 25 steady frames on the baseline and 24 on the candidate. A separate free-running 30-second holdout at 1280×720 measured the rendered carrier deck briefing on both builds, confirmed in screenshots. The same Vulkan clock gave 187.833 fps and 6.819 ms p95 on the baseline (5,635 frames), and 195.967 fps and 6.566 ms on the candidate (5,879 frames). Both passed the foreign-load check. The brief gameplay test establishes takeoff behavior. Steady-state flight performance remains unverified.

A separate instrumented queue-batching build joined 7,131 Vulkan present intervals to overlapping game, render and GPU worker phases on the same monotonic clock. Comparing all intervals with the slowest 5% (356 intervals, p95 threshold 7.569 ms), the median highest overlapping game-thread CPU time rose from 2.972 to 5.797 ms. Render-worker wait stayed at 0.001 ms, GPU-worker wait moved from 0.566 to 0.608 ms, and GPU-worker CPU time from 0.516 to 0.518 ms. Fixed simulation steps appeared in 60.1% of all intervals and 57.0% of the slowest 5%. A second run with named frame spans captured 4,597 intervals. The game-thread frame callback’s exclusive mean rose from 2.757 ms in the lower 95% to 5.332 ms in the slowest 5%, while reconciliation rose from 0.062 to 0.538 ms. The window-close shutdown stalled before writing the V8 profile. Requesting the profile while the frame loop was active succeeded. A separate 4,869-interval join with the V8 profiler attributed 0.570 ms of sampled time to the auto-exposure frame callback in the lower 95% and 3.198 ms in the slowest 5%. The leaf target-draw function rose from 0.851 to 3.466 ms across effects. Samples used a 256 μs nominal interval and can include time in native calls and scheduler delays. The separate thread-CPU measurements above establish additional CPU work on slow frames.

A finer diagnostic joined 6,774 intervals at a 7.428 ms p95 threshold. The median call time for the first exposure meter target rose from 0.087 ms in the lower 95% to 3.170 ms in the slowest 5%. Uniform syncing, renderer-state updates and the other four target calls together added less than 0.02 ms to their median phase times. Only 4 of 338 slow intervals initiated a readback, compared with 77 of 6,436 of the other intervals. The worst interval of this diagnostic was 24.534 ms, with 0.097 ms in the first meter draw and up to 20.129 ms waiting for the GPU worker. That stall differs from the recurring meter cost.

The same diagnostic attributed 1.200 ms median GPU time to shadows, about 0.825 ms to the half-resolution indirect-light passes and approximately 0.598 ms to other post passes. Five mover passes accounted for 1.200 ms in the median frame with no extra shadow pass. Static clipmap refresh averaged about 0.08 per frame, nearly all following camera pans. A shadow candidate kept each mover rectangle's scissor, clear and draws, and recorded all five into one render pass on the same atlas. The GPU test reproduced the separate passes, then verified the combined pass and the original shadow pixel hash. Six focused RTX 2080 cases passed. In the gated real scene, the candidate measured 200.000 fps and 7.815 ms presented p95 over 5,889 frames, with the same 4.785 ms GPU p95 as the queue-batching candidate alone. It was discarded.

A separate user-space function sample of the counter-fix build collected 2,598 CPU samples after launch. Matrix traversal, composition and multiplication symbols accounted for 23.9% of those samples. The kernel refused stack sampling, so the flat profile cannot identify each caller. The scene's visible-matrix walk uses the native job pool. Grouping the profile by thread put 545 of 624 matrix samples on the eight job workers. Matrix work accounted for 79 of 1,322 main-thread samples. A worker-count sweep held the executable, game bundle, scene, effects and viewport fixed. Two workers reached 172.865 fps and 8.915 ms presented p95. Four reached 184.340 fps and 8.305 ms. Keep the default eight workers.

The instrumented native profile logged a median of 9,906 world matrix evaluations per frame and zero visits to GPU joint boundaries. The Stress Lab's mannequin GLB has 65 joints and two mesh primitives sharing a skeleton. A diagnostic build confirmed three barriers in the owned renderer: it only admits single-primitive skeletons, it rejects the scene root's manually owned world matrix, and the first virtual shadow pass can revoke an admitted plan when it prepares the scene a second time. An experimental fix reached 240 admitted primitives and passed four focused native regression cases, including pixel readback parity for the small two-primitive rig. The real scene then aborted with `TN_VIRTUAL_SHADOW_UNSUPPORTED: automatic depth for GPU-deformed casters; supply lightDistance and depthRange`. The auto-depth path requires current caster bounds. The candidate has no accepted timing data. Keep automatic depth and the frozen scene. A future joint-compute candidate needs conservatively bounded animated casters through the shadow planner.

The steady-state JS meter could not split native main and shadow work. The fixture’s report throws when that counter is unavailable, although the frame-budget windows continue. The instrumented C++ profile logged a median of 15 shadow draws and 584 projected draw items across 3,677 frames. Projected items are a scene-planning count. A directly comparable native main-pass draw/triangle split remains unavailable.

Two fresh native capture pairs at 1280×720 froze the orbit at second 10. Both builds emitted the same eight counts: 4,000 trees, 6,000 rocks, 120 houses, 600 props, 120 walkers, 300 bodies, 18,000 particles and 16 lights. An independent visual review returned NEUTRAL for both pairs and overall. It found aligned roof silhouettes, forest cover, alleys, walkers, debris, fires and substantial directional shadows. Godot's shadows are darker and crisper. ThreeNative has clouds, haze, a lighter tone and a HUD. The fixed pose establishes visual workload comparability. Shadow implementation and animation throughput are separate measurements.

The desktop facade now exports the shared TSL composition used by the optional Strata layer. The bundle regression reproduced the exact unbound import (one failure), then both focused suites passed (18 tests). A desktop package build with the corrected facade and original Strata source completed. The early baseline builds used an equivalent local composition within the inactive Strata layer.

For web, Godot uses WebGL 2 Compatibility. The threaded 4.7.1 export opened on the RTX 2080 through ANGLE with the expected scene counts and a 1280×720 browser viewport. Visual inspection revealed a 300×150 drawing buffer, so the first Godot Web smoke was excluded from timing. After enabling canvas resizing, a fresh capture confirmed the actual WebGL buffer at 1280×720. The ThreeNative 0.3.28 browser build downloaded the threaded owned-engine Wasm binary, reported NVIDIA Turing and rendered at 1280×720 with 4× MSAA. Both browser captures show the same orbit pose and scene categories at the expected counts. Lighting and tonemapping differ. The web common preset leaves screen-space indirect lighting and metered auto exposure disabled. The served Wasm SHA-256 prefixes were `8701aae64f63` for Godot and `374fd6f41697` for ThreeNative. Four valid browser runs followed Godot → Wasm → Wasm → Godot order, using the same headed browser and quiet-host gate. Each measured a 30-second steady window after about a minute of warmup. FPS counts newly drawn frames, including the Wasm queue's skip correction. The p95 column uses the same wall-clock browser frame-start instrument for both engines. Godot Web GPU timestamps were unavailable.

| Browser arm | Drawn frames | Drawn FPS | Shared frame-start p95 | CPU p95 | GPU p95 | Foreign load mean / peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Godot Web 1 | 3,034 | 101.149 | 11.465 ms | 10.631 ms | unavailable | 0.91 / 1.29 |
| Godot Web 2 | 3,016 | 100.548 | 11.745 ms | 10.875 ms | unavailable | 2.05 / 2.73 |
| ThreeNative Wasm 1 | 5,046 | 168.234 | 8.545 ms | 7.720 ms | 3.610 ms | 1.19 / 2.02 |
| ThreeNative Wasm 2 | 5,241 | 174.693 | 7.965 ms | 7.350 ms | 3.685 ms | 1.01 / 1.45 |

ThreeNative Wasm averaged 171.463 drawn fps against Godot Web's 100.849, up 70.0%. Shared frame-start p95 averaged 8.255 ms against 11.605 ms, down 28.9%. The per-engine CPU timers are diagnostic. Both arms draw about 2.11 million main triangles. A fresh visual review of two 10-second orbit captures per arm returned NEUTRAL overall and in both pairs. It found matching framing, town and terrain coverage, houses, trees, props, movers, fire cues and substantial directional shadow coverage. ThreeNative has warmer lighting, clouds, more visible airborne particles and a HUD overlay.

### Phase 1 — native desktop pair

- [x] The released ThreeNative native player runs the Stress Lab real preset at the matched resolution and workload. proof: `pnpm build:desktop`, RTX 2080 startup logs, eight matching scene counts and NEUTRAL review on two fresh 1280×720 native capture pairs.
- [x] Godot native and ThreeNative native have matched steady-state baselines. proof: two quiet-gate X11 runs per arm, pinned native builds, 60-second warmups and 30-second measurement windows at 1280×720. ThreeNative averaged 171.603 fps and 9.063 ms presented p95. Godot averaged 273.246 fps and 4.649 ms.
- [ ] The ThreeNative desktop result clears the acceptance threshold. proof: gated repeat measurements and visual parity against the frozen reference.

### Phase 2 — browser pair

- [x] Godot Web and ThreeNative browser Wasm render the frozen common preset. proof: NVIDIA Turing and ANGLE RTX 2080 hardware receipts, actual 1280×720 drawing buffers, eight matching counts, and NEUTRAL on two fixed-pose captures per arm.
- [x] The ThreeNative browser result clears the acceptance threshold. proof: two quiet-gate runs per arm in reversed order, 171.463 vs 100.849 drawn fps and 8.255 vs 11.605 ms frame-start p95, with a NEUTRAL visual verdict.

## Acceptance criteria

- [ ] Native ThreeNative beats native Godot on uncapped steady-state FPS and stays at or below Godot's presented p95 for the matched scene. proof: two valid runs per runtime on the RTX 2080.
- [x] ThreeNative web Wasm beats Godot Web on uncapped steady-state FPS and stays at or below Godot's presented p95 for the matched web preset. proof: two valid runs per runtime on the RTX 2080.

## Blocked on

- None. The shared quiet-host gate may delay measurements.

## Decisions

- Use the real scene and one physical machine for acceptance. Preserve preset counts and render resolution through optimizations.
- Treat historical rows as references. Fix the measurement path before using its data to choose optimizations.
