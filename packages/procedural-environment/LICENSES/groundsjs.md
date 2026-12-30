# GroundsJS attribution

The ground bakes (`bakeGround`) run surface code by **Max Liebscher** from
[github.com/maxliebscher/GroundsJS](https://github.com/maxliebscher/GroundsJS), version 0.3.0, pinned
at commit `eee4dfd0efb38089d8eda4dfe4fd87df71a79129`. The code and its surface textures are licensed
under the [Apache License 2.0](./GroundsJS-Apache-2.0.txt). No endorsement by the author is implied.

Upstream notice:

```text
GroundsJS
Copyright 2026 Max Liebscher
https://github.com/maxliebscher/GroundsJS

This product includes GroundsJS by Max Liebscher.

The launch example includes Inter Tight.
Copyright 2022 The Inter Project Authors (https://github.com/rsms/inter-tight)
SIL Open Font License, Version 1.1 (examples/launch/type/OFL.txt).
The npm package does not include the font.
```

## What is included

- `vendor/groundsjs/src/` holds 87 unmodified source files, each with its original header. They are
  the files that `surfaces.js`, `presets.js`, `litter/index.js`, `stone-field.js` and
  `nodes/recipe.js` import.
- `vendor/groundsjs/bake-api.js` and `bake-api.d.ts` are ThreeNative files. They re-export the entry
  points and add types.
- `src/ground.ts` and `src/ground-shader.ts` are ThreeNative files. They run the upstream shaders on
  the CPU and write standard glTF textures, normals and vertex colors.

## Textures fetched at bake time

Gravel, wheel tracks and lawn read three maps that the upstream script `tools/textures.py` generated.
They contain no third-party photographs. A bake fetches them from the pinned revision and checks the
SHA-256. They are not in this repository or package. A file at `scans/kits/groundsjs-<name>.webp`
replaces the download.

| Map | SHA-256 |
| --- | --- |
| `gravel.webp` | `e81f8f56aac89db09421534ce9f4aa59737e42229cd29a359346799480b8b9ea` |
| `gravel-normal.webp` | `29f9aaf13cdff648044a17e76e2d42ded8009a972511a8def74773cb32bc3b34` |
| `lawn.webp` | `45989cfa86ce2db286b836a757027a696d3aba23455ca9f192e625b3a4e9ea6c` |

## What is left out

The upstream launch film and pictures (CC BY 4.0) and the example page font (OFL) are not copied.
