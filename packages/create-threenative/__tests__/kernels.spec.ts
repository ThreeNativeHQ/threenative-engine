// PRD-1029: a game imports its own C++ file and gets its functions and buffers. These run the real
// compiler and a real Vite build, because the claim is that both agree with the generated module.
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import Module from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { build, createServer } from "vite";
import { beforeAll, describe, expect, it } from "vitest";
import { linkConfigLoader } from "../../../test-support/config-loader.js";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bundleNativeEngine } from "../../runtime-native/scripts/bundle-native-engine.mjs";
import { assertNativeBundleCompatible } from "../src/build.js";
import { compileKernel, createKernelPlugin } from "../src/kernels.js";

const COMPILER = path.resolve("packages/create-threenative/node_modules/@yowasp");
const CONVERTER = path.resolve("packages/create-threenative/node_modules/binaryen");

const SUM = `#include <tn_kernel.h>
#include <vector>
#include "scale.h"
TN_BUFFER(float, values, 8)
TN_BUFFER(uint32_t, ids, 2)
TN_EXPORT(float, sum)(int count) {
  float total = 0;
  for (int i = 0; i < count; i++) total += values[i] * SCALE;
  return total;
}
// Allocates past the first memory size, so a view taken before the call is detached after it.
TN_EXPORT(int, grow)(int megabytes) {
  std::vector<char> block(static_cast<size_t>(megabytes) << 20, 1);
  return block[block.size() - 1];
}
`;

async function game(kernel: string, compiler = true): Promise<string> {
  const root = await makeTempDir("tn-kernels-");
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  if (compiler) {
    await symlink(COMPILER, path.join(root, "node_modules/@yowasp"));
    await symlink(CONVERTER, path.join(root, "node_modules/binaryen"));
  }
  await writeFile(path.join(root, "package.json"), '{"name":"kernel-game","type":"module"}');
  await writeFile(path.join(root, "scale.h"), "#define SCALE 2.0f\n");
  await writeFile(path.join(root, "sum.cpp"), kernel);
  await writeFile(path.join(root, "main.js"), 'export { default } from "./sum.cpp";\n');
  return root;
}

async function bundle(root: string): Promise<string> {
  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [createKernelPlugin()],
    build: { lib: { entry: "main.js", formats: ["es"], fileName: () => "out.mjs" } },
  });
  return path.join(root, "dist/out.mjs");
}

interface ISumKernel {
  readonly values: Float32Array;
  readonly ids: Uint32Array;
  sum(count: number): number;
  grow(megabytes: number): number;
}

