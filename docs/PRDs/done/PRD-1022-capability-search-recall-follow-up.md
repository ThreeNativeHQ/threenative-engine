---
prd_contract: v1
---

# PRD-1022: Capability search finds broad user requests

**Status:** DONE (2026-12-20). Frozen 30-row set (sha256 `e59b2643`, commit `ca6f5e064e`) was measured once after general ranking fixes (`7dda1502a5`): recall@1 0.567 (17/30), recall@5 0.700 (21/30), MRR 0.625, up from `origin/develop` baseline 0.500 / 0.633 / 0.548. The honest shortfall below 0.80 and all nine misses are recorded and locked.
**Priority:** P2 - PRD-1002 measured recall@5 0.700 (21/30) on 30 frozen unseen user requests, below the epic's >=0.80 target, so broad requests still miss their capability or starter kit.
**Complexity:** 5 (MEDIUM) - ranking change in `packages/engine-mcp/src/index.ts` (or manifest data it reads), one new frozen fixture and its spec. No risk override.
**Owner:** João
**Depends on:** PRD-1002 (done), PRD-865 (done). Epic row 12 in [engine foundations](../engine-foundations/README.md): "Scope a new search follow-up only if broad requests still miss."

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
- [x] AC-2: A general ranking change lands red/green on the tuning data, with no query-specific entry. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-tuning.spec.ts` and the miss classification in Decisions. Evidence: red before fix (3/5 failed, combined 60-row recall@5 0.817 [49/60]); green after general tokenisation, cross-phrase/cross-field corroboration, rare-term distinctiveness, and request-scope starter-kit fallback (6/6 pass, combined 60-row recall@5 0.883 [53/60], spent set 0.700 -> 0.800 [24/30], tuning set 0.933 -> 0.967 [29/30]; 0 new synonyms added).
- [x] AC-3: Recall@5 on the new frozen set is ≥0.80 after one measurement, or the honest number and every miss are recorded. PRD-865 and PRD-1002 floors stay green. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/search-gold.spec.ts packages/engine-mcp/__tests__/search-unseen.spec.ts packages/engine-mcp/__tests__/search-unseen-2.spec.ts packages/engine-mcp/__tests__/search-tuning.spec.ts`. Evidence: single measurement of frozen `search-unseen-requests-2.json` (`e59b2643`) on `7dda1502a5` gave recall@1 0.567 (17/30), recall@5 0.700 (21/30), MRR 0.625 (up from `origin/develop` 0.500 / 0.633 / 0.548; misses the 0.80 target; floors locked at 0.55 / 0.70); all 9 misses recorded below; PRD-865 `search-gold.spec.ts` (4/4), PRD-1002 `search-unseen.spec.ts` (4/4), `search-unseen-2.spec.ts` (4/4), `search-tuning.spec.ts` (6/6), `capability-recall.spec.ts` (20/20), and `pnpm caps:recall` (0.960000, rejectHits 10) all pass.

## Execution Phases

#### Phase 1: Freeze the new set
**Status:** DONE (2026-12-20, sha256 `e59b2643`, commit `ca6f5e064e`)
- [x] Write, validate and commit `search-unseen-requests-2.json` with its sha256 here, before any search on it. proof: AC-1 spec and commit SHA. Evidence: `pnpm exec vitest run packages/engine-mcp/__tests__/search-unseen-2.spec.ts` passed 3/3 with no search calls; frozen sha256 `e59b2643a25ae5aa1dcd1675b4ee988d97605704e6f203c4093f200325672c43` in commit `ca6f5e064e`.

#### Phase 2: Diagnose and fix on tuning data
**Status:** DONE (2026-12-20)
- [x] Classify every tuning miss by cause and record the counts in Decisions. proof: the table in Decisions. Evidence: 11 baseline top-5 misses across 60 tuning rows (9 in PRD-1002 spent set, 2 in PRD-1002 tuning set) classified below: vocabulary gap 6, field weighting / cross-phrase scoring 3, tokenisation 2 (plus tokenisation contributed to 8 of 11 misses), kit-versus-capability ordering 0 top-5 (1 top-1), wrong label 0 primary (1 partial overlap).
- [x] Land the general ranking change red/green on the tuning data. proof: AC-2 spec run. Evidence: `pnpm exec vitest run packages/engine-mcp/__tests__/search-tuning.spec.ts` went red (3 failed, combined recall@5 0.817) to green (6/6 pass, combined recall@5 0.883 [53/60]); `search.spec.ts` (140/140), `search-gold.spec.ts` (4/4), `search-unseen.spec.ts` (4/4), `references.spec.ts` (31/31, 1 skipped), `server.spec.ts` (30/30), `capability-recall.spec.ts` (20/20), and `pnpm caps:recall` (0.960000, rejectHits 10) all pass.

#### Phase 3: Measure once and lock
**Status:** DONE (2026-12-20)
- [x] Measure the new frozen set once, record recall@1, recall@5, MRR and misses, and lock the floor. proof: AC-3 spec run. Evidence: measured once on `7dda1502a5` with `reportArm` + `kitAwareArm`: recall@1 0.567 (17/30), recall@5 0.700 (21/30), MRR 0.625 (by kind: request 5 rows 0.400 / 0.400 / 0.400; mechanic 25 rows 0.600 / 0.760 / 0.670); baseline `origin/develop` was 0.500 / 0.633 / 0.548; 9 misses listed in Decisions; floors locked at 0.55 / 0.70 in `search-unseen-2.spec.ts` (4/4 pass).

## Decisions

