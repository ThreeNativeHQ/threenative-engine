# Third-party notices

This project is MIT licensed (see `LICENSE`). The parts below are borrowed from other MIT projects,
and each names exactly what was taken.

Algorithms are re-implemented, never copied: the renderer, the shader language and the runtime are
ours, so a source file from another engine is a description of behaviour to rebuild, not code to
vendor. That is why every entry names the behaviour that was ported and the file it came from.

## GroundsJS: ground surfaces

`@threenative/procedural-environment` bakes grounds and floors with
[GroundsJS](https://github.com/maxliebscher/GroundsJS/tree/eee4dfd0efb38089d8eda4dfe4fd87df71a79129) by
Max Liebscher, under the Apache License 2.0. Its shaders are vendored unmodified and run at bake time.
The [attribution record](packages/procedural-environment/LICENSES/groundsjs.md) lists the files, the
upstream notice and the parts left out. The
[license text](packages/procedural-environment/LICENSES/GroundsJS-Apache-2.0.txt) ships with the package.

## NVIDIA SimReady Assets — shared 3D library

The shared library serves converted copies of [NVIDIA SimReady Assets](https://huggingface.co/datasets/nvidia/simready-assets)
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [seed script](scripts/simready/seed.ts) resizes
textures, simplifies dense meshes and removes physics data. Each model carries its own credit, license text and source
link. NVIDIA does not endorse these copies.

## Max Liebscher — shared 3D library

ThreeNative uses these MIT projects by [Max Liebscher](https://github.com/maxliebscher)
to generate standalone models for the shared library. The [bake script](scripts/bake-liebscher.mjs)
pins the revisions. The GLBs carry the notices in `asset.copyright`.

| Project | Contribution |
| --- | --- |
| [AlltagJS](https://github.com/maxliebscher/AlltagJS/tree/9866b1f56572d27fef1ef18699b199734b22a22c) | Tools, furniture, containers and street fixtures |
| [KonstruktJS](https://github.com/maxliebscher/KonstruktJS/tree/775647dcb532eee16b64e0167267565c5227a1fd) | Bridges, gates, walls, paths and garden structures, including [Split Rail Fence](https://github.com/maxliebscher/KonstruktJS/blob/775647dcb532eee16b64e0167267565c5227a1fd/docs/SPLIT-RAIL-LICENSE.txt) joinery |
| [Fachwerk3D](https://github.com/maxliebscher/Fachwerk3D/tree/b6f151151affeccdda1370ce0d9a53eb6bd270c6) | Half-timbered houses and gallery configurations from `index.html`. See the [component notices](https://github.com/maxliebscher/Fachwerk3D/blob/b6f151151affeccdda1370ce0d9a53eb6bd270c6/LICENSES.md). |
| [animaJS](https://github.com/maxliebscher/animaJS/tree/4cb310b469c8c917e209c82b7dc1855bd3d57631) | Original farm animal geometry and [motion](https://github.com/maxliebscher/animaJS/blob/4cb310b469c8c917e209c82b7dc1855bd3d57631/docs/MOTION.md) sampled into standalone animation clips |
| [WeedsJS](https://github.com/maxliebscher/WeedsJS/tree/57807cb2974ddbe8e5281c88e56713352e596be2) | Seven reef animals identified as Animalia in the upstream taxonomy |

```text
MIT License

Copyright (c) 2026 maxliebscher
Copyright (c) 2026 Maximilian Liebscher (FassadenSchmied)
Copyright (c) 2026 Split Rail Fence contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## FireyJS

- Upstream: <https://github.com/maxliebscher/FireyJS>
- Pinned commit: `93a4c301167d8f60d8373032b76059d18e4183ad`
- Licence: MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors
- Used by: `packages/core/src/vfx/volumes/` in `@threenative/core/vfx` (PRD-1028)
- This entry is a port of the source, not a rebuild of its behaviour: the GLSL kernels are
  transliterated to TSL and the simulations to TypeScript. Each file names its donor file.
- The npm package carries this licence as `src/vfx/volumes/LICENSE-FireyJS.txt`.
- What was ported:
  - `src/flame-field.js`, `src/volume.js`, `src/fire.js`, `src/combustion.js`, `src/presets.js`,
    `src/field.js`, `src/math.js`: the flame kernels, slices, ignition, fuel and palettes.
  - `src/exhaust.js`, `src/propulsion.js`: the four exhaust kernels and their throttle.
  - `src/lava.js`, `src/lava-field.js`, `src/channel.js`: the lava beds, surfaces and spatter.
  - `src/ash-flow.js`, `src/ash-field.js`: the pyroclastic flow.
  - `src/spread.js`, `src/area.js`: the fire grid and its flames.
  - `src/thermal.js`: the heat states and colours.
- What was not ported: the props and their textures (`charcoal.webp`, `steel.webp` and the demo
  images), the sound synthesis, the smoke and spark sprites, the WebGL shaders, the scene-depth
  mode, the debug views, the demo, and the FeldenEngine host. No binary file was copied.

Full upstream licence text follows.

```text
MIT License

Copyright (c) 2026 Max Liebscher and FireyJS contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Ultra Elements

- Upstream: <https://github.com/Humpalumps/ultra-elements>
- Pinned commit: `698b720c81d8f1f282bae53633d72413b5c4408d` (2026-10-30)
- Licence: MIT, Copyright (c) 2026 Humpalumps
- Used by: `@threenative/core/spells` (PRD-777 onwards)
- What was ported, behaviour only:
  - `src/spells/cast.js`: the cast phase clock — charge, release, travel, impact, linger, done — the
    oldest-cast recycling at pool capacity, and the per-cast seed.
    Rebuilt in `packages/core/src/spells/cast-pool.ts`.
  - `src/vfx/GroundField.js`: a per-spell surface field the floor shader reads, with heat, char, wet,
    frost, crack and glow channels that decay.
    Rebuilt in `packages/core/src/spells/reaction-field.ts`. The arena SDF is not ported; the game
    supplies `groundAt` instead.
  - `src/vfx/Particles.js`: a kind table where a particle kind's behaviour is data, so retuning a
    kind recompiles nothing.
  - `src/spells/fire.js`, `src/spells/lightning.js`: the timelines, beat lengths and stock looks of
    the first-wave spells.
- What was not ported: the WebGL2 / raw GLSL renderer, `FluidVolume`, `Metaballs`, `Refraction`,
  `Volumes` and the arena. Everything on screen is rebuilt in TSL for the owned engine and the
  native host.

Full upstream licence text follows.

```
MIT License

Copyright (c) 2026 Humpalumps

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Swash

- Upstream: <https://github.com/Zicore/swash>
- Pinned commit: `339d120f44c268ef43c3d9b30b94b7cc63fcadc8`
- Licence: MIT, Copyright (c) 2026 Zicore
- Used by: `ShallowWaterField` (`@threenative/core/world`)
- What was ported, behaviour only:
  - `src/sim/water.wgsl` `momentum`: the momentum-conserving upwind advection of Stelling and
    Duinmeijer (2003) on a staggered grid, with each upwind velocity difference weighted by the
    volume flux through the cell centre and divided by the face depth, floored at 4 mm.
    Rebuilt on the CPU in `packages/core/src/shallow-water-field.ts` (`#advect`).
- What was not ported: the raw WGSL compute and shared `GPUDevice`, the surf, foam, sand, spray,
  sky and audio systems, the app, and every asset (the Poly Haven and TreeGen content keeps its own
  licence in upstream `CREDITS.md`).

```
MIT License

Copyright (c) 2026 Zicore

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## frostbitten-hair-webgpu

- Upstream: <https://github.com/Scthe/frostbitten-hair-webgpu>
- Pinned commit: `4478dd129525ff7db92978178b55f760716cbd72` (2024-09-27)
- Licence: MIT, Copyright (c) 2024 Marcin Matuszczyk
- Used by: `HairStrands3D` in `@threenative/core` (PRD-912)
- What was ported: `src/passes/simulation/hairSimIntegrationPass.wgsl.ts` and its `shaderImpl/`
  snippets — Verlet integration and the length, global-shape, local-shape and sphere-collision
  constraints, transliterated to TSL in `packages/core/src/hair-strands.ts`, which carries the full
  licence text in its header.
- What was not ported: the density and velocity grids, the SDF collider, the wind gusts, the software
  rasteriser and the tile-based order-independent transparency.

## threejs-hair-shader

- Upstream: <https://github.com/creategamecharacters/threejs-hair-shader>
- Pinned commit: `f0d6cf0d4d309c55b9c5d11370e0a04d04ad05d3` (2026-10-01)
- Licence: MIT, Copyright (c) 2026 Sander Mørch-Jensen
- Used by: the starter template's generated `src/render/effects/hair.ts` (PRD-909)
- What was taken: `src/hair-shader.js`, vendored byte for byte as
  `packages/create-threenative/templates/starter/src/render/effects/vendor/hair-shader.js` below its full
  licence header. It is generated user source, so every generated project carries the notice too.
