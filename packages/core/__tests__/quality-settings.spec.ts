import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";

import { gpuName } from "../src/gpu-class.js";
import { createQualitySettings } from "../src/quality-settings.js";

const host = vi.hoisted(() => ({ native: false }));
vi.mock("../src/platform.js", async (original) => ({
  ...(await original<typeof import("../src/platform.js")>()),
  isWeb: () => !host.native,
}));

const LEVELS = {
  high: { resolution: 1, samples: 4, contactShade: true, textures: 1, crowd: 100 },
  medium: { resolution: 0.85, samples: 4, contactShade: true, textures: 1, crowd: 60 },
  low: { resolution: 0.72, samples: 4, contactShade: false, textures: 0.5, crowd: 30 },
  "very-low": { resolution: 0.6, samples: 1, contactShade: false, textures: 0.25, crowd: 30 },
} as const;

/** One start of a small game with these saved settings. */
function start(saved?: unknown) {
  const store = new Map<string, string>();
  if (saved !== undefined)
    store.set("quality", typeof saved === "string" ? saved : JSON.stringify(saved));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
  const quality = createQualitySettings({
    choices: { crowd: [30, 60, 100] },
    levels: LEVELS,
    ranges: { music: [0, 1] },
    start: { integrated: "low", software: "very-low" },
    values: { invert: false, music: 1 },
  });
  const kept = () => JSON.parse(store.get("quality") ?? "null") as Record<string, unknown>;
  return { ...quality, kept };
}

/** One window of the frame report: 300 pictures of `ms` each, and one stall. */
const report = (ms: number, stall = ms, surface = {}) => ({
  drawn: { max: stall, mean: (299 * ms + stall) / 300, samples: 300 },
  surface,
});
const slow = report(1000 / 40);
const fast = report(1000 / 60);
const crawl = report(1000 / 20);
const rows = ({ quality, level, resolution, crowd }: Record<string, unknown>) => [
  quality,
  level,
  resolution,
  crowd,
];

