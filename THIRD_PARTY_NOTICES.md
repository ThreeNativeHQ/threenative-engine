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

## Humanoit

- Upstream: <https://github.com/azakhary/humanoit>
- Pinned commit: `577032eaa` (2026)
- Licence: MIT, Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors
- Used by: PRD-1017 (`@threenative/metahuman/rig`, `@threenative/core` multi-weight skinning,
  `@threenative/assets` sparse morph compaction)
- What was ported, behaviour only:
  - `src/rig/reduce.js`: the exact Schur-complement branch-and-bound QP `bestFour` four-influence
    reducer, the `24`-influence workspace, the `250` neck-seam regularisation penalty and the
    `0.02 mm` displacement gate. Rebuilt in `packages/metahuman/src/rig/reduce.ts`.
  - `src/rig/multi.js`: body-ancestor facial weight budgets and `JOINTS_0..N`/`WEIGHTS_0..N`
    attribute-set layout. Rebuilt in `packages/metahuman/src/rig/multi.ts`.
  - `src/rig/morphs.js` and the vertex-count constants it reads from `src/head/archive.js`: the
    `ARK1` 51-ARKit shape archive, its `0.4 m` peak guard and sub-micrometre noise filter.
    Rebuilt in `packages/metahuman/src/rig/morphs.ts`.
  - `src/rig/sparse.js`: skinned-root hoisting, glTF 2.0 sparse `VEC3` morph accessors and
    identical animation clock aliasing. Rebuilt in `packages/metahuman/src/rig/sparse.ts` and
    wired into `packages/assets/src/passes/sparse-morphs.ts`.
  - `src/rig/influences.js`: full multi-weight `JOINTS_0..N`/`WEIGHTS_0..N` skinning on the
    Three.js adapter, including the shadow depth/distance materials and `applyBoneTransform()`.
    Rebuilt for WebGPU TSL plus classic chunks in `packages/core/src/multi-skin.ts`.
- What was not ported: the MetaHuman/DNA asset pipeline, Epic/UE tables, and every upstream
  file outside the rig helpers named above.
- Also used by PRD-1020 (`@threenative/metahuman/mcp`): the operation catalogue and limits of
  `mcp/server.mjs` (15 tools, 128-change batches with an `expected` lock, 64..2048 px captures) and
  the mutual HMAC-SHA256 loopback pairing of `mcp/bridge.mjs`, rebuilt from the PRD text in
  `packages/metahuman/src/mcp/` (the calibrator carries the handshake over HTTP and SSE).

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
- The local PRD-1004 staging tools also adapt MIT code from `services/character-body/`,
  `services/character-head/`, `services/character-rig/`, `services/character-dna/`,
  `services/character-maps/`, and `services/character-tools/`.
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
- Used by: PRD-1013's hybrid groom and lock motion in `@threenative/metahuman/hair` and the
  starter template's editable Marschner material. The hair-lock clustering, Bishop frames,
  optical-depth atlas and exposure, moving garment contact, anisotropic friction and L1 codec
  follow the MIT algorithms in Humanoit's `src/hair-studio/locks/`.
- PRD-1013 Phase 3 adapts the Surface Nets volume, silhouette-locked game LODs, weighted joint
  chains, UHP1 pose and portrait records, and `forma.hair.locks` export from Humanoit's
  `src/hair-studio/locks/` at `577032e`.
- PRD-1013's WebGPU `UHP_WRITE_PALETTE` adapts the MIT palette sampling and expansion
  algorithms in Humanoit's `src/hair-studio/locks/portrait-pose.js` at `577032e`.
- The PRD-1013 desktop C++ `UHP_WRITE_PALETTE` expander adapts the same MIT
  palette algorithms from `src/hair-studio/locks/portrait-pose.js` at `577032e`.
- The offline hair baker bundles the meshoptimizer simplifier (MIT, Copyright (c) 2016–2026
  Arseny Kapoulkine). Its full licence ships in `packages/metahuman/README.md`.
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
  - `src/clothing/{couture,couture-cut,shawl,shawl-solve,veil-fit,wrap-inertia,support-field,surface-clearance,layer-light}.js`:
    garment cuts, the Catmull–Rom shawl guide, cylindrical tension and contact, voxel train inertia,
    unilateral clearance, and area-weighted trilinear cloth occlusion, adapted in `clothing/couture`.
