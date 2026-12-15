# PRD-984 — WebGL2 only when WebGPU is absent

**Status:** shipped to develop; T6 and the kit index row open · **Owner:** João (decision 2026-12-14) · **Second opinion:** agy Gemini 4 Neon High recommended this design (option A).

## Problem

One failed or slow start pins a browser tab to WebGL2 until the tab closes. Midway then renders the
briefing at 1.9 fps on a desktop whose WebGPU runs it well (measured: Chrome, Linux, NVIDIA).

- `tnWebglFallback=1` in `sessionStorage` makes every later load in the tab skip WebGPU.
- `__tnWebEngineFallback` (Wasm → Three.js engine failover) forces `forceWebGL = true` in
  `packages/core/src/renderer.ts`, so the Three.js engine never runs on WebGPU.
- PR #910: a 10 s renderer timeout or a surface-check failure retries on WebGL2. On the Wasm
  engine it falls through to `WebGLRenderer`, throws `TN_NATIVE_UNCATALOGUED_WEBGLRENDERER`, and
  reloads with the sticky flag.

Three.js, Babylon.js, PlayCanvas and Unity 6 choose WebGPU or WebGL2 once, from capability. None
downgrades on a timeout or keeps a downgrade across reloads.

## Rule

1. WebGL2 runs only when WebGPU is absent: no `navigator.gpu`, or `requestAdapter()` returned null,
   or the game set `preferWebGPU: false`.
2. WebGPU that is present but fails or times out ends in `TN_NO_RENDERER` with the reason. It never
   switches API.
3. The Wasm → Three.js engine failover stays (owner rule 2026-12-13), and the Three.js engine runs on
   WebGPU when WebGPU is present.
4. The reload handoff is one-shot: the next load consumes `tnWebglFallback`, so a manual reload
   retries the Wasm engine and WebGPU.
5. `renderer.webglFallback: false` (default `true`) lets a heavy game refuse WebGL2 with a clear
   error. Reported when set; documented in the template `AGENTS.md`.

## Tasks

- [x] T1 core `renderer.ts`: drop `__tnWebEngineFallback` → `forceWebGL`; drop the timeout/surface
      → `forceWebGL` retry; Three's implicit `_getFallback` only when no adapter; `webglFallback`
      option gates every WebGL2 path; fix the engine failover's coupling to `reloadOnGpuMemoryLoss`.
- [x] T2 `config.ts` (core and create-threenative's validator): `renderer.webglFallback`, passed through to `createRenderer`.
- [x] T3 create-threenative `web-engine.ts` + `web-brand.ts`: consume the flag on load (one-shot),
      forward it to workers in memory, name the real reason, log `TN_ENGINE_FALLBACK` on the
      Three.js load.
- [x] T4 Red-green tests: renderer, launch-diagnostics, web-engine, web-brand.
- [x] T5 `pnpm typecheck && pnpm lint && pnpm test` for core and create-threenative.
- [ ] T6 Pack tarballs; Midway check in a real browser: clean tab = WebGPU; flagged tab = one
      Three.js-on-WebGPU load, then the next reload retries Wasm.
- [~] T7 `references/conventions.md` entry shipped. The `conventions.json` row is open: one router line puts the starter kit's `AGENTS.md` at 121 lines, over the PRD-825 cap of 120.

## Out of scope

- Renaming `tnWebglFallback` (name only; no behavior change).
- Midway's own config change (`webglFallback: false`): Midway's checkout has another lane's
  uncommitted work.

## Evidence (local, 2026-12-14)

- Renderer: 9 of 94 tests red on the old code, 94/94 green.
- One-shot handoff: web-engine 1 red, launch-diagnostics 1 red; green 51/51 and 170/170.
- Validator: `renderer.webglFallback` red (`is not recognised`), config.spec 122/122 green.
- Full core + create-threenative + playtest: 10,009 passed, 5 failed. Re-run with the Wasm engine
  build present: the scaffold build and typecheck pass and config.spec passes. The two
  generated-shooter tests need a display (skipped under the lock), earlier failing at an HTTP 500
  page build with no Wasm engine: unverified.
- Gemini 4 Neon High (agy) independently recommended this design.
