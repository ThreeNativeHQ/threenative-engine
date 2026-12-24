// PRD-1029: `import flock from "./flock.cpp"` compiles that file to WebAssembly and gives the game its
// functions and buffers. A kernel owns its memory: a wrong pointer traps in the kernel and leaves the
// engine alone, and the game copies whole arrays in and out.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The compiler a game installs once it has a kernel: Clang and LLD as WebAssembly, so no system toolchain. */
export const KERNEL_COMPILER = "@yowasp/clang";
export const KERNEL_COMPILER_VERSION = "22.0.0-git20695-13";

/** C++ element type to the typed array the game sees. */
const VIEWS = new Map([
  ["double", "Float64Array"],
  ["float", "Float32Array"],
  ["int", "Int32Array"],
  ["int16_t", "Int16Array"],
  ["int32_t", "Int32Array"],
  ["int8_t", "Int8Array"],
  ["uint16_t", "Uint16Array"],
  ["uint32_t", "Uint32Array"],
  ["uint8_t", "Uint8Array"],
]);

// A buffer reports the address of its `{ address, count }` pair through one export whose name carries
// its element type. The name stays a plain identifier, because the JavaScript form renames others.
const HEADER = `#pragma once
#include <stddef.h>
#include <stdint.h>
#define TN_EXPORT(result, name) extern "C" __attribute__((export_name(#name))) result name
#define TN_BUFFER(type, name, count) \\
  alignas(16) static type name[count]; \\
  extern "C" __attribute__((export_name("tn_buffer__" #type "__" #name))) const void* tn_buffer_##name() { \\
    static const uintptr_t pair[2] = {reinterpret_cast<uintptr_t>(name), static_cast<uintptr_t>(count)}; \\
    return pair; \\
  }
`;

const FLAGS = [
  "--target=wasm32-wasip1",
  "-mexec-model=reactor",
  "-std=c++20",
  "-O3",
  "-fno-exceptions",
  "-fno-rtti",
  "-Wall",
  "-Werror=return-type",
  // The name section stays, so a trap names the C++ function.
  "-Wl,--strip-debug",
  "-I.",
];

/**
 * `wasm` where the JavaScript engine has WebAssembly. `js` where it has none (iOS, QuickJS): the same
 * kernel converted to plain JavaScript, with the same results and without the speed.
 */
type KernelForm = "js" | "wasm";
const FORM_FLAGS: Readonly<Record<KernelForm, readonly string[]>> = {
  js: ["-mcpu=mvp"],
  wasm: ["-msimd128"],
};
/** Set by `threenative build` for a target whose engine has no WebAssembly. */
export const KERNEL_FORM_VARIABLE = "THREENATIVE_KERNEL_FORM";
const kernelForm = (): KernelForm => (process.env[KERNEL_FORM_VARIABLE] === "js" ? "js" : "wasm");

/** Converts the compiled kernel to JavaScript. A game installs it only to build for such a target. */
export const KERNEL_CONVERTER = "binaryen";
export const KERNEL_CONVERTER_VERSION = "134.0.0";

type Files = Record<string, string>;
type RunClang = (
  args: readonly string[],
  files: Files,
  options: { stderr(bytes: Uint8Array | null): void },
) => Promise<Record<string, Uint8Array>>;
interface ICompiler {
  readonly runClang: RunClang;
  /** With no arguments it only loads the compiler; `runClang` prints each step of that load. */
  readonly runLLVM: (
    args: null,
    files: Files,
    options: { fetchProgress(): void },
  ) => Promise<unknown>;
}

/** Imports a tool from the game's own packages, or names the command that installs it. */
async function loadTool(
  root: string,
  name: string,
  version: string,
  need: string,
): Promise<unknown> {
  let entry: string;
  try {
    entry = createRequire(path.join(root, "package.json")).resolve(name);
  } catch {
    throw new Error(
      `TN_KERNEL_TOOLCHAIN_MISSING: ${need} in ${root}; run \`pnpm add -D ${name}@${version}\`.`,
    );
  }
  return import(pathToFileURL(entry).href);
}

async function loadCompiler(root: string): Promise<RunClang> {
  const compiler = (await loadTool(
    root,
    KERNEL_COMPILER,
    KERNEL_COMPILER_VERSION,
    "a C++ kernel needs its compiler",
  )) as ICompiler;
  await compiler.runLLVM(null, {}, { fetchProgress: () => undefined });
  return compiler.runClang;
}

/** The kernel and the headers beside it: everything its `#include "..."` lines can reach. */
async function sources(file: string): Promise<{ files: Files; headers: string[] }> {
  const directory = path.dirname(file);
  const headers = (await readdir(directory)).filter((name) => /\.(?:h|hpp)$/u.test(name)).sort();
  const files: Files = { "tn_kernel.h": HEADER };
  for (const name of [...headers, path.basename(file)])
    files[name] = await readFile(path.join(directory, name), "utf8");
  return { files, headers: headers.map((name) => path.join(directory, name)) };
}

