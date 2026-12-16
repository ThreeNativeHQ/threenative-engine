---
prd_contract: v1
---

# PRD-993 — Reuse generated asset buffers across launches

**Status:** NOT STARTED
**Priority:** P2 — Native launches rebuild generated arrays that the browser can already memoize.
**Complexity:** 8 (HIGH) — 6–10 files, persistent storage, concurrent writers and native integration.
**Depends on:** [991](PRD-991-startup-critical-path.md) and the [992](../BLOCKED/requires-measured-geometry-cost/PRD-992-prepared-static-meshes.md) measurements or documented deferral.

## Context

Choose the highest remaining deterministic generation cost on repeat startup. Start with one real seeded terrain or placement workload. Compare cache read plus validation against regeneration. Defer persistence if the saved wait is within noise.

## Solution

Extend `ctx.assets.memo` with a bounded app-private native store and retain browser CacheStorage. Include content identity, generator version, seed, parameters and layout in the key. Keep build identity for callers without explicit dependency identity. Validate lengths, types and checksum before use. Coalesce concurrent work, publish complete entries atomically and evict within a byte budget. Missing storage, quota errors or invalid data must regenerate safely and report the reason. Preserve an explicit bypass for paired measurements.

UE 5.8.3: Engine/Source/Developer/DerivedDataCache/Private/DerivedDataCacheKey.cpp:209 validates both bucket and hash. Separate namespaces from content identity.

## Integration Ledger

| Producer | Consumer | Contract |
| --- | --- | --- |
| `packages/core/src/asset-memo.ts` | Browser cache and native filesystem host | Same named typed arrays and safe fallback |
| `TN_ASSET_MEMO` | 991 trace and load benchmark | Hit, miss, rejected entry, read time and rebuilt bytes |

## Execution Phases

#### Phase 1: Reuse only valid results
- [ ] Identical inputs share work while changed inputs invalidate only dependent entries. proof: `pnpm exec vitest run packages/core/__tests__/asset-memo.spec.ts`.
- [ ] Quota exhaustion, corrupt lengths and partial writes regenerate valid arrays under the storage cap. proof: `pnpm --filter @threenative/runtime-native native:test:cpp` with filesystem faults.

#### Phase 2: Verify process restarts
- [ ] A relaunched browser skips generation on a hit and reproduces the bypassed output hash. proof: [paired benchmark](README.md#first-run) with memo counters.
- [ ] Two desktop processes reuse the same completed entry. proof: `pnpm native:verify:desktop` twice against one app-private store with generation counts.
- [ ] Android recovers after eviction. proof: `node packages/runtime-native/scripts/measure-cold-start.mjs --device "$serial" --config "$config" --launches 3 --optimization -O2` with an empty, populated and evicted test cache.

## Acceptance Criteria

- [ ] AC-1 Repeat readiness beats regeneration outside baseline spread for the measured workload. proof: [five paired cycles](README.md#first-run) with the 991 trace and cache bypass.
- [ ] AC-2 Cold readiness stays within baseline spread. proof: [first visits](README.md#first-run) with writes enabled and bypassed.

## Non-Goals

Keep packaged meshes in the cook. Defer OPFS, PCM, GPU-specific texture payloads, navigation and collider storage until separately measured. [PRD-252](../done/PRD-252-imported-meshes-cook-portable-compound-colliders.md) documents a failed determinism check.
