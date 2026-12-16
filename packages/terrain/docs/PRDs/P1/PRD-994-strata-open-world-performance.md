# PRD-994 — Strata open-world performance

**Status:** In progress · P1 · Owner João

Use the native Strata forest walk at 1280×720. Track render p50 and p95 in ms on a virtual display, targeting p95 within 16.7 ms. Keep the camera, content, input, quality, playtest and meters fixed. Run `pnpm dashboard` and open [Strata](http://127.0.0.1:4751/strata).

### Phase 1 — Tracking
- [x] Show run history, missing data and decisions in the KPI hub. proof: 31 dashboard tests passed, one skipped. Chromium opened the pending tab.

### Phase 2 — Baseline
- [ ] Pass walk.playtest.json including 50 m of travel. Verify hardware and steady windows. Measure three identical runs and use the range of medians for noise. proof: native walk reports

### Phase 3 — Attribution and comparison
- [ ] Profile the dominant term. Change one engine mechanism, compare five interleaved pairs, require four wins beyond noise and no p95 regression. Verify visuals and the stream holdout before keeping a change. proof: performance loop ledger

## Acceptance criteria
- [ ] Publish the measured verdict or a specific blocker in the dashboard. Keep failed samples out of the baseline. proof: live Strata tab
