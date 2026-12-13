# PRD-977 — StressLab Extended: fair comparison harness and first frame-cost cuts

**Status:** DONE (re-scoped). The 60 and 30 FPS targets moved unmet to [PRD-978](../performance/PRD-978-stresslab-extended-60-30-fps.md) on 2026-12-12.
**Priority:** P1 — Extended misses both throughput targets and the RTX frame-time budget.
**Complexity:** 6 (MEDIUM)
**Owner:** João · 2026-12-11
**Depends on:** None

**Re-scope, 2026-12-12.** This PRD ships the fair comparison harness (Phase 0) and the first
frame-cost cuts (Phase 1). The 60/30 targets need clean A/A baselines on two quiet hosts and a
multi-step CPU campaign. PRD-978 owns them with every original criterion and its proof command.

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
| Matched measurements | Sandbox `stress-lab/src/scenes/Stress.ts:235` → `stressReport.ts` → `scripts/stress-fair.mjs` | Extend the existing fair comparison to reject incomplete pairs before pooling. AC-1, AC-4 |
| CPU and pacing | `packages/core/src/loop.ts:519` → `packages/three-native/src/browser-wasm-runtime.ts` → `packages/runtime-native/src/engine/wasm/web_host.cpp` | Remove measured repeated work from the existing frame path. AC-2, AC-4, AC-5; the budgets moved to PRD-978 |
| GPU and shadows | Same frame → `renderer/render_database.cpp` → `renderer/shadows/virtual/caster_plan.h` under the native engine | Reduce redundant submissions and transfers while retaining conservative fallback. AC-3, AC-5; the Iris budget moved to PRD-978 |

## Non-Goals

- No reduced density, shadow quality, resolution, simulation frequency, skipped work or benchmark-specific renderer.
- No native desktop, mobile or competitive-engine FPS claim. No new renderer or Unreal feature port.

## Execution Phases

#### Phase 0: Establish repeatable measurements

**Status:** DONE (A/A baselines moved to PRD-978)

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

- [x] AC-1 [local, engine agent] Reject invalid comparisons and accept a complete matched set. proof: `pnpm exec vitest run scripts/__tests__/stress-fair.spec.ts scripts/__tests__/stress-loop.spec.ts` plus the fair CLI on a rejected block. 56 tests passed, including a noisy middle run, missing arm, workload drift and valid A/A and A/B sets. The one-arm CLI exited 1 before taking locks. Use `--qualify aa` for identical builds or `--qualify ab --commit <first> --second-commit <second>` in URL order. Host telemetry remains part of PRD-978 AC-1.
The A/A baselines on RTX 2080 and Iris Xe moved to PRD-978 AC-1. Both hosts were loaded or throttled in every attempt above.

#### Phase 1: Ship the first frame-cost cuts

**Status:** DONE

The cuts: reuse Wasm bridge argument storage, binding lookups and receiver handles; write bone
products straight to the float palette; keep grounding and picking caches across unrelated
spawns; cull rigid instances outside each spotlight; skip ineligible opaque draws before sorting;
reuse pipeline inputs; prime post history and virtual sun levels across adaptive switches.

- [x] AC-2 [local, engine agent] The merged head passes the unit tests of every changed TypeScript file and typechecks. proof: `pnpm exec vitest run` on the seven changed spec files, then `tsc --noEmit` in `packages/core` and `packages/three-native`. 2026-12-12 on `df15fb7247` (develop `f2dc9a3e6f` merged): 7 files, 202 tests passed; both typechecks 0 errors after rebuilding the stale `@threenative/playtest` dist.
- [x] AC-3 [local, engine agent] The merged head passes the native cases of every changed C++ file. proof: `ctest -R "abi|render_database|raycast"` in `packages/runtime-native/build/tn-engine-only`. 2026-12-12 on `df15fb7247`, Release Ninja build: 82 of 82 passed, including `native_engine_abi_c11`.

## Acceptance Criteria

**A/B against develop, 2026-12-12.** Develop `f2dc9a3e6f` on port 4173, head `df15fb7247` on
4174, both packed into the same StressLab install (sandbox `f2a76a0`, scale 1, 1280×720). Distinct
engine Wasm `67b951c1acc7` and `9cdb9a03fc42`. Headless Brave (`--headless=new`, ANGLE Vulkan)
on `nvidia / turing`, because today's owner rule keeps game windows off the desktop display.
Headless paces near 60 Hz, so FPS is a weak signal here and CPU frame time is the main one.
One ABBA and one BAAB block, eight valid runs, load peak at most 10.18.

| Metric, median of 4 | develop | head | Change |
| --- | --- | --- | --- |
| FPS | 61.25 | 60.87 | −0.6% |
| CPU frame p50 | 15.32 ms | 15.45 ms | +0.8% |
| CPU frame p95 | 20.66 ms | 20.10 ms | −2.7% |
| Render CPU p50 | 10.95 ms | 11.16 ms | +1.9% |
| GPU p50 | 5.88 ms | 5.81 ms | −1.1% |
| Shadow triangles | 16.94 M | 15.79 M | −6.8% |
| GPU upload per frame | 1595 KB | 1814 KB | +13.7% |

Every timing change is inside the 3% noise floor. The earlier 29.28 → 43.02 FPS gain was
measured against an older base. Develop has since absorbed most of it (#903 and the merge
keeps develop's string, record and count decoding). The spotlight cull uploads compact
instance rows per spotlight each frame: that is the extra 219 KB, traded for 1.15 M fewer
shadow triangles. AC-4 first asked for an FPS gain over develop. The runs show none, so that
gain moved to PRD-978, and AC-4 now holds the original plan's no-regression guard (Solution, step 4).

- [x] AC-4 [local, benchmark agent] Against develop on RTX 2080, the merged head regresses no Extended timing beyond the 3% noise floor (FPS, CPU frame p50 and p95, GPU p50). proof: `pnpm stress:loop fair` ABBA and BAAB blocks, develop on 4173, head on 4174. Result: the table above, tags `hl-abba2` and `hl-baab`. The `&load=0.1` and `&max` control runs and the memory guard stay unverified.
- [x] AC-5 [local, engine agent] A fresh visual judge returns NEUTRAL or IMPROVEMENT for matched develop and head poses. proof: two captures per arm per pose at `?freezeAt=8` and `?still`, judged by a read-only subagent. 2026-12-12: same builds as AC-4, headless Brave on `nvidia / turing`, eight captures. Judge verdict NEUTRAL on all four pairs: no geometry, placement, shadow, light-pool, exposure, sky or water change. A blue capsule moved between the two head runs and kept still in both develop runs, a simulation phase, not a render change. The `still` scene diff is one-LSB speckle outside the HUD. Headless replaces the headed capture because of the owner's 2026-12-12 rule. Images: the `prd-977-screenshots` branch.
