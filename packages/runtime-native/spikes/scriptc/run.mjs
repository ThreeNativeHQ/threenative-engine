#!/usr/bin/env node
// PRD-974 spike runner. Builds game.ts with scriptw against the C++ engine through tn_abi.h and runs it beside the
// V8 arm (tsx + three). Needs a scriptw checkout (SCRIPTW_SRC) with its Linux LLVM helper and runtime pack built, and
// the engine core libraries (TN_ENGINE_LIBS: a CMake build with -DTN_ENGINE_CORE_ONLY=ON). Build output goes to
// SPIKE_OUT, never into the repository.
//
//   node run.mjs --arm scriptw|v8 [--fast] [--count 4000] [--check-against v8] [--runs 3]
//   node run.mjs --churn
//   node run.mjs --web [--runs 3]   (also TN_WASM_LIBS: an Emscripten build of the engine, preset wasm-threads, with the
//                                    tn-native-engine-abi-module target built; emcc on PATH)
//
// --fast turns on the generator's numbered calls and Object3D.position in engine memory (direct.cpp).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const runtimeNative = resolve(here, "../..");
const repo = resolve(runtimeNative, "../..");
const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return resolve(value);
};
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(name);
  return at < 0 ? fallback : args[at + 1];
};

const ENGINE_LIBS = ["abi", "bindings", "shader", "scene", "animation", "lod", "vsm", "foundation"];

