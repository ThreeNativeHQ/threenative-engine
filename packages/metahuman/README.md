# @threenative/metahuman

MetaHuman head expressions for ThreeNative games: a checksum-verified OpenRigLogic evaluator
over a browser WASM build and a native C++ one, the binding-metadata contract that keeps a
prepared GLB honest about the rig it claims to drive, and the Three.js handle that drives it.

```ts
import { RigEvaluator, loadMetaHuman, validateMetaHumanAssets } from "@threenative/metahuman";

const evaluator = await RigEvaluator.create(dnaBytes);
evaluator.setLod(0);
evaluator.setGuiControls(new Float32Array(evaluator.counts().gui));
evaluator.evaluate(true);
const joints = evaluator.jointOutputs(); // deltas from neutral, 10 floats per joint
evaluator.dispose();
```

A prepared head, through the game's own asset loader:

```ts
import { loadMetaHuman } from "@threenative/metahuman";

const human = await loadMetaHuman({
  assets: ctx.assets,
  model: "metahuman/specimen.glb", // the prepared GLB
  dna: "metahuman/head.dna", // its original head DNA
  bindings: "metahuman/bindings.json", // the sidecar the preparation step wrote
  lod: 0, // source LOD, the default
});
ctx.scene.add(human.root);

human.setControls({ jawOpen: 0.4, eyeBlinkLeft: 1 }); // the aliases this specimen declares

// In the scene update, after any base/body animation, before the renderer draws:
human.update();

// On teardown:
human.dispose();
```

`human.controls` is the declared control list (alias, GUI channel, domain, default),
`human.setLod(n)` switches the mesh set and the rig together, `human.animatedMaps()` reads the
last evaluation's animated-map weights, and `human.diagnostics()` reports the backend, the pinned
OpenRigLogic revision and the live LOD. An undeclared control, a value outside its domain, an
undeclared LOD and any call after `dispose()` throw a `MetaHumanAssetError` with a stable `code`.
The model is loaded through `ctx.assets` and cloned per instance, so two characters never write
each other's face and `dispose()` frees the rig without touching the loader's geometry or textures.

## What it does

- `loadMetaHuman` binds one prepared specimen: it validates the sidecar against the rig and the
  loaded model, then drives the face from the aliases the sidecar declares. Every table it needs
  is built once, so `update()` is a straight-line pass over pre-resolved joint and morph slots.
  A LOD switch re-evaluates the current controls before the replacement mesh is shown, so it never
  shows a neutral frame.
- `RigEvaluator` loads `wasm/riglogic.mjs`, verifies the binary's SHA-256 against
  `wasm/checksums.json` before instantiating it, and returns copies of every output array.
  A stale or disposed evaluator throws instead of reading freed memory.
- `validateMetaHumanAssets({ bindings, dnaSha256, glbSha256, rig, gltf })` rejects a bindings sidecar
  whose hashes, joint names, node names, blend-shape channels, morph indices, LOD indices, control
  domains or aliases do not hold up. Failures carry a stable `code` on `MetaHumanAssetError`.
  `glbSha256` is optional: it is a preparation-time contract, and a loaded model is not re-downloaded
  to be hashed.
- `assertAssetPath` keeps a caller-supplied path inside the asset directory.

## Building the WASM

The binary is committed. Rebuild it only with the Emscripten toolchain:

```sh
source ~/.cache/emsdk/emsdk_env.sh
node packages/metahuman/scripts/build-wasm.mjs
```

`wasm/checksums.json` records the pinned OpenRigLogic commit, the `emcc` version and both
file hashes, so a rebuilt binary is never silently swapped in.

## Tests

`pnpm exec vitest run packages/metahuman` compares the WASM evaluator against the standalone
upstream evaluator on the committed synthetic DNA, drives the binding and its LOD switch against
that rig, and proves two instances stay isolated over ten create/dispose cycles. Set
`TN_METAHUMAN_SAMPLE_DIR` to add the local `Sample.dna` lane; without it that lane is reported as
skipped, never as passed.

`TN_METAHUMAN_SPECIMEN_DIR` adds the licensed-specimen lane: every neutral joint the DNA carries
is converted and compared with the exported GLB's own rest transform, to 0.1 mm and 0.1°. Without
it that lane is skipped, never passed.

