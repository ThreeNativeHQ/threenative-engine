---
prd_contract: v1
---

# PRD-994 — Cook identical standalone textures and sounds once

**Status:** NOT STARTED
**Priority:** P2 — Duplicate source paths can pay for separate encodes and packaged files.
**Complexity:** 3 (LOW) — 1–5 implementation files plus concurrent jobs. No risk override.
**Depends on:** None

## Context

In `packages/assets/src/compile.ts`, `groupModelSources` gives models a canonical job before workers start. Shared embedded images also reuse outputs. Standalone files retain their directory and basename in `compile-receipt.ts#outputNameFor`. A developer copying a sound into two levels should be able to keep both names.

## Solution

Extend the existing canonical queue to exact source bytes with identical effective processing. Reuse the source digest and the actual policy resolvers in `passes/texture.ts` and `passes/audio.ts`. Key on kind, input format, target, ordered passes and resolved settings, including normal-map inference, explicit overrides, resize rules and audio loop conditioning. Exclude unknown path-sensitive passes. Compare bytes on a digest match. Keep singleton costs bounded by grouping candidates by size first.

Pick a stable representative before scheduling. Keep per-path metadata and last-good behavior on errors. Reuse one output while any entry references it. Recompute affected groups on change, rename or deletion. Add a validated assets-level `deduplicateStandalone: false` bypass through the existing config path. Report logical and physical bytes separately with skipped jobs and bypass reason.

## Integration Ledger

`packages/create-threenative/src/build.ts` → `compileAssets` → manifest and native package → normal asset lookup. Preserve logical names, budgets and diagnostics. Physical totals count each output once.

## Execution Phases

#### Phase 1: Share only equivalent work
**Status:** NOT STARTED

- [ ] A cold build with two copies each of a PNG and WAV runs one encode per pair across worker counts. proof: `pnpm exec vitest run packages/assets/__tests__/compile.spec.ts` with pass counters and deterministic manifests.
- [ ] Different normal, codec, loop or custom pass policies stay separate. proof: `pnpm exec vitest run packages/assets/__tests__/compile.spec.ts packages/assets/__tests__/audio-pass.spec.ts packages/assets/__tests__/texture-pass.spec.ts` with identical inputs under different names.
- [ ] Editing or removing the representative leaves each surviving alias readable, including a failed recook. proof: `pnpm exec vitest run packages/assets/__tests__/watch.spec.ts`.

#### Phase 2: Ship the shared files
**Status:** NOT STARTED

- [ ] Native packaging stores one payload per pair accessible by both names. proof: `pnpm exec vitest run packages/assets/__tests__/native-package.spec.ts` inspecting actual package entries.

## Acceptance Criteria

- [ ] AC-1 [local] A normal web build loads both names with the same bytes as bypass and saves exactly one encoded payload per pair. proof: `pnpm exec vitest run packages/create-threenative/__tests__/build-assets.spec.ts` comparing emitted files and manifest URLs.
- [ ] AC-2 [local] A unique-only project incurs no additional whole-file read for grouping. proof: `pnpm exec vitest run packages/assets/__tests__/compile.spec.ts` with source read counts against bypass.

## Non-Goals

Exclude perceptual matching, source deletion, models and changes to codec quality.