/** A renderer that notes what the settings ask of it. */
function renderer(gpuClass = "discrete") {
  const calls: unknown[][] = [];
  let resolutionScale = 1;
  return {
    calls,
    gpuClass: {
      class: gpuClass as "discrete",
      fields: { architecture: "", description: "", device: "A card", vendor: "" },
      rule: "test",
    },
    setResolutionScale(scale: number) {
      resolutionScale = scale;
      calls.push(["resolution", scale]);
    },
    setSampleCount: (count: number) => calls.push(["samples", count]),
    setTextureDetail: (detail: number) => calls.push(["textures", detail]),
    surface: () => ({ resolutionScale }),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("Auto", () => {
  it("drops one level after two slow windows, saves it, and stops at the last level", () => {
    const game = start();
    expect(game.observe(slow, 60)).toBeUndefined();
    expect(game.observe(slow, 60)).toBe("medium");
    expect(rows(game.settings)).toEqual(["auto", "medium", 0.85, 60]);
    expect(game.kept()).toMatchObject({ learned: "medium", level: "medium" });
    // The change itself costs time, so the next window does not count.
    expect(game.observe(slow, 60)).toBeUndefined();
    expect(game.observe(slow, 60)).toBeUndefined();
    expect(game.observe(slow, 60)).toBe("low");
    for (let i = 0; i < 2; i += 1) game.observe(slow, 60);
    expect(game.observe(slow, 60)).toBe("very-low");
    for (let i = 0; i < 9; i += 1) expect(game.observe(slow, 60)).toBeUndefined();
  });

  it("drops two levels at once when both windows are under 25 pictures per second", () => {
    const both = start();
    both.observe(crawl, 60);
    expect(both.observe(crawl, 60)).toBe("low");
    expect(rows(start(both.kept()).settings)).toEqual(["auto", "low", 0.72, 30]);
    const one = start();
    one.observe(crawl, 60);
    expect(one.observe(slow, 60)).toBe("medium");
    // A window that does not count says nothing about the rate, also between two that do.
    const load = start();
    load.observe(slow, 60);
    load.observe(report(200, 200, { compiling: true }), 60);
    expect(load.observe(crawl, 60)).toBe("medium");
    const nearlyLast = start({ learned: "low" });
    nearlyLast.observe(crawl, 60);
    expect(nearlyLast.observe(crawl, 60)).toBe("very-low");
  });

  it("keeps the level of a fast game, a slow screen, a stall, a load and a recording", () => {
    const game = start();
    for (let i = 0; i < 6; i += 1) game.observe(i % 2 ? slow : fast, 60);
    for (let i = 0; i < 6; i += 1) game.observe(report(1000 / 50), 50);
    for (let i = 0; i < 6; i += 1) game.observe(report(1000 / 70), 144);
    for (let i = 0; i < 6; i += 1) game.observe(report(1000 / 60, 1500), 60);
    for (let i = 0; i < 6; i += 1) game.observe(report(100, 100, { compiling: true }), 60);
    for (let i = 0; i < 6; i += 1) game.observe(report(100, 100, { recording: true }), 60);
    for (let i = 0; i < 6; i += 1) {
      game.ignore();
      game.observe(crawl, 60);
    }
    expect(game.settings.level).toBe("high");
  });

  it("starts from the learned level, and Auto again forgets it", () => {
    const first = start();
    first.observe(slow, 60);
    first.observe(slow, 60);
    const next = start(first.kept());
    expect(rows(next.settings)).toEqual(["auto", "medium", 0.85, 60]);
    next.change({ quality: "auto" });
    expect([next.settings.learned, ...rows(next.settings)]).toEqual(["", "auto", "high", 1, 100]);
    expect(rows(start(next.kept()).settings)).toEqual(["auto", "high", 1, 100]);
  });
});

describe("the player", () => {
  it("wins over Auto with a level or one row, also after a restart", () => {
    const game = start();
    game.change({ quality: "medium" });
    for (let i = 0; i < 6; i += 1) expect(game.observe(crawl, 60)).toBeUndefined();
    game.change({ resolution: 0.9 });
    expect(rows(game.settings)).toEqual(["custom", "medium", 0.9, 60]);
    for (let i = 0; i < 6; i += 1) expect(game.observe(crawl, 60)).toBeUndefined();
    const next = start(game.kept());
    next.setCard("integrated");
    expect(rows(next.settings)).toEqual(["custom", "medium", 0.9, 60]);
    next.change({ music: 0.5 });
    expect(next.settings.quality).toBe("custom");
    next.change({ quality: "auto" });
    expect(rows(next.settings)).toEqual(["auto", "low", 0.72, 30]);
  });

  it("hears each change once, with only the changed values", () => {
    const game = start();
    const heard: unknown[] = [];
    game.onChange((part) => heard.push(part));
    game.change({ music: 0.5 });
    game.change({ music: 0.5 });
    expect(heard).toEqual([{ music: 0.5 }]);
  });
});

describe("the graphics card", () => {
  it("picks the first level, and another card starts again from its own level", () => {
    const game = start();
    game.setCard("integrated");
    expect(rows(game.settings)).toEqual(["auto", "low", 0.72, 30]);
    game.setCard("discrete");
    expect(rows(game.settings)).toEqual(["auto", "high", 1, 100]);
    game.observe(slow, 60);
    game.observe(slow, 60);
    game.setCard("discrete");
    expect(game.settings.level).toBe("medium");
    game.setCard("software");
    expect([game.settings.learned, game.settings.level]).toEqual(["", "very-low"]);
  });

  it("keeps the saved card and the learned level when the renderer cannot name its card", () => {
    host.native = true;
    try {
      const game = start({ card: "low", learned: "very-low" });
      game.attach({ ...renderer(), gpuClass: undefined });
      expect([game.settings.card, game.settings.learned, game.settings.level]).toEqual([
        "low",
        "very-low",
        "very-low",
      ]);
      const first = start();
      first.attach({ ...renderer(), gpuClass: undefined });
      expect([first.settings.card, first.settings.level]).toEqual(["high", "high"]);
    } finally {
      host.native = false;
    }
  });

  it("is read from the browser before the game loads, with its name", async () => {
    vi.stubGlobal("navigator", {
      gpu: {
        requestAdapter: async () => ({ info: { architecture: "gen-12lp", vendor: "intel" } }),
      },
    });
    const game = start();
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({
          getExtension: (name: string) =>
            name === "WEBGL_debug_renderer_info" ? { UNMASKED_RENDERER_WEBGL: 1 } : null,
          getParameter: () =>
            "ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (RPL-P), OpenGL 4.6)",
        }),
      }),
    });
    await game.readCard();
    expect([game.settings.card, game.settings.level, game.settings.gpu]).toEqual([
      "low",
      "low",
      "Intel Iris Xe Graphics",
    ]);
  });

  it("has a short name, and a masked one has none", () => {
    for (const [raw, name] of [
      [
        "ANGLE (NVIDIA, Vulkan 1.4.312 (NVIDIA NVIDIA GeForce RTX 2080 (0x00001E87)), NVIDIA)",
        "NVIDIA GeForce RTX 2080",
      ],
      [
        "ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)",
        "AMD Radeon Graphics",
      ],
      ["ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)", "Apple M1 Pro"],
      ["NVIDIA GeForce GTX 980, or similar", ""],
      ["Apple GPU", ""],
      ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), driver)", ""],
      ["", ""],
    ] as const)
      expect(gpuName(raw)).toBe(name);
    expect(gpuName("x".repeat(500)).length).toBeLessThanOrEqual(60);
  });
});

