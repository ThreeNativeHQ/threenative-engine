# PRD-904 — Android conformance runs in two shards on one APK, and the tiny integration lanes share one setup

**Status:** IN PROGRESS
**Priority:** P2 — the Android emulator parity job (34–44 min) is the wall-time floor of every full board; both boxes are implemented locally and still need one live run.
**Complexity:** 6 (MEDIUM); risk override: HIGH — changes a required native receipt.
**Owner:** CI tooling
**Depends on:** [PRD-903](../BLOCKED/requires-next-release/PRD-903-cut-release-deploy-and-ci-time-by-fixing-carry-and-cutting-duplicate-and-junk-tests.md)

## Context

Split out of PRD-903 Phase 3 on 2026-11-21 (owner chose "review lane only" for PRD-903, and this work needs native CI runs to prove).

- `android-emulator-parity` in `.github/workflows/native-platforms.yml` builds the APK and then runs all 110 active conformance cases serially at about 14.5 s each (26.5 min of the 34–44 min job, run `44878180530`).
- `run-conformance.mjs --only-tests` already selects a subset.
- Two shards cannot each build their own APK: `scripts/ci-native-receipts.mjs` requires every executed row's `runtimeLibraries.x86_64` to equal one `artifactSha256`, and it validates the report against the full `conformance/registry.json`.
- Six `integration/*` web lanes (`csg`, `ik`, `playstation`, `decals`, `fluid-collision`, `exposure`) run 0.5–1.5 min each and each pay full checkout, install and queue setup.

## Solution

1. One job builds the APK and uploads it. Two shard jobs download it, boot the emulator and run `--only-tests` halves of the registry. A merge job joins the two partial reports into one full report, then runs the existing parity ledger, `check-lane-blocks.mjs` and the receipt writer on it, so the receipt contract does not change.
2. The six small integration lanes run as steps of one job, and `scripts/ci-integration-scope.mjs` keeps one receipt key per lane.

## Acceptance Criteria

- [ ] AC-1 [shared]: A full board's Android parity wall time is 25 min or less (baseline 34–44 min), with the same 110 executed cases and a valid native receipt. proof: a `native-platforms` run ID and `pnpm ci:speed record && pnpm ci:speed show` — Evidence: open, not met. Green run `49707992354` (2026-12-16): Android chain **31.5 min** from the V8 payload start to the merged receipt (payload 0.9, APK 6.2, shards 12.3/13.7/12.7, merge 1.3 min); its critical path ran about 22 min, and the shards waited 3.8–10 min for a hosted runner after the APK finished. The receipt is valid (run `49676393997`: 117 passed, 0 failed, 47 blocked). The remaining gap is runner queue, not test time.

## Execution Phases

#### Phase 1: Shard Android conformance on one APK
**Status:** COMPLETE

- [x] The APK producer, the shard jobs and the report merge pass `ci-native-receipts.mjs` with one `artifactSha256`. proof: `pnpm exec vitest run scripts/__tests__/ci-native-chain.spec.ts scripts/__tests__/ci-native-profile.spec.ts scripts/__tests__/ci-structure.spec.ts` and one green `native-platforms` run — covers AC-1.
  - Partial (2026-12-15, verified locally in PRD-987 and live in run `49646963767`): `android-parity-host` builds one conformance APK, publishes `native-android-prebuilt` (same native runtime libraries extracted from that APK for both shards) and a receipt-proof archive; `android-parity-shards` (matrix 0/1) runs `--only-tests` halves on emulators and uploads partial reports; `android-emulator-parity` merges the halves through `packages/runtime-native/conformance/merge-reports.mjs`, runs the existing ledger/check-lane-blocks and writes the receipt against the producer APK and build provenance; qualification/fixture/structure tests pass (8 files / 365 tests on PRD-987). Live run `49646963767`: both `Android emulator visual parity shard 0/1` jobs succeeded (117 passed, 0 failed, 47 blocked), the APK producer and desktop/Android chain started without waiting for the web reference; the merge job's receipt step found the producer proof tar had omitted `merged_native_libs` (shell tested paths before `tar -C`; fixed) and the shard loop was trimmed (single device ABI, extract only the runtime library, remove the 2 s uninstall pause). Re-run pending for the green merge receipt.
  - Done (2026-12-16, live run `49676393997`, head `8a39718435`): `native-platforms / Android emulator visual parity` (job 153046650638) merged the shard reports to **117 passed, 0 failed, 47 blocked, 0 unexpectedly blocked** and wrote receipt `ci-native-receipt-49676393997-1-android-emulator-parity-single` (`conclusion: success`, `artifactSha256` `572be9190ff97d80553a5fe39befcd37d97d7e996bd2f28e4e2daf1e3a0e7536`, equal to `runtimeLibraries.x86_64` on all 117 executed rows); `Native required coverage receipt` succeeded. Two fixes made it green: the shards' downloaded `android/prebuilt/` is now in `packages/runtime-native/.gitignore` (run `49657889784` failed the receipt on `provenance.dirty: true`), and the lane now runs **three** shards on the one APK (`index % 3`): run `49657889784`'s two shards took 16.5 and 22.5 min on runners of different speed, this run's three took 15.2, 13.2 and 12.5 min. Local proof: `ci-native-qualification`, `ci-native-chain`, `ci-structure`, `ci-needs`, `ci-efficiency`, `ci-runner-admission`, `ci-native-preparation`, `ci-native-profile`, `wait-for-artifact`, `workspace-dist-cache` (10 files / 438 tests) passed.

#### Phase 2: One setup for the tiny integration lanes
**Status:** COMPLETE

- [x] The six small `integration/*` lanes run in one job and every lane keeps its receipt key. proof: `pnpm exec vitest run scripts/__tests__/ci-integration-scope.spec.ts` and one green `integration` run — covers AC-1.
  - Done (2026-12-15, verified locally in PRD-987 and live in `integration` run 49646963767): `csg`, `ik`, `playstation`, `decals`, `fluid-collision` and `exposure` are six lane-gated steps of one `small` job (`integration / standalone lanes`) sharing one checkout, pnpm install, workspace-dist build and Chromium install; each lane keeps its path filter, its step names and its `integrationJobNamesByLane` key, and a failed lane does not cancel the others. `ci-integration-scope.mjs` parses a single root condition with multiple lane gates and keeps the one-receipt-per-job inventory; `ci-runner-admission.mjs` routes the bundle as `integration:small` (41 total instances: 26 ci + 8 integration + 7 native). `ci-integration-scope.spec.ts` (98 tests), `ci-runner-admission.spec.ts`, `ci-leg-carry.spec.ts`, `ci-integration-receipts.spec.ts`, `ci-structure.spec.ts` (206 tests) and the broad CI contract set (415 tests) pass. Live: `integration / standalone lanes` (job 152913392859) and `integration / Verify required integration receipts` (job 152926825593) both succeeded in run 49646963767.
