---
prd_contract: v1
---

# PRD-995 — Prepare cloud data only when the selected sky needs it

**Status:** NOT STARTED
**Priority:** P2 — Scene authors repeat cache preparation even though the sky knows which data it needs.
**Complexity:** 5 (MEDIUM) — 11+ generated sources plus asynchronous preparation. No risk override.
**Depends on:** None

## Context

25 template Play.ts files call `primeCloudTextures(await ctx.assets.memo("clouds", () => cloudTextures()))`. In `packages/create-threenative/templates/starter/src/scenes/Play.ts` this precedes `setupSky`. The photo path in `src/render/sky.ts` returns without creating a GPU sky. The authored seed belongs to `render/clouds.ts`. A fixed key in the scene cannot describe a second seed.

## Solution

Move preparation behind the generated sky setup path. Resolve the actual consumers before requesting data, including the CPU environment bake and GPU resources in `gpuSky.ts`. Skip noise for photo mode. For disabled clouds remove unused consumers first. Software mode alone does not prove the bake needs no clouds.

Use core's existing `ctx.assets.memo` for storage. Derive identity from generator revision, seed, dimensions and layout within the build. Validate returned arrays before priming. Regenerate on mismatch or unavailable storage. Coalesce concurrent preparation and prevent stale completion from replacing another seed. Expose `memoizeClouds: false` in the sky options and report the reason via existing memo diagnostics. Keep synchronous re-entry after initial preparation. Preserve presets and custom sky paths.

## Integration Ledger

Generated scene load → sky setup → `packages/core/src/asset-memo.ts` → cloud textures → first environment sample and restart. Leave appearance in generated render source. [993](../asset-loading-performance/PRD-993-persistent-derived-assets.md) separately owns native persistence.

## Execution Phases

#### Phase 1: Remove scene cache bookkeeping
**Status:** NOT STARTED

- [ ] Photo and fully cloud-free paths issue zero cloud builds and zero cloud cache reads. proof: `pnpm exec vitest run packages/create-threenative/__tests__/starter-post-restart.spec.ts` counting calls through scene load.
- [ ] Switching seeds during preparation yields the matching array hashes after restart, even with invalid cached dimensions. proof: `pnpm exec vitest run packages/create-threenative/__tests__/starter-post-restart.spec.ts` with delayed reads.
- [ ] Every affected kit uses its ordinary sky entry without direct scene priming. proof: `pnpm test:templates` with the updated scaffold assertions and restart scenarios.

#### Phase 2: Verify actual launches
**Status:** NOT STARTED

- [ ] Desktop without persistent storage reproduces the bypassed sky through restart. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop` with the built starter restart fixture and the [visual check](README.md#how-to-qualify-a-default).

## Acceptance Criteria

- [ ] AC-1 [local] A valid repeat web launch builds cloud noise zero times and reproduces the cold texture hashes. proof: [five paired starter runs](../asset-loading-performance/README.md#first-run) with generation counters and the [visual check](README.md#how-to-qualify-a-default).
- [ ] AC-2 [local] Cold readiness stays within baseline spread. proof: the same paired runs against the current starter with empty storage.

## Non-Goals

No new cache backend, arbitrary callback hashing or changes to lighting.
