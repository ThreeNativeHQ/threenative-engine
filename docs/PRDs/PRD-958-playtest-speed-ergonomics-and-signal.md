---
prd_contract: v1
---

# PRD-958 — Playtest 100x: Batched Execution, Warm Batching, Agent Ergonomics, and High-Signal Verification

**Status:** NOT STARTED
**Priority:** P1 — resolves AC-1 through AC-5: eliminates 12,000+ per-tick CDP IPC round-trips and per-scenario cold Chromium/Xvfb launches (228 s single-scenario runs, 80% unverified checkpoint rate), fixes 100% of observed scenario schema rejections (`atSteps`), shrinks 1.2 MB reports to <= 64 KB with phase timings and expected-vs-actual diffs, and adds live bridge introspection (`probe`), universal kit smoke coverage, and invariant exploration (`explore`)
**Complexity:** 7 (HIGH) — 11+ implementation files across `packages/playtest`, `packages/core`, and `packages/create-threenative` (3), new `probe`/`validate`/`explore` subcommands and batched bridge protocol (+2), browser/Xvfb lifecycle and context reuse across multi-scenario batches (+2); risk override: none
**Owner:** João
**Depends on:** None.

## Context

Empirical analysis of local running traces from `../threenative-live-studio` — **233 local `run.json` records** (`loop-data/local/`), **212 checkpoint attempts**, **1,078 arm trace JSONLs**, and the **2026-12-03 `studio-173-cohort` replays** (`/tmp/studio-173-cohort.tx1LwfZj/`) — shows that playtest wall-clock latency, infrastructure unreliability, and blind agent retries are the dominant bottleneck in autonomous game builds:

### Trace Evidence (`../threenative-live-studio`)

1. **Checkpoint verification fails 80–100% on infrastructure and kit gaps:**
   - `first-playable` (51 attempts): **9 pass (17.6%)**, **41 `unverified` (80.4%)**, 1 cancelled — median **40.9 s**, p90 **156.8 s**, max **182.8 s**.
   - `goal-completion` (53 attempts): **0 pass**, **51 failed**, 2 cancelled — median **42.7 s**, p90 **180.5 s**, max **184.9 s**.
   - Top failure codes: `kit-scenario-unavailable` (**19** `first-playable` / **18** `goal-completion`), `verification-timeout` (**5 / 6**), `TN_PLAYTEST_PAGE_CRASHED` (**5 / 5**), `heading-delta-unobserved` (**5 / 5**), `runner-report-unavailable` (**4 / 4**).
   - **49 duplicate-fingerprint re-runs** occurred across `first-playable` and `goal-completion` on identical trees.
2. **Agent CLI runs lose minutes to plumbing, schema guesswork, and redundant checks:**
   - Across the latest **60 local runs** with `traces/arm/trace/*.jsonl` (**187 direct `threenative-playtest` invocations**, up to **21 calls in one run**): 32 exit `0`, only **9** exit `1` (real assertion failures), **28** exit `2` (never reached assertions), and **21** timeouts.
   - Across the latest **40 runs** (65 direct invocations):
     - **20 `--help` lookups** to re-discover CLI flags and scenario grammar.
     - **9 / 9 (100%)** of `TN_PLAYTEST_SCENARIO_INVALID` failures came from writing `gte`, `gt`, or `lt` inside `assert.resources[].atSteps[]`.
     - **12** double-wrapped `xvfb-run` invocations and **12** redundant sequential `pnpm typecheck && pnpm lint` runs before invoking `threenative-playtest` without `--skip-check` (running typecheck+lint twice per call).
     - **14 wasted browser runs** on `TN_PLAYTEST_RESOURCE_STATE_STAGNATED` (6), `TN_PLAYTEST_ASSERTION_TRIVIAL` (5), and `TN_PLAYTEST_SCENARIO_ASSERTS_NOTHING` (3) caused by authoring assertions without seeing the game's live entity/resource snapshot.
