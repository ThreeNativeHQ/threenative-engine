import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/**
 * C++ names for the engine's Wasm functions.
 *
 * The shipped engine carries no name section, so a profile reads `wasm-function[1866]`.
 * `@threenative/runtime-native` ships the names beside each module as `<module>.mjs.symbols`, one
 * `index:name` line per function. An index means something only in the exact build that wrote it,
 * so a map is used only when the page's Wasm bytes equal the installed module's.
 */

/** File name of a Wasm module the page loaded, to the names of its functions by index. */
export type WasmNames = ReadonlyMap<string, ReadonlyMap<number, string>>;

const MODULES = ["tn-native-engine-web-threads", "tn-native-engine-web"] as const;
const WASM_FRAME = /^wasm-function\[(\d+)\]$/u;
const MAX_NAME = 120;

export function wasmHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function parseSymbolMap(text: string): ReadonlyMap<number, string> {
  const names = new Map<number, string>();
  for (const line of text.split("\n")) {
    if (line.length === 0) continue;
    const match = /^(\d+):(.+)$/u.exec(line);
    if (match === null) throw new Error(`TN_TRACE_SYMBOLS_MALFORMED: '${line.slice(0, 80)}'`);
    names.set(Number(match[1]), match[2] as string);
  }
  return names;
}

/** Names for each loaded module (file name to sha256) that is the build installed under `cwd`. */
export function installedWasmNames(loaded: ReadonlyMap<string, string>, cwd: string): WasmNames {
  const names = new Map<string, ReadonlyMap<number, string>>();
  let directory: string;
  try {
    const require = createRequire(join(cwd, "package.json"));
    directory = join(dirname(require.resolve("@threenative/runtime-native/package.json")), "build", "web");
  } catch {
    return names;
  }
  for (const module of MODULES) {
    const wasm = join(directory, `${module}.wasm`);
    const symbols = join(directory, `${module}.mjs.symbols`);
    if (!existsSync(wasm) || !existsSync(symbols)) continue;
    const installed = wasmHash(readFileSync(wasm));
    for (const [file, hash] of loaded) {
      if (hash === installed) names.set(file, parseSymbolMap(readFileSync(symbols, "utf8")));
    }
  }
  return names;
}

/** `site` is a call frame's `file:line`. A frame no map covers keeps the name the profiler gave it. */
export function wasmFrameName(name: string, site: string, names: WasmNames | undefined): string {
  const index = WASM_FRAME.exec(name)?.[1];
  if (index === undefined) return name;
  const symbol = names?.get(site.replace(/:\d+$/u, ""))?.get(Number(index));
  return symbol === undefined ? name : shortCppName(symbol);
}

export function isUnnamedEngineFrame(name: string, site: string): boolean {
  return WASM_FRAME.test(name) && site.startsWith("tn-native-engine-web");
}

/** Standard-library template arguments make a name up to 12,000 characters; the function is what matters. */
function shortCppName(name: string): string {
  if (name.length <= MAX_NAME) return name;
  let depth = 0;
  let short = "";
  // `->` and `operator<` would unbalance the count, so both are set aside before the scan.
  for (const char of name.replace(/->/gu, "→").replace(/operator(<=>|<<=?|>>=?|<=?|>=?)/gu, "operator")) {
    if (char === "<" && depth++ === 0) short += "<…>";
    if (depth === 0) short += char;
    if (char === ">") depth = Math.max(0, depth - 1);
  }
  return short.length <= MAX_NAME ? short : `${short.slice(0, MAX_NAME - 1)}…`;
}
