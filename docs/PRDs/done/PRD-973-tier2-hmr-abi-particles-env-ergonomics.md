---
prd_contract: v1
---

# PRD-973 — Tier 2 HMR, state/context types, GPUParticles3D safety, and EnvironmentPreset ergonomics

**Status:** DONE — all three phases and acceptance criteria verified locally on 2026-12-10
**Priority:** P1 — studio traces show repeated build/runtime failures from strict `Record<string, unknown>` state constraints (42x `TS2344`), missing `SceneContext` alias (6x `TS2305`), `IRendererLike` missing `shadowMap` (8x `TS2741`), `TN_WASM_RENDERER_SINGLE` double-renderer crashes on HMR (5+ runs), unattached `GPUParticles3D` crashes (77x/frame blanking `copper-cascade`), opaque sphere smoke defaults, and multi-file sky/fog/triplanar look boilerplate.
**Owner:** prd-973 lane (Claude Opus 5.5)
**Depends on:** None

## Context

Analysis of recent `threenative-live-studio` run traces (2026-11-25 to 2026-12-07) identified high-ROI ergonomic and Three.js↔ThreeNative seam friction outside already-landed `PRD-952` phases 1–2 and `DataTexture` defaults:
1. **`TState extends Record<string, unknown>` friction (42× `TS2344`):** `packages/core/src/{state,scene,game,hot}.ts` require an index signature on `TState`, rejecting standard TypeScript `interface GameState { ... }`.
2. **Missing type aliases / renderer seam (`TS2305`, `TS2741`):** Agents frequently import `SceneContext` (`@threenative/core`) and pass `ctx.renderer` (`IRendererLike`) where a `ShadowRenderer` (`{ shadowMap }`) is expected.
3. **HMR `TN_WASM_RENDERER_SINGLE` crashes:** When Vite hot-reloads `main.ts` or when `hot.dispose` throws or races an async startup, a second Wasm renderer attempts to claim the singleton slot and crashes the preview.
4. **`GPUParticles3D` unattached crash & opaque smoke spheres:** Calling `process()`/`emitParticle()` before renderer attachment throws every frame and blanks the game (`copper-cascade`, 77× errors), while smoke/dust emitters without an explicit sprite map render as opaque squares/spheres unless `softCircleDataTexture` is wired.
5. **Multi-file environment sprawl & stretched vertical UVs:** Games split look setup across 6–9 files (`gpuSky`, `clouds`, `atmosphere`, `heightFog`, `lighting`, `exposure`, `postprocessing`) causing conflicting sky/fog overrides, and vertical rock/cliff faces stretch planar caustics (`tidepool-salvage`).

## Solution

1. **Phase 1 — State/Context/Renderer Types & HMR Lifecycle:**
   - Relax `TState extends Record<string, unknown>` → `TState extends object` in `packages/core/src/{state,scene,game,hot}.ts`.
   - Export `export type SceneContext<TState extends object = Record<string, unknown>, TPhysics = undefined> = ICtx<TState, TPhysics>;` from `packages/core/src/index.ts` and expose `shadowMap` cleanly on `IRendererLike` / `wrapRenderer` (`packages/core/src/renderer.ts`).
   - Make `acceptHotUpdate` / `createRenderer` / `game.stop()` cleanly dispose any lingering active renderer (even across async start races or `assertPortableState` failures) before initializing the replacement renderer on HMR.
2. **Phase 2 — `GPUParticles3D` Pre-Attach Safety & Soft-Sprite Default:**
   - Allow `GPUParticles3D` `emitParticle()` to queue requests and `process()` to cleanly no-op with a one-time `reportMarkerOnce("TN_PARTICLES_UNATTACHED", ...)` diagnostic when not yet attached to a renderer, flushing queued bursts upon attach (while keeping explicit post-release errors intact).
   - Provide a soft-radial alpha sprite default option/preset (`softSprite` / `softCircleDataTexture`) on `GPUParticles3D` / particle helpers with an explicit override (`softSprite: false` or custom `map`).
3. **Phase 3 — Unified `EnvironmentPreset` (`applyEnvironment`) & Triplanar UV Helper:**
   - Add `packages/core/src/look/environment-preset.ts` exposing a single declarative `applyEnvironment(scene, renderer, config)` (or `configureEnvironment`) unifying sky/background, fog/height-fog (accepting any `ColorRepresentation`), directional/hemisphere lighting, IBL environment, exposure, and post stages (`WorldEnvironment`) without replacing game control over look parameters.
   - Add a reusable `applyTriplanarUvs(geometry, scale?)` helper for cliff/rock meshes so vertical surfaces avoid texture stretching.
   - Export all new symbols with complete JSDoc tags, sync `capabilities.json` & `api-surface.json`, and run tests + quality checks.

## Non-Goals

- Editing `packages/runtime-native/*` C++ sources (`PRD-952` Phase 3 owns C++ `transmission` and `TN_RENDERER` dedupe).
- Editing `packages/ui/*`, `packages/core/src/spring-arm.ts`, `packages/core/src/input.ts`, `packages/create-threenative/conventions.json`, or `packages/create-threenative/templates/*` (owned by sibling PRDs).

## Acceptance Criteria

