# PRD-1002 — Capability search recall on unseen requests

**Status:** NOT STARTED — the unseen-request fixture is not frozen and no recall is measured yet.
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

**Frozen 2026-12-17.** Fixture sha256: `6835adf5eb15f32d8f3795fe879ace8e51dde32894e48b78a6b45e5b33414d74` — sha256 of the 30 `heldout` rows as written, asserted by `search-unseen.spec.ts` against both the fixture and this line.

```mermaid
flowchart LR
  F[search-unseen-requests.json<br/>30 hand-labelled user requests] --> S[search-unseen.spec.ts]
  A[packages/engine-mcp<br/>engine_search_capabilities] --> S
  AB[reportArm from<br/>capability-search-ab.ts] --> S
  S --> M[recall@1 and recall@5<br/>recorded in PRD]
```

## Acceptance Criteria

- [ ] AC-1: The frozen fixture holds 30 user requests, six each for platformer, shooter/fps, kart/racing, collectathon/adventure and rain; every expected id exists in `capabilities.json` as an entry symbol or starter kit name; and no query repeats a query in PRD-865's `search-gold.json` or the `capability-recall` corpus. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts`
- [ ] AC-2: Top-1 and top-5 recall of `engine_search_capabilities` on the frozen set are measured with the PRD-865 eval path and recorded in this PRD, and top-five recall meets the ≥0.80 target (or records the honest number after the single permitted ranking fix). proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts`

## Execution Phases

#### Phase 1: Freeze the 30 unseen requests
**Status:** NOT STARTED — the fixture is not written yet.
**Files:** `packages/engine-mcp/__tests__/fixtures/search-unseen-requests.json` (new).
- [ ] The fixture holds 30 rows, six in each of the five genres, every query hand-written and disjoint from PRD-865's and the recall corpus's queries, every expected capability or kit id present in `capabilities.json`, and `search-unseen.spec.ts` proves the shape, the labels and the disjointness. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts`
- [ ] The fixture is frozen and committed before any search is run on it, with its sha256 recorded in the fixture and this PRD and asserted by the spec against both. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts`

#### Phase 2: Measure top-1 and top-5 recall on the frozen set
**Status:** NOT STARTED — the fixture is not measured yet.
**Files:** `packages/engine-mcp/__tests__/search-unseen.spec.ts` (recall cases and locked floor).
- [ ] The frozen set is measured once with the PRD-865 `reportArm` path, and recall@1, recall@5, MRR and the list of misses are recorded in this PRD. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts` — result: to be recorded after the frozen fixture commit.
- [ ] Top-five recall reaches the ≥0.80 target and the measured floor is locked by a test that fails if a later change drops it. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen.spec.ts`

#### Phase 3: Fix ranking only if the frozen measurement misses the target
**Status:** NOT STARTED — only needed if Phase 2 measures recall@5 below 0.80.
**Files:** a separate tuning fixture/test plus `packages/engine-mcp/src/index.ts` if a fix is needed.
- [ ] If recall@5 is below 0.80, a separate tuning set disjoint from the frozen 30 reproduces the miss, and the ranking fix is red first then green in `packages/engine-mcp/__tests__/` without editing the frozen fixture. proof: `pnpm exec vitest run packages/engine-mcp` — result recorded after the fix.
- [ ] After any fix the frozen set is re-measured exactly once, reaches the ≥0.80 top-five target, and PRD-865's locked held-out floor stays green. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-gold.spec.ts packages/engine-mcp/__tests__/search-unseen.spec.ts`

## Decisions

- 2026-12-17 (agent): All 30 unseen rows use `split: "heldout"` so `loadGoldSet`, `heldoutHash` and `reportArm` from PRD-865 accept the fixture unchanged; the fixture's own `heldoutSha256` freezes all 30 rows.
- 2026-12-17 (agent): Starter kit ids are expected answers for whole-game asks. The measurement wrapper places `starterKits` ahead of `results`, matching the lead position the tool payload gives a kit; PRD-865's gold metrics are not touched.
- 2026-12-17 (agent): No playable brief is run, so playability is not measured here and is reported separately only if a brief is run later.
