# Unity assets without opening Unity

Convert a `.unitypackage` you already own into GLB models and prefabs, with no Unity install.

`unity_list_packages` lists the packages your own Unity Editor cached, and `asset_import_unity`
reads one of them into self-contained GLB models, one GLB scene per prefab, the textures as PNG,
and an `import-report.json` that names every asset it skipped and why. Both tools arrive with the
`threenative-assets` MCP server; [API and packages](api.md) says which package serves it.

## What neither tool does

- It never signs in to Unity, calls an Asset Store or Hub endpoint, or decrypts a download. Nothing
  here searches or downloads from the Asset Store: you fetch the package in your own Unity Editor
  (Package Manager, My Assets), the Editor caches it, and the import starts from that cache or from
  a file you point at.
- It cannot judge the terms. `acceptUnityAssetStoreEula: true` is required, and it states that you
  own the package, accept its Asset Store EULA and checked any Restricted Asset terms.
- It does not invent geometry. Whatever it cannot convert is listed as skipped or failed in the
  report, never silently dropped.

## Find the package

`unity_list_packages` takes no arguments and reads local files only:

```json
{
  "cacheRoot": "/home/you/.local/share/unity3d/Asset Store-5.x",
  "cacheExists": true,
  "total": 1,
  "packages": [
    {
      "path": "/home/you/.local/share/unity3d/Asset Store-5.x/Pub/3d/Pack.unitypackage",
      "publisher": "Pub",
      "category": "3d",
      "name": "Pack",
      "sizeBytes": 48212096,
      "modifiedAt": "2026-09-12T09:31:00.000Z"
    }
  ]
}
```

The root is `ASSETSTORE_CACHE_PATH` when set, else the OS default the Editor writes. An empty or
missing cache returns `total: 0` with `cacheExists: false` rather than an error.

## Convert it

```json
{
  "source": "/home/you/.local/share/unity3d/Asset Store-5.x/Pub/3d/Pack.unitypackage",
  "outputDir": "assets/unity/pack",
  "maxTextureSize": 2048,
  "acceptUnityAssetStoreEula": true
}
```

| Argument | Meaning |
| --- | --- |
| `source` | A `.unitypackage`, a UPM `.tgz`, or a Unity project folder on this machine. |
| `outputDir` | New or empty. The tool never overwrites an import, so a retry needs a new directory. |
| `assets` | Optional model and prefab paths, file names or bare names. Omit to convert every model and prefab; a model a selected prefab uses comes along. |
| `maxTextureSize` | Optional longest edge for written textures, 64 to 8192. |
| `acceptUnityAssetStoreEula` | Must be `true`. |

## What lands on disk

```text
outputDir/
  import-report.json      models, prefabs, slot bindings, skipped, failed, warnings, licenses
  models/<name>.glb       one GLB per model, textures embedded
  prefabs/<name>.glb      one scene GLB per prefab
  textures/<name>.png     the same textures as files
```

## Load it in the game

The GLB is an ordinary asset: put the import under the game's `assets/` and load it by source name.

```ts
import type { ICtx } from "@threenative/core";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

async load(ctx: ICtx): Promise<void> {
  this.hero = await ctx.assets.model<GLTF>("unity/pack/models/hero.glb");
}
```

[Assets and loading](assets.md) covers the manifest, the loader and release.

## Blender is the model decoder

FBX, OBJ and `.blend` models go through headless Blender, one process per model. Unity is still not
involved. Blender resolves in this order:

1. `THREENATIVE_BLENDER`, an absolute path to Blender 3.6 or newer.
2. `blender` on `PATH`.
3. A pinned Blender LTS in the toolchain cache (`THREENATIVE_TOOLCHAIN_DIR`), downloaded from
   `download.blender.org` on first use and checked against a pinned SHA-256. That download is a
   Blender build of about 380 MB, Linux x64 only, and it is not a Unity download.

`THREENATIVE_TOOLCHAIN_AUTOINSTALL=0` turns that download off, and the error then names the fix.
`.max`, `.ma` and `.mb` models need their authoring application and are reported as skipped.

## What converts, and what does not

| Part of the package | Result |
| --- | --- |
| FBX, OBJ and `.blend` models | One GLB per model, with the model's own import scale applied |
| Built-in Standard, URP Lit/SimpleLit/ComplexLit, HDRP Lit | glTF PBR materials; the slot's `.mat` is bound from `externalObjects`, then by name |
| Any other shader | Status `fallback`: the saved base colour and base texture, with the shader named in the report |
| Textures | PNG, JPEG, TIFF, GIF, WebP, TGA and PSD. BMP, DDS, EXR and HDR stay empty with a warning |
| Prefabs, nested prefabs and variants | One scene GLB each, local transforms converted out of Unity's left-handed space |
| Colliders, inactive objects, LOD levels above 0 | Listed in the report, not imported |
| Scenes, animation, skinned meshes, scripts, lights, audio | Out of scope |

A prefab that fails, such as a prefab cycle, is reported under `failed` with its reason while the
other prefabs still import.

## Read the report before you judge the mesh

`import-report.json` answers "why does this look wrong". `models[].slots[].status` names the path
each material slot took, and `models[].sizeMeters` is the bounding box in metres, so a model
authored in centimetres reports its true factor. `prefabs[].unresolved` lists the mesh, material,
modification and object references that did not resolve, each with a reason, and `blender` records
which executable ran.

Sibling documentation for the same importer, with the per-kind ledger, the output contract and the
hardening limits:
[unity-import.md](https://github.com/ThreeNativeHQ/threenative-asset-mcp/blob/main/docs/unity-import.md)
and
[unity-format-support.md](https://github.com/ThreeNativeHQ/threenative-asset-mcp/blob/main/docs/unity-format-support.md).