`node packages/runtime-native/scripts/verify-desktop-metahuman.mjs` builds and runs the same
reference vectors through the native C++ backend; add `--sanitize` for the same contract under
AddressSanitizer and UBSan in a build directory of its own.

## Skin data (`@threenative/metahuman/skin`)

The dermal skin data layer PRD-1010 adds alongside the expression rig: the pre-integrated d'Eon
diffusion LUT, the 31-band spectral integrator, the cubic B-spline body-variation atlas, the LEAN
micro-normal bake, the 3-layer and 8-layer `DataArrayTexture` packers, the 2-byte
`(curvature, thickness)` vertex encoder, the finish/swatch schema, and the lazy Cloudflare R2
loader that verifies every skin binary against its published SHA-256. The editable TSL shader
that consumes them ships as generated source in each template's `src/render/character/skin.ts`.

```ts
import {
  createDiffusionLutTexture,
  loadMicroNormalTexture,
  loadSoftPorcelainV1,
  packDermisArray,
} from "@threenative/metahuman/skin";

const diffusionLut = createDiffusionLutTexture();
const microNormal = await loadMicroNormalTexture();
const porcelain = await loadSoftPorcelainV1();
const dermis = packDermisArray();
```

## Clothing patterns

`@threenative/metahuman/clothing` ships 2D millimetre garment pattern drafting, a constrained Delaunay
sewing mesher, the 5-column knife-pleat mesher with a 151-pass seated-lap projection, sharp-crease 4×
display subdivision, the pencil-of-planes skirt guide, and CLO3D `.zmod`/`.zfab` importers (PRD-1014).

```ts
import { createPattern, meshPattern, readZmod } from "@threenative/metahuman/clothing";

const patterned = meshPattern(createPattern("skirt"), { body, frame });
const block = readZmod(zmodBytes);
```

## Parametric body (Momentum Human Rig)

`@threenative/metahuman/body` evaluates Meta's Apache-2.0 Momentum Human Rig v1.2.2 from a
gzipped `FMR1` archive (`momentum.fmr`): the exact sparse ReLU-MLP and RLE blendshape solver, 28 body
sliders plus height, seven balanced poses, Catmull-Rom leg sculpting, 18-pass Laplacian crease
fairing and watertight forefoot carving.

```ts
import { loadMomentumBody } from "@threenative/metahuman/body";

const body = await loadMomentumBody({ url: "metahuman/momentum.fmr" });
const frame = body.evaluate({ height: 178, muscle: 25 }, "relaxed");
frame.positions; // metres, grounded, expanded render vertices
```

`body.controls` lists the 28 sliders plus height (`145–210 cm`, others `-100..100`), `body.poses`
the seven pose names (`a`, `t`, `relaxed`, `contrapposto`, `stride`, `squat`, `reach`), and
`body.regions` / `body.landmarks` the garment, body-part and landmark masks.
`body.evaluate(values, pose, { correctives, expressions, computeNormals })` returns the grounded,
sculpted frame; buffers are reused across calls, so read or copy a frame before the next
evaluation. A bad magic, truncated stream, malformed table or out-of-range bone or RLE span
throws `MetaHumanAssetError` with a stable `TN_MH_FMR_*` code.

The committed `fixtures/synthetic-mhr.fmr` is a 6 KB closed-manifold fixture over the real
127-joint / 204-parameter MHR archive layout; `pnpm exec vitest run
packages/metahuman/__tests__/mhr-rig.spec.ts packages/metahuman/__tests__/mhr-sculpt.spec.ts`
proves the solver against its dense reference vectors (0.012 mm vertex max, 0.002 mm RMS,
0.001 mm joint max, 2e-6 quaternion error) and the sculpt, crease, forefoot and pose invariants.
`packages/metahuman/scripts/synthetic-mhr.py` regenerates both fixtures.

The desktop host runs the same body API with `TN_ENABLE_METAHUMAN` enabled. It accepts the
same archive and throws `TN_NATIVE_MHR_MISSING` when the runtime lacks the native evaluator.

Stage an archive from the official Meta MHR v1.2.2 common and LOD 0 inputs with Python and NumPy.
The dry run checks the 25,000,000-byte cap and writes a local manifest for a passing archive.

