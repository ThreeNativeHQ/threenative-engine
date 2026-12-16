# Zero Build: one import, one HTML file

Import ThreeNative and Three.js from one URL, and run a game from one HTML file. You need no npm,
no bundler, no import map and no repository clone.

`threenative.mjs` is one browser module, published on npm as the package
[`threenative`](https://www.npmjs.com/package/threenative). It holds the engine's main entry,
Three.js and the other browser dependencies. It exports Three.js as `THREE`: the engine and your game use the same copy,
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
      #status { position: fixed; top: 1rem; left: 1rem; right: 1rem; margin: 0; color: #f2f2f2; font: 15px/1.4 system-ui, sans-serif; white-space: pre-wrap; }
    </style>
  </head>
  <body>
    <div id="game"></div>
    <p id="status" role="status">Starting ThreeNative. If this line stays, this page cannot run module scripts or reach cdn.jsdelivr.net.</p>
    <script type="module">
      const url = "https://cdn.jsdelivr.net/npm/threenative@0.3.42/dist/threenative.mjs";
      const status = document.getElementById("status");
      // Say which stage failed, on the page, instead of leaving it blank.
      const fail = (stage, error) => {
        status.textContent = `${stage}: ${error?.message ?? error}`;
        throw error;
      };
      const { THREE, defineGame, Scene, onLaunchFailure } = await import(url).catch((error) =>
        fail(`ThreeNative did not load from ${url}`, error),
      );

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

      // A failure after the start, such as a lost GPU device, also goes on the page.
      onLaunchFailure((failure) => {
        status.textContent = failure.message;
      });
      try {
        const game = defineGame({
          container: document.getElementById("game"),
          scenes: { play: Play },
          start: "play",
          // `pointer` is a mouse button or a finger on the screen.
          input: { jump: { keys: ["Space"], pointer: true } },
          telemetry: false,
        });
        await game.start();
        status.textContent = "";
      } catch (error) {
        fail("The game did not start", error);
      }
    </script>
  </body>
</html>
```

The URL pins `threenative` 0.3.42. A pinned URL never changes, so the browser and the CDN cache
it. The `threenative` version is always the `@threenative/core` version that it holds. A URL
without a version (`threenative/dist/threenative.mjs`) loads the newest release, but jsDelivr tells
the browser to keep that copy for 7 days, so a visitor can run an older release for up to a week.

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

The engine asks for WebGPU first. When the browser has no WebGPU, or has `navigator.gpu` but gives
no adapter, the engine logs `TN_RENDERER_FALLBACK: webgl2 after WebGPU failed` and the game draws
through WebGL2. Add `?tnLog=1` to the URL to see the engine's `TN_*` lines, which go to
`console.debug` by default.

## What the page needs

- Module scripts (`<script type="module">`) and dynamic `import()`.
- Network access to `cdn.jsdelivr.net`, or to the server that holds your copy of the file.
- WebGPU or WebGL2 on a canvas. WebGPU also needs a secure context (`https:` or `localhost`).
  WebGL2 does not.

A browser or an embedded view (an app's WebView, a chat preview, a sandboxed iframe) that gives
neither graphics API cannot run ThreeNative. The page then says so.

## When it does not run

The page writes the failed stage on screen, so a failure is never a blank page or a start button
with nothing behind it. The same text goes to the console.

| The page shows | The stage that failed | What to do |
| --- | --- | --- |
| `Starting ThreeNative. If this line stays, ...` | The module script did not run: scripts are off, or the module is still downloading | Wait for the download (about 0.9 MB). Then allow module scripts in the host. |
| `ThreeNative did not load from <url>: ...` | The import: the network, a content security policy or the host blocked the file | Allow `cdn.jsdelivr.net`, or serve `threenative.mjs` from your own origin and change `url`. |
| `The game did not start: TN_NO_RENDERER: ...` | The renderer: neither WebGPU nor WebGL2 started | Turn on hardware acceleration, or use a browser with WebGL2 or WebGPU. |
| `The game did not start: <other message>` | `defineGame` or the start scene threw | Fix the error that the message names. The stack trace is in the console. |
| A `TN_DEVICE_LOST`, `TN_SCENE_LOAD_FAILED` or `TN_STARTUP_STALLED` message | A failure after the start, reported by `onLaunchFailure` | Reload the page. If it repeats, the message names the cause. |

Do not add a "Launch" or "Play" button that you show before `game.start()` resolves. A button can
render while the engine never started. The status line is empty only after the start succeeds.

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

## The full engine

`threenative.mjs` draws with the Three.js renderer. The same package also ships the full engine as
a folder: the Wasm engine, its physics, and one entry file per package name that a generated project
imports. The folder is `https://cdn.jsdelivr.net/npm/threenative@0.3.42/dist/engine/`.

A page uses it through an import map, so the game code is the same code as in a generated project:
`import { defineGame, Scene } from "@threenative/core"` and `import * as THREE from "three"`.

1. Copy the names from the folder's `importmap.json`, and make each path absolute against the folder
   URL. Use every name: the engine entries share code.
2. Put the import map before the game's `<script type="module">`.
3. Keep a status line that the game's first line removes, as in the example above. A file that does
   not download, or an engine that stops while it loads, then shows its cause on the page.
4. Load your models and textures with absolute URLs, or set `<base href>` to the folder that holds
   them. The engine reads `assets.manifest.json` relative to the page's base.

The content of `<script type="importmap">`, with two of its names:

```json
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/threenative@0.3.42/dist/engine/three.mjs",
    "@threenative/core": "https://cdn.jsdelivr.net/npm/threenative@0.3.42/dist/engine/core.mjs"
  }
}
```

The real map has every name in `importmap.json`.

Each release proves the folder before it publishes. The minimal template's game is built as one page
on the packed folder, and its playtest scenarios must pass on the page and on a generated project.
The page must also start from `file://` and from a cross-origin iframe.

Limits:

- The page cannot send the headers that worker threads need, so the engine runs on one thread and a
  frame costs more than in a generated project.
- The folder is about 12 MB, and about 3.6 MB compressed. The browser caches it.
- The engine starts with WebGPU. Without WebGPU, the game draws with the Three.js WebGL2 renderer.
- Not tested yet: Safari, Firefox and phones.

## Use it from a chat assistant

A chat assistant that previews HTML can run this file. Give it these rules:

1. Start from the whole example above: one HTML file with one `<script type="module">`.
2. Import `THREE`, `defineGame`, `Scene` and `onLaunchFailure` from the pinned URL above. Do not
   add an import map or another Three.js URL: a second Three.js copy breaks `instanceof` checks in
   the engine.
3. Start the game with `defineGame({ container, scenes, start }).start()`. Do not guess another
   mount call, and do not put a launch button in front of it.
4. Keep the status line and its `fail` calls, so a failure names its stage.
5. Give the start scene `static initialState = {}`, and read input through `ctx.input` and named
   actions, as in the example.
6. Before you write a system yourself, search the engine (see [Agent instructions](agents.md)).

A sandboxed preview can block WebGPU, and the game then draws with WebGL2. A preview that blocks
module scripts or network requests cannot run the file, and the status line says which. ThreeNative
has not tested a specific assistant's preview, a mobile WebView or a phone. The release gate runs
desktop Chromium with WebGPU, with WebGL2 only, with an adapter that WebGPU refuses, with no
graphics API, and with the module blocked.

## Notes for the code

- `ctx.add(object)` adds a Three.js object to the scene and returns it.
- `ctx.entities.add(id, object)` shows the object in diagnostics and playtest observations.
- To take an object out of the game, call `object.removeFromParent()`. If you registered it, also
  call `ctx.entities.remove(id)`. Dispose its geometry and material when nothing else uses them.
- Keep game values in state. Declare them in `static initialState = { score: 0 }`, change them with
  `ctx.state.set({ score: 1 })` and read them with `ctx.state.getState().score`. Playtests and
  diagnostics read state, and they cannot read a local variable.
- Input bindings name physical keys (`KeyboardEvent.code`), so they work on every keyboard layout.
  ThreeNative always provides `move` on WASD and the arrow keys, so `move` needs no `input` block.
  [Input](input.md) lists every binding.
- `ctx.input.vector("move")` returns a Three.js `Vector2` no longer than 1. Right is +x and up (W or
  the up arrow) is +y. On a ground plane whose forward is -z, move by `-y` on z, as the example does.
- Show a score or other HUD in its own element over the canvas, and update it from state in the
  update function. Keep the status line for failures only.
- `dt`, and the times you give `ctx.after`, `ctx.every` and `ctx.tween`, are seconds of game time.
- `telemetry: false` turns off error reports.
- Loading the file declares the standalone route, because this page has no project and no
  `threenative.config.ts`. Each `game.start()` warns `TN_CONFIG_STANDALONE` to say so. A page that
  set `globalThis.__TN_INIT__` before the import keeps its own record.

## Next

- [No build step with an import map](no-build.md): load `@threenative/core` file by file, with stock
  Three.js.
- [Get started](getting-started.md): a generated project, with the Wasm engine, asset compilation,
  the MCP servers and playtests.
- [Scenes and the game loop](core-concepts.md) and [API and packages](api.md): the `ctx` surface.
