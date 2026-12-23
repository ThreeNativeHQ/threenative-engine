#!/usr/bin/env node
// PRD-974 spike runner. Builds game.ts with scriptw against the C++ engine through tn_abi.h and runs it beside the
// V8 arm (tsx + three). Needs a scriptw checkout (SCRIPTW_SRC) with its Linux LLVM helper and runtime pack built, and
// the engine core libraries (TN_ENGINE_LIBS: a CMake build with -DTN_ENGINE_CORE_ONLY=ON). Build output goes to
// SPIKE_OUT, never into the repository.
//
//   node run.mjs --arm scriptw|v8 [--fast] [--count 4000] [--check-against v8] [--runs 3]
//   node run.mjs --build desktop --suite all  (diagnostics) or --inspect desktop --suite all  (windowed packages), then --replay desktop --suite all
//   node run.mjs --player <project/src/game.ts> --canvas --package [--frames N]  (Linux X11, native CSS HUD)
//   node run.mjs --player <src/game.ts> [--frames 1] [--canvas]  (Linux headless, TN_PLAYER_ASSETS, TN_PLAYER_KEYS)
// At launch TN_PLAYER_FRAMES overrides the baked limit. TN_PLAYER_CHECKPOINTS=1,60 logs
// published game state after those frames. TN_PLAYER_KEYS provides one semicolon-separated snapshot per tick.
//   node --experimental-wasm-rab-integration run.mjs --web --player <src/game.ts> [--host-render] [--ticks --runs 3]
//   node run.mjs --churn [--fast]
//   node run.mjs --web [--runs 3]   (also TN_WASM_LIBS: an Emscripten build of the engine, preset wasm-threads, with the
//                                    tn-native-engine-abi-module target built; emcc on PATH)
//
// --fast turns on the generator's numbered calls and leased Object3D transforms.
import { buildCanvas, finishCatalog, scriptwCatalog } from "./catalog.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { targetCpu } from "./target-cpu.mjs";

// Node 20 cannot load the runner's .ts imports (tsx/esm/api); Node 23.6 is the floor.
const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
if (nodeMajor < 23 || (nodeMajor === 23 && nodeMinor < 6))
  throw new Error(
    `TN_SCRIPTW_NODE: Node ${process.versions.node} is too old; Scriptw's runner needs Node >= 23.6`,
  );

// A build or run that throws reports its first TN_ code to engine telemetry before it exits (telemetry.mjs).
const holes = await import("./telemetry.mjs");
const failed = async (error) => {
  process.exitCode = 1;
  console.error(error);
  holes.reportFailure(error, { game: holes.gameName(args.includes("--player") ? args[args.indexOf("--player") + 1] : undefined) });
  await holes.flushHoles();
  process.exit(1);
};
process.on("uncaughtException", failed);
process.on("unhandledRejection", failed);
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

if (args.includes("--build") || args.includes("--replay") || args.includes("--inspect") || args.includes("--suite")) {
  const { buildDesktop, desktopMode } = await import("./desktop.mjs");
  const locked = ["--baseline","--assess"].includes(args[0]) && args.at(-2)==="--locked" && args.at(-1)==="1";
  const mode = desktopMode(locked?args.slice(0,-2):args);
  process.exitCode = await buildDesktop(need("SPIKE_OUT"), need("SCRIPTW_SRC"),mode,locked) ? 0 : 1;
  process.exit(process.exitCode);
}
const player = flag("--player", null);
const pack = args.includes("--package");
// PRD-1003: report-only through every static stage, one table at the end.
const censusRun = args.includes("--census");
if (censusRun && !player) throw new Error("--census requires --player <src/game.ts>");
if (censusRun) process.env.TN_SCRIPTW_CENSUS = "1";
const {
  SHIM_HOLE_SCAN_RE,
  applyConditionalHoles,
  bindingHoles,
  bindingProcessHoles,
  census,
  crashHoles,
  llvmIrHoles,
  reachableGameFiles,
  runHoles,
  runtimeHoles,
  typeHole,
  unmappedImportHoles,
} = await import("./census.mjs");
const errorCodeOf = (error, fallback) => /^(TN_[A-Z0-9_]+)/u.exec(String(error?.message ?? error))?.[1] ?? fallback;
const errorDetailOf = (error) => String(error?.message ?? error).split("\n")[0].slice(0, 160);
if (pack && (!player || !args.includes("--canvas") || args.includes("--web") || args.includes("--compile-only")))
  throw new Error("--package requires --player <src/game.ts> --canvas on Linux");
let hud;
if (pack || censusRun) {
  try {
    hud = await (await import("./package.mjs")).packageHud(player);
  } catch (error) {
    if (!censusRun) throw error;
    census.hole("hud", errorCodeOf(error, "TN_HUD_UNSUPPORTED"), "src/ui", errorDetailOf(error));
  }
}
const frames = Number(flag("--frames",pack ? "2147483647" : "1"));
const censusFrames = censusRun ? Number(flag("--census-frames", "1800")) : 1800;
if (censusRun && (!Number.isSafeInteger(censusFrames) || censusFrames < 0))
  throw new Error(`Invalid --census-frames: ${flag("--census-frames", "")}`);
const staticOnly = censusRun && censusFrames === 0;
const devOpt = censusRun || process.env.TN_SCRIPTW_DEV_OPT === "1";
const tsl = flag("--tsl", null);
const ENGINE_LIBS = ["abi", "bindings", "shader", "scene", "animation", "lod", "vsm", "foundation"];

