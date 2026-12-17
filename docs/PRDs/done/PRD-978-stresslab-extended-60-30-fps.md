# PRD-978 — StressLab Extended at 60 FPS on RTX 2080 and 30 FPS on Iris Xe

**Status:** CLOSED by the owner on 2026-12-16, targets not met — AC-5 ticked; AC-1 to AC-4 and AC-6 to AC-8 stay open with their measured results beside them. RTX frame attribution and Iris A/A noise are recorded.
**Priority:** P1 — Extended misses both throughput targets and the RTX frame-time budget.
**Complexity:** 6 (MEDIUM)
**Owner:** João · 2026-12-12
**Depends on:** [PRD-977](../done/PRD-977-stresslab-extended-frame-budget.md) (done: the fair comparison harness and the first frame-cost cuts)

These targets moved here unmet from PRD-977 on 2026-12-12. PRD-977 shipped the measurement
harness and the first cuts. Use the Context numbers for sizing only.

## Context

The goal is sustained browser performance at fixed quality on the owned Wasm engine.
The cuts shipped in PRD-977 are the starting point for the next measurements.
They do not satisfy these criteria.

| Observation | What it tells us |
| --- | --- |
| [Ledger](../../stress-loop/ledger.json) #415, engine 708c85a34e, sandbox f2a76a0 | RTX 2080 drew 52.00 and 49.09 FPS. Mean frame-start p95 was 31.415 ms. Background work was present even with peak load 10.16. Use these numbers for sizing only. |
| RTX medians averaged across those runs | CPU frame 17.895 ms, render 12.295 ms, update 4.795 ms, GPU 6.105 ms. Start with CPU submission. Stage percentiles do not add up to frame percentiles. |
| Same scene on Iris Xe, draw-sort trial | 20.53 → 20.46 FPS, about 47 ms GPU and 21 ms in shadows. No demonstrated gain. Check thermal throttling and GPU bandwidth before choosing a fix. |
| PRD-977 headless A/B on RTX 2080, 2026-12-12, eight runs | PRD-977's head matched develop within noise: CPU frame p50 15.45 ms, render 11.16 ms, GPU 5.81 ms. Shadow triangles fell 6.8% while uploads rose 13.7% (1814 KB per frame) from per-spotlight instance rows. Caching those rows for static lamps and casters is a candidate lever. Headless paces near 60 Hz, so FPS needs the real display. |

The RTX run submitted 15.805 million shadow triangles versus 2.29 million main triangles.
That ratio warrants profiling. It cannot establish how much work is avoidable.
PRD-945 owns cross-engine comparisons. Reuse PRD-771 attribution and PRD-773 caster work
where available. This plan measures the full Extended scene against itself.

## Solution

Complexity: 6 → MEDIUM. Estimate 6–10 implementation files (2), cache invalidation and
frame scheduling (2), separate sandbox build (2). Risk override is none.

### Validation scene and comparison

Build production A from the integrated starting revision and B from the candidate. Serve
separate static roots on ports 4173 and 4174. Use identical sandbox source, assets, browser,
driver and power mode within each machine. Log both engine revisions, sandbox revision,
served JS and Wasm fingerprints and adapter.info. Verify which build each URL actually
served. Run these commands on each host independently.

```sh
A='threenative-wasm=http://127.0.0.1:4173/main.html?stress&systems&extended&uncapped'
B='threenative-wasm=http://127.0.0.1:4174/main.html?stress&systems&extended&uncapped'
pnpm stress:loop fair "$A" "$B" --passes uncapped --settle 75 --no-record --tag extended-abba
pnpm stress:loop fair "$B" "$A" --passes uncapped --settle 75 --no-record --tag extended-baab
```

1. Replay the default orbit from a fresh page without manual input. Pin real, load 1,
   high tier, virtual shadows, 1280×720, DPR and resolution scale 1. Require all 21 layers
   and every count in row #415. Discard the first two report windows and require at least
   ten complete five-second windows after warmup. Keep adaptive runs separate.
2. Before changing code, repeat with two identical baseline builds to quantify noise.
   Preserve the existing quiet and void limits. Sample unrelated CPU/GPU use and thermal
   throttling throughout each run. Reject missing telemetry, competing benchmarks, throttled
   runs and mismatched workloads. Repeat the entire affected block in order. Keep rejection
   reasons. Require distinct served builds for A/B and equal fingerprints for A/A.
3. Pair adjacent A and B runs in each block. Report individual values and median paired
   percentage change. For each metric and host, set noise to the greater of 3% and twice
   the largest relative deviation from the baseline median in A/A. Require improvement
   in both orders and a median gain above noise. Apply absolute budgets to **each** valid
   candidate run. Use drawn FPS and uncapped browser frame-start intervals from
   `presentedFromStarts`, distinct from CPU time and physical display presentation.