```sh
python3 packages/metahuman/scripts/pack-momentum.py --source /path/to/mhr-assets --out /path/to/staging --dry-run
```

The exact LOD 0 pack currently exceeds the catalog cap. Staging keeps the upstream license
with approved-size output and performs no network operations.

Staging uses the workspace's `pnpm` dependencies to run the TypeScript converter. It writes
compact FMR1 format 2 under the cap. Omit `--dry-run` to stage `momentum.fmr`, `LICENSE.txt`,
and `manifest.json` together. The body loader supports both the legacy and compact formats.

## Hybrid hair grooms

`@threenative/metahuman/hair` prepares strand-major, 24-point fibers in metres for
`HairGroom3D`. The starter kit's `src/render/effects/hair.ts` supplies the editable Marschner
material. Add the groom to the scene and give each pass a fresh material.

```ts
const prepared = prepareHairGroom(fibers);
const groom = new HairGroom3D(prepared, (surface) => createGroomMaterial(surface, look));
scene.add(groom);
```

For garment contact, step `createLockMotion(prepared, { colliders })` at 60 Hz and pass its
`frames()` to `groom.updateFrames()`. Use `createLockField()` to track moving garment surfaces
between steps. For bone-local dense guides, pass core's `HairStrands3D` to
`createDenseGroomMotion`, add its solver directly under the scene for `WindField3D`, and call
`applySample(groom)` after compute. Remove the solver from its scene to release its compute
and readback resources, and dispose the groom to release its textures and materials.

## Stage licensed UE 5.9 character data locally

Use a licensed UE source tree at revision `6f69c116a96f7664f770d8b5cb6e05ca9cc33a09` containing the
files listed in [character-pins.json](scripts/character-pins.json). From the ThreeNative checkout,
run the staging command with Python 3.10+ and NumPy available to `python3`. Give it a new output
directory outside the checkout. Its parent directory must already exist.

```sh
pnpm --filter @threenative/metahuman stage:character stage /path/to/UnrealEngine /path/to/local-character
pnpm --filter @threenative/metahuman stage:character verify /path/to/UnrealEngine /path/to/local-character
```

Staging checks the source and output SHA-256 pins and writes `provenance.json` after the five stages
succeed. The two baked vertex maps use CUDA when the compiler and device are available, with
CPU workers as the fallback. Keep the generated character files local.

### Mesh-to-groom authoring

Import `solveMeshToGroom` from `@threenative/metahuman/hair`. Pass an indexed hair
sculpture in ThreeNative Y-up metres and an optional indexed collision head in
`options.head`. The result uses Blender Z-up metres and can go straight to
`exportAnyHairAlembicBytes`. The default render budget is 20,000 strands, with a
1.5 mm non-pin head clearance. Browsers download the verified solver when called
and use one module worker on origins without COOP/COEP. Desktop bundles select
the resident compiled with `TN_ENABLE_METAHUMAN`. Fetch its pinned source with
`node packages/runtime-native/scripts/download-deps.mjs --only anyhair`.

The SAFE-Hair bridge is available from the source checkout for local noncommercial
research. Pass a local SHF1 transfer and a scalp radius in millimetres.

```sh
node packages/metahuman/scripts/safe-hair-bridge.mjs --allow-noncommercial-research \
  /path/to/fitted.shf /path/to/new-research-output 95
```

Use a new output directory outside a Git worktree. The bridge writes marked
research data, a neutral preview and both terms files. Install any research
tooling and weights separately under their original terms.

### Measurement fitting and bind sculpting

Use `momentumBodyTopology(body, tapes)` to weld MHR render frames before measuring
them. `readFrmaTopology(bytes)` opens a locally supplied gzipped FRMA v1 with
authored tapes and a sparse bind evaluator. Both topology adapters use metres
for positions, while AIST survey levels and section profiles use millimetres.

```ts
import {
  createBodyMeasurements,
  fitBodyMeasurements,
  readFrmaTopology,
} from "@threenative/metahuman/body";

const topology = await readFrmaTopology(localFrmaBytes);
const tape = createBodyMeasurements(topology);
const evaluate = (channels: Float64Array) =>
  tape.read(topology.evaluateBind(channels).positions, channels);
const fit = fitBodyMeasurements(evaluate, new Float64Array(topology.channelNames.length), [
  { index: 0, value: 1.72 },
]);
```

