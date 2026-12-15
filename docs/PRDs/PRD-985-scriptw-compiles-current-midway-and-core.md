# PRD-985 — Scriptw compiles current Midway and current core again

**Status:** NOT STARTED · **Owner:** João (follow-up, 2026-12-14) · **Follows:** PRD-974/975 (#907), PRD-976

## Problem

Scriptw compiled Midway on 2026-12-12 (sandbox `8431ad7`) and linked 38/38 kits on 2026-12-13
(engine `709bea790b`). On 2026-12-14, current Midway with current `develop` core fails the Scriptw
compile with **58 `SC0001` errors**. No gate runs the Scriptw compile, so later core and Midway
changes broke it without notice. The spike folder is still named `spikes/scriptc/`; the compiler
is the Scriptw fork (`scriptw 0.5.1`, `1372cc9`).

## Repro (Linux, 2026-12-14)

```sh
# engine checkout at develop 11a0c2f271 (#923), core dist rebuilt
pnpm --filter ./packages/core build
# the Rust CSS UI archive must exist at
#   packages/runtime-native/native/css-ui/target/release/libthreenative_css_ui.a
PATH=$HOME/.nvm/versions/node/v24.22.1/bin:$PATH \
SCRIPTW_SRC=$HOME/.cache/scriptw-spike/src \
TN_ENGINE_LIBS=<tn-engine-ui CMake build> \
SPIKE_OUT=$HOME/.cache/scriptw-spike/midway-20261214 \
node packages/runtime-native/spikes/scriptc/run.mjs \
  --player <sandbox>/midway-open-pacific/src/game.ts --canvas --package
```

Setup traps hit on the way (each is a task below): Node 20 cannot load the runner's `.ts`
imports, a stale `packages/core/dist` lacks `CSS_UI_SVG_ATTRIBUTES`, and the CSS UI archive is not
built by any install step.

## The 58 errors, by cause

| Group | Count | Examples | Likely cause |
|---|---|---|---|
| A · Browser globals in core dist | 28 | `navigator` ×6, `createImageBitmap` ×4, `window`, `ResizeObserver`, `OffscreenCanvas`, `PerformanceObserver`, `BroadcastChannel`, `Blob`, `Worker`, `EncodedAudioChunk`, `Storage` | Web-only code now reaches the native bundle unguarded, or the Scriptw lib set lacks the DOM declarations the earlier runs stubbed. |
| B · Strict-type errors in core dist | 13 | `receiveShadow`/`castShadow` accessor overridden as a field (`GrassField3D`, `ScatterField3D`, `LevelLight`); `TslNode` index signature; `image` read-only; `ISceneMrt` missing `output`/`normal`; empty `if` body; `string < number` | Core code added after the PRD-976 runs that Scriptw's checker rejects. |
| C · Stale generated player glue | 11 | `copyMatrixWorld` ×4, `parentWorldScratch` ×2, `projectRay`, `projectRayDepthFirst`, `localTrs`, `tracksTargetRoot`, `options`, missing `./pose-measure.js` | `player.mjs`/`pose.mjs`/`catalog.mjs` copy core sources by name; core renamed or split them (`pose-measure`). |
| D · Midway imports the core shim lacks | 4 | `isWeb` ×3, `IConfig.assets` | Midway gained `isWeb` and `defineGame({ assets })` after `8431ad7`. |

Full list: run the repro; the build log carries every file offset.

## Tasks

- [ ] T1 Pin the runner to Node ≥ 23.6 (fail fast with a named error on older Node).
- [ ] T2 Build or locate `libthreenative_css_ui.a` from `run.mjs`, or name the command in a fail-fast error.
- [ ] T3 Group C: copy the renamed/split core sources (`pose-measure`, `copyMatrixWorld`, ray projection) into the generated player.
- [ ] T4 Group A: guard web-only globals so they never reach the Scriptw bundle, or stub them in the Scriptw lib.
- [ ] T5 Group B: fix each core type error in `packages/core/src` (accessor-vs-field, read-only `image`, `ISceneMrt`).
- [ ] T6 Group D: export `isWeb` and accept `IConfig.assets` in the Scriptw core surface.
- [ ] T7 Gate: a local Scriptw compile check for one kit and Midway, so the next break is caught the day it lands.

## Acceptance

- AC-1: The repro exits 0 and stages `play` plus `tn-scriptw-player`.
- AC-2: The staged Midway opens on Linux X11, shows the HUD, and the SBD sits on the deck at start (the Dec 12 package showed no HUD and an airborne SBD).
- AC-3: T7's gate fails red on today's tree and passes green after T3–T6.

## Out of scope

- Making Scriptw the default player. V8 stays the default (PRD-976, `e000af39fa`).
- The paired RTX performance run (PRD-976, BLOCKED on a quiet desktop).
