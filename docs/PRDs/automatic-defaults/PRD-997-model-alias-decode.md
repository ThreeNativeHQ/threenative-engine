---
prd_contract: v1
---

# PRD-997 — Decode a shared static model once across logical names

**Status:** NOT STARTED
**Priority:** P2 — A shared cooked file can still enter the loader through distinct logical cache keys.
**Complexity:** 4 (MEDIUM) — 6–10 files plus concurrent loads and release. No risk override.
**Depends on:** None

## Context

`packages/assets/src/compile.ts` publishes the same output URL for model duplicates. In `packages/core/src/assets.ts`, `cached` keys requests by kind and logical path before resolution. The built-in model path calls `fetchModelBytes` and a loader for each miss. A network cache hit alone cannot prove a decode was skipped. Instrument actual loader invocations on both owned targets first. If a backend already shares work, keep it and cover its behavior.

## Solution

Start with two byte-identical self-contained static GLBs in different folders. Limit reuse to immutable compiled identity, matching decoder settings and the same capability set within one asset service. Keep logical handles for provenance, progress, fallback, priority promotion and release. Share only the in-flight and live immutable decode result. Instantiate independent mutable objects, including material and writable attribute state, for different logical names. Preserve same-path identity. Do not transfer or detach a buffer still in use.

Exclude custom loaders, external resources, per-path lightmaps, skins, animations and streamed upgrades until isolation is proven. Reject malformed inputs as today. Evict a failed promise for retry. Last release frees the shared payload even when consumers exit mid-load. Add a validated `assets.shareModelDecode: false` bypass with reason and counts for requests, parses and retained bytes.

## Integration Ledger

Cooked manifest aliases → `ctx.assets.model` → built-in loader on web and desktop → scene instances → existing asset release. Inspect the owned loader in `packages/runtime-native/src/engine/assets/gltf/` before adding storage. [992](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) remains responsible for changing file formats.

## Execution Phases

#### Phase 1: Preserve the public loader contract
**Status:** NOT STARTED

- [ ] Concurrent aliases use one eligible parse while incompatible requests retain their current paths. proof: `pnpm exec vitest run packages/core/__tests__/assets.spec.ts` counting real parse calls separately from fetches.
- [ ] Mutating one alias leaves the other's graph, attributes, materials and provenance unchanged. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with independent edits.
- [ ] Failure, retry and release during loading leave no stranded entry. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with controlled completion order.

#### Phase 2: Prove the default on both loaders
**Status:** NOT STARTED

Add a packaged alias scenario that spawns both names, removes one and draws the survivor. Require the [visual check](README.md#how-to-qualify-a-default) against bypass.

- [ ] Web reports one decode and a surviving second instance. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --url "$url" --browser-recipe webgpu --headed`.
- [ ] Desktop reports the same result. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop`.

## Acceptance Criteria

- [ ] AC-1 [local] On a duplicate-heavy scene, total parse plus instantiation time improves beyond run spread without raising peak memory beyond baseline spread. proof: five paired scenario runs per target with bypass, loader timings and peak bytes.
- [ ] AC-2 [local] A unique-model control retains its original parse count and no extra retained decoded copy. proof: the same two scenario commands with distinct models and live byte counters.

## Non-Goals

No persistent cache, new asset format or game-managed reference counting. If isolation costs erase the benefit, keep the existing path and record the measurements.