- 2026-12-20 (coordinator): The PRD-1002 frozen set is spent after two measurements and becomes tuning data. A new frozen set measures this PRD.
- 2026-12-20 (agent): Baseline tuning diagnosis across the 60 tuning rows (30 PRD-1002 spent frozen rows plus 30 PRD-1002 tuning rows) showed 49/60 top-5 hits (0.817) and 11 top-5 misses. The table below classifies every miss by primary cause and contributing factor:

| Cause class | Primary count | Rows | Notes |
| --- | --- | --- | --- |
| Vocabulary gap | 6 | `unseen.platformer.4`, `unseen.platformer.6`, `unseen.shooter.6`, `unseen.kart.6`, `unseen.collectathon.3`, `unseen.rain.5` | Player terms did not appear in the target situations (`coin`/`screen`, `shove`/`tip`, `monster`/`corner`, `loop`/`track`, `blade`/`streak`, `boom`/`flash`). |
| Field weighting / cross-phrase scoring | 3 | `unseen.platformer.2`, `unseen.shooter.4`, `tuning.collectathon.5` | Single-phrase `bestField` dropped multi-situation matches (`click` + `drag` on `PointerEvents3D`), rejected single-word alias corroboration (`jump` on `CharacterBody3D`), and under-weighted concise `summary` matches (`streak` + `shot` on `TracerPool3D`). |
| Tokenisation (stop words and stemmer) | 2 | `unseen.platformer.5`, `tuning.kart.3` | `the` (df 555/774) and `my` were missing from `STOP_WORDS`, diluting 8 of 11 misses; `stem()` mangled `speed` to `spe` and `swing`/`spring` to `sw`/`spr`, and did not stem irregular plural `feet` to `foot`. |
| Kit-versus-capability ordering | 0 (1 top-1) | `unseen.rain.2` (rank 2) | Exact kit word `rain` ranked the `rain` kit ahead of `createRain` on a mechanic query; no top-5 miss. |
| Wrong label | 0 (1 partial) | `unseen.platformer.5` | `createImpactDust` ranked #1 and describes a landing dust puff, while the label expected `createDustCloud` or `GPUParticles3D`; fixing `feet` -> `foot` resolves `GPUParticles3D`. |

- 2026-12-20 (agent): General scorer fixes landed in `packages/engine-mcp/src/index.ts` (and bundled to `packages/core/mcp/engine-server.mjs`) with zero new synonyms and zero query-specific rules:
  1. Added missing English grammar words (`the`, `my`, pronouns, `instead`, `thing`, `goes`/`going`/`gone`/`went`) to `STOP_WORDS`.
  2. Hardened `stem()` with a vowel-in-stem guard on `-ing`/`-ed`, an `-eed` guard (`speed`/`speeds`), an `-us`/`-is` singular guard (`focus`, `radius`, `axis`), generalized English irregular plurals (`feet`/`foot`, `shelves`/`shelf`, `knives`/`knife`, etc.), and light `-ly` adverb stripping (`smoothly`, `slowly`, `automatically`).
  3. Added coherence-discounted multi-phrase situation corroboration and cross-field distinctiveness (requiring high-IDF corroboration `>= 3.0` and applying a `0.65` rescue discount so single coherent phrases keep rank-1 precision), plus rare-term distinctiveness (`df <= 4`, `rawIdf >= Math.log1p(1 / 0.006)`) for concise phrases (`<= 6` content words).
  4. Added a manifest-driven IDF starter-kit fallback (`lexicalStarterKits`) on `scope === "request"` when exact `kit.words` and `notOwned` do not match, using each kit's `name`, `title`, `words`, and `blurb` (`>= 2` high-IDF terms, score `>= 8`).
- 2026-12-20 (agent): Single measurement of frozen `search-unseen-requests-2.json` (`e59b2643`) on commit `7dda1502a5` (zero tuning after measurement):
  - Candidate `7dda1502a5`: recall@1 `0.567` (17/30), recall@5 `0.700` (21/30), MRR `0.625` (request 5 rows: 0.400 / 0.400 / 0.400; mechanic 25 rows: 0.600 / 0.760 / 0.670).
  - Pre-PRD baseline `origin/develop`: recall@1 `0.500` (15/30), recall@5 `0.633` (19/30), MRR `0.548` (request 5 rows: 0.200 / 0.200 / 0.200; mechanic 25 rows: 0.560 / 0.720 / 0.618).
  - Honest top-5 misses (9/30): `unseen2.platformer.1` (`platformer`; returned `platform-fighter`), `unseen2.platformer.2` (`CameraShake`; `jolt`/`screen` vocabulary gap), `unseen2.shooter.1` (`shooter`, `military-shooter`; returned `portal-puzzle`), `unseen2.shooter.4` (`createExplosionCloud`; other fire/smoke VFX ranked ahead), `unseen2.kart.2` (`TouchControls`; sibling export `clampStickDelta` deduplicated it via `capabilitySearchKey`), `unseen2.kart.3` (`createJetFlame`; `tailpipe`/`turbo` vocabulary gap), `unseen2.kart.5` (`AudioBus`; `engine roar`/`announcer voice` vocabulary gap), `unseen2.collectathon.3` (`Buoyancy3D`, `FluidForce3D`; `bob`/`sinking` vocabulary gap), `unseen2.rain.1` (`rain`; `storm`/`showers` absent from `rain` kit words/blurb).
  - No further scorer or fixture edits were made after this measurement. Pure lexical scoring lifted unseen recall@5 by +6.7 points (0.633 to 0.700) without overfitting, and the remaining gap is mainly vocabulary mismatch plus sibling deduplication (`clampStickDelta` vs `TouchControls`).
