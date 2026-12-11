---
prd_contract: v1
---

# PRD-970 — UiLayer safe-area, InputMap control hints, LoadingOverlay, and TouchControls

**Status:** PARTIAL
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

- [ ] AC-1: `InputMap.describeBindings()` returns formatted keyboard, mouse, and gamepad labels for configured bindings and handles empty/missing action lists cleanly. proof: `pnpm --filter @threenative/core exec vitest run __tests__/input-describe.spec.ts`
- [ ] AC-2: `UiLayer` publishes `--tn-safe-*` CSS variables, `<SafeArea>` respects host/viewport insets, `<ControlsHint>` renders binding descriptions without hardcoded text drift, and `TN_UI_LAYER_MISSING` explains how to wrap in `<UiLayer>`. proof: `pnpm --filter @threenative/ui exec vitest run __tests__/ui-layer.spec.tsx __tests__/safe-area-hints.spec.tsx`
- [ ] AC-3: `<LoadingOverlay>` reflects startup progress and hides on reveal, `<TouchControls>` auto-detects touchscreens with `alwaysShow`/`enabled` overrides and marks controls `data-tn-interactive`, and `templates/starter` adopts `<SafeArea>` / `<ControlsHint>` while passing its UI & restart playtests. proof: `pnpm --filter @threenative/ui test && pnpm --filter @threenative/core test && pnpm typecheck && pnpm lint`

## Execution Phases

### Phase 1 — InputMap.describeBindings and UiLayer safe-area / ControlsHint
- [ ] Add `InputMap.describeBindings(actions?)` in `packages/core/src/input.ts` with JSDoc `@situation`/`@constraint`/`@example` tags and unit tests in `packages/core/__tests__/input-describe.spec.ts`. proof: `pnpm --filter @threenative/core exec vitest run __tests__/input-describe.spec.ts`
- [ ] Update `packages/ui/src/UiLayer.tsx` (CSS var `--tn-safe-*` propagation from host/document/viewport + clearer `TN_UI_LAYER_MISSING` message) and add `<SafeArea>` and `<ControlsHint>` in `packages/ui/src/` exported from `packages/ui/src/index.ts`. proof: `pnpm --filter @threenative/ui exec vitest run __tests__/ui-layer.spec.tsx __tests__/safe-area-hints.spec.tsx`

### Phase 2 — Engine-owned LoadingOverlay and TouchControls in `@threenative/ui`
- [ ] Add `<LoadingOverlay>` and `<TouchControls>` (respecting `data-tn-interactive`, touch availability convention, and named overrides `enabled` / `alwaysShow`) in `packages/ui/src/` with complete `@situation`/`@constraint`/`@example` JSDoc tags on exports in `packages/ui/src/index.ts`. proof: `pnpm --filter @threenative/ui typecheck`
- [ ] Add unit tests in `packages/ui/__tests__/loading-touch.spec.tsx` covering progress rendering/reveal hiding, touch auto-show/override, stick delta clamping, and button intent/callback emission. proof: `pnpm --filter @threenative/ui exec vitest run __tests__/loading-touch.spec.tsx`

### Phase 3 — Manifest sync and starter template adoption
- [ ] Regenerate capability manifest, docs, and API surface (`pnpm capabilities:sync && pnpm api:surface:sync`). proof: `pnpm capabilities:check && pnpm api:surface:check && pnpm budgets`
- [ ] Adopt `<SafeArea>` and `InputMap.describeBindings()` / `<ControlsHint>` in `packages/create-threenative/templates/starter/` (without moving `Menu` button coordinates tested by `react-hud.playtest.json`) and verify `starter` playtests (`survives.playtest.json`, `restart-loading.playtest.json`) plus repo checks. proof: `pnpm typecheck && pnpm lint && pnpm quality`