4. Repeat with `&load=0.1` for bookkeeping overhead and `&max` for high churn and
   fallback cost. Charge cache construction, invalidation, allocations and uploads.
   Reject regressions beyond measured noise in control throughput, CPU/GPU p95, frame
   p99 or peak memory (JS heap, Wasm heap and tracked GPU resources). Apply those tail
   and memory guards to Extended too. Inspect worst frames and reject sustained growth.
5. Add a deterministic diagnostic replay under sandbox `stress-lab/playtests/` only for
   gaps in the orbit. Exercise moving and newly revealed casters, animated characters,
   unrelated spawns and camera return. Record fixed-tick transforms, hit identities and
   contact outcomes. Keep added probes outside the timed baseline.

## Integration Ledger

| Capability | Consumer and entry point | Change and proof |
| --- | --- | --- |
| Matched measurements | Sandbox `stress-lab/src/scenes/Stress.ts:235` → `stressReport.ts` → `scripts/stress-fair.mjs` | Extend the existing fair comparison to reject incomplete pairs before pooling. Shipped in PRD-977. AC-1 |
| CPU and pacing | `packages/core/src/loop.ts:519` → `packages/three-native/src/browser-wasm-runtime.ts` → `packages/runtime-native/src/engine/wasm/web_host.cpp` | Remove measured repeated work from the existing frame path. AC-2, AC-3, AC-5, AC-6, AC-7 |
| GPU and shadows | Same frame → `renderer/render_database.cpp` → `renderer/shadows/virtual/caster_plan.h` under the native engine | Reduce redundant submissions and transfers while retaining conservative fallback. AC-4, AC-8 |

## Non-Goals

- No reduced density, shadow quality, resolution, simulation frequency, skipped work or benchmark-specific renderer.
- No native desktop, mobile or competitive-engine FPS claim. No new renderer or Unreal feature port.

## Execution Phases

#### Phase 0: Establish repeatable measurements

**Status:** NOT STARTED

PRD-977 shipped the fair comparison, the host probe and the memory sampler. Its Phase 0
notes record the measurement setup and every rejected run. No throughput result qualified.

Add `--qualify aa` to both baseline commands above, with unique tags per block.
Read saved runs without measuring again using
`pnpm stress:loop fair "$A" "$B" --compare aa-abba,aa-baab` with the actual tags.
Append the two A/B tags in the same order to report individual adjacent pairs,
per-order gains, median changes and per-run timing budgets. Keep the URL order A, B
for this read. Use the same `--out` directory as the measurements.

For the separate memory guard, repeat each matched block with `--memory` and unique
tags. Compare those tags separately. The runner samples JS and Wasm heap sizes
every second, tracks live WebGPU buffer bytes and counts texture samples across
mips, layers and multisampling. Texture samples measure storage dimensions, not
physical VRAM bytes. Inspect the individual time series for growth. Instrumented
runs report only memory comparisons. A headed WebGPU resource check on display
`:99` (`nvidia / turing`) saw 4,096 buffer bytes and 2,560 texture samples, then zero
after destruction. Wasm grew from 65,536 to 131,072 bytes. 67 focused tests passed.
Full scene memory and timing guards remain open. A 20-minute Iris quiet wait with
`--condition 45` timed out before opening the scene while `oha` was active.

- [ ] AC-1 [local, benchmark agent] Establish separate reproducible A/A baselines and noise margins on RTX 2080 and Iris Xe. proof: `pnpm stress:loop fair` using the two orders above on each host.
  Iris Xe done 2026-12-16: base `ded8c7a220` (served twice, JS/Wasm build `2b229fe3d980`), `--qualify aa --condition 45 --host-warmup 30 --settle 75`, tags `iris-aa3-abba`, `iris-aa3-baab`, 8 valid runs on `intel / gen-12lp`, load peak 3.77. Centers and noise: FPS 21.6 (3%), CPU frame p50 8.27 ms (3.75%), frame p95 23.03 ms (3%), frame p99 27.42 ms (9.96%), GPU p50 44.58 ms (3%), GPU p95 46.20 ms (3.05%), presented p95 23.91 ms (4.12%), presented p99 28.33 ms (10.24%). RTX open: on 2026-12-16 no RTX run started. The desktop quiet hold failed for 60 minutes, then a second wait of about 3 hours never held (load 11 to 56 from the CI runner pool and other lanes, 2 to 9 unrelated busy cores, CPU 90 °C thermal rejections). The owner closed PRD-978 on 2026-12-16 and the wait was stopped.

#### Phase 1: Reduce the cost of a complete frame