Apply `evaluateBodyShape` to the fitted bind frame for survey correction, cross
sections, sculpting and final measurements. Supply a pose callback to apply
stance clearance with the game's rig. A measurement Worker can register
`installBodyMeasurementWorker` synchronously with a message port and an
asynchronous evaluator loader. Create the matching client with
`createBodyMeasurementWorkerClient` and submit fits during loading.

## Bake game hair

Call `bakeGameHairLods(prepared, { motion, fps: 30, loop: true })` for the Portrait, Near,
Mid and Crowd meshes, or call `packageGameHair(prepared, { motion, fps: 30, loop: true })`
for their GLBs, the console `portrait.bin` and the raw `locks/manifest.json` records.
The GLBs attach as a whole scene to a head socket at the scalp centre. They use metres,
+Y up and +Z forward. Crowd is rigid. The other levels use the authored clip when supplied.
Each Float32 motion key stores x, y, z displacement in metres and roll in radians for every
lock and station. Supply distinct keys for a loop.

Use `readPortraitArchive(bytes)` and `expandPortraitPalette(pose, elapsedSeconds)` to
decode UHP1 and sample its CPU reference. Each station occupies three RGBA32F texels.
Their XYZ channels contain the width axis, binormal and tangent, respectively. Their W
channels hold the centre's XYZ coordinates in portrait space.

On browser WebGPU, call `await createPortraitPaletteCompute(device, pose)` to upload the
compact pose once. Call `palette.dispatch(elapsedSeconds)` before submitting draws on the
same queue. Bind `palette.texture` as an unfilterable float texture and read each station
with `textureLoad`. Call `palette.dispose()` when the groom is unloaded. On desktop native,
use `expandPortraitPalette` for CPU sampling.

The desktop WebGPU host built with `TN_ENABLE_METAHUMAN` also supports
`createPortraitPaletteCompute(device, pose)`. Each dispatch expands the palette
in C++ and uploads it to the device queue.

### meshoptimizer simplifier licence

MIT License

Copyright (c) 2016-2026 Arseny Kapoulkine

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

## Draped couture

`@threenative/metahuman/clothing` cuts a gathered suntunic and a rectangular sunveil over a
neutral mesh with pelvis, spine and head anchors in metres. The sunveil updates its position
and normal buffers in place from a posed skin and rest-relative joint rotations. The default long
wrap and the shorter `longWrap: false` cut trim their outer guides to fit the requested fabric length
and width. A cut too small to cover the fitted crown throws `TN_MH_BAD_DOMAIN`.

```ts
import { bakeLayerLight, createSuntunic, createSunveil } from "@threenative/metahuman/clothing";

const tunic = createSuntunic(body, {
  peplumDrop: 0.28,
  materials: { gold: { color: "#b78e49", roughness: 0.35, metalness: 0.8 } },
});
const sunveil = createSunveil(body, { longWrap: true, trainDrop: 0.86 });
sunveil.update(pose, 1 / 60, [tunic]);
const occlusion = bakeLayerLight(tunic, [sunveil.mesh]);
```

Suntunic slots are `bodice`, `shorts`, `peplum`, `pleat`, `cascade`, `belt`, `gold`, and
`sunstone`. Sunveil slots are `veil`, `mantle`, `wrap`, `lining`, `hood`, `train`, `chiffon`,
`gold`, and `sunstone`. Each mesh returns indexed groups by slot and caller-supplied finish
descriptors for the game's own materials. The occlusion baker returns one darkening weight per
receiver vertex, which the game can upload as a vertex attribute.

### Paged rig motion and speech

`@threenative/metahuman/rig` can sample baked takes through a caller-supplied
async page loader. Store `pageKeys` consecutive keys per page, with a shorter
last page. Key zero is capture frame zero, then every `keyStride` frames,
including the final capture frame if the last interval is shorter. Store
body and face XYZ in metres with `packMotionPositions`. For groom motion,
store one `packLockMotion` packet per key and set `hairLocks` in the layout.
A page producer can keep its hair simulation checkpoints alongside the baked
keys in its store.

