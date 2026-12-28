# PRD — SeedThree procedural plants for the library

**Status:** BLOCKED — implementation complete, publication pending approval
**Priority:** P2 — 40 editable SeedThree species add distinct trees, palms, shrubs, Joshua trees and cacti to the procedural library without replacing incumbent Arbor/forest-kit recipes
**Complexity:** 5, medium. One donor collection, one Asset Library kind, one shared-library bundle awaiting publication approval.

The pinned [SeedThree](https://github.com/SkyeShark/SeedThree) donor (`da12dcc8432317151e00285afe4dbd94620bd271`, MIT Copyright (c) 2026 SkyeShark) contributes 40 textured species across Weber–Penn trees/conifers, dichotomous L-systems, palms/fronds, Joshua trees and the saguaro cactus. This PRD lands them as a bake-first collection in `@threenative/procedural-environment` and the existing Asset Library, preserving current APIs and keeping generators out of game runtime bundles. Provenance, asset sources, withheld assets and integration changes are in `packages/procedural-environment/LICENSES/seedthree.md`.

## Non-goals

- A new renderer, runtime generator, editor, scene format, alternate store, DSL, feature flag or package.
- Donor browser-only TSL wind, renderer-baked far impostors, horizon forest scatter, engine-pack export and audio beds. These are documented boundaries; exported GLBs carry no `_wind` attribute or impostor.
- Publishing asset binaries to npm or the Cloudflare shared library during implementation. Asset binaries stay out of git and npm; publication is blocked below pending approval.

## Phases

### Phase 1 — Donor closure, real assets and baked export

- [x] Vendor the MIT donor closure under `vendor/seedthree/` with headless Node adapters (sharp/DataTexture texture loading, file fruit/bloom GLB parsing, cactus `DataTexture` export, FileReader polyfill, normal-scale preservation) and expose 40 species with stable material slots and donor controls. proof: `pnpm exec vitest run --root . packages/procedural-environment/__tests__/seedthree.spec.ts` — 14 passed, including metadata/slots/controls/plans and tightly packed fruit/bloom model accessor geometry; `pnpm --filter @threenative/procedural-environment build` + `publint --strict` passed. Independent review caught an accessor-stride defect that corrupted fruit/bloom meshes; fixed with synthetic and real date-palm bunch bounds regressions, donor `SEEDTHREE_snow` extension stripped, and shader-only controls rejected explicitly.
- [x] Prepare the compressed donor asset bundle/manifest and withhold only the two AI-generated fruit meshes with unresolved rights (`fruits/apple.glb`, `fruits/cherry_pair.glb`), keeping apple/cherry bark and foliage and warning when fruit is skipped. proof: `scripts/prepare-seedthree-assets.ts` wrote 304 files, donor 414.5 MB → 14.7 MB packed / 14.5 MB gzipped; manifest and withheld tests passed in `seedthree.spec.ts`.
- [x] Prove deterministic seeded bakes, distinct controls/LODs, material-slot overrides in the exported GLB and GLTFLoader reload, GLB validator zero errors, Asset Library catalog/bake routing, and fail-closed invalid input. proof: `seedthree.spec.ts` 14 passed plus representative real-asset tests (whiteOak, joshuaTree, saguaro, datePalm, apple, pomegranate) with zero Khronos validator errors.

### Phase 2 — Library, docs and rendered evidence

- [x] Expose the collection through the existing procedural package and Asset Library: `seedThreeSpecies`, `seedThreeElements`, `seedThreeControls`, `seedThreeMaterialSlots`, `seedThreeCatalogControls`, kind `seedthree` with grouped Shape/Plant/Materials/LOD controls, material aliases, exact bake calls, Docs material slots and withheld labels. proof: Asset Library source integration test in `seedthree.spec.ts`; `pnpm check:docs` passed (4621 links across 1948 Markdown files).
- [x] Document package API/bake calls, controls, slots, provenance, withheld scope, asset sources and pending publication in README and `LICENSES/seedthree.md`/`seedthree-assets.json`, and regenerate the capability manifest so the new exports are discoverable. proof: `seedthree.spec.ts` provenance/docs test; `pnpm capabilities:sync` and capability search returned `bakeSeedThree`, `seedThreeSpecies`, `seedThreeControls`, `seedThreeMaterialSlots`, `seedThreeElements`; final `pnpm capabilities:check` fresh; bakeSeedThree/seedThreeControls/seedThreeElements/seedThreeMaterialSlots/seedThreeSpecies now carry `@constraint` rows (prepared assets/publication, slots, withheld fruit, shader-only control rejection, LODs, scope boundaries). Capability-search evidence captured before the constraint pass is archived as `evidence/capability-search-before-constraints.json` with `evidence/capability-search-note.md`.
- [x] Render real previews of representative species and a material override through the shared consumer and verify material overrides survive reload. proof: `evidence/previews/` holds 8 recaptured PNGs after the geometry fix (whiteOak, whiteOak override with barkColor #c8281e / leafColor #b8ff62 / leafRoughness 0.85 / bark normalStrength 0.65, englishOak, joshuaTree, saguaro, datePalm, pawpaw fruit On, pomegranate fruit On), `previews.json` reload metadata/hashes with relative `glb/` paths, the 8 frozen GLBs under `evidence/previews/glb/`, and the reproducible `evidence/previews/capture-preview.ts`; headless Chromium SwiftShader + three GLTFLoader decoded 512/1024 px WebP maps, palette colors applied, normalScale 0.65, alphaTest 0.4, double-sided leaves, override frame differs from stock, and fruit/bloom geometry renders with intact shapes (date-palm bunches, saguaro column, Joshua panicles). The shared GPU capture lock was not taken or disturbed.

### Phase 3 — Coverage and release gates

- [x] Bake all 40 species at LOD0 against the real prepared donor assets with zero failures, and verify distinct generator families (Weber–Penn, dichotomous/Joshua, palm/fronds, cactus) and layered Joshua/saguaro materials. proof: archived `evidence/all-species-lod0-bake.ts` and `evidence/all-species-lod0-summary.json` — 40/40 ok, 0 fail, 2 withheld-fruit warnings (apple/cherry), 2,442,613 triangles, no `SEEDTHREE_snow` extension and no wind attribute in any GLB; real-asset tests in `seedthree.spec.ts` passed.
- [x] Run related existing procedural-environment regression tests, typecheck, Biome check, package build/publint, quality and documentation/capability checks without weakening existing assertions. proof: related suite — 117 passed; package typecheck passed; Biome check exit 0 on changed files; package build + `publint --strict` passed; `pnpm quality` exit 0; `pnpm check:docs` passed; `pnpm capabilities:check` fresh.

### Phase 4 — Foliage depth repair (owner, 2026-12-27: leaves look flat, as if GI and shadow are missing)

Causes, all in the exported asset: (1) leaf cards carry outward crown normals, but the `doubleSided` glTF material turned them round on back faces, so those leaves shaded as if they faced the inside of the crown. (2) Nothing in the GLB darkened the ambient light inside a crown. (3) A crown normal on the far side points away from the eye, where a renderer gives full edge reflection, so those leaves went white.

- [x] Export every leaf-card species single-sided, with both windings over shared vertices and one outward normal (palm leaflets are flat blades and stay double-sided), bake the crown's own shade as `COLOR_0` with a `crownShade` option and Asset Library control (default 0.7), and set `KHR_materials_specular` 0.2 on leaves. proof: `seedthree.spec.ts` "lights both faces of a leaf from outside the crown" is red on `af31e99c5a` and green here, 15 of 15 passed with the real palm and willow assets, package `tsc --noEmit`, build and `publint` exit 0 (Node 24.22.1).
- [x] Compare matched before and after close-ups in the Asset Library for english-oak, white-oak, pawpaw, pomegranate and date-palm, with the red-bark override as control. proof: same page, camera, seed and light on Intel HD 620 (ANGLE, headless), console and network clean. One independent judge round, before the specular change, found every sheet better or equal, no regression, and failed the bar on white upper crowns seen from the side and back. The specular change answers that finding. Its result was checked by the author only: the owner stopped further judge rounds (2026-12-27).
- [ ] Prove the same GLBs in the owned C++ engine on web and desktop. Open: needs the desktop NVIDIA card.

## Acceptance criteria

- [x] A caller can discover a SeedThree species/element, choose controls/LODs/material overrides, bake deterministic valid GLBs with preserved donor textures/semantics and explicit withheld/boundary reporting. proof: `seedthree.spec.ts` 14 passed, including tightly packed fruit/bloom accessor geometry and real date-palm bunch bounds; all-species LOD0 bake 40/40 with intact previews.
- [x] Real rendered previews and material-override reload evidence are archived. proof: `evidence/previews/previews.json`, 8 recaptured PNGs and GLBs (shared three/GLTFLoader consumer, headless SwiftShader), plus reproducible capture script; material overrides and textures verified after reload; independent review completed on the frozen candidate and findings addressed (P0 accessor stride, geometry/preview recapture, extension stripping, shader-only controls, cache key, capability constraints, archived scripts); follow-up review on `2eab7dbe07` returned "OK with notes", with its remaining P2 doc/evidence notes (remove `twigs` from provenance doc, clarify README provenance scope, annotate pre-constraint capability-search evidence) addressed in a doc-only follow-up commit.

## Blocked on

- Owner approval to publish the prepared SeedThree asset bundle (the donor textures/models are not in npm or git; `publication.status` is `pending_approval`, `seedThreeSharedBundleUrl` is `null`) and to wire the shared-library URL. Unblocks using SeedThree bakes without a local bundle/`TN_SEEDTHREE_ASSETS_*` path.
- Donor AI-generated apple/cherry fruit models remain withheld until their rights are clarified or replacement assets are approved; this is a scope boundary, not a code blocker.

## Decisions

- Vendor the MIT donor code under `packages/procedural-environment/vendor/seedthree/` and adapt browser-only pieces for headless Node; keep donor generator code out of game runtime bundles.
- Use existing `prepareMaterialOverrides`, `webpImages`, shared-library bundle pattern and Asset Library source conventions rather than inventing a new pipeline.
- Export one GLB per requested LOD by default, with `lodChain: true` preserving donor `MSFT_lod`; split Joshua tree shader bark layers into distinct exported materials; do not fake donor wind/impostor metadata in GLBs.
- Keep SeedThree separate from `environmentElements()` so asset-free recipe catalogs/tests remain unchanged; expose it as its own Asset Library kind/collection.
