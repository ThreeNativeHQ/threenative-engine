# PRD-950: Fable-Kawaii props in the Asset Library, hosted on Hugging Face

Status: PARTIAL.
**Priority:** P2 — the Asset Library has no Fable-Kawaii props until phases 1-3 and the publish land.

 Owner request 2026-11-30: add the 3D content of
`huggingface.co/datasets/liumindmind/Fable-Kawaii-3D-ThreeJS` (MIT, 3,822 Three.js HTML scenes) to the
shared Asset Library, hosted on Hugging Face instead of R2, and cut into reusable props instead of whole
dioramas.

## Contract (every lane codes against it)

- HF repo: `datasets/jonit-dev/fable-kawaii-props` (public). Layout: `catalog.json` + `props/<scene-id>/<name>.glb` + `LICENSE` + `README.md` (attribution to liumindmind, MIT).
- `catalog.json`: `{ "version": 1, "source": "Fable-Kawaii-3D-ThreeJS", "license": "MIT", "author": "liumindmind", "items": [row] }`.
  Row: `{ id, name, category, scene, level, tris, bytes, size: [x, y, z], path }`. `id` = `<scene-id>--<name>`; `level` is a number 1-5 (`L3` → 3); `category` = the scene domain (`Nature Terrain`, `Markets Shops`, ...); `path` is relative to the repo root.
- **Catalog v2** (owner, 2026-11-30: "properly catalog stuff, add metadata, see what the model is"). `catalog.json` `version: 2`; each row:
  `{ id, name (slug), label (1-4 words, Title Case), description (one sentence: what it is, look, use), category, tags (5-12 lowercase keywords),
  styleTags, settingTags, biomes, heightMeters, size [x,y,z] in metres, tris, bytes, materials, colors (3 dominant hex), scene, sceneTitle, level, path, preview }`.
  - `category` is one id from: characters, animals, plants, trees, furniture, food-drink, containers-tableware, lighting, signs-labels,
    vehicles-boats, structures, tools-instruments, decor, rocks-minerals, toys-games.
  - `settingTags` from: cozy, fantasy, medieval, rural, town, market, garden, coastal, underwater, night-sky, space, interior, workshop, travel, festival, winter, east-asian.
  - `biomes` from: forest, meadow, desert, beach, snow, swamp, mountain, underwater, cave, indoor, urban, sky.
  - `styleTags`: `stylized`, `kawaii` always, plus `toon` or `glossy` when the materials say so.
  - Scale: the GLB is rescaled at catalog time so its height equals `heightMeters` (one metre is one metre); `size` is after rescale.
  - `preview`: `previews/<scene-id>/<slug>.png`, 256 px, neutral background, rendered from the published GLB.
- Bake output per scene: `<out>/<scene-id>/props/<kind>--<name>.glb` + `report.json`. Kinds: `prop` (library candidate), `base`, `decal`, `dup`, `loose` (reassembly only).
- Code: `scripts/fable-kawaii/` (`bake.js` in-page cutter, `run.mjs` driver, `catalog.mjs`, `upload.mjs`).
  Library source: `packages/create-threenative/src/asset-library/huggingface-source.ts`.

### Phase 1 — cutting rules (Opus, lane O)

- [x] Smoke test: 2 scenes bake, reassembled GLBs match the original (mean pixel diff < 0.5 %). proof: `node scripts/fable-kawaii/run.mjs` → L2_6601 0.38 %, L5_6004 0.16 %, 11-15 s/scene
- [x] Call-tree cutting: a prop is the first builder frame whose spatial cluster is prop-sized; decals and same-scene duplicates are flagged. proof: pilot5 kinds base 160, decal 63, prop 135, dup 34, loose 746, part 43, scatter 81, effect 7
- [x] Pilot: 20 scenes (2+ per domain), 0 batch aborts. proof: `summary.json` 20/20 ok, 0 GLB re-parse failures, 6-26 s per scene
- [ ] Fresh visual judge on pilot pairs and prop sheets: props are complete objects, materials match, no scene scraps. proof: judge verdict IMPROVEMENT or NEUTRAL

### Phase 2 — library source (leanpi, lane A)

- [x] `huggingface-source.ts`: fetch `catalog.json`, lazy-load and disk-cache each GLB, `save` copies into `assets/models/<id>.glb`. proof: spec below, 4 cases incl. path traversal and offline
- [x] Unit spec with a fake fetcher, wired in `plugin.ts`; `pnpm typecheck` and the spec pass. 7/7 with the cloudflare spec, `tsc --noEmit` exit 0. proof: `pnpm exec vitest run packages/create-threenative/__tests__/*huggingface*`

### Phase 3 — bulk runner, catalog, upload (leanpi, lane B)

- [x] `run.mjs`: shards (`--shard i/n`), parallel pages, resume (skip scenes with `report.json`), per-scene timeout, a failed scene never aborts the batch. proof: 20 + 1 planted broken scene → ok=20 error=1; rerun skipped=20
- [x] `catalog.mjs`: cross-scene dedupe (name + tris + size), keeps the best, writes `catalog.json`. proof: pilot4 catalog 242 rows → `huggingFaceCatalogSource` lists 242 elements (tsx end-to-end, fake fetcher)
- [x] `upload.mjs`: `--dry-run` by default, uploads with the token in `~/.cache/huggingface/token`. proof: dry run 244 files, 71.7 MB, exit 0 (the `--yes` path is unexercised until the owner OK)
- [ ] `label.mjs`: one DeepSeek call per scene names each candidate and fills the v2 metadata; keep/drop per prop. proof: pilot5 run, 0 aborted scenes
- [ ] `catalog.mjs` v2: label-driven rows, metres rescale, colors, `--max-tris 50000`, slug dedupe. proof: pilot5 catalog counts
- [ ] Previews + source v2: one PNG per published prop; `huggingface-source.ts` maps label, category, tags, settingTags, biomes. proof: spec + pilot5 previews
- [ ] Judge: labels match the preview images and kept props are GOOD. proof: judge verdict on pilot5

## Acceptance criteria

- [ ] Full bake of 3,822 scenes (desktop + laptop shards); per-scene errors listed. proof: `summary.json`
- [ ] Judge passes one prop sheet per domain (8). proof: judge verdict
- [ ] The Asset Library shows a "Kawaii Dioramas" collection from Hugging Face, with no R2 objects created; a prop loads and saves. proof: library run on the HF catalog

## Known gaps

- Reassembly of L4_6982 (D6) loses a gold wire wheel and shows a dark lawn square (polygonOffset overlay). Neither sits in a shipped prop cluster.

## Blocked on

- Upload to the public HF repo: owner OK on the dry-run report.
