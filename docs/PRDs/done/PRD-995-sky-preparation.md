---
prd_contract: v1
---

# PRD-995 — Prepare cloud data only when the selected sky needs it

**Status:** DONE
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
**Status:** DONE

- [x] Photo and fully cloud-free paths issue zero cloud builds and zero cloud cache reads. proof: `pnpm exec vitest run packages/create-threenative/__tests__/starter-post-restart.spec.ts` counting calls through scene load.
  — 2026-12-16: 9/9 passed (red first: the 7 new cases failed on the old tree). Added starter `Play.load` sky tests: photo and clouds-false each made 0 memo calls and logged 0 `TN_CLOUD_TEXTURES` generations; software-with-clouds made 1 memo call and 1 generation with the full identity (content, revision, seed, dimensions, layout); a cold load generated once and the repeat load hit the valid entry (`hash` equal) with 0 generations; `memoizeClouds: false` reported `explicit bypass: generated content rebuilds each run`.
- [x] Switching seeds during preparation yields the matching array hashes after restart, even with invalid cached dimensions. proof: `pnpm exec vitest run packages/create-threenative/__tests__/starter-post-restart.spec.ts` with delayed reads.
  — 2026-12-16: 9/9 passed. A delayed seed-631 read resolved after seed-632 prepared from an invalid-dimension stored entry; both seeds kept their own SHA-256 texture hashes (`cloudTextures(632)` was not replaced by the stale completion) and concurrent same-seed preparation shared one build. Also covered mismatch/unavailable-storage regeneration.
- [x] Every affected kit uses its ordinary sky entry without direct scene priming. proof: `pnpm test:templates` with the updated scaffold assertions and restart scenarios.
  — 2026-12-16: `TN_KIT_CONTRACT_ONLY=1 TN_TEMPLATE_ONLY=<27 affected kits> TN_KIT_CONTRACT_ROWS=restart-resets pnpm test:templates` exited 0: 23 kits `ok` and 4 declared opt-outs (`car-combat`, `farming`, `military-shooter`, `minimal`), with `pnpm test:tone` passing. Starter `playtests/restart-loading.playtest.json` and `native-playtests/restart-loading.playtest.json` both exited 0 through 20 restarts. Focused `starter-post-restart.spec.ts`, `atmosphere-sky.spec.ts`, `racing.spec.ts` and full `template.spec.ts` passed 122/122; `atmosphere-sky.spec.ts` scans every atmosphere kit's `prepareSky` and no scene `primeCloudTextures`. On this Intel/Xvfb laptop the kit-contract browser run needed a temporary local `--disable-vulkan-surface` recipe flag (reverted before commit) because the WASM renderer otherwise loses its device; the generated kits and scenarios were otherwise unchanged.

#### Phase 2: Verify actual launches
**Status:** DONE

- [x] Desktop without persistent storage reproduces the bypassed sky through restart. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop` with the built starter restart fixture and the [visual check](../automatic-defaults/README.md#how-to-qualify-a-default).
  — 2026-12-16: `node packages/playtest/dist/runner/cli.js ~/.cache/fleet-p995/candidate2/starter/native-playtests/restart-loading.playtest.json --target desktop --executable ~/.cache/fleet-p995/candidate2/starter/dist-native/starter/starter --host-arg --windowed --allow-software` exited 0: 1500 frames, 21 cloud memo calls all reporting `native host has no Cache API: generated content rebuilds each run`, `TN_CLOUD_TEXTURES` generation 1 seed 631, `sceneGeneration` 0→20, 4 live scene resources at every step and `status` playing ×20. Private Xvfb on this laptop has no DRI3, so the native player ran under Mesa llvmpipe (`VK_ICD_FILENAMES=/usr/share/vulkan/icd.d/lvp_icd.json`, adapter `software`/llvmpipe; hardware Vulkan exits on present). Visual check: two desktop runs per arm (baseline vs candidate, spawn and post-restart) judged NEUTRAL per frame and overall alongside the web hardware pairs below.

## Acceptance Criteria

- [x] AC-1 [local] A valid repeat web launch builds cloud noise zero times and reproduces the cold texture hashes. proof: [five paired starter runs](../asset-loading-performance/README.md#first-run) with generation counters and the [visual check](../automatic-defaults/README.md#how-to-qualify-a-default).
  — 2026-12-16: five alternating paired starter `pnpm bench:load --dist ... --network 20000:40 --runs 1 --json` cycles on the laptop (adapter `intel/gen-12lp`; five cold + ten repeat visits per arm, samples under `~/.cache/fleet-p995/bench/paired`). Every candidate cold visit logged `TN_CLOUD_TEXTURES:{"generation":1,"seed":631}` and stored memo hash `e02b4ce5`; every candidate repeat visit logged zero `TN_CLOUD_TEXTURES` generations and memo hit hash `e02b4ce5`. Baseline cold/repeat hash was also `e02b4ce5`. Visual check: two headed WebGPU runs per arm per pose (web hardware `intel/gen-12lp` verified in reports; desktop `software` llvmpipe), labeled BEFORE/AFTER pairs judged by a fresh `claude -p --model claude-sonnet-5-5 --allowedTools Read`: NEUTRAL for all 8/8 frames and overall. Playtest runner used the WebGPU recipe args plus `--disable-vulkan-surface` on this Intel Xvfb (default recipe loses its WASM device here), and the bench used the documented `TN_LOAD_BENCH_INIT` hook to observe the worker's reveal message.
- [x] AC-2 [local] Cold readiness stays within baseline spread. proof: the same paired runs against the current starter with empty storage.
  — 2026-12-16: same five paired runs (fresh browser profile per cycle). Candidate cold readiness samples `3654, 3691, 3709, 3582, 3474` ms, median **3654 ms** (range 3474–3709); baseline samples `3743, 3807, 3820, 3494, 3671` ms, median **3743 ms** (range 3494–3820). Every candidate sample sits inside the baseline range and the candidate spread is inside the baseline spread. Repeat medians (outside AC-2): candidate 1964 ms (1794–2228) vs baseline 1935 ms (1744–2218).

## Non-Goals

No new cache backend, arbitrary callback hashing or changes to lighting.
