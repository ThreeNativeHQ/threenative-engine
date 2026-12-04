---
prd_contract: v1
---

# PRD-959 — Agent IDE MCP Setup Guides, Standalone Workflow Docs, and `/docs/security/`

**Status:** VERIFIED LOCALLY · RELEASE PENDING
**Priority:** P1 — `threenative-site` automatically renders `docs/guides/*.md` to `/docs/<slug>/` (`guides-plugin.ts`), yet `docs/guides/` currently lacks IDE-specific MCP guides (`Claude Code`, `Cursor`, `Codex`, `Gemini CLI`), Unity `.unitypackage` → GLB docs, standalone `@threenative/playtest` docs for plain Three.js, and `/docs/security/` MCP scope documentation (AC-1 to AC-4).
**Complexity:** 2 (LOW)
**Owner:** João
**Depends on:** `threenative-asset-mcp` `PRD-946` (required before publishing clean SPDX license/audit claims inside `security.md`; docs drafting may proceed in parallel).

## Context

`threenative-site` builds its entire `/docs/<slug>/` hub and `.md` twins directly from `threenative-engine/docs/guides/*.md` via `scripts/guides-plugin.ts:152-188` (`docs/guides/README.md` controls sidebar placement, and line 1 `# Title` + first summary paragraph become `<title>` and `<meta name="description">`). Inspection of `docs/guides/` (`25` guides + `README.md`) alongside `packages/core/mcp/install.mjs` and `packages/core/mcp/servers.mjs` exposes seven high-intent documentation gaps:

1. **No IDE-specific MCP setup guides:** `packages/core/mcp/install.mjs:42-60` already generates project-scoped configs for Claude Code (`.mcp.json`), Codex (`.codex/config.toml`), Cursor (`.cursor/mcp.json`), VS Code (`.vscode/mcp.json`), and Gemini CLI (`.gemini/settings.json`) exposing all 6 local MCP servers (`threenative-assets`, `threenative-sculpt`, `threenative-engine`, `threenative-terrain`, `threenative-animation`, `threenative-devtools`). Yet `docs/guides/` has zero dedicated guides targeting `"claude code three.js game"`, `"cursor 3d game mcp"`, `"codex three.js mcp"`, or `"gemini cli three.js"` queries.
2. **Missing Unity `.unitypackage` → GLB workflow guide:** `docs/guides/unreal-assets.md` covers `.uasset`/`.uemodel`, while `threenative-asset-mcp/docs/unity-import.md` (`asset_import_unity` / `unity_list_packages`) has no corresponding guide in `docs/guides/` for developers migrating Unity Asset Store packs to WebGPU/Three.js without opening Unity Editor.
3. **Missing standalone plain-Three.js playtest guide:** `@threenative/playtest` runs against any plain Three.js app with zero ThreeNative framework dependencies (`npx @threenative/playtest init` + `playtests/*.playtest.json`), yet `docs/guides/playtesting.md` assumes a scaffolded ThreeNative project instead of onboarding plain-Three.js teams directly.
4. **No `/docs/security/` MCP guardrail reference:** MCP directories and enterprise security graders (e.g., PolicyLayer) penalize write/subprocess tools (`ASSET_DOWNLOAD_DIR`, `AUDIO_DOWNLOAD_DIR`, FFmpeg, pinned Blender `4.5 LTS`, Chrome DevTools) when no public `/docs/security/` page explains read-only vs. path-confined local scopes and credential isolation.

Complexity: 2 → LOW; risk override: none (6–10 documentation files plus `docs/guides/README.md`; zero runtime engine code or API surface changes).

## Solution

1. **Author 4 Agent IDE MCP setup guides in `docs/guides/`:**
   - `docs/guides/claude-code-mcp.md` → `/docs/claude-code-mcp/`
   - `docs/guides/cursor-mcp.md` → `/docs/cursor-mcp/`
   - `docs/guides/codex-mcp.md` → `/docs/codex-mcp/`
   - `docs/guides/gemini-cli-mcp.md` → `/docs/gemini-cli-mcp/`
   - Each guide opens with `# Title` + answer-first summary paragraph (`<= 160`-char SEO friendly), cites exact auto-wired host config paths from `packages/core/mcp/install.mjs`, shows the standalone `npx -y threenative-asset-mcp` snippet alongside the full 6-server `@threenative/core` wiring (`packages/core/mcp/servers.mjs`), gives a copyable smoke prompt + `playtest` check, and cross-links `docs/guides/mcp-servers` via `/docs/mcp-servers/` or `getting-started.md`.
