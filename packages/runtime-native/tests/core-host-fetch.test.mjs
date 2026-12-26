// PRD-784 sweep: `assets.resolve()` answers `tnpk:<path>` on the V8 engine player, and procedural-animals
// reads that URL with fetch, which the player did not have. core-host now serves package Buffer entries.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { linkConfigLoader } from "../../../test-support/config-loader.ts";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";

const endpoint = "https://threenative.com/api/telemetry";

const stubs = ["tn", "__tnWallMs", "__tnHeldCodes", "__tnGameSpan", "performance", "__tnAudio", "fetch", "console", "__THREENATIVE_NATIVE__", "__tnPostTelemetry", "__tnSendTelemetry"];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(stubs.map((key) => [key, globalThis[key]]));
  vi.resetModules();
  globalThis.__tnAudio = { updateAudio() {} };
  globalThis.__tnHeldCodes = () => [];
  globalThis.tn = {
    platform: "desktop", onFrame() {}, onUpdate() {}, log() {},
    loadAsset(kind, path) {
      if (kind !== "buffer" || path !== "animals/wolf.animal") throw new Error(`TN_NATIVE_ASSET_MISSING: ${path}`);
      return { value: new TextEncoder().encode('{"legs":4}').buffer };
    },
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const key of stubs) {
    if (saved[key] === undefined) delete globalThis[key];
    else globalThis[key] = saved[key];
  }
});

it("serves a package entry by its tnpk: URL", async () => {
  await import("../src/engine/player/core-host.mjs");
  expect(await (await globalThis.fetch("tnpk:animals/wolf.animal")).json()).toEqual({ legs: 4 });
  expect(await (await globalThis.fetch("game#animals/wolf.animal")).text()).toBe('{"legs":4}');
  await expect(globalThis.fetch("tnpk:animals/cat.animal")).rejects.toThrow(/TN_NATIVE_ASSET_MISSING/);
});

it("loads on while a playtest runner holds every tick: pictures alone open the turn a load waits for", async () => {
  let wall = 0;
  let picture;
  globalThis.__tnWallMs = () => wall;
  globalThis.tn.onFrame = (callback) => { picture = callback; };
  globalThis.tn.surfaceSize = () => ({ width: 640, height: 360 });
  await import("../src/engine/player/core-host.mjs");
  wall = 50; // the boot spent this turn's budget before the first load
  let body;
  void globalThis.fetch("tnpk:animals/wolf.animal").then(async (answer) => { body = await answer.json(); });
  await vi.waitFor(() => {
    picture(wall);
    expect(body).toEqual({ legs: 4 });
  }, { timeout: 500, interval: 1 });
});

it.each(["picture", "tick"])("loads on when the game's own work spends the budget of each %s", async (clock) => {
  let wall = 0;
  let picture;
  let tick;
  globalThis.__tnWallMs = () => wall;
  globalThis.tn.onFrame = (callback) => { picture = callback; };
  globalThis.tn.onUpdate = (callback) => { tick = callback; };
  globalThis.tn.surfaceSize = () => ({ width: 640, height: 360 });
  await import("../src/engine/player/core-host.mjs");
  wall = 50;
  // 13 ms of work in each turn, after the turn opened and before a waiting load can resume.
  // It also asks for a new load each time, which must not push the older one back.
  const work = () => { void globalThis.fetch("tnpk:animals/wolf.animal"); wall += 13; };
  const again = () => { work(); globalThis.requestAnimationFrame(again); };
  if (clock === "picture") globalThis.requestAnimationFrame(again);
  else globalThis.setInterval(work, 1);
  let body;
  void globalThis.fetch("tnpk:animals/wolf.animal").then(async (answer) => { body = await answer.json(); });
  await vi.waitFor(() => {
    if (clock === "picture") picture(wall);
    else for (let count = 0; count < 6; count += 1) tick(1 / 60);
    expect(body).toEqual({ legs: 4 });
  }, { timeout: 500, interval: 1 });
});

