# PRD-998: The Strata forest loads in under five seconds

Status: PARTIAL. Owner, 2026-12-16: "work also on this loading time ... aim for < 5 second. Use asset
streaming, asset cooking, whatever is available to squeeze this load time." Work rides on PR #937
(branch `perf/strata-loop`), the session's one PR.

## Goal

`GameState.timeToReadyMs` for `?world=forest` is under 5,000 ms: the median of 5 cold-profile runs on
the RTX 2080, real display (x=1920), with the same world, look and walk. The work lands in the engine
(`packages/`) wherever the engine can decide it, so every game loads faster without code of its own.

## Baseline

`q-warmfix-1..5` (real display, `0f842e0302`): `timeToReadyMs` 13.9 to 23.9 s. Timeline of
`q-warmfix-1`: load start 0.39 s, entered 3.44 s, compile settled 4.02 s, framework ready 4.05 s,
ready 15.38 s. So 11.3 s sit in the game's holds (`strata-collar`, `strata-props`, `strata-spawn`),
the held warm-up and the image gate. `TN_STARTUP_OFFSCREEN_BYTES` reports 24 MB awaited, 3.2 MB of it
off screen.

### Phase 1: measure where the held 11 s go

- [x] The engine reports each startup hold's start and settle time and the gap from the last hold to
  the reveal (`TN_STARTUP_HOLDS`), so any game sees which hold costs its load. Unit-tested.
  `StartupReadiness.holdTimings` and the reveal log; red-green `startup-readiness.spec.ts` 41/41.
- [x] Baseline runs with the per-hold report; the PRD names the top costs in ms.
  `holds-1/2`: ready 14.3 and 14.7 s; `strata-spawn` 9.8 and 9.9 s, `strata-props` 6.3 and 6.4 s,
  `strata-collar` 0.35 and 0.39 s, after the last hold 1.45 and 1.5 s. Phase stamps (`phase2-1`, ready
  15.7 s): page load and scene entry 3.25 s; prop assets, surfaces and textures 1.7 s; far forest and
  meadow generation 0.77 s; decode of 431,949 baked records and compile of 70,764 live ones 0.53 s;
  grounding every instance with `preparePose` 3.3 s (5.9 s in `phase-1`); the spawn data, prewarm and
  ground joins after attach about 4 s. Top three: the spawn joins after attach, grounding, page load.

### Phase 2: cut the measured costs in the engine

A main-thread CPU profile of the load (`profile-load.mjs`, unminified build, real display) shows the
main thread busy for about 18 of 19.5 s, so every cut below is CPU time taken off one serial path.

- [x] The prop ground query casts its collider ray only where the drawn ground has no answer
  (`sceneProps.ts`, example and the four starters that carry it). proof: `groundAt` inclusive CPU
  2,027 -> 1,326 ms (`load2` -> `load3` profiles); kit specs 129/129 and preview specs 63/63 pass.
- [x] The collar relief skips its 7x7 cliff scan off talus, where the talus product is 0 anyway
  (`terrain.ts`, example and five starters). proof: a byte comparison of old and new `writeRelief`
  on three synthetic grids with 1,100 talus texels finds 0 different lanes; `writeRelief` inclusive
  CPU 1,483 -> 1,179 ms.
- [ ] Far canopy paint uses direct array writes on unnormalized attributes. Unit proof:
  `far-field-paint.spec.ts` 2/2. The median rose from 12,607 to 12,933 ms. The direct write
  removes the per-corner calls, but this comparison shows no ready-time gain.
- [x] Rigid model height uses world Y projected from packed positions. Unit proof:
  `scale.spec.ts` reproduced per-vertex reads on a rotated child. The scale, animation and
  skinned grounding tests passed 78/78. The median fell from 12,933 to 12,732 ms, with
  overlapping ranges.
- [x] Avoid the terrain mesh ray beyond an upright field. The horizon disables picking.
  Keep the collider and collar queries and use the ray for unsupported transforms.
  Unit proof: `world-surface-sampler.spec.ts` failed before and passed 3/3 after.
  Five cold runs per arm, interleaved: median 12,732 → 12,010 ms (`height` → `field`).
  All ten walks passed. Field GPU p95 was 9.6, 9.9, 9.4, 9.6 and 9.5 ms. Judge NEUTRAL.
