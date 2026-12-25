import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

// PRD-991: the native player's loader shim emits core's TN_ASSET records, same shape as the web.
// Audio is stubbed: the real module needs the engine's Object3D globals.
vi.mock("../src/engine/player/core-audio.mjs", () => ({
  audio: { AudioContext: { getContext: () => ({ decodeAudioData: async () => ({ duration: 1 }) }) } },
}));
const { createAssetLoader } = await import("../src/engine/player/core-assets.mjs");

const records = (logged) =>
  logged.filter((line) => line.startsWith("TN_ASSET:")).map((line) => JSON.parse(line.slice(9)));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("mirrors core's TN_ASSET asset, parse and decode records only when traced", async () => {
  const logged = [];
  vi.spyOn(console, "log").mockImplementation((line) => logged.push(String(line)));
  vi.stubGlobal("tn", {
    loadAsset: (kind, path) => ({
      bytes: 64, modelDecodeMs: kind === "model" ? 0.5 : undefined,
      url: `game.tnpk#${path}`, value: kind === "model" ? { scene: {} } : new ArrayBuffer(8),
    }),
  });
  await createAssetLoader().model("quiet.glb");
  expect(records(logged)).toEqual([]);

  vi.stubGlobal("__TN_ASSET_TRACE__", true);
  const loader = createAssetLoader();
  await Promise.all([loader.model("hero.glb"), loader.audio("step.ogg")]);
  const traced = records(logged);
  const model = traced.find((record) => record.stage === "asset" && record.kind === "model");
  const sound = traced.find((record) => record.stage === "asset" && record.kind === "audio");
  expect(model).toMatchObject({ bytes: 64, cache: "off", clock: "performance", parent: "reveal",
    path: "hero.glb", source: "manifest" });
  expect(sound).toMatchObject({ cache: "off", parent: "reveal", path: "step.ogg" });
  const parse = traced.find((record) => record.stage === "parse");
  const decode = traced.find((record) => record.stage === "decode");
  expect(parse).toMatchObject({ kind: "model", parent: model.id, path: "hero.glb" });
  expect(decode).toMatchObject({ kind: "audio", parent: sound.id, path: "step.ogg" });
  for (const [child, owner] of [[parse, model], [decode, sound]]) {
    expect(child.startMs).toBeGreaterThanOrEqual(owner.startMs);
    expect(child.endMs).toBeLessThanOrEqual(owner.endMs);
  }
  expect(new Set(traced.map((record) => record.id)).size).toBe(traced.length);
});

it("leaves post-reveal loads off the startup path", async () => {
  const logged = [];
  vi.spyOn(console, "log").mockImplementation((line) => logged.push(String(line)));
  vi.stubGlobal("tn", { loadAsset: () => ({ bytes: 4, url: "game.tnpk#late.glb", value: {}, modelDecodeMs: 1 }) });
  vi.stubGlobal("__TN_ASSET_TRACE__", true);
  vi.stubGlobal("__TN_STARTUP_READY__", true);
  await createAssetLoader().model("late.glb");
  for (const record of records(logged)) expect(record.parent).toBeUndefined();
});

it("accepts every option that core passes at the start of a game", () => {
  const startup = readFileSync(new URL("../../core/src/game-startup.ts", import.meta.url), "utf8");
  const [, passed] = /createAssetLoader\(\s*\{([^}]*)\}/u.exec(startup) ?? [];
  const names = [...(passed ?? "").matchAll(/(?:^|,)\s*(\w+):/gu)].map(([, name]) => name);
  expect(names).toContain("renderer");
  for (const name of names) expect(() => createAssetLoader({ [name]: undefined }), name).not.toThrow();
  expect(() => createAssetLoader({ unknown: true })).toThrow(/TN_NATIVE_ASSET_OPTIONS_UNSUPPORTED/u);
});
