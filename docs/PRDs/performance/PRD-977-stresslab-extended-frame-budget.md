# PRD-977 — StressLab Extended at 60 FPS on RTX 2080 and 30 FPS on Iris Xe

**Status:** IN PROGRESS
**Priority:** P1 — Extended misses both throughput targets and the RTX frame-time budget.
**Complexity:** 6 (MEDIUM)
**Owner:** João · 2026-12-11
**Depends on:** None

## Context

The goal is sustained browser performance at fixed quality on the owned Wasm engine.
The optimizations included with this proposal are the starting point for the next measurements.
They do not satisfy the follow-up criteria.

| Observation | What it tells us |
| --- | --- |
| [Ledger](../../stress-loop/ledger.json) #415, engine 708c85a34e, sandbox f2a76a0 | RTX 2080 drew 52.00 and 49.09 FPS. Mean frame-start p95 was 31.415 ms. Background work was present even with peak load 10.16. Use these numbers for sizing only. |
| RTX medians averaged across those runs | CPU frame 17.895 ms, render 12.295 ms, update 4.795 ms, GPU 6.105 ms. Start with CPU submission. Stage percentiles do not add up to frame percentiles. |
| Same scene on Iris Xe, draw-sort trial | 20.53 → 20.46 FPS, about 47 ms GPU and 21 ms in shadows. No demonstrated gain. Check thermal throttling and GPU bandwidth before choosing a fix. |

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
| Matched measurements | Sandbox `stress-lab/src/scenes/Stress.ts:235` → `stressReport.ts` → `scripts/stress-fair.mjs` | Extend the existing fair comparison to reject incomplete pairs before pooling. AC-1, AC-2 |
| CPU and pacing | `packages/core/src/loop.ts:519` → `packages/three-native/src/browser-wasm-runtime.ts` → `packages/runtime-native/src/engine/wasm/web_host.cpp` | Remove measured repeated work from the existing frame path. AC-3, AC-4, AC-6, AC-7, AC-8 |
| GPU and shadows | Same frame → `renderer/render_database.cpp` → `renderer/shadows/virtual/caster_plan.h` under the native engine | Reduce redundant submissions and transfers while retaining conservative fallback. AC-5, AC-9 |

## Non-Goals

- No reduced density, shadow quality, resolution, simulation frequency, skipped work or benchmark-specific renderer.
- No native desktop, mobile or competitive-engine FPS claim. No new renderer or Unreal feature port.

## Execution Phases

#### Phase 0: Establish repeatable measurements

**Status:** IN PROGRESS

Extend `scripts/stress-fair.mjs` and its existing tests. Keep ordinary measurement mode
available. A qualification run must fail closed if one arm is missing, even when
`poolRuns` can still produce a mean. Test the failure with one noisy middle run.
Pin the A/A observations before trying optimizations.

**Measurement setup, 2026-12-11.** Engine `2916fd93bc`, sandbox `f2a76a0` with
`renderer.resolutionScale: 1` pinned in the isolated copy. The first copy set
`display.maxFps: 0`, which the sandbox quality policy rejected on startup. Discarded
that build and restored the default target. The uncapped Chromium flags control
presentation. The high tier and full drawing buffer stay pinned.
Both Wasm variants and the production web build passed. Artifact SHA-256
`1d45a2e77ff0cc32b9d5485a152bfc35f92c22407a33470f11006f4c2bd37003`.
Serve the shipped COOP and COEP headers. Without them the isolation worker reloaded
the page on Iris, invalidating the script fingerprint. That block was rejected.
The host probe rejected 18.8 unrelated CPU cores on RTX and a 99°C Iris sample with
315 package throttle events in 2.5 seconds while `oha` ran. The comparison uses
five-second process samples, flags two or more unrelated busy cores, 10% other GPU
use, competing benchmarks and thermal limits. Intel RC6 residency bounds idle GPU
activity. The desktop uses NVIDIA process utilization and the Ryzen temperature sensor.
62 focused tests passed, including quiet timer reset for competing work below load 12. The original Intel probe read every process descriptor and raised the package
throttle counter during quiet holds. With `fuser` selecting GPU clients first, four live
samples took 31–37 ms each and the counter stayed at 4,093,563. No throughput result qualifies yet.

