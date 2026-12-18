# Third-party notices

This project is MIT licensed (see `LICENSE`). The parts below are borrowed from other MIT projects,
and each names exactly what was taken.

Algorithms are re-implemented, never copied: the renderer, the shader language and the runtime are
ours, so a source file from another engine is a description of behaviour to rebuild, not code to
vendor. That is why every entry names the behaviour that was ported and the file it came from.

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

## Humanoit

- Upstream: <https://github.com/azakhary/humanoit>
- Pinned commit: `577032eaa` (2026-12-18)
- Licence: MIT, Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors
- Used by: `@threenative/metahuman/dna` (PRD-1004)
- What was ported, behaviour only:
  - `src/math/mesh.js`: welded/expanded mesh utilities, CSR triangle-edge topology, `applySkin4` and
    smoothstep, rebuilt in `packages/metahuman/src/dna/mesh.ts` and `geometry.ts`.
  - `src/dna/{archive,format,geometry,rig,posed-rig,identity,compatibility,fixed-hashes,state}.js`:
    the big-endian DNA 2.5 layer codec, barycentric TBN LOD transfer, pre-slice polygon normals,
    12/8/8/4 skin reduction, 72-solver RBF regression, FixedCompatibility hashes and Cholesky
    `estimatePrior` / 20-ring Dirichlet `fillHead`, rebuilt in `packages/metahuman/src/dna/`.
  - `src/state/{binary,body,face,normals}.js`: the little-endian Creator `.body`/`.face` Eigen layouts,
    quaternion hemisphere alignment, byte-preserving passthrough and 4-LOD normal recomputation,
    rebuilt in `packages/metahuman/src/dna/state/`.
- What was not ported: `src/dna/face.js` is a clean-room implementation from the PRD and published
  OpenRigLogic DNA 2.5 layout notes (`packages/metahuman/src/dna/face-dna.ts` and
  `eye-seam-fit.ts`), and no code was copied from the provenance-flagged files. No upstream binary
  assets are included.
- Used by: `@threenative/metahuman/skin` and the starter template's generated
  `src/render/character/skin.ts` (PRD-1010)
- What was ported, behaviour only:
  - `src/skin/diffusion.js`: the 129×65 RGBA16F pre-integrated d'Eon diffusion LUT (six radial
    Gaussians over curvature 0..1.5 mm⁻¹) and the dermal direct-light model — dual-lobe GGX with
    a narrower oil lobe and lip coating, rest-space chord backlight transmission clamped to
    0..32 mm, grazing peach fuzz and the golden-angle chromatic shadow scatter.
    Rebuilt in `packages/metahuman/src/skin/diffusion-lut.ts` and
    `packages/create-threenative/templates/starter/src/render/character/skin.ts`.
  - `src/skin/spectrum.js`: the 31-band OMLC Prahl oxy/deoxyhaemoglobin, Donner/Jensen
    eumelanin/pheomelanin and Wyman CIE XYZ spectral integrator.
    Rebuilt in `packages/metahuman/src/skin/spectrum.ts`.
  - `src/skin/micro.js`, `scripts/skin/micro.mjs`, `public/studio/micro-normal.bin`: the LEAN
    micro-normal texture synthesis, the rest-space triplanar gradient sampling with the
    distance-skip fade and the Toksvig/LEAN variance widening.
    Rebuilt in `packages/metahuman/src/skin/micro-normal.ts` and `skin.ts`.
  - `src/skin/body-variation.js`: the 8×8×46³ cubic B-spline body-variation volume packed into a
    384² atlas. Rebuilt in `packages/metahuman/src/skin/body-variation.ts`.
  - `src/skin/texture-layers.js`, `src/skin/library.js`, `src/skin/face-map.js`: the 3-layer
    384² dermis array, the 8-layer chest/collar overlay array, the cosine-blended library sample
    packer and the base64 face-map codec. Rebuilt in
    `packages/metahuman/src/skin/texture-layers.ts`.
  - `src/skin/parameters.js`: the parameter, finish and diagnostic-view schemas, including the 16
    complexion swatches, 7 finishes and 11 views. Rebuilt in
    `packages/metahuman/src/skin/parameters.ts`.
  - `src/skin/material.js`: the 2-byte `(curvature, thickness)` vertex optics encoding and the
    `Soft Porcelain v1` (MIT) and `micro-normal.bin` Cloudflare R2 staging manifest.
    Rebuilt in `packages/metahuman/src/skin/vertex-skin.ts` and `src/skin/r2-assets.ts`.
