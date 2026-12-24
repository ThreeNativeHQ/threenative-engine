---
prd_contract: v1
---

# PRD-1030 — Absorb ThreeRT: identical physics on web and native, calmer highlights, and safe references

**Status:** DONE — 2026-12-23. Phases 1 and 2 shipped. The Phase 3 measurement found no defect, so the filter was not built.
**Priority:** P1 — AC-1 is open: on the default engine, 26 of 300 compound-body worlds end in a different place on web and native, by up to 0.65 m.
**Complexity:** 5 (MEDIUM) — 6–10 implementation files (+2), Rust, C++ and TypeScript build boundaries (+2), one new uniform with a per-frame scale (+1). Risk override: none.
**Owner:** João
**Depends on:** None

## Context

ThreeRT (`meshy-dev/ThreeRT`, MIT) is a Rust and wgpu path tracer with a three.js-style API. A scan on 2026-12-23 found eight candidates and one physics defect in our engine. All links pin commit [`0526676`](https://github.com/meshy-dev/ThreeRT/tree/05266768a57a6e2f4016d973b5c5a2ae23f755b3).

This PRD builds the two parts that no other PRD owns. It gives the other parts to the PRDs that already own them.

### Physics: measured on 2026-12-23

The scan compared native Rapier with the npm package `rapier3d-compat`. That pair exists only on `engine: "threejs"`. The default web engine runs our own Rust crate as Wasm (`packages/physics/src/web.ts:15-25`, PRD-899), from the same `Cargo.lock` as native.

The default pair was then measured in a scratch crate with the repo `Cargo.lock` and Rapier 0.30.0. Each world had four bodies and ran 120 ticks, x86_64 Linux against `wasm32-unknown-unknown` in Node:

| Bodies | Worlds that differ now | With `enhanced-determinism` |
|---|---|---|
| Boxes | ✅ 0 of 300 | ✅ 0 of 300 |
| Convex hulls | ✅ 0 of 300 | ✅ 0 of 300 |
| Compound bodies | ❌ 26 of 300 (median 5.8 mm, max 0.65 m) | ✅ 0 of 300 |

- **Cause:** without the feature, Rapier calls the math functions of each platform.
- **Speed:** 900 native worlds took 722 to 737 ms now and 693 to 702 ms with the feature. No slowdown was visible.
- **The `nalgebra` pin from the scan is not necessary.** Both default builds use one lockfile.
- **Our crate also calls platform math.** `packages/runtime-native/native/physics/src/lib.rs:830-832` turns a yaw with `f32::sin` and `f32::cos`. The Rapier feature does not reach those calls.
- **The current gate cannot see the defect.** `packages/runtime-native/tests/physics-web-parity.node.mjs` compares one scenario inside a tolerance.
- **Not measured:** joints, characters, vehicles, CCD, arm64, Windows and macOS.

`replay({ portable: true })` (`packages/core/src/replay.ts`) accepts a recording from another host, so this drift can break a replay.

### Specular shimmer: read from code, not measured

The owned engine adds roughness from the curvature of the mesh normal (`packages/runtime-native/src/engine/shader/standard.cpp:1694-1701`, a port of three's `getGeometryRoughness`). It does not add roughness from the normal map. A detailed normal map at a low render scale can therefore sparkle. ThreeRT widens the highlight from the pixel variance of the mapped normal in [`hybrid-specular-aa.ts`](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/packages/three/src/hybrid-specular-aa.ts) (80 lines).

### References: five PRDs cite a commit that ThreeRT withdrew

ThreeRT replaced code written from Unreal source on 2026-11-24, and [says not to copy from earlier history](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/docs/PROVENANCE.md). Five of our PRDs link to the earlier commit `8964dc4`. PRD-660 and PRD-661 link to `pathtrace.wgsl`, which is one of the replaced files. Commit `3430200` is the first clean snapshot, and `0526676` descends from it.

## Solution

1. **Physics (Phase 1).** Turn on `enhanced-determinism` for `rapier3d` in `native/physics/Cargo.toml`. Send the yaw calls through the same software math. Add seeded worlds to the crate and compare the final bits of native and Wasm. The world kinds follow ThreeRT's [`check.rs`](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/renderer/physics-core/src/check.rs) and the comparison follows [`physics-determinism.ts`](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/tools/physics-determinism.ts).
2. **References (Phase 2).** Move the five stale links to `0526676`. Add the ThreeRT source to each PRD that owns the matching work (table below).
3. **Specular filter (Phase 3).** Measure the shimmer first. Build the filter in the owned engine only if the measurement shows a defect. The strength is a view uniform beside `viewMipBias` (`view_uniforms.h`). A strength of 0 keeps today's pixels.

**Layer.** Physics and the filter mechanism are engine work. The filter changes how a highlight looks, so the engine default is off, and a kit sets the value in its `src/render/`.

**License.** Any port of ThreeRT code keeps its MIT notice in `THIRD_PARTY_NOTICES.md`.

### Where the other candidates go

| ThreeRT part | Owning PRD | What the reference adds |
|---|---|---|
| [One light loop](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/packages/three/src/hybrid-light-loop.ts) and [world light grid](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/packages/three/src/hybrid-light-grid.ts) | [PRD-VQ-06](../rendering/PRD-VQ-06-many-local-lights.md) | `standard.cpp:1909` emits the lighting code once per light. ThreeRT reports a 90 KB shader and 8 of 13 ms for 20 lamps on an Adreno 740. The grid fits 256 lights. The [screen tiles](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/packages/three/src/hybrid-light-tiles.ts) hold 32. |
| Ghosting tests: [camera](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/tools/bench-ghosting.ts), [objects](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/tools/bench-object-ghosting.ts), [lights](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/tools/bench-temporal.ts) | [PRD-641](../Unreal/gi/PRD-641-bounce-light-holds-still-while-the-camera-moves-and-follows-a-light-that-changes.md) Phase 1 | The method: compare each moving frame with a converged frame of the same pose, and report trail length in pixels. The scripts drive ThreeRT's renderer, so only the method moves. |
| In-frame rays: [ray scene](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/gpu/crates/rt-scene/src/lib.rs), [frame integration](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/webgpu/src/ray.rs), [cutouts](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/renderer/shaders/trace_hw.wgsl) | [PRD-787](../Unreal/rendering/PRD-787-hardware-ray-tracing-of-a-clustered-mesh-returns-when-its-transport-beats-the-software-trace.md) | `vulkan_rt.cpp:1064` and `:1251` mark all geometry opaque, so a leaf card blocks a ray as a solid card. |
| Web Audio: [engine](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/runtime/crates/audio/src/engine.rs), [JS side](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/runtime/js/audio.ts) | [PRD-057](../BLOCKED/review-cap/PRD-057-native-audio-parity.md) | Convolver, delay and oscillator nodes. The scan reports no Linux output, so the SDL output stays. |
| [39 compatibility scenes](https://github.com/meshy-dev/ThreeRT/tree/05266768a57a6e2f4016d973b5c5a2ae23f755b3/tests/three-compat) | [PRD-123](../authoring/PRD-123-threejs-ecosystem-compatibility-corpus.md) | First corpus rows. ThreeRT's own pass rules differ from three.js on purpose, so our browser run is the reference. |
| [Fog boxes and spheres](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/packages/three/src/hybrid-media.ts) | [PRD-663](../Unreal/rendering/PRD-663-a-fog-bank-sits-where-the-game-puts-it.md) | Correct overlap of volumes. Density is constant, so PRD-663 keeps its own falloff. |

## Non-Goals

- Build many lights, in-frame ray tracing, Web Audio nodes, fog volumes or the compatibility corpus here. Their PRDs own that work.
- Port ThreeRT's path tracer, upscaler, Android optimizer, app shells or console ports. The scan found that they overlap ours, lower quality, or need three.js r188.
- Make `engine: "threejs"` match native physics. It runs a different Rapier build by design.
- Claim identical physics on arm64, Windows or macOS. This PRD measures x86_64 Linux against Wasm.
- Upgrade Rapier.

## Acceptance Criteria

- [x] AC-1 [local]: The same seeded worlds of boxes, hulls, compound bodies, joints and characters end in the same bits on native x86_64 and in the shipped web module. proof: `pnpm --filter @threenative/runtime-native native:physics:web-parity` — Evidence 2026-12-23: 0 of 1,800 worlds differ (300 each of boxes, hulls, compounds, joints, characters and vehicles, 120 ticks). Before the change 395 differed.
- [x] AC-2 [local]: No PRD links to ThreeRT commit `8964dc4`. proof: `rg --no-ignore -l 8964dc4 docs/PRDs -g '!PRD-1030*'` prints nothing — Evidence 2026-12-23: it prints nothing.
- AC-3: replaced by the Phase 3 entry in Decisions. The measurement found no defect.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| Deterministic Rapier build | Every `RigidBody3D` step on native, and on web through `packages/physics/src/web.ts:31` | Replaces the current crate build and the shipped `packages/physics/wasm/threenative_native_physics.wasm` | AC-1 |
| Seeded world comparison | `native:physics:web-parity` in `packages/runtime-native/package.json:93` | Extends the incumbent test, which keeps its tolerance table | AC-1 |
| Specular filter strength | None | Not built. See Decisions | Phase 3 table |

## Decisions

- 2026-12-23 (Claude): Fix the default web and native pair, not `rapier3d-compat`. The default engine does not load that package. This drops the scan's `nalgebra` pin and its `rapier3d-deterministic-compat` swap.
- 2026-12-23 (Claude): Work with an owning PRD stays in that PRD. A second plan here would split its evidence, and all of it would exceed the three-phase cap.
- 2026-12-23 (Claude): Destructible voxels are out of this PRD. [`voxel-core`](https://github.com/meshy-dev/ThreeRT/tree/05266768a57a6e2f4016d973b5c5a2ae23f755b3/renderer/voxel-core) (2,420 lines of Rust, no dependencies) is a new product feature, so it needs its own PRD when João asks for it.
- 2026-12-23 (Claude): The C ABI attaches one collider to a body, so a game cannot build a multi-collider body on the default engine. The compound worlds use a closed L-shaped mesh instead. It has the same cause: an inertia tensor that is not diagonal.
- 2026-12-23 (Claude): On Wasm, stable `libm` computes `sqrt`, `floor` and `abs` in software. The build turns on the Wasm instructions in `libm` alone (`unstable-intrinsics`, with `RUSTC_BOOTSTRAP=libm` in `build-native-physics.mjs`). Those instructions are exact, so the bits hold.
- 2026-12-23 (Claude): Do not build the specular filter. The count without a normal map (0.11) is far below the count with one (21.1), but that gap is real motion of the glints. A supersampled reference of the same scene reverses 1.5 to 2.7 times as often as our frame. A prototype of ThreeRT's formula in a `roughnessNode` raised the count in every glossy scene and did not change it at kit strength. AC-3 asks for a lower count, so the filter fails its own test. When light is averaged before tone mapping, the filter does bring a still frame 2% to 11% closer to the reference. That is a different goal, and a game can get it today with a `roughnessNode`. Not measured: clearcoat normal maps, environment light and a full kit scene.

## Execution Phases

#### Phase 1: A physics world ends in the same place on web and native

**Status:** DONE
**Files:** `packages/runtime-native/native/physics/Cargo.toml` and `Cargo.lock` (feature), `native/physics/src/lib.rs` (yaw math, seeded worlds), `packages/runtime-native/tests/physics-web-parity.node.mjs` (bit comparison), `packages/physics/wasm/` (rebuilt module and checksum).
**Implementation:** Add the seeded worlds and the comparison first, and record the red on compound bodies. Then turn on the feature and rebuild with `build-native-physics.mjs --web`. Compare the module that `packages/physics` ships, not a separate test build. Rerun the native transform table and re-record it only if a value leaves its tolerance. If joints or characters still differ, find the platform call. ThreeRT's [`glamx` patch notes](https://github.com/meshy-dev/ThreeRT/blob/05266768a57a6e2f4016d973b5c5a2ae23f755b3/renderer/third_party/glamx/PATCH.md) list known cases for a later Rapier.

- [x] The comparison fails on compound bodies before the change and passes on every world kind after it. proof: `pnpm --filter @threenative/runtime-native native:physics:web-parity` — covers AC-1 — Result 2026-12-23, x86_64 Linux against the shipped Wasm module in Node, worlds that differ of 300 and the largest distance:

  | Kind | Before | Feature only | Feature and yaw |
  |---|---|---|---|
  | Boxes | 5 (0.17 m) | 0 | 0 |
  | Convex hulls | 1 (0.7 mm) | 0 | 0 |
  | Compounds | 99 (12.9 m) | 0 | 0 |
  | Joints | 271 (21.4 m) | 0 | 0 |
  | Characters | 0 | 0 | 0 |
  | Vehicles | 19 (6 µm) | 8 (4 µm) | 0 |
- [x] The existing physics suites pass with the new build. proof: `pnpm --filter @threenative/runtime-native native:physics:parity && pnpm exec vitest run packages/physics` — Result 2026-12-23: 29 parity tests and 29 crate tests pass, `packages/physics` 307 pass and 1 skipped. The transform table did not change (largest delta 5.2e-8). The desktop host builds with the new library, and `verify-desktop-physics.mjs` passes 14 playtest assertions.
- [x] The step cost stays inside run noise on a contact-heavy world, native and Wasm, with paired runs. proof: release-build timing of the seeded worlds, both arms, median of five runs, numbers recorded here — Result 2026-12-23, 12 piles of 200 boxes, 180 ticks, on a loaded host (load 14 to 27), so instruction counts are the steadier number. Native: 0.7% more instructions, median paired time ratio 1.01 over 11 pairs. Wasm: 0.6% fewer instructions, median paired cycle ratio 1.03 and minimum against minimum 0.97 over 10 pairs (pairs spread from 0.90 to 1.17). The feature alone made Wasm 12% slower. See Decisions.

#### Phase 2: Each ThreeRT reference is clean and sits with its owner

**Status:** DONE
**Files:** the two PRDs in `docs/PRDs/path-tracing/`, PRD-660, PRD-661, PRD-787 (stale links); PRD-VQ-06, PRD-641, PRD-057, PRD-123, PRD-663 (new source lines).
**Implementation:** Reread each linked file at `0526676` before you move the link. Correct the text where the file changed. Skip a PRD that another lane edits at that time, and leave the box open.

- [x] The five stale PRDs link to `0526676`, and their text matches the file at that commit. proof: `rg --no-ignore -l 8964dc4 docs/PRDs -g '!PRD-1030*'` prints nothing, and `pnpm check:docs` — covers AC-2 — Result 2026-12-23: prints nothing, `check:docs` passes. Two texts were wrong at the new commit: ThreeRT now reuses reservoirs over time and space, so PRD-661 names it as a second reference, and its path tracer also runs on Linux.
- [x] Each owning PRD in the table names its ThreeRT source. proof: `rg -l 05266768 docs/PRDs` lists all six — Result 2026-12-23: it lists all six.

#### Phase 3: Highlights on detailed normal maps hold still

**Status:** DONE — stopped at the gate, no code shipped
**Files:** none. The gate ran on a temporary page.
**Implementation:** Gate first. Move the camera slowly over a glossy, normal-mapped surface at render scales 1 and 0.67, and count the pixels whose brightness reverses between frames. If the count is close to the same scene without the normal map, stop and record the decision. If not, add the variance of the mapped normal to the roughness, minus the mesh-normal variance that `geometryRoughness` already covers. Handle clearcoat the same way. On `engine: "threejs"`, report that the option has no effect.

- [x] The gate is measured and its decision is recorded. proof: the temporary page on the owned Wasm engine, headless Brave, adapter `nvidia / turing`, 960 x 540, 48 frames of a slow camera move — Result 2026-12-23. "Reversals" counts pixel-frames per 1,000 whose brightness turns back by more than 6 of 255. "Error" is the RMS difference from a supersampled reference of the same frame.

  | Scene (roughness 0.2 unless named) | Reversals, reference | Reversals, today | Reversals, filter | Error, today | Error, filter |
  |---|---|---|---|---|---|
  | No normal map | not run | 0.11 | not run | not run | not run |
  | Metal plates, scale 1 | 40.8 | 21.1 | 22.7 | 6.7 | 7.4 |
  | Metal plates, scale 0.67 | 27.8 | 10.3 | 11.0 | 6.4 | 6.8 |
  | Metal plates, temporal upscale from 0.67 | not run | 9.5 | 11.5 | 8.0 | 9.0 |
  | Flagstone, scale 1 | 113.3 | 73.1 | 82.6 | 14.7 | 17.9 |
  | Flagstone, temporal upscale from 0.67 | not run | 47.6 | 56.5 | 19.8 | 23.6 |
  | Metal plates, linear average | not run | 21.2 | 22.9 | 8.3 | 8.0 |
  | Flagstone, linear average | not run | 74.9 | 84.3 | 17.6 | 15.6 |
  | Kit strength (normal 0.18, roughness 0.62), linear average | not run | 0.51 | 0.51 | 3.3 | 3.3 |