async function buildScriptw(fast, churn) {
  const src = need("SCRIPTW_SRC");
  const libs = need("TN_ENGINE_LIBS");
  const out = join(need("SPIKE_OUT"), churn ? "churn" : fast ? "fast" : "by-name");
  const gen = join(out, "gen");
  mkdirSync(gen, { recursive: true });
  const three = resolve(repo, "packages/core/node_modules/three");
  execFileSync(process.execPath, [join(src, "scripts/bindings/three-math.mjs"), three, join(out, "support.ts")], { stdio: "inherit" });
  const config = JSON.parse(readFileSync(join(here, "bindings.json"), "utf8"));
  const include = join(runtimeNative, "include");
  const ffi = {
    functions: churn ? [{ name: "spikeRss", symbol: "spike_rss", params: [], returns: "f64" }] : [],
    libraries: [join(gen, "libengine.a"), ...ENGINE_LIBS.map((name) => join(libs, `libtn_engine_${name}.a`))],
    system_libraries: ["stdc++", "m", "pthread"],
  };
  writeFileSync(join(out, "engine.ffi.json"), JSON.stringify(ffi, null, 2));
  const absolute = {
    ...config,
    catalog: join(repo, "packages/three-native/api/catalog.json"),
    engine: { ...config.engine, header: join(include, "threenative/abi/tn_abi.h"), numbered: fast },
    ...(fast ? { memory: { "Object3D.position": 0 } } : {}),
    ...(churn ? { callbacks: ["onBeforeRender"], flush: ["Object3D.updateMatrixWorld"] } : {}),
    support: join(out, "support.ts"),
    parts: join(here, "parts.ts"),
    ffi: join(out, "engine.ffi.json"),
    declarations: resolve(repo, "packages/core/node_modules/@types/three"),
    compilerOptions: {
      ...config.compilerOptions,
      paths: { "scriptw/weak": [join(src, "packages/intrinsics/weak.ts")], "scriptw/math3d": [join(src, "packages/intrinsics/math3d.ts")] },
    },
  };
  writeFileSync(join(out, "bindings.json"), JSON.stringify(absolute, null, 2));
  execFileSync(process.execPath, [join(src, "scripts/bindings/generate.mjs"), join(out, "bindings.json"), "--entry", join(here, churn ? "churn.ts" : "game.ts"), "--out", gen], { stdio: "inherit" });
  const objects = [join(gen, "shim.c"), join(here, "context.c")].map((source, i) => {
    const object = join(gen, `${i}.o`);
    const direct = fast ? ["-include", join(here, "direct.h")] : [];
    execFileSync("clang", ["-std=c11", "-O2", "-Wall", "-Wextra", "-I", include, "-I", gen, ...direct, "-c", source, "-o", object]);
    return object;
  });
  if (fast) {
    const object = join(gen, "direct.o");
    execFileSync("clang++", ["-std=c++20", "-O2", "-DNDEBUG", "-I", include, "-I", join(runtimeNative, "src"), "-c", join(here, "direct.cpp"), "-o", object]);
    objects.push(object);
  }
  execFileSync("ar", ["rcs", join(gen, "libengine.a"), ...objects]);
  const { compile } = await import(pathToFileURL(join(src, "packages/compiler/dist/index.js")).href);
  const bin = join(out, "bin");
  const result = await compile(join(gen, "entry.ts"), {
    outDir: bin, outPath: join(bin, "game"), outputKind: "exe", backend: "llvm", conditions: ["wasmgc"], ffiProfilePath: join(gen, "ffi.json"),
    nativeExports: [{ name: "dispatch", symbol: "bind_dispatch", params: ["f64", "f64"], returns: "f64" }],
  });
  if (!result.ok) throw new Error(result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
  return result.binaryPath;
}

/** The engine's Wasm module with the shim linked in, and game.ts compiled to WasmGC against it (AC-6). */
async function buildWeb(fast) {
  const src = need("SCRIPTW_SRC");
  const libs = need("TN_WASM_LIBS");
  const out = join(need("SPIKE_OUT"), fast ? "web-fast" : "web-by-name");
  const gen = join(out, "gen");
  mkdirSync(gen, { recursive: true });
  const three = resolve(repo, "packages/core/node_modules/three");
  execFileSync(process.execPath, [join(src, "scripts/bindings/three-math.mjs"), three, join(out, "support.ts")], { stdio: "inherit" });
  // WasmGC has no process.argv: the web arm runs the 4,000-mesh workload only.
  const game = join(out, "game.ts");
  writeFileSync(game, readFileSync(join(here, "game.ts"), "utf8").replace('Number(process.argv[2] ?? "4000")', "4000"));
  writeFileSync(join(out, "engine.ffi.json"), JSON.stringify({ functions: [], libraries: [] }));
  const link = { imports: {}, memory: { module: "env", name: "memory", shared: true }, allocator: { module: "engine", alloc: "malloc", free: "free" } };
  writeFileSync(join(out, "engine.link.json"), JSON.stringify(link));
  const config = JSON.parse(readFileSync(join(here, "bindings.json"), "utf8"));
  const include = join(runtimeNative, "include");
  writeFileSync(join(out, "bindings.json"), JSON.stringify({
    ...config,
    catalog: join(repo, "packages/three-native/api/catalog.json"),
    engine: { ...config.engine, header: join(include, "threenative/abi/tn_abi.h"), numbered: fast },
    ...(fast ? { memory: { "Object3D.position": 0 } } : {}),
    support: join(out, "support.ts"),
    parts: join(here, "parts.ts"),
    ffi: join(out, "engine.ffi.json"),
    link: join(out, "engine.link.json"),
    declarations: resolve(repo, "packages/core/node_modules/@types/three"),
    compilerOptions: {
      ...config.compilerOptions,
      paths: { "scriptw/weak": [join(src, "packages/intrinsics/weak.ts")], "scriptw/math3d": [join(src, "packages/intrinsics/math3d.ts")] },
    },
  }, null, 2));
  execFileSync(process.execPath, [join(src, "scripts/bindings/generate.mjs"), join(out, "bindings.json"), "--entry", game, "--out", gen], { stdio: "inherit" });
  // The engine archive's own flags (preset wasm-threads): the module's memory is shared, so the game can import it.
  const flags = ["-O3", "-msimd128", "-flto=thin", "-pthread"];
  const direct = fast ? ["-include", join(here, "direct.h")] : [];
  const objects = [join(out, "shim.o"), join(out, "context.o")];
  execFileSync("emcc", ["-std=c11", ...flags, "-Dlib_alloc=malloc", "-Dlib_free=free", ...direct, "-I", include, "-I", gen, "-c", join(gen, "shim.c"), "-o", objects[0]]);
  execFileSync("emcc", ["-std=c11", ...flags, "-I", include, "-c", join(here, "context.c"), "-o", objects[1]]);
  if (fast) {
    objects.push(join(out, "direct.o"));
    execFileSync("em++", ["-std=c++20", ...flags, "-fwasm-exceptions", "-DNDEBUG", "-I", include, "-I", join(runtimeNative, "src"), "-c", join(here, "direct.cpp"), "-o", objects[2]]);
  }
  const symbols = JSON.parse(readFileSync(join(gen, "ffi.json"), "utf8")).functions.map((f) => `_${f.symbol}`);
  execFileSync("em++", [...flags, "-fwasm-exceptions", ...objects, ...ENGINE_LIBS.map((name) => join(libs, `libtn_engine_${name}.a`)),
    "-o", join(out, "engine.js"), "--no-entry", "-sMODULARIZE=1", "-sEXPORT_NAME=createEngine", "-sENVIRONMENT=node", "-sALLOW_MEMORY_GROWTH=1",
    "-sALLOW_TABLE_GROWTH=1", "-sSTACK_SIZE=1MB", `-sEXPORTED_FUNCTIONS=${[...symbols, "_bind_set_dispatcher", "_malloc", "_free"].join(",")}`,
    "-sEXPORTED_RUNTIME_METHODS=wasmMemory,wasmExports"], { stdio: ["ignore", "ignore", "pipe"] });
  const { compile } = await import(pathToFileURL(join(src, "packages/compiler/dist/index.js")).href);
  const result = await compile(join(gen, "entry.ts"), {
    outDir: join(out, "wasmgc"), outPath: join(out, "wasmgc/game.wasm"), outputKind: "wasmgc", conditions: ["wasmgc"],
    ffiProfilePath: join(gen, "ffi.json"), wasmLink: JSON.parse(readFileSync(join(gen, "link.json"), "utf8")),
  });
  if (!result.ok) throw new Error(result.diagnostics.map((d) => `${d.code}: ${d.message}`).join("\n"));
  return out;
}

function run(command, commandArgs, options = {}) {
  const r = spawnSync(command, commandArgs, { encoding: "utf8", ...options });
  if (r.status !== 0) throw new Error(`${command} exited ${r.status}\n${r.stderr}`);
  const checksum = /^checksum (\S+) meshes (\d+)$/m.exec(r.stdout);
  const median = /^median_ms (\S+)/m.exec(r.stderr);
  if (!checksum || !median) throw new Error(`unexpected output\n${r.stdout}\n${r.stderr}`);
  return { checksum: checksum[1], meshes: Number(checksum[2]), medianMs: Number(median[1]) };
}

const count = flag("--count", "4000");
const runV8 = () => run(process.execPath, ["--import", "tsx", join(here, "game.ts"), count], { cwd: resolve(repo, "packages/core") });

const arm = flag("--arm", "scriptw");
const runs = Number(flag("--runs", "1"));
if (args.includes("--churn")) {
  const churnBinary = await buildScriptw(false, true);
  const r = spawnSync(churnBinary, [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`churn exited ${r.status}\n${r.stderr}`);
  process.stdout.write(r.stdout);
  const growth = Number(/growth_pct (\S+)/.exec(r.stdout)?.[1]);
  console.log(Number.isFinite(growth) && growth <= 10 ? "CHURN LEVEL" : "CHURN GREW");
  process.exit(Number.isFinite(growth) && growth <= 10 ? 0 : 1);
}
if (args.includes("--web")) {
  // AC-6: the same game phase four ways, interleaved per round: upstream three on V8, three through today's JS bridge
  // over the engine's Wasm ABI module, and the scriptw WasmGC game calling that engine by name and with fast paths.
  const libs = need("TN_WASM_LIBS");
  const webDirs = { "wasmgc-by-name": await buildWeb(false), "wasmgc-fast": await buildWeb(true) };
  const tsconfig = join(need("SPIKE_OUT"), "bridge.tsconfig.json");
  writeFileSync(tsconfig, JSON.stringify({ extends: resolve(repo, "packages/core/tsconfig.json"), compilerOptions: { paths: { three: [join(here, "bridge-three.ts")] } } }));
  const core = { cwd: resolve(repo, "packages/core") };
  const arms = {
    vanilla: () => runV8(),
    bridge: () => run(process.execPath, ["--import", "tsx", join(here, "game.ts"), "4000"], { ...core, env: { ...process.env, TN_ABI_MODULE: join(libs, "tn-native-engine-abi-module.js"), TSX_TSCONFIG_PATH: tsconfig } }),
    ...Object.fromEntries(Object.entries(webDirs).map(([name, dir]) => [name, () => run(process.execPath, [join(here, "web-host.mjs"), dir])])),
  };
  const seen = new Set();
  for (let i = 0; i < runs; i++)
    for (const [name, arm] of Object.entries(arms)) {
      const r = arm();
      seen.add(`${r.checksum}/${r.meshes}`);
      console.log(`${name} checksum ${r.checksum} meshes ${r.meshes} median_ms ${r.medianMs}`);
    }
  console.log(seen.size === 1 ? "CHECKSUM MATCH" : "CHECKSUM MISMATCH");
  process.exit(seen.size === 1 ? 0 : 1);
}
const binary = arm === "scriptw" ? await buildScriptw(args.includes("--fast"), false) : null;
const results = [];
for (let i = 0; i < runs; i++) results.push(arm === "scriptw" ? run(binary, [count]) : runV8());
for (const r of results) console.log(`${arm} checksum ${r.checksum} meshes ${r.meshes} median_ms ${r.medianMs}`);
if (flag("--check-against", null) === "v8") {
  const v8 = runV8();
  console.log(`v8 checksum ${v8.checksum} meshes ${v8.meshes} median_ms ${v8.medianMs}`);
  const same = results.every((r) => r.checksum === v8.checksum && r.meshes === v8.meshes);
  console.log(same ? "CHECKSUM MATCH" : "CHECKSUM MISMATCH");
  process.exitCode = same ? 0 : 1;
}