/** Compiles under way, by cache file: a kit builds its page and its worker at the same time. */
const compiling = new Map<string, Promise<Uint8Array>>();

async function compile(
  root: string,
  file: string,
  files: Files,
  form: KernelForm,
): Promise<Uint8Array> {
  const flags = [...FLAGS, ...FORM_FLAGS[form]];
  const key = createHash("sha256")
    .update(JSON.stringify([KERNEL_COMPILER_VERSION, flags, path.basename(file), files]))
    .digest("hex");
  const cache = path.join(root, "node_modules/.cache/threenative/kernels");
  const cached = path.join(cache, `${key}.wasm`);
  if (existsSync(cached)) return readFile(cached);
  const running = compiling.get(cached) ?? runCompiler(root, file, files, flags, cached);
  compiling.set(cached, running);
  try {
    return await running;
  } finally {
    compiling.delete(cached);
  }
}

async function runCompiler(
  root: string,
  file: string,
  files: Files,
  flags: readonly string[],
  cached: string,
): Promise<Uint8Array> {
  const runClang = await loadCompiler(root);
  const messages: Uint8Array[] = [];
  let wasm: Uint8Array | undefined;
  try {
    const out = await runClang(["clang++", ...flags, path.basename(file), "-o", "k.wasm"], files, {
      stderr: (bytes) => {
        if (bytes !== null) messages.push(bytes.slice());
      },
    });
    wasm = out["k.wasm"];
  } catch (error) {
    const text = Buffer.concat(messages).toString("utf8").trim();
    throw new Error(`TN_KERNEL_COMPILE: ${file}\n${text || String(error)}`);
  }
  if (wasm === undefined) throw new Error(`TN_KERNEL_COMPILE: ${file} produced no module.`);
  await mkdir(path.dirname(cached), { recursive: true });
  // Renamed into place, so another build of this game reads a whole file or none.
  const partial = `${cached}.${process.pid}`;
  await writeFile(partial, wasm);
  await rename(partial, cached);
  return wasm;
}

interface IKernelShape {
  readonly buffers: readonly {
    readonly name: string;
    readonly symbol: string;
    readonly view: string;
  }[];
  readonly functions: readonly string[];
}

/** What the compiled kernel exports, read from the module so it cannot disagree with it. */
function shapeOf(file: string, wasm: Uint8Array): IKernelShape {
  const symbols = WebAssembly.Module.exports(new WebAssembly.Module(new Uint8Array(wasm)))
    .filter((entry) => entry.kind === "function" && entry.name !== "_initialize")
    .map((entry) => entry.name);
  const buffers = symbols
    .filter((symbol) => symbol.startsWith("tn_buffer__"))
    .map((symbol) => {
      const [, type = "", name = ""] = /^tn_buffer__(.+?)__(.+)$/u.exec(symbol) ?? [];
      const view = VIEWS.get(type);
      if (view === undefined)
        throw new Error(
          `TN_KERNEL_BUFFER_TYPE: ${file} declares TN_BUFFER(${type}, ${name}, ...); use one of ${[...VIEWS.keys()].join(", ")}.`,
        );
      return { name, symbol, view };
    });
  return { buffers, functions: symbols.filter((symbol) => !symbol.startsWith("tn_buffer__")) };
}

const jsType = (cpp: string) => (cpp === "void" ? "void" : "number");

/** `flock.cpp.d.ts`, the file TypeScript reads for `import "./flock.cpp"`. */
function declarations(file: string, shape: IKernelShape, source: string): string {
  const wide = /TN_EXPORT\([^)]*\)\s*\([^)]*\bu?int64_t\b|TN_EXPORT\(\s*u?int64_t\b/u.exec(source);
  if (wide !== null)
    throw new Error(
      `TN_KERNEL_INT64: ${file} passes a 64-bit integer through \`${wide[0]}\`; JavaScript numbers cannot hold it on every platform. Pass int32_t or double.`,
    );
  const signatures = new Map(
    [...source.matchAll(/TN_EXPORT\(\s*([^,()]+?)\s*,\s*(\w+)\s*\)\s*\(([^)]*)\)/gu)].map(
      ([, result = "", name = "", list = ""]) => {
        const parameters = list
          .split(",")
          .map((parameter) => parameter.trim())
          .filter((parameter) => parameter !== "" && parameter !== "void")
          .map(
            (parameter, i) => `${/(\w+)$/u.exec(parameter)?.[1] ?? `a${i}`}: ${jsType(parameter)}`,
          );
        return [name, `(${parameters.join(", ")}): ${jsType(result)}`];
      },
    ),
  );
  return [
    "// Written by the threenative Vite plugin each time the kernel compiles. Commit it; do not edit it.",
    "declare const kernel: {",
    ...shape.buffers.map(({ name, view }) => `  readonly ${name}: ${view};`),
    ...shape.functions.map(
      (name) => `  ${name}${signatures.get(name) ?? "(...values: number[]): number"};`,
    ),
    "};",
    "export default kernel;",
    "",
  ].join("\n");
}

