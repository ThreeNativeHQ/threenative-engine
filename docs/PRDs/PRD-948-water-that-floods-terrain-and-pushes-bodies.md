---
prd_contract: v1
---

# PRD-948 — Water that floods terrain and pushes the bodies in it

**Status:** NOT STARTED
**Priority:** P2 — Every box is open: no capability lets water flow over terrain (dam break, flood, a river that pours into a pit), and no fluid pushes a physics body back.
**Complexity:** 7 (HIGH) — new GPU solver, physics coupling across two packages, native proof. Risk override: none.
**Owner:** unassigned
**Depends on:** none. [PRD-947](PRD-947-pool-water-reflects-off-walls-and-takes-a-body-s-volume.md) covers the closed pool.

## Context

The owner asked for "all fluid physics capabilities" (2026-11-29). The fluid inventory on that date:

| Fluid behavior | Engine today |
|---|---|
| 2D gas and dye grid (smoke, wind) | ✅ `FluidField2D` |
| Particle liquid (pour, splash, dam break in a box) | ✅ `FluidParticles3D`, with sphere and box colliders the water flows around |
| Surface ripples, ocean, analytic waves | ✅ `RippleField`, `SpectralOcean`, `WaveField` |
| Baked river and lake queries | ✅ `WaterBodies` (`@threenative/core/world`) |
| A body floats on a height source | ✅ `Buoyancy3D` (`@threenative/physics`), one way only |
| A swimmer carried by a current | ✅ `CharacterBody3D` `waterCurrent` |
| **Water flows over a heightfield and floods it** | ❌ none |
| **Fluid pushes a rigid body** | ⚠️ unverified for `FluidParticles3D` colliders, ❌ for every grid solver |
| 3D gas volume | ❌ none, see [PRD-949](PRD-949-smoke-that-fills-a-room-in-three-dimensions.md) |

Unreal 5.8.3 solves terrain water with the Niagara Fluids shallow-water stack. These are binary `.uasset` graphs, so this PRD cites paths and stage order, not lines:

- Stage order (`UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid2D/ShallowWater/`): `Grid2D_SW_Init`, `Grid2D_Init_BottomCapture`, `Grid2D_SW_Source`, `Grid2D_SW_Advect`, `Grid2D_SW_UpdateVelocity`, `Grid2D_SW_UpdateDepthGrid`, `Grid2D_SW_FilterOvershoot`, then the `Extrapolate*` stages.
- Two-way coupling: `Grid2D_SW_CollisionForce` and `Grid2D_SW_UpdateCollisions`. Grid3D carries `Grid3D_ChaosBuoyancyForce` and `Grid3D_ExternalObjectBuoyancyForce`.
- A window that follows the camera: `Grid2D_SW_MovingWindow_ShiftWaterGrid` and `Grid2D_SW_MovingWindow_ShiftVelocityGrid`. `RippleField.recenter` already uses this pattern.
- The query a game reads: velocity, height and depth per cell (`UE 5.8.3: Engine/Plugins/Experimental/Water/Source/Runtime/Public/BakedShallowWaterSimulationComponent.h:43,60`). The domain is valid only with positive cells and size (`:38-40`).

Borrow the stage order, the data layout and the guards. Do not copy the code.

### What the readable HLSL shows

`strings -n 20 <file>.uasset` shows the custom HLSL inside each module. Read it for the algorithm only.