- [x] AC-1: `interface GameState` (no index signature) compiles cleanly with `defineGame`, `Scene`, `acceptHotUpdate`, and `SceneContext`, `IRendererLike` exposes `shadowMap` cleanly, and HMR / double-start disposes any prior renderer without throwing `TN_WASM_RENDERER_SINGLE`. proof: `pnpm --filter @threenative/core exec vitest run __tests__/hot-ergonomics.spec.ts` — run from the root as `pnpm exec vitest run packages/core/__tests__/hot-ergonomics.spec.ts`: 8/8 passed; the spec type-checks under root `pnpm typecheck` (exit 0).
- [x] AC-2: Unattached `GPUParticles3D` warns once (`TN_PARTICLES_UNATTACHED`) instead of throwing on `process()` / `emitParticle()`, flushes queued bursts on attach, and supports soft-radial sprite defaults (`softSprite`). proof: `pnpm --filter @threenative/core exec vitest run __tests__/particles-ergonomics.spec.ts` — run from the root as `pnpm exec vitest run packages/core/__tests__/particles-ergonomics.spec.ts`: 7/7 passed.
- [x] AC-3: `applyEnvironment` and `applyTriplanarUvs` unify scene look/fog/lighting/post configuration and vertical surface UV projection, are indexed in `capabilities.json` + `api-surface.json`, and pass repo typecheck, lint, tests, budgets, and quality checks. proof: `pnpm --filter @threenative/core test && pnpm capabilities:check && pnpm api:surface:check && pnpm typecheck && pnpm lint && pnpm budgets && pnpm quality` — each exit 0; `capabilities.json` and `api-surface.json` carry both symbols; `environment-preset.spec.ts` 8/8 passed.

## Decisions

- 2026-12-10, prd-973 lane: the proof commands run from the repo root as `pnpm exec vitest run packages/core/__tests__/<spec>`. The filtered form `pnpm --filter @threenative/core exec vitest run __tests__/<spec>` finds no test files, because the root `vitest.config.ts` include globs are root-relative.
- 2026-12-10, prd-973 lane: the soft-sprite default applies only to a particle material with no `map`, `alphaMap`, `colorNode` or `opacityNode` (it would draw opaque squares), prints `TN_PARTICLES_SOFT_SPRITE` once, and `softSprite: false` or a game `map` overrides it. Core's own particle materials set `colorNode`, so their look does not change. Registering it in `packages/create-threenative/conventions.json` is left to that file's owning PRD (out of scope here).
- 2026-12-10, prd-973 lane: `applyEnvironment` sets a height fog only as the game's own TSL node (`fogNode`); the height-fog maths stays generated game source in `src/render/heightFog.ts`. Every colour, density, intensity, position and exposure is a required config value, the same rule as `render/daylight.ts`.

## Execution Phases

### Phase 1 — State/Context/Renderer types and HMR renderer teardown
- [x] Relax `TState extends object` across `packages/core/src/{state,scene,game,hot}.ts`, export `SceneContext`, add `shadowMap` adapter on `IRendererLike`/`wrapRenderer`, and ensure HMR/re-entry disposes any previous active renderer before constructing the next. proof: `pnpm --filter @threenative/core typecheck` — exit 0 (2026-12-10); root `pnpm typecheck` exit 0. The constraint is relaxed in every core file that carried it (also `game-boot-phase`, `game-frame-loop`, `game-startup`, `game-ui`, `playtest`, `replay`); `createRenderer` keeps a page-level live-renderer set, waits for a start still in `init()`, releases what the page still holds on `TN_WASM_RENDERER_SINGLE`, retries once and prints `TN_RENDERER_REPLACED`.
- [x] Add unit tests in `packages/core/__tests__/hot-ergonomics.spec.ts` proving interface-typed `GameState`, `SceneContext` alias, `shadowMap` typing/forwarding, and clean HMR renderer replacement. proof: `pnpm exec vitest run packages/core/__tests__/hot-ergonomics.spec.ts` — 8/8 passed; on the HEAD `renderer.ts` 5/8 failed (red-green). Related: `hot.spec`, `game-stop-order.spec`, `renderer*.spec`, `three-native/__tests__/browser-renderer.spec` — 14 files, 307/307 passed.

### Phase 2 — GPUParticles3D pre-attach safety and soft-sprite default
- [x] Update `packages/core/src/particles.ts` so pre-attach `process()`/`emitParticle()` warn once via `reportMarkerOnce` and queue bursts instead of throwing every frame, and add soft-radial sprite default option (`softCircleDataTexture`) with named override. proof: `pnpm exec vitest run packages/core/__tests__/particles-ergonomics.spec.ts` — 7/7 passed; on the HEAD `particles.ts` 5/7 failed (red-green).
- [x] Confirm existing particle unit tests remain green (`particles*.spec.ts`). proof: `pnpm exec vitest run packages/core/__tests__/particles` — 2 files, 39/39 passed. `particles.spec.ts` "fails closed" now expects a pre-attach `emitParticle()` to queue, not throw (the behaviour this phase changes).

### Phase 3 — Unified EnvironmentPreset, triplanar UV helper, and manifest sync
- [x] Implement `applyEnvironment` in `packages/core/src/look/environment-preset.ts` and `applyTriplanarUvs` (plus unit tests in `packages/core/__tests__/environment-preset.spec.ts`), exported from `packages/core/src/index.ts` with complete `@situation`/`@constraint`/`@example` JSDoc tags. proof: `pnpm exec vitest run packages/core/__tests__/environment-preset.spec.ts` — 8/8 passed; `constraints.spec.ts` green with the file listed beside `render/daylight.ts`.
- [x] Regenerate `packages/core/capabilities.json` and `scripts/api-surface.json` (`pnpm capabilities:sync && pnpm api:surface:sync`) and verify full repo checks. proof: `pnpm --filter @threenative/core test && pnpm capabilities:check && pnpm api:surface:check && pnpm typecheck && pnpm lint && pnpm budgets && pnpm quality && pnpm check:docs` — each exit 0 (manifest 724 entries; api surface 699 symbols, breaks announced in `CHANGELOG.md`; lint 0 errors). Full core suite `pnpm exec vitest run packages/core`: 373 files, 5242 passed, 6 skipped, 0 failed.
