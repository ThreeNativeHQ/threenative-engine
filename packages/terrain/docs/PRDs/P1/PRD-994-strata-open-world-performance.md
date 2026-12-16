# PRD-994 — Strata open-world performance

**Status:** In progress · P1 · Owner João

Use the native Strata forest walk at 1280×720. Track render p50 and p95 in ms on a virtual display, targeting p95 within 16.7 ms. Keep the camera, content, input, quality, playtest and meters fixed. Run `pnpm dashboard` and open [Strata](http://127.0.0.1:4751/strata).

### Phase 1 — Tracking
- [x] Show run history, missing data and decisions in the KPI hub. proof: 32 dashboard tests passed, one skipped. Chromium opened the pending tab.

### Phase 2 — Baseline
- [x] Measure the browser control separately. proof: 54.56 m walk passed. Three wall-clock loops passed, GPU p50 spread 8.00 ms. See the [runtime record](../../../../../docs/verification/runtime-perf-state.md).

- [ ] Pass walk.playtest.json including 50 m of travel. Verify hardware and steady windows. Measure three identical runs and use the range of medians for noise. proof: blocked at present 775 on the RTX 2080. The first validation error bound 17 fragment textures against a limit of 16. The host subsequently reported VK_ERROR_DEVICE_LOST. Repeat with a freshly built host after resolving validation.

### Phase 3 — Attribution and comparison
- [ ] Profile the dominant term. Change one engine mechanism, compare five interleaved pairs, require four wins beyond noise and no p95 regression. Verify visuals and the stream holdout before keeping a change. proof: performance loop ledger

## Acceptance criteria
- [x] Publish the measured verdict or a specific blocker in the dashboard. Keep failed samples out of the baseline. proof: live Strata tab reports the Vulkan device loss separately from the browser probes.

## Replay

Use Node 24 and the built core, terrain and playtest packages. From `examples/strata-terrain-preview`, run `pnpm build:desktop` to stage the assets. Test the native build with the repository host and `playtests/walk.playtest.json`. Do not count startup or a device loss as a frame measurement.

The separate browser probe uses the unchanged `loop.playtest.json`. Run in the same example directory. The dashboard reads each completed report on refresh. Keep the generated campaign record and raw directory together under the checkout serving the dashboard.

```sh
pnpm exec vite build --outDir dist/web994
out=../../artifacts/native-performance-loop/strata
mkdir -p "$out/raw"
if [ ! -e "$out/results.json" ]; then
  printf '{"schemaVersion":1,"status":"pending","updated":"%s","next":"Verify native walk","runs":[]}\n' "$(date -u +%FT%TZ)" > "$out/results.json"
fi
node ../../packages/playtest/dist/runner/cli.js playtests/loop.playtest.json \
  --url http://127.0.0.1:5197/ \
  --server-command 'pnpm exec vite preview --outDir dist/web994 --host 127.0.0.1 --port 5197 --strictPort' \
  --browser-recipe webgpu --headed --live-clock --artifacts "$out/raw/loop-$(date +%s)"
```

The browser view selects NVIDIA Turing at 1280 × 720. It reports nearest-rank GPU times from individual readings resolved after the reveal label through the walk label, excluding compilation and multi-sample windows. These timestamps can lag rendering. The screenshot interval can include idle frames. The columns use independent percentiles and do not add up to the total. The virtual display gives no presented FPS claim.
