---
prd_contract: v1
---

# PRD-942 — A smaller scaffold download with the same agent tools and the same look

**Status:** PARTIAL
**Priority:** P2 — the first `pnpm create threenative` downloads 160.9 MB (about 51 s at 25 Mbps); AC-1 sets 110 MB
**Complexity:** 5 (MEDIUM) — 29 kit `package.json` files (3), crosses the MCP server release boundary (+2); risk override: none
**Owner:** João
**Depends on:** None. Related: PRD-929 Phase 2 (kit asset strip), PR #806 (scaffold character assets on demand), PR #804 (0.3.28 cohort release)

## Context

Measured 2026-11-29 in [`docs/benchmark/npm-install-size-2026-11-29.md`](../benchmark/npm-install-size-2026-11-29.md):
the README flow downloads **160.9 MB compressed in 466 tarballs** (Linux x64, empty pnpm store,
`create-threenative@0.2.32`). `develop` already removes 19.1 MB with #798 and #803, which are not released yet.

The remaining waste is not in the features. It is in:

- **Duplicate copies.** Our MCP servers pin exact versions, so a game gets two copies of `three`
  (0.185.1 and 0.187.0), `playwright`, `@threenative/playtest`, `zod` and `three-mesh-bvh`. Two
  third-party pins add a second `lightningcss` and a second `rapier`.
- **A tool nothing calls.** `@gltf-transform/cli` is a devDep in the starter and other kits (139 packages,
  6.2 MB). No kit script runs it.
- **Rare paths loaded eagerly.** `ag-psd` (5.0 MB) serves only Unity PSD import in the asset MCP.
  TypeScript 6 (4.3 MB) ships next to TypeScript 7 for 3 AST call sites.
- **Uncompressed geometry.** The shared character GLBs use only `KHR_mesh_quantization`.
  `player-viewmodel.glb` is 3.3 MB and `mannequin-combat.glb` is 2.1 MB. Core already decodes
  `EXT_meshopt_compression` (`packages/core/src/assets.ts:547`, decoder at `:1630`).

## Solution

Remove bytes only where the game, the CLI and the agent tools keep the same behavior and the same look.

```mermaid
flowchart LR
  A[160.9 MB published] --> B[141.8 MB develop: #798, #803]
  B --> C[Phase 1: kit pins and unused CLI, about -12 MB]
  C --> D[Phase 2: MCP pins and lazy ag-psd, about -16 MB]
  D --> E[Phase 3: TS6 parser swap, meshopt GLBs, about -5 MB or more]
  E --> F[AC-1: 110 MB or less]
```

| Phase | Item | MB gz saved (measured package size) | Look or behavior change |
|---|---|---|---|
| 1 | Remove `@gltf-transform/cli` from kit devDeps | 6.24 | None. An agent that needs it runs `pnpm dlx @gltf-transform/cli`. The asset MCP `mesh_optimize` covers the common case |
| 1 | Kit `pnpm.overrides`: `lightningcss` 1.33.0, `@types/three>@dimforge/rapier3d-compat` 0.19.3 | 5.91 | None (types only, CSS engine minor) |
| 1 | Tarball budgets for `create-threenative` and `@threenative/core` | 0 | Stops the next 18 MB texture from shipping |
| 2 | Asset MCP: `three`, `playwright`, `@threenative/playtest` as peer dependencies or caret ranges; `zod`, `three-mesh-bvh`, `sharp` caret ranges | ~10.7 | None. Same tools, one copy of each package |
| 2 | Sculpt MCP: `zod` and `sharp` caret ranges | ~0.7 (7.7 more in a bare core install) | None |
| 2 | Asset MCP: fetch `ag-psd` on the first Unity PSD import | 5.02 | One wait on the first PSD import |
| 3 | ~~TypeScript 6 AST calls move to `@babel/parser`~~ Dropped 2026-11-29: `create-threenative/dist/quality.js` bundles `@typescript-eslint/parser`, whose peer range is `typescript <6.1.0`, so every kit's `pnpm lint` needs the TS6 JS API and TS6 stays in the scaffold | 0 | None: nothing moves |
| 3 | `EXT_meshopt_compression` on the shared character GLBs | unmeasured | Lossless geometry and animation encoding; a visual judge confirms NEUTRAL |

The kit asset strip (racing grass, kit WAVs, `ship.glb`, `sky.jpg`, `mannequin.glb`, the `tex-*` and `bay-*`
textures, about 8 MB on disk) belongs to PRD-929 Phase 2. That work changes the look on purpose, so this PRD
does not delete kit assets.

## Non-Goals

- Removing any MCP server from `@threenative/core` dependencies.
- Changing any kit's look, sound, mechanics or asset list (PRD-929 owns that).
- Replacing TypeScript 7, Biome, ESLint, Vite or Playwright.
- The player-facing browser bundle, the Chromium download that `pnpm test` starts, and platforms other than Linux x64.

