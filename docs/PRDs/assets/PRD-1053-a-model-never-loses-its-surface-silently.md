# PRD-1053: A model never loses its surface silently

**Status:** PARTIAL. The lock works in `compileAssets`. The full local checks are open.
**Priority:** P2: a game can still ship a model that an export script damaged, with a green build.
**Complexity:** 4
**PR:** draft from `feat/asset-surface-check`

## Problem

The Omaha game shipped soldiers whose helmets looked like plastic. Its own Blender scripts had
deleted the helmet's relief and shine maps, and one bake had erased the relief of another inside a
shared texture sheet. No step gave an error. The build was green, the tests passed, and the owner
found the fault by eye. The owner makes many games and does not want to look for this again.

A rule such as "every material needs a normal map" does not work. In that game 267 of 528 textured
materials have no relief at all, and many of them are correct. What is always wrong is a model that
**had** a surface and lost it.

## Solution

`compileAssets` records each source model in `assets.lock.json`, beside the source folder: the share
of each material's area that has relief and varying shine, the triangle count and the clip names.
The game commits the file. When a new version of a model has less, the build stops with
`TN_ASSETS_LOST` and names the model, the material and the two numbers. Nothing is published.

- It is on by default, with no setup. `assets.surfaceLock: false` turns it off.
- A model that gets better, or a new model, updates the lock by itself.
- To accept a loss, delete the model's entry from the lock. The next build records it again.
- The sheet is judged in 32 x 32 tiles, weighted by triangle area, so one bad part in a good atlas
  is visible.
- An unchanged model costs one hash. The 164 models of the game took 27 s to measure once.

It reports and stops. It does not change how anything looks.

## Limits

- The first build accepts what it sees. A model that is already flat stays flat, and the lock says
  so in numbers (`"relief": 0`).
- KTX2 maps, transparent materials and materials without a color picture are not measured.
- A renamed material is treated as new, so a loss hidden behind a rename passes.
- A game that packs models with its own script must call `checkAssetLock` on them itself.

## Phase 1: the lock

- [x] A dropped normal map, a flat part inside a shared sheet, one constant shine value, lost
  triangles and lost clips each stop the build. proof: `vitest run packages/assets/__tests__/asset-lock.spec.ts`, 9 pass
- [x] The real fault is caught: the damaged `cast.glb` fails against the repaired one with four
  named losses, and the repaired one passes against the damaged one. proof: `checkAssetLock` on both files, 2026-12-30
- [ ] The existing asset and config tests still pass. proof: `vitest run packages/assets/__tests__` and the config specs of `create-threenative`

## Phase 2: shipped to games

- [ ] The option is documented where an agent looks for the asset cook. proof: `pnpm check:docs`
- [ ] Type check, lint and API surface pass. proof: `pnpm typecheck && pnpm lint && pnpm api:surface:check`

## Decisions

- 2026-12-30: no new repository and no other language. The check lives in the package that each game
  already uses.
- 2026-12-30: compare with the last version instead of demanding a map on each material. The strict
  rule would report half of a real game's materials.
