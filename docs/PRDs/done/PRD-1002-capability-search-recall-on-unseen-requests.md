# PRD-1002 — Capability search recall on unseen requests

**Status:** DONE — 30 fresh natural user requests frozen before measurement (sha256 `c9ebfd7b`), measured with the PRD-865 eval path at recall@1 0.333 / recall@5 0.633, fixed on a separate tuning set (recall@5 0.633 → 0.967 on tuning), and re-measured once on the frozen set at recall@1 0.600 (18/30) / recall@5 0.867 (26/30), above the ≥80% top-five target.
**Priority:** P2 — broad user requests may still miss the capability or starter kit they need; this PRD measures top-1 and top-5 recall on 30 frozen unseen requests and targets ≥80% top-five recall.
**Complexity:** 2 (LOW) — one frozen fixture, one tuning fixture and two specs reusing the PRD-865 eval path, plus a stop-word and player-vocabulary expansion in `packages/engine-mcp/src/index.ts`.
**Owner:** João
**Depends on:** PRD-865 (done)

## Context

PRD-865 put `engine_search_capabilities` on a log-derived 150-row gold set (100 dev / 50 held-out) and locked its held-out floor. Those labels came from real logs, so they reward the vocabulary already present in the manifest's `situations` and `aliases`. A broad-request spot check of 1/5 top-one is too small to generalize, and the epic's pristine-game precondition (PRD-881) now holds, so row 12 of the engine-foundations epic asks for a new, unseen measurement rather than another pass over the same logs.

The engine now indexes 739 capabilities and 35 starter kits (`packages/core/capabilities.json`). A user asks for a game genre ("make me a Mario-style platformer") or a focused mechanic ("my hero should be able to leap twice"), not for a manifest phrase. This PRD freezes 30 such requests across five genres before measuring them, so the number cannot be tuned into place, and reports honest top-one and top-five recall. Review round 1 rejected an earlier fixture because several mechanic queries paraphrased manifest situations; that fixture was replaced with fresh natural user wording, frozen before re-measurement.

Out of scope: other lanes' PRDs, a new scorer design, and playability. Playability is only reported separately if a playable brief is run; no brief is run here.

## Solution

1. **Frozen fixture first.** `packages/engine-mcp/__tests__/fixtures/search-unseen-requests.json` holds 30 hand-written user requests, six in each of five genres: platformer, shooter/fps, kart/racing, collectathon/adventure and rain. Rows use the PRD-865 `IGoldRow` shape (`version: 1`, `heldoutSha256`, `rows`), with `id` `unseen.<genre>.<n>`, `kind` `request` for a whole-game ask or `mechanic` for a focused one, and `expect` listing expected capability symbols or starter kit names read by hand from `capabilities.json`. No query repeats a query in PRD-865's 150-row `search-gold.json` or the `capability-recall` corpus (normalised comparison). The fixture's sha256 is recorded below before any search is run on it.
2. **Measure with the existing eval path.** `packages/engine-mcp/__tests__/search-unseen.spec.ts` loads the fixture through `loadGoldSet` and scores it with `reportArm` from `scripts/capability-search-ab.ts` (recall@1, recall@5, MRR). A thin wrapper folds a response's `starterKits` ahead of its `results` rows so a kit expectation ranks at the lead answer the tool actually returns; PRD-865's fixture, rows and metrics are unchanged. The measured number and every miss are recorded in this PRD.
3. **Only fix ranking if the target is missed.** Target is recall@5 ≥ 0.80 on the frozen 30. The first frozen measurement was 0.633, so a separate 30-row tuning fixture (`search-tuning-requests.json`) drove a red/green ranking change in `packages/engine-mcp/src/index.ts`: common grammar words are now stop words and a general player-vocabulary synonym expansion maps user words (`hero`, `leap`, `lives`, `boxes`, `swoosh`, `raindrop`, `rumble`, …) onto manifest vocabulary. The frozen fixture was not edited; the frozen set was re-measured once after the fix.

**Frozen 2026-12-16.** Fixture sha256: `c9ebfd7bfdd4ed5f8248ad1cb3983b1bdb88bf0f31b4c5db1b42e0a25eef5344` — sha256 of the 30 `heldout` rows as written, asserted by `search-unseen.spec.ts` against both the fixture and this line. This supersedes the first frozen set (`6835adf5`), which was rejected in review round 1 because its mechanic phrasing paraphrased manifest `situations`.