## Acceptance Criteria

- [ ] AC-1 [local]: a fresh `pnpm create threenative my-game` from the packed candidate cohort downloads 110 MB compressed or less (Linux x64, empty store). proof: the method in `docs/benchmark/npm-install-size-2026-11-29.md` §1, new dated row in that file — Evidence: measured 2026-11-29 by the coordinator on PR #808 head `b1d0dc8f2` (packed `@threenative/core` and `create-threenative`, published `threenative-asset-mcp@0.23.1` and `threenative-sculpt-mcp@0.2.4`, starter kit, empty pnpm store, Linux x64): **110.2 MB compressed in 310 tarballs** (published 0.2.32: 160.9 MB in 466). Open: 0.2 MB over the target. The remaining duplicates are third-party major splits (`ajv`, `semver`, `minimatch`, `typescript` 6 for typescript-eslint), not our pins.
- [x] AC-2 [local]: the same scaffold holds one copy each of `three`, `playwright`, `zod`, `lightningcss`, `three-mesh-bvh` and `@dimforge/rapier3d-compat`. proof: `pnpm why <name>` in the scaffold — Evidence: measured 2026-11-29 by the coordinator on PR #808 head `b1d0dc8f2` (packed `@threenative/core` and `create-threenative`, published `threenative-asset-mcp@0.23.1` and `threenative-sculpt-mcp@0.2.4`, starter kit, empty pnpm store, Linux x64): one `three` 0.187.0, `playwright` 1.62.1, `zod` 4.6.7, `lightningcss` 1.33.0, `three-mesh-bvh` 0.9.14, `@dimforge/rapier3d-compat` 0.19.3; no `ag-psd`, no `@gltf-transform/cli`.
- [x] AC-3 [local]: after install, the six MCP servers in `.mcp.json` start and list their tools. proof: `node node_modules/@threenative/core/mcp/call.mjs <server>` for each server — Evidence: measured 2026-11-29 by the coordinator on PR #808 head `b1d0dc8f2` (packed `@threenative/core` and `create-threenative`, published `threenative-asset-mcp@0.23.1` and `threenative-sculpt-mcp@0.2.4`, starter kit, empty pnpm store, Linux x64): all six servers in `.mcp.json` start and list their tools (`asset_search`, `sculpt_plan`, `engine_search_capabilities`, `terrain_generate`, `animation_inspect`, `click`), exit 0.

## Blocked on

- AC-1 on the published cohort: the release of #798, #803 and this PR to npm (PR #804, 0.3.28 cohort). The candidate measure above already counts them. Unblocked by the cohort release.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| Kit dependency set | `pnpm create threenative` → `packages/create-threenative/src/index.ts` scaffold → kit `package.json` → `pnpm install` | Kit devDeps and overrides edited in place | AC-1, AC-2 |
| MCP servers in a game | core `dependencies` → `packages/core/scripts/ensure-mcp.mjs` → `.mcp.json` → `mcp/call.mjs` | Same servers, wider version ranges | AC-2, AC-3 |
| Package size gate | `pnpm budgets` → `scripts/check-budgets.ts` (next to `terrainTarballErrors`, `:514`) | New tarball limits | Phase 1 box |
| TS AST parse | `create-threenative/src/engine-catalog.ts`, `src/dashboard/config-editor.ts`, `runtime-native/scripts/bundle-native-engine.mjs:73` | Kept on `typescript` 6: the kit's `pnpm lint` loads `create-threenative/dist/quality.js` → `@typescript-eslint/parser`, peer `typescript >=4.8.4 <6.1.0`, which cannot load TypeScript 7 | Phase 3 TypeScript box deleted; Decision 2026-11-29 |

## Decisions

- 2026-11-29 (João): the MCP servers stay as `@threenative/core` dependencies, because removing them weakens agent behavior. This PRD removes only duplicate copies inside them.
- 2026-11-29 (João): starter kits focus on mechanics (one mannequin, the lab grid floor, the procedural sky). The asset strip that follows from this is PRD-929 Phase 2, not this PRD.
- 2026-11-29 (coordinator): the TypeScript 6 swap is dropped; `create-threenative/dist/quality.js` runs `@typescript-eslint/parser`, which needs the TS6 JS API (peer `typescript <6.1.0`), so TS6 stays and the swap saves 0 MB.
- 2026-11-29 (lane, measured): the `create-threenative` tarball ceiling is 15 MB, not the 14 MB first planned. A fresh `dist/` packs 14 290 093 B on this tree; the 13.49 MB and 14 MB figures came from `npm pack --dry-run` against a 2026-11-24 `dist/`. 15 MB still fails the 18 MB texture class the limit exists for.
- 2026-11-29 (João): the Gemini merge gate is waived for this PRD (agy quota exhausted until about 2026-12-03). It is replaced by the coordinator review plus one independent read-only reviewer.

