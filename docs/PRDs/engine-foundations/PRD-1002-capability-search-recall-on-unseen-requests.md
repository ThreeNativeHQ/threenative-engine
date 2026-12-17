# PRD-1002 — Capability search recall on unseen requests

**Status:** DONE — 30 unseen user requests frozen before measurement (sha256 `6835adf5`) and measured with the PRD-865 eval path at recall@1 0.800 (24/30) and recall@5 0.967 (29/30), above the ≥80% top-five target; no ranking change was needed.
**Priority:** P2 — broad user requests may still miss the capability or starter kit they need; this PRD measures top-1 and top-5 recall on 30 frozen unseen requests and targets ≥80% top-five recall.
**Complexity:** 2 (LOW) — one frozen fixture and one spec reusing the PRD-865 eval path; a ranking change in `packages/engine-mcp` only if the frozen measurement misses the target.
**Owner:** João
**Depends on:** PRD-865 (done)

## Context

PRD-865 put `engine_search_capabilities` on a log-derived 150-row gold set (100 dev / 50 held-out) and locked its held-out floor. Those labels came from real logs, so they reward the vocabulary already present in the manifest's `situations` and `aliases`. A broad-request spot check of 1/5 top-one is too small to generalize, and the epic's pristine-game precondition (PRD-881) now holds, so row 12 of the engine-foundations epic asks for a new, unseen measurement rather than another pass over the same logs.

The engine now indexes 739 capabilities and 35 starter kits (`packages/core/capabilities.json`). A user asks for a game genre ("make me a game like Crash Bandicoot") or a focused mechanic ("add a double jump"), not for a manifest phrase. This PRD freezes 30 such requests across five genres before measuring them, so the number cannot be tuned into place, and reports honest top-one and top-five recall.

Out of scope: other lanes' PRDs, a new scorer design, and playability. Playability is only reported separately if a playable brief is run; no brief is run here.

## Solution

1. **Frozen fixture first.** `packages/engine-mcp/__tests__/fixtures/search-unseen-requests.json` holds 30 hand-written user requests, six in each of five genres: platformer, shooter/fps, kart/racing, collectathon/adventure and rain. Rows use the PRD-865 `IGoldRow` shape (`version: 1`, `heldoutSha256`, `rows`), with `id` `unseen.<genre>.<n>`, `kind` `request` for a whole-game ask or `mechanic` for a focused one, and `expect` listing expected capability symbols or starter kit names read by hand from `capabilities.json`. The rows are disjoint from PRD-865's 150-row `search-gold.json` and the `capability-recall` corpus. The fixture's sha256 is recorded below before any search is run on it.
2. **Measure with the existing eval path.** `packages/engine-mcp/__tests__/search-unseen.spec.ts` loads the fixture through `loadGoldSet` and scores it with `reportArm` from `scripts/capability-search-ab.ts` (recall@1, recall@5, MRR). A thin wrapper folds a response's `starterKits` ahead of its `results` rows so a kit expectation ranks at the lead answer the tool actually returns; PRD-865's fixture, rows and metrics are unchanged. The measured number and every miss are recorded in this PRD.
3. **Only fix ranking if the target is missed.** Target is recall@5 ≥ 0.80 on the frozen 30. If it is met, record the result and finish. If not, write a separate tuning set (never the frozen 30), add red/green tests for the ranking fix in `packages/engine-mcp`, re-measure the frozen set exactly once without editing its labels, and keep PRD-865's locked held-out floor green.

**Frozen 2026-12-16.** Fixture sha256: `6835adf5eb15f32d8f3795fe879ace8e51dde32894e48b78a6b45e5b33414d74` — sha256 of the 30 `heldout` rows as written, asserted by `search-unseen.spec.ts` against both the fixture and this line.

```mermaid
flowchart LR
  F[search-unseen-requests.json<br/>30 hand-labelled user requests] --> S[search-unseen.spec.ts]
  A[packages/engine-mcp<br/>engine_search_capabilities] --> S
  AB[reportArm from<br/>capability-search-ab.ts] --> S
  S --> M[recall@1 and recall@5<br/>recorded in PRD]
```

## Acceptance Criteria