const include = join(runtimeNative, "include");
function generate(out,entry,fast,{churn,paths,link}) {
  const src = need("SCRIPTW_SRC");
  const gen = join(out,"gen");
  const three = resolve(repo,"packages/core/node_modules/three");
  const config = JSON.parse(readFileSync(join(here, "bindings.json"), "utf8"));
  const parts = join(out, "parts.ts");
  const template = tsl || player ? join(out, "tsl-parts.ts") : join(here, "parts.ts");
  const setters = Array.from({length:16}, (_, i) =>
    `if (level === ${i}) set(this.handle, "mipmaps.${i}.data");`).join("\n        else ");
  const hooks = churn || player;
  const source = readFileSync(template, "utf8").replace("/* mip level setters */", setters);
  // Standalone shaders have no callback storage or automatic mesh batching.
  writeFileSync(parts, hooks ? source : source.replace(/get __hasRenderHook\(\): boolean \{[^}]*\}/u, ""));
  const absolute = {
    ...config,
    link,
    catalog: scriptwCatalog(out, three),
    engine: { ...config.engine, header: join(include, "threenative/abi/tn_abi.h"), numbered: fast },
    memory: fast ? config.memory : {},
    ...(hooks ? { callbacks: ["onBeforeRender"], flush: ["Object3D.updateMatrixWorld"] } : {}),
    support: join(out, "support.ts"),
    parts,
    ffi: join(out, "engine.ffi.json"),
    declarations: resolve(repo, "packages/core/node_modules/@types/three"),
    compilerOptions: {
      ...config.compilerOptions,
      paths: { ...paths, "scriptw/weak": [join(src, "packages/intrinsics/weak.ts")], "scriptw/math3d": [join(src, "packages/intrinsics/math3d.ts")] },
    },
  };
  writeFileSync(join(out, "bindings.json"), JSON.stringify(absolute, null, 2));
  const generator = [join(src, "scripts/bindings/generate.mjs"), join(out, "bindings.json"), "--entry", entry, "--out", gen];
  let hadTopLevelBindingHoles = false;
  if (censusRun) {
    // The generator writes every file before it reports holes, so the type stage still runs.
    const r = spawnSync(process.execPath, generator, { encoding: "utf8", maxBuffer: 1 << 28 });
    const holes = bindingProcessHoles(r);
    for (const h of holes) census.hole(h.stage, h.code, h.where, h.detail);
    hadTopLevelBindingHoles = holes.some((h) => {
      const hash = h.detail.indexOf("#");
      return hash >= 0 && !h.detail.slice(hash + 1).includes(".");
    });
  } else execFileSync(process.execPath, generator, { stdio: "inherit" });
  if (censusRun && !existsSync(join(gen, "bindings.ts"))) return { hadTopLevelBindingHoles };
  try {
    finishCatalog(gen);
  } catch (error) {
    if (!censusRun) throw error;
    census.hole("stage", errorCodeOf(error, "TN_SCRIPTW_CATALOG_PATCH"), "gen/bindings.ts", errorDetailOf(error));
  }
  if (player) {
    const globalsFile = join(gen, "globals.ts");
    if (existsSync(globalsFile)) {
      const globals = readFileSync(globalsFile, "utf8")
        .replace(/class EngineDocument \{[^\n]*\}/,
          `class EngineDocument {
  createElement<T = EngineHTMLCanvasElement>(_name: string): T { return new EngineHTMLCanvasElement() as unknown as T; }
  querySelector<T = EngineHTMLCanvasElement>(_selector: string): T | null { return new EngineHTMLCanvasElement() as unknown as T; }
  querySelectorAll<T = EngineHTMLCanvasElement>(_selector: string): T[] { return []; }
  getElementById<T = EngineHTMLCanvasElement>(_id: string): T | null { return new EngineHTMLCanvasElement() as unknown as T; }
  body: EngineHTMLCanvasElement = new EngineHTMLCanvasElement();
  head: HTMLElement | null = null;
  documentElement: HTMLElement | null = null;
  activeElement: HTMLElement | null = null;
  fullscreenElement: HTMLElement | null = null;
  pointerLockElement: HTMLElement | null = null;
  visibilityState = "visible";
  hidden = false;
  baseURI = "file:///";
  exitFullscreen(): Promise<void> { return Promise.resolve(); }
  addEventListener(_type: string, _listener: (event: MouseEvent) => void): void {}
  removeEventListener(_type: string, _listener: (event: MouseEvent) => void): void {}
  exitPointerLock(): void {}
  requestPointerLock(): Promise<void> | void {}
}`)
        .replace("declare global {", `declare global {
  interface MouseEvent { readonly movementX: number; readonly movementY: number; }
  interface KeyboardEvent extends Event { readonly key: string; readonly code: string; readonly repeat?: boolean; }
  type HTMLElement = EngineHTMLCanvasElement;
  type HTMLButtonElement = EngineHTMLCanvasElement;
  type HTMLInputElement = EngineHTMLCanvasElement;
  type HTMLDivElement = EngineHTMLCanvasElement;
  type HTMLSpanElement = EngineHTMLCanvasElement;
  type HTMLFieldSetElement = EngineHTMLCanvasElement;
  type HTMLLabelElement = EngineHTMLCanvasElement;
  type HTMLSelectElement = EngineHTMLCanvasElement;
  type HTMLTextAreaElement = EngineHTMLCanvasElement;
  type SVGSVGElement = EngineHTMLCanvasElement;`);
      writeFileSync(globalsFile, globals);
    }
    const bindingsFile = join(gen, "bindings.ts");
    if (existsSync(bindingsFile)) {
      let bindings = readFileSync(bindingsFile, "utf8");
      // Three's own `instanceof Mesh` narrows to a mesh whose material is untyped; Scriptw's
      // generated generic uses the union default, rejecting ordinary single-material access.
      bindings = bindings.replace(
        "get material(): TMaterial { return this.meshMaterial as TMaterial; }",
        "get material(): Material { return this.meshMaterial as unknown as Material; }",
      ).replace(
        "set material(value: TMaterial) { this.meshMaterial = value; }",
        "set material(value: Material | Material[] | undefined) { if (value !== undefined) this.meshMaterial = value; }",
      );
      const anchor = `  constructor(made?: Handle) {
    super(made ?? construct(809, 0));
  }`;
      // Page elements on the native shell: document.createElement returns the canvas wrapper, and
      // game UI code writes the ordinary HTMLElement surface onto it.
      const canvasClass = "export class HTMLCanvasElement extends EngineObject {";
      if (bindings.includes(canvasClass) && !bindings.includes("className = \"\"")) {
        bindings = bindings.replace(canvasClass, `${canvasClass}
  className = "";
  hidden = false;
  textContent: string | null = "";
  innerHTML = "";
  type = "";
  name = "";
  value = "";
  checked = false;
  disabled = false;
  style: { [key: string]: string } = {};
  private _lastChild: HTMLCanvasElement | null = null;
  get lastChild(): HTMLCanvasElement | null { if (this._lastChild === null) this._lastChild = new HTMLCanvasElement(); return this._lastChild; }
  children: HTMLCanvasElement[] = [];
  onclick: (() => void) | undefined = undefined;
  append(..._nodes: (HTMLCanvasElement | string)[]): void {}
  setAttribute(_name: string, _value: string): void {}
  getAttribute(_name: string): string | null { return null; }
  removeAttribute(_name: string): void {}
  focus(): void {}
  blur(): void {}
  click(): void { if (!this.disabled) this.onclick?.(); }
  querySelector(_selector: string): HTMLCanvasElement | null { return new HTMLCanvasElement(); }
  querySelectorAll(_selector: string): HTMLCanvasElement[] { return []; }
  addEventListener(_type: string, _listener: (event: Event) => void): void {}
  removeEventListener(_type: string, _listener: (event: Event) => void): void {}
  requestPointerLock(): Promise<void> | void {}`);
      }
      if (bindings.includes(anchor) && !bindings.includes("ellipse(aX: number")) {
        bindings = bindings.replace(anchor, `  ellipse(aX: number, aY: number, xRadius: number, yRadius: number, aStartAngle: number, aEndAngle: number, aClockwise?: boolean, aRotation?: number): void {
    this.save();
    this.translate(aX, aY);
    if (aRotation) this.rotate(aRotation);
    this.scale(1, yRadius / xRadius);
    this.arc(0, 0, xRadius, aStartAngle, aEndAngle, aClockwise);
    this.restore();
  }
${anchor}`);
      }
      writeFileSync(bindingsFile, bindings);
    }
  }
  if (tsl || player) appendFileSync(join(gen, "shim.c"), "\ndouble playerAdopt(tn_handle_t h) { return adopt(h); }\n");
  return { hadTopLevelBindingHoles };
}

