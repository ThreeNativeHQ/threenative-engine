# Use ThreeNative without a build step

Load `@threenative/core` from a CDN with an import map, and run a game from one HTML file with no
npm install, no bundler and no generated project.

[Zero Build](zero-build.md) is the shorter route: one import, no import map, and the engine's
patched Three.js. This page loads the npm files one by one, with stock Three.js.

This route is for a prototype, a code sandbox or a page an agent writes in one file. A generated
project (`npx create-threenative`) stays the full route: it runs ThreeNative's own Wasm engine,
applies the engine's Three.js patch, compiles assets, wires the MCP servers and runs playtests. [Get started](getting-started.md) covers it.

## The whole game in one file

Save this as `index.html`. It loads the published `@threenative/core` 0.3.44 Every other URL pins the
version that the current engine source is built with. Right after a Three.js upgrade, the published
core can be one Three.js version older than these URLs until the next release.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>ThreeNative without a build step</title>
    <style>
      html, body, #game { margin: 0; width: 100%; height: 100%; background: #101418; }
      canvas { display: block; }
    </style>
    <script type="importmap">
      {
        "imports": {
          "@threenative/core": "https://cdn.jsdelivr.net/npm/@threenative/core@0.3.44/dist/index.js",
          "three": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.js",
          "three/webgpu": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.webgpu.js",
          "three/tsl": "https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.tsl.js",
          "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.188.0/examples/jsm/",
          "three-mesh-bvh": "https://cdn.jsdelivr.net/npm/three-mesh-bvh@0.9.14/src/index.js",
          "three-mesh-bvh/webgpu": "https://cdn.jsdelivr.net/npm/three-mesh-bvh@0.9.14/src/webgpu/index.js",
          "zustand/vanilla": "https://cdn.jsdelivr.net/npm/zustand@5.0.14/esm/vanilla.mjs"
        }
      }
    </script>
    <script>globalThis.__TN_INIT__ = { route: "standalone", game: "my-game" };</script>
  </head>
  <body>
    <div id="game"></div>
    <script type="module">
      import { defineGame, Scene } from "@threenative/core";
      import {
        BoxGeometry, DirectionalLight, HemisphereLight, Mesh, MeshStandardMaterial, PlaneGeometry,
      } from "three";

      class Play extends Scene {
        // The start scene declares its state, even when it is empty.
        static initialState = {};

        enter(ctx) {
          ctx.camera.position.set(0, 4, 7);
          ctx.camera.lookAt(0, 0, 0);
          ctx.renderer.raw.shadowMap.enabled = true;
          ctx.add(new HemisphereLight(0xffffff, 0x334455, 1.5));
          const sun = ctx.add(new DirectionalLight(0xffffff, 2));
          sun.position.set(3, 6, 2);
          sun.castShadow = true;
          const floor = ctx.add(new Mesh(new PlaneGeometry(12, 12), new MeshStandardMaterial({ color: 0x3a6b4a })));
          floor.rotation.x = -Math.PI / 2;
          floor.receiveShadow = true;
          const box = ctx.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: 0xff8844 })));
          box.position.y = 0.5;
          box.castShadow = true;
          ctx.entities.add("box", box);
          // Runs once per fixed step. `dt` is in seconds.
          // The callback receives the same `ctx` again.
          return (ctx, dt) => {
            const move = ctx.input.vector("move"); // WASD and the arrow keys; up is +y
            box.position.x += move.x * 4 * dt;
            box.position.z -= move.y * 4 * dt;
          };
        }
      }

      const game = defineGame({
        container: document.getElementById("game"),
        scenes: { play: Play },
        start: "play",
        telemetry: false,
      });
      await game.start();
    </script>
  </body>
</html>
```

Serve the folder over HTTP and open the URL the server prints:

```sh
npx -y serve .
# or
python3 -m http.server 8000
```

The arrow keys and WASD move the orange box.

## What each import-map entry is for

Every entry is a runtime import of the main entry. When one is missing, the browser refuses the whole
module graph with `Failed to resolve module specifier`.

| Specifier | Why the engine needs it |
| --- | --- |
| `@threenative/core` | The engine. `dist/index.js` is the package's main entry. |
| `three` | Scene objects, geometry and materials. |
| `three/webgpu`, `three/tsl` | The renderer and the node materials the engine draws with. |
| `three/addons/` | The trailing slash maps every addon. The engine loads `GLTFLoader`, `KTX2Loader`, `DRACOLoader`, `SkeletonUtils` and its post-processing nodes from it. |
| `three-mesh-bvh`, `three-mesh-bvh/webgpu` | Fast raycasts and GPU ray queries. |
| `zustand/vanilla` | The store behind `ctx.state`. |

`three` and `three/webgpu` share `build/three.core.js`, so a `Mesh` from your code and a `Mesh` from
the engine are the same class. Keep the four Three.js URLs on one version.

This map covers the main entry only. Another subpath, such as `@threenative/core/playtest`, or
`@threenative/physics` with its Rapier WASM, adds its own dependencies. This page does not test them.

## Serve it over HTTP, not file://

- Chromium runs the page from `file://`, but every relative fetch fails:
  `Fetch API cannot load file:///.../assets.manifest.json. URL scheme "file" is not supported.`
  Your own models and textures fail the same way. Other browsers were not tested from `file://`.