- [x] AC-1: The frozen fixture holds 30 user requests, six each for platformer, shooter/fps, kart/racing, collectathon/adventure and rain; every expected id exists in `capabilities.json` as an entry symbol or starter kit name; and no query repeats a query in PRD-865's `search-gold.json` or the `capability-recall` corpus. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: 4/4 tests in `search-unseen.spec.ts` pass; 30 rows, 6 per genre, 0 unknown expected ids, 0 query overlap with the 150-row search-gold and 150-row recall corpus.
- [x] AC-2: Top-1 and top-5 recall of `engine_search_capabilities` on the frozen set are measured with the PRD-865 eval path and recorded in this PRD, and top-five recall meets the ≥0.80 target (or records the honest number after the single permitted ranking fix). proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: recall@1 0.800 (24/30), recall@5 0.967 (29/30), MRR 0.869; floors locked at recall@1 ≥ 0.80 and recall@5 ≥ 0.95, both green (8/8 tests with search-gold).

## Execution Phases

#### Phase 1: Freeze the 30 unseen requests
**Status:** DONE — 30 rows frozen in commit `84c67ecdf9` before any search ran on them.
**Files:** `packages/engine-mcp/__tests__/fixtures/search-unseen-requests.json` (new).
- [x] The fixture holds 30 rows, six in each of the five genres, every query hand-written and disjoint from PRD-865's and the recall corpus's queries, every expected capability or kit id present in `capabilities.json`, and `search-unseen.spec.ts` proves the shape, the labels and the disjointness. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: 4/4 tests pass; 30 rows, 6 per genre (platformer, shooter/fps, kart/racing, collectathon/adventure, rain), 0 unknown ids, 0 query overlap with search-gold (150 rows) and the capability-recall corpus (150 rows).
- [x] The fixture is frozen and committed before any search is run on it, with its sha256 recorded in the fixture and this PRD and asserted by the spec against both. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: commit `84c67ecdf9` froze the fixture and PRD before the first measurement; sha256 `6835adf5eb15f32d8f3795fe879ace8e51dde32894e48b78a6b45e5b33414d74` asserted in the fixture and this PRD.

#### Phase 2: Measure top-1 and top-5 recall on the frozen set
**Status:** DONE — measured once on the frozen 30 right after the freeze commit, scorer unchanged.
**Files:** `packages/engine-mcp/__tests__/search-unseen.spec.ts` (recall cases and locked floor).
- [x] The frozen set is measured once with the PRD-865 `reportArm` path, and recall@1, recall@5, MRR and the list of misses are recorded in this PRD. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: recall@1 0.800 (24/30), recall@5 0.967 (29/30), MRR 0.869; by kind: request 6 rows 1.000 / 1.000, mechanic 24 rows 0.750 / 0.958. Top-5 miss: `unseen.platformer.4` (rank -1); other top-1 misses: `unseen.platformer.6` (rank 3), `unseen.shooter.2` (1), `unseen.kart.4` (1), `unseen.kart.6` (2), `unseen.rain.2` (1).
- [x] Top-five recall reaches the ≥0.80 target and the measured floor is locked by a test that fails if a later change drops it. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — Evidence: 0.967 ≥ 0.80; floors locked at recall@1 ≥ 0.80 and recall@5 ≥ 0.95 in `search-unseen.spec.ts`; `search-unseen.spec.ts` + `search-gold.spec.ts` 8/8 tests pass.

#### Phase 3: Fix ranking only if the frozen measurement misses the target
**Status:** NOT NEEDED — Phase 2 measured recall@5 0.967 ≥ 0.80 on the frozen set. No tuning set, no scorer change and no re-measure were needed; the two conditional boxes this phase carried are moot and deleted per R4 (see Decisions).

## Decisions

- 2026-12-16 (agent): All 30 unseen rows use `split: "heldout"` so `loadGoldSet`, `heldoutHash` and `reportArm` from PRD-865 accept the fixture unchanged; the fixture's own `heldoutSha256` freezes all 30 rows.
- 2026-12-16 (agent): Starter kit ids are expected answers for whole-game asks. The measurement wrapper places `starterKits` ahead of `results`, matching the lead position the tool payload gives a kit; PRD-865's gold metrics are not touched.
- 2026-12-16 (agent): No playable brief is run, so playability is not measured here and is reported separately only if a brief is run later.
- 2026-12-16 (agent): Phase 2 met the target on the first frozen measurement (recall@5 0.967 = 29/30, recall@1 0.800 = 24/30, MRR 0.869), so no ranking fix was made; the frozen labels were never edited. The only harness edit after the freeze is `loadGoldSet` accepting starter-kit ids and the optional `starterKits` type on `IArmSearchResponse`; the scorer in `packages/engine-mcp/src/index.ts` is untouched, and the kit-first measurement wrapper lives in `search-unseen.spec.ts`. Phase 3's two boxes were deleted as moot (R4).