describe("saved values", () => {
  it("drops broken values and unknown names", () => {
    const clean = start().settings;
    expect(
      start({
        crowd: 7,
        extra: 1,
        invert: 1,
        learned: "__proto__",
        level: "constructor",
        music: 7,
        quality: "ultra",
        resolution: 9,
        samples: 3,
      }).settings,
    ).toEqual(clean);
    for (const broken of ["{broken", "null", "[]", "3"])
      expect(start(broken).settings).toEqual(clean);
    const game = start();
    game.change({ music: 900, quality: "ultra" as "high" });
    expect(game.settings).toEqual(clean);
  });

  it("reads a save from before the learned level as a start from the card", () => {
    expect(rows(start({ card: "low", level: "medium", quality: "auto" }).settings)).toEqual([
      "auto",
      "low",
      0.72,
      30,
    ]);
  });

  it("works without a storage", () => {
    start();
    vi.stubGlobal("localStorage", undefined);
    const game = createQualitySettings({ levels: LEVELS });
    game.change({ quality: "low" });
    expect(game.settings.resolution).toBe(0.72);
  });

  it("refuses levels that do not have the same rows", () => {
    expect(() =>
      createQualitySettings({
        levels: { high: { resolution: 1 }, low: { crowd: 1 } } as never,
      }),
    ).toThrow(/same rows/);
  });
});

describe("the engine rows", () => {
  it("that wait after a drop come when the player picks the same level or the same row", () => {
    for (const part of [{ quality: "very-low" }, { samples: 1 }] as const)
      for (const way of ["change", "mirror"] as const) {
        const game = start({ card: "high", learned: "low" });
        const target = renderer();
        game.attach(target);
        game.observe(slow, 60);
        expect(game.observe(slow, 60)).toBe("very-low");
        target.calls.length = 0;
        game[way](part);
        expect(target.calls).toEqual([["samples", 1]]);
      }
  });

  it("reach the renderer at the start and at a change, and only when they differ", () => {
    const game = start({ quality: "very-low" });
    const target = renderer();
    let built = 0;
    let disposed = 0;
    const picture = () => {
      built += 1;
      return {
        dispose() {
          disposed += 1;
        },
      };
    };
    game.attach(target, picture);
    expect(target.calls).toEqual([
      ["resolution", 0.6],
      ["textures", 0.25],
      ["samples", 1],
    ]);
    expect([built, disposed]).toEqual([1, 0]);
    target.calls.length = 0;
    game.change({ textures: 1 });
    game.change({ music: 0.1 });
    expect(target.calls).toEqual([["textures", 1]]);
    game.change({ quality: "high" });
    expect(target.calls.slice(1)).toEqual([
      ["resolution", 1],
      ["samples", 4],
    ]);
    expect([built, disposed]).toEqual([2, 1]);
  });

  it("that need new shaders wait for the next start when Auto drops in play", () => {
    const game = start({ card: "high", learned: "low" });
    const target = renderer();
    let built = 0;
    game.attach(target, () => {
      built += 1;
      return {};
    });
    target.calls.length = 0;
    game.observe(slow, 60);
    expect(game.observe(slow, 60)).toBe("very-low");
    expect(game.settings.samples).toBe(1);
    expect(target.calls).toEqual([
      ["resolution", 0.6],
      ["textures", 0.25],
    ]);
    expect(built).toBe(1);
    // A later change of the player is not in a fight: everything that waits comes with it.
    game.change({ quality: "low" });
    expect(target.calls.slice(2)).toEqual([
      ["resolution", 0.72],
      ["textures", 0.5],
    ]);
  });

  it("fill the card in from the renderer only when the page could not read it", () => {
    const game = start();
    game.attach(renderer("integrated"));
    expect(game.settings.card).toBe("low");
    const known = start({ card: "high" });
    known.attach(renderer("integrated"));
    expect(known.settings.card).toBe("high");
  });

  it("follow the card of the machine on native, with its name", () => {
    host.native = true;
    const moved = start({ card: "high", gpu: "An old card" });
    moved.attach(renderer("integrated"));
    host.native = false;
    expect([moved.settings.card, moved.settings.gpu]).toEqual(["low", "A card"]);
  });
});

describe("the entry of a start page", () => {
  it("stays small: no frame budget, no renderer and no three", async () => {
    const { metafile, outputFiles } = await build({
      bundle: true,
      entryPoints: [fileURLToPath(new URL("../src/quality-settings.ts", import.meta.url))],
      format: "esm",
      metafile: true,
      minify: true,
      write: false,
    });
    expect(
      Object.keys(metafile.inputs).filter((file) =>
        /frame-budget|renderer|three/.test(file.replace(/^.*packages\//, "")),
      ),
    ).toEqual([]);
    expect(outputFiles[0]?.contents.length).toBeLessThan(16_000);
  });
});
