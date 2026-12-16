---
prd_contract: v1
---

# PRD-997 — Decode a shared static model once across logical names

**Status:** PARTIAL — Phase 1, Phase 2 web and AC-2 verified; desktop keeps the existing path per the measured-cost fallback, so Phase 2 desktop and AC-1 remain open.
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
**Status:** DONE — 2026-12-16, `pnpm exec vitest run packages/core/__tests__/assets.spec.ts packages/core/__tests__/asset-lifetime.spec.ts` exit 0 (134 passed).

- [x] Concurrent aliases use one eligible parse while incompatible requests retain their current paths. proof: `pnpm exec vitest run packages/core/__tests__/assets.spec.ts` counting real parse calls separately from fetches. Result: 129 passed; compiled-alias suite proves 1 GLTFLoader.parse and 1 fetch for two concurrent aliases, 2 parses for custom-loader/sharedImages/unique inputs, validated bypass reason/log, malformed rejection and failed-promise eviction/retry.
- [x] Mutating one alias leaves the other's graph, attributes, materials and provenance unchanged. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with independent edits. Result: 5 passed; alias edits to node transform, position attribute, material colour and scene/geometry userData leave the other alias and per-path GEOMETRY_ASSET_KEY unchanged; releasing the first keeps the template, releasing the last disposes it and zeroes retainedBytes.
- [x] Failure, retry and release during loading leave no stranded entry. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with controlled completion order. Result: 5 passed; interrupted parse retries cleanly after releasing its in-flight handle, and all-consumers-release-mid-load drops the template and retries with 0 retained bytes.

#### Phase 2: Prove the default on both loaders
**Status:** IN PROGRESS — web proven with visual check; desktop proof ran and the native loader keeps its existing path per the measured-cost fallback (see Decisions).

Add a packaged alias scenario that spawns both names, removes one and draws the survivor. Require the [visual check](README.md#how-to-qualify-a-default) against bypass.

- [x] Web reports one decode and a surviving second instance. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --url "$url" --browser-recipe webgpu --headed`. Result: `examples/native-smoke/model-alias/model-alias.playtest.json` exits 0 on `?mode=aliases` (requests 2, parses 1, retainedBytes 145,932, survivor true, diagnostics pass) and on `?mode=heavy` (requests 12, parses 1, retainedBytes 145,932, survivor true). Visual check: 2 headed WebGPU BEFORE (bypass) and 2 AFTER (shared) runs on nvidia turing RTX 2080 under private Xvfb; fresh read-only Sonnet 5.5 judge returned NEUTRAL on both frame pairs and overall (no regression); captures in `/home/joao/.cache/herdr-prd-fleet/automatic-defaults/evidence/prd997-final-captures/` (`pairs.png`, `BEFORE-1/2.png`, `AFTER-1/2.png`).
- [ ] Desktop reports the same result. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop`. Result: host built and ran (`packages/runtime-native/build/prd997-engine/tn-native-engine-player-v8`); with sharing the 2-alias scenario reported 1 parse/145,932 retained bytes but five paired heavy runs measured shared 1.717 ms vs bypass 1.625 ms parse+instantiate (shared range 1.521–2.047, bypass 1.469–1.815), so isolation cost erased the benefit and the existing per-path path was kept per Non-Goals. That path reports 2 parses and 0 retained bytes for the two aliases (shared-expectation scenario exits 1 on parses/retainedBytes/decodeOk); `model-alias-native.playtest.json` exits 0 proving removal, release, survivor draw and 2 parses/0 retained. Leaving this box open: the native loader does not report one shared decode by design.

## Acceptance Criteria

- [ ] AC-1 [local] On a duplicate-heavy scene, total parse plus instantiation time improves beyond run spread without raising peak memory beyond baseline spread. proof: five paired scenario runs per target with bypass, loader timings and peak bytes. Result 2026-12-16: web (`?mode=heavy` vs `?mode=heavy-bypass`, 5 pairs) improved parse+instantiate from mean 462.643 ms (sd 115.950, range 382.470–662.455) to 36.068 ms (sd 2.840, range 32.685–40.245), parses 12→1; live decoded `peakBytes` was 1,897,116 shared vs 1,751,184 bypass (+145,932 while the shared template is retained). Desktop 5 pairs with sharing measured 1.717 ms (sd 0.196, range 1.521–2.047) vs bypass 1.625 ms (sd 0.141, range 1.469–1.815) parse+instantiate, so the existing path was kept and desktop shows no improvement. Left open because the desktop time clause is not met and live decoded peak bytes rise while the template is retained.
- [x] AC-2 [local] A unique-model control retains its original parse count and no extra retained decoded copy. proof: the same two scenario commands with distinct models and live byte counters. Result: `model-alias-unique.playtest.json` exits 0 on web (`?mode=unique`) and desktop (`unique.js`), both reporting requests 2, parses 2, retainedBytes 0, survivor true.

## Non-Goals

No persistent cache, new asset format or game-managed reference counting. If isolation costs erase the benefit, keep the existing path and record the measurements.

## Decisions

- 2026-12-16 — The owned C++ glTF loader decodes the 146 KB fixture cheaply (one parse ≈ 0.13 ms) and copying isolated attribute buffers for each alias costs about the same; five paired desktop heavy runs measured shared decode slower than per-path decode (1.717 ms vs 1.625 ms parse+instantiate, overlapping ranges) while retaining an extra 145,932-byte template. Per Non-Goals, the native loader keeps the existing per-path decode path; it still validates `shareModelDecode`, reports the bypass reason/log and exposes requests/parses/parseMs/instantiateMs/retainedBytes. The web loader keeps sharing (≈13× faster parse+instantiate on the same heavy scene).