3. **Single-scenario replay telemetry (`2026-12-03`, `studio-173-cohort`):**
   - `night-circuit-full-verified-path.playtest.json` (12,644 ticks, `drawEvery: 120`, 1280x720 SwiftShader WebGL) took **228.1 s** (`race-proof-exact-replay`) and **217.7 s** (`race-proof-batched-probe`), including **16.36 s** cold startup (`readyMs: 16361 ms`, compiling 60 shader programs).
   - The single JSON report weighed **1.2 MB** (`observations`: **715 KB** — `runtimeObservations.gameplaySeries` 199 KB, `console` **189 KB / 265 entries** including **125** repeated `TN_AUTO_EXPOSURE` lines and **33** `TN_FRAME_BUDGET` lines, `pipelineCensus` 186 KB, `resourceSeries` 100 KB), with **zero phase timing breakdown** (`durationMs` absent).

### Root Causes Verified in `threenative-engine`

- **One CDP round-trip per tick (`packages/playtest/src/runner/steps.ts:674-715`, `:447-453`):** `advanceFixedStep` submits `await bridge.advance(1)` on every single tick (12,644 separate `page.evaluate()` IPC round-trips for a 12,644-tick race), plus `samplePathPosition` every 10 ticks (1,264 additional round-trips). Meanwhile, `packages/core/src/loop.ts:578-625`, `packages/core/src/playtest.ts:104-118`, and `packages/playtest/src/three/bridge.ts:134-149` already implement batched `advance(ticks)` in a synchronous loop yielding across `sceneTransition()`, and `packages/playtest/src/runner/bridgeClient.ts:64-80` already scales `advanceTimeoutMs(ticks)`.
- **Cold Xvfb + Chromium launch per scenario (`packages/playtest/src/runner/runner.ts:1010-1071`, `packages/playtest/src/runner/captureEnvironment.ts:70-86`):** `runStandalonePlaytests` invokes `runStandalonePlaytestInternal` cold for each `--scenario` path, re-acquiring the capture lock, spawning a fresh private Xvfb + `xcompmgr`, cold-launching Chromium with an empty shader cache, compiling all pipelines again, and sweeping `ps -eo args=` for stranded profiles. `decideDisplayStrategy` also ignores an existing `DISPLAY` unless `TN_PLAYTEST_HOST_DISPLAY=1`, causing double-Xvfb when callers wrap with `xvfb-run`.
- **Schema asymmetry (`packages/playtest/src/assertion-schema.ts:202,227`):** `atSteps` on `resources` only permits `{ label, equals, lte, textIncludes }` (omitting `gte`, `gt`, `lt`, `notEquals`, `changed`), `components.atSteps` only permits `equals`, and step `screenshot` rejects `true` even though agents expect `screenshot: true` to use `step.label`.
- **Heavy default payloads & missing timings (`packages/playtest/src/runner/runner.ts:927-976`, `packages/playtest/src/runner/scenario-summary.ts:3-66`):** Reports omit phase timing metrics, dump unrequested `pipelineCensus` / `gameplaySeries` / repeated console telemetry into the default report, and `formatScenarioSummary` lists failed assertion IDs without compact `before`/`actual`/`expected` diffs.
- **No fast static validator, live bridge probe, or universal kit smoke:** There is no `<50 ms` CLI validate subcommand bypassing browser/project checks (`packages/playtest/src/runner/projectCheck.ts:27-45`), no `<1 s` live `probe` subcommand exposing entities/resources/bindings on `--url`, and starter kits under `packages/create-threenative/templates/` lack a uniform `checkpoint-smoke` scenario and universal invariant explorer (`explore`).

## Proposed Validation Scene

- **Consumer:** `@threenative/playtest` CLI (`packages/playtest/dist/runner/cli.js`) running against scaffolded starter kits (`packages/create-threenative/templates/racing/` and `packages/create-threenative/templates/platformer/`).
- **Benefit workloads:**
  1. Long fixed-step gameplay scenario: racing kit 12,000+ tick 3-lap + rescue + restart scenario with `drawEvery: 120` (plus `untilResource` early-stop and `render: "final-only"` variants) on deterministic scripted input.
  2. Multi-scenario batch: 5 racing kit scenarios (`survives`, `hud`, `nitro`, `brake`, `drift`) invoked together via repeatable `--scenario` flags.
- **Small / control workloads:**
  1. Short 70-tick `survives.playtest.json` smoke scenario (charges warm-browser/batch bookkeeping and startup overhead on a small run).
  2. Visual and performance control scenario carrying `assert.visual` and `assert.performance` (`liveClock: true`), verifying full-render cadence and pixel/FPS measurement semantics remain untouched.
