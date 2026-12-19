---
prd_contract: v1
---

# PRD-1020 — Character MCP, Headless Recipes, CF R2 Pipeline & Studio Handoff

**Status:** IN PROGRESS — headless authoring and the scoped provenance checks are implemented. Live calibration, Studio, and R2 work remain for later waves.
**Priority:** P2 — Wires all Humanoit capabilities into ThreeNative's agent-first MCP server, headless `.tnchar`/`.humanoit` recipe format, Cloudflare R2 asset library, narrow build-time calibrator view, and sibling `live-studio` GUI handoff contract.
**Complexity:** 7 (HIGH) — 11+ implementation files (+3), 15+ MCP tools + optimistic-locking control catalog + headless calibrator SSE view + CF R2 publishing + playtest QA migration (+2), crosses MCP, `create-threenative`, `playtest`, and private `live-studio` repo contract (+2). Risk override: Strictly honors Charter §2 ("no general editor in engine repo") by scoping engine UI to a narrow build-time calibrator view and handing off interactive Chrome/NixieFX Creator UI to `live-studio`.
**Owner:** unassigned
**Depends on:** [PRD-1004](../done/PRD-1004-metahuman-dna25-codec-and-creator-state-interchange.md), [PRD-1005](PRD-1005-momentum-human-rig-parametric-body-engine.md), [PRD-1013](PRD-1013-hybrid-hair-rendering-friction-and-game-lod-baking.md), [PRD-1015](PRD-1015-tailored-wardrobe-hosiery-jewelry-and-fabric-library.md), [PRD-1018](../done/PRD-1018-3d-scan-conforming-photo-auto-align-and-photometry.md), [PRD-1019](../done/PRD-1019-character-studio-rendering-baking-and-export-bundles.md)

## Context

ThreeNative's design rule in root `AGENTS.md` is *"Agents write the games, humans only play them"* while [Charter §2](../../architecture/CHARTER.md) prohibits a general game editor inside `threenative-engine` (keeping full visual authoring in the private sibling `live-studio` repo, while permitting narrow build-time inspection/calibration views like `packages/animation-mcp`'s `pose-lab` in [PRD-760](../animation/PRD-760-animation-mcp.md)).

In `azakhary/humanoit` (`577032eaa`), the remaining ~300 files across app shell, MCP, automation, companion, services, platform, deploy, and QA form the user-facing & agent-facing orchestration layer:
- **MCP Server, Browser Bridge & Control Catalog (`mcp/{server.mjs,bridge.mjs,SKILL.md}`, `src/automation/*` 11 files):**
  - 15 strict Zod MCP tools (`pair`, `inspect`, `open_panel`, `set_hair_color`, `set_garment_color`, `list_controls`, `set_controls` atomic batch `<= 128` with optimistic-lock `expected` guard, `measurements`, `capture` offscreen PNG across 9 angles × 11 focuses `64..2048px`, `list_projects`, `open_project`, `save_project`, `export`, `fit_mesh` preview, `apply_fit` commit), mutual HMAC-SHA256 loopback WebSocket pairing (`127.0.0.1:5867/15867/25867`), `64 KiB`/`24 MiB` framing, single in-flight request, `SKILL.md` guide resource.
- **Platform Storage, Companion, Services, Deploy & QA (`companion/*` 17 files, `services/*` remaining, `src/platform/*` 28 remaining, `deploy/*` 8 files, `scripts/{packages,package-audit,content,accessory-package,qa/*}` 91 files):**
  - Companion local HTTP daemon (`127.0.0.1:5868`, pairing popup, Swift macOS launcher, Windows ZIP), Railway S3 private asset bucket proxy (`deploy/bucket.mjs`), Stripe donations & SQLite telemetry (`deploy/{coffee,donate,usage}.mjs`), Service Worker `MessageChannel` asset mediation (`src/platform/web/*`), `package-audit.mjs` license/leak scanner (blocking private UE hashes, unreviewed binaries, raw keys), and 87 Playwright QA scripts (`scripts/qa/*.mjs`).
