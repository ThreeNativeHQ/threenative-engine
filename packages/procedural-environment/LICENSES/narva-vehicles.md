# Narva vehicle donor attribution

The passenger-car and utility-van wreck meshes and their authored color textures are by **Oleg Verenko / CG Vision**, from the owned [Rusty Cars Fab listing](https://www.fab.com/listings/ed740921-9f30-4444-8c8e-c55db80c7304), licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

Included source assets: `SM_asset_03` (passenger car) and `SM_asset_04` (utility van). Foliage from the pack is excluded. The source GLBs are stored in the [Cloudflare shared-library donor bundle](https://gateway.threenative.com/api/assets/public/f7c9c2b5-3f48-4c20-9639-d585456a8ff0/manifest).

Changes: imported Unreal static geometry through the ThreeNative Asset MCP; compressed embedded color atlases to WebP; centered and grounded geometry; exposed independent dimensions and the `paint` material override. Original UVs and color atlases are retained. The import did not recover normal or roughness maps; the donor's scalar roughness is retained. No endorsement by the original creator is implied.

The `narva-truck-wreck` identifier is retained for compatibility; its friendly name is **Abandoned utility van shell**. Default units are metres, +Y up and +Z front. Attribution and source information are embedded in exported GLB extras and in `scans/credits.json`.

When distributing these assets, retain this credit and license link and indicate further modifications.
