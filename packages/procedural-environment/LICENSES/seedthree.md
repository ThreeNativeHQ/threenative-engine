# SeedThree donor attribution

SeedThree procedural plant generators and donor source code are by **SkyeShark**, from
[github.com/SkyeShark/SeedThree](https://github.com/SkyeShark/SeedThree), pinned at commit
`da12dcc8432317151e00285afe4dbd94620bd271` (donor `v0.2.0-alpha`, 40 species). The donor code is
licensed under the [MIT License](./SeedThree-MIT.txt), Copyright (c) 2026 SkyeShark. A copy of the
license is retained here and the vendored source stays under `vendor/seedthree/`. No endorsement by
the original author is implied.

## Asset provenance

The donor README documents how its visual assets were made:

- **Photographs (CC0 / public domain):** the European urban trees, American beech, flowering
  dogwood, eastern redbud, pawpaw, Joshua tree blades/bark and saguaro skin/cork come from CC0 or
  public-domain photographs (iNaturalist CC0 observations, Wikimedia Commons); donor recipes in
  `scripts/texture/recipes/` record the source photo, license and processing. An audit of the
  pinned donor's 39 texture recipes found no non-CC0 or missing photo sources.
- **Image-model textures:** the remaining bark albedo, leaf/needle alpha cards, date-palm atlases
  and pomegranate/fig/tamarisk atlases were generated with OpenAI Codex CLI `$imagegen`
  (gpt-image-2), then processed into alpha, normal, roughness and translucency maps by donor
  scripts. No photographs were used as image inputs for those.
- **Blender / Cycles models and bakes:** modelled fruit meshes (other than the two withheld below),
  the Joshua tree flower/fruit clusters, and saguaro areoles/blooms were built and baked in
  Blender/Cycles by donor scripts.
- **Wind and bird audio:** generated with Stable Audio 3 (via ComfyUI) and trimmed xeno-canto
  recordings in the donor repository. Audio is **not included** in the prepared SeedThree asset
  bundle or this package's bake path.
- **Vendored N8AO:** present in the donor browser renderer; it is not part of the headless bake
  path copied here.

### Withheld assets

`fruits/apple.glb` and `fruits/cherry_pair.glb` are **withheld** from the prepared bundle and
exports: the donor README describes them as AI-generated (OpenAI image generation), and the pinned
donor revision records no license for those two meshes. The apple and cherry species still bake
their bark and foliage; their catalog names say `(fruit withheld)`, `bakeSeedThree` returns a
`fruit skipped` warning, and their material slots omit `fruit`. `seedThreeWithheldAssets` documents
the reason and refuses to read those files. The other fruit meshes are donor Blender/Cycles bakes.

## Integration changes

The copied closure under `vendor/seedthree/` removes browser-only instancing and the engine-pack
export, replaces `OffscreenCanvas`/`ImageData` in the cactus exporter with `DataTexture`, adds a
`FileReader` polyfill for Node GLTFExporter, preserves `normalTexture.scale` from material
overrides, and wraps the donor API in `bake-api.js`. `src/seedthree.ts` resolves assets from a
prepared directory/bundle/shared URL, flattens the donor controls into bake options, maps donor
materials into stable slots (`bark`, `leaves`, `fruit`, `blooms`, `skin`, `cork`, `spines`), splits the Joshua tree's shader bark layers into distinct exported materials, applies
material overrides, and adds SeedThree metadata to GLB extras. Each bake writes one GLB per
requested LOD (0–2), or one donor `MSFT_lod` chain when `lodChain: true`. Donor TSL wind and the
renderer-baked far impostor are live-render features and are **not exported**; no `_wind` attribute
or impostor is added to these GLBs.

Every species with dome-lit leaf cards takes the donor's opt-in single-sided export (both windings,
one outward normal; the donor sets it on three species), its two windings share one set of vertices,
and the willow's merged curtain mesh takes it too. Palm leaflets stay double-sided.
Leaf materials carry a low `KHR_materials_specular` factor, because a crown normal can face away from the viewer. `src/crown-shade.ts` adds the crown's own shade as
`COLOR_0`, in place of the donor's live screen-space occlusion, through a `shade` hook on `exportGLB`.

## Prepared bundle and publication status

Texture and model binaries are **not** committed to the npm package. They are prepared locally by
`scripts/prepare-seedthree-assets.ts` as a gzipped JSON map of relative paths to base64 WebP/GLB
(donor 414.5 MB → 14.7 MB packed, 14.5 MB gzipped; 304 files; textures downscaled to ≤512 px WebP
and fruit/bloom images to ≤1024 px WebP) and listed in [seedthree-assets.json](./seedthree-assets.json).
The two withheld fruit GLBs are excluded; 81 optional donor maps are absent.

Publication to the Cloudflare shared library is **pending approval**: `publication.status` is
`pending_approval`, `publication.sharedLibraryBundleUrl` is `null`, and
`seedThreeSharedBundleUrl` is `null`. Until a shared-library bundle URL is approved and published,
local bakes read the git-ignored prepared bundle at
`packages/procedural-environment/.seedthree-assets/bundle.json.gz`, an explicit
`assetsDir`/`bundle`/`bundleBytes` option, or `TN_SEEDTHREE_ASSETS_DIR` /
`TN_SEEDTHREE_ASSETS_BUNDLE` / `TN_SEEDTHREE_ASSETS_URL` / `TN_SEEDTHREE_ASSETS`. No donor asset
was published as part of this integration.
