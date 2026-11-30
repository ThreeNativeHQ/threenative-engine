---
prd_contract: v1
---

# PRD-949 — Smoke that fills a room in three dimensions

**Status:** NOT STARTED
**Priority:** P3 — Every box is open: no 3D gas solver exists, and no shipped game has asked for one yet.
**Complexity:** 6 (MEDIUM) — one new GPU solver that extends an existing 2D one. Risk override: none.
**Owner:** unassigned
**Depends on:** none. Part of the 2026-11-29 fluid set with [PRD-947](PRD-947-pool-water-reflects-off-walls-and-takes-a-body-s-volume.md) and [PRD-948](PRD-948-water-that-floods-terrain-and-pushes-bodies.md).

## Context

`FluidField2D` solves velocity and dye on a 2D grid. Smoke that rises through a stairwell, gas that leaks under a door, and fire that curls around a pillar need a third axis. Unreal 5.8.3 ships this as the Niagara Grid3D gas stack (`UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid3D/`): `Grid3D_Gas_Init`, `Grid3D_AdvectVector`, `Grid3D_Gas_Buoyancy`, `Grid3D_ComputeDivergence`, a pressure solve, `Grid3D_ComputeBoundary`, and `Grid3D_AddSDFToBoundary` for colliders. These are binary `.uasset` graphs, so this PRD cites paths and stage order, not lines.

### What the readable HLSL shows

`strings -n 20 <file>.uasset` shows the custom HLSL inside each module. Read it for the algorithm only.

- **Pressure solve:** red-black SOR. `CellParity` picks the colour, and the weight is `min(1.93, Relaxation + 1)`. The divergence term subtracts each moving solid face velocity, scaled by `dx/dt`, so a moving collider pushes gas (`Grid3D_PressureIteration.uasset`). The 2D twin is `Grid2D_PressureIteration.uasset`. Compare it with the `FluidField2D` solve first.
- **Other stages to read:** `Grid3D_ProjectPressure`, `Grid3D_VorticityConfinementForce`, `Grid3D_ComputeBoundary`, `Grid3D_AddSDFToBoundary`, `Grid3D_RigidMesh_Boundary` and `Grid3D_Landscape_Boundary`.
- **Game-owned render reference:** `UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Shaders/NiagaraFluids.ush:13-33` (single-scatter raymarch with early-out at transmittance 1e-5) and `:35-61` (the emission variant). This is look code. It goes in a kit's `src/render/`, not in core.

## Solution

`FluidField3D` on `@threenative/core`, with the same pass order, conformance sample and sampler contract as `FluidField2D`. The game owns the volume render. Only density, temperature and velocity samplers leave core. Run `engine_search_capabilities` first, and reuse the `FluidField2D` kernels wherever a third axis is the only change.

## Execution Phases

#### Phase 1: A 3D grid stays divergence-free

**Status:** NOT STARTED
**Files:** `packages/core/src/fluid-field-3d.ts` (new), `packages/core/__tests__/fluid-field-3d.spec.ts`.

- [ ] Mean absolute divergence after four 32³ steps stays below the `FluidField2D` threshold of 0.0025. proof: `pnpm exec vitest run packages/core/__tests__/fluid-field-3d.spec.ts`
- [ ] Hot gas rises against gravity, and a box boundary blocks it. proof: same spec

#### Phase 2: Smoke fills a room on web and native

**Status:** NOT STARTED
**Files:** a scenario on an existing example, `packages/core/capabilities.json` (rebuilt), the Unreal feature map.

- [ ] A playtest fills a closed room, and density at the ceiling passes density at the floor by 3 s. proof: `node packages/playtest/dist/runner/cli.js <scenario>.playtest.json --browser-recipe webgpu`
- [ ] The same scenario passes on the native desktop host. proof: `--target desktop`
- [ ] A 64³ grid costs under 2 ms of GPU time per frame on the RTX 2080. proof: `TN_FRAME_BUDGET` from the playtest run
- [ ] The Niagara Grid3D gas stack is mapped in the Unreal feature map. proof: `pnpm unreal:status` then `pnpm check:docs`

## Blocked on

None.