- [ ] Pack grounded placements directly in record order. Keep independent pose matrices,
  reuse the decomposition vectors and store the scale ratio once per model. Unit proof:
  the matrix-copy test failed before, then 170 focused terrain and preview tests passed.
  The median moved from 12,010 to 12,000 ms. This 11 ms difference (before rounding) is
  within the run-to-run spread. No independent speedup established.
- [ ] Load a precomputed relief atlas in the preview and starter kits. The numerical checks
  below pass. Cold load, walk and visual comparison against the new control remain open.
- [ ] Hidden world draws. Rejected a gate based on WorldCells draw requests alone. It passed
  123 core checks but the combined run stalled before reveal. The terrain stream also needs
  `beforeRender` to admit its tiles and `warmUnculled` to finish. Removed the gate. The run
  had foreign GPU samples and cannot support a timing claim.
- [x] Cell admission behind the loading cover follows the idle frame time instead of a fixed 16 ms, and
  prop art is requested in `load()`. Proof: Debian, Iris Xe, five cold runs per arm at 20 Mbit/s,
  2026-12-22: holds 6.8 to 3.3 s, `strata-spawn` 16.6 to 11.6 s
  ([PRD-1027](../../../../../docs/PRDs/performance/PRD-1027-three-biggest-frame-and-load-levers.md)).
- [x] Measure the remaining costs of spawn grounding, admission, collar construction and entry.
  proof: the final unminified CPU profile reached ready in 12.116 s on the real display
  with no foreign samples. Inclusive CPU was 1,737 ms for world draws, 1,513 ms creating
  terrain (1,155 ms building collar relief), 1,104 ms updating WorldCells and 1,049 ms
  preparing poses. Framework ready on the median cold run was 3,308 ms. Nested costs overlap.
  Raising covered admission from 8× to 64× did not help (14.6 and 13.5 s vs 13.3 and 14.1 s).

### Cold runs on the RTX 2080

Headed WebGPU, NVIDIA Turing, real display `:0`, x=1920, `?rd=1`, fresh profile per run.
`tn998-<arm>-1..5` in the Strata loop, using `base-1r` and `pack-1rrrr` for the two retried
first runs. Excluded runs with a foreign GPU sample. Each arm includes the previous change.

| Arm | Ready times in ms | Median in ms |
| --- | --- | ---: |
| Control before paint | 12,607 / 12,830 / 12,530 / 13,370 / 12,540 | 12,607 |
| Paint | 13,111 / 14,541 / 12,791 / 12,842 / 12,933 | 12,933 |
| Height | 11,410 / 12,075 / 12,732 / 12,947 / 13,945 | 12,732 |
| Field | 14,212 / 11,278 / 11,949 / 12,824 / 12,010 | 12,010 |
| Pack | 13,001 / 11,794 / 12,000 / 13,011 / 11,693 | 12,000 |

The combined change saved 608 ms before rounding (4.8%). All 25 eligible loop runs passed
with zero pipelines since reveal. Walk GPU p95 was 9.2–13.0 ms across all arms and 9.6, 9.6,
9.8, 9.7, 9.4 ms on the final arm. Each walk had 52–55 GPU samples. Ready is still 7.0 s over
target. On the median pack run (`pack-3`), the framework was ready at 3,308 ms, the spawn hold
lasted 7,966 ms and the gap after it was 1,465 ms. The 4,489 ms prop hold overlaps spawn.

On the handoff profile (`load3`) and the final profile, inclusive CPU went from 881 to 20 ms
for `paint`, 740 to 168 ms for `loadPack`, and 1,326 to 325 ms for `groundAt`. Host conditions
differed, so these profiles locate costs. The interleaved cold runs above measure player wait.

### Checks during Phase 2

- The preview suite passed 302 tests with 3 skipped and 2 failures. The horizon digest differs
  from the golden digest and the skyline fraction was 0.1131 against a limit of 0.1. The baseline
  and candidate builds use the same horizon bytes (`e9ca917f…`). The goldens remain unchanged.
- Visual judge for `base-1r` and `base-2` against `field-1` and `field-2` returned NEUTRAL
  on both reveals and both walks. Dense shade limits the visibility of individual roots.
  A second judge returned NEUTRAL on both pairs for `pack-1rrrr` and `pack-2`.
  Both comparisons used BEFORE and AFTER labels on the frames.

