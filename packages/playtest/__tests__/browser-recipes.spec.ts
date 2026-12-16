import { afterEach, expect, test, vi } from "vitest";
import { WEBGL_SOFTWARE_BROWSER_ARGS, WEBGPU_BROWSER_ARGS } from "../src/runner/browser.js";
import { DEFAULT_RECIPE_ENV, parseStandalonePlaytestArgs } from "../src/runner/config.js";

/**
 * `--browser-recipe webgl-software` exists because a hosted container has a browser and no GPU:
 * the WebGPU recipe's SwiftShader device dies at the first present, which a run reports as
 * `TN_PLAYTEST_PAGE_CRASHED`. These cases pin the one thing that separates the two lanes — the
 * Chromium arguments — and the exported default that a container uses instead of editing every
 * call site.
 */

const ARGS = ["playtests/move.playtest.json", "--url", "http://127.0.0.1:5173"];

afterEach(() => {
  vi.unstubAllEnvs();
});

function parse(args: readonly string[] = ARGS) {
  return parseStandalonePlaytestArgs([...args], "/project");
}

test("the webgl-software recipe launches SwiftShader WebGL with WebGPU switched off", () => {
  const config = parse([...ARGS, "--browser-recipe", "webgl-software"]);
  expect(config.browserRecipe).toBe("webgl-software");
  expect(config.browserArgs).toEqual([...WEBGL_SOFTWARE_BROWSER_ARGS]);
  // The recipe's whole point: the game must take its WebGL path instead of preferring a device
  // that is not there, and a software WebGL context must be asked for out loud.
  expect(config.browserArgs).toContain("--disable-blink-features=WebGPU");
  expect(config.browserArgs).toContain("--enable-unsafe-swiftshader");
  for (const argument of ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--disable-gpu-sandbox"]) {
    expect(config.browserArgs).not.toContain(argument);
  }
  // No swap-chain image to lose, so this lane may run headless; the WebGPU recipe may not.
  expect(config.headless).toBe(true);
});

test("the webgpu recipe keeps its own arguments and its headed launch", () => {
  const config = parse([...ARGS, "--browser-recipe", "webgpu"]);
  expect(config.browserRecipe).toBe("webgpu");
  expect(config.browserArgs).toEqual([...WEBGPU_BROWSER_ARGS]);
  // SwiftShader compiles past the GPU watchdog's 10 s on a 4-vCPU runner (rain, run 49690075514).
  expect(config.browserArgs).toContain("--disable-gpu-watchdog");
  expect(config.headless).toBe(false);
});

test("TN_PLAYTEST_DEFAULT_RECIPE supplies the recipe when the flag is omitted", () => {
  vi.stubEnv(DEFAULT_RECIPE_ENV, "webgl-software");
  const config = parse();
  expect(config.browserRecipe).toBe("webgl-software");
  expect(config.browserArgs).toEqual([...WEBGL_SOFTWARE_BROWSER_ARGS]);
});

test("an explicit recipe wins over the exported default", () => {
  vi.stubEnv(DEFAULT_RECIPE_ENV, "webgl-software");
  const config = parse([...ARGS, "--browser-recipe", "webgpu"]);
  expect(config.browserRecipe).toBe("webgpu");
  expect(config.browserArgs).toEqual([...WEBGPU_BROWSER_ARGS]);
});

test.each(["webgl-software", "invalid-default"])("an explicit browser argument overrides %s", (recipe) => {
  // A container exports the recipe for every lane it hosts; a call site that names its own
  // Chromium argument is more specific than that default and must keep its argument, not fail.
  vi.stubEnv(DEFAULT_RECIPE_ENV, recipe);
  const config = parse([...ARGS, "--browser-arg", "--use-gl=swiftshader"]);
  expect(config.browserRecipe).toBeUndefined();
  expect(config.browserArgs).toEqual(["--use-gl=swiftshader"]);
});

test("the exported default is ignored by a logic run, which launches no browser", () => {
  vi.stubEnv(DEFAULT_RECIPE_ENV, "webgl-software");
  const config = parse([...ARGS, "--mode", "logic", "--logic", "src/logic.ts"]);
  expect(config.mode).toBe("logic");
  expect(config.browserRecipe).toBeUndefined();
  expect(config.browserArgs).toBeUndefined();
  // No browser to launch, so the recipe's headless decision cannot make the lane headed either.
  expect(config.headless).toBe(true);
});

test("an explicit browser flag conflicts with a logic run", () => {
  const logic = [...ARGS, "--mode", "logic", "--logic", "src/logic.ts"];
  expect(() => parse([...logic, "--browser-recipe", "webgl-software"]))
    .toThrow(/--mode logic.*--browser-recipe/u);
  expect(() => parse([...logic, "--browser-arg", "--use-gl=swiftshader"]))
    .toThrow(/--mode logic.*--browser-arg/u);
});

test("an unknown recipe is refused naming its source, never defaulted", () => {
  vi.stubEnv(DEFAULT_RECIPE_ENV, "swiftshader-please");
  expect(() => parse()).toThrow(/Unknown browser recipe 'swiftshader-please' from TN_PLAYTEST_DEFAULT_RECIPE/u);
  vi.unstubAllEnvs();
  expect(() => parse([...ARGS, "--browser-recipe", "unknown"])).toThrow(
    /Unknown browser recipe 'unknown' from --browser-recipe\. Expected one of: webgpu, webgl-software/u,
  );
});

test("the exported default does not reach a device run, which refuses the flag itself", () => {
  vi.stubEnv(DEFAULT_RECIPE_ENV, "webgl-software");
  const device = parse([
    ...ARGS,
    "--device",
    "emulator-5554",
  ]);
  expect(device.browserRecipe).toBeUndefined();
  expect(device.browserArgs).toBeUndefined();
  expect(() => parse([...ARGS, "--device", "emulator-5554", "--browser-recipe", "webgl-software"]))
    .toThrow(/cannot honor --browser-recipe/u);
});

test("a recipe and an explicit browser argument stay mutually exclusive", () => {
  expect(() => parse([...ARGS, "--browser-recipe", "webgl-software", "--browser-arg", "--use-gl=swiftshader"]))
    .toThrow(/Choose --browser-recipe or --browser-arg, not both/u);
});
