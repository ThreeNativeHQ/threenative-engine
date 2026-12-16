---
prd_contract: v1
---

# PRD-997 — Decode a shared static model once across logical names

**Status:** DONE — Phase 1, Phase 2 web and desktop, AC-1 and AC-2 verified.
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
- [x] Mutating one alias leaves the other's graph, attributes, materials and provenance unchanged. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with independent edits. Result: 5 passed; alias edits to node transform, position attribute, material colour and scene/geometry userData leave the other alias and per-path GEOMETRY_ASSET_KEY unchanged; releasing the first keeps the template, releasing the last disposes it and zeroes retainedBytes. Both loaders' scenarios also assert `isolated:true`.
- [x] Failure, retry and release during loading leave no stranded entry. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with controlled completion order. Result: 5 passed; interrupted parse retries cleanly after releasing its in-flight handle, and all-consumers-release-mid-load drops the template and retries with 0 retained bytes.

#### Phase 2: Prove the default on both loaders
**Status:** DONE — web and desktop scenarios pass; visual check is NEUTRAL (no regression).

Add a packaged alias scenario that spawns both names, removes one and draws the survivor. Require the [visual check](../automatic-defaults/README.md#how-to-qualify-a-default) against bypass.

- [x] Web reports one decode and a surviving second instance. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --url "$url" --browser-recipe webgpu --headed`. Result: `examples/native-smoke/model-alias/model-alias.playtest.json` exits 0 on `?mode=aliases` (requests 2, parses 1, retainedBytes 145,932, isolated true, survivor true, diagnostics pass) and `model-alias-heavy.playtest.json` exits 0 on `?mode=heavy` (requests 12, parses 1, retainedBytes 145,932, isolated true, survivor true). Unique (`model-alias-unique.playtest.json`), bypass (`model-alias-bypass.playtest.json`) and heavy bypass (`model-alias-heavy-bypass.playtest.json`) controls exit 0 with their expected 2/2, 2/2 and 12/12 parse counts, 0 retained bytes and bypass reason/log. Visual check: 2 headed WebGPU BEFORE (bypass) and 2 AFTER (shared) runs on nvidia turing RTX 2080 under private Xvfb; final reruns are byte-identical to the judged captures (`sha256 620f3787…`), and a fresh read-only Sonnet 5.5 judge returned NEUTRAL on both frame pairs and overall (no regression); captures in `/home/joao/.cache/herdr-prd-fleet/automatic-defaults/evidence/prd997-final-captures/` (`pairs.png`, `BEFORE-1/2.png`, `AFTER-1/2.png`).
- [x] Desktop reports the same result. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop`. Result: the owned C++ host built (`cmake --build packages/runtime-native/build/prd997-engine --target tn-native-engine-player-v8`, exit 0; binary `packages/runtime-native/build/prd997-engine/tn-native-engine-player-v8`) and now shares one decoded immutable template per content hash with independent C++ scene-graph, geometry-store and material clones (`packages/runtime-native/src/engine/player/v8_main.cpp`, `core-assets.mjs`). `model-alias.playtest.json` and `model-alias-native.playtest.json` exit 0 on `aliases.js` with `requests:2, parses:1, retainedBytes:145932, isolated:true, survivor:true`; `model-alias-heavy.playtest.json` exits 0 with requests 12, parses 1, retainedBytes 145,932, isolated true, survivor true; `unique.js`, `aliases-bypass.js` and `heavy-bypass.js` controls exit 0 with parses 2/2/12, retainedBytes 0, bypass reason logged and unique `isolated:true`. Desktop shared and bypass captures are byte-identical (`sha256 7425fa2c…` for both alias captures, `6f54b4bb…` for both heavy captures) and all scenario diagnostics pass. Logs: `/tmp/prd997-final-desktop2/`.

## Acceptance Criteria

- [x] AC-1 [local] On a duplicate-heavy scene, total parse plus instantiation time improves beyond run spread without raising peak memory beyond baseline spread. proof: five paired scenario runs per target with bypass, loader timings and peak bytes. Result 2026-12-16: web `?mode=heavy` vs `?mode=heavy-bypass` (5 pairs, 12 aliases each, all exit 0, isolated/survivor true) reduced parse+instantiate from mean 335.012 ms (sd 20.936, range 310.615–363.600) to mean 28.518 ms (sd 0.434, range 27.985–29.075), parses 12→1, while process-tree peak RSS stayed within baseline spread: shared mean 1,523.44 MB (sd 4.27, range 1,518.55–1,527.64) vs bypass mean 1,527.64 MB (sd 2.07, range 1,525.27–1,530.18). Desktop (5 pairs, same arms) reduced parse+instantiate from mean 1.451 ms (sd 0.247, range 1.270–1.856) to mean 0.940 ms (sd 0.105, range 0.830–1.112), parses 12→1; player peak RSS stayed within baseline spread, shared mean 266.16 MB (sd 1.07, range 264.69–267.43) vs bypass mean 266.12 MB (sd 1.12, range 265.45–268.10) (process-tree mean 324.74 MB vs 324.95 MB). Live decoded payload is 1,897,116 B shared vs 1,751,184 B bypass (+145,932 B for the retained immutable template, reported by `retainedBytes`/`liveDecodedBytes`); measured peak process memory did not rise beyond run spread. Both timing improvements clear the run spread.
- [x] AC-2 [local] A unique-model control retains its original parse count and no extra retained decoded copy. proof: the same two scenario commands with distinct models and live byte counters. Result: `model-alias-unique.playtest.json` exits 0 on web (`?mode=unique`) and desktop (`unique.js`), both reporting requests 2, parses 2, retainedBytes 0, isolated true, survivor true.

## Non-Goals

No persistent cache, new asset format or game-managed reference counting. If isolation costs erase the benefit, keep the existing path and record the measurements.

## Decisions

- 2026-12-16 — Web shares one fetched+parsed immutable template per compiled URL and clones geometry/material/userData per logical name (`packages/core/src/assets.ts`). The owned desktop loader initially shared only the decode with JS wrapper clones; five paired runs measured shared 1.717 ms vs bypass 1.625 ms parse+instantiate, so that prototype was reverted. The native C++ path now keeps one decoded template per content hash and clones the scene graph, geometry stores and materials inside `v8_main.cpp` with native refcounting (`acquireSharedModel`/`releaseSharedModel`), which measures 0.940 ms vs 1.451 ms on desktop and 28.518 ms vs 335.012 ms on web. Both loaders validate `shareModelDecode`, report the bypass reason/log and expose requests/parses/parseMs/instantiateMs/retainedBytes; failed decodes evict for retry and the last release frees the shared template.
