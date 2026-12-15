// Compile kit code to WasmGC. The page supplies the installed engine, physics and GPU modules.
// --ticks also boots the compiled and reference games in Chromium through the fixed-step bridge.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import ts from "typescript";

const scene = fileURLToPath(new URL("../../../core/src/scene.ts", import.meta.url));
const sky = "@kit/gpu-sky";

function adapt(file) {
  const src = readFileSync(file, "utf8");
  const tree = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const edits = [];
  function visit(node) {
    const replace = (text) => edits.push([node.getStart(tree), node.end, text]);
    // scriptw cannot extend a host class. Compile the actual shared Scene base with the kit.
    if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === "@threenative/core") {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        const own = bindings.elements.filter((e) => e.name.text === "Scene" && !e.isTypeOnly);
        if (own.length) {
          const rest = bindings.elements
            .filter((e) => !own.includes(e))
            .map((e) => e.getText(tree));
          replace(
            `import {Scene} from ${JSON.stringify(scene)};${rest.length ? `import {${rest.join(",")}} from "@threenative/core";` : ""}`,
          );
        }
      }
    }
    // The JS facade of a compiled constructor loses its static fields. Pass the same initial
    // state through defineGame's public override before crossing into the host.
    if (ts.isCallExpression(node) && node.expression.getText(tree) === "defineGame") {
      const config = node.arguments[0];
      if (!ts.isObjectLiteralExpression(config)) throw new Error("Expected literal game config");
      const field = (obj, name) =>
        obj.properties.find((p) => p.name?.getText(tree) === name)?.initializer;
      if (!field(config, "initialState")) {
        const initial = field(field(config, "scenes"), field(config, "start").text);
        if (!ts.isIdentifier(initial)) throw new Error("Expected a named start scene");
        edits.push([
          config.getStart(tree) + 1,
          config.getStart(tree) + 1,
          `initialState:${initial.text}.initialState,`,
        ]);
      }
    }
    // A host Array returned to compiled flatMap stays nested on 1372cc9. Three advances
    // quaternion samples in groups of four, so a one-component stride hangs interpolation.
    if (
      ts.isArrowFunction(node) &&
      node.body.getText(tree) === "q.setFromAxisAngle(axis, angle(k)).toArray()"
    ) {
      replace("(k)=>{const qv=q.setFromAxisAngle(axis, angle(k));return [qv.x,qv.y,qv.z,qv.w];}");
      return;
    }
    // SC1031 on the fixed six-number tuple read from the platformer's backdrop.entries().
    if (
      ts.isVariableDeclaration(node) &&
      ts.isArrayBindingPattern(node.name) &&
      node.initializer?.getText(tree) === "cliffRow"
    ) {
      replace(
        node.name.elements
          .map((e, i) => {
            if (
              !ts.isBindingElement(e) ||
              !ts.isIdentifier(e.name) ||
              e.initializer ||
              e.dotDotDotToken
            )
              throw new Error("Unexpected backdrop tuple");
            return `${e.name.text}=cliffRow[${i}]`;
          })
          .join(","),
      );
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return edits
    .sort((a, b) => b[0] - a[0])
    .reduce((s, [a, b, t]) => s.slice(0, a) + t + s.slice(b), src);
}

