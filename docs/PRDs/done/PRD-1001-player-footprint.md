---
prd_contract: v1
---

# PRD-1001 — Measure what a player downloads and retains

**Status:** DONE 2026-12-16 · Phase 1 and Phase 2 measured and ticked · gate APPROVE round 1 (PR #947)
**Priority:** P1 — The starter has no comparable browser and desktop byte budget after repeated scene restarts.
**Complexity:** 4 (MEDIUM) — 6–10 implementation files and a desktop build boundary. No risk override.
**Depends on:** PRD-996 for the restart workload only.

## Context

[PRD-942](../PRD-942-smaller-scaffold-download.md) measures the developer install. [PRD-991](../BLOCKED/requires-physical-device/PRD-991-startup-critical-path.md) measures readiness. A game can pass both while shipping a large desktop package or retaining memory across scene changes. [PRD-996](../done/PRD-996-scene-cleanup.md) counts live resources. One large surviving buffer and one small buffer count equally.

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

- [x] AC-1 Both kits have first and repeat transfer totals at the ready boundary. proof: run the [existing load procedure](../asset-loading-performance/README.md#first-run) with Starter and Collectathon, five pairs at 20000:40, and compare with the browser request log. Done: `pnpm bench:load --dist <dist> --runs 5 --network 20000:40 --json` twice per kit (arm A, arm B), then `--pair a.json b.json`. In all 20 samples the browser's received responses reconcile exactly to the server's request log (`bodyBytes + pendingBytes === serverBytes`, enforced by `deliverySpread`). Values in [Baselines](#baselines).
- [x] AC-2 Each Linux package total reconciles to its shipped files. proof: `pnpm build:desktop` inside each generated kit, then `pnpm exec tsx scripts/package-footprint.ts dist-native/<kit>` compared with an independent `find -type f -printf %s` sum. Done: 10 builds per kit, all 20 totals equal the `find` sum to the byte. Values in [Baselines](#baselines).
- [x] AC-3 The comparison refuses a missing required sample or mismatched control identity. proof: `pnpm exec vitest run scripts/__tests__/load-bench.spec.ts scripts/__tests__/stress-fair.spec.ts scripts/__tests__/package-footprint.spec.ts scripts/__tests__/restart-memory.spec.ts packages/playtest/__tests__/memory-probe.spec.ts`: 5 files, 65 tests passed. Red first: the six `load-bench delivery budgets` tests failed with `deliverySpread is not a function` before the function existed. They cover fewer than five pairs, a truncated pair, a missing repeat, a NaN byte count, each identity field (kit, commit, distSha256, adapter, network, host) and a client total that disagrees with the server log. The first A/B pass also refused a real mismatch: a commit landed between arm A and arm B, `TN_LOAD_BENCH_IDENTITY: pair 1 commit 33c75150de differs from 3e02c289d1`, and both arms were rerun.

#### Phase 2: Establish restart budgets

- [x] AC-4 Chromium reports peak and retained heap from 20 settled cycles in every paired run. proof: PRD-996 browser scenario through `node packages/playtest/dist/runner/cli.js "$scenario" --url "$url" --browser-recipe webgpu` against the production Starter. Done: `playtests/restart-loading.playtest.json` through `--server-command "pnpm exec vite preview ..." --browser-recipe webgpu --headed`, 10 runs (5 pairs), all exit 0 on nvidia/turing, each with 41 labelled samples (`TN_PLAYTEST_MEMORY_OUT`). Page JS heap and engine Wasm memory are reported individually. Values in [Baselines](#baselines).
- [x] AC-5 The packaged Linux player reports peak and retained RSS across the same cycles. proof: PRD-996 desktop scenario through `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop` with the player PID sampled from launch to exit. Done: `native-playtests/restart-loading.playtest.json --target desktop --executable dist-native/starter/starter`, 10 runs (5 pairs), all exit 0, `VmRSS`, `VmHWM` and `VmSwap` of the player PID at each labelled step (41 samples per run). Values in [Baselines](#baselines).
- [x] AC-6 The comparison flags a sustained increase beyond the frozen spread while accepting an unchanged control. proof: `pnpm exec vitest run scripts/__tests__/restart-memory.spec.ts` (8 comparison and summary tests; the comparator is `scripts/restart-memory.ts`, because `stress-fair.mjs` memory tracks a different workload). Red first: all tests failed with `Cannot find module '../restart-memory.js'` before it existed. It replays five control pairs plus a known +500 byte final-window increase (flagged `growth` in 5 of 5 pairs), an unchanged control (`unchanged`), a 3-of-5 split (`inconclusive`), fewer than five pairs (refused), and a swapped resident set (refused).

## Baselines

Host `joao-cachyos`, nvidia/turing hardware WebGPU, viewport 1280x720, repo `33c75150de` (browser and package builds from `2f31b8f5e7`'s packed tree). Five A/A pairs per target; spread is the largest same-build absolute difference per metric. Raw JSON lives in the lane scratch folder, not the repo.

**Browser transfer** (production server, 20000:40, response body bytes through ready; `pendingBytes` are fetches still open at ready, counted after they finish):

| Kit (entry page) | Build | Visit | Body bytes | Requests | Pending at ready | Spread |
| --- | --- | --- | --- | --- | --- | --- |
| Starter (`main.html`) | `d3f2ee1ba111` | first | 2,237,341 | 36 | 0 | 0 B |
| Starter (`main.html`) | `d3f2ee1ba111` | repeat | 0 | 31 | 0 | 0 B |
| Collectathon (`index.html`) | `1832422aafc4` | first | 2,737,019 | 33 | 0 | 0 B |
| Collectathon (`index.html`) | `1832422aafc4` | repeat | 0 | 20 | 0 | 0 B |

A repeat visit moves no body bytes: every request is a cache hit or a 304. The Starter is measured at `main.html` because its default `index.html` runs the game in a worker whose ready flag the page cannot read (the bench would time out at 180 s). Bytes are deterministic, so the frozen transfer spread is 0.

**Linux desktop package** (`pnpm build:desktop`, regular files once by relative path; player = host executable, launcher; assets = `native/`; game = the rest):

| Kit | Player | Game | Assets | Total | Spread (max-min, 10 builds) |
| --- | --- | --- | --- | --- | --- |
| Starter | 125,765,542 | 7,830,120 to 7,831,549 | 12,898,424 | 146,494,086 to 146,495,515 | 1,429 B |
| Collectathon | 125,765,547 | 7,376,850 to 7,378,408 | 13,639,308 | 146,781,705 to 146,783,263 | 1,558 B |

Paired spread is 0 because the builds changed value between pairs. The change is the UI stylesheet (`index-*.css` 14,801 B then 16,230 B in the Starter): a rebuild inside a project that holds a previous build output yields a different stylesheet, so a build is not hermetic. Pin the 10-build range as the spread. The host executable is 86% of the package, and `game.js.map` ships inside it (5.35 MB in the Starter, 5.04 MB in Collectathon). File both against packaging; this PRD claims no gain.

**Restart memory** (production Starter, PRD-996 20-restart scenario, peak, median of cycles 2-5 and 17-20, growth, then the same-build spread of each):

| Counter | Peak | Early (2-5) | Late (17-20) | Growth | Spread peak / early / late / growth |
| --- | --- | --- | --- | --- | --- |
| Browser Wasm memory | 133,693,440 | 92,798,976 | 133,693,440 | 40,894,464 | 26,738,688 / 15,466,496 / 13,369,344 / 28,835,840 |
| Browser page JS heap (collected) | 2,716,902 | 2,626,788 | 2,700,781 | 71,636 | 17,096 / 15,544 / 12,776 / 10,544 |
| Desktop player RSS | 852,733,952 | 687,676,416 | 831,865,856 | 146,169,856 | 14,417,920 / 7,503,872 / 12,521,472 / 10,203,136 |

Reading: the scenario keeps the scene object count flat, yet the player keeps bytes. Wasm linear memory only grows, so this is a high-water mark, and 20 cycles cannot tell it from a leak; a 100-cycle run can. The page JS heap is the page's thread only. The worker's heap is unavailable (no worker answered, and the probe reports unavailable rather than 0). The first desktop batch had one run read about 160 MB low with no swap field recorded; the host had 27 GB of swap in use, so that batch was discarded, the probe now records `VmSwap` and the summary refuses a swapped run, and all ten desktop runs were repeated. A candidate grows when it exceeds its pair mean by more than the spread in at least four of five pairs; mixed results are inconclusive.

## Acceptance Criteria

- [x] The frozen baselines and the growth rule are in this file. proof: [Baselines](#baselines) pins the median and spread of every counter, and `pnpm exec vitest run scripts/__tests__/restart-memory.spec.ts` shows the four-of-five rule flag, accept and call a split result inconclusive.

AC-1 through AC-6 define a usable baseline. Flag growth when the candidate value exceeds its paired baseline by more than the frozen spread in at least four of five pairs. Report a noisy result as inconclusive. File a measured overrun against its owning subsystem. A successful measurement alone earns no performance claim.

## Non-Goals

Mobile qualification remains with [PRD-213](../BLOCKED/requires-physical-device/PRD-213-gpu-memory-is-accounted-and-bounded.md) and [physical device qualification](../BLOCKED/requires-physical-device/PRD-056-physical-mobile-qualification.md). No fixed cross-device RAM ceiling, release gate, new asset format or dependency on CUDA.
