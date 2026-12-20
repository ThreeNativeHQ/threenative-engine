---
prd_contract: v1
---

# PRD-1023 — Whole-game requests route to the right starter kit

**Status:** OPEN (2026-12-20)
**Priority:** P2 — PRD-1022 measured recall@5 0.700 on its frozen set, and whole-game requests scored only 0.400: "platformer" returned `platform-fighter` and "shooter" returned `portal-puzzle`. The owner rule says a request that names a game or genre a kit covers starts from that kit.
**Complexity:** 4 (MEDIUM) — ranking in `packages/engine-mcp/src/index.ts`, kit `aliases`/`genre` data, one new frozen fixture and its spec. No risk override.
**Owner:** João
**Depends on:** PRD-1022 (done). Epic row 12 in [engine foundations](engine-foundations/README.md).

## Context

PRD-1022 recorded nine misses on `search-unseen-requests-2.json`. Three are general defects, not vocabulary:

1. Whole-game asks pick a neighbouring kit (`platformer` → `platform-fighter`, `shooter` → `portal-puzzle`). Kit `genre` and `aliases` exist in `kit.json` for this lookup.
2. `capabilitySearchKey` deduplicates a sibling export into its parent, so `TouchControls` vanished behind `clampStickDelta`.
3. Player words for an effect (`jolt the screen`, `turbo flame`, `engine roar`, `bob in water`) do not reach the capability. The fix is authored player vocabulary on the capability source (the manifest `situations` and `aliases` the build reads), written from what the capability does, not from any query.

PRD-1022's frozen set is now spent (measured once, misses public). It becomes tuning data with the PRD-1002 sets. A new set measures this PRD.

Out of scope: hosted embeddings, playability, other lanes' files.

**Frozen 2026-12-20.** Fixture sha256: `c6815558cd366936dc41733b744b327de7a4bf0a899bfe1663021f4f71252ae7`. This hash covers all 30 `heldout` rows in `search-unseen-requests-3.json` before any search runs on them. `search-unseen-3.spec.ts` asserts this hash against both the fixture and this line.

## Acceptance Criteria

- [ ] AC-1: A new frozen fixture `search-unseen-requests-3.json` holds 30 natural requests (six per genre, at least two whole-game asks per genre), passes the PRD-1002 disjointness rules against every earlier set, and its sha256 was committed before any search on it. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen-3.spec.ts` and the freeze commit.
- [ ] AC-2: Every shipped kit is the top result for a plain whole-game ask built from its own `genre` and each `aliases` word, and sibling exports keep their own row. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search.spec.ts` (new red/green cases).
- [ ] AC-3: Recall@5 on the new frozen set is ≥0.80 after one measurement, or the honest number and every miss are recorded; PRD-865, PRD-1002 and PRD-1022 floors stay green. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-gold.spec.ts packages/engine-mcp/__tests__/search-unseen.spec.ts packages/engine-mcp/__tests__/search-unseen-2.spec.ts packages/engine-mcp/__tests__/search-unseen-3.spec.ts packages/engine-mcp/__tests__/search-tuning.spec.ts`.

## Execution Phases

#### Phase 1: Freeze the new set
**Status:** OPEN
- [ ] Write, validate and commit `search-unseen-requests-3.json` with its sha256 here, before any search on it. proof: AC-1 spec and commit SHA.

#### Phase 2: Fix the three defect classes on tuning data
**Status:** OPEN
- [ ] Whole-game asks route by kit `genre` and `aliases` ahead of near-name kits, red/green. proof: AC-2 spec run.
- [ ] Sibling exports keep their own search row, red/green. proof: AC-2 spec run.
- [ ] Authored player vocabulary on the capability source for the effect gaps, each phrase describing the capability's behaviour, manifest rebuilt. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-tuning.spec.ts`.

#### Phase 3: Measure once and lock
**Status:** OPEN
- [ ] Measure the new frozen set once, record recall@1, recall@5, MRR and misses, and lock the floor. proof: AC-3 spec run.

## Decisions

- 2026-12-20 (coordinator): The PRD-1022 frozen set is spent and becomes tuning data. A new frozen set measures this PRD.