let censusBuildMeta = null;

async function buildScriptw(fast, churn) {
  const src = need("SCRIPTW_SRC");
  const libs = staticOnly ? null : need("TN_ENGINE_LIBS");
  const out = join(need("SPIKE_OUT"), player ? "player" : churn ? "churn" : fast ? "fast" : "by-name");
  const gen = join(out, "gen");
  mkdirSync(gen, { recursive: true });
  const three = resolve(repo, "packages/core/node_modules/three");
  try {
    execFileSync(process.execPath, [join(src, "scripts/bindings/three-math.mjs"), three, join(out, "support.ts")], censusRun ? { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] } : { stdio: "inherit" });
  } catch (error) {
    if (!censusRun) throw error;
    census.hole("stage", "TN_SCRIPTW_MATH_BUILD", "support.ts", errorDetailOf(error));
    return null;
  }
  const ffi = {
    functions: churn ? [{ name: "spikeRss", symbol: "spike_rss", params: [], returns: "f64" }] : [],
    libraries: staticOnly ? [] : [join(gen, "libengine.a"), ...ENGINE_LIBS.map((name) => join(libs, `libtn_engine_${name}.a`))],
    system_libraries: ["stdc++", "m", "pthread"],
  };
  // Full desktop material bindings can decode streamed mips. Core-only archives omit that API.
  if (!player && libs && existsSync(join(libs, "libtn_engine_gltf.a"))) {
    ffi.libraries.push(...["libtn_engine_gltf.a", "libtn_engine_basisu.a", "libwebp-build/libwebp.a", "libwebp-build/libsharpyuv.a"].map(name => join(libs, name)));
  }
  let game = null;
  if (player) {
    try {
      game = (await import("./player.mjs")).playerEntry(out, player, ffi, frames, hud, { staticOnly });
    } catch (error) {
      if (!censusRun) throw error;
      census.hole("stage", errorCodeOf(error, "TN_SCRIPTW_STAGE_FAILED"), "playerEntry", errorDetailOf(error));
      return null;
    }
  }
  censusBuildMeta = game ? { paths: game.paths, gameEntry: game.gameEntry } : null;
  if (tsl || player) {
    try {
      (await import("./tsl.mjs")).addTsl(out, ffi, tsl ?? player);
    } catch (error) {
      if (!censusRun) throw error;
      census.hole("stage", errorCodeOf(error, "TN_SCRIPTW_STAGE_FAILED"), "tsl", errorDetailOf(error));
      return null;
    }
  }
  let canvas = [];
  if (args.includes("--canvas") && !staticOnly) {
    try {
      canvas = buildCanvas(runtimeNative, gen, ffi);
    } catch (error) {
      if (!censusRun) throw error;
      census.hole("stage", errorCodeOf(error, "TN_SCRIPTW_STAGE_FAILED"), "canvas", errorDetailOf(error));
      return null;
    }
  }
  writeFileSync(join(out, "engine.ffi.json"), JSON.stringify(ffi, null, 2));
  const entry=game?.entry ?? flag("--fixture", tsl) ?? join(here, churn ? "churn.ts" : "game.ts");
  const { hadTopLevelBindingHoles } = generate(out,entry,fast,{churn,paths:game?.paths});
  if (censusRun && !existsSync(join(gen, "bindings.ts"))) return null;
  if (player) appendFileSync(join(gen, "bindings.ts"), `
declare function playerDecodeModel(bytes:Uint8Array,path:Uint8Array):number;
declare function playerModelClip(index:number):number;
export type GLTF = {scene:Group; animations:AnimationClip[]};
export function decodeModel(bytes:Uint8Array,path:string):GLTF {
  // The path resolves the cook's shared images beside the model.
  const id=playerDecodeModel(bytes,new TextEncoder().encode(path));
  if(!id) throw new Error("TN_NATIVE_GLTF");
  const scene=new Group(handleOf(id));
  const animations:AnimationClip[]=[];
  for(let i=0;;i++){
    const clip=playerModelClip(i);
    if(clip===0) break;
    if(clip<0) throw new Error("TN_NATIVE_GLTF_CLIP");
    animations.push(present(adoptAnimationClip(clip),"AnimationClip"));
  }
  scene.readModelChildren();
  return {scene,animations};
}
declare function playerLoad(path: Uint8Array): bigint;
declare function playerPoll(asset: bigint): number;
declare function playerCopy(asset: bigint, out: Uint8Array): boolean;
export class GLTFLoader {
  setMeshoptDecoder(_decoder?: unknown): this { return this; }
  setDRACOLoader(_decoder?: unknown): this { return this; }
  setKTX2Loader(_decoder?: unknown): this { return this; }
  async loadAsync(path:string):Promise<GLTF> {
    const assetPath=path.startsWith("/") ? path.slice(1) : path;
    let asset=playerLoad(new TextEncoder().encode(assetPath));
    if(asset===0n) asset=playerLoad(new TextEncoder().encode("public/"+assetPath));
    if(asset===0n) throw new Error("TN_PLAYER_LOAD "+path);
    for(;;){
      const size=playerPoll(asset);
      if(size<0) throw new Error("TN_PLAYER_ASSET "+path);
      if(size>0){
        const out=new Uint8Array(size);
        if(!playerCopy(asset,out)) throw new Error("TN_PLAYER_COPY "+path);
        return decodeModel(out,assetPath);
      }
      await hostTurnYield();
    }
  }
}
`);
  if (player) {
    // three's canvas accepts context attributes and a typed attribute takes an element count.
    const bindings = join(gen, "bindings.ts");
    const text = readFileSync(bindings, "utf8");
    const patched = text
      .replaceAll('getContext(kind: "2d"): CanvasRenderingContext2D | null {', 'getContext(kind: "2d", _attributes?: { willReadFrequently?: boolean }): CanvasRenderingContext2D | null {')
      .replace(/(export class Float32BufferAttribute extends BufferAttribute \{\n {2}constructor\(array: )/, "$1number | ")
      .replace(/(export class Float32BufferAttribute extends BufferAttribute \{[\s\S]*?constructor\(array\?: )/, "$1number | ")
      // Material parameters take a ColorRepresentation; every one reaches Color.set, which parses CSS strings.
      .replace(/export interface \w+MaterialParameters \{[^}]*\}/g, (block) => block.replaceAll("?: Color | number;", "?: Color | number | string;"))
      .replace("made ?? makeFloat32BufferAttribute(array!, itemSize!, normalized)", 'made ?? makeFloat32BufferAttribute(typeof array === "number" ? new Float32Array(array) : array!, itemSize!, normalized)');
    if (patched === text) {
      if (!censusRun) throw new Error("TN_SCRIPTW_BINDINGS_PATCH");
      census.hole("stage", "TN_SCRIPTW_BINDINGS_PATCH", "gen/bindings.ts", "bindings patch did not match");
    } else {
      writeFileSync(bindings, patched);
    }
    if (censusRun && hadTopLevelBindingHoles && existsSync(bindings) && existsSync(join(gen, "tsconfig.json"))) {
      const [{ default: ts }, { missingMembers }] = await Promise.all([
        import("typescript"),
        import(pathToFileURL(join(src, "scripts/bindings/used-imports.mjs")).href),
      ]);
      const tsconfig = JSON.parse(readFileSync(join(gen, "tsconfig.json"), "utf8"));
      const options = ts.parseJsonConfigFileContent({ compilerOptions: tsconfig.compilerOptions }, ts.sys, gen).options;
      const own = ["bindings.ts", "runtime.ts", "support.ts", "globals.ts", "entry.ts"].map((f) => join(gen, f));
      const globals = existsSync(join(gen, "globals.ts")) ? [join(gen, "globals.ts")] : [];
      const bindingsText = readFileSync(bindings, "utf8");
      const constructible = (name) => {
        const esc = name.replace(/[$()*+.?[\\\]^{|}]/gu, "\\$&");
        return !new RegExp(`export class ${esc}(?:<[^>]*>)? extends [^{]+\\{\\s*constructor\\(made: Handle\\)`, "u").test(bindingsText);
      };
      const cfg = JSON.parse(readFileSync(join(here, "bindings.json"), "utf8"));
      const diagCode = cfg.diagnostic ?? "TN_NATIVE_TS_UNSUPPORTED_EXPORT";
      const spec = cfg.specifiers?.[0] ?? "three";
      const lines = missingMembers({ ts, entry: resolve(entry), options, module: bindings, bindings: own, globals, constructible })
        .map((m) => `${diagCode} ${spec}#${m.owner}.${m.name} (${m.file}:${m.line}): not in the catalog`);
      for (const h of bindingHoles(lines.join("\n"))) census.hole(h.stage, h.code, h.where, h.detail);
    }
    // three's Vector3.toArray() is a Vector3Tuple. Scriptw lowers the overloaded generated method with one
    // array return, so staged sources that need the tuple call toTuple() (midway.mjs).
    const math = join(gen, "support.ts");
    const vector = readFileSync(math, "utf8");
    let tuple = vector.replace("export class Vector3 extends SmallValue {", "$&\n  toTuple(): [number, number, number] { return [this.x, this.y, this.z]; }");
    if (tuple === vector) {
      if (!censusRun) throw new Error("TN_SCRIPTW_VECTOR3_TUPLE");
      census.hole("stage", "TN_SCRIPTW_VECTOR3_TUPLE", "gen/support.ts", "Vector3 patch did not match");
    }
    // Scriptw lowers every toArray overload to this one implementation; no-argument calls
    // expect a number[] tuple, while callers handing a typed array still get that array back.
    const arraySignature = "toArray(array: number[] | Float32Array | Float64Array = [], offset: number = 0): number[] | Float32Array | Float64Array {";
    const arrayCount = tuple.split(arraySignature).length - 1;
    if (!arrayCount) {
      if (!censusRun) throw new Error("TN_SCRIPTW_TO_ARRAY");
      census.hole("stage", "TN_SCRIPTW_TO_ARRAY", "gen/support.ts", "toArray patch did not match");
    } else {
      tuple = tuple
        .replaceAll("fromArray(array: number[] | Float32Array | Float64Array, offset: number = 0)",
          "fromArray(array: readonly number[] | Float32Array | Float64Array, offset: number = 0)")
        .replaceAll(arraySignature, "toArray(array: number[] | Float32Array | Float64Array = [], offset: number = 0): number[] {")
        .replace(/(toArray\(array: number\[\] \| Float32Array \| Float64Array = \[\], offset: number = 0\): number\[\] \{[\s\S]*?)return array;/g, "$1return array as number[];");
    }
    // Matrix4.decompose only reads the matrix. The generated method still writes the copy back, which an
    // engine-owned matrix (matrixWorld) refuses, so it returns without the write.
    const start = tuple.indexOf("  decompose(position: Vector3, quaternion: Quaternion, scale: Vector3): this {");
    const end = tuple.indexOf("\n  makePerspective(", start);
    if (start < 0 || end < 0) {
      if (!censusRun) throw new Error("TN_SCRIPTW_MATRIX4_DECOMPOSE");
      census.hole("stage", "TN_SCRIPTW_MATRIX4_DECOMPOSE", "gen/support.ts", "Matrix4.decompose patch did not match");
      writeFileSync(math, tuple);
    } else {
      writeFileSync(math, tuple.slice(0, start) + tuple.slice(start, end).replaceAll("return this.stored();", "return this;") + tuple.slice(end));
    }
  }
  if (!staticOnly) {
    let objects;
    try {
      objects = [join(gen, "shim.c"), join(here, "context.c"), ...(tsl || player ? [join(here,"tsl.c")] : [])].map((source, i) => {
        const object = join(gen, `${i}.o`);
        execFileSync("clang", ["-std=c11", ...(canvas.length ? ["-DSCRIPTW_CANVAS"] : []), "-O3", "-Wall", "-Wextra", "-I", include, "-I", gen, "-c", source, "-o", object], censusRun ? { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] } : undefined);
        return object;
      });
      // Scriptw 0.5.1 misses promise adapters emitted for deferred record materialization.
      // Archive the matching runtime object so the linker pulls it only on demand.
      if (player)
        objects.push(
          join(src, `packages/runtime-linux-x64-gnu/artifacts/${devOpt ? "dev" : "release"}/runtime/default/scr_async_dyn.o`),
        );
      rmSync(join(gen, "libengine.a"), {force:true});
      execFileSync("ar", ["rcs", join(gen, "libengine.a"), ...objects, ...canvas], censusRun ? { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] } : undefined);
    } catch (error) {
      if (!censusRun) throw error;
      const detail = `${error?.stderr ?? error?.message ?? error}`.split("\n").find((l) => l.trim())?.slice(0, 160) ?? "native archive build failed";
      census.hole("stage", "TN_SCRIPTW_NATIVE_BUILD_FAILED", "gen/libengine.a", detail);
      return null;
    }
  }
  const { compile } = await import(pathToFileURL(join(src, "packages/compiler/dist/index.js")).href);
  const bin = join(out, "bin");
  const llvmPath = join(bin, "entry.ll");
  const compileOpts = {
    outDir: bin,
    backend: "llvm",
    conditions: ["wasmgc"],
    ffiProfilePath: join(gen, "ffi.json"),
    nativeExports: [{ name: "dispatch", symbol: "bind_dispatch", params: ["f64", "f64"], returns: "f64" }],
    ...targetCpu(),
    ...(devOpt ? { optimization: "dev" } : {}),
  };
  let result;
  try {
    result = await compile(join(gen, "entry.ts"), {
      ...compileOpts,
      outPath: staticOnly ? llvmPath : join(bin, "game"),
      outputKind: staticOnly ? "llvm" : "exe",
    });
  } catch (error) {
    if (!censusRun) throw error;
    census.hole("types", "TN_SCRIPTW_COMPILE_FAILED", "entry.ts", errorDetailOf(error));
    return null;
  }
  if (!result.ok && censusRun) {
    const read = (file) => { try { return readFileSync(file, "utf8"); } catch { return undefined; } };
    if (result.diagnostics.length === 0) census.hole("types", "TN_SCRIPTW_COMPILE_FAILED", "entry.ts", "compile failed without diagnostics");
    else for (const d of result.diagnostics) { const h = typeHole(d, read); census.hole(h.stage, h.code, h.where, h.detail); }
    return null;
  }
  if (!result.ok) throw new Error(result.diagnostics.map((d) => `${d.code}: ${d.message}${d.loc?.file ? " (" + d.loc.file + "@" + d.loc.start + ")" : ""}`).join("\n"));
  let emittedLlvmPath = staticOnly ? llvmPath : null;
  if (censusRun && !staticOnly) {
    try {
      const llvmOutDir = join(bin, "llvm");
      const liveLlvmPath = join(llvmOutDir, "entry.ll");
      const llvmResult = await compile(join(gen, "entry.ts"), {
        ...compileOpts,
        outDir: llvmOutDir,
        outPath: liveLlvmPath,
        outputKind: "llvm",
      });
      if (llvmResult?.ok) emittedLlvmPath = liveLlvmPath;
    } catch {
      // Preserve executable build even if auxiliary LLVM IR emission fails.
    }
  }
  return staticOnly ? { binaryPath: null, llvmPath: emittedLlvmPath } : { binaryPath: result.binaryPath, llvmPath: emittedLlvmPath };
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
  // WasmGC has no process.argv. Compile in the same count the JS arms receive.
  const game = tsl ?? join(out, "game.ts");
  if (!tsl) writeFileSync(game, readFileSync(join(here, "game.ts"), "utf8").replace('Number(process.argv[2] ?? "4000")', count));
  const ffi = { functions: [], libraries: [] };
  if (tsl) (await import("./tsl.mjs")).addTsl(out, ffi, tsl);
  writeFileSync(join(out, "engine.ffi.json"), JSON.stringify(ffi));
  const link = { imports: {}, memory: { module: "env", name: "memory", shared: true }, allocator: { module: "engine", alloc: "malloc", free: "free" } };
  writeFileSync(join(out, "engine.link.json"), JSON.stringify(link));
  generate(out,game,fast,{link:join(out,"engine.link.json")});
  // The engine archive's own flags (preset wasm-threads): the module's memory is shared, so the game can import it.
  const flags = ["-O3", "-msimd128", "-flto=thin", "-pthread"];
  const objects = [join(out, "shim.o"), join(out, "context.o")];
  execFileSync("emcc", ["-std=c11", ...flags, "-Dlib_alloc=malloc", "-Dlib_free=free", "-I", include, "-I", gen, "-c", join(gen, "shim.c"), "-o", objects[0]]);
  execFileSync("emcc", ["-std=c11", ...flags, "-I", include, "-c", join(here, "context.c"), "-o", objects[1]]);
  if (tsl) {
    objects.push(join(out, "tsl.o"));
    execFileSync("emcc", ["-std=c11", ...flags, "-I", include, "-c", join(here, "tsl.c"), "-o", objects[2]]);
  }
  const symbols = JSON.parse(readFileSync(join(gen, "ffi.json"), "utf8")).functions.map((f) => `_${f.symbol}`);
  execFileSync("em++", [...flags, "-fwasm-exceptions", ...objects, ...ENGINE_LIBS.map((name) => join(libs, `libtn_engine_${name}.a`)),
    "-o", join(out, "engine.js"), "--no-entry", "-sMODULARIZE=1", "-sEXPORT_NAME=createEngine", "-sENVIRONMENT=node", "-sALLOW_MEMORY_GROWTH=1",
    "-sALLOW_TABLE_GROWTH=1", "-sSTACK_SIZE=1MB", `-sEXPORTED_FUNCTIONS=${[...symbols, "_bind_set_dispatcher", "_malloc", "_free"].join(",")}`,
    `-sEXPORTED_RUNTIME_METHODS=wasmMemory,wasmExports${tsl ? ",FS" : ""}`], { stdio: ["ignore", "ignore", "pipe"] });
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
  if (!checksum || !median || Number(checksum[2]) !== Number(count) || !Number.isFinite(Number(checksum[1])) || !Number.isFinite(Number(median[1]))) throw new Error(`unexpected output\n${r.stdout}\n${r.stderr}`);
  return { checksum: checksum[1], meshes: Number(checksum[2]), medianMs: Number(median[1]) };
}

const count = String(Number(flag("--count", "4000")));
if (!Number.isSafeInteger(Number(count)) || Number(count) < 1) throw new Error("Invalid count");
const runV8 = () => run(process.execPath, ["--import", "tsx", join(here, "game.ts"), count], { cwd: resolve(repo, "packages/core") });

const arm = flag("--arm", "scriptw");
const runs = Number(flag("--runs", "1"));
if (!Number.isSafeInteger(runs) || runs < 1) throw new Error("Invalid runs");
if (args.includes("--churn")) {
  const churnBinary = (await buildScriptw(args.includes("--fast"), true))?.binaryPath;
  const r = spawnSync(churnBinary, [], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`churn exited ${r.status}\n${r.stderr}`);
  process.stdout.write(r.stdout);
  const growth = Number(/growth_pct (\S+)/.exec(r.stdout)?.[1]);
  const claims = [...r.stdout.matchAll(/^claims (\d+)$/gm)].map(m => Number(m[1]));
  const ok = claims.length === 3 && claims[0] === (args.includes("--fast") ? 3 : 0) && claims[2] === 0 && Number.isFinite(growth) && growth <= 10 &&
    /^rss_warm [1-9]\d* rss_end [1-9]\d* .* children 0$/m.test(r.stdout);
  console.log(ok ? "CHURN LEVEL" : "CHURN FAILED");
  process.exit(ok ? 0 : 1);
}
if (args.includes("--web")) {
  if (player) {
    const kit=await import("./web-kit.mjs");
    const out=join(need("SPIKE_OUT"),"web-kit");
    await kit.webKit(player,out,need("SCRIPTW_SRC"),args.includes("--host-render"));
    if(args.includes("--ticks"))await kit.compareTicks(out,need("SCRIPTW_SRC"),runs);
    process.exit(0);
  }
  // AC-6: the same game phase five ways, interleaved per round: upstream three on V8, three through today's JS bridge
  // over the engine's Wasm ABI module, and the scriptw WasmGC game calling that engine by name and with fast paths.
  const libs = need("TN_WASM_LIBS");
  if (tsl) {
    execFileSync(process.execPath, [join(here, "web-host.mjs"), await buildWeb(true)], {stdio:"inherit"});
    process.exit(0);
  }
  const webDirs = { "wasmgc-by-name": await buildWeb(false), "wasmgc-fast": await buildWeb(true) };
  const tsconfig = join(need("SPIKE_OUT"), "bridge.tsconfig.json");
  writeFileSync(tsconfig, JSON.stringify({ extends: resolve(repo, "packages/core/tsconfig.json"), compilerOptions: { paths: { three: [join(here, "bridge-three.ts")] } } }));
  const core = { cwd: resolve(repo, "packages/core") };
  const bridge = (direct) => run(process.execPath, ["--import","tsx",join(here,"game.ts"),count], {
    ...core, env: {...process.env,TN_SPIKE_DIRECT:direct?"1":"0",TN_ABI_MODULE:join(libs,"tn-native-engine-abi-module.js"),TSX_TSCONFIG_PATH:tsconfig}
  });
  const arms = {
    vanilla: () => runV8(),
    bridge: () => bridge(false),
    "bridge-direct": () => bridge(true),
    ...Object.fromEntries(Object.entries(webDirs).map(([name, dir]) => [name, () => run(process.execPath, [join(here, "web-host.mjs"), dir])])),
  };
  const seen = new Set();
  for (let i = 0; i < runs; i++)
    for (const [name, arm] of (i % 2 ? Object.entries(arms).reverse() : Object.entries(arms))) {
      const r = arm();
      seen.add(`${r.checksum}/${r.meshes}`);
      console.log(`${name} checksum ${r.checksum} meshes ${r.meshes} median_ms ${r.medianMs}`);
    }
  console.log(seen.size === 1 ? "CHECKSUM MATCH" : "CHECKSUM MISMATCH");
  process.exit(seen.size === 1 ? 0 : 1);
}
const built = arm === "scriptw" ? await buildScriptw(Boolean(player) || args.includes("--fast"), false) : null;
const binary = built?.binaryPath ?? null;
if (censusRun) {
  if (built?.llvmPath && existsSync(built.llvmPath)) {
    for (const h of await llvmIrHoles(built.llvmPath)) census.hole(h.stage, h.code, h.where, h.detail);
    rmSync(built.llvmPath, { force: true });
  }
  const staged = join(need("SPIKE_OUT"), "player");
  const all = existsSync(staged)
    ? readdirSync(staged, { recursive: true }).filter((name) => /\.tsx?$/u.test(name) && !name.endsWith(".d.ts"))
    : [];
  const defaultGameEntry = join(staged, "kit/src/game.ts");
  const gameEntry = censusBuildMeta?.gameEntry && existsSync(censusBuildMeta.gameEntry)
    ? censusBuildMeta.gameEntry
    : existsSync(defaultGameEntry)
      ? defaultGameEntry
      : player;
  const gameFiles = gameEntry ? reachableGameFiles(gameEntry) : [];
  const gameFileSet = new Set(gameFiles.map((f) => resolve(f.file)));
  const shimByPath = new Map();
  const addShim = (filePath) => {
    const abs = resolve(filePath);
    if (shimByPath.has(abs) || gameFileSet.has(abs) || !existsSync(abs) || !/\.tsx?$/u.test(abs) || abs.endsWith(".d.ts")) return;
    shimByPath.set(abs, { file: abs, text: readFileSync(abs, "utf8") });
  };
  for (const name of all) {
    if (!name.startsWith("kit/src/")) addShim(join(staged, name));
  }
  for (const list of Object.values(censusBuildMeta?.paths ?? {})) {
    for (const p of list) addShim(p);
  }
  const shim = [...shimByPath.values()];
  for (const gf of gameFiles) {
    if (SHIM_HOLE_SCAN_RE.test(gf.text)) {
      shim.push(gf);
    }
  }
  if (censusBuildMeta?.paths) {
    const cfgSpecifiers = JSON.parse(readFileSync(join(here, "bindings.json"), "utf8")).specifiers ?? ["three", "three/webgpu", "three/tsl"];
    const allowedSpecifiers = [...cfgSpecifiers, "scriptw/weak", "scriptw/math3d"];
    for (const h of unmappedImportHoles(gameFiles, censusBuildMeta.paths, allowedSpecifiers))
      census.hole(h.stage, h.code, h.where, h.detail);
  }
  for (const h of crashHoles(gameFiles)) census.hole(h.stage, h.code, h.where, h.detail);
  const conditionalHoles = [];
  for (const h of runtimeHoles(shim, gameFiles))
    if (h.conditional) conditionalHoles.push(h);
    else census.hole(h.stage, h.code, h.where, h.detail);
  // The run stage: a static census cannot see a value trap or a refused stage that only a frame reaches.
  if (binary && censusFrames > 0) {
    // It runs the package a player gets (cooked assets, built UI), in a window: headless has no
    // GPU adapter. CI runs this under scripts/xvfb.sh.
    const { packagePlayer } = await import("./package.mjs");
    let packaged = false;
    try {
      await packagePlayer(need("SPIKE_OUT"), player, binary, hud);
      packaged = true;
    } catch (error) {
      const code = errorCodeOf(error, "TN_SCRIPTW_PACKAGE_FAILED");
      const stage = code.startsWith("TN_HUD_") || code.startsWith("TN_SCRIPTW_UI_") ? "hud" : "package";
      census.hole(stage, code, "package", errorDetailOf(error));
    }
    if (packaged) {
      const linux = join(need("SPIKE_OUT"), "linux");
      const env = { ...process.env, TN_PLAYER_FRAMES: String(censusFrames), TN_DEBUG_AUTOSTART: "1", TN_PLAYER_ASSETS: join(linux, "assets"), TN_SCRIPTW_UI: join(linux, "ui") };
      env.TN_SCRIPTW_WINDOW ??= "1280x720";
      env.SDL_VIDEODRIVER ??= "x11";
      if (process.platform === "linux") env.SDL_AUDIODRIVER ??= "dummy";
      const r = spawnSync(join(linux, "tn-scriptw-player"), [], { encoding: "utf8", env, maxBuffer: 1 << 30, timeout: 900000 });
      const reached = Math.max(0, ...[...`${r.stdout}`.matchAll(/^frame (\d+) /gmu)].map((m) => Number(m[1])));
      writeFileSync(join(need("SPIKE_OUT"), "census-run.log"), `${r.stdout}\n${r.stderr}`);
      console.log(`TN_SCRIPTW_CENSUS_RUN frames ${reached}/${censusFrames} exit ${r.status ?? r.signal} log ${join(need("SPIKE_OUT"), "census-run.log")}`);
      for (const h of runHoles(`${r.stdout}\n${r.stderr}`, { status: r.status, signal: r.signal, error: r.error, expected: censusFrames, reached }))
        if (h.conditional) conditionalHoles.push(h);
        else census.hole(h.stage, h.code, h.where, h.detail);
    }
  } else if (hud) {
    const { validateHudBuild } = await import("./package.mjs");
    try {
      await validateHudBuild(need("SPIKE_OUT"), player, hud);
    } catch (error) {
      census.hole("hud", errorCodeOf(error, "TN_SCRIPTW_UI_BUILD_FAILED"), "src/ui", errorDetailOf(error));
    }
  }
  applyConditionalHoles(conditionalHoles);
  console.log(census.table());
  process.exit(census.count ? 1 : 0);
}
if (pack && binary) {
  const {packagePlayer}=await import("./package.mjs");
  console.log(await packagePlayer(need("SPIKE_OUT"),player,binary,hud));
  process.exit(0);
}
if (player && binary && args.includes("--compile-only")) process.exit(0);
if (player || tsl || args.includes("--fixture")) {
  const playerEnv =
    process.platform === "linux" ? { ...process.env, SDL_AUDIODRIVER: process.env.SDL_AUDIODRIVER ?? "dummy" } : process.env;
  const r = spawnSync(binary, [], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 30, env: playerEnv });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  holes.reportOutput(r.stderr, { game: holes.gameName(player) });
  if (r.status !== 0) throw new Error(`TN_PLAYER_EXIT ${r.status ?? r.signal}`);
  const output = r.stdout;
  if (player && !output.includes(`frame ${process.env.TN_PLAYER_FRAMES ?? frames} ${process.env.TN_SCRIPTW_WINDOW ? "presented" : "pixels "}`)) throw new Error("TN_PLAYER_INCOMPLETE");
  await holes.flushHoles();
  process.exit(0);
}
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
