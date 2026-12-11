# PRD-976 — Compare scriptw on three kits and Stress Lab

**Status:** NOT STARTED
**Priority:** P2 — No paired game result supports a compiler choice on desktop or web.
**Complexity:** 7 (HIGH) — 6–10 implementation files (2), new player integration module for the assessment (2), independent sandbox build (2), scriptw API (1). Risk override is none.
**Owner:** João
**Work package:** N05 — [Native TypeScript qualification](README.md)
**Depends on:** [PRD-975](PRD-975-scriptw-public-engine-bindings.md) for compiled runs. Baseline replay and noise checks can start now.

## Context

[PRD-974, AC-6](../../BLOCKED/requires-public-column-abi/PRD-974-scriptc-compiles-game-logic-over-the-engine-abi.md) timed game logic in Node 24 V8.
The 4,000 meshes made about 12,000 engine crossings per frame. The shooter census found about 457.

| Node arm | Median game time in ms |
| --- | --- |
| Vanilla Three.js | 0.59–0.74 |
| JavaScript bridge to the owned Wasm engine | 1.50–2.07 |
| scriptw WasmGC by name | 4.0–4.9 |
| scriptw WasmGC with direct access | 1.38–2.04 |

The [Stress Lab ledger](../../../stress-loop/ledger.json) has unpaired RTX 2080 results for uncapped `real`.
Rows 413 and 357 give owned Wasm versus vanilla in ms. The p50 pair was 11.36 versus 11.39.
The p95 pair was 14.99 versus 17.29. The p99 pair was 18.55 versus 35.65.
Neither row ran scriptw. The [November 2 load tests](../../../../PERFORMANCE-LEARNINGS.md) show why each comparison needs its own noise control.

### Remaining work in priority order

1. **ThreeNative.** Qualify the four default game exports with their full import graphs. File counts cannot prove that a player runs.
2. **ThreeNative.** Prove equal work. Stress Lab imports `three` in 48 files, WebGPU in 35, TSL in 29, core in 21 and physics in nine.
3. **ThreeNative.** Measure the compiled game against the current player on each platform. Use vanilla to show the total web cost.
4. **scriptw author.** Resolve any remaining compiler failures from PRD-975. A failed compile has no timing result.
5. **Outside this test.** Keep React and the five Stress Lab UI imports in the shell. Exclude HUD rendering on every arm. Keep game state updates.

## Solution

### Validation scenes

Use `packages/create-threenative/templates/<kit>/src/game.ts` and each kit's `playtests/performance.playtest.json`.
Replay the recorded inputs on the same ticks. Adapt web scenario transport to desktop without changing the input or assertions.
Repeat the same route from a reset state for longer samples. Keep each kit's viewport and quality fixed across arms.

| Workload | Replay and checks |
| --- | --- |
| platformer | Press ArrowRight for 60 ticks and wait 600 ticks. Compare player pose, grounded state and events. |
| shooter | Replay the advance and subsequent steps. Compare camera, targets and events. |
| collectathon | Press KeyW for 60 ticks and wait 600 ticks. Compare player pose, collectible count and events. |
| Stress Lab real | Run `main.html?stress` or `TN_DEBUG_STRESS=1`. Follow the seeded orbit with 120 crowd members and 300 bodies. |
| Stress Lab max | Add `&max` or `TN_DEBUG_MAX=1`. Repeat the orbit with 300 crowd members and 800 bodies. |

Read `../threenative-sandbox/stress-lab` relative to the primary engine checkout. Pin its revision, assets and `src/scenes/Stress.ts`.
Use the sibling `stress-lab-vanilla` only for the matched web reference. Check the actual scene, since startup otherwise selects Play.
Use load 1 and all base layers. Use plain shadows for the comparison with vanilla.
Keep the 100-mesh spike as a small control. Use `max` to expose allocation, fallback and frame tail costs.

### Paired measurement

Use one Linux x64 RTX 2080 host: the owner's desktop, where the Stress Lab ledger rows ran. Check GPU memory and host load before each window. Use 1920×1080 for kits and 1280×720 at DPR 1 for Stress Lab. Record CPU, driver, browser, adapter.info, build hashes, compiler flags and asset hashes.
Use release builds. Keep resolution, DPR, seed, timestep, camera, physics settings and graphics options fixed within a pair.
Separate cold launches from steady frames. Reset caches equally. Charge initialization, shader work and all transfers to the arm that uses them.

| Platform | A, current | B, candidate | C, reference |
| --- | --- | --- | --- |
| Linux x64 desktop | Owned V8 player `tn-engine-ui` | scriptw native player, same C++ engine and native Rapier crate | None |
| Headed Chromium WebGPU | JS bridge to owned Wasm | scriptw WasmGC linked to the same owned Wasm build | Vanilla Three.js WebGPU |

Use the same Rapier Wasm version on web. Serve all pages with the same isolation headers for shared memory.
Verify the game module hash and actual backend at runtime. Reject silent JS fallback, a software adapter or a changed build.
For kits, use the same game with the `threejs` override for C. Reject any reference that omits required effects.

1. Run the baseline against itself in three complete windows per workload and platform. Use distinct arm tags.
2. Run three complete paired windows per workload. Use ABBA on desktop and ABCCBA on web. Rotate the starting arm between windows.
3. Use the same warm-up for each arm. Allow at least 60 warm-up frames and 30 seconds of steady replay per run.
4. Use the fair runner's locks and load limits. Start below 12 for 60 seconds. Discard the whole window above 18 or after a missing sample.
5. Separate vsync and uncapped results. Rank uncapped runs. Retain each run before pooling. Compare within each window first.