export async function webKit(entry, out, src, hostRender = false) {
  const { compile } = await import(
    pathToFileURL(join(src, "packages/compiler/dist/index.js")).href
  );
  const { instantiateWasmGc } = await import(
    pathToFileURL(join(src, "packages/compiler/dist/backend/wasmgc/host.js")).href
  );
  mkdirSync(out, { recursive: true });
  const dir = dirname(resolve(entry));
  const input = join(out, "game.js");
  const opts = {
    logOverride: { "ignored-bare-import": "silent" },
    bundle: true,
    format: "esm",
    platform: "browser",
    metafile: true,
  };
  const pageImports = new Map([[sky, "./render/gpuSky.ts"]]);
  const result = await build({
    ...opts,
    stdin: {
      contents: `import game from ${JSON.stringify(resolve(entry))};globalThis.__tnKit=game;`,
      resolveDir: dir,
    },
    packages: "external",
    outfile: input,
    plugins: [
      {
        name: "scriptw-kit",
        setup(b) {
          // Course supplies callbacks to foliage generation. Pickup exposes its mesh to
          // playtest every tick. Move both with the draw helpers to avoid repeated crossings.
          if (hostRender)
            b.onResolve({ filter: /^[.][.]?\/.*(render|level|entities)\/.*\.js$/ }, (args) => {
              const source = resolve(args.resolveDir, args.path);
              if (source.endsWith("/quality.js")) return; // scriptw must see the indexed tier tables.
              if (
                !source.startsWith(`${join(dir, "render")}/`) &&
                source !== join(dir, "level", "Course.js") &&
                source !== join(dir, "entities", "Pickup.js")
              )
                return;
              const id = `@kit/${source.slice(dir.length + 1)}`;
              pageImports.set(id, source.replace(/\.js$/, ".ts"));
              return { path: id, external: true };
            });
          // The renderer needs a genuine subclass of the page's WebGPU Node.
          b.onResolve({ filter: /^\.\/gpuSky\.js$/ }, () => ({ path: sky, external: true }));
          b.onLoad({ filter: /\.ts$/ }, ({ path }) => ({ contents: adapt(path), loader: "ts" }));
        },
      },
    ],
  });
  const names = [...new Set(Object.values(result.metafile.outputs)[0].imports.map((i) => i.path))];
  const wasm = join(out, "game.wasm");
  const r = await compile(input, {
    outDir: out,
    outPath: wasm,
    outputKind: "wasmgc",
    release: true,
    browser: true,
    hostModules: names,
    dynModel: "native",
    experimentalTsNativeAny: true,
    conditions: ["wasmgc"],
  });
  if (!r.ok) throw new Error(r.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n"));
  const host = join(out, "host.mjs");
  const imports = names.map(
    (name, i) => `import * as m${i} from ${JSON.stringify(pageImports.get(name) ?? name)};`,
  );
  const map = names.map((name, i) => `${JSON.stringify(name)}:m${i}`);
  await build({
    ...opts,
    stdin: {
      contents: `${imports.join("\n")}\nexport const modules={${map.join(",")}};`,
      resolveDir: dir,
    },
    outfile: host,
  });
  const { modules } = await import(pathToFileURL(host).href);
  // Validate the clip data at module load before a bad stride can hang the browser check.
  const Track = modules.three?.QuaternionKeyframeTrack;
  if (Track) {
    const checked = class extends Track {
      constructor(...args) {
        super(...args);
        assert.equal(this.getValueSize(), 4, "Invalid quaternion sample width");
      }
    };
    modules.three = { ...modules.three, QuaternionKeyframeTrack: checked };
  }
  const instance = await instantiateWasmGc(readFileSync(wasm), { modules });
  try {
    await instance.main();
    const game = globalThis.__tnKit;
    assert.equal(typeof game?.goto, "function");
    const state = game.state.getState();
    assert.ok(Object.keys(state).length > 0);
    const reference = join(out, "reference.mjs");
    await build({ ...opts, entryPoints: [resolve(entry)], outfile: reference });
    const original = (await import(pathToFileURL(reference).href)).default;
    assert.deepEqual(state, original.state.getState());
    console.log(
      "KIT_INITIAL_STATE_MATCH",
      entry,
      Object.keys(state).length,
      "fields",
      names.join(","),
    );
  } finally {
    Reflect.deleteProperty(globalThis, "__tnKit");
    instance.stopTimers();
  }
}

// Use the installed playtest bridge for fixed steps. No game-specific update loop.
export async function compareTicks(out, src, runs) {
  const { createRequire } = await import("node:module");
  const { chromium } = createRequire(new URL("../../../playtest/package.json", import.meta.url))(
    "playwright",
  );
  const assets = fileURLToPath(
    new URL("../../../create-threenative/template-assets/assets/", import.meta.url),
  );
  await build({
    entryPoints: [join(src, "packages/compiler/dist/backend/wasmgc/host.js")],
    bundle: true,
    format: "esm",
    outfile: join(out, "runtime.mjs"),
  });
  const browser = await chromium.launch({
    args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-angle=vulkan"],
  });
  try {
    console.log("Chromium", browser.version());
    for (let i = 0; i < runs; i++) {
      const results = {};
      for (const mode of i % 2 ? ["scriptw", "js"] : ["js", "scriptw"]) {
        const page = await browser.newPage();
        const errors = [];
        page.on("console", (m) => {
          if (m.text().startsWith("TN_ASSET_MEMO:")) {
            const { key, ms } = JSON.parse(m.text().slice("TN_ASSET_MEMO:".length));
            console.log(mode, "memo", key, ms);
          }
        });
        page.on("pageerror", (e) => errors.push(e.message));
        await page.route("http://localhost/**", (route) => {
          const name = new URL(route.request().url()).pathname.slice(1);
          if (!name) return route.fulfill({ contentType: "text/html", body: "<body></body>" });
          if (["game.wasm", "host.mjs", "reference.mjs", "runtime.mjs"].includes(name))
            return route.fulfill({
              path: join(out, name),
              contentType: name.endsWith("mjs") ? "text/javascript" : "application/wasm",
            });
          if (/^[\w-]+\.(webp|jpg|glb|png)$/.test(name))
            return route.fulfill({ path: join(assets, name) });
          return route.fulfill({ status: 404 });
        });
        await page.goto("http://localhost/");
        let timer;
        try {
          results[mode] = await Promise.race([
            page.evaluate(async (compiled) => {
              let game;
              if (compiled) {
                const { instantiateWasmGc } = await import("/runtime.mjs");
                const { modules } = await import("/host.mjs");
                const inst = await instantiateWasmGc(
                  new Uint8Array(await (await fetch("/game.wasm")).arrayBuffer()),
                  { modules },
                );
                await inst.main();
                game = globalThis.__tnKit;
              } else game = (await import("/reference.mjs")).default;
              await game.start();
              const batches = [];
              for (let j = 0; j < 7; j++) {
                const { ticks, clock, simulationMs } =
                  await globalThis.__THREENATIVE_PLAYTEST_BRIDGE__.advance(60, { render: false });
                if (
                  ticks !== 60 ||
                  clock.tick !== 60 * (j + 1) ||
                  !Number.isFinite(simulationMs) ||
                  simulationMs <= 0
                )
                  throw new Error("Invalid playtest sample");
                if (j > 0) batches.push(simulationMs / 60);
              }
              return { batches, scene: game.sceneName, state: game.state.getState() };
            }, mode === "scriptw"),
            new Promise((_, reject) => {
              timer = setTimeout(
                () => reject(new Error(`${mode} boot or advance timed out`)),
                90000,
              );
            }),
          ]);
        } finally {
          clearTimeout(timer);
          await page.close({ runBeforeUnload: false });
        }
        assert.deepEqual(errors, []);
        assert.equal(results[mode].scene, "play");
        console.log(mode, "ms/tick", results[mode].batches);
      }
      function check(actual, expected) {
        if (typeof expected === "number" && typeof actual === "number")
          assert.ok(Math.abs(actual - expected) <= 1e-10, `${actual} vs ${expected}`);
        else if (expected && typeof expected === "object") {
          assert.ok(actual && typeof actual === "object");
          assert.equal(Array.isArray(actual), Array.isArray(expected));
          if (Array.isArray(actual)) assert.equal(actual.length, expected.length);
          assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
          for (const key of Object.keys(expected)) check(actual[key], expected[key]);
        } else assert.deepEqual(actual, expected);
      }
      check(results.scriptw.state, results.js.state);
      console.log("KIT_TICKS_MATCH", 420);
    }
  } finally {
    await browser.close();
  }
}