/** Code that leaves the kernel's `exports` in scope. */
function wasmForm(wasm: Uint8Array): string {
  // Decoded by hand: the native engine's host has no atob.
  return `const text = ${JSON.stringify(Buffer.from(wasm).toString("base64").replace(/=+$/u, ""))};
const bytes = new Uint8Array(${wasm.byteLength});
for (let i = 0, at = 0, held = 0, bits = 0; i < text.length; i++) {
  const c = text.charCodeAt(i);
  held = (held << 6) | (c > 96 ? c - 71 : c > 64 ? c - 65 : c > 47 ? c + 4 : c === 43 ? 62 : 63);
  bits += 6;
  if (bits >= 8) bytes[at++] = held >> (bits -= 8);
}
const module = new WebAssembly.Module(bytes);
const system = {};
for (const { module: from, name } of WebAssembly.Module.imports(module)) (system[from] ??= {})[name] = refuse(name);
const { exports } = new WebAssembly.Instance(module, system);`;
}

interface IConverter {
  readBinary(wasm: Uint8Array): { optimize(): void; emitAsmjs(): string; dispose(): void };
}

async function jsForm(root: string, wasm: Uint8Array): Promise<string> {
  const { default: converter } = (await loadTool(
    root,
    KERNEL_CONVERTER,
    KERNEL_CONVERTER_VERSION,
    "this target's engine has no WebAssembly, so a C++ kernel needs its JavaScript converter",
  )) as { default: IConverter };
  const module = converter.readBinary(wasm);
  module.optimize();
  const code = module
    .emitAsmjs()
    .replace(
      /^import \* as (\w+) from .*$/gmu,
      "const $1 = new Proxy({}, { get: (_, name) => refuse(String(name)) });",
    )
    .replace(/^export var .*$/gmu, "");
  module.dispose();
  return `${code}\nconst exports = retasmFunc;`;
}

/**
 * The module a `.cpp` import becomes. It starts synchronously: the native bundle is a plain function,
 * where top-level await cannot parse. A buffer is a getter, because a kernel that allocates can grow
 * its memory and detach every earlier view.
 */
function kernelModule(name: string, start: string, shape: IKernelShape): string {
  const members = [
    ...shape.functions.map((symbol) => `  ${symbol}: exports.${symbol},`),
    ...shape.buffers.map((buffer) => `  get ${buffer.name}() { return views.${buffer.name}(); },`),
  ];
  const views = shape.buffers.map(
    (buffer) => `  ${buffer.name}: buffer(${buffer.view}, exports.${buffer.symbol}),`,
  );
  return `const refuse = (name) => () => {
  throw new Error(${JSON.stringify(`TN_KERNEL_NO_SYSTEM: ${name} called `)} + name + "; a kernel has no files, clock or console. An abort or a failed allocation also ends here.");
};
${start}
exports._initialize?.();
const buffer = (View, describe) => {
  const [address, count] = new Uint32Array(exports.memory.buffer, describe(), 2);
  let view = new View(exports.memory.buffer, address, count);
  return () => (view.buffer === exports.memory.buffer ? view : (view = new View(exports.memory.buffer, address, count)));
};
const views = {
${views.join("\n")}
};
export default Object.freeze({
${members.join("\n")}
});
`;
}

/**
 * Compiles one kernel for the game at `root`, writes its types beside it, and returns the JavaScript
 * module its import becomes. The Vite plugin and the native engine's bundler both load `.cpp` here.
 */
export async function compileKernel(
  root: string,
  file: string,
): Promise<{ readonly code: string; readonly headers: readonly string[] }> {
  const { files, headers } = await sources(file);
  const form = kernelForm();
  const wasm = await compile(root, file, files, form);
  const shape = shapeOf(file, wasm);
  const types = declarations(file, shape, files[path.basename(file)] ?? "");
  const beside = `${file}.d.ts`;
  if (!existsSync(beside) || (await readFile(beside, "utf8")) !== types)
    await writeFile(beside, types);
  const start = form === "js" ? await jsForm(root, wasm) : wasmForm(wasm);
  return { code: kernelModule(path.basename(file), start, shape), headers };
}

/** Compiles each `.cpp` file that game code imports, as `compileKernel` does. Mounted by `threenative()`. */
export function createKernelPlugin() {
  let root = process.cwd();
  const load = async function (this: { addWatchFile(file: string): void }, id: string) {
    const file = id.split("?", 1)[0] ?? id;
    if (!file.endsWith(".cpp")) return null;
    const kernel = await compileKernel(root, file);
    for (const header of kernel.headers) this.addWatchFile(header);
    return kernel.code;
  };
  return {
    name: "threenative-kernels",
    enforce: "pre" as const,
    // A game booted in a worker (the kits' default page) bundles through `worker.plugins` only.
    config: () => ({
      worker: {
        plugins: () => [{ name: "threenative-kernels-worker", enforce: "pre" as const, load }],
      },
    }),
    configResolved(config: { readonly root: string }) {
      root = config.root;
    },
    load,
  };
}
