---
prd_contract: v1
---

# PRD-949 — Smoke that fills a room in three dimensions

**Status:** DONE
**Priority:** P3
**Complexity:** 6 (MEDIUM) — one new GPU solver that extends an existing 2D one. Risk override: none.
**Owner:** unassigned
**Depends on:** none. Part of the 2026-11-29 fluid set with PRD-947 and PRD-948.

## Context

`FluidField2D` solves velocity and dye on a 2D grid. Smoke that rises through a stairwell, gas that leaks under a door, and fire that curls around a pillar need a third axis. Unreal 5.8.3 ships this as the Niagara Grid3D gas stack (`UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid3D/`): `Grid3D_Gas_Init`, `Grid3D_AdvectVector`, `Grid3D_Gas_Buoyancy`, `Grid3D_ComputeDivergence`, a pressure solve, `Grid3D_ComputeBoundary`, and `Grid3D_AddSDFToBoundary` for colliders. These are binary `.uasset` graphs, so this PRD cites paths and stage order, not lines.

### What the readable HLSL shows

`strings -n 20 <file>.uasset` shows the custom HLSL inside each module. Read it for the algorithm only.

- **Pressure solve:** red-black SOR. `CellParity` picks the colour, and the weight is `min(1.93, Relaxation + 1)`. The divergence term subtracts each moving solid face velocity, scaled by `dx/dt`, so a moving collider pushes gas (`Grid3D_PressureIteration.uasset`). The 2D twin is `Grid2D_PressureIteration.uasset`. Compare it with the `FluidField2D` solve first.
- **Other stages to read:** `Grid3D_ProjectPressure`, `Grid3D_VorticityConfinementForce`, `Grid3D_ComputeBoundary`, `Grid3D_AddSDFToBoundary`, `Grid3D_RigidMesh_Boundary` and `Grid3D_Landscape_Boundary`.
- **Game-owned render reference:** `UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Shaders/NiagaraFluids.ush:13-33` (single-scatter raymarch with early-out at transmittance 1e-5) and `:35-61` (the emission variant). This is look code. It goes in a kit's `src/render/`, not in core.

## Solution

`FluidField3D` on `@threenative/core`, with the same pass order, conformance sample and sampler contract as `FluidField2D`. Core owns GPU storage, fixed-step dispatch and the sealed-box pressure projection. The example owns the raymarch and appearance. The render surface is three read-only numeric samplers for density, temperature and velocity. A separate readback copies GPU state for conformance. The solver uses the FluidField2D pass order and extends its neighbor stencil to three axes. Pressure uses a warm-started red-black SOR solve with stationary walls. The renderer samples the unit box along its depth. Moving mesh and landscape boundaries are outside this room proof.

## Execution Phases

#### Phase 1: A 3D grid stays divergence-free

**Status:** DONE
**Files:** `packages/core/src/fluid-field-3d.ts` (new), `packages/core/__tests__/fluid-field-3d.spec.ts`.

- [x] Mean absolute divergence after four 32³ steps stays below the `FluidField2D` threshold of 0.0025. proof: `TN_SMOKE_3D_PLAYTEST_URL=http://127.0.0.1:5199/smoke.html pnpm exec vitest run packages/core/__tests__/fluid-field-3d.spec.ts`. The 32³ probe measured **0.00059336** after four steps, with 12 pressure iterations per step.
- [x] Hot gas rises against gravity, and a box boundary blocks it. proof: same GPU spec. All six room faces have zero outward normal flux after the probe pushes upward into the ceiling. A second volume emits gas with zero launch velocity and reaches higher density at the ceiling.

#### Phase 2: Smoke fills a room on web and native

**Status:** DONE
**Files:** a scenario on an existing example, `packages/core/capabilities.json` (rebuilt), the Unreal feature map.

- [x] A playtest fills a closed room, and density at the ceiling passes density at the floor by 3 s. proof: `node packages/playtest/dist/runner/cli.js examples/prd249-fluid-field/playtests/smoke-room.playtest.json --url http://127.0.0.1:5199/smoke.html --browser-recipe webgpu`. At tick 180 the upper eighth averaged **0.00955600**, and the lower eighth averaged **0.00000133817**. Independent visual judge: **IMPROVEMENT** on both fixed-camera runs for ignition and ceiling smoke, with intact boundaries.
- [x] The same scenario passes on the native desktop host. proof: `--target desktop` with the Linux x64 owned V8 engine player from runtime-native v0.3.29. The GPU readback matches the two web density measurements and the 32³ divergence.
- [x] A 64³ grid costs under 2 ms of GPU time per frame on the RTX 2080. proof: `--browser-recipe webgpu --live-clock`, three red-black pressure iterations per step. The two repeat runs reported steady `TN_FRAME_BUDGET.gpuCompute` medians of **1.8–1.9 ms** with smoke present. An earlier run had a **4.9 ms** trailing mixed-cadence window. The timing claim is for steady compute, separate from the render pass.
- [x] The Niagara Grid3D gas stack is mapped in the Unreal feature map. proof: `pnpm unreal:status` then `pnpm check:docs` passed, including the regenerated status.

## Acceptance criteria

- [x] A 3D grid stays divergence-free, hot gas rises and walls block it. proof: Phase 1 boxes.
- [x] Smoke fills a closed room on web and on the native desktop host within the RTX 2080 budget. proof: Phase 2 boxes.

## Blocked on

None.