- What was not ported: the face/body DNA codecs, the Epic UE package readers, the portrait studio
  UI, and the private library content bundles. The provenance-flagged upstream files named in the
  epic README were not opened or copied.
- Used by: `@threenative/metahuman/hair` (PRD-1012)
- What was ported, behaviour only: `src/hair-studio/{types,import,curves,cascade,flow,flow-map,line-field,
  surface-flow,wig-fit,contact,scalp-field,headwear}.{js,ts}`, the pure-TS authoring operators in
  `src/hair-studio/{brush,sculpt,shape-stroke,lock-shape,lock-picker,lock-groups,lock-refine,
  paint-selection,scissors,trim,root-line,root-pigment,balance-pins,guide-width,reset-edits}.js` and
  the `groomTracks` lock-grouping pass from `src/hair-studio/locks/cluster.js` — HAI1-HAI5 archives,
  procedural cuts, tangent-tensor flow, 3D EDT wig fit, contact/scalp fields, headwear compression and
  depth-tested strand editing, rebuilt in typed ESM under `packages/metahuman/src/hair/`.
- What was not ported: the browser studio UI, WebGL/TSL renderer, dynamics, the SAFE-Hair research
  pipeline and non-commercial checkpoints, or any binary `.dna`/`.glb`/`.uasset` asset. The
  provenance-flagged files (`src/dna/face.js`, `src/epic/solve.js`, `src/epic/ranges.js`,
  `src/portrait/lash-color.js`) were never opened or copied.
- Used by: `@threenative/metahuman/clothing` patterns and `@threenative/core` `SoftBody3D` pleat options (PRD-1014)
- What was ported, behaviour only:
  - `src/clothing/pattern.js`, `pattern-mesh.js`, `pattern-fit.js`: millimetre quadratic-Bézier pattern
    panels, the constrained Delaunay sewing mesher, horizontal body sections and 2D-to-3D wrapping.
  - `src/clothing/pattern-pleats.js`, `seated-pleats.js`, `pleat-physics.js`, `pleated-skirt.js`,
    `loose-surface.js`, `loose.js`: 5-column knife pleats, the 151-pass seated-lap projection, dihedral
    crease and stitch-tack springs, sharp-crease 4× display subdivision and strain/contact measurement.
  - `src/clothing/wardrobe-zmod.js`, `wardrobe-zfab.js`: CLO3D `.zmod`/`.zfab` binary importers.
  - `src/skirt/fit.js`, `src/skirt/index.js`: the 35×80 pencil-of-planes skirt guide and its pleated
    skirt geometry (geometry only; materials and weave textures stay generated game source).
  - `src/clothing/cloth-bending.js`, `fold-contact.js`: rotating-frame patch bending and spatial-hash
    vertex-triangle/edge-edge cloth self-collision, rebuilt for `SoftBody3D` in TSL and the CPU oracle.
- What was not ported: the browser drawing/editor view, the NeDO solver bridge, twill weave textures and
  the studio UI, which belong to later PRDs (PRD-1015, PRD-1016, PRD-1020).

Full upstream licence text follows.

