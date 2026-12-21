# PRD-1025: Dead trees and mushrooms in the shared library

**Status:** DONE (2026-12-21)
**Priority:** P3. No player is blocked. Two common requests return no realistic asset.
**Owner:** João

## Context

João asked to check the ProcThreeTree licence and absorb the useful, permitted gaps into the existing procedural library, biomes first. Source: <https://github.com/SamG-Coder/ProcThreeTree> at `2bb8c3a6348533b3d3d4b739ebeff6338530f264`, MIT, Copyright (c) 2026 SamG-Coder and contributors.

The realistic set had no standing dead, burnt or leafless tree and no fungus. The live catalog (13,766 rows) and Poly Haven and ambientCG searches confirmed both gaps.

| Donor part | Decision |
| --- | --- |
| Growth forms `winter`, `dead`, `charred` | Adapted onto Arbor's own skeletons as `condition` and `breakage` |
| Six ground fungi | Adapted as cover presets |
| Bracket fungi | Out. They need a host trunk |
| Snow and moss on trees | Out. `COLOR_0` cannot lighten a leaf texture, and snow is a game look |
| Common trees, grasses, ferns, crops, rocks, litter | Already covered |
| Willow, mangrove | Follow-up. Real gaps, but new Arbor presets and not a port |
| Prompt model (Apache-2.0), studies data and country tables (CC BY), editor, runtime | Excluded |

## Acceptance Criteria

- [x] AC-1 [local]: A search for dead trees or mushrooms returns `bakeVegetation`, and both render in the built Asset Library with their controls and exact bake call. proof: `nature-discovery.spec.ts` finds it by four new requests, and the built viewer drew 18 pages with no console error on an RTX 2080 (2026-12-21).
- [x] AC-2 [local]: Every bake that existed before keeps its bytes. proof: SHA-256 of all 67 presets, 3 levels, both texture modes, before and after. 402 of 402 are identical, 36 are new (2026-12-21).

## Execution Phases

#### Phase 1: Bake

- [x] `condition` and `breakage` on 22 trees, fail closed elsewhere. proof: `__tests__/tree-condition.spec.ts`, 9 passed. One test failed first on 148 limbs that floated above a burnt trunk, a defect the review found (2026-12-21).
- [x] Six fungi with `count` and `capColor`. proof: `__tests__/fungi.spec.ts`, 10 passed (2026-12-21).
- [x] Notices in the source, the package and each GLB. proof: both specs require the full MIT text, source address and revision in `asset.extras`, on oak in all three conditions and on all six fungi (the first version had the copyright line only). A one-time check of the 20 catalog GLBs and 37 option variants found it in each one, and the package tarball lists the licence file (2026-12-21).

#### Phase 2: Catalog and viewer

- [x] Biome rows, viewer controls, Docs call and 20 catalog rows. proof: `scripts/__tests__/seed-cf-procedural-catalog.spec.ts` and a viewer run. 10 passed, and the dry run wrote 81 valid GLBs and uploaded nothing (2026-12-21).
- [x] A fresh visual judge accepts the result against the living trees and existing cover. proof: the first review failed burnt spruce for floating limbs. The re-check on the fix passed, overall IMPROVEMENT. The ink cap is marginal: it reads mostly as smooth white caps (2026-12-21).

## Outside this PRD

- Publication to the shared library needs João's approval. This PRD ends at the no-upload dry run.
