# PRD-1055 — NVIDIA SimReady props in the shared asset library

**Status:** PARTIAL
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

## Phases

#### Phase 1: Pipeline and 50-model pilot
- [x] `scripts/simready/` builds a valid GLB and preview per package. proof: 50/50 built, 53.5 MB, 0 failed.
- [ ] The 50 models are live, searchable and credited, and one loads in the engine. proof:

#### Phase 2: The remaining models
- [ ] Every selected package is live or listed with its failure. proof:
- [ ] No earlier catalog row changed. proof:

## Out of scope

- Physics, joints and MDL materials.
- The 459 packages that are in NVIDIA's index and not on Horrd's page.
