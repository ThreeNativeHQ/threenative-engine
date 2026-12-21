# PRD-1025: Dead trees and mushrooms in the shared library

**Status:** IN PROGRESS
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

- [ ] AC-1 [local]: A search for dead trees or mushrooms returns `bakeVegetation`, and both render in the built Asset Library with their controls and exact bake call. proof: Phase 1 and Phase 2 boxes.
- [ ] AC-2 [local]: Every bake that existed before keeps its bytes. proof: SHA-256 of all 67 presets, 3 levels, both texture modes, before and after.

## Execution Phases

#### Phase 1: Bake

- [ ] `condition` and `breakage` on 22 trees, fail closed elsewhere. proof: `__tests__/tree-condition.spec.ts`
- [ ] Six fungi with `count` and `capColor`. proof: `__tests__/fungi.spec.ts`
- [ ] Notices in the source, the package and each GLB. proof: both specs read `asset.copyright`

#### Phase 2: Catalog and viewer

- [ ] Biome rows, viewer controls, Docs call and 20 catalog rows. proof: `scripts/__tests__/seed-cf-procedural-catalog.spec.ts` and a viewer run
- [ ] A fresh visual judge accepts the result against the living trees and existing cover. proof: verdict on the PR

## Blocked on

- Publication to the shared library needs João's approval. The no-upload dry run is the last step here.