```
MIT License

Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors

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

## Separable SSS

- Upstream: <https://github.com/iryoku/separable-sss> (`SeparableSSS.h`, medium-quality kernel)
- Licence: 2-Clause BSD, Copyright (C) 2011-2012 Jorge Jimenez and Diego Gutierrez
- Used by: the opt-in `separableSSS` pass in `@threenative/metahuman/skin` (PRD-1010)
- What was ported: the 17-tap medium-quality separable diffusion profile and the depth-aware
  bilateral accumulation, transliterated to TSL in
  `packages/metahuman/src/skin/separable-sss.ts`, which carries the full licence text and the
  required acknowledgement below.
- Required acknowledgement: "Uses Separable SSS. Copyright (C) 2012 by Jorge Jimenez and Diego
  Gutierrez."

Full upstream licence text follows.

```
Uses Separable SSS. Copyright (C) 2012 by Jorge Jimenez and Diego Gutierrez.
Uses Separable SSS. Copyright (C) 2011 by Jorge Jimenez and Diego Gutierrez.

Copyright (C) 2012 Jorge Jimenez (jorge@iryoku.com)
Copyright (C) 2012 Diego Gutierrez (diegog@unizar.es)
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

   1. Redistributions of source code must retain the above copyright notice,
      this list of conditions and the following disclaimer.

   2. Redistributions in binary form must reproduce the following disclaimer
      in the documentation and/or other materials provided with the
      distribution:

      "Uses Separable SSS. Copyright (C) 2012 by Jorge Jimenez and Diego
       Gutierrez."

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS ``AS
IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL COPYRIGHT HOLDERS OR CONTRIBUTORS
BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.

The views and conclusions contained in the software and documentation are
those of the authors and should not be interpreted as representing official
policies, either expressed or implied, of the copyright holders.

Copyright (C) 2011 Jorge Jimenez (jorge@iryoku.com)
Copyright (C) 2011 Diego Gutierrez (diegog@unizar.es)
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

   1. Redistributions of source code must retain the above copyright notice,
      this list of conditions and the following disclaimer.

   2. Redistributions in binary form must reproduce the following disclaimer
      in the documentation and/or other materials provided with the
      distribution:

      "Uses Separable SSS. Copyright (C) 2011 by Jorge Jimenez and Diego
       Gutierrez."

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS ``AS
IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL COPYRIGHT HOLDERS OR CONTRIBUTORS
BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.

The views and conclusions contained in the software and documentation are
those of the authors and should not be interpreted as representing official
policies, either expressed or implied, of the copyright holders.
```

## AnyHair solver and Ogawa Alembic writer (DSH Studio)

- Upstream: <https://github.com/baitouwuya/any-hair/tree/cd15edd88e174b45b95415b825800dbc7daa8569>
- Via Humanoit `public/hair-solver/NOTICE.txt` and `src/hair-studio/alembicExport.ts`
- Licence: Apache License 2.0, Copyright 2026 DSH Studio
- Used by: `@threenative/metahuman/hair` (PRD-1012) — the pure-TypeScript Ogawa v1 Alembic writer
  `packages/metahuman/src/hair/alembic-export.ts` and the future lazy AnyHair WASM/native solver
- What was ported: `src/hair-studio/alembicExport.ts` (Ogawa v1 writer, UE `+X`/`+Z` cm groom
  transform, groom properties and FNV-128 content keys) and the `types.ts` groom buffer contract.
- What was not ported: the AnyHair WASM binaries and solver worker (deferred to the AnyHair WASM/native
  wave). No `.wasm` or solver binary is committed by this change.

Upstream notice text follows.

```
AnyHair by DSH Studio. Copyright 2026 DSH Studio.
https://github.com/baitouwuya/any-hair/tree/cd15edd88e174b45b95415b825800dbc7daa8569
Apache License 2.0, included in LICENSE. Solver code and WASM from web/public/wasm.
Humanoit modified solver-worker.js and mesh_to_groom.js for single-worker execution in non-isolated browsers. The WASM and mesh_to_groom_64.js are unmodified.
The application also uses the same revision's web/src/alembicExport.ts and types.ts.
```