```mermaid
flowchart LR
  F[search-unseen-requests.json<br/>30 natural user requests] --> S[search-unseen.spec.ts]
  A[packages/engine-mcp<br/>engine_search_capabilities] --> S
  AB[reportArm from<br/>capability-search-ab.ts] --> S
  S --> M[recall@1 and recall@5<br/>recorded in PRD]
  T[search-tuning-requests.json<br/>30 separate tuning requests] --> TS[search-tuning.spec.ts]
  TS --> A
```

## Acceptance Criteria

- [x] AC-1: The frozen fixture holds 30 user requests, six each for platformer, shooter/fps, kart/racing, collectathon/adventure and rain; every expected id exists in `capabilities.json` as an entry symbol or starter kit name; and no query repeats a query in PRD-865's `search-gold.json` or the `capability-recall` corpus. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: 4/4 tests pass; 30 rows, 6 per genre, 0 unknown expected ids, 0 normalised query overlap with the 150-row search-gold and 150-row recall corpus.
- [x] AC-2: Top-1 and top-5 recall of `engine_search_capabilities` on the frozen set are measured with the PRD-865 eval path and recorded in this PRD, and top-five recall meets the ≥0.80 target (or records the honest number after the single permitted ranking fix). proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: initial frozen measurement recall@1 0.333 (10/30), recall@5 0.633 (19/30), MRR 0.441; after the tuning-set fix and single re-measure recall@1 0.600 (18/30), recall@5 0.867 (26/30), MRR 0.691; floors locked at recall@1 ≥ 0.60 and recall@5 ≥ 0.85.

## Execution Phases

#### Phase 1: Freeze the 30 unseen requests
**Status:** DONE — 30 fresh natural rows frozen in commit `5750a039f5` before any search ran on them.
**Files:** `packages/engine-mcp/__tests__/fixtures/search-unseen-requests.json` (new).
- [x] The fixture holds 30 rows, six in each of the five genres, every query hand-written and disjoint from PRD-865's and the recall corpus's queries, every expected capability or kit id present in `capabilities.json`, and `search-unseen.spec.ts` proves the shape, the labels and the disjointness. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: 4/4 tests pass; 30 rows, 6 per genre (platformer, shooter/fps, kart/racing, collectathon/adventure, rain), 0 unknown ids, 0 normalised query overlap with search-gold (150 rows) and the capability-recall corpus (150 rows).
- [x] The fixture is frozen and committed before any search is run on it, with its sha256 recorded in the fixture and this PRD and asserted by the spec against both. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: commit `5750a039f5` froze the fixture and PRD hash before the first measurement; sha256 `c9ebfd7bfdd4ed5f8248ad1cb3983b1bdb88bf0f31b4c5db1b42e0a25eef5344` asserted in the fixture and this PRD; the fixture file is unchanged since that commit.

#### Phase 2: Measure top-1 and top-5 recall on the frozen set
**Status:** DONE — initial measurement before any ranking change, then one re-measurement after the Phase 3 fix; scorer unchanged during the initial measurement.
**Files:** `packages/engine-mcp/__tests__/search-unseen.spec.ts` (recall cases and locked floor).
- [x] The frozen set is measured with the PRD-865 `reportArm` path before any ranking change, and recall@1, recall@5, MRR and the list of misses are recorded in this PRD. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: initial measurement on the frozen set with the untouched scorer at `5750a039f5`: recall@1 0.333 (10/30), recall@5 0.633 (19/30), MRR 0.441; top-5 misses: `unseen.platformer.2`, `unseen.platformer.4`, `unseen.platformer.5`, `unseen.platformer.6`, `unseen.shooter.4`, `unseen.shooter.5`, `unseen.shooter.6`, `unseen.kart.2`, `unseen.kart.6`, `unseen.collectathon.3`, `unseen.rain.5`.
- [x] Top-five recall reaches the ≥0.80 target after Phase 3's fix and the measured floor is locked by a test that fails if a later change drops it. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: 0.867 ≥ 0.80 (26/30; recall@1 0.600 = 18/30, MRR 0.691; by kind: request 6/6 at 1.000 / 1.000, mechanic 24 rows 0.500 / 0.833); floors locked at recall@1 ≥ 0.60 and recall@5 ≥ 0.85 in `search-unseen.spec.ts`.

