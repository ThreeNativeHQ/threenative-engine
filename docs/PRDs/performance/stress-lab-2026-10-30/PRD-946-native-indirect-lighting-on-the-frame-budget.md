---
prd_contract: v1
---

# PRD-946 — Native indirect lighting fits the Stress Lab frame budget

**Status:** IN PROGRESS
**Priority:** P1 — reduce a measured native GPU bottleneck while preserving the authored indirect-lighting controls and the presented frame tail.
**Complexity:** 6 (MEDIUM). Existing post-graph and renderer paths, pass dependencies and texture lifetime, desktop and Wasm qualification. Risk override applies if the design changes the public shader contract.
**Owner:** João
**Depends on:** PRD-945’s guarded native baseline and frozen Stress Lab fixture ([#821](https://github.com/ThreeNativeHQ/threenative-engine/pull/821)).

## Context

The RTX 2080 comparison measured **211.000 FPS / 6.201 ms presented p95** for ThreeNative and **274.134 FPS / 4.583 ms** for Godot. Closing the gap requires a 29.9% throughput gain and a 26.1% p95 reduction from that ThreeNative baseline.

PRD-945 measured about **0.78 ms GPU** for the indirect gather and six denoise passes before intermediate copies. Godot Forward+ reported **0.154 ms GPU** for SSIL. The effects use different algorithms and timestamp boundaries. The ThreeNative main scene plus auxiliary replay also cost about 1.62 ms, and the game thread rose from 2.539 to 3.827 ms in slow intervals. This PRD targets one part of the gap. The matched pair remains the acceptance for a native win.

Two previous controls set the bar. A half-resolution AO and lower-denoise preset saved 0.460 ms GPU p95 but left presentation within 3%. A shader trial that simplified rejection-plane math saved 0.095 ms GPU p95 and stayed within 3% on presentation. Vulkan submit calls totalled 0.039 ms in the median interval of the slowest 5%.

## Solution

Start with the texture handoffs between the existing gather and denoise stages. Attribute each intermediate copy, texture format, size and consumer in the compiled post graph. Then test whether a compatible producer can feed the consumer directly. Reuse the render-graph aliasing and lifetime checks where their format, sampling, dimensions and hazard rules prove equivalence. Preserve conversions that change sampled values, shared consumers, viewport subrect boundaries and the RED AO path. Default and authored sample counts, history behavior, preset, format semantics and final resolution stay under their existing owners.

If eligible copies cannot save enough, test an equivalent combined pass or a common depth/normal preparation on the same graph. Keep a candidate only when the published pack exercises it and beats the whole-frame gates. If none qualifies, document the measured ceiling and leave the implementation and acceptance open. Share the portable graph when both hosts can use it. Host-specific scheduling stays in the owned renderer.

## Acceptance Criteria

- [ ] AC-1 [local]: On the desktop RTX 2080, median GPU time for indirect gather, denoise and their intermediate copies combined falls by at least **0.30 ms** against a freshly matched control. proof: `TN_GPU_PASSES=1` on both packaged Stress Lab arms with the existing GPU pass tracer. Post the common pass boundary and both totals on this PR.
- [ ] AC-2 [local]: The packaged native candidate gains at least **5% paired median presented FPS** and exceeds the rerun noise threshold. proof: PRD-945's quiet-host Vulkan present trace, three alternating-order 30-second pairs after 60 seconds of warmup.
- [ ] AC-3 [local]: The packaged native candidate reduces **paired median pooled presented p95 by at least 5%** and exceeds the rerun noise threshold. proof: the AC-2 present timestamps. Report p99 and maximum intervals and investigate any recurring longer tail.
- [ ] AC-4 [local]: The headed threaded Wasm build retains the guarded Web lead and stays within its measured baseline variation. proof: the headed Stress Lab replay from [PRD-945](https://github.com/ThreeNativeHQ/threenative-engine/pull/821) with a fresh same-build control, two paired runs and the 1280×720 NVIDIA drawing buffer verified.

## Integration Ledger

| Capability | Reachable consumer and trigger | Replaces | Evidence |
| --- | --- | --- | --- |
| Indirect-lighting textures reach the next post pass | Stress Lab boots the packaged game → `packages/core/src/look/world-environment.ts` builds the authored chain → `packages/runtime-native/src/engine/renderer/post/effects.cpp` binds targets for the owned renderer | Eligible materialized copies of an already-compatible texture; the existing route handles other consumers and formats | Target count, matching output fixture and GPU pass totals on this PR |

## Execution Phases

#### Phase 1: Prove a cheaper texture handoff

**Status:** COMPLETE

- [x] Attribute the cost of gather, denoise and texture handoffs with the same pass boundary in both arms. proof: the same-executable RTX 2080 pair below used the packaged Stress Lab, `TN_GPU_PASSES=1`, and 1,000 resolved GPU frames per arm.
- [x] Exercise the optimized handoff through the production graph and keep reference output through resize, subrect, different formats, disabled lighting and shared sampling. proof: the real ABI and RTX 2080 renderer tests verified R32Float and RGBA32Float targets, one shared producer for two channels, the two packed channels within 2/255 at 16×16 and 28×28, and the unfiltered frame after removing the graph and resizing to 20×20. Both existing AO conformance cases passed. The focused subrect tests verified ordinary resize with unsupported stages.

The probe used the frozen game bundle (`a8033a11620b`) with a native player that reports the resolved post allocation. The gather writes 640×360 RGBA16Float. Its RGB goes straight to the first irradiance filter. The AO term maps the gather’s alpha into 1280×720 RGBA16Float before its first filter. All six filters write 640×360 RGBA32Float. The four inter-filter copies linearly resample to 1280×720 RGBA16Float. All the traced inputs use linear minification and magnification. Those four copies affect both precision and sampling. Even removing all five input passes would recover about 0.11 ms. The named control measured median GPU times of 0.2603 ms for gather, 0.5103 ms for denoise, 0.1065 ms for handoffs and 0.8804 ms for the chain.

The run passed both foreground checks and the load gate. Foreign load was 5.56 mean and 7.88 peak. Its 147.133 FPS and 10.587 ms pooled p95 belong to the instrumented diagnostic. The presentation acceptance still requires fresh uninstrumented pairs. The preceding launch lost X11 focus before entering the sample window and was discarded.

A separate prototype kept both initial filters and packed irradiance RGB with AO in alpha for the later passes. It shared the depth and normal taps, kept distinct colour and occlusion weights, and retained the original full-resolution handoff for the packed input. It ran on the RTX 2080 with four filters and three handoffs. The corresponding GPU medians were 0.2630 ms for the gather, 0.3441 ms for denoise, 0.0770 ms for the handoffs and 0.6876 ms for the chain. The candidate held foreground and passed the load gate. Its same-executable control was discarded after KWin observed a browser window take focus during warmup. The separate diagnostic control suggests about 0.19 ms GPU savings. The matched comparison and visual quality are still unverified.

The next prototype also used the gather’s alpha as the first filter’s AO input when it encodes hit share, AO intensity is one and the colour filter uses the default radius. It computes the occlusion weight separately and shares the geometry taps. This removes the initial AO texture pass and filters that term at the gather’s native extent. With the gather at 640×360, this changes the AO sampling footprint. Visual validation covers this change before promotion.

| RTX 2080 arm | Gather | Denoise | Handoffs | Complete indirect-lighting chain |
| --- | ---: | ---: | ---: | ---: |
| Control, 6 filters and 5 handoffs | 0.2586 ms | 0.5053 ms | 0.1048 ms | 0.8683 ms |
| Prototype, 3 filters and 2 handoffs | 0.2577 ms | 0.2506 ms | 0.0456 ms | 0.5539 ms |

The full-chain median dropped **0.3144 ms** across the two diagnostic arms. Both used player SHA-256 prefix `f53e65a5e75e`. Only the trial bundle (`b05ccc671392`) routed the packed filters. Both passed the quiet and foreground checks in candidate-then-control order. Mean foreign load was 3.48 and 3.44 respectively. Instrumented presentation moved from 135.967 to 142.567 FPS and 8.934 to 8.615 ms p95. These recordings screen the prototype. Publication, independent visual review, uninstrumented presentation and rebuilt Wasm qualification remain open.

The first presentation pilot disabled GPU pass tracing and held foreground in both arms. The control measured **112.133 FPS / 13.722 ms p95** and the prototype measured **139.533 FPS / 9.417 ms p95**. The control fell well outside the 211.000 FPS / 6.201 ms scored baseline and ran at 8.01 mean foreign load versus 4.57 for the prototype. Present-call p95 was 2.668 ms in the control versus 0.066 ms in the last comparable run of the scored package. KDE reported zero screens with `Placeholder-1` active, and Linux reported every NVIDIA connector disconnected. This pilot is excluded from acceptance. Both outputs subsequently returned at 1920×1080 and 60 Hz. The calibration now requires an active desktop display as well as one minute below a host load of 5, and validates the same output during steady sampling.

The restored desktop replay of the scored package measured **209.367 FPS / 6.267 ms p95** over 6,281 present completions, within 1.1% of each scored baseline metric. The run held foreground on the same output and passed the load gate at 2.87 mean and 3.59 peak foreign load. Its p99 was 7.462 ms, maximum was 13.886 ms and present-call p95 was back to 0.091 ms.

The next prototype control reached 171.167 FPS / 8.263 ms p95 as mean foreign load rose to 5.61. GPU p95 stayed at 4.24 ms, and CPU p95 rose from 3.60 to 4.74 ms. This control was excluded and the queued prototype arm was stopped before launch.

The native player's framebuffer readback captured both arms at the 10- and 24-second exterior camera poses. The four captures are nonblank at 1280×720 and each launch reproduced the eight frozen workload counts on the RTX 2080. The independent visual judge returned **NEUTRAL** at both poses. Alley and tree contact shadows, warm bounce on the walls, roof edges and the distant tree line held with no visible new noise, halos or banding. Moving disocclusion and dark-interior coverage remain open.

The candidate now routes the packed filter through the owned `WorldEnvironment`, with the existing split filters for a cache fallback, custom radius, a single filter pass or upstream three. The native ABI regression failed before the mode was wired and passed afterwards. After uninstalling the graph and resizing, the RTX 2080 renderer drew fewer passes, reported zero auxiliary passes and returned the original red patch. The starter post bindings case and both `tsl-post-ao` render conformance cases passed. All 29 tests in the focused SSGI and resolution-subrect run passed. They cover the selected filter modes, disabled gather and denoise, and ordinary resize while SSGI uses full-target sampling.

#### Phase 2: Qualify the packaged change

**Status:** IN PROGRESS

- [ ] Measure the native Stress Lab with the packaged release player, the frozen 120-walker scene, load 1, uncapped, 1280×720, 4× MSAA and the original filtered indirect-lighting preset. proof: PRD-945's quiet-host paired present run on the Ryzen 9 5900X / RTX 2080 desktop. Pin executable and game-bundle hashes. Collect clocks, p99, max and memory for both arms with profiling disabled in the acceptance run.
- [ ] Preserve the smaller and inactive workloads within **3%** on throughput and p95, with no new persistent targets after resize or when the effect is disabled. proof: rerun Stress Lab's `native-playtests/render-chain.playtest.json` and the Midway Open Pacific deck holdout and takeoff from PRD-945. Compare control and candidate at the same time and pose.

Both desktop packages use the PRD-945 source packager with the frozen fixture. Their player SHA-256 prefixes are `2b930ede63e8` and `d5960ca43746`, and their game bundles are `1d792c471223` and `35d245ff9721`. The assets pack, HUD entry and launch configuration match byte for byte, and the bundle diff contains only the lighting changes. The production presentation series is queued for an active physical display. An earlier pack used the installed release's JavaScript and left out the native main and shadow counters. Its gameplay and GPU timing are excluded.

The corrected packages completed an RTX 2080 GPU-only trace using the same 1280×720 virtual X11 output and 4× MSAA. The last 1,000 resolved GPU frames per arm measured **3.8449 → 2.5479 ms** median for the chain, a **1.2970 ms saving**, with six filters and five handoffs reduced to three and two. Mean foreign load was 1.33 and 1.41. The virtual-output control took longer than the earlier desktop diagnostic. The physical-display GPU trace and acceptance FPS and p95 measurements remain open.

The first uninstrumented HDMI pair measured **203.033 → 208.000 FPS** and **6.639 → 6.365 ms** pooled p95, gains of **2.45%** and **4.13%**. Mean foreign load was 3.75 and 2.12. Presented p99 moved from 8.267 to 8.065 ms. The maximum interval moved from 21.652 to 40.849 ms. The candidate's largest call gap was 27.95 seconds into sampling and its Vulkan present call took 0.085 ms. Both arms held focus through sampling. This candidate sample was 66.134 FPS and 1.782 ms p95 behind the Godot Native reference. The two remaining pairs and the across-pair threshold decide the presentation result.

Five pair-two candidate launches passed the host load and GPU checks on HDMI-A-1 and lost foreground focus before sampling. KWin recorded VS Code and Brave taking focus. On the latest discarded run, Brave took focus four seconds after launch, following a host quiet check that had waited almost five minutes. The revised runner now observes Wayland input inactivity during each arm's quiet check and still verifies foreground focus during sampling. The Wayland observer reported idle in a live smoke check. A local test verified that resumed activity marks the quiet gate busy again. The original matched pair remains the only acceptance data.

Recounting the accepted pair’s raw present intervals, the control had 10 intervals of 16.667 ms or more and none at 25 ms or more. The candidate had 13 and four, respectively. All four candidate intervals of 25 ms or more fell between 27.51 and 27.96 seconds. Time inside the present call for each was at most 0.134 ms. Check whether this cluster repeats before attributing it to a CPU, GPU or compositor stage.

The candidate improved FPS and p95 in each of the first five 5-second windows. Across those first 25 seconds, FPS rose from 201.64 to 212.72 and pooled p95 fell from 6.696 to 6.210 ms. In the final 5 seconds, FPS fell from 210.0 to 184.4 and p95 increased from 6.263 to 8.065 ms. Acceptance uses the full 30 seconds. Use the last window to guide a follow-up profile if this pattern repeats.

The candidate’s highest steady engine-meter window reported a 26.31 ms render maximum, an 18.60 ms host gap maximum and a 4.62 ms GPU maximum. The meter aggregates by window and samples GPU timestamps, so those values cannot identify the frames in the Vulkan cluster. If it recurs, collect a separate native CPU profile around the slow window. This host can read unprivileged CPU counters with `perf`.

The independent reviewer rated all three exterior orbit pairs from the corrected packages **NEUTRAL** at 10, 12.24 and 12.49 seconds. Two more pairs at 12.24 and 12.49 seconds explicitly used the authored fast turn. The revealed alley kept its ground contact shade, the roof eave stayed clean, and the wall bounce held. Both turn pairs, the firelit interior and the separate shadowed room rated **NEUTRAL**. The shadowed room kept warm corners, the rock-to-floor contacts and a clean sunlit edge at the doorway. The stills cover the sampled moving poses. Continuous flicker remains unverified. [Labelled before and after captures](https://github.com/ThreeNativeHQ/threenative-engine/tree/286c0c3d9228d2a66d1bff0aa8b598955a70feb2).

The unmodified template `render-chain` replay failed the same four assertions in both early packages. The frozen Stress Lab preset has no odometer, SSR, vignette or screen-space AA. With the assertions aligned to that preset, both corrected packages passed the 660-tick replay for AO, SSGI and bloom activation, order and output contribution. The frozen Midway package also passed its 2,011-frame live-clock takeoff with each player. The physical Midway deck timing holdout remains open.

Both Wasm packages built and passed their stamp checks. The package served each pinned threaded module in headed Brave on the RTX 2080, with cross-origin isolation, the eight frozen workload counts and a 1280×720 drawing buffer with 4× MSAA. With the same SSGI preset enabled in separate boot-check copies, the control and candidate reported SSGI output contribution and rendered without GPU or page errors. These boot checks used a virtual X11 display. The physical-display timing pairs remain open. Both Wasm variants exceed the existing 4,456,448-byte cap on this baseline.

| Wasm variant | Control | Candidate | Increase |
| --- | ---: | ---: | ---: |
| Single thread | 4,459,340 bytes | 4,461,034 bytes | 1,694 bytes |
| Threaded | 4,469,522 bytes | 4,471,259 bytes | 1,737 bytes |

Changing the Web link step to `-Oz` brought both variants under the same cap with the normal build, ABI check and stamp validation. The relinked control measured 4,430,321 and 4,440,371 bytes. The candidate measured **4,432,011** and **4,442,104** bytes, leaving 24,437 and 14,344 bytes of room. The final browser pairing will compare that candidate against the guarded Web control.

A fresh browser run put the guarded Web control and Godot 4.7.1 Web through two alternating Stress Lab pairs. Both used headed Brave on HDMI-A-1 with the RTX 2080, the same eight workload counts, a 1280×720 buffer, 4× MSAA and isolated pages. ThreeNative used the threaded module with SHA-256 prefix `d3f909dbaee5`. The Godot export used WebGL 2 and pack and Wasm prefixes `cbece4807aee` and `8701aae64f63`. ThreeNative recorded 163.67 and 152.02 frame starts per second, with p95 intervals of 8.690 and 9.585 ms. Godot recorded 96.25 and 90.65 with p95 intervals of 12.105 and 13.665 ms. All four runs passed the load gate. The control averaged **157.84 frame starts per second / 9.138 ms p95** to Godot’s **93.45 / 12.885 ms**. The packaged PRD-946 candidate comparison is still open.

The first packaged Wasm control ran at 126.74 browser frame starts per second and 11.535 ms p95 with mean foreign load of 4.45. The series exited unsuccessfully after the control and produced no candidate sample. The next series records the output before and after each arm and waits for desktop input to settle before starting.

## Decisions

- 2026-11-30 — Use the exact PRD-945 fixture and historical Unreal row as the reference set. Collect only new ThreeNative controls and candidates for this PRD. Use matched fixed-pose, moving-camera and disocclusion captures, including a dark interior and a bright outdoor pose, for the required independent visual review.
- 2026-11-30 — Next existing item is [PRD-730](../../Unreal/animation/PRD-730-distant-characters-skin-once-and-cost-40-percent-less-cpu.md). First price repeated vertex skinning across the main and shadow passes of the frozen scene. Use its existing 0.5 ms GPU trigger before funding the shared compute path. Skinning and periodic game-thread work have separate timing and scope.
