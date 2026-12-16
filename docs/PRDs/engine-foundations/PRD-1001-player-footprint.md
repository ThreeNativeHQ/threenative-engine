---
prd_contract: v1
---

# PRD-1001 — Measure what a player downloads and retains

**Status:** NOT STARTED
**Priority:** P1 — The starter has no comparable browser and desktop byte budget after repeated scene restarts.
**Complexity:** 4 (MEDIUM) — 6–10 implementation files and a desktop build boundary. No risk override.
**Depends on:** PRD-996 for the restart workload only.

## Context

[PRD-942](../PRD-942-smaller-scaffold-download.md) measures the developer install. [PRD-991](../asset-loading-performance/PRD-991-startup-critical-path.md) measures readiness. A game can pass both while shipping a large desktop package or retaining memory across scene changes. [PRD-996](../automatic-defaults/PRD-996-scene-cleanup.md) counts live resources. One large surviving buffer and one small buffer count equally.

## Solution

Use the generated Starter for a matched browser and Linux desktop baseline. Repeat delivery measurements on Collectathon to expose content growth. Pin the engine revision, kit, asset hashes, build mode, adapter, viewport and host. Use the existing benchmark output and PRD results. Keep developer dependencies out of player totals.

| Quantity | Boundary | Comparison |
| --- | --- | --- |
| Browser transfer | Sum response body bytes through ready using the production server. Separate first visits, cached visits and fetches still pending at ready. | Same network profile and same kit across builds. |
| Desktop size | Sum regular files shipped in the runnable package once by relative path. Split player, game and assets. Exclude build intermediates. | Same target and packaging options across builds. |
| Active memory | Sample process RSS for the isolated Linux player. For Chromium report JS and Wasm heaps individually. Record engine buffer and texture byte estimates separately when supported. | Compare each counter only with itself. Overlapping counters cannot be summed. |
| Retained memory | Use the same camera and settled point after each of 20 Starter restarts. Record peak, median of cycles 2–5, median of cycles 17–20 and the difference. | Distinguish a growing allocation count from an allocator keeping a high water mark. |

Use five independent baseline pairs per target to establish the largest same-build absolute difference per metric. Pin the baseline values and spread in this PRD before comparing a candidate. Reject mismatched builds within a control pair, missing required observations, short runs and unsupported counters presented as zero. Keep optional counters explicitly unavailable. The primary browser memory counter is JS heap and the Linux counter is process RSS.

## Integration Ledger

[Load benchmark](../../../scripts/load-bench.ts) → production web build and ready boundary → transfer totals. The generated [Starter scripts](../../../packages/create-threenative/templates/starter/package.json) produce the desktop package. Reuse PRD-996's restart scenario and the existing playtest reports for the two targets. Reuse the memory validity checks in [stress-fair](../../../scripts/stress-fair.mjs) where applicable. Report measurements on the PR. No new service, CLI or renderer.

## Execution Phases

#### Phase 1: Establish delivery budgets

- [ ] AC-1 Both kits have first and repeat transfer totals at the ready boundary. proof: run the [existing load procedure](../asset-loading-performance/README.md#first-run) with Starter and Collectathon, five pairs at 20000:40, and compare with the browser request log.
- [ ] AC-2 Each Linux package total reconciles to its shipped files. proof: run `pnpm build:desktop` inside each generated kit and compare the category sum with an independent file walk of the runnable output.
- [ ] AC-3 The comparison refuses a missing required sample or mismatched control identity. proof: `pnpm exec vitest run scripts/__tests__/load-bench.spec.ts scripts/__tests__/stress-fair.spec.ts` with truncated and mismatched pairs.

#### Phase 2: Establish restart budgets

- [ ] AC-4 Chromium reports peak and retained heap from 20 settled cycles in every paired run. proof: PRD-996 browser scenario through `node packages/playtest/dist/runner/cli.js "$scenario" --url "$url" --browser-recipe webgpu` against the production Starter.
- [ ] AC-5 The packaged Linux player reports peak and retained RSS across the same cycles. proof: PRD-996 desktop scenario through `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop` with the player PID sampled from launch to exit.
- [ ] AC-6 The comparison flags a sustained increase beyond the frozen spread while accepting an unchanged control. proof: `pnpm exec vitest run scripts/__tests__/stress-fair.spec.ts` replaying the paired measurements with a known final-window increase.

## Acceptance Criteria

AC-1 through AC-6 define a usable baseline. Flag growth when the candidate value exceeds its paired baseline by more than the frozen spread in at least four of five pairs. Report a noisy result as inconclusive. File a measured overrun against its owning subsystem. A successful measurement alone earns no performance claim.

## Non-Goals

Mobile qualification remains with [PRD-213](../performance/PRD-213-gpu-memory-is-accounted-and-bounded.md) and [physical device qualification](../BLOCKED/requires-physical-device/PRD-056-physical-mobile-qualification.md). No fixed cross-device RAM ceiling, release gate, new asset format or dependency on CUDA.