it("compiles a wasm file of the package through the streaming calls that V8 leaves to its embedder", async () => {
  // (func (export "f") (result i32) i32.const 42)
  const wasm = Uint8Array.from(Buffer.from("0061736d010000000105016000017f03020100070501016600000a06010400412a0b", "hex"));
  const { compile, instantiate, Module } = WebAssembly;
  vi.stubGlobal("WebAssembly", { compile, instantiate, Module });
  globalThis.tn.loadAsset = () => ({ value: wasm.buffer });
  await import("../src/engine/player/core-host.mjs");
  const { instance } = await WebAssembly.instantiateStreaming(globalThis.fetch("tnpk:sim.wasm"));
  expect(instance.exports.f()).toBe(42);
  expect(await WebAssembly.compileStreaming(await globalThis.fetch("tnpk:sim.wasm"))).toBeInstanceOf(Module);
});

it("refuses a network URL by name", async () => {
  await import("../src/engine/player/core-host.mjs");
  await expect(globalThis.fetch("https://example.com/wolf.animal")).rejects.toThrow(/TN_NATIVE_FETCH_NETWORK_UNSUPPORTED/);
});

it("offers only a telemetry POST to a dev desktop and keeps game fetch local", async () => {
  const post = vi.fn();
  vi.stubGlobal("__tnPostTelemetry", post);
  vi.stubEnv("DEV_MODE", "true");
  await import("../src/engine/player/core-host.mjs");
  const send = globalThis.__tnSendTelemetry;
  send(endpoint, "POST", '{"code":"TN_SESSION_START"}');
  expect(post).toHaveBeenCalledExactlyOnceWith('{"code":"TN_SESSION_START"}');
  for (const url of [endpoint + "?x=1", endpoint + "#fragment", endpoint + "/../telemetry", "https://example.com"]) {
    expect(() => send(url, "POST", "{}")).toThrow(/TN_NATIVE_FETCH_NETWORK_UNSUPPORTED/);
  }
  expect(() => send(endpoint, "GET", "{}")).toThrow(/TN_NATIVE_FETCH_NETWORK_UNSUPPORTED/);
  expect(post).toHaveBeenCalledTimes(1);
  await expect(globalThis.fetch(endpoint, { method: "POST" })).rejects.toThrow(/TN_NATIVE_FETCH_NETWORK_UNSUPPORTED/);
});

it.each([false, true])("makes no telemetry request in production (has build marker: %s)", async (marker) => {
  const post = vi.fn();
  vi.stubGlobal("__tnPostTelemetry", post);
  vi.stubEnv("DEV_MODE", marker ? "true" : "0");
  if (marker) vi.stubGlobal("__TN_BUILD_ID__", "desktop");
  await import("../src/engine/player/core-host.mjs");
  expect(globalThis.__tnSendTelemetry).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
  await expect(globalThis.fetch(endpoint, { method: "POST" })).rejects.toThrow(/TN_NATIVE_FETCH_NETWORK_UNSUPPORTED/);
});

it("marks the packaged desktop bundle as production before any game module runs", async () => {
  const { packageEngineDesktop } = await import("../scripts/package-engine-desktop.mjs");
  const root = makeTempDirSync("tn-telemetry-package-");
  const player = join(root, "player");
  const entry = join(root, "game.mjs");
  const output = join(root, "dist");
  writeFileSync(player, "");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "tn-telemetry-package" }));
  writeFileSync(join(root, "threenative.config.ts"), "export default {};\n");
  await linkConfigLoader(root);
  writeFileSync(entry, "export default {}");
  await packageEngineDesktop({ project: root, entry, player, output }, { cook: async () => undefined });
  expect(readFileSync(join(output, "game.js"), "utf8")).toMatch(/^globalThis\.__TN_BUILD_ID__ = "desktop";\n/u);
});
