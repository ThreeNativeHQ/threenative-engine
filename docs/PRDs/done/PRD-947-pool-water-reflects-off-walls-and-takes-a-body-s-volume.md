---
prd_contract: v1
---

# PRD-947 — Pool water reflects off its walls and takes a body's volume

**Status:** DONE
**Priority:** P2 — Closed pools retain ripples and a ball moves water as it enters.
**Complexity:** 4 (MEDIUM) — 3 implementation files, one new solver boundary, one new public method. Risk override: none.
**Owner:** unassigned
**Depends on:** none

## Context

The owner asked (2026-11-29) whether [jeantimex/threejs-water](https://github.com/jeantimex/threejs-water) should become an engine capability, then said "i need all fluid physics capabilities". That repo is an MIT port of Evan Wallace's WebGL Water: a heightfield pool, ray-traced pool optics, caustics, and objects that push the water.

Most of it ships already:

| Repo feature | Engine today |
|---|---|
| Heightfield ripples | ✅ `RippleField` (`packages/core/src/ripple-field.ts`) |
| Reflection, refraction, depth tint | ✅ `WaterSurface3D` |
| Body floats on the surface | ✅ `Buoyancy3D` reads any height source, `ripples.heightAt` included |
| Caustics | ⚠️ ship as the opt-in Clearwater module (`packages/create-threenative/template-assets/clearwater/src/render/clearwaterCaustics.ts`, PR #313), but `engine_search_capabilities "caustics on the pool floor"` returns no row for it (checked 2026-11-29) |
| Walls that reflect rings | ❌ the `RippleField` rim absorbs (`ripple-field.ts` constraint "its rim absorbs") |
| A body that pushes the water | ❌ `RippleField` has only `impulse`, a zero-net-volume velocity kick (`ripple-field.ts:190-235`) |
| Ray-traced pool walls (SDF rounded box) | stays out: appearance, and it belongs in a game's `src/render/` |

Unreal 5.8.3 bakes caustics in the editor instead of solving them per frame (`UE 5.8.3: Engine/Plugins/Experimental/Water/Source/Editor/Private/CausticsGeneratorActor.cpp:79-104`, a particle grid under a water preview grid). Clearwater's per-frame refracted grid is the better fit for a live `RippleField`, so this PRD keeps it and makes it findable.

The `RippleField` header (`ripple-field.ts:11-13`) rejects an obstacle mask because a mask is only correct for a body that stays still. Volume displacement agrees with that header: the game passes the body's submerged footprint each step, the same way it already calls `impulse`.

### Unreal references

The Niagara Fluids graphs are `.uasset` files, but `strings -n 20 <file>.uasset` shows their custom HLSL. Read that HLSL for the algorithm only (`docs/PRDs/Unreal/README.md` licence rule).

- **Body volume into the grid:** `UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid2D/ShallowWater/Grid2D_SW_DistributeOverlapVolume.uasset`. Each cell sums an `OverlapVolume` attribute over a `(2·DistributeOverlapHalfWidth + 1)²` neighbourhood, divides by the cell count, and adds it to depth, scaled by `OverlapVolumeMult`. That is a box blur of the body's volume change. It is the smoothing step for `displace`.
- **Wall cells:** `UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid2D/ShallowWater/Grid2D_SW_SmoothBoundaryCells.uasset:74-101` averages only fluid neighbours for partially obstructed cells and leaves a cell unchanged when none qualify. `UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid2D/Grid2D_ComputeBoundary.uasset:265-272` classifies each edge as open or solid. Here a solid edge supplies a mirror of the closest fluid cell, which is the cell itself across the wall face. The symmetric stencil has no outward flux. The line numbers for all three assets refer to `strings -n 20 | nl -ba` output.
- **Neighbour smoothing:** `UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid2D/ShallowWater/Grid2D_SW_DistributeOverlapVolume.uasset:104-121` gathers and averages overlap only for fluid recipients. Here a 3×3 subcell average smooths the footprint, and separate normalization of the footprint and surrounding bank moves the same number of cubic metres out and back even at a wall.

## Solution

1. **Findable caustics.** Add a `NOT_OWNED_CAPABILITIES` row (`scripts/not-owned-capabilities.ts`) for caustics and pool water look. Its guidance points to the Clearwater installer. Save the upstream repo as a reference card with `engine_save_reference`.
2. **`boundary` option on `RippleField`.** `"absorb"` stays the default (the open sea). `"reflect"` mirrors the edge cells, so a closed pool keeps its energy. It is a named override, and `debug()` reports which boundary is active.
3. **`RippleField.displace(x, z, radius, depthBefore, depthAfter)`.** Evan Wallace's method (upstream `src/shaders/CompoundSphereDisplacement.frag` and `BoxDisplacement.frag`, MIT): the height under a body changes by the volume it left minus the volume it entered. A sphere footprint is the shipped shape. A compound body passes several spheres. The method conserves volume, so the surface rises around a sinking body.

## Execution Phases

#### Phase 1: An agent finds the caustics that ship

**Status:** DONE
**Files:** `scripts/not-owned-capabilities.ts`, `packages/core/capabilities.json` (rebuilt), `packages/engine-mcp/__tests__/caustics-discovery.spec.ts`.

- [x] `engine_search_capabilities "caustics on a pool floor"` returns guidance that names the Clearwater installer. proof: `pnpm exec vitest run packages/engine-mcp/__tests__/caustics-discovery.spec.ts` (2026-11-29: red on the HEAD manifest, `expected '' to contain 'template-assets/clearwater/install.mjs'`; green after; `pnpm capabilities:check` fresh, 6 notOwned rows). Only `mechanic` scope returns it: a `request`-scope query ranks owned rows and gives no guidance. The recall corpus cannot hold the row, because it needs an owned symbol in `expect`.
- [x] The upstream repo is a saved reference card for pool water. proof: `engine_search_references "pool water caustics"` returns it (2026-11-29: 2 nodes and 3 cards at sha `f35a700a`, top 3 results). The card lives in the gitignored `.threenative/refs/threejs-water.json`. Its contribution issue to `ThreeNativeHQ/threenative-reverse-engineer-mcp` is not filed yet.

#### Phase 2: Rings reflect off pool walls, and a body moves water

**Status:** DONE
**Files:** `packages/core/src/ripple-field.ts`, `packages/core/__tests__/ripple-field.spec.ts`.

- [x] With `boundary: "reflect"`, a centre impulse keeps at least 90% of its `energy()` after the first ring reaches the wall, and the default `"absorb"` keeps less than 10%. proof: `pnpm exec vitest run packages/core/__tests__/ripple-field.spec.ts` (5 new checks red before implementation; after the first bounce at 1.9 s, 100.67% reflecting and 5.00% absorbing relative to each field at 0.7 s, with equal zero bulk damping)
- [x] `displace` conserves total height to 1e-4 of the moved volume, and a sinking sphere raises the cells outside its footprint. proof: same spec; the 1 m radius hemisphere redistributes 2π/3 m³ in both modes and a corner drop in the closed pool stays within 1e-4 m³ over 120 frames.
- [x] `displace` rejects a non-finite or negative depth and a non-positive radius with a named error. proof: same spec; negative, NaN and infinite depths, plus zero, negative, NaN and infinite radii throw before any mutation.

#### Phase 3: A ball in a pool bobs, and the pool rings back

**Status:** DONE
**Files:** `examples/prd476-fluid-particles/playtests/pool-water.playtest.json` and its Pool scene, `packages/core/src/index.ts`, `packages/core/capabilities.json` (rebuilt). The existing fluid-particles example already demonstrates `Buoyancy3D`, so the Pool scene reuses that example's Rapier and playtest setup and supplies a `RippleField` as its height source.

- [x] A playtest drops a ball into a reflecting pool. The ball settles at its buoyant depth, and the surface energy at 3 s is above zero while the absorbing control reaches zero. proof: headed `node packages/playtest/dist/runner/cli.js examples/prd476-fluid-particles/playtests/pool-water.playtest.json --url 'http://127.0.0.1:5197/?scene=pool' --server-command 'pnpm --filter prd476-fluid-particles dev --host 127.0.0.1 --port 5197 --strictPort' --browser-recipe webgpu` passed twice on NVIDIA Turing WebGPU. At 3 s energy was 1.31472 reflecting and exactly 0 absorbing, from a control peak of 4.56605. At 7 s depth error was 1.79 mm and vertical speed was 1.59 mm/s. Water outside the footprint rose 12.08 mm. The visual judge gave IMPROVEMENT in both runs, with visible bands at the walls and still present at 3 s. The ball stayed at the waterline with no geometry or framing regression. [Paired captures](https://github.com/ThreeNativeHQ/threenative-engine/tree/ddc767c7c2cfee13df0d565a3a9b28e171916b83).
- [x] Capability discovery covers `boundary` and `displace`. proof: `pnpm capabilities:sync` rebuilt the manifest and `pnpm capabilities:check` reported 708 entries and 6 notOwned rows. `node packages/engine-mcp/dist/index.js engine_search_capabilities '{"situation":"drop a ball into a pool and the water rises"}'` ranked `RippleField` first, with the boundary override, depth contract and `displace` example. The closed-wall query also ranked it first. `packages/engine-mcp/__tests__/caustics-discovery.spec.ts` was red for ball-drop discovery before the manifest changed and passed afterward.

## Acceptance criteria

- [x] An agent that searches for pool caustics finds the Clearwater module. proof: Phase 1 boxes.
- [x] A closed pool keeps its ring energy, and `displace` conserves volume and rejects bad input. proof: Phase 2 boxes.
- [x] A ball settles in a reflecting pool on web WebGPU, and search returns `RippleField` for the request. proof: Phase 3 boxes.

## Decisions

- 2026-11-29 (agent, on the owner's "worth adding" question): the ray-traced SDF pool walls and the GLSL shaders stay out of core. They decide appearance, so they belong in generated `src/render/` source.
- 2026-11-30 (agent): the drop fixture measures displaced volume against the resting pool level and samples buoyancy outside the object's footprint. This keeps input volume independent of the body's own wave while allowing the returning waves to move the ball.
- 2026-11-29 (agent): no GPU port of `RippleField`. A 128² CPU grid already covers a pool, and a GPU solver needs a measured frame cost first.

## Blocked on

None.
