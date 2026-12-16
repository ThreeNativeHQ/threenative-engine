---
prd_contract: v1
---

# PRD-992 — Upload cooked static meshes without parsing GLB again

**Status:** NOT STARTED
**Priority:** P1 — Repeated geometry reconstruction can delay the first scene.
**Complexity:** 8 (HIGH) — 6–10 files, binary layout, ownership and cross-build compatibility.
**Depends on:** [515](../done/PRD-515-n10-native-gltf-cooked-assets-and-decoders.md) and [991](PRD-991-startup-critical-path.md).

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

- [ ] AC-1 The selected environment beats the GLB baseline outside measured spread on first launch. proof: [paired benchmark](README.md#first-run) using the environment's production dist and 991 trace.
- [ ] AC-2 Minimal stays within baseline spread. proof: [control run](README.md#first-run).
- [ ] AC-3 The web default adds no mandatory first-scene transfer bytes. proof: `TN_LOAD_BENCH_RESOURCES=1 pnpm bench:load --dist "$dist" --network 20000:40 --runs 5 --json` with transfer totals and peak memory recorded for both representations.

## Non-Goals

No new scene language, animation format or renderer. Keep the current route on any unqualified target.
