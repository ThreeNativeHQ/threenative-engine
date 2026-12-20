---
prd_contract: v1
---

# PRD-997 — Decode a shared static model once across logical names

**Status:** DONE — Phase 1, Phase 2 web and desktop (native re-scoped under the Non-Goals fallback), AC-1 web and AC-2 verified.
**Priority:** P2 — A shared cooked file can still enter the loader through distinct logical cache keys.
**Complexity:** 4 (MEDIUM) — 6–10 files plus concurrent loads and release. No risk override.
**Depends on:** None

## Context

`packages/assets/src/compile.ts` publishes the same output URL for model duplicates. In `packages/core/src/assets.ts`, `cached` keys requests by kind and logical path before resolution. The built-in model path calls `fetchModelBytes` and a loader for each miss. A network cache hit alone cannot prove a decode was skipped. Instrument actual loader invocations on both owned targets first. If a backend already shares work, keep it and cover its behavior.

## Solution

Start with two byte-identical self-contained static GLBs in different folders. Limit reuse to immutable compiled identity, matching decoder settings and the same capability set within one asset service. Keep logical handles for provenance, progress, fallback, priority promotion and release. Share only the in-flight decode: waiters joined to one pending decode all but the last to instantiate get a cloned independent model, and the last takes the parsed template itself. Preserve same-path identity. Do not transfer or detach a buffer still in use.

Exclude custom loaders, external resources, per-path lightmaps, skins, animations and streamed upgrades until isolation is proven. Reject malformed inputs as today. Evict a failed promise for retry. Release dropouts update the waiter count before settle, and if every waiter exits mid-load the parsed template is disposed. Nothing is retained after the batch (`retainedBytes` 0). Add a validated `assets.shareModelDecode: false` bypass with reason and counts for requests, parses and retained bytes.

## Integration Ledger

Cooked manifest aliases → `ctx.assets.model` → built-in loader on web and desktop → scene instances → existing asset release. Inspect the owned loader in `packages/runtime-native/src/engine/assets/gltf/` before adding storage. [992](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) remains responsible for changing file formats.

## Execution Phases

#### Phase 1: Preserve the public loader contract
**Status:** DONE — 2026-12-16, `pnpm exec vitest run packages/core/__tests__/assets.spec.ts packages/core/__tests__/asset-lifetime.spec.ts` exit 0 (136 passed).

- [x] Concurrent aliases use one eligible parse while incompatible requests retain their current paths. proof: `pnpm exec vitest run packages/core/__tests__/assets.spec.ts` counting real parse calls separately from fetches. Result: 130 passed; compiled-alias suite proves 1 GLTFLoader.parse and 1 fetch for two concurrent aliases, 2 parses for custom-loader/sharedImages/unique inputs, validated bypass reason/log, malformed rejection and failed-promise eviction/retry.
- [x] Mutating one alias leaves the other's graph, attributes, materials and provenance unchanged. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with independent edits and live decoded copies. Result: 6 passed; alias edits to node transform, position attribute, material colour and scene/geometry userData leave the other alias and per-path GEOMETRY_ASSET_KEY unchanged; two concurrent aliases hold two decoded copies equal to the bypass arm, `retainedBytes` stays 0, and a later alias request parses again. Both loaders' scenarios also assert `isolated:true`.
- [x] Failure, retry and release during loading leave no stranded entry. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with controlled completion order. Result: 6 passed; interrupted parse retries cleanly after releasing its in-flight handle, and all-consumers-release-mid-load disposes the parsed template and retries with 0 retained bytes.

#### Phase 2: Prove the default on both loaders
**Status:** DONE — web shares in-flight decode with visual check NEUTRAL (no regression); desktop keeps its per-path decode under the Non-Goals fallback (re-scoped by coordinator review 2026-12-16).

