---
prd_contract: v1
---

# PRD-1044 — A developer menu with a recorder in every game

**Status:** IN PROGRESS
**Priority:** P1 — a slow published game cannot say which engine runs or what limits it.
**Owner:** João (2026-12-26: "it cant fallback to threejs and not tell me", "we need some sort of development console in all TN games", "Should be shipped to all games for debugging")
**Depends on:** none

## Goal

Every web game, published builds included, opens the same menu with one shortcut. The menu names the running engine first, then the numbers that explain the frame rate. A second shortcut records a session to a file. A game that falls back to Three.js tells the player.

## Decisions

- **Core, plain DOM.** `DebugOverlay` (`@threenative/ui`) needs React, a mount in each game and a dev build. The menu must reach games that mount nothing, so it lives in `packages/core`. `DebugOverlay` keeps the entity and geometry tabs of dev builds.
- **Shortcuts:** `Ctrl+Shift+Backquote` opens the menu and `Ctrl+Shift+9` records. Both match the physical key. The menu changes them and keeps them in `localStorage`. `?tnMenu=1` opens the menu on a phone.
- **No cost when closed.** The panel is a separate chunk that loads on first use. The menu keeps the pointer lock, so the game does not pause.
- **Opt-out:** `defineGame({ devMenu: false })`.

## Phases

### Phase 1 — Menu and notice

- [ ] Engine, fallback reason, card, frame rate, time split, limit verdict, files, long tasks and log in one panel. proof: `dev-menu.spec.ts` and a browser capture of a published build
- [ ] A visible notice after a fallback to Three.js, silent for a forced fallback and for automated browsers. proof: `dev-menu.spec.ts` and a browser capture

### Phase 2 — Recorder

- [ ] The shortcut starts and stops a recording. It saves the measurements as JSON and the picture as video. proof: browser run that reads both files
- [ ] Both shortcuts can be changed, survive a reload and can be reset. proof: browser run

### Phase 3 — Worker and native games

- [ ] A worker game shows the same numbers through its page. proof: `worker` spec
- [ ] A native game opens the same menu. proof: desktop run
