# PRD-1055 — NVIDIA SimReady props in the shared asset library

**Status:** DONE (2026-12-31)
**Priority:** P2
Owner request, 2026-12-30: "see if we can bring all of these to our asset library" (the 2,287 NVIDIA models that
horrd.com/nvidia lists), with their descriptive metadata. The owner chose: 50 models first, check, then the rest.

## Decisions

- **License:** CC BY 4.0. All 2,287 packages carry the same `.metadata/LICENSE.txt` (one hash, checked 2026-12-30).
  Each row stores that text, a credit line with the changes, and the pinned source URL. The GLB carries the credit too.
- **Source:** NVIDIA, not Horrd. Files come from `huggingface.co/datasets/nvidia/simready-assets` at a pinned
  revision. Captions, tags, colors, materials and settings come from the SimReady Central search API.
- **Trademarks:** CC BY grants none. A prop whose metadata names NVIDIA stays out.
- **Budget:** textures at most 1024 px WebP. Meshes above 50,000 triangles are simplified, with at most 0.2 % error.
- **Cook version:** Studio accepts entries of its own pipeline version only. The seeder cooks with the
  `@threenative/assets` that the Studio checkout installs.
- **Metadata:** the catalog has no metadata columns. The prompt carries category, size, triangles, materials,
  colors, setting and condition. The tags carry the search words that the prompt lacks.
- **One cook key:** the seeder stores only the first cooked entry, the key a project without Basis textures of its
  own reads. A project that ships its own Basis textures cooks the SimReady model once on first use; backfilling
  that key is a follow-up.
- **Glass:** NVIDIA keeps glass in its `OmniGlass` MDL shader and leaves `UsdPreviewSurface` opacity at 1, so the
  first converter exported those models with solid white glass. `scripts/simready/convert.py` now reads the USD
  materials (`OmniGlass`, the `visually_transparent` attribute, or NVIDIA's `m_trans__*` material name) and sets
  their Principled Alpha to 0.3 (BLEND).
  `--upload` refuses a GLB whose `m_trans__*` material is opaque; every stored row records the converter's
  SHA-256 and a stored result from an earlier converter whose glass is opaque is rebuilt, not uploaded. Rows this
  run already published with solid glass are rebuilt and re-seeded under the same slug (`--replace`): the gateway
  stores the new files first and swaps the row in one transaction, so the old row retires after the new one is
  written.

## Phases

#### Phase 1: Pipeline and 50-model pilot
- [x] `scripts/simready/` builds a valid GLB and preview per package. proof: 50/50 built, 53.5 MB, 0 failed.
- [x] The 50 models are live, searchable and credited, and one loads in the engine. proof: 50/50 `simready-*` slugs
  in gateway `catalog.json`; 5 checked end to end (`GET /api/assets/public/<id>` sha256 equals `contentHash`,
  `/preview` 200 `image/png`, `/members/0` is the CC BY 4.0 text, `/members/1` names NVIDIA, CC BY 4.0 and the pinned
  source); 7 searches return the model first (`automotive grille` → `simready-bodypart-grille-e01`, `chicken egg` →
  `simready-food-egg-chicken-b07`, `brake rotor` → `simready-brakesystem-rotor-b01`, `digital multimeter` →
  `simready-testingtool-multimeter-a01`, `stovetop kettle` → `simready-kitchenware-kettle-d01`, `candle chamberstick`
  → `simready-decor-candle-m01`, `engine valve lifter` → `simready-enginecomponent-valve-lifter-a01`); the live
  `simready-bodypart-grille-e01` GLB drew as a 6-view turntable in the Asset Library viewer, looked at:
  `evidence/viewer-sheet.png`.

#### Phase 2: The remaining models
- [x] Every selected package is live or listed with its failure. proof: 2,283 of the 2,284 selectable packages
  (`packages.json` 2,287 minus the 3 branded `dishware_mug_a02`, `dishware_mug_b01`, `primitives_cube_nvidia_a01`)
  are live `simready-*` rows (`tools/sweep.mts` 2026-12-31 08:44 UTC: live 2,283, built not live 0, missing 1);
  the one failure is `suspension_coilover_rear_b01` (`simready-suspension-coilover-rear-b01`): Blender's glTF
  export hangs on its two-tile UDIM texture set (`Splitting UDIM tiles into different primitives/materials`, killed
  at the 180 s limit; reproduced by hand: still running at 200 s, exit 124). Contact sheets of all previews 000–2199
  looked at: no blank, black or untextured model. Live glass: 210 glass packages all live, 209 with the local GLB
  hash equal to `contentHash` and BLEND > 0, the one without a local GLB (`simready-warehouse-cardboardbox-sealed-d05`)
  fetched from the gateway with `m_trans__plastic__cardboardBox_d05:BLEND`; `tools/verify-glass.mjs`: 2,134 live
  rows with a local GLB, 0 hash mismatches, 0 opaque `m_trans__*`.
- [x] No earlier catalog row changed. proof: `tools/catalog-diff.mjs catalog-before.json` at 2026-12-31 08:44 UTC:
  before 13,791 rows, 13,791 still identical in id, contentHash, prompt, tags and license; 0 missing, 0 changed;
  added non-SimReady rows 0; new rows 2,283, all `simready-*`, 2,423,533,352 bytes.

## Out of scope

- Physics, joints and MDL materials.
- The 459 packages that are in NVIDIA's index and not on Horrd's page.