- What was not ported: the browser drawing/editor view, the NeDO solver bridge, twill weave textures and
  the studio UI, which belong to later PRDs (PRD-1015, PRD-1016, PRD-1020).
## Humanoit (Momentum Human Rig body engine)

- Upstream: <https://github.com/azakhary/humanoit>
- Used by: `@threenative/metahuman/body` (PRD-1005)
- What was ported, behaviour only:
  - `src/body/archive.js` and `scripts/body/pack.py`: the gzipped `FMR1` archive layout — a JSON
    table header followed by 4-byte-aligned little-endian typed arrays and RLE-quantized
    blendshape spans. Rebuilt in `packages/metahuman/src/body/momentum/archive.ts`.
  - The local staging converter in `packages/metahuman/scripts/pack-momentum.ts` ports the
    sparse transforms, deformation quantization, and UV seam remap from `scripts/body/pack.py`
    at `577032e`. Its compact FMR1 format 2 adds spatial prediction and delta coding.
  - `src/body/rig.js`: the MHR v1.2.2 evaluation core — sparse parameter transform, FK,
    6D local-rotation features, sparse one-layer ReLU MLP, RLE `int16` pose correctives and
    8-weight linear blend skinning. Rebuilt in `packages/metahuman/src/body/momentum/rig.ts`.
  - `src/body/parameters.js`, `pose-data.js` and `scripts/body/poses.py`: the 28 body sliders
    plus height, the seven balanced pose presets and their direction-matched angle table.
  - `src/body/regions.js`, `shape.js`, `creases.js`, `forefoot.js`: garment and body-part
    masks, landmarks, Catmull-Rom leg sculpting, 18-pass Laplacian crease fairing with lip
    separation, and the watertight toe-break/toe-pad forefoot carve.
  - `src/body/index.js`: the body pipeline (`evaluate`, `evaluateRaw`, grounded frames).
    Rebuilt in `packages/metahuman/src/body/momentum/index.ts`; `src/posing/translate.js` and
    `src/body/rig-controls.js` were not ported in this wave.
- What was not ported: the browser editor surfaces, `body-preview.html` and the Companion
  package downloader. The committed `packages/metahuman/fixtures/synthetic-mhr.fmr` is a
  synthetic fixture generated by `packages/metahuman/scripts/synthetic-mhr.py`, not upstream data.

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

## Momentum Human Rig (MHR v1.2.2)

- Upstream: <https://github.com/facebookresearch/MHR>
- Licence: Apache License, Version 2.0, Copyright (c) Meta Platforms, Inc. and affiliates
- Used by: `@threenative/metahuman/body` (PRD-1005); the `momentum.fmr` archive staged on the
  Cloudflare R2 shared library is a modified representation of MHR's `rig.npz` and `lod0.npz`
- Phase 3: `packages/metahuman/scripts/pack-momentum.py` adapts the MIT Humanoit
  packer at `577032e` and stages Meta’s upstream Apache-2.0 license beside the local
  archive. The native kernels in `packages/runtime-native/src/metahuman/mhr_solver.cpp`
  evaluate the same MHR v1.2.2 data.
- What was taken: the MHR v1.2.2 rig evaluation semantics (parameter transform, forward
  kinematics, pose-corrective MLP and blendshapes, linear blend skinning) and the rig/parameter
  names, as re-expressed in `packages/metahuman/src/body/momentum/`. No binary asset is
  committed to git or npm.

The upstream notice reads:

```
Humanoit body library

Momentum Human Rig (MHR), v1.2.2
Copyright (c) Meta Platforms, Inc. and affiliates.
https://github.com/facebookresearch/MHR
Apache License, Version 2.0 (see LICENSE.txt in this directory).

The momentum.fmr file is a modified representation of MHR's rig.npz and
lod0.npz. The converter packs sparse transforms, quantizes deformation
directions, remaps UV seams and stores the data in a gzip-compressed binary
archive. Humanoit evaluates these data with a JavaScript implementation and
adds authoring controls, poses, local anatomical corrections and landmarks.
```

Full upstream licence text follows.

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

PRD-1012's solver wave builds the pinned AnyHair C++ source for both WASM
variants and the opt-in desktop target. The package carries Apache-2.0 and the
upstream notice in `packages/metahuman/wasm/hair/`. ThreeNative supplies the
shared C++ bridge and TypeScript worker. The local SAFE-Hair SHF1/PIG1 adapter
adapts Humanoit's MIT parser and scalp-fitting algorithm. Research models,
templates and datasets are excluded.

