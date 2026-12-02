# PRD-955 — Narva City Asset Library

**Status:** PARTIAL
**Complexity:** 5, medium. The existing Cloudflare seeder handles publication without API or schema changes.

The three Narva visual references specify a realistic, reusable Baltic city kit. The sample assembles original scenery on a fictional grid.

### Phase 1 — Editable modular assets

- [x] Index the reference asset families with dimension, state, season and finish controls and exact bake calls. proof: `pnpm exec vitest run packages/procedural-environment/__tests__/narva.spec.ts`; 4 Narva tests passed, including catalog controls, finish parity and custom road/bridge/ramp sockets.
- [ ] Verify the reference silhouettes and materials in the Asset Library viewer. proof: independent paired headed screenshot review against the attached reference sheets, with evidence in the PR. The first two iterations improved the geometry, surfaces and composition. The latest panel-detail pass is under review.

### Phase 2 — Shared access

- [x] Validate the selected GLBs and the asset catalog seeder. proof: `pnpm tsx scripts/seed-cf-procedural-catalog.ts --dry-run --only narva` and `pnpm exec vitest run scripts/__tests__/seed-cf-procedural-catalog.spec.ts`. Passed for 76 models and 76 previews. The combined focused run passed all 15 tests.
- [ ] Publish the Narva GLBs and verify browse, preview and download from the live Cloudflare catalog. proof: anonymous catalog slug and file hash agreement, plus Asset Library preview.

## Blocked on

None.

## Decisions

- Use a 40 m grid for the civic district. Bridges and roads share carriageway width and face-to-face sockets, with a separate grade-to-deck ramp.
- Reuse the engine's weathered PBR scan workflow, vegetation and animated VFX. Keep the static city GLBs editable through the procedural source.
