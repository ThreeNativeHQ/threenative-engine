# PRD-1031: a realistic GPU meadow, with grass, bushes and trees

Status: IN PROGRESS. Reference: João's `webgpu-grass-and-bushes.html` (2026-12-23).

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

## Phase 1: grass, bushes and parity with the HTML

- [ ] `MeadowGrass3D` and `meadowGrass()` draw the HTML's meadow on the owned engine.
- [ ] `LeafFoliage3D`, `meadowFoliage()` and the ground shade draw its bushes, trees and shade.
- [ ] The web glTF loader copies `extras` to `userData`, as three's loader does.

## Phase 2: flexible for many kinds of game

- [ ] Every color, plant kind, proportion, mix and bloom is a live option, with named style presets.
- [ ] Leaf colors, seasons, leaf shapes and sway are live options for each plant.
- [ ] Characters push the grass aside. Density and detail change while the game runs.

## Phase 3: assets

- [ ] Five plants bake with validated options, material slots and Asset Library controls.
- [ ] The five GLBs are published to the shared Cloudflare library.

## Phase 4: proof

- [ ] A fresh visual judge compares the five poses with the HTML.
- [ ] GPU time, JS time and draw calls are measured against the HTML on one GPU.
- [ ] The native desktop host draws the scene.
- [ ] Unit tests, a playtest scenario, the capability manifest, typecheck, lint and docs checks pass.

## Acceptance

- [ ] AC-1: the engine scene looks the same as the HTML at five poses (visual judge verdict).
- [ ] AC-2: vegetation costs 8 indirect draws, whatever the size of the meadow.
- [ ] AC-3: the GPU frame costs no more than the HTML's, and JS writes only uniforms each frame.
- [ ] AC-4: at least six clearly different biomes come from options alone, with no shader edit.