Add a packaged alias scenario that spawns both names, removes one and draws the survivor. Require the [visual check](../automatic-defaults/README.md#how-to-qualify-a-default) against bypass.

- [x] Web reports one decode and a surviving second instance. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --url "$url" --browser-recipe webgpu --headed`. Result: `examples/native-smoke/model-alias/model-alias.playtest.json` exits 0 on `?mode=aliases` (requests 2, parses 1, retainedBytes 0, peakBytes 291,864, isolated true, survivor true, diagnostics pass) and `model-alias-heavy.playtest.json` exits 0 on `?mode=heavy` (requests 12, parses 1, retainedBytes 0, peakBytes 1,751,184, isolated true, survivor true). Unique (`model-alias-unique.playtest.json`), bypass (`model-alias-bypass.playtest.json`) and heavy bypass (`model-alias-heavy-bypass.playtest.json`) controls exit 0 with their expected 2/2, 2/2 and 12/12 parse counts, 0 retained bytes and bypass reason/log. Visual check: 2 headed WebGPU BEFORE (bypass) and 2 AFTER (shared) runs on nvidia turing RTX 2080 under private Xvfb; final reruns are byte-identical to the judged captures (`sha256 620f3787…`), and a fresh read-only Sonnet 5.5 judge returned NEUTRAL on both frame pairs and overall (no regression); captures in `/home/joao/.cache/herdr-prd-fleet/automatic-defaults/evidence/prd997-final-captures/` (`pairs.png`, `BEFORE-1/2.png`, `AFTER-1/2.png`).
- [x] Desktop keeps its existing per-path decode (re-scoped by coordinator review 2026-12-16 under the Non-Goals fallback). proof: `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop`. Result: desktop shared 1.717 ms (sd 0.196) vs bypass 1.625 ms (sd 0.141) over 5 heavy pairs, isolation cost erases the benefit; `model-alias-native.playtest.json` exits 0 with survivor true and retainedBytes 0 (requests 2, parses 2, isolated true) on the owned host (`packages/runtime-native/build/prd997-engine/tn-native-engine-player-v8`). Unique and bypass controls exit 0 with parses 2, retainedBytes 0 and bypass reason logged. Logs: `/home/joao/.cache/herdr-prd-fleet/automatic-defaults/evidence/prd997-r1-proof/desktop/`.

## Acceptance Criteria

- [x] AC-1 [local] On a duplicate-heavy scene, total parse plus instantiation time improves beyond run spread without raising peak memory beyond baseline spread (scope: web, where sharing ships; desktop keeps the existing path per the Phase 2 desktop fallback line above). proof: five paired scenario runs with bypass, loader timings and peak bytes. Result 2026-12-16: web `?mode=heavy` vs `?mode=heavy-bypass` (5 pairs, 12 aliases each, all exit 0, isolated/survivor true) reduced parse+instantiate from mean 350.925 ms (sd 18.223, range 324.930–365.125) to mean 29.345 ms (sd 1.373, range 27.425–30.820), parses 12→1; `peakBytes` equal on both arms at 1,751,184 B (12 copies, `retainedBytes` 0), and process-tree peak RSS stayed within/below baseline spread: shared mean 1,518.39 MB (sd 2.95, range 1,514.25–1,522.54) vs bypass mean 1,527.41 MB (sd 4.57, range 1,520.79–1,533.41). Both time and memory clauses pass on web; desktop follows the Phase 2 fallback line.
- [x] AC-2 [local] A unique-model control retains its original parse count and no extra retained decoded copy. proof: the same two scenario commands with distinct models and live byte counters. Result: `model-alias-unique.playtest.json` exits 0 on web (`?mode=unique`) and desktop (`unique.js`), both reporting requests 2, parses 2, retainedBytes 0, isolated true, survivor true.

## Non-Goals

No persistent cache, new asset format or game-managed reference counting. If isolation costs erase the benefit, keep the existing path and record the measurements.

## Decisions

- 2026-12-16 — Coordinator round 1: sharing is in-flight only. Clones copy writable attributes for isolation, so retaining a template until last release made peak live decoded bytes N+1 copies and failed AC-1 memory; `sharedModelDecodes` is now deleted as soon as the decode settles (or all waiters release), every waiter but the last clones the parsed template, the last takes the template itself, and nothing is retained after the batch (`retainedBytes` 0; a later sequential alias parses again). Web heavy pairs now measure 29.345 ms vs 350.925 ms with peakBytes equal to bypass.
- 2026-12-16 — Desktop re-scoped under the Non-Goals fallback: native sharing measured shared 1.717 ms (sd 0.196) vs bypass 1.625 ms (sd 0.141) over five heavy pairs, so the existing per-path decode path stays; `shareModelDecode` validation, bypass reason/log and request/parse/parseMs/retainedBytes counters remain.