describe("a game's C++ kernel", { timeout: 120_000 }, () => {
  // pnpm's launcher points NODE_PATH at this workspace's own packages, where the compiler is
  // installed. A game has no such path.
  beforeAll(() => {
    process.env.NODE_PATH = "";
    (Module as unknown as { _initPaths(): void })._initPaths();
  });

  it("gives the game its buffers and functions, and keeps them after its memory grows", async () => {
    const root = await game(SUM);
    const file = await bundle(root);
    // The native bundle wraps this code in a plain function, where top-level await cannot parse.
    expect(await readFile(file, "utf8")).not.toMatch(/\bawait\b/u);
    const { default: kernel } = (await import(pathToFileURL(file).href)) as {
      default: ISumKernel;
    };
    expect(kernel.values).toBeInstanceOf(Float32Array);
    expect(kernel.values).toHaveLength(8);
    expect(kernel.ids).toBeInstanceOf(Uint32Array);
    kernel.values.set([1, 2, 3]);
    expect(kernel.sum(3)).toBe(12);
    expect(kernel.grow(32)).toBe(1);
    expect(kernel.values).toHaveLength(8);
    expect(kernel.sum(3)).toBe(12);
  });

  it("compiles in a worker, where the kits run the game", async () => {
    const root = await game(SUM);
    await writeFile(
      path.join(root, "worker.js"),
      'import k from "./sum.cpp";\npostMessage(k.sum(1));\n',
    );
    await writeFile(
      path.join(root, "main.js"),
      'export const start = () => new Worker(new URL("./worker.js", import.meta.url), { type: "module" });\n',
    );
    await bundle(root);
    const assets = path.join(root, "dist/assets");
    const [worker = ""] = (await readdir(assets)).filter((file) => file.startsWith("worker"));
    expect(await readFile(path.join(assets, worker), "utf8")).toContain(
      "TN_KERNEL_NO_SYSTEM: sum.cpp",
    );
  });

  it("stops the build with the file, line and compiler message", async () => {
    const root = await game(SUM.replace("float total = 0;", "float total = missing;"));
    await expect(bundle(root)).rejects.toThrow(
      /TN_KERNEL_COMPILE[\s\S]*sum\.cpp:7:\d+: error: use of undeclared identifier 'missing'/u,
    );
  });

  it("types the import, so a wrong name fails tsc", async () => {
    const root = await game(SUM);
    await bundle(root);
    const check = async (line: string) => {
      await writeFile(path.join(root, "use.ts"), `import kernel from "./sum.cpp";\n${line}\n`);
      const run = spawnSync(
        path.resolve("node_modules/.bin/tsc"),
        ["--noEmit", "--strict", "--module", "esnext", "--moduleResolution", "bundler", "use.ts"],
        { cwd: root, encoding: "utf8" },
      );
      return `${run.status}\n${run.stdout}`;
    };
    expect(await check("kernel.values.set([kernel.sum(3)]);")).toBe("0\n");
    expect(await check("kernel.summ(3);")).toMatch(/TS2551[\s\S]*'summ'/u);
    expect(await check("kernel.sum();")).toMatch(/TS2554/u);
  });

  it("refuses a buffer of a type JavaScript has no view for", async () => {
    await expect(
      bundle(await game(SUM.replace("TN_BUFFER(uint32_t", "TN_BUFFER(bool"))),
    ).rejects.toThrow(/TN_KERNEL_BUFFER_TYPE[\s\S]*TN_BUFFER\(bool, ids[\s\S]*uint32_t/u);
  });

  it("names the install command when the game has no compiler", async () => {
    await expect(bundle(await game(SUM, false))).rejects.toThrow(
      /TN_KERNEL_TOOLCHAIN_MISSING[\s\S]*@yowasp\/clang@/u,
    );
  });

  it("recompiles when a header beside the kernel changes, and only then", async () => {
    const root = await game(SUM);
    const server = await createServer({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [createKernelPlugin()],
      server: { middlewareMode: true, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    try {
      const cached = async () =>
        (await readdir(path.join(root, "node_modules/.cache/threenative/kernels"))).length;
      await server.transformRequest("/sum.cpp");
      expect(await cached()).toBe(1);
      server.moduleGraph.invalidateAll();
      await server.transformRequest("/sum.cpp");
      expect(await cached()).toBe(1);
      await writeFile(path.join(root, "scale.h"), "#define SCALE 3.0f\n");
      server.moduleGraph.invalidateAll();
      await server.transformRequest("/sum.cpp");
      expect(await cached()).toBe(2);
    } finally {
      await server.close();
    }
  });

  it("becomes plain JavaScript for an engine without WebAssembly, with the same results", async () => {
    const root = await game(SUM);
    process.env.THREENATIVE_KERNEL_FORM = "js";
    try {
      const file = await bundle(root);
      const engine = { artifact: "host", engine: "jsc", webAssembly: false } as never;
      await expect(assertNativeBundleCompatible(file, "ios", engine)).resolves.toBeUndefined();
      const run = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `delete globalThis.WebAssembly;
const { default: kernel } = await import(${JSON.stringify(pathToFileURL(file).href)});
kernel.values.set([1, 2, 3]);
const before = kernel.values;
console.log(JSON.stringify([kernel.sum(3), kernel.values.length, kernel.grow(4), kernel.sum(3), before !== kernel.values]));`,
        ],
        { encoding: "utf8" },
      );
      expect(run.stderr).toBe("");
      expect(JSON.parse(run.stdout)).toEqual([12, 8, 1, 12, true]);
    } finally {
      Reflect.deleteProperty(process.env, "THREENATIVE_KERNEL_FORM");
    }
  });

  it("refuses a 64-bit integer in an exported function", async () => {
    const root = await game(
      "#include <tn_kernel.h>\nTN_EXPORT(int64_t, wide)(int a) { return a; }\n",
    );
    await expect(bundle(root)).rejects.toThrow(/TN_KERNEL_INT64[\s\S]*int32_t or double/u);
  });

  it("runs from the native engine's bundle, in a realm with no browser globals", async () => {
    const root = await game(SUM);
    await linkConfigLoader(root);
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { app: { id: "com.example.sum", name: "sum", version: "1.0.0", build: 1 } };\n',
    );
    await writeFile(
      path.join(root, "main.js"),
      'import kernel from "./sum.cpp";\nkernel.values.set([1, 2, 3]);\nglobalThis.answer = kernel.sum(3);\n',
    );
    const outfile = path.join(root, "native.js");
    await bundleNativeEngine({
      entry: path.join(root, "main.js"),
      outfile,
      boot: false,
      project: root,
    });
    const realm: { answer?: number; atob?: unknown } = {};
    runInNewContext(await readFile(outfile, "utf8"), realm);
    expect(realm.atob).toBeUndefined();
    expect(realm.answer).toBe(12);
  });

  it("passes the starter's format check with the generated types of a long function", async () => {
    const list = Array.from({ length: 9 }, (_, i) => `float parameter${i}`).join(", ");
    const root = await game("");
    await mkdir(path.join(root, "src"));
    await copyFile(
      "packages/create-threenative/template-assets/quality/biome.json",
      path.join(root, "biome.json"),
    );
    await writeFile(
      path.join(root, "src/long.cpp"),
      `#include <tn_kernel.h>\nTN_EXPORT(float, first)(${list}) { return parameter0; }\n`,
    );
    await compileKernel(root, path.join(root, "src/long.cpp"));
    await writeFile(path.join(root, "src/game.ts"), "export const ready = true;\n");
    const check = spawnSync(path.resolve("node_modules/.bin/biome"), ["format", "src"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(check.stderr).not.toContain("long.cpp.d.ts");
    expect(check.status).toBe(0);
  });

  // The example's benchmark compares these two arms, so they have to be the same work.
  it("moves the example's flock as its TypeScript twin does", async () => {
    const server = await createServer({
      root: path.resolve("examples/game-kernels"),
      configFile: false,
      logLevel: "silent",
      plugins: [createKernelPlugin()],
      server: { middlewareMode: true, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    try {
      const js = await server.ssrLoadModule("/src/flock.ts");
      const cpp = (await server.ssrLoadModule("/src/kernels/flock.cpp")).default;
      const count = 2000;
      const side = js.seed(js.flockJs, count);
      expect(js.seed(cpp, count)).toBe(side);
      const before = cpp.agents.slice(0, count * 4);
      js.flockJs.tick(count, side, 1 / 60);
      cpp.tick(count, side, 1 / 60);
      const apart = (a: Float32Array, b: Float32Array) =>
        Math.max(...a.subarray(0, count * 4).map((value, i) => Math.abs(value - (b[i] ?? 0))));
      expect(apart(cpp.agents, before)).toBeGreaterThan(0.05);
      // One is float, the other double: rounding only, not a different flock.
      expect(apart(cpp.agents, js.flockJs.agents)).toBeLessThan(1e-3);
    } finally {
      await server.close();
    }
  });
});
