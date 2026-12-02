# PRD-955 — Narva City Asset Library

**Status:** PARTIAL — AAA visual revamp
**Complexity:** 5, medium. The existing Cloudflare seeder handles publication without API or schema changes.

The three Narva visual references specify a realistic, reusable Baltic city kit. The sample assembles original scenery on a fictional grid.

### Phase 1 — Editable modular assets

- [x] Index the reference asset families with dimension, state, season and finish controls and exact bake calls. proof: `pnpm exec vitest run packages/procedural-environment/__tests__/narva.spec.ts`; 6 Narva tests passed, including controls, material overrides, tower roof UV density, district placements and custom road/bridge/ramp sockets.
- [x] Verify the reference silhouettes and materials in the Asset Library viewer. proof: headed captures on NVIDIA Turing and independent paired review found improvement in the apartments, fortress keep and district. The keep and district passed their reference-inspired stand-alone and assembly checks. The atlas covers all 76 assets. Individual hero-scale review of the full catalog remains unverified.

### Phase 2 — Shared access

- [x] Validate the selected GLBs and the asset catalog seeder. proof: `pnpm tsx scripts/seed-cf-procedural-catalog.ts --dry-run --only narva` and `pnpm exec vitest run scripts/__tests__/seed-cf-procedural-catalog.spec.ts`. Passed for 76 models and 76 previews. Khronos glTF Validator found zero errors. The combined focused run passed all 17 tests.
- [x] Publish the Narva GLBs and verify browse, preview and download from the live Cloudflare catalog. proof: all 76 live GLBs and 76 JPEGs matched the final local files by SHA-256. The headed Asset Library loaded the shared district and displayed the bake call. The public district attachment matched the assembly guide.

## Acceptance criteria

- [x] The city editor can snap compatible road, ramp and bridge modules on a 40 m grid, rebake materials without moving connectors and reuse the district as editable child groups. proof: the Narva integration tests and Asset Library viewer passed.
- [x] The shared catalog exposes all 76 GLBs, their previews and the attached district guide. proof: anonymous downloads matched SHA-256 for all files.

## Blocked on

None.

## Decisions

- Use a 40 m grid for the civic district. Bridges and roads share carriageway width and face-to-face sockets, with a separate grade-to-deck ramp.
- Reuse the engine's weathered PBR scan workflow, vegetation and animated VFX. Keep the static city GLBs editable through the procedural source.

### Phase 3 — Reference-quality revamp

- [ ] Replace the smooth oval sandbags with visibly weighted cloth sacks, seams and MCP-sourced PBR fabric. proof: matched close-up exported captures and fresh Gauntlet critic against the supplied reference and user screenshot.
- [ ] Improve every remaining weak asset family against all three references. proof: per-family close-up and assembled views judged by fresh critics under .gauntlet/charter.md.
- [ ] Integrate the improved kit and republish verified models and thumbnails. proof: whole-artifact PASS, focused tests, validated GLBs, live catalog and downloaded hash agreement.

## Reopened scope

The user requested an AAA Gauntlet revamp on 2026-12-02 and identified the sandbag geometry as unacceptable in /tmp/codex-clipboard-NYnkM0.png. Earlier checked delivery evidence is retained. The whole-kit AAA target remains open. Existing models from the ThreeNative Asset MCP and custom retexturing are explicitly authorized.

## Current Gauntlet checks

- Baseline full-family critic: FAIL against all three references; all 76 assets remain in the review inventory.
- Sandbags round 2: IMPROVEMENT in four matched views, but FAIL for rigid bodies, weak folds/contact compression and stretched side weave. Export: 41,850 triangles, glTF zero errors; tangent warning retained.
- Architecture round 1: FAIL for shallow facade construction; round 2 deeper openings candidate has 12 passing related tests and passing typecheck, visual verdict pending.
- Ground round 2: scanned mud/leaves and irregular seasonal patches; 10 related tests and typecheck passed, reference-quality judgment pending.
- Coordinated procedural package build and publint passed on the round-2 source. No revamp candidates have been published.

### Integrated candidate checkpoint

- Architecture round 3: IMPROVEMENT but FAIL for generic material wear; round 4 changes localized weathering and MCP wall scans, with 20 related tests passing and typecheck passing. Visual review pending.
- Ground round 3: IMPROVEMENT but FAIL for orderly ice tokens; round 4 uses unequal fractured sheets. Ten related tests and typecheck passed; visual review pending.
- Apartments round 1: intact NEUTRAL, damaged/ruined IMPROVEMENT, overall FAIL for clean repeated cutaway geometry. Further structural revision remains open.
- Vehicle round 1: IMPROVEMENT but FAIL for wood-like striped metal. New CC0 metal maps fix the source choice; detailed CC-BY car/van donors replace road-vehicle placeholders. Thirteen related donor/override tests and typecheck passed; rendered donor judgment pending.
- Donor slots are advertised as paint across scanned, solid and custom finishes. These new, unreleased draft models replace the legacy procedural slot sets; unsupported overrides continue to throw, and geometry stays fixed across finish overrides.
- Coordinated wave 7 procedural build and publint passed. Whole-kit integration and publication remain open.

- Wave 7 exhaustive offloaded export verification finished: 76/76 models, zero GLB errors; exact stock/solid geometry and anchor agreement. Five warning classes retained (tangent generation, unused object, empty node, NPOT images, degenerate triangles). This snapshot precedes the later industrial and sandbag geometry revisions. Combined integration suite: 47 tests passed; image budget and package contents passed.
- Fresh vehicle round 3 verdict: utility van PASS, car FAIL (surface definition), tracked vehicle FAIL (mechanical construction). Full-kit AAA acceptance stays open.