## Humanoit (body measurements and bind sculpting)

The Humanoit MIT notice above applies to PRD-1006's FRMA topology and directed
half-edge sampling in `@threenative/metahuman/body`. The inverse fitter and
range calculator were implemented from the PRD's mathematical specification.
The same notice covers `src/presets/epic.js`, regional blend masks and bind
sculpt fields under `src/epic/`, and AIST survey tables and section algorithms
under `src/survey/`, adapted into the body subpath. Survey source documents
are listed in `AIST_BODY_SOURCES`. The notice also applies to the native
body frame normals and tape reduction adapted from these TypeScript ports.

## Humanoit — PRD-1017 wave 2

The Humanoit MIT notice above also covers the TypeScript ports under
`packages/metahuman/src/rig/` from `577032eaa`. The rig port adapts shared
body/face joints, fitted bind alignment, sampled body motion weighting, welded
morph normals, the damped facial translation solver and the Mixamo joint map
from `src/rig/{combined,alignment,body-fit,surface,transfer,game}.js`. The
posing port adapts Gaussian swing and Z-twist correctives, shoulder response
balancing, SKN1, two-leg support, sagittal contact and retargeting from
`src/posing/` and `src/motion/retarget*.js`. Character data is supplied by the
caller through the DNA and Momentum interfaces. Tests generate their input.

## Humanoit — PRD-1017 wave 3

The Humanoit MIT notice above also covers the paged take sampling and body
position quantization adapted from `src/motion/{sitting-stream,sitting-store}.js`
and the UHV1 container and quantization adapted from
`src/motion/voice.js` and `scripts/speech/metahuman.py` at `577032eaa`.

## Humanoit (parametric head and upper-face tissue)

The Humanoit MIT notice above covers the PRD-1007 TypeScript adaptations of
Humanoit commit `577032eaa` under `packages/metahuman/src/head/`, including the
PCA patch, head sculpt, ocular, brow recruitment, and upper-face cage algorithms,
and the local skull conversion script.

The optional skull input is BodyParts3D 4.0, © The Database Center for Life
Science, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
The builder derives an atlas from 13 bones in the [BodyParts3D release](https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html)
by welding, simplifying, registering to the scleral midpoint, and quantizing.
The caller supplies the source meshes or derived atlas.

## Humanoit (articulated extremities, PRD-1009)

The Humanoit MIT notice above applies to the extremity controls, mirrored
gestures, capture conversion, digit frames, plantar and interdigital contact,
local normal recomputation, dorsal vein and tendon chart data, disk occlusion,
nail geometry and viewport subdivision adapted from commit `577032eaa`.
The same notice covers the PRD-1009 desktop C++ articulation and soft contact
kernels in `packages/runtime-native/src/metahuman/extremities.cpp`.
The PRD-1009 visual wave adapts the keratin profilometry maps and Beer-Lambert
bed response (`src/extremities/toe-enamel.js`), the free-edge film, palm phase
and portable glTF film bake (`finger-nail-film.js`) and the studio catchlight
cards (`enamel-light.js`) into `packages/metahuman/src/extremities/nail-film.ts`
and the starter's `src/render/character/extremities.ts`.

PRD-1007 Phase 3 also adapts Humanoit's MIT neck coupling, landmark-frame
recovery, RF proportion geometry and damped balance solver at `577032eaa`.
The native head solver implements the same L-BFGS search direction and
pivoted RBF factorization used by the TypeScript evaluator.

## Humanoit (portrait eyes and cosmetics)

The Humanoit MIT notice above covers PRD-1011's adaptations at `577032eaa`
of procedural eye atlas, eyelid motion, brow and lash geometry, lip relief,
and makeup painters. The eyelash pigment model is an independent implementation.

## Humanoit (dentition and oral surface)

The Humanoit MIT notice above covers PRD-1008's TypeScript adaptations of
Humanoit commit `577032eaa`. These include the anatomical crowns, bite-plane
contact, gingival contact, jaw and tongue fitting, enamel atlas and crown shadows.
The notice also covers chromatic mouth-crop detection from `src/lips/detect.js`
and the lip material ZIP export from `src/lips/export.js`.
The personal lip wave also adapts landmark ring selection, orthographic fitting,
pose registration, surface decomposition, relief blending, the lip1 codec and
color feedback from `src/lips/{detect,fit,fit-projection,registration,surface,map,preview}.js`.
The PRD-1008 visual wave renders those adaptations in `examples/metahuman-oral`; the
tongue's crown-sphere shadow and the incisal tint in the starter's `teeth.ts` are ThreeNative additions.

