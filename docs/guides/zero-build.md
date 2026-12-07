# Zero Build: one import, one HTML file

Import ThreeNative and Three.js from one URL, and run a game from one HTML file. You need no npm,
no bundler, no import map and no repository clone.

`threenative.mjs` is one browser module. It holds the engine's main entry, Three.js and the other
browser dependencies. It exports Three.js as `THREE`: the engine and your game use the same copy,
so a `THREE.Mesh` that you make is a mesh the engine knows.

## The whole game in one file

Save this as `index.html` and open it in a browser. The arrow keys and WASD move the orange box.
Space, a click or a tap makes it jump.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="icon" href="data:," />
    <title>ThreeNative Zero Build</title>
    <style>
      html, body, #game { margin: 0; width: 100%; height: 100%; background: #101418; }
      body { overflow: hidden; touch-action: none; }
      canvas { display: block; }
    </style>
  </head>
  <body>
    <div id="game"></div>
    <script type="module">
      import { THREE, defineGame, Scene } from "https://cdn.jsdelivr.net/npm/@threenative/core@0.3.36/dist/zero-build/threenative.mjs";

      class Play extends Scene {
        // The start scene declares its state, even when it is empty.
        static initialState = {};

        enter(ctx) {
          ctx.camera.position.set(0, 4, 7);
          ctx.camera.lookAt(0, 0, 0);
          ctx.renderer.raw.shadowMap.enabled = true;
          ctx.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.5));
          const sun = ctx.add(new THREE.DirectionalLight(0xffffff, 2));
          sun.position.set(3, 6, 2);
          sun.castShadow = true;
          const floor = ctx.add(new THREE.Mesh(
            new THREE.PlaneGeometry(12, 12),
            new THREE.MeshStandardMaterial({ color: 0x3a6b4a }),
          ));
          floor.rotation.x = -Math.PI / 2;
          floor.receiveShadow = true;
          const box = ctx.add(new THREE.Mesh(
            new THREE.BoxGeometry(1, 1, 1),
            new THREE.MeshStandardMaterial({ color: 0xff8844 }),
          ));
          box.position.y = 0.5;
          box.castShadow = true;
          ctx.entities.add("box", box);
          let fall = 0;
          // Runs once per fixed step. `dt` is in seconds.
          return (ctx, dt) => {
            const move = ctx.input.vector("move"); // WASD and the arrow keys; up is +y
            box.position.x = THREE.MathUtils.clamp(box.position.x + move.x * 4 * dt, -5.5, 5.5);
            box.position.z = THREE.MathUtils.clamp(box.position.z - move.y * 4 * dt, -5.5, 5.5);
            if (ctx.input.justPressed("jump") && box.position.y <= 0.5) fall = 6;
            fall -= 12 * dt;
            box.position.y = Math.max(0.5, box.position.y + fall * dt);
          };
        }
      }

      const game = defineGame({
        container: document.getElementById("game"),
        scenes: { play: Play },
        start: "play",
        // `pointer` is a mouse button or a finger on the screen.
        input: { jump: { keys: ["Space"], pointer: true } },
        telemetry: false,
      });
      await game.start();
    </script>
  </body>
</html>
```

The URL pins `@threenative/core` 0.3.36. A pinned URL never changes, so the browser and the CDN
cache it. `@threenative/core/dist/zero-build/threenative.mjs` without a version loads the newest
release, but jsDelivr tells the browser to keep that copy for 7 days, so a visitor can run an older
release for up to a week.

## Open it

- **From a web server.** Any static server works: `npx -y serve .` or `python3 -m http.server 8000`.
  `localhost` and HTTPS pages are secure contexts, which WebGPU needs.
- **From the file.** Chromium also runs the page from `file://`. Your own relative files (models,
  textures) do not load from `file://`. Serve the folder when the game loads files.
- **Inside an iframe.** The page runs in an iframe on another origin. Click or tap the frame once to
  give it the keyboard.

