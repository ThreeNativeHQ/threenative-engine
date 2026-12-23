// PRD-1029: `import flock from "./flock.cpp"` compiles that file to WebAssembly and gives the game its
// functions and buffers. A kernel owns its memory: a wrong pointer traps in the kernel and leaves the
// engine alone, and the game copies whole arrays in and out.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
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

// A buffer reports `count << 32 | address` through one export whose name carries its element type.
const HEADER = `#pragma once
#include <stddef.h>
#include <stdint.h>
#define TN_EXPORT(result, name) extern "C" __attribute__((export_name(#name))) result name
#define TN_BUFFER(type, name, count) \\
  alignas(16) static type name[count]; \\
  extern "C" __attribute__((export_name("tn_buffer:" #type ":" #name))) uint64_t tn_buffer_##name() { \\
    return (static_cast<uint64_t>(count) << 32) | reinterpret_cast<uintptr_t>(name); \\
  }
`;

const FLAGS = [
  "--target=wasm32-wasip1",
  "-mexec-model=reactor",
  "-std=c++20",
  "-O3",
  "-msimd128",
  "-fno-exceptions",
  "-fno-rtti",
  "-Wall",
  "-Werror=return-type",
  // The name section stays, so a trap names the C++ function.
  "-Wl,--strip-debug",
  "-I.",
];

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

async function loadCompiler(root: string): Promise<RunClang> {
  let entry: string;
  try {
    entry = createRequire(path.join(root, "package.json")).resolve(KERNEL_COMPILER);
  } catch {
    throw new Error(
      `TN_KERNEL_TOOLCHAIN_MISSING: a C++ kernel needs its compiler in ${root}; run \`pnpm add -D ${KERNEL_COMPILER}@${KERNEL_COMPILER_VERSION}\`.`,
    );
  }
  const compiler = (await import(pathToFileURL(entry).href)) as ICompiler;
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

async function compile(root: string, file: string, files: Files): Promise<Uint8Array> {
  const key = createHash("sha256")
    .update(JSON.stringify([KERNEL_COMPILER_VERSION, FLAGS, path.basename(file), files]))
    .digest("hex");
  const cache = path.join(root, "node_modules/.cache/threenative/kernels");
  const cached = path.join(cache, `${key}.wasm`);
  if (existsSync(cached)) return readFile(cached);
  const runClang = await loadCompiler(root);
  const messages: Uint8Array[] = [];
  let wasm: Uint8Array | undefined;
  try {
    const out = await runClang(["clang++", ...FLAGS, path.basename(file), "-o", "k.wasm"], files, {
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
  await mkdir(cache, { recursive: true });
  await writeFile(cached, wasm);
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
    .filter((symbol) => symbol.startsWith("tn_buffer:"))
    .map((symbol) => {
      const [, type = "", name = ""] = symbol.split(":");
      const view = VIEWS.get(type);
      if (view === undefined)
        throw new Error(
          `TN_KERNEL_BUFFER_TYPE: ${file} declares TN_BUFFER(${type}, ${name}, ...); use one of ${[...VIEWS.keys()].join(", ")}.`,
        );
      return { name, symbol, view };
    });
  return { buffers, functions: symbols.filter((symbol) => !symbol.startsWith("tn_buffer:")) };
}

const jsType = (cpp: string) =>
  cpp === "void" ? "void" : /\bu?int64_t\b|\blong long\b/u.test(cpp) ? "bigint" : "number";

/** `flock.cpp.d.ts`, the file TypeScript reads for `import "./flock.cpp"`. */
function declarations(shape: IKernelShape, source: string): string {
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

/**
 * The module a `.cpp` import becomes. It starts synchronously: the native bundle is a plain function,
 * where top-level await cannot parse. A buffer is a getter, because a kernel that allocates can grow
 * its memory and detach every earlier view.
 */
function kernelModule(name: string, wasm: Uint8Array, shape: IKernelShape): string {
  const members = [
    ...shape.functions.map((symbol) => `  ${symbol}: exports.${symbol},`),
    ...shape.buffers.map((buffer) => `  get ${buffer.name}() { return views.${buffer.name}(); },`),
  ];
  const views = shape.buffers.map(
    (buffer) =>
      `  ${buffer.name}: buffer(${buffer.view}, exports[${JSON.stringify(buffer.symbol)}]),`,
  );
  return `const bytes = Uint8Array.from(atob(${JSON.stringify(Buffer.from(wasm).toString("base64"))}), (c) => c.charCodeAt(0));
const module = new WebAssembly.Module(bytes);
const system = {};
for (const { module: from, name } of WebAssembly.Module.imports(module))
  (system[from] ??= {})[name] = () => {
    throw new Error(${JSON.stringify(`TN_KERNEL_NO_SYSTEM: ${name} called `)} + name + "; a kernel has no files, clock or console. An abort or a failed allocation also ends here.");
  };
const { exports } = new WebAssembly.Instance(module, system);
exports._initialize?.();
const buffer = (View, describe) => {
  const packed = BigInt.asUintN(64, describe());
  const address = Number(packed & 0xffffffffn), count = Number(packed >> 32n);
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

/** Compiles each `.cpp` file that game code imports, and writes its types beside it. Mounted by `threenative()`. */
export function createKernelPlugin() {
  let root = process.cwd();
  return {
    name: "threenative-kernels",
    enforce: "pre" as const,
    configResolved(config: { readonly root: string }) {
      root = config.root;
    },
    async load(this: { addWatchFile(file: string): void }, id: string) {
      const file = id.split("?", 1)[0] ?? id;
      if (!file.endsWith(".cpp")) return null;
      const { files, headers } = await sources(file);
      for (const header of headers) this.addWatchFile(header);
      const wasm = await compile(root, file, files);
      const shape = shapeOf(file, wasm);
      const types = declarations(shape, files[path.basename(file)] ?? "");
      const beside = `${file}.d.ts`;
      if (!existsSync(beside) || (await readFile(beside, "utf8")) !== types)
        await writeFile(beside, types);
      return kernelModule(path.basename(file), wasm, shape);
    },
  };
}