## Humanoit (scan conform and photo auto-align)

The Humanoit MIT notice above covers PRD-1018's TypeScript adaptations of
Humanoit commit `577032eaa` under `packages/metahuman/src/conform/`, including
similarity registration, Gauss–Newton scan fitting, robust precision surface
loss and silhouette rasterization.
The optional native conform solve in
`packages/runtime-native/src/metahuman/conform_accel.cpp` and
`conform_accel_cuda.cu` re-implements the same normal-equation solve in C++ and CUDA.

## MediaPipe Tasks Vision

MediaPipe Tasks Vision 0.10.35 and its Face Landmarker and Pose Landmarker Full
models are provided by Google under the Apache License, Version 2.0.
PRD-1018 loads the Models v1 releases on demand. The package contains the loader.
[MediaPipe source and license](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE).

## Humanoit — PRD-1017 native wave

The Humanoit MIT notice above also covers the C++ adaptation of the Wave 2
Gaussian swing and Z-twist correctives and full-body PBIK contract in
`packages/runtime-native/src/metahuman/rig_pbik.cpp`. The desktop proof
generates its driver coefficients and skeletons in code.

## Humanoit (tailored wardrobe and mandrel jewelry)

The Humanoit MIT notice above covers the PRD-1015 TypeScript adaptations from
commit `577032eaa`: the After Hours preset IDs and outfit ordering, triangle-frame
wardrobe binding, toe support directions and ankle wale strain, mandrel sweeps,
and screen-space patch simplification. It also covers the four editable recipes
from `src/content/silver-jewelry.json`. The knit and damage atlases are generated
procedurally from code.

## Humanoit (soft-tissue dynamics and motion cache)

The Humanoit MIT notice above covers PRD-1016's TypeScript adaptations from
commit `577032eaa` under `packages/metahuman/src/dynamics/`, including the
tetrahedral tissue solver, garment pressure, viewport subdivision, and motion
cache.

## Humanoit (portrait studio and material baking)

The Humanoit MIT notice above covers PRD-1019's TypeScript adaptations at
`577032eaa` of the portrait lighting, key disk and flag, floor shadow,
optics and camera crops, studio material layouts, tagged material reader,
UV atlas dilation, static table reader, and linear PNG encoder.

## Acorn

Acorn 8.18.0 is bundled into the studio entry for reading literal JavaScript tables.

MIT License

Copyright (C) 2012-2022 by various contributors (see AUTHORS)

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

The notice also covers the C++ adaptation of the tetrahedral tissue solver
in `packages/runtime-native/src/metahuman/soft_tissue.cpp`.

## Humanoit (offline cloth motion baking)

The Humanoit MIT notice above covers PRD-1016's closest-surface and crossing algorithms
from `scripts/cloth-bake/body.cpp`, Bernstein swept-fold test from
`scripts/cloth-bake/pullover.py`, and drape quantization from `src/clothing/drape.js`
at commit `577032eaa`.

## Humanoit (studio export and project interchange)

The Humanoit MIT notice above also covers PRD-1019's TypeScript adaptations at
`577032eaa` of the project ZIP v3 layout and SHA-256 attachment store, posed and
neutral rig export paths, measurement CSV, UDIM map bundles, and Voice ZIP
layout. Studio polygon Alembic export reuses the Apache-2.0 Ogawa writer
credited above. Its polygon properties follow the
[Alembic PolyMesh schema](https://github.com/alembic/alembic/blob/1.8.9/lib/Alembic/AbcGeom/OPolyMesh.cpp).

## Humanoit (portrait photometry)

The Humanoit MIT notice above also covers the fixed portrait sampling and
iterative render-feedback algorithms adapted from `src/app/appearance/` at
`577032eaa` for PRD-1018.

## Humanoit (headless character authoring and provenance, PRD-1020)

The Humanoit MIT notice above covers the TypeScript adaptations from
`577032eaa` of the automation tool contracts, studio capture views and
package-audit fingerprint checks.
