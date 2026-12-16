---
prd_contract: v1
---

# PRD-992 — Upload cooked static meshes without parsing GLB again

**Status:** BLOCKED — the 2026-12-16 measurement found the maximum geometry saving inside benchmark noise; reopen when a shipped scene shows it outside noise.
**Priority:** P1 — Repeated geometry reconstruction can delay the first scene.
**Complexity:** 8 (HIGH) — 6–10 files, binary layout, ownership and cross-build compatibility.
**Depends on:** [515](../../done/PRD-515-n10-native-gltf-cooked-assets-and-decoders.md) and [991](../../asset-loading-performance/PRD-991-startup-critical-path.md).

## Context

TNPK can carry a scene as a GLB. The owned loader still parses the document and reconstructs accessors. Select a real static environment with measured geometry work on the startup path. Record the maximum possible saving before implementing a format. Defer if the measured wait falls within benchmark noise.

## Solution

Extend TNPK for eligible static primitives. Store validated vertex streams, indices, bounds, transforms, material references and LOD ranges. Preserve compressed texture references. Make the cooker pick one representation per target. Unsupported meshes keep the current GLB route. Reject corrupted prepared data before allocation or upload. Keep buffer ownership valid through upload and disposal.

UE 5.8.3: Engine/Source/Runtime/Engine/Private/StaticMesh.cpp:653–659 serializes position, attribute, color and index streams with a CPU-access decision. Retain CPU data where collision or gameplay requires it.

## Integration Ledger

| Producer | Consumer | Contract |
| --- | --- | --- |
| `packages/assets/src/compile-receipt.ts` and `native-package.ts` | `packages/runtime-native/src/engine/assets/package.cpp` | Version, byte ranges, stride, hashes and upload sizes |
| Native package reader | Owned renderer and Wasm model loader | Shared layout validation, existing resource lifetime and material bindings |

## Execution Phases

#### Phase 1: Cook one static model
- [ ] The same input produces identical entries while skinned and unsupported models retain GLB. proof: `pnpm exec vitest run packages/assets/__tests__/native-package.spec.ts`.
- [ ] The reader rejects overflow, invalid indices, truncated streams and incompatible versions. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` with malformed packages.

#### Phase 2: Load through the production scene
- [ ] Prepared entries reach the renderer with zero glTF parse and meshopt calls for those primitives. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` with loader counters.
- [ ] The same scene preserves transforms, materials, bounds and LOD selection on desktop and Wasm. proof: `pnpm parity` with paired prepared and GLB captures and an independent visual judge.

## Acceptance Criteria

- [ ] AC-1 The selected environment beats the GLB baseline outside measured spread on first launch. proof: [paired benchmark](../../asset-loading-performance/README.md#first-run) using the environment's production dist and 991 trace.
- [ ] AC-2 Minimal stays within baseline spread. proof: [control run](../../asset-loading-performance/README.md#first-run).
- [ ] AC-3 The web default adds no mandatory first-scene transfer bytes. proof: `TN_LOAD_BENCH_RESOURCES=1 pnpm bench:load --dist "$dist" --network 20000:40 --runs 5 --json` with transfer totals and peak memory recorded for both representations.

## Decision

**2026-12-16 — DEFERRED: the maximum geometry saving measures inside benchmark noise.**

Measurement gate, before any format code. Production dists prepared with `pnpm bench:load --kit <kit> --prepare`; each invocation ran `--network 20000:40 --asset-trace --runs 1 --json` (one cold and two repeat visits) on the hardware `intel/gen-12lp` adapter with 1-minute load under 2 at every accepted invocation. Five paired cycles per kit. The opt-in `TN_ASSET` `parse` span (added in `packages/core/src/assets.ts`, reported as `parseMs` by `scripts/load-bench.ts`) brackets `GLTFLoader.parse` plus attribute widening; it is an upper bound for this format because it also contains the GLB's shared-image fetch and decode.

- **Pick.** No template kit named `forest` ships GLBs; the forest environment starters are procedural terrain (`packages/terrain/starter/forest`). Among shipped template kits, `sailing` has the most static geometry on its first scene: `ship.glb`, 29,073 vertices / 18,451 triangles in 2 non-skinned meshes, 378,156 B, `EXT_meshopt_compression` + `KHR_mesh_quantization`, 6 shared 512 px textures. The forest-based `adventure` kit is the second arm: 6 static `floor-*.glb` props totalling 694 vertices / 840 triangles. `open-world`'s `mannequin-combat.glb` is 7,622 vertices / 13,744 triangles but skinned, so it retains GLB by design.
- **Geometry isolation.** A copy of the sailing production dist replaced the 6 images with 1×1 PNG data URIs, keeping the same 29,073-vertex meshopt geometry, accessors, `TN_discrete_lod` plugin and widening (manifest byte counts updated). Three traced cycles measured cold ready 2,233–2,320 ms and parse 27.0 / 27.0 / 30.2 ms; repeat ready 937–1,043 ms and parse 21.3–51.3 ms. That 30.2 ms cold maximum is the GLB parse + accessor reconstruction + meshopt + widening time a prepared format can remove; the ~200 ms balance of sailing's cold parse span is shared-image fetch and decode, which the format keeps.
- **Sailing (`sailing`), 5 paired cycles.** Cold: ready median 2,503 ms (range 2,468–2,545, spread 77 ms), parse median 230.0 ms (225.8–239.5), blocking median 640.2 ms. Repeat (10 visits): ready median 1,068 ms (988–1,130, spread 142 ms), parse median 56.6 ms (48.8–64.7), blocking median 74.6 ms. Geometry saving ≤ 30 ms cold (1.2% of cold ready, inside the 77 ms spread) and ≤ 51 ms repeat (3.8% of repeat ready, inside the 142 ms spread).
- **Adventure (`adventure`), 5 paired cycles.** Cold: ready median 3,808 ms (range 3,728–3,936, spread 208 ms), parse median 105.5 ms (104.3–106.9), blocking median 695.5 ms. Repeat (10 visits): ready median 2,016 ms (1,901–2,172, spread 271 ms), parse median 23.0 ms (21.4–24.8). Even the whole parse span is 2.8% of cold ready and inside both spreads.
- **Decision.** Defer. On every measured static kit the maximum possible saving is inside the run-to-run spread and under ~5% of cold ready, so a prepared static mesh representation, cooker and reader would add a binary format for no measurable first-launch gain. All implementation and acceptance boxes stay open. Reopen when a shipped scene shows GLB parse + accessor reconstruction + meshopt time above the run-to-run spread.

## Blocked on

- A shipped static scene whose measured GLB parse + accessor reconstruction + meshopt wait on the startup path exceeds the run-to-run spread and ~5% of cold ready.

## Non-Goals

No new scene language, animation format or renderer. Keep the current route on any unqualified target.