### Relief bake and fallback checks

The preview build and streamed kit bake emit packed RGBA16F rectangles under
`world/<sha256>.relief.bin`. The game checks the versioned field digest, byte length and
asset digest before restoring the padded atlas. The asset resolver uses the game's roots.
This adds 9,547,152 bytes to the forest build. No generated binary is tracked.
The shared Cloudflare catalog upload remains open. Its seeder takes model GLBs with previews
and the publishing token is unavailable here.

- Five independent CUDA processes matched the CPU SHA-256
  `8a6eab93b5c0ae04cdb3bebae3879a397d014fefa492437e2aa8dfb4211883c6`.
  The default compiler path also produced that digest. The earlier prototype took 417.16 ms
  on CPU and 7.455 ms on warm CUDA, 426.36 and 208.717 ms cold, excluding compilation and
  decoding. These are kernel measurements, not a game startup gain.
- On display :0, headed Chromium on NVIDIA Turing reconstructed all 12,305,040 atlas bytes
  exactly. With the asset removed, an initial WebGPU comparison found eight errors over
  0.001 near the 8 m cliff threshold. Subtracting the stored float heights before comparison
  fixed those errors. The final maximum absolute error across 6,152,520 channels was
  0.00048828125, with 52,618 differing binary16 values. No other GPU vendor was tested.
- `relief.spec.ts` covers a stale source, bad bytes, a missing file, wrong accelerator
  output, missing CUDA and a missing WebGPU adapter. A requested CUDA bake fails on error.
  Automatic baking falls back to CPU. The runtime can regenerate on WebGPU or CPU.
- 19/19 focused tests passed, including two deterministic kit bakes with the CUDA tool
  unavailable. Terrain and preview TypeScript checks passed. Rebuilding the workspace Vite
  plugin resolved a missing startup marker after the branch update. The functional loop
  `relnew-check` passed with zero late pipelines, 77 walk samples and 10.1 ms GPU p95.
  Load 56.36 and 22 foreign GPU samples exclude it from timing acceptance. The holds all
  settled, but this does not establish a held-compile overrun at load 108 for PRD-994.
- Grounding still depends on posed geometry, live edits and collider queries. Far vegetation
  consumes sequential random draws conditionally. Impostors already render through the GPU
  and depend on the live materials. These paths and the existing lightmap backend are unchanged.

### Covered terrain and spawn grounding

The preview uses the same ground streaming and placement code as the five starter kits.
Terrain admission now spends up to 16 ms under the opaque layer and returns to 2 ms when
visible. This is the separate tile stream, independent of the WorldCells prop budget.
It keeps every world draw and both unculled warm-up passes.

- With a simulated cost of 0.001 ms per height sample and one visible frame, the test ring
  reached the full 288 m half-width on draw 4 instead of draw 17. The visible frame admitted
  two tiles in both runs. This measures the tile queue in isolation. Prop prewarm can still
  require more frames.
- The shared pose code composes once and writes vertical corrections to the translation.
  The snap and burial test went from three compositions to one. Across 431,949 decoded forest
  records with box geometry and synthetic sloped ground, the old and new paths produced
  identical matrix elements and clearances. Matrix compositions fell from 864,122 to
  431,949. This check excludes live placements and uses test geometry.
- Float32 range validation uses `Math.fround` without allocating a temporary typed array
  per pose. The overflow test still rejects a finite double outside the renderer range.
  The 11 focused suites passed 72 tests. The cold median and visual gate remain open.

The PRD-994 held warm-up timeout reproduced in the real-display forest walk
`pose998-check` at host load 65.79. The held compile timed out at 6,208 ms with 36
pipelines pending. All startup holds settled, the walk passed with zero pipelines
created after reveal and GPU p95 was 14.0 ms over 69 samples. This verifies timeout
recovery under contention. It does not qualify for the load-under-16 comparison.

## Acceptance criteria

- [ ] Median `timeToReadyMs` under 5,000 ms over 5 cold-profile real-display runs; every loop walk
  passes; the walk GPU p95 holds PRD-994's result; a fresh visual judge returns NEUTRAL on the
  reveal and walk frames.
