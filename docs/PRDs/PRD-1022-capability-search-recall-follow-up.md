---
prd_contract: v1
---

# PRD-1022 — Capability search finds broad user requests

**Status:** OPEN (2026-12-20)
**Priority:** P2 — PRD-1002 measured recall@5 0.700 (21/30) on 30 frozen unseen user requests, below the epic's ≥0.80 target, so broad requests still miss their capability or starter kit.
**Complexity:** 5 (MEDIUM) — ranking change in `packages/engine-mcp/src/index.ts` (or manifest data it reads), one new frozen fixture and its spec. No risk override.
**Owner:** João
**Depends on:** PRD-1002 (done), PRD-865 (done). Epic row 12 in [engine foundations](engine-foundations/README.md): "Scope a new search follow-up only if broad requests still miss."

## Context

PRD-1002 froze 30 natural requests (`search-unseen-requests.json`, sha256 `c9ebfd7b`), measured 0.633 at recall@5, then added a stop-word list and a 29-entry player-vocabulary synonym table tuned on a separate 30-row tuning set. Its one permitted re-measure gave recall@1 0.433 and recall@5 0.700. Review round 2 removed 22 synonym entries that only served the frozen set. A synonym table per word does not scale and drifts toward the fixture. This PRD fixes the cause, not single words: the scorer must connect a player's words to the capability's meaning.

The PRD-1002 frozen set was measured twice and its misses are recorded, so it is now spent. It becomes tuning data here. A new set measures the result.

Out of scope: network or hosted embedding services (the MCP server runs offline in a user's project), playability, other lanes' files.

## Solution

1. **Freeze a new measurement set first.** `packages/engine-mcp/__tests__/fixtures/search-unseen-requests-2.json`: 30 hand-written user requests, six in each of the five genres used by PRD-1002. Same `IGoldRow` shape, same disjointness rules (no query repeats PRD-865 gold, the recall corpus, PRD-1002 frozen or tuning sets), and no phrase copied from manifest `situations` or `aliases`. Commit it with its sha256 in the fixture and this PRD before any search runs on it.
2. **Diagnose the misses on the tuning data.** Tuning data = PRD-1002 frozen set + PRD-1002 tuning set. Classify each miss: vocabulary gap, kit-versus-capability ordering, field weighting, tokenisation (plural, verb forms) or a wrong label.
3. **Fix the cause class, not words.** Choose the smallest general change that the classification supports, for example light stemming, field weights for `aliases`/`genre`/`situations`, kit `aliases` and `genre` matched on whole-game asks, or authored `situations` written from the capability's behaviour (not from any query). Each change is red/green on the tuning data. No entry may exist only to make one query rank.
4. **Measure the new set once.** Record recall@1, recall@5, MRR and every miss here. Lock the measured floor in a spec. Keep PRD-865's held-out floor and both PRD-1002 floors green.

**Frozen 2026-12-20.** Fixture sha256: `e59b2643a25ae5aa1dcd1675b4ee988d97605704e6f203c4093f200325672c43`. This hash covers all 30 `heldout` rows in `search-unseen-requests-2.json` before any search runs on them. `search-unseen-2.spec.ts` asserts this hash against both the fixture and this line.

## Acceptance Criteria

- [x] AC-1: The new fixture holds 30 natural requests (six per genre), every expected id exists in `capabilities.json`, the disjointness rules hold, and its sha256 was committed before the first measurement. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen-2.spec.ts` and the freeze commit. Evidence: 3/3 tests pass; 30 rows (6 per genre), 0 unknown ids, 0 query overlaps across PRD-865 gold, the recall corpus, PRD-1002 frozen and tuning sets, 0 copied manifest phrases, sha256 `e59b2643a25ae5aa1dcd1675b4ee988d97605704e6f203c4093f200325672c43` frozen before any search ran on it.
- [ ] AC-2: A general ranking change lands red/green on the tuning data, with no query-specific entry. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-tuning.spec.ts` and the miss classification in Decisions.
- [ ] AC-3: Recall@5 on the new frozen set is ≥0.80 after one measurement, or the honest number and every miss are recorded. PRD-865 and PRD-1002 floors stay green. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-gold.spec.ts packages/engine-mcp/__tests__/search-unseen.spec.ts packages/engine-mcp/__tests__/search-unseen-2.spec.ts packages/engine-mcp/__tests__/search-tuning.spec.ts`.

## Execution Phases

#### Phase 1: Freeze the new set
**Status:** DONE (2026-12-20, sha256 `e59b2643`)
- [x] Write, validate and commit `search-unseen-requests-2.json` with its sha256 here, before any search on it. proof: AC-1 spec and commit SHA. Evidence: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen-2.spec.ts` passed 3/3 with no search calls; frozen sha256 `e59b2643a25ae5aa1dcd1675b4ee988d97605704e6f203c4093f200325672c43`.

#### Phase 2: Diagnose and fix on tuning data
**Status:** OPEN
- [ ] Classify every tuning miss by cause and record the counts in Decisions. proof: the table in Decisions.
- [ ] Land the general ranking change red/green on the tuning data. proof: AC-2 spec run.

#### Phase 3: Measure once and lock
**Status:** OPEN
- [ ] Measure the new frozen set once, record recall@1, recall@5, MRR and misses, and lock the floor. proof: AC-3 spec run.

## Decisions

- 2026-12-20 (coordinator): The PRD-1002 frozen set is spent after two measurements and becomes tuning data. A new frozen set measures this PRD.
