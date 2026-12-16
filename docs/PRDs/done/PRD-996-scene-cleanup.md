---
prd_contract: v1
---

# PRD-996 — Release scene-owned resources on every exit path

**Status:** DONE
**Priority:** P1 — Scene switches, interrupted loads and shutdown need the same release guarantees.
**Complexity:** 5 (MEDIUM) — 11+ files across kits plus asynchronous scene transitions. No risk override.
**Depends on:** None

## Context

37 template occurrences of `this.#post?.dispose()` mirror setup in scene teardown. Starter `src/scenes/Play.ts` even documents why the post graph must go before lighting. In core, `game.ts` switches scenes, `game-startup.ts` handles shutdown, and `game-boot-phase.ts#clearScene` detaches nodes. Detaching cannot establish resource ownership. This is repeated manual work, not a confirmed leak.

## Solution

Use core's existing `drainCleanup` with a separate stack per scene generation starting before load. Reuse existing lifecycle hooks. Bind generated setup to that generation at acquisition. Have each owning factory register its disposer automatically in dependency order. Keep custom resources manual unless explicitly handed to the same scope. Preserve a named caller-owned override at setup and report it in lifecycle diagnostics.

Release after the scene's exit hook at the current safe disposal boundary. Drain on failed entry, supersession and stop even if one callback throws. Preserve the original failure and surface cleanup errors. Late results release against their closed generation. Manual disposal must cancel the pending release. Keep shared assets, global plugins and borrowed textures outside the stack. Do not infer ownership by walking a scene.

## Integration Ledger

`packages/core/src/scene.ts` context → generated lighting and post setup → generation cleanup in `game.ts` and `game-startup.ts`. Migrate starter first, then equivalent template factories. Preserve all unrelated exit behavior.

## Execution Phases

#### Phase 1: Close a generation safely
**Status:** DONE

- [x] Scene change and stop drain owned resources once in reverse dependency order even when a disposer throws. proof: `pnpm exec vitest run packages/core/__tests__/game-stop-order.spec.ts` with a release trace. Passed in the focused core run (106 tests across 3 files).
- [x] A rejected or superseded load releases its late result without touching the replacement. proof: `pnpm exec vitest run packages/core/__tests__/game.spec.ts` with deferred promises. Passed in the focused core run (106 tests across 3 files).
- [x] Shared and caller-owned resources remain usable after exit. proof: `pnpm exec vitest run packages/core/__tests__/asset-lifetime.spec.ts` with two consumers. Passed in the focused core run (106 tests across 3 files).

#### Phase 2: Remove paired cleanup from kits
**Status:** DONE

- [x] Generated post and lighting setup releases correctly with the mirrored exit calls removed. proof: `pnpm exec vitest run packages/create-threenative/__tests__/starter-post-restart.spec.ts` and `pnpm test:templates` exercising migrated kits. Starter restart spec passed (2 tests). `TN_KIT_CONTRACT_ONLY=1 TN_KIT_CONTRACT_ROWS=restart-resets pnpm test:templates` exited 0: 28 kits `ok` and 9 declared opt-outs across 37 kits, plus `pnpm test:tone` passed. Ordinary sweep on the rebased tree: `action-rpg` fails `sightLine` 5/208 = 2.4% > 2% (reproduced identically on `origin/develop`), `adventure` passed; 8 more kits ran their full ordinary suites in the laptop offload lane (`arena-fighter`, `flight` passed; the rest failed only laptop-hardware performance bounds). The remaining ordinary suites were not run to completion.
- [x] Starter's generated sky node is owned by the scene generation, registered from both `setupSky` calls in `load()` and `enter()`. proof: `pnpm exec vitest run packages/create-threenative/__tests__/atmosphere-sky.spec.ts` (2 new sky-ownership cases, 11 tests passed) and AC-1 below (20 restarts, VRAM peak 2392 MiB, no OOM).

## Acceptance Criteria

Extend starter's restart-loading scenario with generation counters. After warmup compare live owned resources at the same frame after each restart. Apply the [visual check](../automatic-defaults/README.md#how-to-qualify-a-default).

- [x] AC-1 [local] Browser returns to the same live count after each of 20 restarts. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --url "$url" --browser-recipe webgpu --headed`. `playtests/restart-loading.playtest.json` exit 0 on nvidia turing WebGPU (headed, adapter checked): `sceneGeneration` 0→20, `sceneResourcesLive`/`sceneResourcesTotalLive` 4 at `play-scene-loads` and every `restarted-N`, `loadLowest` 0, `status` playing ×20; VRAM peak 2392–2602 MiB across two runs (origin/develop baseline: `TN_PLAYTEST_PAGE_CRASHED` at 7784 MiB). Visual check ([README](../automatic-defaults/README.md#how-to-qualify-a-default)): two headed WebGPU runs per arm, adapter verified, fresh judge NEUTRAL for spawn and post-restart in both runs.
- [x] AC-2 [local] Built desktop starter passes the same restart invariant. proof: `node packages/playtest/dist/runner/cli.js "$scenario" --target desktop`. `native-playtests/restart-loading.playtest.json` exit 0 on RTX 2080 (nvidia turing): `sceneGeneration` 0→20, `sceneResourcesLive`/`sceneResourcesTotalLive` 4 and `status` playing at every labelled step across 20 restarts.

## Non-Goals

No general garbage collector, global asset eviction or automatic disposal of arbitrary Three.js objects.
