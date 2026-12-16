# PRD-994 — Ultra Water for ThreeNative

**Status:** Complete
**Priority:** P2 — Editable coastal rendering with a measured frame budget.

## Context
[Ultra Water](https://github.com/IanCadle/Ultra-Water/tree/30ea65ecb0a66b137aa200d099965634bdd84d51) uses WebGL2. ThreeNative already owns a spectral transform, persistent foam, mirrors, wakes and delayed buoyancy. Keep one simulation. This is a port from IanCadle, independent of Unreal.

## Integration ledger
The realistic-ocean installer ships createUltraWater in editable game source. Use the same scene, compute scheduling, surface and disposal contract. Compare at equal pixels, waves, camera and light against createRealisticOcean. Keep the original API unchanged.

#### Phase 1 — Coastal surface
- [x] Offer configurable travelling breakers and water optics. proof: realistic-ocean graph and installation tests, 129 focused tests passed across 14 files.
- [x] Verify a moving surface on the GPU. proof: headed WebGPU isolated playtest on NVIDIA Turing, 2 runs, frames 60 and 105.
#### Phase 2 — Fidelity and cost
- [x] Improve perceived depth and surf detail. proof: independent same-pose visual review rated both frames IMPROVEMENT for each of Ultra Water, Realistic Ocean, Sailing, Clearwater and the coastal ocean in its starter and Strata palettes. Clearwater passed after correcting its receiver footprint.
- [x] Hold median frame time at equal pixels. proof: repeated paired GPU-complete timings in the table below.
#### Phase 3 — Remaining donor systems
- [x] Verify underwater transitions, spray and refracted caustics. proof: private NVIDIA WebGPU playtest, 9,000 spray instances, five camera views, runtime rust/tropical switch and 300-frame recording. Independent review rated all 18 updated image pairs IMPROVEMENT, including the Clearwater grid and Ultra Water caustic corrections. Foam remains thicker than the reference. The under-surface flag failed a dive test before the live getter fix and now passes.
- [x] Exercise the new path on desktop native. proof: native ocean conformance. Browser and Linux desktop passed the realistic-ocean row both unmodified and with a temporary tropical shore fixture.

#### Phase 4 — Opt-in interaction
- [x] Connect the existing RippleField and FluidForce3D to the ocean. proof: 220 focused tests in 17 files, including a moving 500 kg Rapier crate settling half submerged, drag and lift switches, displacement decay and Clearwater level changes. Focused TypeScript passed. Sailing constructed both material paths with physics on and off using the owned browser engine.
- [x] Verify impact spray, trailing foam and the disabled path. proof: independent WebGPU judge rated frames 40 and 60 IMPROVEMENT in both runs against one-way coupling. The realistic-ocean patch passed browser and Linux desktop conformance, pixel mismatch 0.073%. The Rapier buoy was exercised in Chromium. Desktop conformance uses a scripted impulse.

#### Phase 5 — Inland water
- [x] Adapt Sierra Water’s wind bands, scattering and polarizer to the shared ocean. proof: 49 focused tests passed, including slope calibration, current changes without phase jumps, opt-in foam and MIT notice installation. Shared ocean and a temporary Sierra variant with active impulses passed the realistic-ocean execution row on browser WebGPU and Linux desktop.
- [x] Compare the lake at water level, over gravel and facing the reflections. proof: independent judge rated all six matched frames IMPROVEMENT across two runs, with slight clipping in the sun glint. PR #934 includes the motion clip, comparisons, sunset and active current.
- [x] Measure overhead with and without interaction. proof: NVIDIA RTX 2080 browser WebGPU, 1280 × 720, 4× MSAA, identical 0.141 m significant height, whitecaps and mirror off. After 100 warm-up frames per arm, ten alternating 100-frame batches with GPU completion every ten frames gave median batch means of 6.28 ms/frame Ultra, 6.21 Sierra and 6.31 Sierra with current, physics and repeated impulses. Throughput was comparable on this adapter. Sailing’s separate SwiftShader float scenario timed out locally once and passed on unchanged source on retry.

## Acceptance criteria
- [x] Share one coastal renderer across the starter, Strata and the legacy cell loader. proof: 140 focused tests passed, including independent uniforms, shared wave state, typed and ordinary height arrays and optional diagnostic output. The identity check failed before consolidation.
- [x] Replace the broad foam patches while preserving both palettes. proof: independent reviewer rated both camera angles in both runs of each palette IMPROVEMENT, eight comparisons total. A 108-frame WebGPU sequence shows the advancing and receding crest. The strip of shallow water nearest dry sand still looks smooth in close views.
- [x] Compare GPU-complete frame time with the previous implementation. proof: ten alternating 300-frame pairs against ba2f89c823 on a 1280 × 720, 4× MSAA offscreen target on RTX 2080. Median 1.303 → 1.296 ms, six wins. Treat as a tie. The rows below record the earlier optimization against the original baseline.

## Measurements

**Physics off.** The previous PR head `1b549b1989` and the new default returned identical PNGs at frames 300 and 1300. Chromium WebGPU, NVIDIA Turing, 960 × 540 beach, 100 warmup frames per page, 12 alternating pairs of 100 frames with queue completion every ten frames. Median batch time per frame was 3.570 ms before and 3.459 ms after. Timing varied with desktop load. This checks the default only. Enabled physics adds a local grid, texture updates and per-hull work.

The [PR](https://github.com/ThreeNativeHQ/threenative-engine/pull/934) includes the video and all five water implementations. The preview imports the installed factory. The MIT donor's shoreMap solver runs on the CPU. Its two wave trains, foam bake and refracted area ratios are adapted for ThreeNative's spectral cascades and WebGPU. This excludes the WebGL post stack and demo island.

**Reference comparison.** Same RTX 2080, Chromium, ANGLE Vulkan for upstream WebGL2, native WebGPU for our beach, 1280 × 720, 4× MSAA. Six alternating 300-frame runs after 20 warmup frames, 5 ms simulation step, GPU completion at end. Median donor Breakers 2.300 ms and ThreeNative beach 2.282 ms, three wins each. Treat as a tie. Camera, geometry and feature sets differ. This does not prove identical cost across devices.

**Engine comparison.** Fixed 60 Hz simulation, isolated beach, directional sun, hemisphere and sloped bed. Planar mirrors off, Sailing uses a constant mirror sample. Includes FFT and drawing. GPU queue drained every five frames, alternating AB/BA, medians in ms against 45b29d9b01. Ultra Water and Clearwater used ten batches of 300 frames to a 1280 × 720 multisampled offscreen target. Other rows used eight batches of 180 frames at the same resolution on canvas.

| Surface | Before | After | Faster batches |
| --- | ---: | ---: | ---: |
| Ultra Water | 1.061 | 1.024 | 9/10 |
| Realistic Ocean | 1.687 | 1.597 | 6/8 |
| Sailing | 1.071 | 0.827 | 8/8 |
| Coastal, starter palette before consolidation | 1.843 | 1.429 | 7/8 |
| Coastal, Strata palette before consolidation | 1.974 | 1.526 | 8/8 |
| Clearwater | 1.232 | 1.126 | 8/10 |

The full beach with spray, denser geometry, underwater mode and refracted light cost 1.822 ms offscreen against 1.138 ms for the original plain Realistic Ocean in that scene. These features are opt-in. An earlier virtual-display canvas run was slower (Ultra 7.396 to 7.952 ms before the final mesh and foam optimizations, Clearwater 6.421 to 7.558 ms) with batches as high as 32 ms. The offscreen tests exclude presentation. No mobile or whole-game performance claim.