**Status:** NOT STARTED

Profile the slowest 5% alongside ordinary frames. Correlate bridge calls, traversal,
draw preparation, uploaded bytes and fixed steps with CPU time. Separate simulation
catch-up from submission stalls. Keep fixed-step timing, input order and interpolation.
On Iris, split sun, spot, main and other GPU work before testing narrower caster lists,
reuse or fewer uploads. Invalidate on movement, deformation, visibility, light or
resource changes. Fall back to conservative submission on uncertain bounds.
Reference for deformation and reveal cases only, UE 5.8.3: Engine/Source/Runtime/Renderer/Private/VirtualShadowMaps/VirtualShadowMapCacheManager.cpp:1286–1310.

For each change reproduce the hot case, run the affected loop, bridge or native renderer
tests and compare one change at a time. Drop candidates within noise. Rerun all budgets
on the combined build. Record results beside these boxes and use the same runs below.

- [ ] AC-2 [local, engine agent] RTX whole-frame CPU p50 falls beyond noise to ≤12 ms. proof: `pnpm stress:loop fair` paired Extended runs, `frameP50Ms`.
- [ ] AC-3 [local, engine agent] RTX render CPU p50 reaches ≤8 ms. proof: `pnpm stress:loop fair` paired Extended runs, `renderP50Ms`.
- [ ] AC-4 [local, engine agent] Iris whole-frame GPU p50 falls beyond noise with the same scene and control guards intact. proof: `pnpm stress:loop fair` paired Extended and control runs, `gpuP50Ms` and pass timings.

**Paired runs, unqualified (2026-12-14, host load present; `--settle 75` ABBA/BAAB, no `--qualify`).** RTX 2080 (`nvidia / turing`): FPS 41.85 -> 58.87 pooled, run0 43.62 -> 70.47 (+61.6%), run1 40.09 -> 47.26; frameP50Ms 21.17 -> 14.84 run0 (-29.9%), 23.59 -> 18.81 run1; renderP50Ms 14.63 -> 10.09 run0 (-31.0%); shadowDraws 468 -> 74. Iris Xe (`intel / gen-12lp`): FPS 21.2 -> 35.28 (+66.3%), gpuShadowMs 20.08 -> 4.30 ms (-78.5%), shadowDraws 520.5 -> 74. Not a qualification: `--qualify aa/ab` with `&load=0.1`, `&max` and `--memory` stayed unrun (RTX load never held under 12 for 60 s on the shared host; the Iris host tripped `package_throttle_count` during the cold-start compile even at the `balanced` power profile, so `scripts/stress-fair.mjs` gained `--host-warmup <seconds>` to start host telemetry after the warmup).

**RTX frame attribution, develop `46003a515c` (2026-12-16, diagnostic only, desktop load 15 to 50).** Headed Brave on the
second monitor, uncapped, `nvidia / turing`, the `TN_FRAME_BUDGET` stage split after a 50 s warmup: FPS 52 to 65, frame p50
14.1 to 17.7 ms, render p50 9.9 to 12.0 ms, update 4.0 to 4.9 ms, one substep. Render at p50 (one 58 FPS window):
`jsBefore` 2.0 ms, `engineJs` 0.6, `wasmScene` 2.0 (`RenderDatabase::project` is 7% of samples), `wasmPlan` 4.4,
`wasmEncode` 0.6, `wasmTargets` 0.5. Inside `wasmPlan`, temporary section timers in `Renderer::renderPrepared` (a local
build, never committed): shadow caster rows 1.8 ms, uniform and storage upload 0.7, main-pass GPU cull fill 0.46,
virtual pages 0.6 to 0.8, instance rows 0.37; everything else under 0.15 each. The shadow caster loop runs about 3,000
(pass, caster) iterations per frame, 1,800 of them for the 4 spot lamps. All 4 lamps rebuild every frame, because each
sees an animated caster and the PRD-650 map cache never hits, so a static-lamp row cache would not fire in this scene.
The per-instance spot cull and the spot LOD box loops ran zero iterations. One iteration costs about 0.55 µs on
average, below the 5 µs `performance.now()` resolution of an isolated page, so finer timers measured only their own
cost. A sampled CPU profile (`--profiling-funcs` Wasm) is flat: `renderPrepared` self 10%, bindings 19%, no other
engine function above 7%. No single removable term covers the 2.8 ms render gap to AC-3.

#### Phase 2: Qualify one candidate at fixed quality

**Status:** IN PROGRESS — AC-5 verified; the matched comparison blocks remain open.