- **Target hardware & measurement:** Local Linux desktop on both hardware WebGPU (`--browser-recipe webgpu`) and software WebGL (`--allow-software`, SwiftShader), running `n >= 3` paired A/B trials on identical git trees and comparing report `timings` + byte sizes.
- **Pass/fail bars:**
  - Long 12,000-tick fixed-step scenario wall time drops by **>= 5x** (and `bridge.advance` IPC call count drops by **>= 50x**) with identical assertion verdicts and final resource/entity state.
  - 5-scenario batch wall time drops by **>= 2.5x** through shared `Xvfb` + `Chromium` reuse with isolated per-scenario `BrowserContext`s and zero leaked browser processes or profile directories.
  - Default JSON report size on a non-perf scenario drops from **~1.2 MB to <= 64 KB** with zero lost assertion details or error diagnostics.
  - Small/visual control scenarios show no timing regression (`<= +5%`) and preserve identical visual, pixel, and performance assertion outcomes.

## Solution

```mermaid
flowchart LR
  P1["Phase 1: Batched advanceFixedStep + warm batch Chromium/Xvfb + untilResource + final-only"] --> O1["5x+ faster long scenarios & 2.5x+ faster batches"]
  P2["Phase 2: atSteps parity + fast validate + <=64KB timed reports + live probe + auto-doctor"] --> O2["Zero schema retries, <1s bridge discovery, self-diagnosing failures"]
  P3["Phase 3: Universal kit checkpoint-smoke contract + deterministic invariant explore"] --> O3["Zero kit-scenario-unavailable failures & framing/reset bugs caught pre-judge"]
```

- **Phase 1 (Execution Speed — Batched Ticks, Warm Batching, Early-Stop, and Final-Only Render):**
  - Update `advanceFixedStep` and `runStep` in `packages/playtest/src/runner/steps.ts` to batch consecutive undrawn ticks via `bridge.advance(chunk)` up to the next `drawEvery` boundary (bounded chunk size, preserving `liveClock` and `render: true` semantics), and record 10-tick `pathPositions` / `sightLine` samples inside the bridge during `advance(chunk)` when asserted (skipping entirely when unasserted).
  - Hoist `provideRunDisplay()`, `acquireRunnerCaptureLock()`, and `chromium.launch()` (with a persistent GPU shader cache directory scoped to the batch) across scenarios in `runStandalonePlaytests` (`packages/playtest/src/runner/runner.ts`), opening a fresh `BrowserContext` per scenario and relaunching only when `browserArgs`, `headless`, or `gameThread` change.
  - Add optional `untilResource` termination to `bridge.advance(maxTicks, { untilResource })` (`packages/core/src/loop.ts`, `packages/core/src/playtest.ts`, `packages/playtest/src/three/bridge.ts`) so long steps (like waiting for race finish) stop on the exact tick the target resource condition becomes true instead of burning fixed tail ticks.
  - Add optional scenario `"render": "final-only"` (refusing to silently drop frames when `assert.visual`, `assert.tone`, `assert.performance`, `assert.framebufferCoverage`, or mid-step `screenshot` is present), stepping ticks undrawn and calling `bridge.renderOnly()` once before `after.png`.
- **Phase 2 (Agent Ergonomics — Schema Parity, Fast Validate, Slim Timed Reports, Live Probe, and Auto-Doctor):**
  - Extend `atSteps` in `packages/playtest/src/assertion-schema.ts` and evaluators to accept `gte`, `gt`, `lt`, `lte`, `equals`, `notEquals`, `textIncludes`, `changed` uniformly on `resources` and `components`, and accept `screenshot: true` on labeled steps (failing closed if unlabeled) while keeping strict rejection of unknown keys.
  - Add `threenative-playtest validate <scenario...>` in `packages/playtest/src/runner/cli.ts` running schema/triviality/type validation in `<50 ms` without spawning Xvfb, Chromium, or `projectCheck`.
  - Add structured phase `timings` (`lockWaitMs`, `browserLaunchMs`, `gotoMs`, `startupReadyMs`, `warmupMs`, `stepsMs`, `screenshotMs`, `teardownMs`, `totalMs`) to every `IStandalonePlaytestReport`; shrink default reports to `<= 64 KB` by collapsing repeated telemetry console entries (`TN_AUTO_EXPOSURE`, `TN_FRAME_BUDGET`) with repeat counts and omitting `pipelineCensus` / full `gameplaySeries` unless requested via `artifacts` or perf/parity assertions; add compact `{ id, expected, before, actual, atStep }` diffs to `formatScenarioSummary` / `formatCompactReport`.
  - Add `threenative-playtest probe --url <url>` (`<1 s` live bridge readout of entities + transforms, resource dot-paths + initial values, `InputMap` bindings, startup readiness, and recent errors) and auto-attach a compact scene-health `doctor` summary to `not-observed`, `TN_CAPTURE_BLANK`, `TN_PLAYTEST_PAGE_CRASHED`, and missing-motion failures.
