# PRD-967: the full engine from the threenative CDN folder

Status: open. Owner goal "ThreeNative Anywhere", milestone 3 (done-when 1).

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

- [~] `packages/threenative` builds `dist/engine/` with the engine's own web-engine Vite plugin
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
- [ ] `dist/manifest.json` lists every engine file with its bytes and sha256. The publish check
  refuses a tarball whose files differ from the manifest.
- [ ] Third-party notices for the folder, before anything is packed (the 0.3.37 review rejected a
  tarball over missing upstream notices). The folder bundles Three.js and its Draco and Basis
  decoders, zustand, three-mesh-bvh and the Wasm engine. The Wasm statically links the C/C++ and
  Rust dependencies pinned in `packages/runtime-native/native-deps.lock.json`. Generate
  `dist/engine/THIRD-PARTY-NOTICES.txt` from the real graph: the Vite bundle's module ids for the
  JavaScript, and `scripts/generate-native-sbom.mjs`'s license inventory for the Wasm. Add a
  fail-closed check like `noticeProblems`, with a RED/GREEN test.
- [ ] Budget: a `threenative` tarball budget in `scripts/check-budgets.ts`, sized from the measured
  folder (about 3.6 MB gzip today). Core's 4 MB budget is unchanged.

### Phase 2: the page and the gate

- [ ] `create-threenative` (or a script) turns the minimal template into `single-file.html`: the
  import map from `importmap.json`, inline CSS and the inline game module.
- [ ] `zero-build:gate --engine` serves the packed folder from a second origin. It runs the minimal
  template's scenarios on the single file and on the generated project, and fails unless both pass
  the same set. It also covers `file://` and an iframe.
- [ ] RED/GREEN: the gate fails on a folder without the engine `.wasm`, and on a page whose import
  map points at a missing entry.

### Phase 3: release and docs

- [ ] The release packs the folder, qualifies it with the gate before publishing, and runs the
  published-URL gate after publishing.
- [ ] The Zero Build guide gains "The full engine" section with the import-map page. Use it only
  with the published version pin.

## Blocked on

- Phase 3 publish: npm publishing of `threenative` from automation needs the owner. Either
  configure trusted publishing for `threenative`, or give the release token access to it (the
  0.3.37 first publish needed a web login).
- GPU qualification in CI: milestone 4 (a GPU runner). Until then, the release runs on the desktop.

## Not in scope

Threads on pasted pages, React templates other than the platformer check, Safari, Firefox and
phones.
