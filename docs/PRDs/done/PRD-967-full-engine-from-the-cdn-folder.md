# PRD-967: the full engine from the threenative CDN folder

Status: done (2026-12-10). The post-publish gate automation on a GPU runner stays in milestone 4. Owner goal "ThreeNative Anywhere", milestone 3 (done-when 1).

## Goal

The minimal template's own game (`game.ts`, `Play.ts`, `Player.ts`) runs as one HTML page that loads
the engine only from `https://cdn.jsdelivr.net/npm/threenative@<version>/dist/engine/`. The page
gets the Wasm engine, the engine's physics, the in-scene HUD and input. The same playtest scenarios
pass on that page and on the generated project.

Today `threenative.mjs` is the Zero Build module on the Three.js renderer (0.3.37). It does not hold
the Wasm engine.

## What the spike proved (2026-12-07, not committed)

The evidence is in `~/.hermes/state/herdr-tasks/agent-browser-docs-f8ede3f1/anywhere/`
(`PLAN-milestones-3-5.md`, `m3-minimal-evidence/`, `m3-platformer-evidence/`).

- One Vite build of the project's own `threenative()` plugin, with `base: "./"`,
  `preserveEntrySignatures: "strict"` and one entry file per bare name
  (`export * from "<spec>"`), makes a CDN folder. Example: `engine.mjs` is 998 KB, and
  `tn-native-engine-web-*.wasm` (4.5 MB) sits beside it.
- A page with an import map (bare names → that folder), inline CSS and the inline game module ran the
  Wasm engine from another origin. The run logged TN_WEB_THREADS_OFF and TN_FIRST_FRAME, and physics
  ran on the engine path with 15 objects.
- Minimal template (0.3.36): 7/7 scenarios pass on the single file, on a static server, `file://`
  and an iframe. That equals the project.
- Platformer HUD: 19/20 on both the page and the project, with the same template fault on both.
- `lib` mode inlines each `.wasm` as base64. Do not use it.
- React is CommonJS, so its entries must re-export every name explicitly.
- A worker from another origin cannot use the page's import map, so pasted pages run on the main
  thread. Threads stay off, because a pasted page cannot set COOP/COEP.

## Phases

### Phase 1: build the CDN folder in the package

- [x] `packages/threenative` builds `dist/engine/` with the engine's own web-engine Vite plugin
  (`strict: false`, single-thread loader). It has one entry per bare name the minimal template
  imports: `three`, `three/webgpu`, `three/tsl`, `three/examples/jsm/geometries/RoundedBoxGeometry.js`,
  `@threenative/core`, `@threenative/core/render/environment`, `@threenative/physics` and
  `@threenative/ui`.
  - 2026-12-07 checkpoint: `vite build -c vite.engine.config.mjs` in `packages/threenative` exits 0 with
    10 entries (`engine-src/*.js`) and writes 65 files, 21 MB (about 6.8 MB gzip). The page from that folder
    passed the minimal template's 7 scenarios 7/7 (camera-wall, checkpoint-smoke, jump, sky, stands-still,
    survives, touch-controls), with the folder served from a second origin. The console shows TN_WEB_THREADS_OFF,
    physics `path: engine` with 15 objects, and TN_FIRST_FRAME, so the run was on the Wasm engine.
    Evidence: `~/.hermes/state/herdr-tasks/agent-browser-docs-f8ede3f1/anywhere/prd967-evidence/`. It is not
    yet in `pnpm build`: the folder needs `pnpm wasm:build` first, and the files and manifest are not wired.
- [x] The threads `.wasm` and loader are left out of the folder: `createWebEnginePlugin({ singleThread: true })`
  bundles only the single-thread engine (RED: TN_WASM_THREADS_MISSING without the option; GREEN:
  `web-engine.spec.ts` 30/30). The folder went from 21 MB (6.8 MB gzip) to 12 MB (3.6 MB gzip), with 61
  files and no threads file. The minimal page still passes 7/7 on the Wasm engine
  (`prd967-evidence/page-playtest-single-thread.log`).
