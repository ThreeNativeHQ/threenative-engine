---
prd_contract: v1
---

# PRD-1053: Pictures reach the graphics card without stopping the page

**Status:** PARTIAL. Both phases are written and their tests pass. The proof in a game is open.
**Priority:** P1. A web game stops for 50 to 150 ms when large pictures load or grow.
**Dependencies:** None. Related: PRD-964 (upload budget for compressed maps), PR #1075 (budget across whole pictures).

## Problem

Measured in Omaha Beach (Store build, RTX 2080, 2026-12-29), a walk of 3.5 minutes with the engine `6949b79011`.
35 pictures took over 50 ms outside a disturbed part of 3 seconds. Two causes come from the way the engine handles pictures:

| Cause | Evidence |
|---|---|
| Chrome copies the pixels of a decoded picture a second time, on the page's own thread | Trace of the boat ride: 149 such tasks (`DecodeImageOnDecoderThread`, `image_bitmap_factories.cc`) in the 28 slow pictures, 302 ms in total, up to 12 ms each |
| One whole picture goes to the card in one call, and the page waits for transfer memory | 12 of the 35 are at such a copy or at most 250 ms after it. In most of them it is one call of 13 to 43 ms. The same call takes 3 ms on an idle page. The trace names the wait: `CommandBufferProxyImpl::WaitForToken` |

`premultiplyAlpha: "none"` causes the first one. The engine asks for it for each picture. A picture without alpha has
nothing to multiply: 615 of the 636 pictures of the game, 98% of the pixels.

The byte limit for maps that grow (`residency::growBytes`, 8 MB) does not help with the second one. It counts whole maps, and one map of
2048x2048 is 16 MB.

A ride that logged each copy: 78 copies of 2048x2048, median 3.2 ms, 15 over 8 ms, worst 66 ms. The slow ones are single copies, minutes
after the start. In a ride without maps that grow, all 16 were first copies and none took over 6 ms. A possible cause, not proven: 54 GB of
the PC's swap were in use. That is zram, compressed memory and not the disk, but a copy of pixels that nobody touched for minutes must
unpack them first. A part of 2 MB unpacks only its own pixels.

## Plan

### Phase 1: decode

- [x] `decodePicture` reads from the header whether a picture has alpha, and asks for `premultiplyAlpha: "none"` only then. proof: `pnpm exec vitest run packages/three-native/__tests__/decode-picture.spec.ts`. Red first: 5 of 20 failed, exactly the five pictures without alpha. Then 20 of 20.
- [x] The texels stay equal. proof: JPEG, WebP and PNG, linear and sRGB, both directions, decoded both ways and read back in Chromium on Intel HD 620: 0 different texels in 12 comparisons.
- [ ] The page is blocked for less time in the game. proof: a trace of the boat ride, old against new

On the same laptop, 24 JPEGs of 2048x2048 blocked the page for 168 ms with the option and 20 ms without it. For WebP: 253 and 69 ms.
One run each, on a laptop without other jobs.

### Phase 2: maps that grow

- [x] A map that grows sends its rows in parts over several frames. The picture keeps the old map until the new one is whole. A map that the picture needs now still goes at once. proof: `native_engine_renderer_residency_parts`. Red first: 10 of its checks failed, all about the parts. Then it passed, with the six other residency cases.
- [x] The host's copy takes a range of rows, also for a flipped picture. proof: the same test, and in Chromium on Intel HD 620 a whole copy against parts of 256 rows: 0 different texels in 16 comparisons (alpha kept or multiplied, linear and sRGB, both directions).
- [x] The web engine stays in its size budget of 4,560,896 bytes. proof: `pnpm wasm:build`: 4,520,105 bytes, and 4,534,950 with threads.

The related suite, `tn-native-engine-render-database-test` and the residency cases on the software renderer: 174 of 175 pass. The one that
fails, `native_engine_frame_slab_is_per_program`, pins an exact count of changed channels. Two older builds without this change fail the same check there.
`native_engine_renderer_residency_cut` existed in the C++ file but not in the CMake list, so no suite ran it. It is in the list now and passes.

Measured alone, 2048x2048 in Chromium: whole 2.5 to 3 ms and up to 9.7 ms, in parts of 256 rows up to 1 ms each, with the same total (RTX 2080). On Intel HD 620: whole up to 7.8 ms, parts up to 0.9 ms.

## Acceptance criteria

- [ ] AC-1 [local]: A picture without alpha loads with the same texels and without the second copy. proof: `packages/three-native/__tests__/decode-picture.spec.ts`, and a texel comparison in Chromium
- [ ] AC-2 [local]: A map that grows before the picture needs it goes to the card in parts of at most 2 MB, at most 8 MB in one frame, and the picture equals a map that was always whole. proof: `native_engine_renderer_residency_swaps` and `native_engine_renderer_residency_parts`
- [ ] AC-3 [local]: In the game, fewer pictures over 50 ms are at a decode or a copy, old against new in turns on a quiet PC. proof: `tools/smooth.mjs check` of Omaha Beach, two rides of each

## Decisions

- 2026-12-29, owner: the fix belongs in the engine, not in the game.
- 2026-12-29: no worker for the decode. Without the option, the page's part is already small, and a worker adds a second path for each picture.
- 2026-12-29: the first use of a map stays one call. A draw must not sample a missing picture.