## Execution Phases

#### Phase 1: Kit quick wins in this repo
**Status:** DONE
**Files:** `packages/create-threenative/templates/*/package.json` (devDeps and `pnpm.overrides`),
`packages/create-threenative/agent-docs/references/finding-assets.md:61` (name `pnpm dlx @gltf-transform/cli`),
`scripts/check-budgets.ts` (reuse `npmPackSizes` at `:500`).
**Implementation:** remove the CLI devDep from every kit that has it. Add the two overrides beside the existing
`sharp` override. Add tarball limits from the develop pack: `create-threenative` under 15 MB (a fresh `dist/` packs
14 290 093 B; the 14 MB here came from a `--dry-run` against a stale `dist/`) and `@threenative/core` under 4 MB.
The failure names the package and its size.
- [x] No kit lists `@gltf-transform/cli`, and the starter and kart kits pass their playtests. proof: `TN_TEMPLATE_ONLY=starter pnpm exec tsx scripts/verify-template-playtests.ts` and the same with `kart` — covers AC-1. Result: no kit lists it (spec `should ship no glTF CLI in any template` over all 29 kits, both `rg` and the scaffolded `package.json`); starter and kart each pass 8 of the 9 contract rows (`explore-clean`, `camera-sees-subject`, `hud-clean`, `no-hitch`, `restart-resets`). The ninth, `engine-cost`, fails identically with the kit's `package.json` restored from `origin/develop` (`childrenReads` 67 vs bound 14, and `physicsForceResets`/`physicsTransformReads` missing from windows 2-3), so it is red before this lane and touches no code here. Runs with `TN_PLAYTEST_HOST_DISPLAY=1`: the runner's private Xvfb is SwiftShader. — Evidence (coordinator, 2026-11-29, PR head `6c14b60bc`, desktop): `rg @gltf-transform/cli packages/create-threenative/templates` finds nothing. Kart: 31 scaffolded scenarios pass. Starter: its scenarios are nightly-only, so the PR lane runs its kit contract; `explore-clean`, `camera-sees-subject`, `hud-clean`, `no-hitch` and `restart-resets` pass. `engine-cost` fails on both kits with `TN_PLAYTEST_ENGINE_COST_OVER_BOUND`, and fails the same way on develop `e6b6d6f18` (paired run, same machine, `TN_KIT_CONTRACT_ROWS=engine-cost`), so it is pre-existing and not from this PR.
- [x] The `lightningcss` and `rapier` overrides hold: the scaffolded starter builds and typechecks with one copy of each. proof: `pnpm build:web && pnpm typecheck` in the scaffold, then `pnpm why lightningcss` — covers AC-2. Result: `pnpm why lightningcss` → 1.33.0 on every path, `pnpm why @dimforge/rapier3d-compat` → 0.19.3, `node_modules/.pnpm` holds exactly one of each; `pnpm build:web` built in 2.18 s, `pnpm typecheck` clean, `pnpm lint` 0 errors.
- [x] `pnpm budgets` fails when the `create-threenative` or `@threenative/core` tarball passes its limit. proof: `pnpm budgets`, plus the spec for the new check in `scripts/__tests__/` — covers the regression class of #798. Result: spec red before the functions existed, green after, and both checks fail closed with `build <name> first` when the package's `dist/index.js` is missing; the real tree measures `create-threenative` 14 290 093 B < 15 000 000 B and `@threenative/core` 3 669 810 B < 4 000 000 B, and `pnpm budgets` exits 0. `scripts/__tests__/budgets.spec.ts` 41/41.