```ts
import { bakeSpeechToFace, createPagedMotionStream, readUhv1 } from "@threenative/metahuman/rig";

const stream = createPagedMotionStream(layout, (page, signal) => store.read(page, signal));
const pose = await stream.sample(timeSeconds);
stream.dispose();

const face = readUhv1(await bakeSpeechToFace(pcm16k));
const facialWeights = face.sample(timeSeconds); // In face.channels order.
```

The stream keeps two pages in memory and samples the same boundary key from
either direction. A new seek rejects an unfinished seek with `AbortError`.
Dispose the stream at teardown and pass the supplied abort signal to page I/O.

The built-in speech provider estimates jaw opening and mouth rounding from mono
16 kHz PCM. To supply model inference, pass an `ISpeechToFaceProvider` to
`bakeSpeechToFace`. Its output is a named, frame-major weight table at 50 fps.

### Parametric head sculpt and upper-face tissue

`@threenative/metahuman/head` consumes a caller-supplied FACE v1 archive and its
welded neutral template. Template positions and fitted output are in metres.
Precision offsets and landmark gestures are in millimetres. Joint displacement
output is in FACE bind centimetres.

```ts
import { createHeadSculpt, readFaceArchive, readSkullAtlas } from "@threenative/metahuman/head";

const face = readFaceArchive(faceBytes, { anchor, triangles });
const skullAtlas = readSkullAtlas(atlasJson);
const head = createHeadSculpt(face, { skullAtlas });
const pose = head.fit({
  anatomy: { left: { lidUpper: 25 } },
  expressions: { eyeBlinkR: 1 },
  muscles: { frontalMedialL: 0.3 },
});
```

Supply the skull atlas to use the volumetric solver. With expression rig tables
and no atlas, muscle activation uses guarded projection onto FACE joint actions.
`createHeadTissue().inspect()` provides the cell volume and convergence statistics.
From the workspace root, build a local atlas from the original BodyParts3D 4.0 OBJ
directory with `pnpm exec tsx packages/metahuman/scripts/build-skull-atlas.mjs
<obj-directory> <atlas.json>`. Use `--check <atlas.json>` to validate an atlas
without rebuilding it. The atlas derives from BodyParts3D, © The Database Center
for Life Science, CC BY 4.0.

## Articulated extremities

Import from `@threenative/metahuman/extremities`. Supply digit charts with
welded vertex IDs, proximal-to-distal joint centers, and dorsal directions.
Use `momentumBodyTopology` for an MHR body or `unpackFrmaTopology` for a
locally supplied FRMA body. Chart positions and joints use ThreeNative metres.
Use the body pipeline's `cleanBind` hook for rest-space sculpting and finish
contact on posed welds before computing body normals and measurements.

```ts
import { evaluateExtremities } from "@threenative/metahuman/extremities";

const feet = evaluateExtremities(topology, posedWelds, posedDigitCharts, {
  toeCurl: 70,
  toeCompliance: 100,
  padCompression: 65,
}, { floor: 0 });
```

`createNailPlate` fits a closed plate to a posed distal skin chart and checks
it against the chart's triangles. `createExtremityViewport` returns its own
`display` buffers for toe rounding and nail-seat refinement. Keep the body
topology and welded positions as the inputs for simulation and export.

Use `balanceHeadProportions(face, head, settings)` to fit the six RF ratios.
The FACE archive must include its blink, smile and jaw expression rig. The
result includes the fitted settings and residuals. Set `target` to
`"studio"` or provide six custom ratios to use a different reference.
The solve preserves the authored expression settings and checks rest, blink,
smile and jaw-open geometry before accepting an edit.

Use `createHeadCoupling(face, registration).evaluate(bodyFrame, headFrame)`
with a rest-space body frame. The registration maps four FACE landmarks and
the complete collar boundary to body vertex IDs and matches the 27 common
joints by name. Supply `registration.faceJointNames` for archives without joint
names. The result gives body-space head and accessory positions and joint
positions in metres. Keep the body mesh’s seam vertices when assembling the
meshes. When the body frame already includes a sculpted head, pass the previous
FACE frame to `evaluate` to recover the head frame without counting that sculpt
twice.

### Portrait eyes and cosmetics

