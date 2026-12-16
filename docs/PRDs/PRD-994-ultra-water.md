# PRD-994 — Ultra Water for ThreeNative

**Status:** In progress
**Priority:** P2 — Editable coastal rendering with a measured frame budget.

## Context
[Ultra Water](https://github.com/IanCadle/Ultra-Water/tree/30ea65ecb0a66b137aa200d099965634bdd84d51) uses WebGL2. ThreeNative already owns a spectral transform, persistent foam, mirrors, wakes and delayed buoyancy. Keep one simulation. This is a port from IanCadle, independent of Unreal.

## Integration ledger
The realistic-ocean installer ships createUltraWater in editable game source. Use the same scene, compute scheduling, surface and disposal contract. Compare at equal pixels, waves, camera and light against createRealisticOcean. Keep the original API unchanged.

#### Phase 1 — Coastal surface
- [x] Offer configurable travelling breakers and water optics. proof: realistic-ocean graph and installation tests, 126 focused tests passed across 14 files.
- [x] Verify a moving surface on the GPU. proof: headed WebGPU isolated playtest on NVIDIA Turing, 2 runs, frames 60 and 105.
#### Phase 2 — Fidelity and cost
- [x] Improve perceived depth and surf detail. proof: independent same-pose visual review rated both frames IMPROVEMENT for each of Ultra Water, Realistic Ocean, Sailing, Clearwater, Coastal and Strata. Clearwater passed after correcting its receiver footprint.
- [x] Hold median frame time at equal pixels. proof: repeated paired GPU-complete timings in the table below.
#### Phase 3 — Remaining donor systems
- [ ] Verify underwater transitions, spray and refracted caustics. proof: above/below-water playtest.
- [x] Exercise the new path on desktop native. proof: native ocean conformance. Browser and Linux desktop passed the realistic-ocean row both unmodified and with a temporary tropical shore fixture.

## Measurements

Headed Chromium, RTX 2080, 1280 × 720, MSAA, fixed 60 Hz simulation. Isolated beach with a
directional sun, hemisphere and sloped bed. Planar mirrors off, Sailing uses a constant mirror
sample. Timings include FFT and drawing, GPU queue drained every five frames. Alternating AB/BA
order, eight batches of 180 frames per arm (Clearwater ten of 300), medians in ms. Baseline
45b29d9b01, Ultra Water compared with the original ThreeNative Realistic Ocean. The upstream WebGL2
demo, mobile hardware and whole-game frame rates are outside this measurement.

| Surface | Before | After | Faster batches |
| --- | ---: | ---: | ---: |
| Ultra Water | 1.454 | 1.311 | 6/8 |
| Realistic Ocean | 1.687 | 1.597 | 6/8 |
| Sailing | 1.071 | 0.827 | 8/8 |
| Coastal | 1.843 | 1.429 | 7/8 |
| Strata | 1.974 | 1.526 | 8/8 |
| Clearwater | 1.457 | 1.416 | 5/10 |

Clearwater is within noise. The first Ultra Water and Realistic Ocean revisions regressed, prompting
a change to wrap periodic grid coordinates before bilinear sampling. These are local results,
not a hardware-independent performance guarantee.
