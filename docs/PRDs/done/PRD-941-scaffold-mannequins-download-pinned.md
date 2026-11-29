# PRD-941 — Scaffold mannequins download pinned, not packaged

**Status:** DONE
**Priority:** P2 — AC-1: every `create-threenative` install carries 5.4 MB of character GLBs that most kits never copy
**Complexity:** 3 (LOW) — one fetcher reused, one manifest, the shared-asset copy
**Owner:** João
**Depends on:** None (asset MCP PRD-940 is related, not required)

## Context

- `packages/create-threenative/template-assets/assets/` ships `mannequin.glb` (652 KB, Quaternius UAL, CC0),
  `mannequin-combat.glb` (2.1 MB) and `player-viewmodel.glb` (3.3 MB) inside the npm package (`files` includes
  `template-assets`). 17 templates name one of them; `copySharedAssets` (`packages/create-threenative/src/index.ts:265`)
  copies only the named files.
- The same clips already exist per clip on the asset MCP release `animation-assets-v0.8.0`, and Studio mirrors
  the mannequin to R2 (`threenative-live-studio/scripts/seed-animation-library-r2.mjs` pins its SHA-256 `7f71f3e3…`).
- Precedent: PRD-589 moved terrain kit data out of the package. `packages/terrain/starter-assets.json` pins a GitHub
  Release tarball by SHA-256 and `packages/terrain/src/kit-assets.ts` fetches it.

## Solution

Reuse the terrain pattern. Pack the two large GLBs (`mannequin-combat.glb`, `player-viewmodel.glb`) (and their provenance records) into one tarball on a GitHub Release
`template-character-assets-sha256-<hash>`. A `template-character-assets.json` manifest (url, sha256, bytes) ships
instead of the GLBs. `copySharedAssets` fetches the tarball once into the existing toolchain cache, verifies the
hash, and copies only the named files, as today.

Hosting decision: GitHub Release, not R2. It is $0, immutable and already proven by terrain. Studio keeps its own
R2 copy through the existing seeder. `mannequin.glb` stays packaged: Studio's server (`readMannequin`,
`threenative-live-studio/src/server/library.ts:53`) and its R2 seeder read `template-assets/assets/mannequin.glb`
from the installed package.

## Decisions

- 2026-11-29 (coordinator): AC-1 narrowed to the character GLBs; the six floor GLBs (under 200 KB each) stay packaged.
- 2026-11-29 (coordinator): the two character GLBs stay in git and leave only the npm package (`files` negations). `shooter-rig.spec.ts`, `shooter-hands.spec.ts` and the native glTF/skeleton reference corpus read them from the repository; CI failed with ENOENT when they were deleted. The scaffolder still takes them only from the pinned archive, and `shared-assets.spec.ts` asserts the archive bytes equal the repository file.
- 2026-11-29 (coordinator): `mannequin.glb` (650 KB) stays packaged. Studio's runtime and seeder read it from the
  installed package, so moving it would break Studio's animation library at its next bump. The archive (v0.2.0,
  `124117fd…`) holds only `mannequin-combat.glb` and `player-viewmodel.glb`. A starter scaffold needs no network.

## Non-Goals

- Moving terrain, sky or texture assets (terrain already moved; the rest are under 1 MB).
- Changing which clips the kits play.

## Acceptance Criteria

- [x] AC-1 [local]: the packed `create-threenative` contains neither `mannequin-combat.glb` nor `player-viewmodel.glb`, and still contains `template-assets/assets/mannequin.glb` — proof: inspect the packed tarball — Evidence (2026-11-29, coordinator): `pnpm --config.ignore-scripts=true --filter create-threenative pack` listing shows `template-assets/assets/mannequin.glb` and its provenance, no `mannequin-combat.glb`, no `player-viewmodel.glb`; the six floor GLBs stay.
- [x] AC-2 [local]: scaffolding the `action-rpg` kit writes `assets/mannequin-combat.glb` with the pinned SHA-256, and the kit's existing playtest still passes — proof: `pnpm exec vitest run packages/create-threenative/__tests__/shared-assets.spec.ts` plus the kit playtest — Evidence: scaffolded action-rpg model SHA-256 `1b94f75c7d3b2339e0ab2d366527be54fcbb0d69a3280b21c90b95adea193110`; `survives.playtest.json` passed on WebGPU NVIDIA/Turing (exit 0, 0.90 m movement).
- [x] AC-3 [local]: a hash mismatch or no network fails the scaffold with a named error (`TN_TEMPLATE_ASSETS_*`), never a kit with a missing model — proof: same spec — Evidence: `pnpm exec vitest run packages/create-threenative/__tests__/shared-assets.spec.ts` passed: offline and corrupt archives fail by name, corrupt scaffold is removed.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| Kit character assets | `create-threenative <kit>` → `copySharedAssets` → release fetch | Two large GLBs deleted from the package; `mannequin.glb` stays | AC-1, AC-2 |

## Execution Phases

#### Phase 1: Pinned download replaces the packaged GLBs
**Status:** DONE
**Files:** `packages/create-threenative/src/index.ts`, `packages/create-threenative/template-character-assets.json`, `packages/create-threenative/scripts/pack-character-assets.mjs` (clone of `packages/terrain/scripts/pack-starter-assets.mjs`), `packages/create-threenative/package.json`
- [x] Red test first: scaffold with the GLBs removed from `template-assets/` fails today, then passes from the pinned tarball — proof: `pnpm exec vitest run packages/create-threenative/__tests__/shared-assets.spec.ts` — covers AC-2, AC-3. Red: offline scaffold unexpectedly succeeded; green: four spec tests passed (archive override), including model hash, cache reuse and corrupt/offline failure. Review regression: `pnpm exec vitest run packages/create-threenative/__tests__/scaffold.spec.ts packages/create-threenative/__tests__/template.spec.ts packages/create-threenative/__tests__/shared-assets.spec.ts` passed 210 tests across 3 files; `pnpm scaffold:pin` refreshed 17 shared hashes after provenance records were added. Coordinator round (mannequin stays packaged): red `scaffolds the starter mannequin from the package with no network` failed with `TN_TEMPLATE_ASSETS_FETCH`, then passed; scaffold + template + shared-assets specs 211 passed; `pnpm scaffold:pin` 0 moved.
- [x] Package has neither large character GLB, and keeps `mannequin.glb` — proof: packed tar listing above — covers AC-1.