Import `@threenative/metahuman/head/portrait` for corneal globes, procedural or
WebGPU Creator eye atlases, eye motion, forehead-bound brow ribbons, lash
geometry and coverage, lid sampling, and makeup masks. Geometry and landmarks
use metres, while corneal centres, iris radii, and sampled lid heights use
millimetres. The starter template's `src/render/character/eyes.ts` and
`makeup.ts` contain the editable render materials.

Use `eyeMotion(seed)` to generate a frame and `portraitEyeControls` with
`human.controls.map(({ alias }) => alias)` to combine it with authored facial
controls before calling `human.setControls()`. Pass the posed welded head
positions to the brow binding's `update()` after the head rig evaluates.

The template's `createPortraitEyeTextures` uploads an atlas into an sRGB
pigment texture and an optional linear detail texture for `createEyeMaterial`.
Use the same millimetre centre for `buildCornealSphere` and the material's
`centreMm`. Assign `eyeMotion`'s pupil output to the material's live pupil uniform and
assign the 33 results of `sampleEyeLids` to `eye.lids.value`.
`createMakeupMask` uploads the R or RG masks from `paintMakeup`.

### Procedural dentition

Import `buildDentition`, `trackDentalJaws`, and `fitTongue` from
`@threenative/metahuman/head/dentition`. Build the indexed arches once per
identity edit. Pass the head sculpt's neutral `open` positions and three
non-crown FACE vertex IDs for each of `FACIAL_C_TeethUpper` and
`FACIAL_C_TeethLower` to `trackDentalJaws`. For each evaluated head frame,
call `tracker.pose(frame.positions, dentition)` and apply the resulting jaw
matrices to the corresponding vertex ranges. Pass the raw animated lower
matrix and the solved matrices to `fitTongue` with the animated oral positions
and their local triangle indices and tooth UVs. Mouth coordinates are in metres.

`createDentalSurface(dentition)` prepares the indexed mesh and its 512² pigment,
normal and roughness maps. Pass the surface to the starter's
`src/render/character/teeth.ts` material factory, together with a lip aperture
and the spheres from `createCrownShadows(dentition)`. Update the surface and
spheres with the same solved matrices via their `pose(jaws)` methods. The
aperture, spheres and posed geometry all use the same head-local coordinates.
`bakeEnamelGlb(surface)` embeds those surface maps and vertex colors in a GLB.
Call `surface.dispose()` to release the geometry and textures when finished.

## Scan and photo conform (`@threenative/metahuman/conform`)

Pass imported indexed OBJ or GLB positions and triangles in ThreeNative metres
to `conformScan`. For matching topology, keep the template's vertex and triangle
order. For a custom scan, supply corresponding scan and template vertex anchors.
The fitting callback can evaluate an installed body or head model, and may
supply its analytic Jacobian. Return posed positions in the same topology order.
Use `conformLinearScan` with a serializable identity basis to run the fit on a
browser module worker or on the CPU in a host without workers.

`autoAlignPhotos` takes camera guesses, normalized image landmarks and optional
512-row silhouettes. Supply outline contacts to fit selected profile vertices
to the corresponding mask edges. Map each observation to a template vertex or to a model
feature such as an iris boundary point or an eyebrow sample. Supply one ordered
control array for the character across all views. `createMediaPipePhotoDetector`
can generate these observations on a browser with canvas support. Its
`view(image, kind, camera, bindings)` method maps model landmarks to the supplied
bindings. Supply `mirroredLandmark` for a flipped face retry. For a midline
feature, set it to the original landmark index. It loads the pinned MediaPipe
SDK and verified model weights on first
use. Call `close()` when finished with the detector. The solvers also accept
observations generated offline.

## Tailored wardrobe

The `@threenative/metahuman/clothing` entry exposes the headless wardrobe
catalog, editable material slots, and neutral-space garment fitting. Set a
finish through its slot while keeping the same mesh and fit anchors.

```ts
import {
  describeTailoredGarment,
  fitTailoredGarment,
  garmentBinder,
} from "@threenative/metahuman/clothing";

const recipe = describeTailoredGarment("jacket");
const jacket = fitTailoredGarment(recipe.id, neutralBody, {
  ease: 0.01,
  materials: { shell: { color: "#37314b", roughness: 0.72 } },
});
const posedParts = jacket.pose(posedBodyPositions);
const bytes = garmentBinder(neutralBody, jacket.parts, bones);
```

