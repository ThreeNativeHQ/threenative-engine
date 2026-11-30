---
name: threenative-assets
description: Find, import, license, or sculpt assets for a portable ThreeNative game. Use when the game needs textures, materials, HDRIs, sounds, or models, when importing an owned Fab or Unreal pack, or when sculpting bespoke geometry from a reference image.
---

# ThreeNative assets and sculpting

Use tools for conventional textures, materials, HDRIs, sounds, and models; write bespoke visuals
in `src/render/`. Start the session from the game root so the project-scoped MCP config is read.

0. **Search first. Skipping `asset_search` is a defect.** For a model, texture, HDRI or animation,
   call `asset_search` (`providers: ["threenative"]` first), then `asset_get` on the best result for
   its terms and an expiring file plan, then `asset_download` with that `planToken` and
   `acceptLicense: true`. Then go to step 4.
1. For sound or another type, run `asset_search_sources` to learn what is reachable, then search
   with `audio_search_assets`, `polyhaven_search_assets`, or `ambientcg_search_assets`. ThreeUI
   (`threeui.com`) is reachable as a provider page only: its Three.js landing pages, background
   shaders and UI sections are paid Pro items, so open the item, let the user buy the membership,
   then copy the exported source; never scrape it, and keep art an item bundles under that item's
   own credits.
2. List files with `polyhaven_list_files`/`ambientcg_list_files` before downloading; read the
   license and choose a sane resolution.
3. Download with `asset_download_file`/`audio_download_asset` and `acceptLicense: true`; tools
   write to the configured project directory.
4. Add file, source, license, and URL to `CREDITS.md`. Never state a license not returned by a tool.

Check every file before the game loads it. `pnpm dev` serves the Asset Library at `/__assets/`:
health badges (units, grounding, missing normals or UVs), Raw vs Cooked bytes, LOD switching,
animation playback with `animation_verify` defects, textures and sounds. Open
`/__assets/?sheet=turntable#/model/<path>` and wait for `__TN_ASSET_LIBRARY_READY__` to get a
labelled multi-angle contact sheet for a visual review. A `src/**/*.story.ts` file
(`defineAssetStory` from `create-threenative/asset-story`) shows one prop with live controls, and
the Scene Bundler writes `src/scenes/<name>.ts` or `assets/bundles/<name>.glb`.

Many Fab listings are Unreal-only rather than ready-to-load GLBs. Search with `fab_search_assets`,
check owned listings with `fab_list_owned`, then use `fab_import_asset` to download and convert an
owned listing; use `asset_import_unreal` for an already-downloaded local pack. Both write textured
`.glb` files under `assets/`. If they report `UNREAL_SOURCE_UNCOOKED`, stop: source editor assets
need Unreal Editor export and cannot be recovered by retrying the converter.

If FabCLI needs a session, proactively run `fabcli auth login`. Use Claude browser, or Codex's
`chrome:control-chrome`, to complete the login with the user's active browser session, then retry
the MCP call. If the WebView login fails (it crashes on Wayland), use the `--manual` pty flow in
the reference below. Never read, copy, print, or persist browser cookies or tokens. The MCP checks
entitlement and accepts only Fab Standard or CC-BY; it never claims or buys. Full arguments:
`node_modules/create-threenative/agent-docs/references/finding-assets.md`.

`threenative-assets` offers two texture/level-projection modes (`--mode lean|detailed` or `THREENATIVE_TEXTURE_MODE=lean|detailed`; read `node_modules/create-threenative/agent-docs/references/texture-projection.md`):
- **Default to `lean` mode** (`--mode lean` or `THREENATIVE_TEXTURE_MODE=lean`, keyless): match level surfaces and 3D props against the reference image(s) using CC0 Poly Haven PBR textures and models (`polyhaven_search_assets`, `polyhaven_list_files`, `asset_download_file`, and `texture_project_match_materials`) plus neutral tinted/procedural fallbacks where unmatched. Never ask for `OPENROUTER_API_KEY` or run AI image projection unless requested.
- **Use `detailed` mode** (`--mode detailed` or `THREENATIVE_TEXTURE_MODE=detailed`, requires `OPENROUTER_API_KEY`) only when the user asks for AI texture projection on a gray blockout level or environment: call `texture_project_quote` first (free, no key), paint one `promptTestView` before the full run, and read the `texture_project_inspect` contact sheet before the cook. The cook keeps the painted atlas at its own size and UASTC, and the game sets anisotropy 8 on its base-colour map.

For a bespoke animated creature, follow `node_modules/create-threenative/agent-docs/references/creating-creatures.md`. Call the five
`creature_*` tools through the project asset server, keep the editable spec and claims in
`.threenative/creatures/`, compile into the configured `assets/` source, and get independent
visual review before delivery. `creature_status` distinguishes compile-only availability from
optional preview/check dependencies; an unavailable renderer is not approval.

For a humanoid that needs a skeleton or more motion, follow `node_modules/create-threenative/agent-docs/references/rigging-characters.md`.
Inspect first with `asset_inspect_rig` (a local GLB or the pinned `aether-02` sample), auto-rig an
unrigged biped with `asset_auto_rig` (or pass explicit landmarks when it returns a correction
request), select donors with `asset_retarget_animations` (in-place by default; `root_motion` only
from the matching `_RM` donor), and confirm the result with `asset_preview_animation` on a
nonblank contact sheet before cooking. The 18-bone AETHER sample has no fingers or toes; the
tools report those absent roles instead of inventing them.

Choose the sculpt branch before coding: conventional -> catalog asset tools (`providers: ["threenative"]` first); standalone procedural prop or bespoke hero (vehicles, characters, gates, rings, lamps, docks, landmarks) -> bake a self-contained `.glb` under `assets/` via `scripts/bake-<slug>.mjs` (`GLTFExporter` with `binary: true`, Node `FileReader` polyfill, and `asset.extras = { tnOrigin: "procedural", tnPrompt }`) and load via `ctx.assets.model(...)`, keeping inline `src/render/` geometry strictly for continuous surfaces (terrain, road splines, water, sky, VFX); bespoke with a reference -> `sculpt_plan`, `sculpt_spec_gate` until every region passes, bake each advancing pass into the `.glb`, then `sculpt_compare` and `sculpt_pass_gate` against a real capture; bespoke without a reference -> read `node_modules/create-threenative/agent-docs/references/dream-loop.md` and acquire a user-supplied or explicitly authorized target before sculpting.

**Runtime/ABI rules for assets:** Never write straight into `public/` or suppress broken models with `assets.exclude`. `ctx.assets.model()` returns `{ scene, animations }`, not an `Object3D`: add `loaded.scene` (an `isObject3D` check drops it with `TN_ASSET_UNUSED`), and when instancing with `InstancedBatch` (`{ whole: true }`), always pass required `material` to `new InstancedBatch({ geometry, material, ... })` and copy `userData` onto each batch. Never call `InstancedMesh.clone()` (`TN_NATIVE_CLONE_UNSUPPORTED`). Await only spawn-sightline assets in `Scene.load()` and `ctx.assets.prefetch` distant assets so `TN_STARTUP_OFFSCREEN_BYTES` stays `< 10 MB`. Use `node scripts/reference.mjs`
only when the user selected its provider/model; never invent a reference or hide a missing key.
`sculpt_grimoire` supplies techniques. `threenative-sculpt-mcp` guides source and never launches
a browser. A missing/blank capture fails; credit the reference before the turn ends. See
`node_modules/create-threenative/agent-docs/references/sculpt-from-a-reference.md`.
