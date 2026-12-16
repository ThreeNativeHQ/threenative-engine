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

Measurement gate, before any format code. `sailing` and `adventure` production dists were prepared with `pnpm bench:load --kit <kit> --prepare`; the `forest` starter kit was scaffolded into a minimal game and baked exactly as `examples/strata-terrain-preview/scripts/verify/verify-starter-kit.mjs` does (minus the playtest), then built with `pnpm build:web`. Each invocation ran `--network 20000:40 --asset-trace --runs 1 --json` (one cold and two repeat visits) on the hardware `intel/gen-12lp` adapter with 1-minute load under 2 at every accepted invocation. Five paired cycles per arm. The opt-in `TN_ASSET` `parse` span (added in `packages/core/src/assets.ts`, reported as `parseMs` by `scripts/load-bench.ts`) brackets `GLTFLoader.parse` plus attribute widening; it is an upper bound for this format because it also contains the GLB's shared-image fetch and decode.

- **Pick.** The forest environment is a starter kit, not a template: `packages/terrain/starter/forest` ships **39 static GLB models** in its cooked first scene — the Poly Haven CC0 scans plus the rock set (`terrain/forest/**`, manifest sum **134,269 vertices / 141,809 triangles**, 2,571,516 cooked bytes; source `starter-assets` scans total 135,058 vertices / 142,503 triangles, ~19.5 MB). The other shipped static kits are far smaller: `sailing`'s `ship.glb` (29,073 vertices / 18,451 triangles, 378,156 B), `adventure`'s 6 `floor-*.glb` forest-floor props (694 / 840), and `open-world`'s `mannequin-combat.glb` (7,622 / 13,744 but skinned, so it retains GLB by design). **Forest is the primary arm; sailing and adventure are the smaller controls.**
- **Forest laptop caveat.** The shipped forest dist's canvas-layer loading screen (`render/loading.ts`, `loading.enabled` true) loses this laptop's WebGPU device on its first overlay frame (`TN_WASM_DEVICE_LOST` / `[Invalid Texture].CreateView`, also in the Three.js fallback); re-enabling it with `?loading=1` reproduces the loss. Both forest arms therefore ran the same baked game and assets with only `loading.enabled` off (no scene or asset change); the probe marks and asset timings are unaffected. The shipped-loading-screen run remains for an RTX desktop host.
- **Forest (`forest`), 5 paired cycles.** Cold: ready median 54,371 ms (range 52,641–56,017, spread **3,376 ms**), parse median 2,628.0 ms (2,598.3–2,688.7), blocking median 9,754 ms, unexplained median 44,450 ms. Repeat (10 visits): ready median 36,454 ms (35,950–39,715, spread **3,765 ms**), parse median 215.1 ms (178.9–267.0), blocking median 3,310 ms. **Even the whole parse span is 4.8% of cold ready and inside the 3,376 ms spread.**
- **Forest geometry isolation.** A copy of the same dist replaced every model's shared images with 1×1 PNG data URIs (all 39 static GLBs and the player mannequins, geometry, meshopt, `TN_discrete_lod` and widening unchanged; manifest byte counts updated). Five paired cycles: cold ready median 23,582 ms (spread 271 ms), parse median **273.9 ms** (range 212.8–334.4, max **334.4 ms**); repeat ready median 22,936 ms (spread 321 ms), parse median 361.4 ms (197.7–422.9). The 334.4 ms cold maximum is **0.62% of cold ready**, far inside the 3,376 ms cold spread; repeat max 422.9 ms is 1.16% of repeat ready, inside the 3,765 ms repeat spread. The ~2.3 s balance of the cold parse span is shared-image network fetch and decode, which the format keeps.
- **Sailing (`sailing`), 5 paired cycles.** Cold: ready median 2,503 ms (range 2,468–2,545, spread 77 ms), parse median 230.0 ms (225.8–239.5), blocking median 640.2 ms. Repeat (10 visits): ready median 1,068 ms (988–1,130, spread 142 ms), parse median 56.6 ms (48.8–64.7), blocking median 74.6 ms. Geometry probe (6 images replaced by 1×1 PNG): cold parse 27.0 / 27.0 / 30.2 ms; geometry saving ≤ 30 ms cold (1.2% of cold ready, inside the 77 ms spread) and ≤ 51 ms repeat (3.8% of repeat ready, inside the 142 ms spread).
- **Adventure (`adventure`), 5 paired cycles.** Cold: ready median 3,808 ms (range 3,728–3,936, spread 208 ms), parse median 105.5 ms (104.3–106.9), blocking median 695.5 ms. Repeat (10 visits): ready median 2,016 ms (1,901–2,172, spread 271 ms), parse median 23.0 ms (21.4–24.8). Even the whole parse span is 2.8% of cold ready and inside both spreads.
- **Decision.** Defer. On the forest starter with the most static first-scene geometry (39 static GLBs, 134k vertices) and on both smaller kits the maximum possible saving is inside the run-to-run spread and under ~5% of cold ready — forest's whole parse span (2,628 ms) is itself inside its 3,376 ms cold spread and under 5%, and the geometry-only probe measures at most 334 ms cold (0.6%). A prepared static mesh representation, cooker and reader would add a binary format for no measurable first-launch gain. All implementation and acceptance boxes stay open. Reopen when a shipped scene shows GLB parse + accessor reconstruction + meshopt time above the run-to-run spread.

## Blocked on

- A shipped static scene whose measured GLB parse + accessor reconstruction + meshopt wait on the startup path exceeds the run-to-run spread and ~5% of cold ready. (Measured 2026-12-16: forest geometry-only ≤ 334.4 ms cold against a 3,376 ms spread; sailing ≤ 30.2 ms against 77 ms; adventure whole parse 105.5 ms against 208 ms.)
- Native TNPK trace parity (PRD-991 follow-up item 4): the measurements above are browser Wasm traces; native Desktop/Android `TN_ASSET` sub-stage spans and cache-hit outcome are not measured. Native deferral stays open until that trace runs on a suitable host/device.
- An RTX desktop run of the forest starter with its loading-screen overlay enabled (the laptop's WebGPU loses the device on the shipped overlay, so both forest arms ran with only that overlay off).

## Non-Goals

No new scene language, animation format or renderer. Keep the current route on any unqualified target.
