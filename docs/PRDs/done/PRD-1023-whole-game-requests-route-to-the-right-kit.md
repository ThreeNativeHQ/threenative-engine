---
prd_contract: v1
---

# PRD-1023 — Whole-game requests route to the right starter kit

**Status:** DONE (2026-12-20). Frozen set (sha256 `c6815558`, commit `2e3eb0a34e`) measured once after the three class fixes (`7e00301c91`): recall@1 0.767 (23/30), recall@5 0.933 (28/30), MRR 0.840, meeting the >=0.80 target. Both top-five misses and every top-one rank are recorded below; floors are locked in `search-unseen-3.spec.ts`.
**Priority:** P2 — PRD-1022 measured recall@5 0.700 on its frozen set, and whole-game requests scored only 0.400: "platformer" returned `platform-fighter` and "shooter" returned `portal-puzzle`. The owner rule says a request that names a game or genre a kit covers starts from that kit.
**Complexity:** 4 (MEDIUM) — ranking in `packages/engine-mcp/src/index.ts`, kit `aliases`/`genre` data, one new frozen fixture and its spec. No risk override.
**Owner:** João
**Depends on:** PRD-1022 (done). Epic row 12 in [engine foundations](../engine-foundations/README.md).

## Context

PRD-1022 recorded nine misses on `search-unseen-requests-2.json`. Three are general defects, not vocabulary:

1. Whole-game asks pick a neighbouring kit (`platformer` → `platform-fighter`, `shooter` → `portal-puzzle`). Kit `genre` and `aliases` exist in `kit.json` for this lookup.
2. `capabilitySearchKey` deduplicates a sibling export into its parent, so `TouchControls` vanished behind `clampStickDelta`.
3. Player words for an effect (`jolt the screen`, `turbo flame`, `engine roar`, `bob in water`) do not reach the capability. The fix is authored player vocabulary on the capability source (the manifest `situations` and `aliases` the build reads), written from what the capability does, not from any query.

PRD-1022's frozen set is now spent (measured once, misses public). It becomes tuning data with the PRD-1002 sets. A new set measures this PRD.

Out of scope: hosted embeddings, playability, other lanes' files.

**Frozen 2026-12-20.** Fixture sha256: `c6815558cd366936dc41733b744b327de7a4bf0a899bfe1663021f4f71252ae7`. This hash covers all 30 `heldout` rows in `search-unseen-requests-3.json` before any search runs on them. `search-unseen-3.spec.ts` asserts this hash against both the fixture and this line.

## Acceptance Criteria

- [x] AC-1: A new frozen fixture `search-unseen-requests-3.json` holds 30 natural requests (six per genre, at least two whole-game asks per genre), passes the PRD-1002 disjointness rules against every earlier set, and its sha256 was committed before any search on it. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen-3.spec.ts` and the freeze commit. Evidence: 3/3 tests pass with no search call; 30 rows (6 per genre, 2 whole-game requests per genre), 0 unknown expected ids, 0 normalised query overlaps across search-gold, capability-recall corpus, PRD-1002 frozen and tuning sets and PRD-1022 frozen set, 0 copied manifest phrases, sha256 `c6815558cd366936dc41733b744b327de7a4bf0a899bfe1663021f4f71252ae7` frozen in commit `2e3eb0a34e` before any search ran on it.
- [x] AC-2: Every shipped kit is the top result for a plain whole-game ask built from its own `genre` and each `aliases` word, and sibling exports keep their own row. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search.spec.ts` (new red/green cases). Evidence: `search.spec.ts` 143/143 pass; new red/green cases went from platform-fighter/portal-puzzle and missing TouchControls to platformer/shooter/rain kits and both sibling rows; the shipped-kit word guard passes for every kit word; `search-tuning.spec.ts` 7/7 pass; PRD-1022 frozen set (now tuning data) moved recall@1 0.567 -> 0.767 and recall@5 0.700 -> 1.000; `pnpm caps:recall` passes at recallAtK 0.960000, rejectHits 10.
- [x] AC-3: Recall@5 on the new frozen set is ≥0.80 after one measurement, or the honest number and every miss are recorded; PRD-865, PRD-1002 and PRD-1022 floors stay green. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-gold.spec.ts packages/engine-mcp/__tests__/search-unseen.spec.ts packages/engine-mcp/__tests__/search-unseen-2.spec.ts packages/engine-mcp/__tests__/search-unseen-3.spec.ts packages/engine-mcp/__tests__/search-tuning.spec.ts`. Evidence: single measurement on `7e00301c91` gave recall@1 0.767 (23/30), recall@5 0.933 (28/30), MRR 0.840; by kind request 10 rows 1.000 / 1.000 / 1.000 and mechanic 20 rows 0.650 / 0.900 / 0.760; top-five misses `unseen3.platformer.6` and `unseen3.kart.4` recorded below; floors locked at recall@1 0.75 and recall@5 0.90 in `search-unseen-3.spec.ts`; PRD-865, PRD-1002, PRD-1022 and tuning floors stay green in the proof run.

## Execution Phases

#### Phase 1: Freeze the new set
**Status:** DONE (2026-12-20, sha256 `c6815558`, commit `2e3eb0a34e`)
- [x] Write, validate and commit `search-unseen-requests-3.json` with its sha256 here, before any search on it. proof: AC-1 spec and commit SHA. Evidence: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen-3.spec.ts` passed 3/3 with no search call; frozen sha256 `c6815558cd366936dc41733b744b327de7a4bf0a899bfe1663021f4f71252ae7` in commit `2e3eb0a34e`.

