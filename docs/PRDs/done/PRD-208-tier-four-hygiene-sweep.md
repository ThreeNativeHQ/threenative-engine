---
prd_contract: v1
---

# PRD-208 — Tier-4 hygiene sweep

**Status:** DONE

**Priority:** P3 — Open boxes delete zero-caller aliases behind pasted caller censuses; low-impact hygiene.
**Complexity:** +3 for 10+ files, but every item is deletion/comment/single-sourcing with
no behaviour change except DebugOverlay = **5 → MEDIUM mode** (mechanically wide, risk
low).

## Context

Scan Tier 4: items explicitly marked "fold into neighbouring work" that have no neighbour
in this batch. Grouped here so they stop rotting in the audit file. Every deletion needs
a pasted zero-caller census before it lands.

## Work items

**Dead/speculative API — delete with zero-caller proof:**

- [x] `AudioBus.reparent()` alias, zero callers (`core/src/audio.ts`). — deleted; zero-caller grep across `packages/`, `examples/`, `scripts/`, `docs/`, synced `packages/core/capabilities.json`, and documented in `CHANGELOG.md` (`### Breaking`).
- [x] `export type ProjectionCamera = Camera`, unreferenced (`core/src/renderProjection.ts`). — deleted; zero-caller grep across repository.

**Drift-risk constants — single-source:**

- [x] Gesture event list written twice (`core/src/audio.ts`) → one list (`GESTURE_EVENTS`).
- [x] Assets layout constants mirrored in `assets/watch.ts` vs `compile-rows.ts`;
      `messageOf` ×4 (`health.ts`, `pass-chain.ts`, `watch.ts`, `passes/model-textures.ts`) → reuses `DEFAULT_SOURCE` (`compile-rows.ts`) and `messageOf` (`compile-types.ts`).

**Tribal knowledge — name it or kill it:**

- [x] `["ma"+"terial"]` split-string idiom (`core/src/assets.ts`; `renderer.ts` sites already gone) → named `MATERIAL_PROPERTY_KEY` with rationale comment.
- [x] Stale "Extracted verbatim from runner.ts (PRD-182)" anchors → remaining 2 anchors in `packages/playtest/src/runner/runner-support.ts` removed (`0` remaining in `packages/`).

**Scripts:**

- [x] `isRecord` (13 copies) and duplicated `freePort` (2 copies) in `scripts/` → consolidated into `scripts/lib/utils.ts` and `scripts/lib/dev-server.ts` with unit tests (`utils.spec.ts`, `dev-server.spec.ts`).
- [x] `verify-golden-path.ts` MCP JSON-RPC client → already uses `scripts/lib/mcp-client.ts`.

**UI / navigation glue:**

- [x] `DebugOverlay` polls at 10 Hz even closed (`packages/ui/src/DebugOverlay.tsx`) → already guards polling on `open`; verified by `packages/ui/__tests__/overlay.spec.tsx` (`12/12` passed).
- [x] `finitePositive` ×3, `toNavigationVector` ×2 within the navigation subpath → consolidated into internal `packages/physics/src/navigation/shared.ts`.

## Integration Ledger

| # | Changed thing | Live caller | Replaces | Negative control |
| --- | --- | --- | --- | --- |
| 1 | Deleted dead API | — must show zero callers pre-delete | the dead symbols themselves | census grep pasted empty; suite green |
| 2 | Single-sourced constants/lists | both former copy sites | second literals | diverge one site → typecheck/test red |
| 3 | Named material-key helper | the 3 idiom sites | inline split-strings | grep: zero remaining split-string forms |
| 4 | Truthful anchors | future agents reading comments | 13 stale markers | spot-check each anchor against git history of the code under it |
| 5 | Hidden-overlay polling fix | DebugOverlay lifecycle | always-on interval | closed overlay → tick counter static (test red on revert) |

## Execution Phases

### Phase 1 — Deletions and constants (core + assets)