2. **Author 3 standalone & trust guides in `docs/guides/`:**
   - `docs/guides/unity-assets.md` → `/docs/unity-assets/` (converting owned `.unitypackage` / project folders via `unity_list_packages` & `asset_import_unity`, accurately noting local headless Blender `4.5 LTS` FBX handling without claiming Unity Asset Store remote search/download).
   - `docs/guides/standalone-playtest.md` → `/docs/standalone-playtest/` (installing `@threenative/playtest` into an existing plain Three.js + Vite game via `npx @threenative/playtest init`, wiring the minimal adapter, and running fail-closed assertions).
   - `docs/guides/security.md` → `/docs/security/` (documenting the 6 local stdio MCP servers, read-only discovery vs. `ASSET_DOWNLOAD_DIR` / `AUDIO_DOWNLOAD_DIR` write confinement, optional local subprocesses, API-key isolation, and linking `threenative-asset-mcp` `docs/security.md` from `PRD-946`).
3. **Register all 7 guides in `docs/guides/README.md` & verify cross-repo build:**
   - Add the 7 entries under `## Build` / `## Ship` / `## Reference` in `docs/guides/README.md` so `guides-plugin.ts` assigns clean sidebar groups instead of emitting `TN_SITE_GUIDE_ORPHAN` warnings, and verify both `threenative-engine` doc checks and `../threenative-site` prerender/route/LLM specs pass.

### Guide & Product-Truth Constraints

- Every guide must start with `# Title` followed by a summary paragraph (`guides-plugin.ts:660-665`), ensure every `@threenative/*` import resolves to a real export (`scripts/__tests__/guide-imports.spec.ts`), and pass `pnpm check:docs`.
- Never claim remote Unity Asset Store search/download, hosted remote MCP (`FR-E14`), or unshipped platforms (iOS). Ensure any claim about `threenative-asset-mcp`'s SPDX license reflects `PRD-946` before publishing.

## Non-Goals

- Adding TypeScript library APIs, MCP tools, or CLI flags in `threenative-engine`.
- Editing `threenative-site` React components (`scripts/guides-plugin.ts` ingests `docs/guides/*.md` automatically).
- Documenting unsupported global-only IDE configs that `packages/core/mcp/install.mjs` intentionally omits.

## Acceptance Criteria

- [x] AC-1 [local]: All 4 agent IDE setup guides (`claude-code-mcp.md`, `cursor-mcp.md`, `codex-mcp.md`, `gemini-cli-mcp.md`) exist in `docs/guides/`, match `packages/core/mcp/install.mjs` host paths, plus appear in `docs/guides/README.md` — proof: `pnpm check:docs && pnpm exec vitest run scripts/__tests__/check-doc-links.spec.ts scripts/__tests__/guide-drift.spec.ts` — Evidence: verified project host paths against `packages/core/mcp/install.mjs`. Engine doc links and guide drift tests passed on 2026-12-04.
- [x] AC-2 [local]: `unity-assets.md`, `standalone-playtest.md`, and `security.md` exist in `docs/guides/` with accurate tool/export names, zero unshipped claims, plus clean `docs/guides/README.md` registration — proof: `pnpm check:docs && pnpm exec vitest run scripts/__tests__/guide-imports.spec.ts scripts/__tests__/guide-snippets.spec.ts scripts/__tests__/guide-template-names.spec.ts` — Evidence: `pnpm check:docs` checked 4,272 links. Five guide and docs spec files passed all 25 tests on 2026-12-04. The package license remains subject to PRD-946.
- [x] AC-3 [local]: Building `../threenative-site` against this engine checkout prerenders all 7 `/docs/<slug>/` HTML pages, `.md` twins, unique titles/descriptions, plus `llms.txt` entries without orphan warnings — proof: `(cd ../threenative-site && TN_ENGINE_ROOT=../threenative-engine pnpm run build && pnpm exec vitest run __tests__/routes.spec.ts __tests__/seo.spec.ts __tests__/llms.spec.ts)` — Evidence: the site build using this engine worktree emitted all seven HTML pages, Markdown twins, sitemap entries, and both LLM indexes. All seven titles (34–57 characters) and descriptions (88–150 characters) were unique. The site unit suite passed 264 tests including routes, SEO and LLM coverage. The build emitted no guide-orphan warnings.

## Blocked on

- Merging `docs/guides/*` updates to the `threenative-engine` branch consumed by `threenative-site` builds plus deploying `threenative-site` (`pnpm run deploy`) — unblocked by João.
- Final SPDX license parity verification from `threenative-asset-mcp` `PRD-946` before asserting license metadata inside `docs/guides/security.md` — unblocked by João.

## Integration Ledger

