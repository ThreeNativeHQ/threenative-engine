import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createTraceAccumulator, type ITraceRunContext } from "../src/runner/trace.js";
import { installedWasmNames, parseSymbolMap, wasmFrameName, wasmHash } from "../src/runner/wasmSymbols.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

/** A game project with an engine installed: its Wasm bytes and the names of its functions. */
function project(wasm: string, symbols: string): string {
  const root = mkdtempSync(join(tmpdir(), "tn-symbols-"));
  roots.push(root);
  const engine = join(root, "node_modules", "@threenative", "runtime-native");
  mkdirSync(join(engine, "build", "web"), { recursive: true });
  writeFileSync(join(root, "package.json"), "{}");
  writeFileSync(join(engine, "package.json"), '{"name":"@threenative/runtime-native"}');
  writeFileSync(join(engine, "build", "web", "tn-native-engine-web-threads.wasm"), wasm);
  writeFileSync(join(engine, "build", "web", "tn-native-engine-web-threads.mjs.symbols"), symbols);
  return root;
}

const FILE = "tn-native-engine-web-threads-B1a2.wasm";
const hashOf = (text: string) => wasmHash(new TextEncoder().encode(text));

function traced(wasmNames: ITraceRunContext["wasmNames"]) {
  const accumulator = createTraceAccumulator({ stallThresholdMs: 40, topFunctions: 5 });
  accumulator.add({ name: "FireAnimationFrame", tid: 7, ts: 0 });
  accumulator.add({ name: "FireAnimationFrame", tid: 7, ts: 16_000 });
  accumulator.add({
    args: {
      data: {
        cpuProfile: {
          nodes: [{ callFrame: { functionName: "wasm-function[12]", lineNumber: 0, url: `http://x/assets/${FILE}` }, id: 1 }],
          samples: [1],
        },
        timeDeltas: [5_000],
      },
    },
    name: "ProfileChunk",
    tid: 7,
  });
  return accumulator.summarise({
    allowSoftware: false,
    allowVirtualDisplay: false,
    displayStrategy: "existing",
    drivenInput: ["KeyW"],
    output: "/tmp/trace.json",
    readiness: "observed",
    seconds: 20,
    url: "http://x",
    virtualDisplay: false,
    ...(wasmNames === undefined ? {} : { wasmNames }),
  });
}

describe("engine function names in a trace", () => {
  it("names a Wasm frame from the installed build the page runs", () => {
    const root = project("engine-a", "0:wgpuDraw\n12:tn::engine::Renderer::render()\n");
    const summary = traced(installedWasmNames(new Map([[FILE, hashOf("engine-a")]]), root));
    expect(summary.functions.top[0]?.name).toBe("tn::engine::Renderer::render()");
    expect(summary.warnings.join()).not.toContain("TN_TRACE_ENGINE_UNNAMED");
  });

  it("names nothing, and says so, when the page runs another build", () => {
    const root = project("engine-a", "12:tn::engine::Renderer::render()\n");
    const summary = traced(installedWasmNames(new Map([[FILE, hashOf("engine-b")]]), root));
    expect(summary.functions.top[0]?.name).toBe("wasm-function[12]");
    expect(summary.warnings.join()).toContain("TN_TRACE_ENGINE_UNNAMED");
  });

  it("leaves another library's Wasm alone without a warning", () => {
    expect(wasmFrameName("wasm-function[3]", "rapier.wasm:1", new Map())).toBe("wasm-function[3]");
  });

  it("collapses template arguments in a long name and keeps a short one whole", () => {
    const names = new Map([[FILE, new Map([
      [1, `std::vector<${"int, ".repeat(60)}int>::push_back(int)`],
      [2, "tn::engine::add(std::vector<int> const&)"],
    ])]]);
    expect(wasmFrameName("wasm-function[1]", `${FILE}:1`, names)).toBe("std::vector<…>::push_back(int)");
    expect(wasmFrameName("wasm-function[2]", `${FILE}:1`, names)).toBe("tn::engine::add(std::vector<int> const&)");
  });

  it("fails closed on a malformed map and tolerates a project with no engine", () => {
    expect(() => parseSymbolMap("no index here")).toThrow("TN_TRACE_SYMBOLS_MALFORMED");
    expect(installedWasmNames(new Map([[FILE, "x"]]), tmpdir()).size).toBe(0);
  });
});
