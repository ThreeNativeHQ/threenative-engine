# PRD-1048 — Compressed animation clips with ACL

**Status:** DONE
**Priority:** P2 — landed: rigged clips are packed by default
**Complexity:** 7 (HIGH)
**Owner:** João
**Depends on:** None

## Context

A cooked clip is one channel, one sampler and one or two accessors per bone track, and the owned engine keeps
each key as a 64-bit float. The combat mannequin's 33 clips cost 369,000 B of its brotli download and about
1.96 MB of keys in memory.

## Solution

The cook packs a clip's transform keys with the Animation Compression Library
([nfrechette/acl](https://github.com/nfrechette/acl) v2.2.0, MIT, on RTM v2.4.0, MIT). The owned C++ engine keeps
the packed bytes. Each playing action decodes the two keys around its time and interpolates between them as three
does, so a frame between the same two keys decodes nothing.

- The `TN_animation_acl` glTF extension holds the bytes. The cook verifies each clip with the engine's own decoder
  and leaves a clip as it was when the error bound or the size does not pass.
- `KeyframeTrack` keeps three's surface. A read decodes a copy. An edit turns that one track into ordinary keys.
- The bytes are untrusted. `PackedClip::create` recomputes the whole layout before ACL reads it.
- The target decides, as with meshopt: the owned engine on web and desktop gets packed clips. `engine: "threejs"`,
  Android and iOS keep ordinary keys. The desktop packager
  reads the player it ships: one without the ACL decoder gets ordinary keys, because it would refuse packed ones.
  `threenative build` also packs the models a game keeps in `public/`, which the cook does not see: on their way into
  the desktop pack, and in the finished web build. The file in `public/` keeps its bytes. The
  `threenative()` Vite plugin does the same for a game that runs plain `vite build`. Only a game whose own tools
  rewrite models after Vite calls `packModelAnimations`, as the last step of that command. A page that falls back to upstream three decodes at load with a small Wasm.

STEP channels, morph weights, cubic splines and keys on no common frame rate stay ordinary.

## Non-Goals

- Android and iOS. They run upstream three, which has no ACL decoder.
- ACL databases, key stripping, loop optimization and scalar tracks.

## Phases

### Phase 1: the engine samples packed clips

- [x] AC-1 [local]: A packed clip plays as its ordinary keys through loops, reverse, seeks, fades, layers and additive blending. proof: `ctest -R native_engine_animation_packed` in a core-only ASan and UBSan build — 6 of 6 passed 2026-12-27.
- [x] AC-2 [local]: Truncated, edited and resealed bytes are refused or sampled inside their buffer. proof: `native_engine_animation_packed_corrupt` under ASan and UBSan — 20,571 inputs, no report, 2026-12-27.

### Phase 2: the cook writes them

- [x] AC-3 [local]: The model pass packs the shipped mannequin inside the stated error bound and keeps what it cannot pack. proof: `pnpm exec vitest run packages/assets/__tests__/pack-animation.spec.ts` — 9 of 9 passed 2026-12-27.
- [x] AC-4 [local]: A web page on upstream three, by choice or by fallback, still plays the clips. proof: `pnpm exec vitest run packages/create-threenative/__tests__/web-engine.spec.ts packages/create-threenative/__tests__/acl-fallback.spec.ts` — passed 2026-12-27.

### Phase 3: the net gain

- [x] AC-5 [local]: Download, decoder included, and key memory both fall on the shipped characters, and mixer time does not rise. proof: the paired table in PR #1069 — 10 alternating rounds on one pinned laptop core, 2026-12-27. The two-clip swimmer about breaks even on download and mixer time. A file with no packed clip still pays the 9.8 KB decoder.
- [x] AC-6 [local]: A template with the mannequin looks the same and holds its frame time on the Wasm engine. proof: `arena-fighter` production build, RTX 2080, 6 alternating pairs of `playtests/performance.playtest.json` (CPU p95 2.66 -> 2.58 ms, no hitch) and an independent judge, NEUTRAL on 4 stepped frames — 2026-12-27. Stills do not show motion.
- [x] AC-7 [local]: The desktop player's cook and loader agree on the same clips. proof: `cd packages/runtime-native && pnpm exec vitest run tests/native-pack-animation-acl.test.mjs` and `ctest -R native_engine_animation_packed_gltf` — passed 2026-12-27. AC-9 holds the packaged player.

- [x] AC-8 [local]: A game that ships its own GLB files, without the cook, packs them as its last build step and plays them in a browser. proof: `packModelAnimations` on the release build of a copy of a shipping game, 14 of 15 files packed, played by its own bot through its first two parts on the Wasm engine, Intel laptop, with no page error — 2026-12-27
- [x] AC-9 [local]: That game plays packed clips in a packaged desktop build, and a player without the decoder gets ordinary clips. proof: `cd packages/runtime-native && pnpm exec vitest run tests/native-pack-animation-acl.test.mjs`, passed 2026-12-27, and a packaged Linux build with a player from this engine: menu, first part and 40 s of the second part with no fault on an RTX 2080, and the same parts on an Intel laptop, where the poses match a build with ordinary clips — 2026-12-27
- [x] AC-10 [local]: Packing needs no setting and no step, and `assets.models: "none"` turns it off. It covers cooked models, models in `public/` and models a game imports, for `threenative build` on web and desktop and for plain `vite build`. proof: `pnpm exec vitest run packages/create-threenative/__tests__/template-vite-plugins.spec.ts packages/create-threenative/__tests__/build.spec.ts` and the test of AC-9 — passed 2026-12-27
- [x] AC-11 [local]: Packed clips do not make a desktop start slower. The check found two bugs, both fixed. A bone at rest in a packed clip changed in its last digit, so the engine saw it as moved. The desktop player counted timers in game ticks, and a slow frame adds at most 50 ms of ticks, so the 3 s and 10 s limits of the loading cover took about 25 s and 76 s at 2 fps, with and without packed clips. proof: `tn-native-engine-animation-packed-test rest` (ctest name `native_engine_animation_packed_rest`) and `cd packages/runtime-native && pnpm exec vitest run tests/core-host-clock.test.mjs`, both failed first and pass 2026-12-28. Packaged Linux build of a larger game on an Intel laptop, 5 alternating starts per arm: median 54.0 s ordinary, 53.9 s packed, slowest 61.1 and 64.7 s. Before the timer fix 3 of 12 starts took about 120 s. RTX 2080, undisturbed starts only: 4 ordinary 12.7 to 13.6 s (median 13.1), 3 packed 12.5 to 13.7 s (median 12.9). The file-loading part of those starts read about 0.4 s longer with packed clips, and equal on the laptop.

## Acceptance criteria

- [x] The measured net gain is positive with the decoder counted, and playback stays within the error limit. proof: Phase 3, AC-5 and AC-6.
- [x] Packing is automatic on web and desktop, and does not slow the start. proof: Phase 3, AC-10 and AC-11.

## Integration Ledger

| Capability | Reachable consumer | Replaces | Evidence |
|---|---|---|---|
| `TN_animation_acl` clips | every web and desktop build of a kit with a rigged GLB | per-track glTF channels | AC-5, AC-6 |

## Decisions

- 2026-12-27: pin the v2.2.0 release, not the reference commit `a029bc34` (28 commits later on ACL's develop). A
  released pin is what the lock file can review, and nothing after it is needed here.
- 2026-12-27: ACL gives keys only. Its own interpolation turns a joint along the chord and three turns it along the
  arc: a quarter of the way between two keys of a fast swing, that moved a finger 3 mm. A finer key grid also fixed it,
  but cost a third or more of the saving.