- [x] `dist/engine/importmap.json` maps each bare name to its entry file, with paths relative to the folder.
  It is generated from `engine-src/*.js` at build time, so it cannot drift from the entries.
- [x] `dist/engine/manifest.json` lists every folder file with its bytes and sha256, plus the
  third-party list. `engineFolderPackFindings` in publish:check refuses a threenative tarball with
  no folder, a stale version, a listed file not packed, an unlisted file, a changed text file or
  incomplete notices (RED 7/7 failing before the function existed, GREEN 7/7). On the real packed
  tarball (4 765 870 B, 70 files) it and the other pack checks find nothing.
- [x] Third-party notices, generated from the real graph and fail-closed (2026-12-07):
  `packages/threenative/scripts/engine-notices.mjs` writes `dist/engine/THIRD-PARTY-NOTICES.txt` with
  83 sections. Sources: npm module ids from the Vite graph (three, zustand, react, vite); the
  emitted assets mapped by `licenses/index.json` to stb, cgltf, meshoptimizer, basis_universal, zstd,
  libwebp, Emscripten, musl and the LLVM runtimes, and to Three's Draco and Basis decoders; and the
  physics Wasm's 64 linked crates from `cargo metadata --offline --locked`. Two crates ship no license
  file (rstar, profiling); both offer Apache-2.0, so they are taken under it. Any other asset or crate
  without a text stops the build (seen on real runs before the rules existed: rstar, the terrain
  worker). `noticeProblems` then checks the file against the manifest. It found a parser bug: an
  LLVM rule line of 78 `=` split a section. Fixed in core's `parseNotices` (whole-line rule only),
  RED/GREEN in `zero-build-notices.spec.ts` (13/13). New `engine-notices.spec.ts` 3/3.
  The C/C++ and Emscripten texts in `licenses/` were taken once from the linked sources and the
  Emscripten 6.0.11 SDK; a Wasm built with another Emscripten needs them refreshed.
- [x] Budget: `threenativeTarballErrors` caps the tarball at 5.5 MB (4 765 870 B today). Core's 4 MB
  budget is unchanged.
- [x] `pnpm --filter threenative build` builds the folder after the Zero Build when the Wasm engine is
  built, and says why it skips when not. `files` ships `dist/engine`. Related specs: 255/255 pass.

### Phase 2: the page and the gate

- [x] `packages/threenative/scripts/single-page.mjs` writes the page: the import map from
  `importmap.json` made absolute against the folder URL, `<base>` at the folder's `game/` assets,
  inline CSS and the inline game module (unit test 3/3).
- [x] `scripts/engine-page-gate.ts` (2026-12-07, first run PASS): it scaffolds the minimal template
  from the local packages, runs all 8 scenarios on the project, builds the game as one module with the
  engine names external, serves the folder from a second origin and runs the same 8 on the page.
  Both sides 8/8, page 101 KB, page console: TN_WEB_THREADS_OFF, physics `path: engine`, TN_FIRST_FRAME.
  Evidence `prd967-evidence/gate-1/`. `file://` and a cross-origin iframe (host on localhost, page on 127.0.0.1) are covered by the
  status check below: green shows no status on both; no Wasm names the abort on both
  (`prd967-evidence/run5-green/`, `run5-nowasm/`).
- [x] (original wording, met by the gate above) `zero-build:gate --engine` serves the packed folder from a second origin. It runs the minimal
  template's scenarios on the single file and on the generated project, and fails unless both pass
  the same set. It also covers `file://` and an iframe.
- [x] RED/GREEN: the gate fails (exit 1) on a folder without the engine `.wasm` (page: `RuntimeError:
  Aborted`) and on an import map entry that points at a missing file (the script load fails); the
  built folder passes 8/8. Evidence `prd967-evidence/red-nowasm/`, `red-map/`, `gate-1/`.
