---
prd_contract: v1
---

# PRD-970 — UiLayer safe-area, InputMap control hints, LoadingOverlay, and TouchControls

**Status:** DONE (2026-12-10, PR #901)
**Priority:** P1 — studio traces show 6+ judge failures from HUD elements clipped under the host toolbar, stale hardcoded control hints (`cairn-coop`, `racing`), crashes from `useUiState` outside `<UiLayer>`, and ~520 LOC of duplicated Three.js `loading.ts` + `touch-controls.ts` boilerplate across kits.
**Owner:** unassigned
**Depends on:** None

## Context

In `threenative-live-studio` run traces (2026-11-25 to 2026-12-07):
1. `Viewport` (`packages/core/src/viewport.ts`) computes `safeArea`, but `UiLayer` (`packages/ui/src/UiLayer.tsx`) does not propagate viewport/host toolbar insets into the UI root or expose a `<SafeArea>` container, leading to repeated `"HUD lap panel is placed under the studio toolbar"` judge failures.
2. Control legends in templates (`templates/starter/src/ui/Menu.tsx`) hardcode key/pad strings, causing stale or contradictory prompts when an agent edits `InputMap` bindings (`cairn-coop`: `"shift dash · stomp the walkers"` left in a survey-robot game).
3. Every kit copies ~340 LOC of raw Three.js `render/loading.ts` and ~170 LOC of raw Three.js `render/touch-controls.ts` (`CircleGeometry`/`RingGeometry`), wasting context tokens and causing repeated runtime errors.
4. `useUiState` outside `<UiLayer>` failed `cairn-climb` with an terse error without naming the exact JSX fix (`Wrap your component tree in <UiLayer>`).

## Solution

1. **Input binding descriptions (`@threenative/core`):** Add `InputMap.describeBindings(actions?)` in `packages/core/src/input.ts` returning human-readable key/mouse/gamepad labels per action so UI control hints stay synchronized with live `InputMap` bindings.
2. **Safe area & controls hint (`@threenative/ui`):** Propagate viewport/host safe-area insets (including CSS custom properties `--tn-safe-top/right/bottom/left` read from `document.documentElement` / `data-tn-safe-*` / `viewport` insets) inside `UiLayer.tsx`, provide `<SafeArea>` (`MarginContainer` / `USafeZone`), provide `<ControlsHint>` driven from binding descriptions, and enrich the `TN_UI_LAYER_MISSING` error message with the exact wrap fix.
3. **Engine-owned UI mechanisms (`@threenative/ui`):** Add `<LoadingOverlay>` (using `useUiStateDuringStartup` with game-supplied colors/logo/labels) and `<TouchControls>` (virtual stick + interactive action buttons marked `data-tn-interactive`, auto-shown on touchscreens with named overrides `enabled` / `alwaysShow`), exported from `packages/ui/src/index.ts`.

## Non-Goals

- Editing `packages/create-threenative/conventions.json`, `templates/racing/*`, `templates/platformer/*`, or `packages/core/src/spring-arm.ts` (owned by concurrent PRD-969).
- Replacing `templates/starter`'s existing interactive button positions verified by `native-playtests/react-hud.playtest.json`.

## Acceptance Criteria

- [x] AC-1: `InputMap.describeBindings()` returns formatted keyboard, mouse, and gamepad labels for configured bindings and handles empty/missing action lists cleanly. proof: `pnpm --filter @threenative/core exec vitest run __tests__/input-describe.spec.ts` — 5/5 passed (Phase 1).
- [x] AC-2: `UiLayer` publishes `--tn-safe-*` CSS variables, `<SafeArea>` respects host/viewport insets, `<ControlsHint>` renders binding descriptions without hardcoded text drift, and `TN_UI_LAYER_MISSING` explains how to wrap in `<UiLayer>`. proof: `pnpm --filter @threenative/ui exec vitest run __tests__/ui-layer.spec.tsx __tests__/safe-area-hints.spec.tsx` — 13/13 passed (Phase 1).
- [x] AC-3: `<LoadingOverlay>` reflects startup progress and hides on reveal, `<TouchControls>` auto-detects touchscreens with `alwaysShow`/`enabled` overrides and marks controls `data-tn-interactive`, and `templates/starter` adopts `<SafeArea>` / `<ControlsHint>` while passing its UI & restart playtests. proof: `pnpm --filter @threenative/ui test && pnpm --filter @threenative/core test && pnpm typecheck && pnpm lint` — all exit 0 (publint for both packages); `loading-touch.spec.tsx` 4/4; starter playtests above.

## Execution Phases

### Phase 1 — InputMap.describeBindings and UiLayer safe-area / ControlsHint
- [x] Add `InputMap.describeBindings(actions?)` in `packages/core/src/input.ts` with JSDoc `@situation`/`@constraint`/`@example` tags and unit tests in `packages/core/__tests__/input-describe.spec.ts`. proof: `pnpm --filter @threenative/core exec vitest run __tests__/input-describe.spec.ts`
  - 2026-12-10: red first (5/5 failed, `describeBindings is not a function`), then `pnpm exec vitest run packages/core/__tests__/input-describe.spec.ts packages/core/__tests__/input-rebind.spec.ts packages/core/__tests__/input.spec.ts` -> 74/74 passed. The root vitest config needs the repo-relative path; the package-relative form finds no files.
- [x] Update `packages/ui/src/UiLayer.tsx` (CSS var `--tn-safe-*` propagation from host/document/viewport + clearer `TN_UI_LAYER_MISSING` message) and add `<SafeArea>` and `<ControlsHint>` in `packages/ui/src/` exported from `packages/ui/src/index.ts`. proof: `pnpm --filter @threenative/ui exec vitest run __tests__/ui-layer.spec.tsx __tests__/safe-area-hints.spec.tsx`
  - 2026-12-10: `pnpm exec vitest run packages/ui/__tests__/ui-layer.spec.tsx packages/ui/__tests__/safe-area-hints.spec.tsx` -> 13/13 passed; against develop's `UiLayer.tsx` the safe-area and wrap-message tests fail (2/8 red).

### Phase 2 — Engine-owned LoadingOverlay and TouchControls in `@threenative/ui`
- [x] Add `<LoadingOverlay>` and `<TouchControls>` (respecting `data-tn-interactive`, touch availability convention, and named overrides `enabled` / `alwaysShow`) in `packages/ui/src/` with complete `@situation`/`@constraint`/`@example` JSDoc tags on exports in `packages/ui/src/index.ts`. proof: `pnpm --filter @threenative/ui typecheck`
  - 2026-12-10: `pnpm --filter @threenative/ui typecheck` -> exit 0. Touch detection reads `navigator.maxTouchPoints` in `TouchControls`. A first version re-exported core's `isTouchscreenAvailable` on `@threenative/core/ui-layer`; that merged `platform.ts` into the tsup chunk holding `dev-global.ts` and put `__THREENATIVE__` into abyss-framework's production `playtest-*.js` (CI `build-artifacts`, run 48708609369). Reproduced locally (`TN_CORE_BOUNDARY_FAILED`), re-export removed, `pnpm exec tsx scripts/check-core-boundary.ts` -> passed after rebuilding core, ui and abyss-framework.
- [x] Add unit tests in `packages/ui/__tests__/loading-touch.spec.tsx` covering progress rendering/reveal hiding, touch auto-show/override, stick delta clamping, and button intent/callback emission. proof: `pnpm --filter @threenative/ui exec vitest run __tests__/loading-touch.spec.tsx`
  - 2026-12-10: `pnpm exec vitest run packages/ui/__tests__/loading-touch.spec.tsx` -> 4/4 passed after the clamp test caught a `-0` axis (fixed in `clampStickDelta`); `pnpm exec vitest run packages/ui` -> 40/40.

### Phase 3 — Manifest sync and starter template adoption
- [x] Regenerate capability manifest, docs, and API surface (`pnpm capabilities:sync && pnpm api:surface:sync`). proof: `pnpm capabilities:check && pnpm api:surface:check && pnpm budgets`
  - 2026-12-10: `pnpm capabilities:check` -> fresh, 728 entries; `pnpm api:surface:check` -> ok, 703 symbols; `pnpm budgets` -> exit 0 after `UiLayer` read `MutationObserver` off the realm like the hit-region registry (the native-shim check rejected a bare global); `pnpm quality` -> exit 0.
- [x] Adopt `<SafeArea>` and `InputMap.describeBindings()` / `<ControlsHint>` in `packages/create-threenative/templates/starter/` (without moving `Menu` button coordinates tested by `react-hud.playtest.json`) and verify `starter` playtests (`survives.playtest.json`, `restart-loading.playtest.json`) plus repo checks. proof: `pnpm typecheck && pnpm lint && pnpm quality`
  - 2026-12-10: `pnpm typecheck` -> exit 0; `pnpm lint` -> exit 0; `pnpm quality` -> exit 0. A starter scaffolded from local packages (Wasm engine rebuilt for this tree) passes `playtests/survives.playtest.json` and `playtests/restart-loading.playtest.json` (exit 0, 0 failures, headed `--browser-recipe webgpu` on a hardware adapter with `texture-compression-bc`). In that build the menu reads `↑←↓→ / WASD move · Shift run · Space jump the gap · Wheel zoom · reach the flag` from the published bindings; `pause`/`restart` stay at left 41 px / 112 px (Menu markup unchanged, insets 0); setting `data-tn-safe-top="48"` on `<html>` moved the score panel from 39 px to 87 px. Screenshot: `~/Downloads/prd970-ui-ergonomics/starter-host-toolbar-48px.png`. Scaffold pin moved (`pnpm scaffold:pin`, starter kit hash only); 11 create-threenative template specs -> 499/499. `native-playtests/react-hud.playtest.json` needs the native desktop host and was not run.