- **Interactive Browser Editor & NixieFX UI (`src/app/*` ~115 UI/shell/settings/nixie files):**
  - 3-pane workspace shell, multi-tab 90-step undo/redo document manager, interactive 2D SVG pattern drafter (`draft*.js`), interactive 3D brushes/pose gizmos/pin overlays, NixieFX controls (`stepper.js`, `color.js`, `picker.jsx`, `navigation.js`, `panels.js`, `project-bar.js`), and scoped Settings modal (`Editor`, `Body ranges`, `Overlays`, `Camera`, `Studio one-piece`, `Playback`, `Asset use`, `Packages`, `Companion`, `MCP`, local `api-keys`).

## Solution

Absorb 100% of Humanoit's agent automation, headless recipe orchestration, asset auditing, CF R2 publishing, and QA proof harnesses into ThreeNative while cleanly separating engine infrastructure from the private `live-studio` UI contract:
1. **Headless Character MCP & Capability Discovery (`packages/metahuman/src/mcp/`, wired into `packages/core/mcp/servers.mjs` & `engine-mcp`):**
   - Ship `@threenative/metahuman/mcp` (stdio `@modelcontextprotocol/sdk` + `zod` server wired automatically into every scaffolded game via `./node_modules/@threenative/core/mcp/*.mjs`, alongside `animation-mcp` & `engine-mcp`).
   - Run directly in-process over headless ThreeNative character workspaces/recipes (eliminating Humanoit Companion HTTP daemon & pairing friction for coding agents!), exposing **all 15 Humanoit MCP operations** plus groom/clothing/speech operations (`character_inspect`, `character_list_controls`, `character_set_controls` with `expected` optimistic lock, `character_measurements`, `character_capture`, `character_fit_mesh` / `character_apply_fit`, `character_dress`, `character_groom`, `character_export`, `character_project_{list,open,save}`) and the `character://guide` resource (`mcp/SKILL.md` ported).
   - Optionally retain the HMAC-SHA256 loopback WebSocket bridge ONLY for live attaching to a calibrator view or external `live-studio` tab.
   - Register complete `@situation`/`@constraint`/`@override`/`@example` entries across all `@threenative/metahuman/*` subpaths and update `packages/create-threenative/conventions.json` so `engine_search_capabilities` recalls every character capability on cold prompts (`"realistic human"`, `"metahuman"`, `"facial rig"`, `"hair groom"`, `"pleated skirt"`, `"jewelry"`, etc.).
2. **Cloudflare R2 Catalog, Package Audit Gate & `@threenative/playtest` QA Suite:**
   - Replace Humanoit's Railway S3 `deploy/bucket.mjs` and Companion `packages.mjs` with `scripts/seed-cf-procedural-catalog.ts` + `packages/create-threenative/src/asset-library/cloudflare-source.ts` (staging all license-clear runtime packages & procedural garment/jewelry Asset Library items to CF R2).
   - Port `package-audit.mjs` into ThreeNative's `pnpm budgets` / secrets-license audit (`scripts/check-character-provenance.ts`) to automatically fail CI if any Epic UE 5.9 binary/SHA-1, Sakura Rabbit file, private Gemini textile, or unflagged SAFE-Hair artifact enters git, npm tarballs, or CF R2 manifests.
   - Convert the coverage matrix of Humanoit's `scripts/qa/*.mjs` (`87` Playwright tests) into reusable `@threenative/playtest` scenario packs verified across both WebGPU and `--target desktop`.
