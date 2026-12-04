# Playtest a plain Three.js game

Add fail-closed gameplay checks to any Three.js app with `npx @threenative/playtest init`.

`@threenative/playtest` drives a running development URL, presses keys, waits, then asserts on what
it observed. It does not import the engine: a game built on `three` alone installs the same bridge
through `@threenative/playtest/three` and runs the same schema-version-1 scenario as a scaffolded
ThreeNative project. [Test gameplay with playtests](playtesting.md) covers the scenario language and
the native targets; this page is the plain-Three.js path.

## Install

```sh
npm i -D @threenative/playtest playwright
npx playwright install chromium
npx @threenative/playtest doctor --text
```

`playwright` is the optional peer the runner launches, and `doctor` names the fix for each missing
piece, including that Chromium download. The bridge subpath is typed against the `three` range this
package declares as a peer (0.187.x), so a game on another version still runs but shows a peer
warning.

## Create the starter files

```sh
npx @threenative/playtest init
```

It writes `playtest.config.json`, `playtests/smoke.playtest.json` and
`playtest.adapter.example.ts`, changes no source, and refuses to overwrite any of them. The runner
reads flags rather than that config, so keep the two in step: the same URL, scenario and artifact
directory you pass on the command line.

## Install the bridge

Entity, camera, movement and visibility assertions need a bridge inside the game, installed once
after the renderer, scene and player exist:

```ts
import { installThreePlaytestBridge } from "@threenative/playtest/three";

installThreePlaytestBridge({
  camera,
  scene,
  renderer,
  entities: [{ id: "player", object: player }],
});
```

`renderer` only has to answer `getDrawingBufferSize()`, which every three.js renderer does. The
`entities` list is what a scenario can name; the ids must be unique and stable. Add `fixedStep`
together with `tick` when the run must step the simulation instead of racing the frame loop, and
`physics` only alongside those two.

Input, screenshot, DOM, console, network and trace checks work without a bridge. Everything else
fails `TN_PLAYTEST_BRIDGE_MISSING` naming the install call, rather than passing on no evidence.

## Run a scenario

```sh
npx @threenative/playtest playtests/smoke.playtest.json \
  --url http://127.0.0.1:5173 \
  --server-command "npm run dev"
```

`--server-command` starts your dev server first. A WebGPU game needs the browser recipe, which
launches headed and needs a real adapter:

```sh
npx @threenative/playtest playtests/smoke.playtest.json --server-command "npm run dev" \
  --browser-recipe webgpu
```

On a machine with no GPU, `--browser-recipe webgl-software` runs the same scenario headless on
Chromium's software WebGL. That is a logic and layout lane, never render evidence.

A project with its own `typecheck` or `lint` script runs them beside the scenarios, and a failure
fails the run with `TN_PLAYTEST_CHECK_FAILED` whatever the scenario reported. `--skip-check` opts
out and says so in the report.

## Write the scenario you mean

The starter scenario is the whole shape: hold a key, then assert the player moved.

```json
{
  "name": "smoke",
  "schemaVersion": 1,
  "target": "web",
  "subject": "player",
  "viewport": { "width": 1280, "height": 720 },
  "warmupFrames": 2,
  "steps": [{ "press": "KeyW", "holdTicks": 8, "release": true }],
  "assert": { "movement": { "entity": "player", "minDistance": 0.1 } }
}
```

Assert on what the player sees — position, state, camera, visibility — not on the function that
moved them, so a rewrite keeps the check true. Read the ids out of the running game instead of
guessing:

```sh
npx @threenative/playtest probe --url http://127.0.0.1:5173
npx @threenative/playtest validate playtests/*.playtest.json
```

`probe` reads the live page once — entity ids, transforms, resources, the last errors — as JSON to
write a scenario against. `validate` parses scenarios with no browser and exits `2` on one that is
invalid.

## A pass means evidence arrived

Exit `0` passed, `1` an assertion failed, `2` the run never reached its assertions. A missing
entity, an absent resource, an empty effect log and a scenario with no assertions all fail, and a
wrong-typed assertion value is rejected when the scenario loads. A bridge that advertises no
`runtime.fixedStep` fails the handshake, so a hold is never silently ignored.

## Source

- [playtest README](../../packages/playtest/README.md)
- [playtest reference](../../packages/playtest/docs/reference.md)
- [Determinism: ticks and holds](../../packages/playtest/docs/determinism.md)
