# threenative

ThreeNative and Three.js in one browser module. Import it from one URL and run a game from one HTML
file. You need no npm install, no bundler, no import map and no build step.

```js
const { THREE, defineGame, Scene, onLaunchFailure } = await import(
  "https://cdn.jsdelivr.net/npm/threenative@0.3.43/dist/threenative.mjs"
);
```

The module exports the whole main entry of `@threenative/core` 0.3.43, and Three.js `three/webgpu`
as `THREE`. The engine and your game use that one Three.js copy, so do not import Three.js from
another URL.

## Start a game

```js
class Play extends Scene {
  static initialState = {};
  enter(ctx) {
    ctx.camera.position.set(0, 4, 7);
    ctx.camera.lookAt(0, 0, 0);
    ctx.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2));
    const box = ctx.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
    return (ctx, dt) => {
      const move = ctx.input.vector("move"); // WASD and the arrow keys
      box.position.x += move.x * 4 * dt;
      box.position.z -= move.y * 4 * dt;
    };
  }
}
// The page holds <div id="game"></div>, sized to the window.
const game = defineGame({ container: document.getElementById("game"), scenes: { play: Play }, start: "play" });
await game.start();
```

`defineGame({ container, scenes, start }).start()` is the only boot call. Do not guess another mount
function, and do not show a "Play" button before `start()` resolves.

The [Zero Build guide](https://threenative.com/docs/zero-build/) has the complete HTML file to copy.
That file also writes the failed stage on the page (`ThreeNative did not load from <url>`,
`The game did not start: TN_NO_RENDERER`), so a failure is never a blank page.

## What it runs on

- The `engine: "threejs"` renderer: WebGPU first, WebGL2 when WebGPU is missing or refuses an
  adapter. WebGPU needs a secure context (`https:` or `localhost`). WebGL2 does not.
- Any host that runs module scripts and can reach `cdn.jsdelivr.net`: a static server, `file://` in
  Chromium, or an iframe on another origin.
- The release gate runs desktop Chromium only. A phone, a mobile WebView, Safari, Firefox and the
  HTML preview of a chat assistant are not tested.

The file is about 2.9 MB, about 0.9 MB with gzip. It does not hold `@threenative/physics`, the Wasm
engine, core subpaths such as `@threenative/core/playtest`, or the MCP servers. A project from
`npx create-threenative` has all of them.

## For coding agents

- Search the engine before you write a system. The engine's public API, with import paths,
  signatures, examples and constraints, is one static file:
  `https://cdn.jsdelivr.net/npm/@threenative/core@0.3.43/capabilities.json`.
- The `threenative-engine` MCP server searches that file with `engine_search_capabilities` and
  `engine_capability_detail`. It is a local Node process (`npx -y threenative-engine-mcp`), not a
  hosted endpoint. This module does not start it.
- Every docs page is also Markdown: add `.md` to its URL. The index is
  [threenative.com/llms.txt](https://threenative.com/llms.txt).
- [Agent instructions](https://threenative.com/docs/agents/) has the rules and the server commands.

## License

MIT. The module also bundles third-party packages, Three.js among them. Their names, versions and
full license texts are in `dist/THIRD-PARTY-NOTICES.txt`, which ships in this package beside
`threenative.mjs`, so the CDN serves it next to the module.

## Community

Ask questions and share feedback on [Discord](https://discord.gg/mWxTQByxFR).