3. **Narrow Build-Time Calibrator View (`--view`) & `live-studio` GUI Handoff Specification:**
   - Ship a narrow, opt-in build-time inspection/calibration web view (`threenative-character-mcp --view`, following `packages/animation-mcp`'s `pose-lab` precedent) for visually inspecting height rulers, measurement tapes, RF overlays, and 2D/3D conform alignment without shipping a general editor.
   - Author a complete **`live-studio` Integration Contract (`docs/PRDs/metahuman-humanoit/STUDIO-CONTRACT.md` or inside this PRD's solution contract)** specifying every headless API hook, NixieFX widget contract (`stepper`, `color`/`picker`, `navigation`, `panels`), 2D SVG pattern drafter callback, interactive 3D gesture hook, Settings scopes, encrypted grant/Service-Worker mediation, and Stripe/hosting boundary so the sibling `live-studio` repo consumes `@threenative/metahuman/*` cleanly with zero duplicated math.

## Non-Goals

- Building a general-purpose multi-tab character creator GUI, Stripe donation/billing server, or Railway Docker image inside `threenative-engine` ([Charter §2](../../architecture/CHARTER.md)).
- Auto-downloading or executing Companion binaries from remote servers during ThreeNative game builds.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
| --- | --- | --- | --- |
| `@threenative/metahuman/mcp` registered in `packages/core/mcp/servers.mjs` | Cold AI agents in generated ThreeNative games (`claude`/`codex` `.mcp.json`) | Replaces local Companion + standalone WS pairing with direct headless MCP | AC-1 / Phase 1 |
| `conventions.json` + `engine-mcp` capability recall entries | `engine_search_capabilities` for character/groom/clothing/skin/rig queries | Guarantees cold-agent discovery of all `PRD-1004`..`1019` systems | Phase 1 / AC-1 |
| CF R2 publishing + provenance CI gate + `@threenative/playtest` migration | `pnpm budgets`, CF R2 seed script, WebGPU + desktop playtest matrix | Replaces Humanoit `package-audit`, Railway S3, and 87-script `qa/` harness | AC-2 / Phase 2–3 |
| Build-time calibrator `--view` + `live-studio` GUI handoff spec | Narrow visual verification + sibling `live-studio` repo consumption | Honors Charter §2 while preserving 100% of NixieFX/2D drafter studio capabilities | Phase 3 / AC-2 |

## Decisions

- **2026-12-18 (Headless-first MCP with optional loopback attach):** Run `@threenative/metahuman/mcp` headlessly over `.humanoit`/recipe files by default so agent workflows need zero browser tabs or Companion daemons, while retaining mutual HMAC loopback attach exclusively for the optional calibrator `--view` or `live-studio`.
- **2026-12-18 (Charter §2 Studio boundary):** Keep interactive 3-pane NixieFX Chrome, 2D SVG pattern canvas, and Stripe/SaaS deployment out of `threenative-engine`, documenting their exact typed callbacks against `@threenative/metahuman/*` so `live-studio` absorbs them directly.

## Execution Phases

#### Phase 1: `@threenative/metahuman/mcp` 15+ tools, optimistic control catalog & `engine-mcp` recall
**Status:** VERIFIED — headless workspace, stdio package and capability recall passed.
**Files:** `packages/metahuman/src/mcp/{server,bridge,controls-catalog,session,handlers,skill-guide,index}.ts`, `packages/core/mcp/servers.mjs`, `packages/create-threenative/conventions.json`, `scripts/fixtures/capability-recall/corpus.json`, `packages/metahuman/__tests__/character-mcp.spec.ts`.
**Implementation:** Implement all 15+ Zod-validated MCP tools (`inspect`, `list_controls`, `set_controls` batch `<= 128` + `expected` optimistic lock, `measurements`, `capture`, `fit_mesh`/`apply_fit`, `dress`, `groom`, `export`, `project_{list,open,save}`, optional HMAC `pair`), register server in `packages/core/mcp/servers.mjs`, add `conventions.json` & `@situation` capability entries, and run `pnpm caps:recall`.
- [x] Cold MCP client exercises `list_controls`, atomic `set_controls` (rejecting stale `expected` snapshots), `measurements`, offscreen PNG `capture`, `fit_mesh`/`apply_fit`, and `export` end-to-end cleanly. proof: `pnpm exec vitest run packages/metahuman/__tests__/character-mcp.spec.ts` — passed 1/1. The separate packed consumer proof launched the installed executable through the core shim.
- [x] `pnpm caps:recall` returns exact `@threenative/metahuman/*` subpaths and generated `src/render/character/*` hooks for character/skin/eyes/hair/clothing queries, and `pnpm budgets` enforces external-MCP dependency rules. proof: `pnpm caps:recall && pnpm budgets` — both exited 0, 11/11 new rows recalled and 155/161 overall.

The first wave uses version 1 JSON recipes, a packed linear XYZ control basis, same-topology scan fitting, prefit garment/groom layers, and static GLB export. Legacy Humanoit ZIP project interchange depends on PRD-1019 Phase 3. Live HMAC pairing remains with the calibrator.

#### Phase 2: CF R2 catalog publishing, `check-character-provenance` CI gate & `@threenative/playtest` suite
**Status:** PARTIAL — provenance and the WebGPU showcase verified. Desktop proof requires a metahuman-enabled host. R2 publishing belongs to a later wave.
**Files:** `scripts/seed-cf-procedural-catalog.ts`, `scripts/check-character-provenance.ts`, `packages/create-threenative/src/asset-library/character-catalog.ts`, `examples/metahuman-showcase/playtests/*.playtest.json`, `packages/metahuman/__tests__/provenance-audit.spec.ts`.
**Implementation:** Register all license-clear Humanoit binaries/procedural recipes (`mhr-v122-body`, `soft-porcelain-v1`, `micro-normal`, `bodyparts3d-skull`, `starter-wardrobe`, `silver-jewelry`) in CF R2 publishing + Asset Library viewer docs; port `package-audit` leak/hash checks into CI (`check-character-provenance.ts`); migrate core coverage of Humanoit's 87 `scripts/qa/*` checks into `@threenative/playtest` scenarios.
- [x] Provenance audit catches planted forbidden Epic SHA-1s, unflagged `SHF1` research hair, Sakura Rabbit hashes, and unreviewed binaries in both source trees and packed npm `.tgz` tarballs. proof: `pnpm exec vitest run packages/metahuman/__tests__/provenance-audit.spec.ts` — passed 5/5. The packed consumer spec also audited the real npm tarball.
- [ ] Migrated character showcase playtest suite covers body sculpt, face sculpt, eyes, hair, wardrobe, jewelry, conform, and export across WebGPU and native desktop targets. proof: `node packages/playtest/dist/runner/cli.js playtests/showcase.playtest.json --project examples/metahuman-showcase --browser-recipe webgpu --headed --url http://127.0.0.1:5187` — WebGPU passed 9/9 on Intel Gen9. The same scenario with `--target desktop --executable /tmp/hm1020-native/showcase` reached the owned host and failed at startup with `TN_NATIVE_MHR_MISSING`. The 0.3.40 prebuilt requires replacement by a `TN_ENABLE_METAHUMAN=ON` build before desktop proof can pass.

#### Phase 3: Narrow build-time calibrator `--view` & `live-studio` GUI handoff specification
**Status:** NOT STARTED
**Files:** `packages/metahuman/src/mcp/calibrator-view.ts`, `docs/architecture/HUMANOIT-STUDIO-HANDOFF.md`, `packages/metahuman/__tests__/calibrator-view.spec.ts`.
**Implementation:** Implement narrow read-only/calibrator `--view` (visualizing height rulers, tape overlays, outline gaps, and conform landmarks via optional mutual HMAC loopback socket, following `animation-mcp`'s `pose-lab` precedent), and author the typed interface spec for `live-studio` covering the 3-pane shell, NixieFX controls, 2D SVG pattern canvas, brush gestures, Service Worker private pack mediation, and SaaS deployment boundaries.
- [ ] Launching `threenative-character-mcp --view` serves the bounded calibrator inspection page, pairs over mutual HMAC loopback without transmitting raw pairing codes, and closes cleanly without adding any runtime dependency to games. proof: `pnpm exec vitest run packages/metahuman/__tests__/calibrator-view.spec.ts`
- [ ] All documentation link checks, agent mirror sync checks, and workspace typecheck/budgets pass cleanly across the complete Humanoit absorption surface. proof: `pnpm check:docs && pnpm typecheck && pnpm budgets`

## Acceptance criteria

- [ ] AC-1 [local]: `@threenative/metahuman/mcp` (15+ tools, atomic optimistic-lock batches, offscreen PNG capture), `conventions.json`, and `pnpm caps:recall` pass cleanly, with provenance CI auditing blocking all restricted assets from git/npm/R2. proof: `pnpm exec vitest run packages/metahuman/__tests__/character-mcp.spec.ts packages/metahuman/__tests__/provenance-audit.spec.ts && pnpm caps:recall && pnpm budgets` — Evidence: pending.
- [ ] AC-2 [local]: Narrow calibrator `--view`, `live-studio` handoff contract, and `@threenative/playtest` showcase matrix pass across WebGPU and native desktop targets cleanly. proof: `pnpm exec vitest run packages/metahuman/__tests__/calibrator-view.spec.ts && node packages/playtest/dist/runner/cli.js examples/metahuman-showcase/playtests/showcase.playtest.json --target desktop && pnpm check:docs` — Evidence: pending.