- Any static server works. `localhost` is a secure context, which WebGPU needs.
- On a server, the console shows one 404 for `assets.manifest.json`. It is harmless: the asset
  compile step of a generated project writes that file, and a no-build page has no compile step. To
  remove the line, put `{"version":1,"entries":{}}` in an `assets.manifest.json` file next to
  `index.html`.

## What the page renders with

The import map points `three` at upstream Three.js, so a no-build page runs the `engine: "threejs"`
renderer. A generated project runs ThreeNative's own Wasm engine by default: its build step binds
that engine, it needs WebGPU, and a CDN import map cannot select it.
[Architecture](architecture.md#choose-the-engine) compares the two.

On upstream Three.js the engine asks for WebGPU first. When the browser has no WebGPU adapter, it prints
`TN_RENDERER_FALLBACK: webgl2 after WebGPU failed` and draws through the WebGL2 backend of the same
renderer. Both backends ran this example in Chromium on 2026-12-06: WebGPU on an NVIDIA adapter, and
WebGL2 with WebGPU turned off. On both, the frame showed the floor, the box and its shadow, and the
arrow keys moved the box.

## A CDN serves stock Three.js, not the patched one

A generated project installs `three@0.188.0`, and installing `@threenative/core` applies
[the engine's patch](../../packages/core/patches/three@0.188.0.patch) to it. That patched copy is
what the `engine: "threejs"` renderer draws with. The patch changes the
renderer code that both backends share, and the WebGPU backend:

- static objects settle and skip work they would repeat on every draw;
- environment-map (PMREM) bakes split into fenced GPU submissions;
- skinned and instanced meshes keep the previous frame's pose for motion vectors;
- a shared GPU buffer stays alive until its last user releases it;
- ambient occlusion and bounce light keep the lighter creases of Three.js r187;
- fixes in shadow filtering, `SSRNode` and `SMAANode`.

A CDN serves the files as npm published them, so a no-build page runs stock `three@0.188.0`. The
example above renders correctly on it. The patch matters for large scenes, environment maps, motion
blur and many static meshes: build those in a generated project.

## What it costs on a cold cache

The main entry imports its whole surface, which includes post-processing nodes that a small game does
not use. On 2026-12-06 the example above made 121 CDN requests and decoded about 7.3 MB:

| Package | Requests | Decoded size |
| --- | --- | --- |
| `@threenative/core` | 19 | 2.1 MB |
| `three` | 4 | 4.3 MB |
| `three/addons/` | 24 | 0.4 MB |
| `three-mesh-bvh` | 73 | 0.4 MB |
| `zustand` | 1 | 1 KB |

jsDelivr compresses each response, and the browser caches it for the next visit. For a phone or a
slow network, ship a bundled build: `pnpm build:web` in a generated project.

## Notes for the code

- `game.start()` refuses a page with no init record (`TN_CONFIG_MISSING`). A generated project and
  the Zero Build file write the record for you. This page has no project, so the one-line script in
  `<head>` declares the standalone route. Keep it. Each standalone start warns
  `TN_CONFIG_STANDALONE`: no `threenative.config.ts` applies, so assets are not cooked. A project
  installed from npm does not use this line; it uses `pnpm create threenative`. When Vite serves or builds
  such a project, the game stops with `TN_SCAFFOLD_REQUIRED`.
- The start scene declares `static initialState`. Without it, `defineGame` throws
  `Scene 'play' must declare static initialState or provide config.initialState.`
- `container` puts the canvas inside your element. Without it, the canvas goes to the end of
  `<body>`, after any overlay you added first.
- Input bindings name physical keys (`KeyboardEvent.code`, such as `ArrowUp` and `KeyW`), so they
  work on every keyboard layout. `vector("move")` returns +y for up: subtract it from z to move away
  from the camera. [Input](input.md) lists every binding.
- `dt`, and the times you give `ctx.after`, `ctx.every` and `ctx.tween`, are seconds of game time.
- Shadows: set `ctx.renderer.raw.shadowMap.enabled = true`, then `castShadow` on the light and the
  casters and `receiveShadow` on the ground. Three.js r187 removed `PCFSoftShadowMap` and uses
  `PCFShadowMap` in its place, with a warning. Keep the default type or set `VSMShadowMap`.
- `telemetry: false` turns off error reports. The engine's `TN_*` lines go to `console.debug`, which
  DevTools hides at its default level. Add `?tnLog=1` to the URL to print them at their own level.

## Next

- [Agent instructions](agents.md): find a built-in before you write one.
- [Scenes and the game loop](core-concepts.md) and [API and packages](api.md): the `ctx` surface.
