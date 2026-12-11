# PRD-950: Fable-Kawaii props in the shared Cloudflare Asset Library

Status: PARTIAL.
**Priority:** P2 — the Asset Library has no Fable-Kawaii props until phases 1-3 and the publish land.

 Owner request 2026-11-30: add the 3D content of
`huggingface.co/datasets/liumindmind/Fable-Kawaii-3D-ThreeJS` (MIT, 3,822 Three.js HTML scenes) to the
shared Asset Library, cut into reusable props instead of whole dioramas. Hosting moved from Hugging Face to
the shared Cloudflare catalog (owner, 2026-11-30: "to put these glbs on the CF asset library").

## Contract (every lane codes against it)

- Hosting: the shared Cloudflare public catalog (`POST /ops/asset-cache/public`, the route `scripts/seed-cf-procedural-catalog.ts` uses).
  Each prop is one row: slug `kawaii-<name>-<level>-<scene number>`, origin `custom`, license MIT, author liumindmind, the GLB, the
  256 px preview, and the source `LICENSE` as a `license` companion with provenance. The route has no metadata fields, so the prompt
  carries them: `Label. Description (category; fable-kawaii; <height>m; <settingTags>; <biomes>)`; `tags` (200 chars) carries
  category + search keywords + setting tags. `cloudflare-source.ts` parses that suffix into the "Kawaii Dioramas" collection.
- Local publish dir (input to the seeder): `catalog.json`: `{ "version": 1, "source": "Fable-Kawaii-3D-ThreeJS", "license": "MIT", "author": "liumindmind", "items": [row] }`.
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
- Code: `scripts/fable-kawaii/` (`bake.js` in-page cutter, `run.mjs` driver, `label.mjs`, `catalog.mjs`, `thumbs.mjs`, `verify.mjs`, `seed-cf.mjs`).
  Library source: `packages/create-threenative/src/asset-library/cloudflare-source.ts` (kawaii rows).

### Phase 1 — cutting rules (Opus, lane O)

- [x] Smoke test: 2 scenes bake, reassembled GLBs match the original (mean pixel diff < 0.5 %). proof: `node scripts/fable-kawaii/run.mjs` → L2_6601 0.38 %, L5_6004 0.16 %, 11-15 s/scene
- [x] Call-tree cutting: a prop is the first builder frame whose spatial cluster is prop-sized; decals and same-scene duplicates are flagged. proof: pilot5 kinds base 160, decal 63, prop 135, dup 34, loose 746, part 43, scatter 81, effect 7
- [x] Pilot: 20 scenes (2+ per domain), 0 batch aborts. proof: `summary.json` 20/20 ok, 0 GLB re-parse failures, 6-26 s per scene
- [ ] Fresh visual judge on pilot pairs and prop sheets: props are complete objects, materials match, no scene scraps. proof: judge verdict IMPROVEMENT or NEUTRAL

### Phase 2 — library source (leanpi, lane A)

- [x] ~~`huggingface-source.ts`~~ replaced by the CF path: `cloudflare-source.ts` maps `kawaii-*` rows (label, category, settingTags, biomes, description, height) into the "Kawaii Dioramas" collection; lazy-load, disk cache and `save` are the existing CF ones. proof: `asset-library-cloudflare.spec.ts` 3/3, red on the old source (1 failed), green after; `tsc --noEmit` exit 0

### Phase 3 — bulk runner, catalog, upload (leanpi, lane B)

- [x] `run.mjs`: shards (`--shard i/n`), parallel pages, resume (skip scenes with `report.json`), per-scene timeout, a failed scene never aborts the batch. proof: 20 + 1 planted broken scene → ok=20 error=1; rerun skipped=20
- [x] `catalog.mjs`: cross-scene dedupe (name + tris + size), keeps the best, writes `catalog.json`. proof: pilot4 catalog 242 rows
- [x] `seed-cf.mjs`: dry run by default; `--yes` upserts with `OPS_TOKEN`; skips rows whose prompt and tags already match the public catalog. proof: pilot dry run rows=100 toUpload=100 failed=0, 39.9 MB `--prune` deletes `kawaii-*` rows the catalog no longer lists (relabels rename slugs). proof: pilot re-seed with the DeepSeek arbiter: unchanged 64, uploaded 36, pruned 32, failed 0; live catalog holds exactly 100 kawaii rows
- [x] `label.mjs`: one DeepSeek call per scene names each candidate and fills the v2 metadata; keep/drop per prop. proof: pilot5 20/20 scenes labeled, 0 aborted
- [x] `catalog.mjs` v2: label-driven rows, metres rescale, colors, `--max-tris 50000`, slug dedupe. proof: pilot5 266 candidates → 106 rows (155 dropped by label, 5 by tris)
- [x] Previews: one PNG per published prop. proof: pilot5 106/106 previews rendered
- [x] `verify.mjs`: mimo names each preview blind; a disagreement goes to DeepSeek V4.1 Flash max as a shuffled forced choice (code name, blind name, fragment, other) with no hint which name is the code's. proof: pilot 106 rows, $0.07; leanpi judge on the output: labels 100/104 CORRECT-or-near (96 %), objects 100/104 GOOD. The earlier gemini arbiter scored 92 % at $0.50.
- [x] Judge: labels match the preview images and kept props are GOOD. proof: leanpi DeepSeek V4.1 Flash max judge, 7 sheets, 100 tiles: objects 97 GOOD / 3 FRAGMENT (target 80 %), labels 92 CORRECT / 6 WRONG / 2 VAGUE (target 85 %), category 100 OK, 1 absurd height (bee 0.6 m). The 3 fragments (blob "shells", L4_7035) are dropped before the seed.

## Acceptance criteria

- [ ] Full bake of 3,822 scenes (desktop + laptop shards); per-scene errors listed. proof: `summary.json`
- [ ] Judge passes one prop sheet per domain (8). proof: judge verdict
- [x] The Asset Library shows a "Kawaii Dioramas" collection from the CF catalog; a prop loads and saves. proof: pilot seeded (97 rows, 0 failed); `cloudflareCatalogSource` on gateway.threenative.com lists 97 kawaii elements, 15 categories; served GLB `cmp`-identical; live `save` wrote assets/models/kawaii-chubby-white-bird-l2-2534.glb (34,532 B)

## Known gaps

- `asset_search` finds the props through the asset MCP `threenative` provider (Worker `/api/assets/cache/search`): `threenative-asset-mcp@0.24.0` returns "Kawaii Duckling" [MIT] for "kawaii duckling". Its titles are the whole prompt (label + description + metadata suffix).

- Reassembly of L4_6982 (D6) loses a gold wire wheel and shows a dark lawn square (polygonOffset overlay). Neither sits in a shipped prop cluster.

## Blocked on

- Nothing. The seed to production runs after the label judge passes (owner order: "to put these glbs on the CF asset library").
