---
prd_contract: v1
---

# PRD-932 — Bring your own models, clips and textures: swap the kit character, check imports, carry the licence

**Status:** RETIRED 2026-12-11 by owner decision. This PRD claims no implementation. All six boxes were open at retirement. See Decisions.
**Priority:** P1 — owner ask, 2026-11-28: "users should be able to upload custom animations, textures, 3d models etc."
**Complexity:** 5 (MEDIUM) — one agent recipe, an inspect check, two health defaults, a manifest field
**Owner:** João
**Related:** asset MCP PRD-931 writes the `<file>.license.json` sidecar proposed for Phase 3, and the user-clip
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

- On 2026-12-11 João retired this engine PRD because the original request was drag-and-drop uploads
  in Live Studio. Its Project Library and Project Files panel already accept dropped files.
- This decision cancels the six proposed engine tasks covering character swaps, import checks and
  licensing. None is recorded as complete.
