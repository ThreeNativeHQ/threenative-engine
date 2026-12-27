---
prd_contract: v1
---

# PRD-1044 — A developer menu with a recorder in every game

**Status:** PARTIAL — web pages and worker games done, native open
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

- [x] Engine, fallback reason, card, frame rate, time split, limit verdict, files, long tasks and log in one panel. proof: `dev-menu.spec.ts` 12 passed; a private game: store build with this core, Brave, RTX 2080, 60 Hz, 2026-12-26: all lines filled while playing, pointer lock kept, panel file absent before first use
- [x] A visible notice after a fallback to Three.js, silent for a forced fallback and for automated browsers. proof: `dev-menu.spec.ts`; a private game: store build with this core, Brave, RTX 2080, 60 Hz, 2026-12-26: notice with reason after a device-lost mark, none for `?tnWebglFallback=1`, Restart returned to Wasm

### Phase 2 — Recorder

- [x] The shortcut starts and stops a recording. It saves the measurements as JSON and the picture as video. proof: a private game: store build with this core, Brave, RTX 2080, 60 Hz, 2026-12-26: 16 s gave a 27 kB JSON (978 frames, 4 windows) and an 8 MB H.264 video, 1632x870
- [x] Both shortcuts can be changed, survive a reload and can be reset. proof: a private game: store build with this core, Brave, RTX 2080, 60 Hz, 2026-12-26: new keys worked, old key did nothing, the key survived a reload, Reset restored the defaults

- [x] The video is MP4 with the game's sound, where the browser can write it. proof: a private game, Brave 158, RTX 2080, 2026-12-26: 278 s, H.264 1382x672, Opus stereo, mean volume -16.5 dB
- [x] The DOM HUD is in the video and stays on the screen (João, 2026-12-26: "just maek sure it records the HUD too"). HTML-in-Canvas draws it. Filming the tab with getDisplayMedia broke the HUD on the screen after about 40 s. proof: `dev-menu.spec.ts`; a private game on Intel Iris Xe: 70 s without a black picture, 8 pictures skipped by the engine; no jump on the screen at the start and the stop
- [x] The video keeps the pictures that the game draws. proof: a private game on Intel Iris Xe, 20 s each: 432 of 439 with `captureStream()`, 301 of 456 with `captureStream(60)`
- [ ] The video has 60 pictures per second in a game that runs at 60. proof: a recording on the RTX 2080 after the `captureStream()` change

### Phase 3 — Worker and native games

- [x] A worker game shows the same numbers through its page, and records. proof: the starter template with this core, Brave 158, Intel Iris Xe, 2026-12-26: all lines filled, 12 s video with 713 pictures (59 per second) and sound. With an outdated Wasm file the menu says that the page runs on Three.js
- [ ] A native game opens the same menu. **Native games have no menu yet**: the panel is DOM and the native host has none.

## Cost

Page work per picture in the same run, one sample each of 10 to 15 s: closed 10.55 ms, menu open 11.20 ms, recording with video 12.13 ms. The scene moves on between the samples, so this is an order of size and not a benchmark. The panel file is 5.5 kB compressed and loads on first use.