- **Grid layout:** a staggered (MAC) grid. Velocity x sits on the right face and velocity y on the top face of each cell. The per-cell attributes are `WaterDepth`, `WaterHeight` (`BottomContour + WaterDepth`), `BottomContour`, `IsCollider` and `CollisionVelocity` (`Grid2D_SW_UpdateVelocity.uasset`).
- **Velocity step:** face velocity changes by `dt/dx · Gravity` times the height difference across the face. A collider face takes the collider velocity. Speed clamps at `Emitter.MaxVelocity` (`Grid2D_SW_UpdateVelocity.uasset`).
- **Depth step:** depth changes by the divergence of the upwind depth times the face velocity, capped by `Emitter.MaxDepth` and a `DepthLimiter`. Depth fades to the bottom contour near the domain edge through a `smoothstep` falloff (`Grid2D_SW_UpdateDepthGrid.uasset`).
- **Overshoot filter:** each axis pulls depth toward the non-negative mean of itself and each neighbour, by `OvershootFilterFactor`. This stops the ringing at wet/dry fronts (`Grid2D_SW_FilterOvershoot.uasset`).
- **Body into water:** `Grid2D_SW_DistributeOverlapVolume.uasset`, the same step that PRD-947 uses for `displace`.
- **Water into body:** `UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid3D/Grid3D_ChaosBuoyancyForce.uasset` integrates the cell pressure over each solid boundary face (`FaceArea = dx²`), which gives one force and one torque per body.
- **Pontoon buoyancy defaults** (C++, line-citable): `UE 5.8.3: Engine/Plugins/Experimental/Water/Source/Runtime/Public/BuoyancyTypes.h:298-308` (`BuoyancyCoefficient` 0.1, `BuoyancyDamp` 1000, `MaxBuoyantForce` 5e6, `WaterVelocityStrength` 0.01, `MaxWaterForce` 1e4), `:222-235` (`DragCoefficient` 20, `DragCoefficient2` 0.01, `AngularDragCoefficient` 1, `MaxDragSpeed` 15). The force functions are `BuoyancyComponentSimulation.h:239` (`ComputeWaterForce`) and `:306` (`ComputeBuoyancy`). `Buoyancy3D.ts` cites none of them today. Compare its defaults with these before you write `FluidForce3D`.

## Solution

- **`ShallowWaterField`** in `@threenative/core/world`: a GPU height-and-velocity grid over the game's `Heightfield`, advanced at a fixed step. `source`, `drain`, `recenter`, and `sample(x, z)` return `{ height, depth, velocity }`. The game owns every look. The query shape matches `WaterBodies`, so physics and rendering read one store.
- **Coupling** in `@threenative/physics`: a `FluidForce3D` that reads a fluid's depth and velocity under each hull point and applies drag plus buoyancy at the fixed step. `Buoyancy3D` is its precedent. The body writes its volume back into the field (`displace`, the PRD-947 method), so a boat pushes a bow wave.
- Run `engine_search_capabilities` before the first file. Reuse `GPUReadback` for CPU samples and `ComputeDrivenRegistry` for dispatch.

## Execution Phases

#### Phase 1: Water floods a heightfield

**Status:** NOT STARTED
**Files:** `packages/core/src/world/shallow-water-field.ts` (new), `packages/core/__tests__/shallow-water-field.spec.ts`.

- [ ] A water column released on a flat heightfield conserves total volume to 0.1% after 600 steps. proof: `pnpm exec vitest run packages/core/__tests__/shallow-water-field.spec.ts`
- [ ] Water released above a basin comes to rest at one level, with no cell deeper than the rim. proof: same spec
- [ ] An invalid domain (zero cells, zero size, a non-finite source) throws a named error. proof: same spec

#### Phase 2: Fluid pushes a body, and the body pushes back

**Status:** NOT STARTED
**Files:** `packages/physics/src/fluid-force.ts` (new), `packages/physics/__tests__/fluid-force.spec.ts`.

- [ ] A crate in a `ShallowWaterField` current reaches the current speed within 10% after 5 s. proof: `pnpm exec vitest run packages/physics/__tests__/fluid-force.spec.ts`
- [ ] It is proven or disproven that `FluidParticles3D` colliders push a Rapier body. If they do not, the same force reaches them. proof: same spec

#### Phase 3: A dam break plays on web and native

**Status:** NOT STARTED
**Files:** a scenario on an existing terrain example, `packages/core/capabilities.json` (rebuilt), the Unreal feature map.

- [ ] A playtest breaks a dam over terrain, and a floating crate reaches the valley floor. proof: `node packages/playtest/dist/runner/cli.js <scenario>.playtest.json --browser-recipe webgpu`
- [ ] The same scenario passes on the native desktop host. proof: `--target desktop`
- [ ] The Niagara shallow-water stack is mapped in the Unreal feature map. proof: `pnpm unreal:status` then `pnpm check:docs`

## Decisions

- 2026-11-29 (agent): no FLIP solver (`Grid2D_FLIP_*`, `Grid3D_FLIP_*`). `FluidParticles3D` already covers particle liquid. Add FLIP when a game shows that the particle solver cannot hold its scene.

## Blocked on

None.