Use the Phase 1 candidate on both machines. Require the comparison and control rules
above for every throughput claim. Run the replay with `drawEvery: 1` and match simulation
ticks, including moving crates. Use headed WebGPU, two labeled captures per arm per pose
and a fresh visual judge. Geometry, motion, lighting, contact shadows and HUD must remain
intact. Record the verdict and link the PR captures. A throughput win cannot waive a failure.

- [x] AC-5 [local, engine agent] The matched replay preserves gameplay and appearance through motion and camera return. proof: `node packages/playtest/dist/runner/cli.js "$SCENARIO" --url "$URL" --browser-recipe webgpu` on both builds with the Extended replay, matching state assertions and a NEUTRAL or IMPROVEMENT verdict. 2026-12-14: `stress-lab/playtests/extended-replay.playtest.json` (1280x720, `drawEvery: 1`, warmup 60 ticks, `extended-motion` at tick 300 and `extended-return` at tick 2700, asserts `stressTick >= 2700`, preset `real`, viewport 1280x720) passed on base `ded8c7a220` and cand-final `9f1b936261`, two headed WebGPU runs each (`nvidia / turing`). Fresh read-only judge: NEUTRAL on both poses, geometry, shadows, light pools and HUD intact; between-arm mean luma delta 0.006/255 (motion) and 0.03/255 (return), below the arms' own run-to-run spread (base-vs-cand meanAbs 1.325 / 1.316 versus run-to-run 0.015-0.107). Captures, contact sheets and determinism: the `prd-978-screenshots` branch (`8df770f9ff`).

## Decisions

- 2026-12-16, owner (João): close PRD-978 now and archive it without meeting the 60/30 FPS targets. The open boxes stay unticked as the honest record. The desktop could not hold a quiet window for the RTX A/A run (load 14 to 55 for 60 minutes). A new PRD reopens this work if StressLab throughput becomes a priority again.

## Acceptance Criteria

- [ ] AC-6 [local, benchmark agent] RTX 2080 draws ≥60 FPS with a gain above noise. proof: `pnpm stress:loop fair` paired Extended runs, `fps`.
- [ ] AC-7 [local, benchmark agent] RTX browser frame-start p95 reaches ≤20 ms. proof: `pnpm stress:loop fair` paired Extended runs, `presentedP95Ms`.
- [ ] AC-8 [local, benchmark agent] Iris Xe draws ≥30 FPS with a gain above noise. proof: `pnpm stress:loop fair` paired Extended runs, `fps`.

**Iris qualified A/B, Extended (2026-12-16).** Base `ded8c7a220` on 4173 against develop `46003a515c` (PRD-978's #913
merged plus later develop work) on 4174, build `d20de4e71073`, `--qualify ab`, tags `iris-ab3-abba` and `iris-ab3-baab`,
read with `--compare iris-aa3-abba,iris-aa3-baab,iris-ab3-abba,iris-ab3-baab`. Four adjacent pairs, both orders improve:
FPS 21.85/21.57/21.59/21.58 -> 38.41/37.59/38.41/37.57 (median +75.0%, noise 3%, every candidate run within the 30 FPS
budget); GPU p50 44.6 -> 22.4 ms (median -49.5%); GPU p95 -28.1%; frame p95 +1.4% and frame p99 +4.1% (both inside noise,
no regression); presented p95 +2.1% (inside noise). Passes (ABBA block): shadow 19.98 -> 3.75 ms, main 9.58 -> 8.38 ms,
other 14.27 -> 10.20 ms; shadow draws 515 -> 74. The harness flags CPU frame p50 (8.27 -> 13.7 ms) and render p50
(2.9 -> 13.0 ms) because the GPU-bound base skipped 74% of its renders (`renderSkipPct`) against 46% on develop, so its
CPU medians cover mostly skipped frames.

**Iris control guards (2026-12-16).** `&load=0.1`: A/A on base (tags `iris-load01-aa-abba`, `-baab`) and A/B against
develop (`iris-load01-ab-abba`, `-baab`), read with `--compare` over all four. No regression: FPS 48.95 center (3% noise)
-> median +18.9%, CPU frame p50 +11.0%, frame p95 +16.8%, frame p99 +19.7%, render p50 +19.4%, GPU p50 +17.4%, GPU p95
+16.1% (all improve in both orders, above noise); presented p95 and p99 +0.2% and +0.1% (inside 3% noise). `&max`: the
A/A ABBA block measured base at 11.29, 11.07, 11.09 and 11.20 FPS (frame p50 70 to 74 ms, GPU p95 89 to 92 ms), then the
harness rejected it ("ABBA run 1: short measurement"); no `&max` A/B and no `--memory` block ran. The owner closed
PRD-978 on 2026-12-16 and the chain was stopped. AC-4 and AC-8 stay open: the `&max` control and the memory guard are
unmeasured.
