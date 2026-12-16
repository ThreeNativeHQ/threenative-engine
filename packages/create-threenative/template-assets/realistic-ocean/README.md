# Realistic ocean for ThreeNative

An opt-in, editable open-ocean composition adapted from
[Noniv/web-ocean](https://github.com/Noniv/web-ocean) (MIT, pinned at
`a07c7fd522ef0a897601c114f927a49d93d95520`). It reuses ThreeNative's `SpectralOcean`
FFT, `WaterSurface3D` mirror and compute lifecycle. Local fluid interaction is off by default.
Use a matching version of `@threenative/core` for the ripple map and physics options.

## Install into an existing game

From the game's root:

```sh
node node_modules/create-threenative/template-assets/realistic-ocean/install.mjs
```

From an engine checkout: `node packages/create-threenative/template-assets/realistic-ocean/install.mjs /absolute/path/to/game`.

This copies source and the upstream MIT notice into `src/`, refusing to overwrite anything that
exists. There is no runtime dependency and no new `threenative` command. Copying the bundle's `src/`
by hand does exactly the same thing. **Keep `src/render/REALISTIC-OCEAN-LICENSE.txt` with the source.**

To remove it, delete the files the installer added and undo your edits. Nothing else changed.

## Ultra Water

The same installer includes an editable WebGPU adaptation of
[IanCadle/Ultra-Water](https://github.com/IanCadle/Ultra-Water/tree/30ea65ecb0a66b137aa200d099965634bdd84d51).
Keep `src/render/ULTRA-WATER-LICENSE.txt` alongside it. Choose one factory per body of water.

### Float a body

Append `?physics=1` to the beach URL to drop a striped buoy. In a game with the existing
`rapier()` plugin, register each dynamic body once. Use local hull points in metres and a
mass in kilograms. Keep `Buoyancy3D` off for that hull so lift is applied once.

```ts
import { FluidForce3D } from "@threenative/physics";
import { createUltraWater } from "./realisticOcean.js";

const sea = createUltraWater(ctx, {
  preset: "tropical",
  physics: { enabled: true, simulationRadius: 30 },
});
if (sea.physics) {
  const coupling = new FluidForce3D({
    body, fluid: sea.physics, drag: 1.5,
    hullPoints: [{ position: [0, 0, 0], spacing: 1.2 }],
  });
  // Call coupling.dispose() when removing this hull.
}
```

Use `sea.follow(x, z)` to centre the patch. Wait for a valid `sea.physics?.sample(x,z)` before
releasing a body. No force acts outside the radius, over dry shore or before the first FFT copy.
`buoyancy`, `drag`, `wakes`, `impactSplashes` and `twoWayInteraction` default to true when enabled.
Set `twoWayInteraction: false` to read waves without disturbing them. Use `physics.ripple` for
resolution, damping, current and foam lifetime. The solver models surface waves and flow in a
local height field. Ultra Water and Realistic Ocean reuse one spray burst for the latest impact.

Clearwater shares its existing ripple grid. Sailing and coastal water accept the same physics
options directly in `createOcean(options)` and expose `ocean.physics`. Use the third argument of
`addCoastalSea` for the coastal starter. Keep the existing ocean clock running in each case.

### Run the captured beach

From the repository root run `pnpm --dir packages/create-threenative exec vite template-assets/realistic-ocean`.
Open the local URL in a WebGPU browser. Keys 1–5 select beach, dive, shallows, open ocean and sunset.
R switches to rust orange and T restores tropical. The preview in [beach.js](beach.js) imports the
same factory the installer copies. Its camera, lights, sky, rocks, terrain and fixed 1280 × 720
canvas belong to the preview. Inside a game use the scene context directly.

```ts
import { createUltraWater } from "./realisticOcean.js";
import { SEA_STATE } from "./render/realisticSea.js";

// Use the same bed function when building the terrain mesh.
const bed = (x: number, z: number) => (x - 19 + 2 * Math.sin(z * 0.14)) * 0.066;
const sea = createUltraWater(ctx, {
  preset: "tropical", sun: [-5, 4, 3], reflection: false,
  state: { ...SEA_STATE, waveHeight: 1.55 },
  underwater: true, spray: 9000, spraySize: 0.022, caustics: 1.28,
  shore: { extent: 260, resolution: 512, heightAt: bed, amplitude: 0.5, wavelength: 21 },
});
ctx.every(() => sea.follow(ctx.camera.position.x, ctx.camera.position.z));
// To light the seabed during a dive, multiply its base colour node by sea.receiverLight(positionWorld).
```

The signed bed elevation is in metres relative to Y=0. The square bake is centred at the world
origin and needs dry and wet samples. An optional `shore.obstacle(x,z)` raises the bed for ray
travel and shelter only. The preview uses this for the surf rock. Omit `shore` and `spray`
for open water. At 512 samples or more the disc gains extra rings and segments for breaking crests.
Buoyancy combines the delayed spectral height with both breaker trains at the query position.
It does not invert horizontal displacement.

Use `sea.setPreset("clear", { turbidity: 0.035 })` to update optics without rebuilding waves.
Presets are clear, tropical, toxic green, purple, rust orange and murky brown. Absorption, scatter
and foam use linear RGB triples. Set wind, swell and wave height through `state`. The options
`choppiness`, `timeScale`, `reflectionScale`, `shore.speed` and `shore.steepness` are independent.

Spray, underwater fog and caustics default off. Positive `caustics` (up to 2) enables opaque
colour refraction and a refracted FFT grid at 1.5, 4 and 10 metres. With the pass off, depth
and a sand colour approximate the bed. For a sky mesh set `sky.visible = !sea.submerged`
each frame. The underwater mode restores prior fog and background on surfacing or disposal.
The donor's WebGL rendering loop, post stack, GUI and island are outside the installer.

## Sierra Water

Use the same installer. Keep `src/render/SIERRA-WATER-LICENSE.txt` with the MIT adaptations
of the wind spectrum, underwater light transport and polarizing filter from
[Rehan’s Sierra Water](https://patch.gg/rehan/sierra-water) at `f154e614c21097bb628c3a3f6ab4616e44db8ed8`.

```ts
import { createSierraWater } from "./realisticOcean.js";

const lake = createSierraWater(ctx, { wind: 0.94, direction: 0.48, polarizer: 0.2 });
// Supply a lit bed and a scene environment for the transmitted and reflected light.
lake.follow(x, z); // update when the camera moves
lake.setConditions({ clarity: 1.2, sediment: 0.08, current: [0.38, 0.15] });
// On teardown
lake.dispose();
```

Wind (0–1.5) and direction (radians from +Z toward +X) set the spectrum at creation.
Clarity (0.4–1.6), polarizer and sediment (0–1), and horizontal current in m/s can change live.
The current moves the wave field and drives optional local physics unless you set
`physics.ripple.current` separately. To drive a patch from an external Sierra hydro simulation,
pass `{current: [sample.vx, sample.vz], sediment: sample.turbidity}` from its `sample(x, z)`
to `setConditions`. This applies one flow across the lake. The upstream terrain erosion,
river grid and artwork are outside this adaptation.

The lake uses three 64² FFT grids, reuses the shortest grid for crossing ripples and skips
persistent whitecap computation by default. Choose a positive `whitecapCoverage` for a rougher
lake. The refraction capture still runs. Enable `reflection` for a planar pass or
`physics: {enabled: true}` for local interaction. Both cost extra.

Run the beach preview above with `/?sierra`. Keys 1–3 select the waterline, gravel and
reflections. P enables the polarizer and O removes it. Try `/?sierra&dusk` for sunset,
`/?sierra&current` for moving water with repeated ripple impulses, or `/?sierra&baseline`
for Ultra Water with matched wave height. The preview downloads CC0 environments and surfaces
from Poly Haven on demand. The installed game source makes no requests for them.

- [Lago di Sola](https://polyhaven.com/a/lago_disola) by Andreas Mischok
- [Lakes](https://polyhaven.com/a/lakes) by Sergej Majboroda
- [Dry River Pebbles](https://polyhaven.com/a/dry_river_pebbles) by Amal Kumar
- [Rock Boulder Dry](https://polyhaven.com/a/rock_boulder_dry) by Dimitrios Savva and Rico Cilliers

## Add a sea to any game

```ts
import { createRealisticOcean } from "./realisticOcean.js";

// Inside Scene.enter(ctx):
const sea = createRealisticOcean(ctx, { sun: [0.4, 0.8, 0.3] });
sea.reflect(island); // only what you name appears in the planar mirror

// Each frame, or whenever the viewed position moves:
sea.follow(camera.position.x, camera.position.z);
sea.wake(ship.x, ship.z, forwardX, forwardZ, speed01); // optional hull wake and wash
const height = sea.sampleHeight(ship.x, ship.z); // undefined until a GPU copy lands, never zero
```

Do not also `ctx.add` `sea.ocean` or `sea.maps`: the call already registered each once, and a second
registration would dispatch the simulation twice. Keep `sea.mesh` an untransformed scene-root child.

## Swap it into the sailing kit

Five edits to `src/scenes/Sailing.ts`: import `createRealisticSea`, `createRealisticMaps` and
`createRealisticWaterMesh` from `../render/realisticSea.js`, then replace

```ts
const ocean = ctx.add(createOcean());
const sea = createWaterMesh(ocean, new WaterSurface3D(SEA_MIRROR), { software });
```

with

```ts
const ocean = ctx.add(createRealisticSea());
const maps = ctx.add(createRealisticMaps(ocean));
const sea = createRealisticWaterMesh(ocean, maps, new WaterSurface3D(SEA_MIRROR), { software });
sea.setSun(
  [SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z],
  // The key light's radiance, so light through the crests is the scene's own sun.
  [sun.color.r * sun.intensity, sun.color.g * sun.intensity, sun.color.b * sun.intensity],
);
```

`scripts/realistic-ocean-consumer.ts` in the engine repository applies these edits, including the `#sea` field type and the removed `createOcean` and `createWaterMesh` imports, to a fresh
scaffold, and reverses them byte for byte.

## What it adds to a plain spectral sea

- **A real sea state.** A fetch-limited JONSWAP wind sea with Donelan-Banner spreading, a separately
  directed swell and capillary dispersion, scaled to the `waveHeight` you ask for (measured on the
  grid, so changing resolution changes detail and never height). It is handed to `SpectralOcean` as
  its `energy` curve, a backward-compatible option; without it the Phillips default is unchanged.
- **Three cascades** (256 / 48 / 9 m on a 128 grid): a swell, a chop and ripples down to 14 cm in one
  frame. These are tuning, not requirements.
- **Slope-moment filtering.** A pixel too far away to resolve the short waves inside it does not drop
  their slope: the variance they carry (integrated from the same spectrum) becomes roughness, so the
  sun's glitter path widens with distance instead of vanishing or shimmering.
- **Whitecaps that remember.** Foam grids in the waves' own coordinates, fed by the Jacobian of the
  horizontal displacement and decaying with a half-life you set. A teleport cannot desynchronise
  them, and `reset()` clears them.
- **Backlit crests**, a hull wake and waterline wash, and the planar mirror of what you name.
- A standard node material, so the scene's own light, shadow, environment reflection, fog and tone
  mapping apply. Nothing here installs a sky, fog, exposure, bloom or tone mapping.

## Limits of createRealisticOcean

Use createUltraWater for shoreline surf and underwater views. Neither factory provides volumetric transmission or an anisotropic glitter lobe (the filtered roughness is isotropic). Foam
repeats with its cascade's patch. A software rasteriser gets a cheap material with no shading
detail, so its height copy lands.

## Where each decision lives

| File | Decision |
| --- | --- |
| `src/render/realisticSpectrum.ts` | Which wavelengths carry energy, and from where |
| `src/render/realisticSea.ts` | Cascades, sea state, colours, glitter, foam, wake, mesh |
| `src/render/realisticSeaMaps.ts` | The derivative and foam grids, and how long foam lasts |
| `src/realisticOcean.ts` | The one-call factory and its lifecycle (not appearance) |

Repository checks:

```sh
pnpm exec vitest run packages/create-threenative/__tests__/realistic-ocean*.spec.ts
```
