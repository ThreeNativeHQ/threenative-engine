# PRD-1031: a realistic GPU meadow, with grass, bushes and trees

Status: done. Reference: João's `webgpu-grass-and-bushes.html` (2026-12-23).

## Problem

`GrassField3D` streams blade instances from the CPU and leaves the whole look to the game. A
realistic, dense, first-person meadow needs hundreds of thousands of blades with almost no JS per
frame, and bushes that hold up close. João asked for the HTML demo as an engine abstraction that
"looks the same as the html", is "blazing fast", and is "super flexible like on the html, colors,
variations, etc" for "a wide range of games".

## Decision

- **Core owns the mechanism.** `MeadowGrass3D` and `LeafFoliage3D` cull, thin, pick a level of
  detail and draw on the GPU through one shared base (`gpu-scatter.ts`). JS writes a few uniforms
  and makes one `compute` call a node each frame. Every shape, color and material comes from a `look`.
- **`@threenative/procedural-environment/meadow` owns the look.** `meadowGrass()` and
  `meadowFoliage()` give the HTML's look by default. Every number and color in it is an option.
- **Plants are assets.** `bakeMeadowPlant` writes five GLBs. They live in the shared library, not in git.

`GrassField3D` stays: it is the WebGL2 path and the path for a game's own blade shader.

### Phase 1: grass, bushes and parity with the HTML

- [x] `MeadowGrass3D` and `meadowGrass()` draw the HTML's meadow on the owned engine.
  Result: no Three.js fallback. The engine now accepts a varying that reads a `Fn` variable
  (`tsl_varying_from_variable`), which removed the only fallback.
- [x] `LeafFoliage3D`, `meadowFoliage()` and the ground shade draw its bushes, trees and shade.
  Result: RMSE against the HTML is 0.020, 0.029, 0.015, 0.041 and 0.022 at the five poses.
- [x] The web glTF loader copies `extras` to `userData`, as three's loader does.
  Result: `gltf-loader-web.spec.ts`. The native loader does the same (`gltf_hierarchy_test`, 0 differ).

### Phase 2: flexible for many kinds of game

- [x] Every color, plant kind, proportion, mix and bloom is a live option, with named style presets.
  Result: `meadow.spec.ts` and the playtest change style and season while the scene runs.
- [x] Leaf colors, seasons, leaf shapes and sway are live options for each plant.
  Result: spring, blossom, autumn, winter and alien seasons captured from options alone.
- [x] Characters push the grass aside. Density and detail change while the game runs.
  Result: `gpu-meadow.spec.ts` covers the pushers, density and detail uniforms.

### Phase 3: assets

- [x] Five plants bake with validated options, material slots and Asset Library controls.
  Result: fullness, leaf tint and bark tint change the kit in the viewer and in the exported GLB.
- [x] The five GLBs are published to the shared Cloudflare library.
  Result: 5 created on 2026-12-24, all with a preview and cooked entries. The seeder now cooks each
  model first, because the library refuses a model with no cooked entry. A cooked plant keeps its
  leaf and stem lists.

### Phase 4: proof

- [x] A fresh visual judge compares the five poses with the HTML.
  Result: SAME at all five poses, verdict NEUTRAL, PASS, confidence HIGH.
- [x] GPU time, JS time and draw calls are measured against the HTML on one GPU.
  Result: see the table below.
- [x] The native desktop host draws the scene.
  Result: the playtest passes on the packaged native player (RTX 2080, Vulkan) with the owned engine.
- [x] Unit tests, a playtest scenario, the capability manifest, typecheck, lint and docs checks pass.
  Result: 7285 tests pass in 524 files. The browser playtest, typecheck, lint, quality, budgets and
  docs checks exit 0. All ran locally on 2026-12-24. GitHub CI did not run.

### Phase 5: the GPU frame costs no more than the HTML's

- [x] A canvas frame whose output step changes nothing draws in 8-bit color and resolves into the canvas.
  Result: `Renderer::drawsCanvas`, test `canvas_frame` (red without it). It matches three's own rule.
- [x] A 4x frame resolves its depth only when something reads it.
  Result: same test. A render target that samples the canvas depth gets this frame's depth.
- [x] Near blades and near leaves take the engine's depth prepass, through `material.depthPrepass`.
  Result: tests `prepass eligible` and `meadow.spec.ts`. Farther levels lose time with it, so they do not ask.
- [x] Leaves draw before grass at each level of detail, so a bush hides the blades behind it.
  Result: `gpu-meadow.spec.ts`.
- [x] A fresh visual judge compares the frames before and after.
  Result: judge PASS, NEUTRAL at all five poses, no sky banding. Still frames only, so motion was not judged.

## Acceptance criteria

- [x] AC-1: the engine scene looks the same as the HTML at five poses (visual judge verdict).
  Result: judge PASS. The later draw-order and asset changes moved the frames by RMSE 0.0035 or less.
- [x] AC-2: vegetation costs 8 indirect draws, whatever the size of the meadow.
  Result: 8 vegetation draws, plus ground and sky. Phase 5 adds 2 depth-only draws for the near level.
- [x] AC-3: the GPU frame costs no more than the HTML's, and JS writes only uniforms each frame.
  Result: 2 to 16% less than the HTML at one GPU clock, in the table below. Unscaled: -3% to +3%. JS frame p50 is 0.65 ms.
- [x] AC-4: at least six clearly different biomes come from options alone, with no shader edit.
  Result: lawn, alpine, blossom, autumn, winter and alien.

## GPU time

RTX 2080, 1600x900, compute plus render, in ms, median of the rounds with no other GPU process.
A fixed compute load is timed in every frame and scales both pages to one core clock (1965 MHz),
because the driver gave the two pages clocks up to 11% apart.

| Pose | HTML | Engine | Engine against HTML | Engine in #1008 |
| --- | --- | --- | --- | --- |
| Default | 1.61 | 1.49 | -7% | 1.81 to 1.91 |
| Down | 1.06 | 0.90 | -16% | 1.43 |
| Treeline | 1.44 | 1.37 | -5% | 1.73 |
| Low | 1.62 | 1.53 | -6% | 2.03 |
| Bush | 1.59 | 1.56 | -2% | 2.05 |

The #1008 column is not scaled. Unscaled medians, HTML then engine: Default 1.62 and 1.59, Down 1.07
and 1.05, Treeline 1.44 and 1.49, Low 1.63 and 1.62, Bush 1.59 and 1.64. The engine page got the lower
clock in most rounds. The cause is not known.

The Bush pose is close to a tie: other GPU work left 4 quiet HTML rounds and 3 engine rounds of 10.
Both pages now record two passes: one compute, one scene.
The GPU cull costs about 0.04 ms that the HTML spends in JS on the CPU instead.

Probed and closed, each inside the noise: indirect dispatch of the grow kernel, interleaved kernels,
style rows as shader constants, a prepass for the second leaf level, a discarded 4x depth.

A scene with tone mapping, color conversion or post effects still draws in 16-bit float color.
An RGBA8 canvas skips the output pass. A BGRA8 one draws in 8-bit color and keeps the copy.
