---
prd_contract: v1
---

# PRD-948 — Water that floods terrain and pushes the bodies in it

**Status:** DONE
**Priority:** P2 — Every box is open: no capability lets water flow over terrain (dam break, flood, a river that pours into a pit), and no fluid pushes a physics body back.
**Complexity:** 7 (HIGH) — new GPU solver, physics coupling across two packages, native proof. Risk override: none.
**Owner:** unassigned
**Depends on:** none. PRD-947 (pool water that reflects off walls) covers the closed pool.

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
| 3D gas volume | ❌ none, see PRD-949 (smoke that fills a room) |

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

**Status:** DONE
**Files:** `packages/core/src/shallow-water-field.ts` (new; the flat `src/*.ts` layout, exported from `src/world.ts` like `SnowField`), `packages/core/__tests__/shallow-water-field.spec.ts`.

- [x] A water column released on a flat heightfield conserves total volume to 0.1% after 600 steps. proof: `pnpm exec vitest run packages/core/__tests__/shallow-water-field.spec.ts` ✅ 5/5 pass (2026-11-30): 100 m³ column, relative drift < 1e-3 after 600 steps, no negative depth, water reached 8 m out.
- [x] Water released above a basin comes to rest at one level, with no cell deeper than the rim. proof: same spec ✅ 300 m³ in a 5 m-rim paraboloid: after 60 s every cell deeper than 1 cm sits within 1 cm of one level, below the rim, at the analytic 1.954 m (±0.05), and no face between wet cells moves faster than 2 cm/s. Red first: with semi-Lagrangian advection the same basin still sloshed at 0.9 m/s after 90 s.
- [x] An invalid domain (zero cells, zero size, a non-finite source) throws a named error. proof: same spec ✅ `ShallowWaterField.resolution`, `.size`, `.source x`, `.source volume`, `.source radius`, `.ground height`.

#### Phase 2: Fluid pushes a body, and the body pushes back

**Status:** DONE
**Files:** `packages/physics/src/fluid-force.ts` (new), `packages/physics/__tests__/fluid-force.spec.ts`, `packages/core/src/fluid-particles.ts` (`sample` reports `depth`); `plugin.ts` widens the fixed-step hook from `Buoyancy3D` to `IFixedStepForce`, and `RigidBody3D.disposed` lets a force retire with its body.

- [x] A crate in a `ShallowWaterField` current reaches the current speed within 10% after 5 s. proof: `pnpm exec vitest run packages/physics/__tests__/fluid-force.spec.ts` ✅ 3/3 pass (2026-11-30): a 64 m channel fed at 32 m³/s carries a 500 kg crate from rest to within 10% of the sampled current after 5 s; the crate floats 30–70% submerged, its occupancy in the field equals its submerged volume, and `dispose` takes it back out. Related specs `buoyancy`, `swimming`, `rigidbody`, `native-contract`, `documentation` stay green (56/56).
- [x] It is proven or disproven that `FluidParticles3D` colliders push a Rapier body. If they do not, the same force reaches them. proof: same spec ✅ Disproven: with gravity off and the body registered as a `setColliders` sphere for 60 steps under 1.5 m of water, its velocity stays exactly 0 (the collider set is one way, GPU-side only). `FluidForce3D` takes `FluidParticles3D` as its `fluid` (its `sample` fits) and the same crate then accelerates upward. The particle solver reports no flow on the CPU, so that coupling is buoyancy plus drag against still water.

#### Phase 3: A dam break plays on web and native

**Status:** DONE
**Files:** `examples/prd948-flood/` (its own small example: `src/game.ts`, `src/render/flood-look.ts`, `public/heightmap.u16` from the terrain MCP, `playtests/dam-break.playtest.json` and `dam-break-desktop.playtest.json`), the Unreal feature map.