#### Phase 2: MCP servers keep every tool, with no duplicate packages
**Status:** DONE
**Blocker:** none for Phase 2; both MCP releases are on npm and pinned.
**Files:** `threenative-asset-mcp` and `threenative-sculpt-mcp` repos (`package.json`, the Unity texture import
module), then the pins in `packages/core/package.json`. Follow the `threenative-release-chain` skill:
MCP merge and publish, then the engine pin bump.
**Implementation:** in the asset MCP, make `three`, `playwright` and `@threenative/playtest` peer dependencies
with ranges that accept the cohort (`three` 0.187, `playwright` 1.62.x, `@threenative/playtest` >=0.3.2 <0.4.0). Use caret ranges for `zod`, `three-mesh-bvh` and `sharp`.
In the sculpt MCP, use caret ranges for `zod` and `sharp`. Move `ag-psd` out of `dependencies`: the Unity PSD
import downloads it on first use into the asset MCP cache. When the download fails, the error names
the package and the install command.
- [x] The asset MCP 0.23.1 release installs with no second `three`, `playwright`, `@threenative/playtest`, `zod` or `three-mesh-bvh`. proof: `pnpm why` in a fresh scaffold — covers AC-2, AC-3. Result: on the packed `threenative-asset-mcp@0.22.2` tarball installed into a temp consumer with `three@0.187.0 @threenative/playtest@0.3.27 playwright@1.62.1 three-mesh-bvh@0.9.14`, `npm ls` shows one of each (0.187.0, 0.3.27, 1.62.1, 0.9.14, all deduped to the game's copy) and `node_modules/ag-psd` does not exist; the packed server lists the same 58 tools. The in-scaffold `pnpm why` needs the published release and the `packages/core` pin bump, which the coordinator owns (out of scope per the lane brief), so it is not run here. In-scaffold proof: Measured 2026-11-29 by the coordinator on the candidate cohort (pnpm-packed `@threenative/core` and `create-threenative` from PR #808 head `cb8da4fe6`, published `threenative-asset-mcp@0.23.1`, starter kit, empty pnpm store, Linux x64): `pnpm why` shows the asset MCP shares the game's single `three`, `playwright`, `@threenative/playtest` and `three-mesh-bvh`, and its `zod` range resolves to the game's 4.6.7.
- [x] The sculpt MCP release installs with one `zod` and one `sharp`, also in a bare `npm install @threenative/core`. proof: `npm ls sharp zod` — covers AC-2. Result: on the packed `threenative-sculpt-mcp@0.2.4` tarball in a temp consumer, `npm ls zod sharp` shows one `zod@4.6.7` and one `sharp@0.35.6`; the packed server starts and lists its 12 tools. The bare `@threenative/core` arm waits for the publish, same as above. Open: this ran on a temporary npm consumer; the named proof needs the published release in a fresh scaffold. — Evidence: `threenative-sculpt-mcp@0.2.4` published 2026-11-29 (`zod ^4.3.6`, `sharp ^0.35.4`). In the PR #808 starter scaffold: one `zod` 4.6.7 and one `sharp` 0.35.6. Bare `npm install` of the packed core: `npm ls zod sharp` shows one `zod` 4.6.7 and one `sharp` 0.35.6 (rest deduped).
- [x] A Unity PSD import works on a clean install with no `ag-psd` in the tree, and its first call fetches `ag-psd`. proof: the asset MCP Unity import test on a clean cache — covers AC-1. Result: in the temp consumer above (no `ag-psd`) with `XDG_CACHE_HOME` pointed at an empty folder, a real 2×2 PSD decodes (`255,0,0,255,0,255,0,255`) while the loader installs `ag-psd@31.0.3` into `<cache>/threenative-asset-mcp/ag-psd`; `tests/unity-textures.test.ts` 24/24 (independent review rerun), with the fetch, the one-install-per-cache, the retry and the Windows-shell cases red without their code.

#### Phase 3: Same look, fewer bytes
**Status:** DONE 2026-11-29 (character GLBs)
**Files:** `packages/create-threenative/template-assets/assets/{mannequin-combat,player-viewmodel}.glb`. The three TypeScript 6 AST call sites stay on `typescript` (Decision 2026-11-29).
**Implementation:** Re-encode the two GLBs with `EXT_meshopt_compression`. Keep
the existing quantization, add no texture recompression, and leave clips and rig unchanged. If PR #806 has
landed, encode the pinned on-demand files instead.
- [x] The meshopt GLBs load, animate and look the same in the starter and shooter kits. proof: their playtests, plus the visual judge (headed `--browser-recipe webgpu`, same pose, 2 runs per arm) returns NEUTRAL or IMPROVEMENT, verdict in the PR — covers AC-1. Result 2026-11-29: archive v0.3.0 (`fa1a5c20…`, 2 718 912 -> 2 092 788 B); `player-viewmodel.glb` 3 385 176 -> 1 782 636 B, `mannequin-combat.glb` 2 142 220 -> 1 654 788 B. Encoding: dedup, prune of unused accessors, lossless jpegtran repack, NORMAL/TANGENT snorm16 (max error 1.5e-5), meshopt with no filters; skin weights match to 1.2e-7, triangles and winding kept, nodes, skins, clips and materials identical. Deviation: snorm16 normals on the viewmodel, which had none; the cook writes 8-bit normals anyway. The starter kit now uses `mannequin.glb`, so action-rpg stands in for it. Visual judge (fresh Opus subagent, NVIDIA Turing WebGPU headed, fixed pose, 2 runs per arm): NEUTRAL on all 4 pairs; action-rpg pixel-identical with the new GLB served (`c08c62bc` -> `5df18cf8`), shooter 47 pixels at <= 3/255. `shared-assets`, `scaffold`, `shooter-rig`, `shooter-hands` specs 331/331.
