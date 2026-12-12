// PRD-974 AC-6, arm "wasmgc": the scriptw WasmGC game linked with the engine's Wasm module (built by run.mjs --web) in
// one shared memory. The engine calls the game's dispatch export through its own function table, wasm to wasm.
//   node web-host.mjs <dir with engine.js, gen/ffi.json and wasmgc/game.wasm>   (SCRIPTW_SRC names the scriptw checkout)
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const dir = process.argv[2];
const { instantiateLinked } = await import(pathToFileURL(join(process.env.SCRIPTW_SRC, "packages/compiler/dist/backend/wasmgc/host.js")).href);
const Module = await createRequire(import.meta.url)(join(dir, "engine.js"))();
// Emscripten minifies export names; Module._<name> is the wasm export itself (checked: no JS wrapper).
const names = JSON.parse(readFileSync(join(dir, "gen/ffi.json"), "utf8")).functions.map((f) => f.symbol);
const engine = Object.fromEntries([...names, "bind_set_dispatcher", "malloc", "free"].map((n) => [n, Module[`_${n}`]]));
for (const [n, f] of Object.entries(engine)) if (!Object.values(Module.wasmExports).includes(f)) throw new Error(`${n} is not a wasm export`);
const table = Object.values(Module.wasmExports).find((v) => v instanceof WebAssembly.Table);
const memory = Module.wasmMemory;
const linked = await instantiateLinked(new Uint8Array(readFileSync(join(dir, "wasmgc/game.wasm"))), { "": {} }, { env: { memory }, engine });
const slot = table.grow(1);
table.set(slot, linked.instance.exports.dispatch);
engine.bind_set_dispatcher(slot);
await linked.modules[""].main();
// The shader fixture writes relative paths into Emscripten's in-memory filesystem.
if (names.includes("script_tsl_set")) {
  for (const file of Module.FS.readdir("/")) {
    if (/^[a-zA-Z0-9_-]+\.wgsl$/.test(file)) writeFileSync(join(dir, file), Module.FS.readFile("/" + file));
  }
}
setTimeout(() => process.exit(0), 50);