- [x] A playtest breaks a dam over terrain, and a floating crate reaches the valley floor. proof: `node packages/playtest/dist/runner/cli.js examples/prd948-flood/playtests/dam-break.playtest.json --url http://127.0.0.1:5321 --browser-recipe webgpu` exit 0, twice, adapter nvidia/turing (RTX 2080). The terrain MCP's desertMesa canyon (`terrain_generate`, 128 m, seed 97) carries 1200 m³ off the mesa: the crate drops 5.72 m, 36% submerged, volume 1200 ± 0, water and crate shown (`shown` 1). Visual judge (fresh subagent, 2 runs per arm, 2026-11-30, against the round 3 frames): IMPROVEMENT on all five criteria. Frames: `~/Downloads/fluid-demo-looks-2026-11-30/948-flood/`.
- [x] The same scenario passes on the native desktop host. proof: `bundle-native-engine.mjs --engine native --game-runtime v8 --entry examples/prd948-flood/src/game.ts --assets examples/prd948-flood`, then `cli.js playtests/dam-break-desktop.playtest.json --target desktop --executable tn-native-engine-player-v8 --project examples/prd948-flood` exit 0: crate drop 5.72 m, 30% submerged, volume 1200, `shown` 1. 2026-11-30 follow-up: the V8 player copied the array a `BufferAttribute` was handed, so dynamic vertex colours drew black; `needsUpdate` now syncs that array (`player-attribute-source.mjs`, red [0,9,0,0,0] to green [5,9,7,9,3]), and the flood's shore fade draws on desktop as on web. The canvas now reports the player's drawing buffer, so a 640x480 window draws a 4:3 camera (`player-surface-size.mjs`). The waterline follows the midline of a blurred wet/dry mask on the ground's own grid, and a 3 m rim keeps the flood off the square's edge.
- [x] The Niagara shallow-water stack is mapped in the Unreal feature map. proof: `PORT` row 948 and the Niagara data-interfaces subsystem in the map HTML; `pnpm unreal:status` wrote the map, SVG and README; `pnpm check:docs` exit 0.

## Acceptance criteria

- [x] Water released over a heightfield keeps its volume and comes to rest at one level. proof: Phase 1 boxes; `pnpm exec vitest run packages/core/__tests__/shallow-water-field.spec.ts packages/physics/__tests__/fluid-force.spec.ts` ✅ 8/8 pass (2026-11-30).
- [x] A current carries a body, and the body moves the water it displaces. proof: Phase 2 boxes, same run.
- [x] A dam break floods real terrain and carries a crate to the valley floor on web and the native desktop host. proof: Phase 3 boxes.

## Decisions

- 2026-11-30 (agent, review round 1): the dam break and its look run from the first step on every host. The water sheet gives each quad its own vertices and collapses a quad that is not wet at all four corners to one point, so dry cells need no ground over them and the sheet reads before the terrain streams in. Only positions change: the native player ignored an index rewrite and drew every dry quad. The native player has no query string, so `src/flood-game.ts` is the native entry that starts the flood scene.
- 2026-11-30 (agent, review rounds 1-2): `displace` returns a record of the cells it wrote (absolute cell addresses, so a `recenter` keeps them; a cell that leaves the window leaves the record) and `release()` takes back exactly what is left, so one body never erases another's volume. `FluidParticles3D.sample` reports `depth` (0 when dry or unread), so `FluidForce3D` lifts nothing on its dry floor.
- 2026-11-30 (agent, review round 3): `sample` blends the ground from all four corners but the surface and the flow from the wet ones only, and `depth` is that surface minus the ground at the point (water only; `height` adds the bodies). A dry bank beside a pool no longer raises the pool's level or lifts a hull resting on it (red: 0.625 m for a 0.5 m pool, 9% submerged on dry ground).
- 2026-11-30 (agent, review round 2): while the streamed tiles in view are not all resident, the dam break draws a stand-in ground from the heightfield the solver reads (5 cm low, so arrived tiles draw over it), and hides it once they are. The native player's slow tile streaming is engine behaviour outside this PRD.

- 2026-11-30 (agent): the solve runs on the CPU at the fixed step, like `SnowField` and `RippleField`, not as a GPU grid. A physics body must read the very step the water took; `GPUReadback` lands frames late, and core runs unmodified on the native host. Encoding the depth into a texture for rendering stays game code under `src/render/`.
- 2026-11-30 (agent): no momentum advection (`Grid2D_SW_Advect`). A semi-Lagrangian pass pumped energy in at wet/dry fronts (red: a basin still sloshing at 0.9 m/s after 90 s); without it the basin rests at the analytic level. Add a conservative advection when a game needs hydraulic jumps.
- 2026-11-30 (agent): the outflow of each cell is limited to the water it holds, so volume is exact and depth never goes negative; this replaces Niagara's depth clamp and `Grid2D_SW_FilterOvershoot`. A depth-scaled bed drag (`bedDrag`) stops 0.1 mm films racing down slopes.
- 2026-11-30 (agent): a body writes its volume back as a separate occupancy that raises the surface the water feels, so water is moved, not created (Niagara's `DistributeOverlapVolume` adds depth). The domain edge is a wall; `drain` is the only sink.

- 2026-11-29 (agent): no FLIP solver (`Grid2D_FLIP_*`, `Grid3D_FLIP_*`). `FluidParticles3D` already covers particle liquid. Add FLIP when a game shows that the particle solver cannot hold its scene.

## Blocked on

None.
