# PRD-999 — Strata preview runs on Scriptw, measured against V8

**Status:** OPEN — binding gaps found, no compiled build yet.
**Priority:** P1 — the owner asked for Strata on Scriptw with a measured before/after (2026-12-16).
**Complexity:** 8 (HIGH) — Scriptw bindings (2), owned-engine C++ (3), world-cell streaming (2), paired timing (1).
**Owner:** João
**Depends on:** PR #924 (Scriptw kit parity) and PR #937 (PRD-998 Strata loop), both merged into the measuring tree.

## Context

`examples/strata-terrain-preview` is the largest scene the engine ships: streamed world cells, scanned props,
VSM shadows, water and a sky. Midway, Starlance, a large outdoor game and all 37 kits already run on Scriptw (PR #924).
Strata does not. The first packaging run (`run.mjs --player examples/strata-terrain-preview/src/game.ts
--canvas --package`) stops in bindings generation.

Gaps measured on 2026-12-16 (tree `67547fce75` + #937):

| Gap | Where | Kind |
| --- | --- | --- |
| `three/tsl#element` | `render/props/propMaterials.ts:186` | TSL export (fixed locally in `tsl.mjs`) |
| `three/tsl#PCFShadowFilter` | `render/sky/sky.ts:158`, three.js path only | TSL export (fixed locally in `tsl.mjs`) |
| `three#Intersection` type | `diagnostics.ts:537,619` | declaration-only type, needs a bound shape |
| `RenderTarget.textures` (`Texture[]`), `.samples` | `render/water/waterProof.ts:251,416` | MRT binding |
| `DirectionalLightShadow.shadowNode` | `render/sky/sky.ts:198` | binding |
| `Object3D.sun`, `DirectionalLight.dispose` | `render/sky/sky.ts:424,427` | game-side expando, binding |
| `MeshStandardNodeMaterial.setupLightingModel` | `render/props/propMaterials.ts:244` | custom lighting model: C++ |
| `Mesh.raycast` intersections | `render/ground/terrain.ts:1452` | `TN_NATIVE_UNSUPPORTED_RAYCAST_INTERSECTIONS` |
| `Group.prewarmed`, `.readinessAt`, `.whenSpawnReady` | `render/props/propWorld.ts:656,676`, `sceneProps.ts:173` | core world-cell expandos |

Later waves (TypeScript compile, runtime) are expected and not yet measured.

## Solution

Close the gaps in the Scriptw spike and the owned engine, never in the example, then measure both arms with the
paired driver (TN_PLAYER_METRICS `cpuFrameCpuMs`, ABBA, same engine libraries) and a presented-frame run on the
RTX 2080 when the desktop is quiet.

## Phases

### Phase 1 — Bindings

- [ ] Land the `element` and `PCFShadowFilter` TSL exports with a Scriptw spec.
- [ ] Bind `Intersection` as the native picker's shape for game files.
- [ ] Bind `RenderTarget.textures`/`.samples`, `DirectionalLightShadow.shadowNode`, `DirectionalLight.dispose`.
- [ ] Carry the world-cell group fields (`prewarmed`, `readinessAt`, `whenSpawnReady`) and `Object3D.sun`.
- [ ] Bindings generation passes for `examples/strata-terrain-preview/src/game.ts`.

### Phase 2 — Engine

- [ ] `setupLightingModel` custom lighting on the owned engine, with a conformance case.
- [ ] `Mesh.raycast` intersections on the owned engine, with a contract test.
- [ ] Strata packages `JS_FREE_OK`.

### Phase 3 — Play

- [ ] A Strata playtest scenario passes on the Scriptw player (RTX 2080, `Backend: Vulkan`, `--draw-every 1`).
- [ ] A visual judge returns NEUTRAL or IMPROVEMENT against the V8 player at the same pose.

### Phase 4 — Measure

- [ ] Paired CPU run (ABBA, at least 3 rounds) on the same scenario: report p50/p95 `cpuFrameCpuMs` per arm.
- [ ] Presented-frame p50/p95 on the RTX 2080 in a quiet window, or the reason it did not run.

## Acceptance

- [ ] Strata runs JS-free on Scriptw and passes its scenario.
- [ ] The before/after table is in this PRD with the commands that produced it.