Rejected Iris run `aa-1797039828-abba` served JS `d734f93c7e29`, Wasm `9cdb9a03fc42`
on `intel / gen-12lp`. The 12 steady windows had all 21 layers at 1280×720 and scale 1.
Load peaked at 3.30, but CPU temperature reached 100°C and package throttle events
rose 2,215. The observed 20.34 drawn FPS, GPU p50 48.17 ms, shadow 21.63 ms and
main 10.37 ms are diagnostic only. Pinning the laptop process to CPUs 8–15 also failed.
The CPU median rose to 47.77 ms and the package throttle counter rose by 40, so discard
its 20.56 FPS and restore normal scheduling. The next attempt uses `--condition 45`
on Iris only. This opens the same scene on a separate page, closes it, checks GPU
idle again and takes a fresh 75-second run. Keep this setting identical across arms
and orders. The desktop quiet hold timed out after 20 minutes with a minimum
observed load of 19.23 against the 12 limit. No measured RTX run started.
The runner now reads the existing GPU segment ring after the timed interval for
separate sun, lamp, main and other pass medians. 65 tests passed including missing
segment rejection, separate warmup page cleanup and GPU reservation ownership.
The reservation covers the watchdog interval, including the quiet wait.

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

- [x] AC-1 [local, engine agent] Reject invalid comparisons and accept a complete matched set. proof: `pnpm exec vitest run scripts/__tests__/stress-fair.spec.ts scripts/__tests__/stress-loop.spec.ts` plus the fair CLI on a rejected block. 56 tests passed, including a noisy middle run, missing arm, workload drift and valid A/A and A/B sets. The one-arm CLI exited 1 before taking locks. Use `--qualify aa` for identical builds or `--qualify ab --commit <first> --second-commit <second>` in URL order. Host telemetry remains part of AC-2.
- [ ] AC-2 [local, benchmark agent] Establish separate reproducible A/A baselines and noise margins on RTX 2080 and Iris Xe. proof: `pnpm stress:loop fair` using the two orders above on each host.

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

- [ ] AC-3 [local, engine agent] RTX whole-frame CPU p50 falls beyond noise to ≤12 ms. proof: `pnpm stress:loop fair` paired Extended runs, `frameP50Ms`.
- [ ] AC-4 [local, engine agent] RTX render CPU p50 reaches ≤8 ms. proof: `pnpm stress:loop fair` paired Extended runs, `renderP50Ms`.
- [ ] AC-5 [local, engine agent] Iris whole-frame GPU p50 falls beyond noise with the same scene and control guards intact. proof: `pnpm stress:loop fair` paired Extended and control runs, `gpuP50Ms` and pass timings.

#### Phase 2: Qualify one candidate at fixed quality

**Status:** NOT STARTED

Use the Phase 1 candidate on both machines. Require the comparison and control rules
above for every throughput claim. Run the replay with `drawEvery: 1` and match simulation
ticks, including moving crates. Use headed WebGPU, two labeled captures per arm per pose
and a fresh visual judge. Geometry, motion, lighting, contact shadows and HUD must remain
intact. Record the verdict and link the PR captures. A throughput win cannot waive a failure.

- [ ] AC-6 [local, engine agent] The matched replay preserves gameplay and appearance through motion and camera return. proof: `node packages/playtest/dist/runner/cli.js "$SCENARIO" --url "$URL" --browser-recipe webgpu` on both builds with the Extended replay, matching state assertions and a NEUTRAL or IMPROVEMENT verdict.

## Acceptance Criteria

- [ ] AC-7 [local, benchmark agent] RTX 2080 draws ≥60 FPS with a gain above noise. proof: `pnpm stress:loop fair` paired Extended runs, `fps`.
- [ ] AC-8 [local, benchmark agent] RTX browser frame-start p95 reaches ≤20 ms. proof: `pnpm stress:loop fair` paired Extended runs, `presentedP95Ms`.
- [ ] AC-9 [local, benchmark agent] Iris Xe draws ≥30 FPS with a gain above noise. proof: `pnpm stress:loop fair` paired Extended runs, `fps`.