- [x] Honest failure on the generated page (done-when 3): the page writer adds the Zero Build guide's
  status line. The game's first line removes it; a failed download or an engine that stops while it
  loads replaces it with the cause. The gate opens each page from `file://` in the playtests' WebGPU
  Chromium on a private display and fails unless the line is gone. Results (2026-12-07):
  green 8/8 and no status; no Wasm: "The game did not start: Uncaught RuntimeError: Aborted(both
  async and sync fetching of the wasm failed)..."; broken import map: "ThreeNative did not load from
  <folder>: a file did not download (network, content security policy or host)." Evidence
  `prd967-evidence/run4-green/`, `run4-nowasm/`, `run3-map/`. A first try put the status script
  before the module script, where it ran before the module existed and broke every scenario
  (`null.addEventListener`); it now follows the module.

### Phase 3: release and docs

- [x] The release qualifies the packed folder before publishing: `qualifyEnginePage` in
  `scripts/release.ts` runs the engine page gate on `<packed>/dist/engine` (or takes a GPU receipt,
  `TN_ENGINE_PAGE_GATE_REPORT`, which a hosted runner must bring). It refuses a failing report, no
  scenario, listed problems, or a report for another folder manifest sha256 (RED 6/6 before the
  function existed, GREEN; release specs 134/134; root typecheck clean).
- [x] The gate has a published mode: `--folder-url <url>` loads the engine from that URL and serves
  only the game's assets locally. Proven against a local stand-in for jsDelivr: 8/8, both hosts clear
  (`prd967-evidence/run6-url/`).
- [x] After the first release that ships the folder: run `--folder-url
  https://cdn.jsdelivr.net/npm/threenative@<version>/dist/engine/` and record it. Automating that
  post-publish run is milestone 4.
  - 2026-12-10, `threenative@0.3.40` on live jsDelivr: `pnpm exec tsx scripts/engine-page-gate.ts
    --folder-url https://cdn.jsdelivr.net/npm/threenative@0.3.40/dist/engine/ --out
    /tmp/prd-967-jsdelivr-0.3.40` exits 0 with `pass: true` and no problems. The project and the page
    each pass 8/8 (minimal-camera-wall, minimal-checkpoint-smoke, minimal-jump, play, sky,
    minimal-stands-still, survives, minimal-touch-controls). Hosts: `file://` and the cross-origin
    iframe both show no status line. The report names version 0.3.40, manifest sha256
    `81993d8efb4424a76272649d6a55abac43296adeaf6f16cfbda778da3901a35e`. Adapter on all 8 page runs:
    `vendor: nvidia`, `architecture: turing` (WebGPU, no SwiftShader). The local folder held only
    `game/`; the page import map points at 10 jsDelivr entries, and the console names
    `.../dist/engine/a/tn-native-engine-web-BCdOIIjD.wasm` (HTTP 200, `x-jsd-version: 0.3.40`).
    Console on 8/8: TN_WEB_THREADS_OFF, TN_FIRST_FRAME, physics `path: engine` with 15 objects.
- [x] The Zero Build guide has "The full engine": the folder URL, the import map rule, the status
  line, the asset base and the limits. Its pins use `npm/threenative@<version>`, so `release:prepare`
  moves them with the cohort. Until that release ships, the folder URL does not exist; do not deploy
  the site docs before it does (the deploy guard refuses a pin that answers 404).

## Acceptance criteria

- [x] The minimal template's game runs as one HTML page with the engine only from
  `https://cdn.jsdelivr.net/npm/threenative@0.3.40/dist/engine/`, on the Wasm engine and its physics.
  proof: Phase 3 live jsDelivr run (2026-12-10), TN_WEB_THREADS_OFF, TN_FIRST_FRAME, `path: engine`.
- [x] The same playtest scenarios pass on that page and on the generated project.
  proof: Phase 3 live jsDelivr run, 8/8 on both sides, `parityProblems` empty.
- [x] The page fails honestly from `file://` and a cross-origin iframe.
  proof: Phase 2 status-line box (no Wasm and broken map name the cause); live run shows no status on both hosts.

## Blocked on

Nothing. Phase 3 publish is done: `threenative@0.3.40` ships the folder, and the live jsDelivr gate
passed on 2026-12-10. GPU qualification in CI (a GPU runner) is milestone 4. Until then, the release
runs the gate on the desktop.

## Not in scope

Threads on pasted pages, React templates other than the platformer check, Safari, Firefox and
phones.
