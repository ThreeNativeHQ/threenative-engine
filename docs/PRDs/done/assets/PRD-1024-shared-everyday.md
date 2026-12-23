# PRD-1024 — Everyday props and structures in the shared 3D library

Status: Done
## Context
The public catalog already credits maxliebscher on 469 models (263 animaJS, 164 WeedsJS, 39 GeoloJS, three AllWeatherJS). PRD-1021 uses WateryJS river currents. PRD-317 discusses the cliff generator. KonstruktJS includes Split Rail Fence joinery. Avoid duplicate imports. Keep runtime shaders and vegetation outside this bake.

## Acceptance criteria
- [x] A city builder and a garden game can find and load self-contained, attributed models with previews. Existing slugs stay untouched. proof: live catalog comparison and download checks in Phase 2.

## Execution phases
#### Phase 1 — Reproduce the donor bakes
- [x] Bake and inspect the missing models. proof: 207 AlltagJS props, 92 KonstruktJS structures and seven Fachwerk3D houses passed GLB and preview checks. Two live vegetation variants excluded. Matched all 263 existing animaJS IDs against 315 upstream. The WeedsJS taxonomy matched all 164 existing IDs. Seven missing reef animals passed visual review and 15 plant, moss and lichen entries remain outside scope. All 52 additional GLBs played one two-second clip with finite changing bounds at eight timestamps. Visual judge passed the animal sheets and rated the four reframed static models IMPROVEMENT. The 16 seed and preview tests passed. Credits in THIRD_PARTY_NOTICES.md.

To reproduce, clone the five upstream projects under one directory using the exact names and commits in `scripts/bake-liebscher.mjs`. Build the procedural environment package and run `pnpm tsx scripts/bake-liebscher.mjs <parent> <new-directory>`. The optional last argument selects one repository. Inspect the GLBs, PNG previews and metadata before using the Studio model compiler and the public seeder. The static exports preserve the selected pose only. Animal clips sample in-place motion at 24 Hz without a seamless loop guarantee.

#### Phase 2 — Publish new slugs
- [x] Check collisions, upload and verify. proof: the gateway catalog grew from 13,401 to 13,766 rows. All 365 new IDs and hashes matched with MIT attribution and previews. All 13,401 prior rows compared equal. Seven GLBs and their previews downloaded byte-identically, including all four reframed examples. PR #988 includes all contact sheets.