| Capability | Reachable consumer/trigger | Replaces / disposition | Evidence |
|---|---|---|---|
| 4 Agent IDE MCP setup guides | Developer/crawler `GET /docs/(claude-code-mcp\|cursor-mcp\|codex-mcp\|gemini-cli-mcp)/` (`guides-plugin.ts:152`) | New dedicated IDE setup guides backed by `packages/core/mcp/install.mjs` | AC-1, AC-3 |
| Standalone workflow & security guides | Developer/security scanner `GET /docs/(unity-assets\|standalone-playtest\|security)/` (`guides-plugin.ts:152`) | New docs bridging `threenative-asset-mcp`, `@threenative/playtest`, and MCP scope rules | AC-2, AC-3 |
| `docs/guides/README.md` index wiring | `parseIndex()` in `threenative-site/scripts/guides-plugin.ts:108` | Registers all 7 new pages into `Build`/`Ship`/`Reference` groups without orphan warnings | AC-1, AC-2, AC-3 |

## Decisions

- 2026-12-04 (planning): Author these guides in `threenative-engine/docs/guides/` rather than hardcoding static blog/docs duplicates in `threenative-site`, because `guides-plugin.ts` automatically emits SSR HTML, `.md` twins, `TechArticle` JSON-LD, sitemap entries, and `llms.txt` links from one source of truth.
- 2026-12-04 (planning): Document only project-scoped MCP host files wired by `packages/core/mcp/install.mjs` alongside standalone `npx -y threenative-asset-mcp` usage, avoiding machine-wide global overrides.

## Execution Phases

#### Phase 1: Agent IDE MCP Setup Guides (`claude-code`, `cursor`, `codex`, `gemini-cli`)

**Status:** VERIFIED LOCALLY
**Files:** `docs/guides/claude-code-mcp.md`, `docs/guides/cursor-mcp.md`, `docs/guides/codex-mcp.md`, `docs/guides/gemini-cli-mcp.md`, `docs/guides/README.md`
**Implementation:**
1. Create the 4 IDE MCP setup guides with `# Title`, concise summary paragraph, exact host config paths/formats from `packages/core/mcp/install.mjs`, standalone `threenative-asset-mcp` snippet, 6-server project `.mcp` layout from `packages/core/mcp/servers.mjs`, and verification prompt.
2. Register all 4 files under `docs/guides/README.md` (`## Start` or `## Build`) and run `pnpm check:docs` plus `check-doc-links.spec.ts` / `guide-drift.spec.ts`.
- [x] All 4 IDE MCP setup guides are indexed in `docs/guides/README.md` and pass engine doc link checks — proof: `pnpm check:docs && pnpm exec vitest run scripts/__tests__/check-doc-links.spec.ts scripts/__tests__/guide-drift.spec.ts` — covers AC-1.

#### Phase 2: Unity Import, Standalone Playtest, and `/docs/security/` Guides

**Status:** VERIFIED LOCALLY
**Files:** `docs/guides/unity-assets.md`, `docs/guides/standalone-playtest.md`, `docs/guides/security.md`, `docs/guides/README.md`
**Implementation:**
1. Author `docs/guides/unity-assets.md` (local `.unitypackage` → GLB workflow + headless Blender `4.5 LTS` prerequisite), `docs/guides/standalone-playtest.md` (plain Three.js + `npx @threenative/playtest init` + fail-closed checks), and `docs/guides/security.md` (6-server stdio boundaries, read-only vs. path-confined writes, subprocesses, API-key isolation).
2. Register all 3 files in `docs/guides/README.md` and run `pnpm check:docs` plus guide import/snippet/template tests.
- [x] Unity import, standalone playtest, plus security guides pass doc-link and guide validation specs — proof: `pnpm check:docs && pnpm exec vitest run scripts/__tests__/guide-imports.spec.ts scripts/__tests__/guide-snippets.spec.ts scripts/__tests__/guide-template-names.spec.ts` — covers AC-2.

#### Phase 3: Cross-Repo Site Build, Twin Serving, and Uniqueness Verification

**Status:** VERIFIED LOCALLY
**Files:** `../threenative-site/dist/client/*` (build verification only; zero edits to `threenative-site`)
**Implementation:**
1. Build `../threenative-site` against this local `../threenative-engine` checkout (`TN_ENGINE_ROOT=../threenative-engine pnpm run build`), confirming zero `TN_SITE_GUIDE_ORPHAN` console warnings and confirming every new guide produces a unique `<= 60`-char `<title>` (`docsTitle`) and `70–160`-char `<meta description>` (`docsDescription`).
2. Run `routes.spec.ts`, `seo.spec.ts`, and `llms.spec.ts` in `../threenative-site` to verify HTML prerendering, `.md` twins, sitemap inclusion, and `llms.txt` generation.
- [x] `../threenative-site` builds all 7 new `/docs/<slug>/` routes, `.md` twins, plus `llms.txt` entries cleanly — proof: `(cd ../threenative-site && TN_ENGINE_ROOT=../threenative-engine pnpm run build && pnpm exec vitest run __tests__/routes.spec.ts __tests__/seo.spec.ts __tests__/llms.spec.ts)` — covers AC-3.