- **Phase 3 (Universal Kit Smoke Contract and Deterministic Invariant Exploration):**
  - Add a canonical `checkpoint-smoke` scenario contract declared in `kit.json` and shipped across every template under `packages/create-threenative/templates/`, plus a universal bridge-driven fallback smoke in `@threenative/playtest` (`runtimeReady`, `noConsoleErrors`, non-blank canvas, primary input motion/resource change).
  - Add deterministic `threenative-playtest explore --url <url> [--seed <n>]` that exercises every bound `InputMap` action, pause, and restart using batched ticks and fails closed on universal invariants: zero console/page errors, zero NaN entity transforms, subject screen bounds inside viewport margin (catches cropped hero), non-black luminance, clean restart reset, and zero unloaded `assets.manifest.json` assets.

## Sibling-Repo Integration Spec (threenative-live-studio)

Tracked for a follow-up Studio PRD once the `@threenative/playtest` engine cohort publishes (outside `threenative-engine`, non-gating here):

- **Persistent Xvfb + warm Chromium pool:** Share one persistent `Xvfb` and warm Chromium/shader-cache pool across `src/server/playtest.ts` and `src/server/previewCapture.ts`, and eliminate double-Xvfb (`displayWrapper` setting `DISPLAY` without `TN_PLAYTEST_HOST_DISPLAY=1`).
- **Source-hash `typecheck+lint` skip & decoupled checkpoint budgets:** Pass `--skip-check` in `studio_playtest` when `src/` + `tsconfig.json` already passed `typecheck+lint` on the exact digest; decouple `threenative build` from browser verification in `src/server/checkpoints/checkpointPreview.ts` and cache unchanged-tree verification cleanly to eliminate the 80% `verification-timeout` rate.
- **Rich compact diffs, live `studio_inspect`, and auto-doctor:** Forward `{ id, expected, before, actual, atStep }` and `timings` through `compactPlaytestResult`, expose a `studio_inspect` MCP tool over `threenative-playtest probe`, and auto-attach compact `doctor --url` diagnostics on crash/blank/unverified outcomes.
- **Universal checkpoint routing:** Replace the hardcoded `racing`/`action-rpg` allowlist in `src/server/checkpoints/checkpointScenarios.ts` with the kit `checkpoint-smoke` contract so all starter kits verify.

## Non-Goals

- Modifying files in `../threenative-live-studio` inside this repository's commits or PR.
- Weakening any fail-closed invariant in `@threenative/playtest` (unknown schema keys, missing observations, vacuous/trivial assertions, or blank captures continue to fail closed).
- Substituting software WebGL or `render: "final-only"` runs for hardware-GPU `--browser-recipe webgpu` performance measurements.

## Acceptance Criteria

