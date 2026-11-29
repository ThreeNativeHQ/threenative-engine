---
prd_contract: v1
---

# PRD-932 — Bring your own models, clips and textures: swap the kit character, check imports, carry the licence

**Status:** DONE — 2026-11-28
**Priority:** P1 — owner ask, 2026-11-28: "users should be able to upload custom animations, textures, 3d models etc."
**Complexity:** 5 (MEDIUM) — one agent recipe, an inspect check, two health defaults, a manifest field
**Owner:** João
**Related:** asset MCP PRD-931 writes the `<file>.license.json` sidecar that Phase 3 reads, and the user-clip
retarget donor.

## Context

The owner, 2026-11-28: users bring their own models, clips and textures, and get pointed to free sources so
they do not spend credits. Scan results (2026-11-28, read-only):

- ✅ GLB/glTF, PNG/JPG/WebP (auto KTX2, `packages/assets/src/passes/texture.ts:30,111`) and WAV/OGG load on
  web and on the native host. FBX/OBJ/DAE/.blend convert through Blender at build time
  (`packages/assets/src/passes/blender-import.ts`).
- ❌ **No character-swap recipe.** `refs/kit-starter.md:7` says only "swap the rig and edit `CLIPS`". Kits
  hard-code bone names and heights (`templates/action-rpg/src/conventions.ts:5,28`: `hand_r`, 1.545 m head joint).
- ❌ **No import check on by default.** `inspect` guesses units and reads `minY`, bones and clips
  (`packages/create-threenative/src/inspect.ts:24-75`). The build checks scale, grounding and skeleton nowhere.
  `maxTriangles` is opt-in (`packages/assets/src/compile-types.ts:42`). This breaks "one metre is one metre" and
  "feet meet the floor" for every imported model.
- ❌ **Licence is not tracked by machine.** `CREDITS.md` is hand-written. Textures and audio always report
  "unknown" (`packages/assets/src/health.ts:74-77,329-331`). No manifest field says user-supplied, CC0,
  AI-generated or procedural.
- ⚠️ Free-source guidance exists (`refs/finding-assets.md:25-49`, `refs/kit-router.md:9`) but covers only
  fetched assets. It has no section for "I have this model", no Mixamo note and no CC-BY attribution rule.
- Out of scope here: EXR, VRM, USD, BVH. Add each when a user asks for it.

Paths: `refs/` = `packages/create-threenative/agent-docs/references/`, `templates/` = `packages/create-threenative/templates/`.

## Decisions

- Restricted licences (NC, ND, editorial) refuse by default with a named override (owner, 2026-11-28). The
  engine reads the result from the asset MCP sidecar and reports it. It does not fetch.
- Import checks follow the convention rule: on by default, a named override, an honest report.

## Execution Phases

#### Phase 1: Swap the kit character for your own
**Status:** DONE
**Files:** `packages/create-threenative/src/inspect.ts`, `refs/finding-assets.md`, `refs/rigging-characters.md`,
`refs/kit-starter.md`, a playtest scenario in `templates/starter/`.
- [x] `threenative inspect <model> --against <kit model>` lists the bones, clips and head height that the kit code needs and the user model lacks, and maps `mixamorig:` names. Red test first: a Mixamo-boned fixture reports "ok" today. proof: `pnpm exec vitest run packages/create-threenative/__tests__/inspect.spec.ts` — 20 passed, including the red/green Mixamo comparison.
- [x] `refs/finding-assets.md` gains "Bring your own asset": the free sources per kind (Poly Haven, ambientCG, Quaternius, KayKit, Kenney, Mixamo with its licence note), the swap recipe, retarget through the asset MCP, and CC-BY attribution. A starter scenario swaps in a Mixamo-boned fixture and walks. proof: `pnpm check:docs` plus `node packages/playtest/dist/runner/cli.js templates/starter/playtests/custom-character.playtest.json --browser-recipe webgpu` — docs and WebGPU passed (NVIDIA Turing). The generated CC0 fixture walked 1.039 m in `Walk_Loop` with 0 m measured clearance and no diagnostics. Ran from the scaffold against its Vite preview.

Generate the replacement with `node scripts/fixtures/prd932-mixamo-mannequin.mjs <scaffold>/assets/mannequin.glb`.
Build the scaffold, then run its `playtests/custom-character.playtest.json` against the built app with `--browser-recipe webgpu`.

#### Phase 2: Import checks on by default
**Status:** DONE
**Files:** `packages/assets/src/health.ts`, `packages/assets/src/compile-types.ts`, `packages/create-threenative/conventions.json`.
- [x] The build fails a model that reads as centimetres or sits below its own floor, naming the file and the fix (`normaliseToMetres`, `GroundSnap`). Override: `assets.health.allow: ["scale" | "grounding"]`, reported in the build output. proof: `pnpm exec vitest run packages/assets/__tests__/health.spec.ts` — 19 passed, including scaled and sunken fixtures, named allowances, overlapping overrides and the mannequin’s posed bounds.
- [x] `maxTriangles` has a default per target (web, desktop, Android) taken from the kit budgets, overridable per glob. proof: `pnpm exec vitest run packages/assets/__tests__/budget.spec.ts` — 28 passed, including per-target ceilings and a scoped Android override.

#### Phase 3: The licence travels through the build
**Status:** DONE
**Files:** `packages/assets/src/health.ts`, `packages/assets/src/compile-receipt.ts`, `packages/assets/src/report.ts`.
- [x] The compile reads `<file>.license.json` (asset MCP PRD-931) or the glTF `asset.copyright`. Each manifest entry carries `license` and `origin` (`user`, `cc0`, `cc-by`, `ai-generated`, `procedural`, `marketplace`, `unknown`). Textures and audio read the sidecar too. proof: `pnpm exec vitest run packages/assets/__tests__/health.spec.ts` — 19 passed, including all three formats, glTF fallback and malformed-sidecar rejection.
- [x] The build writes `CREDITS.md` from the manifest. A release build fails on an NC or ND asset without the override, and warns on `unknown`. proof: `pnpm exec vitest run packages/assets/__tests__/compile.spec.ts` — 84 passed, including NC, ND and editorial refusal, explicit allowance, unknown warnings, cache refresh, live credit links and preservation of authored credits during a cook.

## Shared contract

Phase 3 exercised the PRD-931 v1 sidecar format through generated fixtures, including its marketplace origin.