#### Phase 3: Fix ranking on a separate tuning set and re-measure once
**Status:** DONE — tuning fixture and red/green ranking change landed; frozen set re-measured once.
**Files:** `packages/engine-mcp/__tests__/fixtures/search-tuning-requests.json` (new), `packages/engine-mcp/__tests__/search-tuning.spec.ts` (new), `packages/engine-mcp/src/index.ts` (stop words + player-vocabulary expansion).
- [x] A separate tuning set disjoint from the frozen 30 reproduces the miss, the ranking fix is red first then green in `packages/engine-mcp`, and the frozen fixture is never edited. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-tuning.spec.ts` — Evidence: 30 natural tuning requests disjoint (normalised) from the frozen set, PRD-865 gold and the recall corpus; tuning red on the pre-fix scorer at recall@1 0.433 / recall@5 0.567 (test failed), green after the fix at recall@1 0.800 / recall@5 0.967 (29/30) under locked floors 0.75 / 0.90; frozen fixture unchanged since `5750a039f5`. The fix adds common grammar words to `STOP_WORDS` and `USER_QUERY_SYNONYMS` / `QUERY_SYNONYMS` / `expandedCapabilityTokens` in `capabilityQuery`, which maps general player words onto manifest vocabulary without changing the manifest or index.
- [x] After the fix the frozen set is re-measured exactly once and reaches the ≥0.80 top-five target, with PRD-865's locked held-out floor and the capability-recall budget green. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-gold.spec.ts packages/engine-mcp/__tests__/search-unseen.spec.ts packages/engine-mcp/__tests__/search-tuning.spec.ts` and `pnpm caps:recall` — Evidence: frozen re-measure 0.600 / 0.867 (26/30), MRR 0.691, top-5 misses `unseen.platformer.6` (`RigidBody3D`), `unseen.shooter.3` (`createMuzzleFlash`), `unseen.kart.4` (`GPUParticles3D` / `createSparkStreaks`), `unseen.collectathon.5` (`PointerEvents3D`); PRD-865 held-out 0.660 / 0.800 (floors 0.65 / 0.80), dev 0.680 / 0.910; `pnpm caps:recall` recallAtK 0.960000, rejectHits 11, exit 0; `packages/engine-mcp` suite 13 files, 253 passed / 1 skipped, exit 0.

## Decisions

- 2026-12-16 (agent): All 30 unseen rows use `split: "heldout"` so `loadGoldSet`, `heldoutHash` and `reportArm` from PRD-865 accept the fixture unchanged; the fixture's own `heldoutSha256` freezes all 30 rows.
- 2026-12-16 (agent): Starter kit ids are expected answers for whole-game asks. The measurement wrapper places `starterKits` ahead of `results`, matching the lead position the tool payload gives a kit; PRD-865's gold metrics are not touched.
- 2026-12-16 (agent): No playable brief is run, so playability is not measured here and is reported separately only if a brief is run later.
- 2026-12-16 (agent, after review round 1): The first fixture (`6835adf5`, measured 0.800 / 0.967) was rejected because at least 12 of its 24 mechanic queries paraphrased manifest `situations` and one named an internal template. It was replaced with 30 fresh natural user requests frozen as `c9ebfd7b` before re-measurement; the old result is discarded.
- 2026-12-16 (agent): The Phase 3 ranking fix is a stop-word expansion plus a general player-vocabulary synonym expansion in `capabilityQuery`, developed red/green only on the separate 30-row tuning fixture (never on the frozen set). It keeps PRD-865's held-out floor (0.660 / 0.800), the 140-case `search.spec.ts` and the capability-recall budget (0.960000) green; the frozen set was re-measured once after the fix. Honest top-one recall on the frozen set is 0.600 (18/30), and four requests still miss the top five (`unseen.platformer.6`, `unseen.shooter.3`, `unseen.kart.4`, `unseen.collectathon.5`); no further tuning was done against the frozen set.