#### Phase 2: Fix the three defect classes on tuning data
**Status:** DONE (2026-12-20)
- [x] Whole-game asks route by kit `genre` and `aliases` ahead of near-name kits, red/green. proof: AC-2 spec run. Evidence: new `search.spec.ts` case failed on `platform-fighter` before the fix and passes with `platformer`; lexical kit fallback now gives genre/alias phrases coverage-weighted IDF priority, title corroboration and shared-stem token matching, dimension words like `3D` survive tokenisation, and the rain kit declares `weather`, `storm` and `rainy` aliases. `search.spec.ts` 143/143 pass including all shipped kit words; tuning set now routes the three kit misses (`platformer`, `shooter`, `rain`).
- [x] Sibling exports keep their own search row, red/green. proof: AC-2 spec run. Evidence: new `search.spec.ts` case failed with `TouchControls` absent and passes with both `TouchControls` and `clampStickDelta` rows after removing the `capabilitySearchKey` collapse; a second new case guards repeated sibling answers from crowding `subscribeUiState` out of the top five via a 0.7 duplicate-answer vote discount, keeping `pnpm caps:recall` at 0.960000 (144/150, rejectHits 10) and `search.spec.ts` at 143/143.
- [x] Authored player vocabulary on the capability source for the effect gaps, each phrase describing the capability's behaviour, manifest rebuilt. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-tuning.spec.ts`. Evidence: new effect-vocabulary test failed before the source edits and passes (7/7); added situations/aliases on `CameraShake`, `createJetFlame`, `AudioBus`, `Buoyancy3D`, `FluidForce3D` and `createExplosionCloud` in `packages/core/src/index.ts`, `packages/core/src/vfx/index.ts` and `packages/physics/src/index.ts`; rebuilt `packages/core/capabilities.json` with `pnpm capabilities:sync`; copied the rebuilt MCP bundle to `packages/core/mcp/engine-server.mjs`; AC-1 copied-phrase check still passes.

#### Phase 3: Measure once and lock
**Status:** DONE (2026-12-20)
- [x] Measure the new frozen set once, record recall@1, recall@5, MRR and misses, and lock the floor. proof: AC-3 spec run. Evidence: measured once on `7e00301c91` with `reportArm` + `kitAwareArm`: recall@1 0.767 (23/30), recall@5 0.933 (28/30), MRR 0.840 (request 10 rows 1.000 / 1.000 / 1.000; mechanic 20 rows 0.650 / 0.900 / 0.760); 2 top-five misses and all 7 non-top-one rows listed in Decisions; floors locked at 0.75 / 0.90 in `search-unseen-3.spec.ts`; `pnpm exec vitest run` on the five AC-3 specs passes.

## Decisions

- 2026-12-20 (coordinator): The PRD-1022 frozen set is spent and becomes tuning data. A new frozen set measures this PRD.
- 2026-12-20 (agent): Whole-game kit routing now scores each kit's genre/alias phrases with IDF and phrase coverage, corroborates matching request words against the kit title, matches shared word stems such as `platform`/`platformer`, preserves dimension tokens like `3D`, and adds `weather`/`storm`/`rainy` as natural rain-kit aliases. Generic or not-owned requests still return no kit.
- 2026-12-20 (agent): Removed the `capabilitySearchKey` collapse in `searchMechanics`, so every sibling export keeps its own search row; `TouchControls` now returns beside `clampStickDelta`. A repeated identical answer (same import path, summary and situations) votes at 0.7 for its second and later sibling, which restored the PRD-865 recall corpus row `brief.physics-puzzle.8` (`subscribeUiState`) to the top five and kept `caps:recall` at 0.960000 / rejectHits 10 without collapsing any row.
- 2026-12-20 (agent): Authored player vocabulary lives in capability source JSDoc and the rebuilt manifest, not in query rules. Each phrase describes what the capability does (screen jolt, turbo flame, sound category, bobbing float, explosive fireball); none copies a frozen query, checked by `search-unseen-3.spec.ts` and `search-tuning.spec.ts`.
- 2026-12-20 (agent): Single measurement of frozen `search-unseen-requests-3.json` (`c6815558`) on commit `7e00301c91` (zero tuning after measurement):
  - recall@1 `0.767` (23/30), recall@5 `0.933` (28/30), MRR `0.840`; request 10 rows 1.000 / 1.000 / 1.000; mechanic 20 rows 0.650 / 0.900 / 0.760.
  - Top-five misses (2/30): `unseen3.platformer.6` (`RigidBody3D`; returned `BudgetLadder`, `CharacterBody3D`, `AnimationPlayer`, `Heightfield`, `reconcileMirroredClips`), `unseen3.kart.4` (`PathFollow3D`; returned `loftSections`, `VehicleBody3D`, `createWindStreaks`).
  - Other non-top-one rows (5/30): `unseen3.shooter.4` rank 1, `unseen3.kart.5` rank 1, `unseen3.collectathon.5` rank 1, `unseen3.rain.5` rank 1, `unseen3.rain.4` rank 4.
  - No unseen-3-driven scorer, vocabulary or fixture edit followed this measurement; the later duplicate-answer discount that restored `caps:recall` was checked to leave every unseen-3 rank and all three metrics identical. Floors are locked at recall@1 0.75 and recall@5 0.90 in `search-unseen-3.spec.ts`.
