# PRD-945 — Stress Lab wins against Godot on desktop and web

**Status:** PARTIAL — ThreeNative Wasm beats Godot Web on both acceptance metrics. Godot still leads the native comparison.
**Priority:** P1 — the current rows mix desktop and browser runtimes and cannot establish either requested win.
**Complexity:** 4 (medium)
**Owner:** João · 2026-11-29
**Depends on:** PRD-770, PRD-944

## Workload and evidence

Use the sandbox Stress Lab `real` scene on João's RTX 2080 desktop. Pin both executables or bundles, the orbit, the preset counts, and 1280×720 at native scale. Use the shared quiet-host gate and two valid repetitions per arm. Keep refresh/pacing, warmup, observation duration, and percentile reduction consistent within each comparison. Report CPU, GPU and presented frame tails and main/shadow work where measured. The historical Unreal rows remain references.

For desktop, Godot 4.7.1 uses Vulkan Forward+ and four sun cascades. PRD-944 row #414 averages 192.160 fps and 6.845 ms presented p95. ThreeNative 0.3.29 desktop runs the real preset on the RTX 2080 with immediate presentation, 1280×720 at scale 1 and 4× MSAA. The first two gated runs used 60 seconds of warmup followed by six complete frame-budget windows over 30 seconds. Both passed the foreign-load check.

| ThreeNative desktop | Frames | FPS | Presented p95 | CPU p95 | GPU p95 | Foreign load mean / peak |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Run 1 | 4,629 | 154.685 | 9.665 ms | 6.990 ms | 5.620 ms | 2.85 / 4.19 |
| Run 2 | 4,655 | 156.745 | 9.500 ms | 6.760 ms | 5.635 ms | 1.25 / 1.83 |
| Mean | | 155.715 | 9.583 ms | 6.875 ms | 5.628 ms | |

These runs used the original high tier. It activates SSR, local exposure, vignette and SMAA on top of 4× MSAA. The Godot desktop reference uses 4× MSAA, ambient occlusion, screen-space indirect lighting, glow and automatic exposure. The common-preset run disables the four extra effects. The first gated run reached 172.265 fps, 8.885 ms presented p95, 6.130 ms CPU p95 and 4.730 ms GPU p95 across 5,162 draws. Foreign load was 1.43 mean and 1.99 peak. Godot remains ahead of this candidate. Disabling the native render thread on the same package reduced throughput to 161.030 fps and raised presented p95 to 8.965 ms (foreign load 1.48 mean / 2.34 peak). Keep the render thread enabled. Freezing stationary scenery transforms reached 170.425 fps with 9.200 ms presented p95. Turning off the depth prepass reached 172.420 fps with 9.045 ms presented p95. The common preset retains both original behaviors. Native main and shadow work counts remain unavailable through the steady-state meter. The fixture’s report throws when that counter is unavailable, although the frame-budget windows continue.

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

- [ ] The released ThreeNative native player runs the Stress Lab real preset at the matched resolution and workload. proof: `pnpm build:desktop`, the RTX 2080 startup log and a reviewed frame with scene counts.
- [ ] Godot native and ThreeNative native have matched steady-state baselines. proof: two valid rows per arm with build identity, host-load record, and timing windows.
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
