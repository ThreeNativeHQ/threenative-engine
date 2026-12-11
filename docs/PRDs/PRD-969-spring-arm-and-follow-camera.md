---
prd_contract: v1
---

# PRD-969 — SpringArm3D and FollowCamera3D camera rig

**Status:** PARTIAL — Phases 1-2 done, Phase 3 in progress
**Priority:** P1 — studio traces show `src/render/camera.ts` is the most edited file across builds (83 edits in 6 runs) and camera wall-clipping is a recurring judge failure across genres (`racing`, `tidepool-salvage-night`, `copper-cascade`).
**Owner:** prd-969 lane (Claude Opus 5.5)
**Depends on:** None

## Context

In `threenative-live-studio` run traces (2026-11-25 to 2026-12-07), every genre re-implements chase/orbit camera math by hand (`templates/racing/src/render/camera.ts` 102 LOC, `templates/platformer/src/render/camera.ts`, 200 LOC `createOrbitCamera` in `copper-cascade`, 31 LOC `ChaseCamera` in `glasshouse-courier`). Common failures observed across runs:
1. Cameras clip into walls, pillars, buildings, and dock posts because collision pullback is optional/missing.
2. Module-level globals (`let chaseYaw = 0; let surge = 0;`) cause stale camera state across `ctx.goto` scene resets and Vite HMR reloads.
3. Frame-rate-dependent or un-clamped heading snaps cause 84° single-tick swings and twitchy yaw jerk.

Godot's `SpringArm3D`, Unreal's `USpringArmComponent`, and Unity Cinemachine's `ThirdPersonFollow` + `Deoccluder` make collision pullback and smoothed follow the default mechanism while leaving offsets, FOV, lag, and framing in game code.

## Solution

Add a pure-mechanism `SpringArm3D` and `FollowCamera3D` in `packages/core/src/spring-arm.ts` (exported from `@threenative/core`):
- **Default collision pullback (`collision: true`):** accepts `ctx.physics` ray/cast or a custom `probe(origin, target) => hitDistance | undefined`, pulling the arm inside `hitDistance - margin` (clamped by `minLength`) so geometry never occludes the subject unless explicitly overridden (`collision: false`, reported via `TN_SPRING_ARM`).
- **Frame-rate-independent damping & framing:** `positionLag`, `rotationLag`, `leadBase` / `leadPerMps` look-ahead, velocity-vs-heading follow blend, speed/boost FOV surge, banking helper, pointer/stick orbit pitch/yaw clamps, and explicit `snap()` / `reset()` with all state on the instance (zero module globals).
- **Capabilities & conventions:** register a `spring-arm` convention row in `packages/create-threenative/conventions.json` + anchor in `packages/create-threenative/agent-docs/references/conventions.md`, rebuild `capabilities.json` / `api-surface.json` / agent mirrors, and adopt in `templates/racing/src/render/camera.ts` and `templates/platformer/src/render/camera.ts`.

## Non-Goals

- Picking genre-specific camera distances, angles, or FOV values inside `@threenative/core` (framing remains game-authored in `src/render/camera.ts`).
- Changing UI overlays, `InputMap`, `Hot`, or `WorldEnvironment` (covered by sibling PRDs).

## Acceptance Criteria

- [ ] AC-1: `SpringArm3D` and `FollowCamera3D` pull the camera inside obstructing geometry by default, respect `collision: false` (reporting the override), damp without module globals, and expose `snap()`/`reset()`. proof: `pnpm --filter @threenative/core exec vitest run __tests__/spring-arm.spec.ts`
- [ ] AC-2: `spring-arm` is indexed in `conventions.json`, documented in `conventions.md`, exported in `capabilities.json` + `api-surface.json`, and discoverable via capability search. proof: `pnpm --filter @threenative/core build && pnpm capabilities:check && pnpm api:surface:check && pnpm exec vitest run scripts/__tests__/kit-conventions.spec.ts`
- [ ] AC-3: `templates/racing` and `templates/platformer` use `FollowCamera3D`/`SpringArm3D` and pass typecheck, lint, quality, and camera playtests. proof: `pnpm typecheck && pnpm lint && pnpm budgets && pnpm quality` and template playtest runs (`steady-camera`, `survives`)

## Execution Phases

### Phase 1 — SpringArm3D and FollowCamera3D in `@threenative/core`
- [x] Implement `SpringArm3D` and `FollowCamera3D` in `packages/core/src/spring-arm.ts` and export from `packages/core/src/index.ts` with complete `@situation`/`@constraint`/`@example` JSDoc tags. proof: `pnpm --filter @threenative/core typecheck` — exit 0 (2026-12-10); CHARTER and core AGENTS admit the rig as mechanism
- [x] Add unit tests in `packages/core/__tests__/spring-arm.spec.ts` proving wall pullback, `collision: false` override reporting, frame-rate-independent damping, velocity-vs-heading follow, orbit pitch clamping, FOV boost kick, and `snap()`/`reset()` isolation. proof: `pnpm --filter @threenative/core exec vitest run __tests__/spring-arm.spec.ts` — the root vitest config owns the include, so the run is `pnpm exec vitest run packages/core/__tests__/spring-arm.spec.ts`: 14/14 pass; mutations `collision ?? false` (6 fail) and linear lag `min(1, lag*dt)` (1 fail) are caught

### Phase 2 — Conventions, capabilities, and API surface sync
- [x] Add `spring-arm` convention row to `packages/create-threenative/conventions.json`, add matching `#spring-arm` anchor to `packages/create-threenative/agent-docs/references/conventions.md`, and run `pnpm sync:agents`. proof: `pnpm exec vitest run scripts/__tests__/kit-conventions.spec.ts scripts/__tests__/sync-agent-docs.spec.ts` — 86/86 pass (2026-12-10); the row is `symbol: FollowCamera3D` on `platformer` and `racing`, worded to keep platformer's router at 1,271 words, the cap
- [x] Regenerate `packages/core/capabilities.json`, capability docs, and `scripts/api-surface.json` (`pnpm capabilities:sync && pnpm api:surface:sync`). proof: `pnpm capabilities:check && pnpm api:surface:check && pnpm budgets` — all exit 0 (api surface: 699 symbols; capability imports 695/695 resolvable)

### Phase 3 — Template adoption and end-to-end verification
- [ ] Adopt `FollowCamera3D` / `SpringArm3D` in `packages/create-threenative/templates/racing/src/render/camera.ts` (wiring track/physics obstruction probe without breaking `steady-camera`) and `packages/create-threenative/templates/platformer/src/render/camera.ts` (replacing manual follow/raycast pullback). proof: `pnpm --filter @threenative/create-threenative test` (plus template typecheck)
- [ ] Verify existing camera/gameplay playtests on `racing` (`steady-camera.playtest.json`, `survives.playtest.json`) and `platformer` (`survives.playtest.json`) and run repo checks. proof: `pnpm typecheck && pnpm lint && pnpm check:docs && pnpm quality`