For web Stress Lab, use `pnpm stress:loop fair threenative-wasm="$A" threenative-wasm="$B" three-vanilla="$C" --passes vsync,uncapped`.
Set A and B to distinct builds with `?stress&plainShadow&arm=v8` and `?stress&plainShadow&arm=scriptw` respectively.
Set C to the vanilla `?stress` page. Add `&max` to all three for the second preset.
Use `scripts/stress-fair.mjs` for ordering and validation. Keep the raw arm tags distinct when reading the ledger.
Use the same window rules for the kits and desktop. Parse host logs with `node packages/playtest/dist/runner/cli.js perf --file "$LOG"`.

### Result and decision rule

Report frame p50, p95 and p99 in ms per arm. Separate CPU frame time, GPU time and presented intervals.
Record cold launch or navigation to first visible game frame, stripped binary bytes, web payload bytes, steady RSS and peak RSS.
Use the same process tree boundary per platform. Report APK size as unverified unless a matched Android package exists.
Record the worst window p95 and count hitches. Keep raw run references and paired deltas beside the result in this PRD or its PR.

For each metric, use the largest absolute percentage difference between paired baseline means as its noise limit.
Compare the median paired percentage change with that limit. Require the same direction in all three windows for a win.
A win requires lower whole-frame p50 beyond noise. Reject a win if CPU or GPU time, p95, p99 or RSS regress beyond noise.
Report slower results as losses and differences inside noise as ties. Mark conflicting windows inconclusive.
Report startup and size trade-offs separately. Compare B with A for the compiler verdict. Report C separately.

Keep scriptw parked on a platform if any case loses, lacks parity or has insufficient evidence.
Recommend further qualification only with a win on a kit and on `real`, with no regression on the other cases.
A complete loss is a valid assessment. A missing measurement is not a loss.

## Non-Goals

Do not switch the default compiler or claim Android qualification. Keep Unreal and Godot as historical references only.
Do not use Node timing, a reduced scene or a separate game rewrite as a substitute.

## Acceptance Criteria

- [ ] AC-1 [local, benchmark agent] Linux x64 has a valid paired verdict for all five workloads. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --assess desktop --suite all`
- [ ] AC-2 [local, benchmark agent] Chromium has a valid three-arm verdict for all five workloads. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --assess chromium --suite all`

## Blocked on

- The scriptw author must resolve residual language or generator failures from PRD-975. Record the failing entry, diagnostic and pinned revision. Do not patch the compiler.
- Any unmatched workload needs an equivalent reference from the engine team before ranking. Keep its result open.

## Integration Ledger

| Consumer | Trigger and observation | Proof |
| --- | --- | --- |
| Desktop player | Kit or lab default export → native player → frame markers and asset inspection | AC-1 |
| Web player | Browser shell → game module → WebGPU presentation and `src/stressReport.ts` | AC-2 |

## Decisions

- 2026-12-11 (João) Assess the kits and Stress Lab. Do not fork scriptw.
- 2026-12-11 (plan) Start at `1372cc9`. Record any upstream change and repeat all affected comparisons at one pin.
- 2026-12-11 (plan) Inspect only the compiled game package. PRD-217 permits a separate web HUD. Do not claim that the complete UI contains no JS.

## Execution Phases

Extend `packages/runtime-native/spikes/scriptc/run.mjs` with the proposed options below. They do not exist in PRD-974.
The benchmark agent runs the shared commands on the named host. Cite the run IDs and Stress Lab row IDs beside each result.
The assessment commands must run the preceding checks and reject empty, partial or unmatched sets.

#### Phase 1: Establish the controls

**Status:** NOT STARTED
**Files:** `spikes/scriptc/run.mjs` in the runtime package, `scripts/stress-fair.mjs` and the existing playtest scenarios.
**Implementation:** Reuse the real input steps. Capture the baseline twice under different tags. Keep the same measurement path for candidates.

- [ ] Desktop baseline windows establish the noise limit for each case. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --baseline desktop --suite all`
- [ ] Chromium baseline windows establish the noise limit for each case. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --baseline chromium --suite all`

#### Phase 2: Qualify the compiled game packages

**Status:** NOT STARTED
**Files:** Runtime `spikes/scriptc/run.mjs`, `spikes/scriptc/web-host.mjs` and the PRD-975 player.
**Implementation:** Build every game entry with its assets. Use the browser host for WasmGC. Keep Node as a diagnostic only.
Run `node packages/runtime-native/scripts/inspect-js-free.mjs --binary "$PLAYER" --resources "$GAME_ASSETS"` on each compiled native package.

- [ ] All four native game packages pass the JS inspector. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --inspect desktop --suite all`
- [ ] Chromium executes each compiled game through the WasmGC imports. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --inspect chromium --suite all`

#### Phase 3: Check equal work before timing

**Status:** NOT STARTED
**Files:** Runtime `spikes/scriptc/run.mjs`, `scripts/stress-loop.mjs` and `scripts/stress-fair.mjs`.
**Implementation:** Compare state at fixed ticks, scene counts, physics, shadow mode and the active render passes.
Use the scenario tolerances. Require exact event counts. Capture matching poses twice per arm outside timing.
Require a fresh visual judge to find no missing effects, objects or motion changes. Reject any regression.
Run the timed acceptance commands only after parity passes.

- [ ] Desktop replay preserves the reference workload in each case. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --replay desktop --suite all`
- [ ] Chromium replay preserves the reference workload in each case. proof: `node packages/runtime-native/spikes/scriptc/run.mjs --replay chromium --suite all`
