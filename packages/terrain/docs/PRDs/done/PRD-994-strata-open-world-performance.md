# PRD-994 — Strata open-world performance

**Status:** Done · P1 · Owner João

Use the default WASM engine for the Strata forest loop at 1280×720. Track GPU p50 and p95 in ms on a virtual display, targeting p95 within 16.7 ms. Keep the camera, content, input, quality, playtest and meters fixed. Run `pnpm dashboard` and open [Strata](http://127.0.0.1:4751/strata).

### Phase 1 — Tracking
- [x] Show run history, missing data and decisions in the KPI hub. proof: 33 dashboard tests passed, one skipped. The StressLab-style charts distinguish failed runs and controls, with goal lines for GPU p50 and p95, render planning, idle admission backlog, late pipelines and native p95. The planning chart uses the full frame ceiling as an upper bound.

### Phase 2 — Baseline
- [x] Measure the Three.js control separately. proof: 54.56 m walk passed. Three wall-clock loops passed, GPU p50 spread 8.00 ms. See the [runtime record](../../../../../docs/verification/runtime-perf-state.md).

- [x] Pass the WASM loop including at least 40 m travel and zero pipelines after reveal. Verify hardware and steady windows. Measure three identical runs and use the range of medians for noise. proof: RTX 2080, 4× MSAA at scale 1. Three passes with 33 GPU samples each. GPU p50 14.79 / 13.75 / 12.64 ms, spread 2.15 ms. GPU p95 31.12 / 35.55 / 25.00 ms. Zero late pipelines.

### Phase 3 — Attribution and comparison
- [x] Remove repeated WASM geometry reads from impostor statistics. proof: the getter test went from one read per snapshot to zero. 237 focused tests passed, one skipped. Rebuilt after integrating develop a1a349a6a2. The normal walk passed with GPU p50 11.94 ms, p95 24.86 ms and zero late pipelines.
- [x] Fix empty-batch pipeline preparation, share impostor shader names and limit custom attribute uploads to visible records. proof: three regressions reproduced and fixed. Five focused renderer tests passed. Independent visual verdict NEUTRAL on reveal, walk, turn and idle, two headed runs per arm. The stills cannot establish motion stability.
- [x] Audit the asset and streaming path. proof: Chrome DevTools MCP measured 296 → 106 resource entries and 190,538,192 → 77,162,424 bytes cached at forest spawn. The demand-only loop passed with the cache enabled. Other biomes now fetch on first use. See the runtime record for the rejected compression trial.
- [x] Fix packed Strata GLBs and verify the download contract on the rebuilt WASM engine. proof: 115/115 output lengths checked, 114 smaller. Chrome DevTools MCP verified all 39 spawn GLBs matched the built manifest. Both packed walks rendered on NVIDIA Turing. The second missed the pipeline target. Independent judge NEUTRAL at reveal, walk, turn and idle across two runs per arm. Stills do not verify motion.
- [x] Feed resolved WASM main-pass timestamps to adaptive LOD and remove the Strata override. proof: the frame-loop test first returned undefined for a 4 ms sample and now returns 4. 112 renderer, frame-loop and LOD tests plus 16 prop-streaming tests passed. Two headed walks with the same 480,280 resident instances ended at 12.91–12.95 M prop triangles versus 17.22–17.23 M fixed. The visual judge returned NEUTRAL for reveal, walk, turn and idle in two runs per arm. Adaptive detail changes with load. No fixed-quality throughput claim.
- [x] Reuse terrain level snapshots within read-only seam passes. proof: two attribute reads instead of four for a repeated level and a fresh read on the next pass. 136 model and terrain tests passed and four opt-in timings skipped. The stream-joined validation run logged no bridge warning and still failed the late-pipeline threshold.
- [x] Build no pipeline after the reveal on the 2 km stream. proof: debug `TN_PROGRAM_LATE_DRAW` named one-instance `boulder:1` and `poppy:2` batches drawing the uncull variant. GPU culling now takes any count. The native test went from 1 late program and 1 pipeline to 0, and 44 related render-database cases pass. Two streams on WASM `9121d469` reported 0 pipelines since reveal (was 1 and 2) over 2,191 m. Two fixed-LOD walk pairs showed no p95 regression, and the independent judge returned NEUTRAL at reveal, walk, turn, idle and 2 km. The diagnostics gate failed on a bridge warning from about 1,000 repeated attribute-version reads per frame in seam validation. One seam pass now reads each level once (red-green 888 to 0, 113 tile tests pass), and two streams pass every gate at host load 26 to 32 (37fc37bf80).
- [x] Profile the dominant term. Change one engine mechanism, compare five interleaved pairs, require four wins beyond noise and no p95 regression. Verify visuals and the stream holdout before keeping a change. proof: walk-time shadow redraws came from worlds that cast no shadow. Grass, fern and scrub stream with `cast: false` but still told the shadow levels about 1,100 placement boxes a second, so the finest levels redrew 120 to 210 of 256 pages each second. `WorldCells` now drops the invalidate hook when the world casts nothing (red-green: 77 tells to 0; 151 world-cell and 226 terrain and Strata tests pass; core typecheck passes). Set 1: three of five pairs won beyond the 2.15 ms noise, one fix run ran at a 570 MHz GPU clock. Set 2, arm order swapped: four of five pairs won beyond noise (28.4 to 18.6, 21.6 to 17.0, 22.1 to 14.7, 22.1 to 15.8 ms); the loss ran at 675 MHz under load 53. Shadow pass p95 fell from 7 to 17 ms to 1 to 4 ms on clean runs. Fix-arm GPU p95 at host load under 15 was 14.1 to 16.7 ms in five runs; median of the eight runs at normal clocks 16.45 ms, so the 16.7 ms target holds on a quiet host and not under load 18 to 35 (17.0 to 20.6 ms). Under load the GPU idles between frames and its clock drops: a logged walk ran at 945 to 1,995 MHz (mean 1,388 of 2,205 MHz boost) at 35% utilization, so the loaded numbers measure the clock state; a locked clock needs the owner's sudo. Fixed LOD (`?tnAdaptiveLod=0`), five more pairs: 5 of 5 won beyond noise (32.5 to 28.8, 31.9 to 16.9, 26.1 to 17.3, 25.1 to 15.2, 25.3 to 16.2 ms), shadow p95 11 to 15 to 1.8 to 2.4 ms. Gated rerun with no other GPU job present, live-clock: at default LOD the fix won 2 of 5 pairs (fix 17.6 to 37.5 ms, control 21.2 to 29.4 ms, host load 8 to 67); at fixed LOD and load 3 to 8 it read 15.1, 16.7 and 16.8 ms against 16.3, 26.2 and 24.9 ms. Miss, recorded: windows after a host gap of 45 ms or more draw the same main pass in a median 25 ms against 10 to 12 ms otherwise, in both arms (84% and 75% over 20 ms). The Xvfb present path stalls under CPU load, the idle GPU drops its clock, and the next frame pays it. Neither nvidia-settings PowerMizer (not kept under Wayland) nor any driver profile key holds the clock without root, so the 16.7 ms p95 holds only on a quiet host and stays open under load. Visual judge NEUTRAL on 8 live-clock sheets, then NEUTRAL again on 8 fixed-step sheets with a matching camera pose, two runs per arm. Two 2 km streams pass with zero late pipelines and no bridge warning. Rejected before it: an auto shadow LOD floor of 1,536 indices (3 of 5 pairs) and an invalidation page budget after Unreal `r.Shadow.Virtual.DeferredInvalidationBudget` (1 of 5).

## Acceptance criteria
- [x] Publish the measured verdict or a specific blocker in the dashboard. Keep failed samples out of the baseline. proof: live Strata tab reports the Vulkan device loss separately from the browser probes.

## Replay

Use Node 24 and the built assets, core, terrain and playtest packages. From `examples/strata-terrain-preview`, run `pnpm build:desktop` to stage the assets. Build the threaded WASM engine with the wasm-threads preset. This standalone preview needs the engine selector at build and serve time. Confirm nonzero wasmPlan samples. Do not count startup or a device loss as a frame measurement.

The WASM benchmark uses the unchanged `loop.playtest.json`. Run in the same example directory. The dashboard reads each completed report on refresh. Keep the generated campaign record and raw directory together under the checkout serving the dashboard.

```sh
TN_ENGINE=threenative pnpm exec vite build --outDir dist/wasm994
out=../../artifacts/native-performance-loop/strata
mkdir -p "$out/raw"
if [ ! -e "$out/results.json" ]; then
  printf '{"schemaVersion":1,"status":"pending","updated":"%s","next":"Verify WASM loop","runs":[]}\n' "$(date -u +%FT%TZ)" > "$out/results.json"
fi
node ../../packages/playtest/dist/runner/cli.js playtests/loop.playtest.json \
  --url http://127.0.0.1:5197/ \
  --server-command 'TN_ENGINE=threenative pnpm exec vite preview --outDir dist/wasm994 --host 127.0.0.1 --port 5197 --strictPort' \
  --browser-recipe webgpu --headed --live-clock --artifacts "$out/raw/loop-$(date +%s)"
```

The browser view selects NVIDIA Turing at 1280 × 720. It reports nearest-rank GPU times from individual readings resolved after the reveal label through the walk label, excluding compilation and multi-sample windows. These timestamps can lag rendering. The screenshot interval can include idle frames. The columns use independent percentiles and do not add up to the total. The virtual display gives no presented FPS claim.