**Files (7):** `audio.ts`, `renderProjection.ts`, `capabilities.json`, `CHANGELOG.md`, `watch.ts`, `health.ts`, `pass-chain.ts`, `passes/model-textures.ts`.

- [x] Zero-caller aliases deleted (`AudioBus.reparent`, `ProjectionCamera`) and core/assets constants & `messageOf` single-sourced. proof: `pnpm exec vitest run packages/core/__tests__/audio.spec.ts packages/core/__tests__/render-projection-pipeline.spec.ts packages/assets/__tests__/` (`75/76` passed, `1` skipped) + `pnpm api:surface:check` + `pnpm capabilities:check` (exit 0).

### Phase 2 — Idioms, anchors and scripts

**Files:** `packages/core/src/assets.ts`, `packages/playtest/src/runner/runner-support.ts`, `scripts/lib/utils.ts`, `scripts/lib/dev-server.ts`, 13 script callers, `scripts/__tests__/{dev-server,utils}.spec.ts`.

- [x] Named `MATERIAL_PROPERTY_KEY`, removed remaining stale PRD-182 anchors, and consolidated `isRecord` / `freePort` in `scripts/lib/`. proof: `pnpm exec vitest run packages/core/__tests__/assets.spec.ts packages/core/__tests__/constraints.spec.ts scripts/__tests__/dev-server.spec.ts scripts/__tests__/utils.spec.ts scripts/__tests__/sealed-contract.spec.ts scripts/__tests__/sealed-proof-tokens.spec.ts scripts/__tests__/capability-recall.spec.ts scripts/__tests__/realism-effects-conformance.spec.ts` (all passed, 0 failed) + `pnpm budgets` (exit 0).

### Phase 3 — UI polling and navigation glue

**Files:** `packages/physics/src/navigation/{shared,NavigationAgent3D,NavigationObstacle3D,NavigationRegion3D}.ts`, `packages/ui/__tests__/overlay.spec.tsx`.

- [x] Consolidated navigation `finitePositive` and `toNavigationVector` into internal `shared.ts` and confirmed `DebugOverlay` zero-poll behavior while closed. proof: `pnpm exec vitest run packages/physics/__tests__/navigation.spec.ts packages/ui/__tests__/overlay.spec.tsx` (all passed, 0 failed).

## Verification

Record `docs/verification/prd-208-hygiene-sweep-<date>.md`.

1. Zero-caller censuses for every deleted symbol, pasted.
2. Duplication greps return single hits after each consolidation.
3. Overlay tick-count test red on revert.
4. Full `pnpm typecheck && pnpm lint && pnpm test && pnpm budgets` green; no visual
   change expected — if any template renders differently, stop and investigate.

## Acceptance Criteria

- [x] Nothing deleted had a caller; nothing single-sourced has a twin. proof: repo-wide grep for `.reparent(`, `ProjectionCamera`, `function isRecord` (`scripts/`), `function freePort`, `DEFAULT_SOURCE =`, `function messageOf` (`packages/assets/src/`), `function finitePositive`/`toNavigationVector` (`packages/physics/src/navigation/`) returns 0 callers / 1 definition each.
- [x] No stale extraction anchor remains unverified. proof: `grep -rn "Extracted verbatim from runner" packages/` returns 0 hits.
- [x] A hidden DebugOverlay performs zero polls. proof: `pnpm exec vitest run packages/ui/__tests__/overlay.spec.tsx` (`12/12` passed, including `reads no snapshot while the panel is closed`).
- [x] LOC strictly decreases; no new public API added anywhere in this PRD. proof: net `-46` lines across `packages/`, `scripts/`, and `CHANGELOG.md` vs `origin/develop`; `pnpm api:surface:check` (`18 published packages, 946 symbols`, exit 0), `pnpm lint` (`8358 files`, 0 errors), `pnpm budgets` (exit 0), `tsc --noEmit -p tsconfig.json` (0 errors).
