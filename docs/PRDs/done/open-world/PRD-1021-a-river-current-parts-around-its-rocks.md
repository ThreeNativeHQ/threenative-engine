# PRD-1021 — A river current parts around its rocks

**Status:** DONE — engine bake and query (Phase 1) and the Strata preview consumer proof (Phase 2).
**Priority:** P2 — Rivers carry a swimmer at one uniform speed, and nothing tells a river material where foam trails behind a rock.
**Complexity:** 4 (MEDIUM) — 2 core files, 2 spec files; one consumer example in Phase 2. Risk override: none.
**Owner:** João
**Depends on:** none. Related: [PRD-580](../../../../packages/terrain/docs/PRDs/PRD-580-strata-starter-kit-art-bar.md) judges Strata water at 2/5 ("flat untextured … rivers").

## Context

The owner asked whether [maxliebscher/WateryJS](https://github.com/maxliebscher/WateryJS/tree/f749a140a42122c346f0d8afd407f4381f3f10ec) (MIT) is worth absorbing, then approved the one outcome the audit recommended (2026-12-18). The audit found most of WateryJS already ships (`WaterSurface3D`, `SpectralOcean`, Clearwater, Ultra/Sierra Water, `RippleField`, `ShallowWaterField`, `Buoyancy3D`, `FluidForce3D`). Its frame-owning renderer also throws on the owned engine. One portable piece was missing: `bakeReach` (`src/reach.js:183-330`), a steady channel current that divides one discharge across the channel by depth and bank friction, parts it around rocks, slows it in their lee and sheds a foam wake.

`WaterBodies.currentAt` (`packages/core/src/world-water-bodies.ts`) returned the ribbon's `flow` along the segment tangent at every point across the river.

## Solution

`IWaterBodiesOptions.obstacles` takes the world's rocks (`{ x, z, radius, resistance? }`). Each river with a rock inside its reach bakes its current once, at construction (`packages/core/src/world-river-current.ts`, adapted from `bakeReach`, circles only). The bake reads the bed from `field` when the game passes one, else it uses a flat 1 m bed across the channel width. `currentAt` then reads the baked along and across speeds, and the new `foamAt` reads the wake (0–1). A river with no rock in it keeps its uniform tangent flow, so no existing game changes. The MIT notice rides in the source header. The foam look stays in the game's `src/render/`.

### Phase 1 — engine

- [x] Bake the current around rocks and read it from `currentAt` and `foamAt`. proof: `packages/core/__tests__/world-water-bodies.spec.ts` 14/14 pass; red against `develop`'s `world-water-bodies.ts`: 5 failed / 9 passed (the 2 new tests that pass on both are flux and direction guards).
- [x] Match the donor algorithm. proof: a flat 4 m × 100 m channel with one 0.4 m rock, compared with WateryJS `bakeReach` at the same rows and columns (251 × 21): max abs difference 0 for along, across and foam.
- [x] Fail closed on a malformed rock and on a river that bakes past `RIVER_CURRENT_MAX_ROWS` (4096). proof: the "fails closed on a malformed rock" spec; the row cap throws `TN_WATER_BODIES_INVALID` by construction.
- [x] Make it findable by gameplay words. proof: `packages/engine-mcp/__tests__/river-current-discovery.spec.ts` 3/3 return `WaterBodies` first; against `develop`'s manifest none of the three did. `pnpm capabilities:check` fresh, `pnpm caps:recall` exit 0, capability reference in sync.

### Phase 2 — consumer proof

- [x] The Strata preview passes its forest river's `riverrock` placements as `obstacles` (`riverRocks` in `src/world/water.ts`, `?rocks=off` is the before arm). proof: `__tests__/river-rocks-current.spec.ts` on the committed-recipe forest bake: 318 rocks read, the mean speed just past each rock is below 0.6 of the uniform drift (probe: 0.208), 8/8 with `water-bodies-values.spec.ts`; `swim.playtest.json` `riverRocks` read 318 in the game and 0 under `?rocks=off` (2026-12-18, desktop RTX 2080, `--browser-recipe webgpu --headed`).
- [x] The current runs slower in a rock's lee in the running game. proof: `swim.playtest.json` `leeCurrent` (the installed `player.waterCurrent` just downstream of the river rock nearest the swim route) reads 0.461 m/s with rocks and 0.900 m/s under `?rocks=off`; the rocks-on run passes every assertion (exit 0; `swimDrift` 5.02 m, `swimExits` 2), and `?rocks=off` fails only `riverRocks` and `leeCurrent` (2026-12-19, RTX 2080 turing, `--browser-recipe webgpu --headed`).
  Fixed on the way: the default preview build stopped at `TN_CONFIG_MISSING` since #941 (the project plugin now always runs and `engine` is `threejs` unless `TN_ENGINE=threenative`; `build:engine` sets it), and the `in-river` step was 90 ticks short of the water (now 300).

## Decisions

- 2026-12-19, lead decision under the owner's "fix and wrap up": drawing foam from `foamAt` is left to the game's river material and is out of this PRD; no material reads it yet, so no visual judge ran. `foamAt` ships as data.

## Acceptance Criteria

- [x] AC-1: a river with rocks bakes a current that slows in their lee, keeps its discharge and sheds foam; a river without rocks is unchanged. proof: Phase 1 specs.
- [x] AC-2: one game consumes it and a playtest proves the drift. proof: Phase 2 (`leeCurrent` 0.461 vs 0.900 m/s).

## Integration Ledger

Public surface: `IWaterBodiesOptions.obstacles`, `WaterBodies.foamAt`, and the `IRiverObstacle` type on `@threenative/core/world`. The default behaviour is unchanged.

Cost on the forest river (318 rocks, 180 m): 708 rows x 129 columns, baked once at scene enter in 101 ms (warm, best of 6, desktop load average 118 on 2026-12-18). The bake now computes each row's frame once instead of searching the centreline per cell; the donor match stays exact.