The binary exporter embeds the scalar PBR factors and skin palette. Material
map references remain available on the returned bake parts for a caller's
texture pipeline. The custom GLB conformer reads mesh coordinates, triangles
and UVs from a self-contained file.

`wardrobeAssetCatalog()` supplies Asset Library descriptors for each preset,
with grouped fit controls, per-slot finish controls, and copyable bake calls.
For shoes, pass left and right ankle/shin frames to `pose` on a fitted
footwear cut, using rotations relative to its bind pose.

## Soft tissue and garment pressure

Use `@threenative/metahuman/dynamics` with the welded body surface in metres.
Call `shapeTorso` on the fitted bind frame and use its settled positions during
skinning. Then call `torso.poseTorso(frame, time)` on fresh skinned frames. Chest
and glute patches use `spine_04` and `pelvis` respectively. Each patch supplies
its centre and stable skin vertex IDs with normalized tangent, vertical, and
attachment coordinates.

Use `createDynamics({ positions, triangles }, bands)` on that same welded
topology. A waistband or cuff supplies its affected body vertex IDs and either
a bind-space height or body edge segments seeded by the garment's skin anchors.
Supply dimensionless loads and optional per-vertex contact fractions when stepping.
Time is in seconds and band recovery is in milliseconds to 99% release.
Use the returned `refinement` for viewport drawing and the base `positions` for
welded geometry consumers. For offline playback, pass the dynamics and torso
cages to `bakeMotion` as state providers, and read the v2 cache with `openBake`
using the same fitted mesh and joint count.

### Portrait studio and material bake

Import `@threenative/metahuman/studio` for Super-35 crop framing, 120 Hz
preview-scale decisions, UE 5.9 tagged material-instance inspection, and
UV-space baking. The starter kit provides editable lighting and contact-shadow
source under `src/render/character/`. Its existing post pipeline accepts the
options returned by `studioQualityOptions` and reports the resulting look.

```ts
import { bakeOutfit, studioFigure, studioUvRaster } from "@threenative/metahuman/studio";

const figure = studioFigure(welded, baseIndex, splitUvs, splitIndices);
const raster = studioUvRaster(renderer, { baseColor, roughness, metalness, tangentNormal });
const { png } = await bakeOutfit(figure.uvSplit, raster, { resolution: 2048, tiles: 2 });
figure.dispose();
```

The caller supplies the surface's TSL nodes. The baker writes three RGB8 PNGs
in BaseColor, roughness/metalness, and tangent-space normal order. It stores
numerical texel values without a canvas or a color profile. Pack UDIMs
side-by-side in the UV atlas and pass `tiles: 2` to keep seam padding inside
each tile. Use `readMaterialInstance` for uncooked tagged packages up to 32 MiB.
It returns referenced asset paths without loading them.

#### Acorn license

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

### Offline cloth motion certification

From the repository root, build the C++17 contact tool and pack the keys from an existing
cloth solve:

```sh
cmake -S packages/metahuman/cpp/cloth-bake -B /tmp/tn-cloth -DCMAKE_BUILD_TYPE=Release
cmake --build /tmp/tn-cloth --parallel 6
pnpm exec tsx packages/metahuman/scripts/cloth-bake/bake.ts /tmp/tn-cloth/tn_cloth_bake motion.json > motion.i16
```

The input contains `poses` (posed reference cut), `solved` (solver output), and `body`
(wearer surface), each an array of flat XYZ keys in metres. `triangles` and `bodyTriangles`
specify fixed triangle indices across the loop. Give the wearer a closed surface with outward winding. The result
contains one little-endian signed Int16 per coordinate per key, in key order, at 0.01 mm
resolution relative to the corresponding posed cut. The headless
`@threenative/metahuman/clothing/bake` subpath exposes `bakeClothMotion` for a caller's
own contact query and `readDrape` for reconstructing a key.

The baker checks the decoded keys for wearer crossings and gaps below −0.1 mm. It checks all
interpolated spans, including the last-to-first span, for swept folds using a conservative
Bernstein bound. It fails if the bound cannot certify a span. The wearer crossing test uses
noncoplanar segment–triangle intersections at the stored keys.