- [ ] AC-1 [local]: Batched `advanceFixedStep`, in-bridge path recording, `untilResource` early-stop, and `render: "final-only"` reduce the 12,000-tick racing validation scenario wall time by >= 5x (and `advance` IPC calls by >= 50x) with identical verdicts, while visual/perf control scenarios preserve full-render behavior — proof: `pnpm --filter @threenative/playtest build && pnpm exec vitest run packages/playtest/__tests__/ packages/core/__tests__/playtest.spec.ts && pnpm test:playtest` — Evidence: pending.
- [ ] AC-2 [local]: `runStandalonePlaytests` reuses one `Xvfb` + `Chromium` process (fresh `BrowserContext` per scenario) across a 5-scenario batch, reducing batch wall time by >= 2.5x with zero leaked Chromium processes or profile directories — proof: `pnpm exec vitest run packages/playtest/__tests__/capture-environment.spec.ts packages/playtest/__tests__/capture-session.spec.ts && pnpm test:templates` — Evidence: pending.
- [ ] AC-3 [local]: `atSteps` supports `gte`/`gt`/`lt`/`lte`/`equals`/`notEquals`/`textIncludes`/`changed`, `screenshot: true` resolves to `step.label` (failing closed when unlabeled), and `threenative-playtest validate` checks scenarios in <50 ms without launching a browser while rejecting unknown keys and vacuous assertions — proof: `pnpm exec vitest run packages/playtest/__tests__/vacuous-assertion.spec.ts packages/playtest/__tests__/silent-drop.spec.ts packages/playtest/__tests__/evidence-required.spec.ts packages/playtest/__tests__/cli-usage.spec.ts` — Evidence: pending.
- [ ] AC-4 [local]: Every report includes structured phase `timings`, default non-perf reports stay <= 64 KB (deduplicating repeated telemetry console lines and gating `pipelineCensus`/`gameplaySeries`), `formatScenarioSummary` includes `{ id, expected, before, actual, atStep }` diffs, `probe --url` returns live entity/resource/input introspection in <1 s, and crash/blank/unobserved failures attach a compact doctor readout — proof: `pnpm exec vitest run packages/playtest/__tests__/assertion-report.spec.ts packages/playtest/__tests__/cli-classify.spec.ts packages/playtest/__tests__/artifact-files.spec.ts` — Evidence: pending.
- [ ] AC-5 [local]: Every starter kit under `packages/create-threenative/templates/` provides a valid `checkpoint-smoke` contract and `threenative-playtest explore` deterministically verifies universal invariants (zero errors/NaN, subject in-frame, non-black luminance, restart reset, asset manifest loads) across templates with repo gates green — proof: `pnpm test:templates && pnpm typecheck && pnpm lint && pnpm budgets && pnpm check:docs` — Evidence: pending.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| Batched tick execution, in-bridge path recording, `untilResource`, and `final-only` render | `threenative-playtest` scenario runner (`packages/playtest/src/runner/steps.ts`) -> `core` bridge `fixedStep`/`advance` (`packages/core/src/playtest.ts`, `packages/core/src/loop.ts`, `packages/playtest/src/three/bridge.ts`) | Replaces 1-tick-per-IPC loop in `advanceFixedStep` and 10-tick `samplePathPosition` polling with chunked `advance(n)` | AC-1 |
| Warm `Xvfb` + `Chromium` batch reuse with per-scenario `BrowserContext` | Multi-scenario `threenative-playtest --scenario ...` invocations (`packages/playtest/src/runner/runner.ts:1010-1071`) | Replaces per-scenario cold Xvfb + Chromium launch/teardown with batch-scoped reuse | AC-2 |
| `atSteps` comparator parity, `screenshot: true`, and `<50 ms` `validate` CLI | `loadPlaytestScenario` (`packages/playtest/src/assertion-schema.ts`), evaluators, and `threenative-playtest validate` (`packages/playtest/src/runner/cli.ts`) | Extends `atSteps` and `screenshot` validation; adds zero-browser static pre-flight | AC-3 |
| Timed `<= 64 KB` reports, `expected/actual` diffs, live `probe`, and auto-doctor | `buildReport` / `runner.ts`, `formatScenarioSummary` (`scenario-summary.ts`), `threenative-playtest probe`, and failure diagnostics (`cli.ts`, `doctor.ts`) | Replaces unbounded console/telemetry dumps and opaque failure IDs with slim timed reports and live bridge probe | AC-4 |
| Kit `checkpoint-smoke` contract and deterministic `explore` invariant runner | `packages/create-threenative/templates/*/kit.json` + `threenative-playtest explore` (`packages/playtest/src/runner/cli.ts`) | Gives every kit a verified smoke baseline and catches framing, lighting, reset, and asset load defects | AC-5 |

## Execution Phases