The console can show one error for `assets.manifest.json`: a 404 from a server, or
`URL scheme "file" is not supported` from `file://`. It is harmless: the asset compile step of a
generated project writes that file, and a page with no build step has no compile step. To remove the
line, put `{"version":1,"entries":{}}` in an `assets.manifest.json` file next to `index.html`.

## What the page renders with

The file runs the `engine: "threejs"` renderer on Three.js `0.187.0` with the engine's
[Three.js patch](../../packages/core/patches/three@0.187.0.patch): the same code that a generated
project's `pnpm build:web` ships on that renderer. A generated project runs ThreeNative's own Wasm
engine by default. Its build step binds that engine, so one ESM file cannot select it.
[Architecture](architecture.md#choose-the-engine) compares the two.

The engine asks for WebGPU first. When the browser has no WebGPU adapter, the console shows
`TN_RENDERER_FALLBACK: webgl2 after WebGPU failed` and the game draws through WebGL2. Add `?tnLog=1`
to the URL to see the engine's `TN_*` lines, which go to `console.debug` by default.

## What it costs

The file is about 2.8 MB, and about 0.9 MB with gzip or 0.7 MB with Brotli. It is one request, and
the browser caches it for the next visit. It holds the whole main entry, including post-processing
and the GLTF loader, which a small game does not use. A generated project's `pnpm build:web` ships
only the code that your game imports.

## What it holds, and what it does not

| In the file | Not in the file |
| --- | --- |
| The main entry of `@threenative/core`: scenes, input, audio, assets, UI and diagnostics | Subpaths such as `@threenative/core/playtest`, `/world` and `/net` |
| Three.js `three/webgpu`, exported as `THREE`, with the engine's patch | `three/addons`: the engine's own addon imports are inside, but you cannot import other addons from it |
| The GLTF, KTX2, Draco and meshopt loaders | The KTX2 and Draco decoders. The engine loads them from `basis/` and `draco/` next to the page, as in a generated project |
| `three-mesh-bvh` and `zustand` | `@threenative/physics` and its Rapier WASM |
| | The MCP servers. They are Node processes: see [Agent instructions](agents.md) |

Models, textures and sounds stay your own files. Load them with a URL relative to the page, or with
an absolute URL from a server that sends CORS headers.

## Use it from a chat assistant

A chat assistant that previews HTML can run this file. Give it these rules:

1. Write one HTML file with one `<script type="module">`.
2. Import `THREE`, `defineGame` and `Scene` from the pinned URL above. Do not add an import map or
   another Three.js URL: a second Three.js copy breaks `instanceof` checks in the engine.
3. Give the start scene `static initialState = {}`.
4. Read input through `ctx.input` and named actions, as in the example.
5. Before you write a system yourself, search the engine (see [Agent instructions](agents.md)).

A sandboxed preview can block WebGPU, and the game then draws with WebGL2. A preview that blocks
module scripts or network requests cannot run the file. ThreeNative has not tested a specific
assistant's preview.

## Notes for the code

- `ctx.add(object)` adds a Three.js object to the scene and returns it.
- `ctx.entities.add(id, object)` shows the object in diagnostics and playtest observations.
- Input bindings name physical keys (`KeyboardEvent.code`), so they work on every keyboard layout.
  ThreeNative always provides `move` on WASD and the arrow keys. [Input](input.md) lists every
  binding.
- `dt`, and the times you give `ctx.after`, `ctx.every` and `ctx.tween`, are seconds of game time.
- `telemetry: false` turns off error reports.

## Next

- [No build step with an import map](no-build.md): load `@threenative/core` file by file, with stock
  Three.js.
- [Get started](getting-started.md): a generated project, with the Wasm engine, asset compilation,
  the MCP servers and playtests.
- [Scenes and the game loop](core-concepts.md) and [API and packages](api.md): the `ctx` surface.
