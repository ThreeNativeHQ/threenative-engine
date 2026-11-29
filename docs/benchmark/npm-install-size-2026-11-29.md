# npm install size: `pnpm create threenative my-game` (2026-11-29)

**TLDR.** A new game downloads **160.9 MB compressed in 466 tarballs**. That is about 52 s at 25 Mbps, and the install takes 512 MB on disk. Merged but unreleased work on `develop` already removes 19.1 MB. Removing duplicate packages and one unused CLI removes about 23 MB more, and the dev UX stays the same. Two code changes remove about 9 MB more. Target: **110 MB or less (about 35 s at 25 Mbps)**, with all MCP servers kept in `@threenative/core`.

| Status | Finding |
|---|---|
| ✅ | Merged on `develop`, not yet released: `create-threenative` drops from 32.6 MB to 13.5 MB (#798 racing grass, #803 rain audio). |
| ❌ | Our own MCP servers pin exact versions (`three@0.185.1`, `playwright@1.62.0`, `@threenative/playtest@0.3.2`, `zod@4.4.3`). Each pin adds a second copy to every game. About 11 MB. |
| ❌ | `@gltf-transform/cli` is a devDep in the starter and other kits, and no kit script calls it. It brings 139 packages and 6.2 MB. |
| ⚠️ | TypeScript 6 (4.3 MB) ships next to TypeScript 7 because 3 code paths use the TS6 AST API at run time. |
| ⚠️ | `ag-psd` (5.0 MB) loads only for Unity PSD import in `threenative-asset-mcp`. |
| ✅ | The MCP servers stay. They are part of the agent UX (owner decision, 2026-11-29). |

## 1. What was measured

- **Flow:** the README path, `pnpm create threenative my-game` (`create` already runs the install). Starter kit, `create-threenative@0.2.32`, `@threenative/core@0.3.27`, pnpm 10.25.0, Linux x64, empty pnpm store (`npm_config_store_dir` set to a new folder), `CI=1`.
- **Download size:** for each package folder in `node_modules/.pnpm`, a GET of its registry tarball, summed in bytes. Only packages that were installed are counted (pnpm skips other-platform binaries).
- **Installed size:** `du -sb` of each package folder.
- **Pulled by:** `pnpm list --depth Infinity --json`, walked for the direct parent of each package.
- **Inside a tarball:** `tar | gzip -6` per top-level folder of the installed package. This is an estimate of each folder's share of the compressed tarball.
- **Develop:** `npm pack --dry-run --ignore-scripts --json` in `packages/create-threenative` at `bc60ec137`. Its local `dist/` is from 2026-11-24, so the develop number is close but not exact.
- **Not measured:** network latency per request, the cost of 466 separate requests, other platforms (macOS, Windows, Linux arm64) and the Chromium download that `pnpm test` starts the first time.

Download time below is computed from size only: `seconds = MB x 8 / Mbps`.

| Connection | Published (160.9 MB) | develop (141.8 MB) | Target (110 MB) |
|---|---|---|---|
| 10 Mbps | 129 s | 113 s | 88 s |
| 25 Mbps | 51 s | 45 s | 35 s |
| 100 Mbps | 13 s | 11 s | 9 s |

## 2. Where the 160.9 MB goes

```mermaid
pie showData
  title Scaffold download, MB compressed (published 0.2.32)
  "MCP servers and their deps" : 40.5
  "create-threenative (29 kits)" : 32.6
  "Game runtime" : 23.5
  "Vite, rolldown, esbuild, lightningcss, Tailwind" : 22.6
  "TypeScript 7 + TypeScript 6" : 13.8
  "Other (mostly @gltf-transform/cli)" : 13.3
  "Biome + ESLint" : 11.9
```

### 2.1 Top 40 packages by download size

"Direct parent" is the package that declares the dependency. A package with many parents shows the main ones.

| # | Package | MB gz | MB on disk | Direct parent | Class |
|---|---|---|---|---|---|
| 1 | `create-threenative@0.2.32` | 32.63 | 51.00 | project devDep | ✅ fixed on develop (13.49) |
| 2 | `@biomejs/cli-linux-x64@1.9.4` | 10.36 | 27.41 | `@biomejs/biome` | Keep |
| 3 | `@typescript/typescript-linux-x64@7.0.2` | 9.22 | 26.65 | `typescript@7` | Keep |
| 4 | `@rolldown/binding-linux-x64-gnu@1.2.19` | 8.43 | 20.14 | `rolldown` (Vite 8) | Keep |
| 5 | `@img/sharp-libvips-linux-x64@1.3.5` | 7.94 | 18.03 | `sharp` (asset MCP, sculpt MCP, gltf CLI) | Keep |
| 6 | `three@0.185.1` | 5.07 | 22.10 | `threenative-asset-mcp`, `@threenative/playtest@0.3.2`, `three-mesh-bvh@0.9.18` | ❌ Strip: duplicate |
| 7 | `ag-psd@31.0.3` | 5.02 | 15.09 | `threenative-asset-mcp` | ⚠️ Squeeze: lazy |
| 8 | `three@0.187.0` | 4.57 | 20.23 | project, core, physics, ui | Keep |
| 9 | `@esbuild/linux-x64@0.27.0` | 4.43 | 10.57 | project devDep, `runtime-native` | Keep |
| 10 | `typescript@6.0.3` (alias `@typescript/typescript6`) | 4.31 | 23.22 | `create-threenative`, `runtime-native` | ⚠️ Squeeze: code change |
| 11 | `lightningcss-linux-x64-gnu@1.33.0` | 3.68 | 9.58 | Vite | Keep |
| 12 | `lightningcss-linux-x64-gnu@1.32.0` | 3.67 | 9.59 | `@tailwindcss/node@4.3.3` | ❌ Strip: duplicate |
| 13 | `@threenative/core@0.3.27` | 3.51 | 13.18 | project | Keep |
| 14 | `@threenative/runtime-native@0.3.28` | 3.45 | 9.70 | project optionalDep | Keep |
| 15 | `playwright-core@1.62.1` | 2.93 | 12.66 | `playwright@1.62.1` (project, playtest) | Keep |
| 16 | `playwright-core@1.62.0` | 2.93 | 12.66 | `playwright@1.62.0` | ❌ Strip: duplicate |
| 17 | `threenative-asset-mcp@0.21.4` | 2.76 | 9.73 | core | Keep |
| 18 | `chrome-devtools-mcp@1.11.0` | 2.49 | 13.42 | core | Keep |
| 19 | `@dimforge/rapier3d-compat@0.19.3` | 2.48 | 7.83 | physics | Keep |
| 20 | `@dimforge/rapier3d-compat@0.12.0` | 2.24 | 7.17 | `@types/three@0.187.0` | ❌ Strip: duplicate |
| 21 | `@threenative/assets@0.3.29` | 1.68 | 5.35 | project devDep | Keep |
| 22 | `web-streams-polyfill@3.3.3` | 1.51 | 8.62 | `fetch-blob` (gltf CLI) | ❌ Strip: with gltf CLI |
| 23 | `@zip.js/zip.js@2.8.34` | 1.42 | 4.48 | asset MCP | Keep |
| 24 | `@modelcontextprotocol/server@2.0.0` | 1.42 | 6.01 | asset MCP | Keep |
| 25 | `@threenative/terrain@0.1.23` | 1.26 | 4.34 | `@threenative/assets` | Keep |
| 26 | `ktx2-encoder@0.6.0` | 1.22 | 3.28 | `create-threenative` | Keep |
| 27 | `react-dom@19.2.0` | 1.22 | 6.98 | project, ui | Keep |
| 28 | `@tailwindcss/oxide-linux-x64-gnu@4.3.3` | 1.20 | 2.86 | `@tailwindcss/vite` | Keep |
| 29 | `zod@4.6.7` | 1.09 | 5.81 | `eslint-plugin-react-hooks` | Keep (one zod) |
| 30 | `wasm-media-encoders@0.7.0` | 1.06 | 2.82 | `@threenative/assets` | Keep |
| 31 | `playwright@1.62.0` | 0.85 | 4.84 | asset MCP, `@threenative/playtest@0.3.2` | ❌ Strip: duplicate |
| 32 | `playwright@1.62.1` | 0.85 | 4.84 | project, playtest | Keep |
| 33 | `zod@4.4.3` | 0.72 | 4.30 | asset MCP, `@modelcontextprotocol/server` | ❌ Strip: duplicate |
| 34 | `zod@4.3.6` | 0.68 | 4.10 | sculpt MCP, `@modelcontextprotocol/sdk` | ❌ Strip: duplicate |
| 35 | `@types/node@20.5.6` | 0.68 | 2.36 | `@donmccurdy/caporal` (gltf CLI) | ❌ Strip: with gltf CLI |
| 36 | `@threenative/playtest@0.3.27` | 0.65 | 2.80 | project devDep | Keep |
| 37 | `eslint@10.13.0` | 0.60 | 2.82 | project devDep | Keep |
| 38 | `eslint-plugin-react-hooks@7.1.1` | 0.57 | 3.91 | `create-threenative` | Keep |
| 39 | `@modelcontextprotocol/sdk@1.31.0` | 0.57 | 3.36 | sculpt MCP | Keep |
| 40 | `@threenative/playtest@0.3.2` | 0.45 | 2.03 | asset MCP | ❌ Strip: duplicate |

The other 426 packages add 9.5 MB compressed and 41.9 MB on disk.

### 2.2 Inside the largest tarballs

| Tarball | Folder | MB gz (est.) | MB on disk | Note |
|---|---|---|---|---|
| `create-threenative@0.2.32` | `templates/` (29 kits) | 26.20 | 32.01 | `racing` 19.46, `rain` 4.16, `sailing` 0.75, the other 26 kits 0.05 to 0.24 each |
| | `template-assets/` | 4.49 | 8.06 | `player-viewmodel.glb` 3.23, `mannequin-combat.glb` 2.04, `mannequin.glb` 0.63 (on disk) |
| | `dist/` | 1.93 | 9.97 | CLI and Vite plugin |
| | `agent-docs/` | 0.26 | 0.85 | |
| `@threenative/core@0.3.27` | `src/` | 1.64 | 5.74 | Needed: the native bundler compiles core from source (`coreSourcePath` in `runtime-native/scripts/bundle-native-engine.mjs`) |
| | `dist/` | 1.11 | 4.19 | |
| | `mcp/` | 0.52 | 2.04 | |
| | `capabilities.json` | 0.15 | 0.73 | |
| `threenative-asset-mcp@0.21.4` | `dist/` | 1.83 | 8.73 | |
| | `vendor/` | 0.95 | 0.97 | `anycreature-1.3.1.zip` |
| `@threenative/runtime-native@0.3.28` | `build/` | 3.15 | 8.76 | Web Wasm engine, threads and no-threads variants |
| `chrome-devtools-mcp@1.11.0` | `build/` | 2.48 | 13.33 | Third-party bundle |

In the published `racing` kit, the three `Grass004` JPEGs are 18.8 MB on disk. On `develop` they are 1.9 MB at 1024x1024 (#798). The `rain` WAV files dropped from 4.6 MB to 2.3 MB (#803).

## 3. Classification

```mermaid
flowchart TD
  A[Package in the scaffold download] --> B{Does a game, the CLI or an agent tool use it?}
  B -- "No, or a second copy of one that is used" --> S[Strip: no dev UX change]
  B -- Yes --> C{Can it load later or come from a lighter package already installed?}
  C -- Yes --> Q[Squeeze: code change, same behavior]
  C -- No --> K[Keep: floor]
  S --> S1[Exact pins in our MCP servers]
  S --> S2[Unused @gltf-transform/cli]
  S --> S3[Third-party duplicates: lightningcss, rapier]
  Q --> Q1[TypeScript 6 AST calls]
  Q --> Q2[ag-psd for Unity PSD only]
  Q --> Q3[Scaffold GLBs on demand, PR #806]
  K --> K1[MCP servers, three, Vite, TS7, Biome, ESLint, sharp]
```

### 3.1 Already done on develop (unreleased)

| Change | MB gz saved | Status |
|---|---|---|
| #798: racing grass and shared sky made smaller | ~16.6 | ✅ merged 2026-11-28, after the 0.2.32 publish |
| #803: rain clips made 16-bit | ~2.3 | ✅ merged 2026-11-29 |
| **`create-threenative` tarball: 32.63 to 13.49** | **19.1** | ✅ ships with the next release |

### 3.2 Strip: no change to the dev UX

These remove duplicate copies or an unused tool. Each game keeps the same features and commands.

| Item | MB gz | Root cause | Fix | Where |
|---|---|---|---|---|
| `three@0.185.1` | 5.07 | `threenative-asset-mcp` pins `three` 0.185.1, and pins `@threenative/playtest@0.3.2`, which also pins it | Make `three` a peer dependency (or `^0.187`) in the asset MCP | asset MCP repo |
| `playwright@1.62.0` + `playwright-core@1.62.0` | 3.78 | Asset MCP and `@threenative/playtest@0.3.2` pin 1.62.0, the kits pin 1.62.1 | Peer dependency or caret range | asset MCP repo |
| `@threenative/playtest@0.3.2` | 0.45 | Asset MCP pins an old playtest | Peer dependency `>=0.3.27` | asset MCP repo |
| `three-mesh-bvh@0.9.18` vs `0.9.14` | 0.41 | Asset MCP pins 0.9.18, core pins 0.9.14 | One caret range in both | asset MCP repo and `pnpm-workspace.yaml` catalog |
| `zod@4.4.3`, `zod@4.3.6` | 1.40 | Asset MCP and sculpt MCP pin different zod versions | `^4` in both MCP servers | asset MCP and sculpt MCP repos |
| `@gltf-transform/cli` and its tree | 6.24 (139 packages) | devDep in the starter and other kits. No kit script calls it. `agent-docs/references/finding-assets.md:61` names it only as an option | Remove from kit devDeps. An agent that needs it runs `pnpm dlx @gltf-transform/cli`. The asset MCP `mesh_optimize` tool covers the common case | `packages/create-threenative/templates/*/package.json` |
| `lightningcss@1.32.0` | 3.67 | `@tailwindcss/node@4.3.3` pins it, Vite uses 1.33.0 | `pnpm.overrides` `lightningcss: 1.33.0` in the kits (needs a Tailwind build check) | kit `package.json` |
| `@dimforge/rapier3d-compat@0.12.0` | 2.24 | `@types/three@0.187.0` declares it as a runtime dependency, for types only | `pnpm.overrides` to 0.19.3 (needs a typecheck) | kit `package.json` |
| **Total** | **~23.3** | | | |

The biggest root cause is our own MCP servers. `threenative-asset-mcp@0.22.1` (open PR #805) still pins `three` 0.185.1, `playwright` 1.62.0, `@threenative/playtest` 0.3.2 and `zod` 4.4.3, so #805 does not fix this. The release-chain skill covers the asset MCP publish and the engine pin bump.

### 3.3 Squeeze: same behavior, needs a code change

| Item | MB gz | Who uses it | Fix | Dev UX cost |
|---|---|---|---|---|
| TypeScript 6 (`@typescript/typescript6`) | 4.31 | `create-threenative/src/engine-catalog.ts` and `src/dashboard/config-editor.ts` (dynamic `import("typescript")`), `runtime-native/scripts/bundle-native-engine.mjs:73` (`ts.createSourceFile`, import scan) | Parse with `@babel/parser`, already installed (0.44 MB, TypeScript plugin) | None if the parse output matches. Needs red-green tests on the 3 call sites |
| `ag-psd` | 5.02 | `threenative-asset-mcp/dist/unity/textures.js` only | `optionalDependencies` and a dynamic import, or install on first Unity PSD import | One-time wait on the first Unity PSD import |
| Scaffold character GLBs (`template-assets/`) | up to ~4 (est.) | Kits that use the mannequin and viewmodel | PR #806, "Download pinned scaffold character assets on demand" | One download when the kit first needs the GLB |
| `anycreature-1.3.1.zip` in asset MCP `vendor/` | 0.95 | Creature tools | Fetch on first `creature_*` call | One-time wait |
| **Total** | **~14** | | | |

Lower value, not costed:

- `runtime-native/build/` ships two Wasm variants (threads and no threads, 3.15 MB gz). Unverified: whether one variant can load on demand.
- `create-threenative/dist/` is 9.97 MB on disk. Unverified: the gain from minification.

### 3.4 Keep: the floor

| Group | MB gz | Why |
|---|---|---|
| MCP servers: asset MCP, sculpt MCP, chrome-devtools-mcp, MCP SDK, sharp/libvips, zip.js, Playwright 1.62.1 | ~25 | Agent UX. Removing them makes agent builds worse (owner, 2026-11-29) |
| Game runtime: three 0.187, core, physics, ui, rapier 0.19, recast, react, runtime-native | ~20 | The game |
| Vite 8 toolchain: rolldown, esbuild, lightningcss 1.33, Tailwind oxide | ~19 | `pnpm dev` and `pnpm build` |
| TypeScript 7 | 9.57 | `pnpm typecheck` |
| Biome + ESLint | ~11.9 | `pnpm check` and the kit lint rules |
| `create-threenative` (develop) | 13.49 | CLI, Vite plugin, agent docs, terrain template assets (`src/terrain-kit.ts`) |

## 4. Projection

```mermaid
xychart-beta
  title "Scaffold download, MB compressed"
  x-axis ["Published 0.2.32", "develop", "+ PR 806", "+ strip", "+ squeeze"]
  y-axis "MB" 0 --> 170
  bar [160.9, 141.8, 138, 115, 104]
```

| Stage | MB gz | 25 Mbps | Status |
|---|---|---|---|
| Published 0.2.32 | 160.9 | 51 s | ✅ measured |
| develop (#798, #803) | 141.8 | 45 s | ✅ measured with `npm pack --dry-run` |
| + PR #806 | ~138 | 44 s | ⚠️ estimate |
| + strip (section 3.2) | ~115 | 37 s | ⚠️ estimate from the measured package sizes |
| + squeeze (section 3.3, excluding #806) | ~104 | 33 s | ⚠️ estimate |

**Target: 110 MB or less.** Hold it with a hard invariant in `pnpm budgets`: pack the cohort, install the starter from the tarballs into an empty store, sum the tarball bytes and fail with the name of the largest new package.

## 5. Side note: `npm install @threenative/core` alone

This is not a supported path, because a game needs the kit toolchain. It is measured for reference: **53.1 MB compressed in 137 tarballs**. In this install, `@img/sharp-libvips-linux-x64` downloads twice (1.3.2 and 1.3.3, 7.7 MB each), because the asset MCP and sculpt MCP pin different `sharp` versions. The kits avoid this with `pnpm.overrides` `sharp: >=0.35.4`. A common `sharp` range in both MCP servers fixes it for all consumers.

## 6. Next actions, ranked

1. ⭐⭐⭐⭐⭐ Release the cohort that carries #798 and #803. Saves 19.1 MB, and the work is done.
2. ⭐⭐⭐⭐⭐ Change the exact pins in `threenative-asset-mcp` and `threenative-sculpt-mcp` to peer dependencies or caret ranges. Saves ~11 MB, and the dev UX stays the same.
3. ⭐⭐⭐⭐ Remove `@gltf-transform/cli` from the kit devDeps. Saves 6.2 MB and 139 packages.
4. ⭐⭐⭐⭐ Lazy-load `ag-psd` in the asset MCP. Saves 5.0 MB.
5. ⭐⭐⭐ Move the 3 TypeScript 6 call sites to `@babel/parser`. Saves 4.3 MB.
6. ⭐⭐⭐ Add the `lightningcss` and `rapier` overrides to the kits. Saves 5.9 MB. Needs a Tailwind build and a typecheck.

## 7. Re-measure: PR #808 candidate (2026-11-29)

Same method as section 1, on the candidate cohort: `@threenative/core` and `create-threenative` packed with `pnpm pack` from PR #808 head `14e6e5591` (rebased onto #806), the published `threenative-asset-mcp@0.23.1`, the published `threenative-sculpt-mcp@0.2.3`, starter kit, empty pnpm store, Linux x64.

| Stage | MB gz | Tarballs | 25 Mbps |
|---|---|---|---|
| Published 0.2.32 | 160.9 | 466 | 51 s |
| PR #808 before #806 (`cb8da4fe6`) | 113.5 | 311 | 36 s |
| PR #808 on #806 (`14e6e5591`) | **110.9** | **311** | 35 s |

The starter fetches no #806 character archive. One copy each of `three`, `playwright`, `lightningcss`, `three-mesh-bvh` and `@dimforge/rapier3d-compat`. `zod` still has two copies, because sculpt MCP 0.2.3 pins 4.3.6. The TypeScript 6 cut in section 3.3 did not hold: `create-threenative/dist/quality.js` runs `@typescript-eslint/parser`, which needs the TypeScript 6 JS API (PRD-942 Decisions).