Configure with `-DTN_ENABLE_CLOTH_BAKE_CUDA=ON` for GPU queries. Set
`CMAKE_CUDA_ARCHITECTURES` to your device's compute capability without its decimal point
(`75` on an RTX 2080) and set `CMAKE_CUDA_COMPILER` if nvcc is outside PATH. The audit uses
the threaded CPU BVH when built without CUDA or when the CUDA driver/device is unavailable.

### Lip contours and material maps

Import `traceLipPixels` and `exportLipMaps` from
`@threenative/metahuman/head/lips`. Pass the detector a tight RGBA8 mouth crop
with both corners visible. It returns `open`, confidence and four paths in
top-left-origin crop pixels. The inner paths coincide at the contact line
when the mouth is closed.

Pass the exporter a decoded 512×256 RGBA8 detail chart and its source label
(`"photo"` or `"generated"`). The channels store height, pigment variation,
roughness and wetness in that order. The ZIP contains five linear PNGs,
including a tangent-space +Y normal, and `material.json` describing how to
read the maps. It contains only material data derived from the chart.

`detectLip(photo, provider)` also accepts a caller-owned face detector through
`ILipLandmarkProvider`. Return MediaPipe-indexed landmarks as normalized image
coordinates, with x and y increasing rightward and downward, or return
`undefined` to use chromatic detection. The provider loads the vision model and
decodes the photo if its detector needs a separate input type.

`fitLips` takes the four ordered vertex paths of the caller's head topology and
an evaluator for its sliders and motion poses. Use the same index space for
the paths, triangle buffer, pins and evaluated positions. For a FACE sculpt,
the evaluator applies neutral, bilateral blink, bilateral smile and
`jawOpen: 0.65` to the same anatomy settings. Also supply
`evaluatePhotoPose` when fitting a distinct expression. Pass `fit.registration`
to `captureLipMap` to compensate for horizontal displacement as the lips turn.
For an aligned crop, `await captureLipMap(photo, trace)` estimates the map
directly. The result contains two editable lip colors and a `lip1:` scalar
detail string, which you can pass directly to `exportLipMapZip(look.lipMap)`.
An optional preview can refine the two colors in three passes, and an optional
relief provider can contribute high-pass height from the scalar chart.

### Studio interchange

`@threenative/metahuman/studio` exports the current visible character as posed
GLB, OBJ, or a static Alembic polygon sample. `studioGlb` can also export a
neutral rig with motion clips or a neutral 52-joint game rig. Its `atlases`
option takes a map from the source mesh materials to their baked RGBA8 maps.
The pixel arrays are top-down linear raster output from `studioUvRaster`.
Run `dilateStudioMaps` on the three maps before packaging them. For UDIM bundles
pass the face and optional body tile separately to `studioUdimZip`.

`studioMeasurements` writes the character measurement table as CSV.
`studioVoiceZip` bundles a rig animation with the source recording.
`readHumanoitProject` and `writeHumanoitProject` exchange editable v3 projects
with SHA-256-addressed attachments. Set `epic: true` on asset exports when the
source uses Epic data. Project archives use the project document's engine field
for this attribution.


## Headless character recipes

Generated games register `threenative-character` through the core MCP shim. To
serve an existing folder directly, install `@threenative/metahuman` and launch
`threenative-character-mcp <workspace>`. The `character://guide` resource describes
the editing and preview workflow.

Version 1 `.tnchar` and `.humanoit` recipes are UTF-8 JSON. The required keys are
`version: 1`, `mesh` with packed XYZ `positions` and triangle indices in
`triangles`, and `controls`. A control has an `id`, `value`, `min`, `max`, and a
packed XYZ `delta` of the same length as the mesh positions. It can also have a
`label`, `group` and `unit`. An empty control array supports static projects.
Use metres with +Y up and +Z forward. Garment and groom tools attach prefit,
indexed surfaces in the same coordinate frame.

Fit previews use registered scans on the same vertex and triangle topology.
Capture produces a flat-color offscreen preview. Export writes a static GLB
with the posed base mesh, groom and garment layers. Supply a new name to
save a copy or export. Saving the active file checks whether its contents
changed since opening or saving in this session.
