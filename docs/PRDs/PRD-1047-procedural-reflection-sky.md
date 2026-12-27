# PRD-1047 — A procedural reflection sky painted in C++

**Status:** PARTIAL
**Priority:** P2 — polished metal in first person reads as painted plastic under an 8-bit sky picture
**Complexity:** 3 (LOW)
**Owner:** João
**Depends on:** None

## Context

A game's sky picture is often an 8-bit image with little contrast and no sun energy, so metal has nothing
to mirror. A private game painted its own 256x128 half-float picture in TypeScript. The owner asked for it
in the engine, in C++.

## Solution

`reflectionSkyTexture(options)` in `@threenative/core` returns an equirectangular `DataTexture`. The owned
engine paints it with one call (`engine/assets/reflection_sky.h`), on native and on Wasm. Plain three.js has
no engine, so core holds the same loop in JavaScript for it. The existing PMREM path filters the texture.

## Non-Goals

- A change to the environment filter.
- Per-frame updates. A game paints a new picture when the light changes.

## Phases

### Phase 1: kernel and API

- [x] AC-1 [local]: The native kernel refuses bad input and paints dark ground, the brightest texel at the sun and a closed seam. proof: `ctest -R native_engine_abi_reflection_sky` — passed 2026-12-27; it fails with the binding removed.
- [x] AC-2 [local]: Wasm agrees with JavaScript. proof: `tests/browser-backend-smoke.ts` over the Wasm ABI module — 2026-12-27, a whole-buffer comparison gave a gap of 0 half steps, and also 0 against the game's prototype. The committed check holds eight texels, shared with the native test.
- [x] AC-3 [local]: The core API paints on plain three.js and hands the engine one call. proof: `pnpm exec vitest run packages/core/__tests__/reflection-sky.spec.ts` — 3 of 3 passed 2026-12-27.

### Phase 2: proof in the game

- [ ] AC-4 [local]: The game that asked for it shows the same metal with the engine call, on web and on the desktop player. proof: screenshots of the game on both, before and after.
  Left: the owner proves it in the game with the packed tarballs. Not run on Android or iOS.

## Integration Ledger

| Capability | Reachable consumer | Replaces | Evidence |
|---|---|---|---|
| `reflectionSkyTexture` | a private game's first-person weapon | the game's own TypeScript loop | AC-2 |
