# Kit notes: sailing

Kit-specific facts moved out of the kit `AGENTS.md`. Shared conventions: `conventions.md`.

## Ownership

This repository owns ship handling, the sea's look and tuning, `Buoyancy3D`, course order, HUD, water, and look; `src/game.ts` is portable and React mounts from `src/main.ts`.


## Start every change

`@threenative/physics/navigation` is browser-only WASM; this kit uses its analytic wave field and measured hull points instead.


## Commands and map

Four course marks around the headland, a helm and a set of sheets, 120 seconds of fair wind, and a wind direction. `src/entities/wind.ts` owns the wind: `WIND_HEADING` is the way it blows, `headingFactor(angleOffWind(heading))` is how much of full sail a heading keeps (1 downwind, 0.75 on a beam reach, 0.3 close-hauled, 0 head to wind), and the Wind Waker's `sail-speed-from-wind` card (`d_a_ship.cpp:1596-1614`) is the source of the bands. Head to wind the ship is in irons and loses way, so the player tacks across a close-hauled heading; `Ship.tacks` and `Ship.windwardMade` count it, and the masthead vane and the HUD arrow show the wind. The hull is `props.ts#createHullModel`, one extruded outline on the grid materials, scaled by `normaliseToMetres`; `conventions.ts#measureHull` reads the physics body's box and `Buoyancy3D` hull points off the node named "hull", so a different hull never needs those numbers touched by hand. `SHIP_SAILS` in `props.ts` is simulated cloth, and the sails swing round their masts to face the wind. `Ship.ts` uses `RigidBody3D` plus `Buoyancy3D`, and reads the hull's attitude off four swell samples rotated by the heading rather than leaving it to the solver: `Buoyancy3D`'s drag comes from the body's *linear* velocity and so damps no rotation at all, and a free body capsizes inside seconds. A helm and sheets are two axes, not one stick: `vector("move")` clamps its diagonal to unit length, which is right for a thumb and wrong for a ship that must hold full sail and hard over at once.

The sea is `SpectralOcean`, added with `ctx.add` so the compute registry runs its passes. It draws nothing: `src/render/ocean.ts` owns the mesh, the material, the mirror and every colour, and is the only file to edit for the water's look. The cascade buffers the vertex stage reads are the ones the CPU height query is copied from, so the hull floats on the surface that is drawn; two fields would leave the ship riding water nothing renders, with every assertion here still green.

The initial loading curtain also waits for the first finite CPU height in `src/scenes/ocean-readiness.ts`. It registers the existing startup hold synchronously, dispatches once after framework readiness, and releases on a real sample, including zero. The existing 45 s hold budget bounds the wait; timeout or compute failure emits `TN_SAILING_HEIGHT_READBACK_FAILED` before the gate fails open. Exit cancels the observer; restarts after startup use the ordinary compute lifecycle. This gate does not guarantee the timing of later throttled copies.

Five details are load-bearing. The material is `MeshStandardNodeMaterial`, not a basic one: a basic material takes no lights, so the sun on the water has to be faked with a `pow()` term, and the sea cannot agree with the hull floating on it. `normalNode` overrides `normalView`, so feed it a view-space normal or the reflection becomes a column of glare that follows the camera. The surface is a **logarithmic disc** centred on the ship, the cascade lookup adding the disc's own offset back: a square patch either ends inside the haze as a visible rectangular hem, or reaches the horizon with 300 m quads beside the hull. The ripple normals fade on the **pixel footprint** (`dFdx`/`dFdy` of the world position) and the slope they lose is spent as roughness, or every sea past 130 m is a mirror. And the CPU height is a coarse throttled copy: `readbackResolution` over the largest `patchSize` is the spacing between samples, and make that spacing wider than the waves and the ship sits at a smoothed mean sea level, hanging over its own troughs. It is also `undefined` until the first copy lands, which `Ship.ts` handles by falling back to mean sea level, and `surfaceHeight(ocean, x, z, dt)` is the call anything that floats should use rather than `sampleHeight` raw: it predicts the height from the same sample's measured vertical velocity and age. The hull additionally owns a `createHeightReconciler()` history: a new copy preserves the previous predicted height and velocity, then completes its correction over the measured interval between copies. `surfacePredictionCorrection` and `maxSurfacePredictionCorrection` report the waterline offset honestly; wave velocity and the attitude probes keep their measured inputs. `WaveField.sample(x, z, time)` returns height and normal and allocates; `heightAt(x, z, time)` is the same arithmetic without the jacobian and without an allocation — ask it for floats, splash and wake, and keep `sample` where you shade with the normal. `RippleField` is the sea answering back: a finite patch carrying only the disturbance, so add its `heightAt` to the sea height and its `foamAt` to the foam and never use it in place of a sea. It steps at display rate or the CFL limit, whichever is smaller; `speed`, `damping`, `foamHalfLife`, `current`, `step` and `maxSteps` override that, and a `step` over the limit is rejected with the limit in the message. Its rim absorbs, so `recenter` it on whatever the player is watching.

The sky is generated (`sky.ts`, `gpuSky.ts`, `atmosphere.ts`, `clouds.ts`): an atmosphere with clouds and an exponential height fog, no photograph. `Boot.load` primes the cloud noise, because a scene's `load` is the one method allowed to await and `Sailing.enter` must stay synchronous: a playtest runner reads the registry the instant `enter()` returns. Reflection is one half-res `WaterSurface3D` pass, with `markReflected` naming what the mirror may draw: it is a second draw of the world, so the sea stays off it.

Tune the sea state in `src/render/ocean.ts`, the rig and hull in `src/render/props.ts` and `src/entities/Ship.ts`, and the course in `src/scenes/Sailing.ts`. The React HUD reads published state; keep `playtests/survives.playtest.json` as smoke proof and native scenarios honest.

On a touch-primary device (`isMobile() && isTouchscreenAvailable()`), `src/render/touch-controls.ts` adds a left stick whose vector `Sailing` adds into both the helm and the sheets; keyboard is the fallback.


## Portable authoring contracts

Generated conventions call `normaliseToMetres` for authored ship scale; buoyancy owns water contact. `input.vector("move").y` is +up and means forward wind; use one explicit `-move.y` conversion.

The bridge flushes about 100 ms; keep speed/lap in state and frame feedback in Three.js.


## Optional multiplayer transport

`quality.ts` names one cost override, reported as `TN_RENDER_CHAIN_COST_OVERRIDE`: no final gather, SSGI or SSR (the frame is the water, and screen-space reflections over moving water read as smear) and no motion blur (it smeared the chase-camera ship and its sails). Kit facts: WASD or arrows steer, the left touch stick sails, `C` is a capsize test, `R` restarts. `SpectralOcean` displaces the drawn surface and answers the height query `Buoyancy3D` reads, so the ship floats on the water you see. The playtest stations `Digit1` to `Digit5` put the ship on a point of sail in one tick (run, beam reach, two close-hauled tacks, head to wind); they answer only under a playtest runner.