#### Phase 1: Batched tick execution, warm batch browser reuse, early-stop, and final-only render
**Status:** NOT STARTED
**Files:** `packages/playtest/src/runner/steps.ts`, `packages/playtest/src/runner/runner.ts`, `packages/playtest/src/runner/bridgeClient.ts`, `packages/playtest/src/runner/browserSession.ts`, `packages/playtest/src/three/bridge.ts`, `packages/playtest/src/scenario.ts`, `packages/core/src/loop.ts`, `packages/core/src/playtest.ts`, `packages/playtest/__tests__/`, `packages/core/__tests__/playtest.spec.ts`
**Implementation:** Batch `advanceFixedStep` up to `drawEvery` boundaries with in-bridge path/sight-line sampling when asserted; hoist Xvfb, capture lock, and Chromium (with persistent batch shader cache) across `runStandalonePlaytests` using fresh `BrowserContext`s per scenario; implement `untilResource` early-stop inside `bridge.advance` and explicit `"render": "final-only"` for non-visual scenarios. Verify paired A/B speedup on the 12,000-tick racing workload and 5-scenario batch without regressing visual/perf controls.
- [ ] Batch `advanceFixedStep`, reuse warm `Xvfb` + `Chromium` across scenario batches, and ship `untilResource` + `render: "final-only"` hitting >= 5x long-scenario and >= 2.5x batch speedups with unchanged verdicts — proof: `pnpm --filter @threenative/playtest build && pnpm exec vitest run packages/playtest/__tests__/ packages/core/__tests__/playtest.spec.ts && pnpm test:playtest` — covers AC-1, AC-2.

#### Phase 2: Schema parity, fast validate, slim timed reports, live probe, and auto-doctor diagnostics
**Status:** NOT STARTED
**Files:** `packages/playtest/src/assertion-schema.ts`, `packages/playtest/src/assertion-evaluators.ts`, `packages/playtest/src/evaluators/`, `packages/playtest/src/runner/cli.ts`, `packages/playtest/src/runner/runner.ts`, `packages/playtest/src/runner/scenario-summary.ts`, `packages/playtest/src/runner/doctor.ts`, `packages/playtest/__tests__/`
**Implementation:** Support `gte`/`gt`/`lt`/`lte`/`equals`/`notEquals`/`textIncludes`/`changed` in `atSteps` and `screenshot: true` (using `step.label`, failing closed if unlabeled); add `<50 ms` `threenative-playtest validate` subcommand; emit phase `timings` and cap default reports at `<= 64 KB` by collapsing repeated telemetry console lines and gating heavy arrays behind explicit `artifacts`/perf assertions; include `{ id, expected, before, actual, atStep }` diffs in summaries; implement `threenative-playtest probe --url` and auto-attach compact `doctor` output on crash/blank/unobserved failures.
- [ ] Ship `atSteps` comparator parity, `screenshot: true`, `<50 ms` `validate`, timed `<= 64 KB` reports with expected/actual diffs, `<1 s` `probe --url`, and auto-doctor diagnostics — proof: `pnpm --filter @threenative/playtest build && pnpm exec vitest run packages/playtest/__tests__/vacuous-assertion.spec.ts packages/playtest/__tests__/silent-drop.spec.ts packages/playtest/__tests__/evidence-required.spec.ts packages/playtest/__tests__/assertion-report.spec.ts packages/playtest/__tests__/cli-classify.spec.ts packages/playtest/__tests__/cli-usage.spec.ts packages/playtest/__tests__/artifact-files.spec.ts` — covers AC-3, AC-4.

#### Phase 3: Universal kit checkpoint-smoke contract and deterministic invariant explorer
**Status:** NOT STARTED
**Files:** `packages/create-threenative/templates/*/kit.json`, `packages/create-threenative/templates/*/playtests/`, `packages/create-threenative/src/`, `packages/create-threenative/__tests__/`, `packages/playtest/src/runner/cli.ts`, `packages/playtest/src/runner/explore.ts`, `packages/playtest/__tests__/`
**Implementation:** Define the canonical `checkpoint-smoke` contract in every starter kit (`kit.json` + `playtests/checkpoint-smoke.playtest.json`) backed by a universal bridge smoke fallback in `@threenative/playtest`; implement deterministic `threenative-playtest explore --url [--seed]` driving bound `InputMap` actions, pause, and restart while checking errors, NaN transforms, viewport framing bounds, non-black luminance, restart reset, and manifest asset loading; validate across all templates and full repository gates.
- [ ] Add `checkpoint-smoke` across all starter kits and ship deterministic `threenative-playtest explore`, passing all template playtests and repo gates — proof: `pnpm test:templates && pnpm typecheck && pnpm lint && pnpm budgets && pnpm check:docs` — covers AC-5.
