import { ACESFilmicToneMapping, AgXToneMapping, CustomToneMapping, NoToneMapping } from "three";
import { describe, expect, it, vi } from "vitest";
import { applyRendererToneMapping } from "../src/look/default-tone-mapping.js";
import {
  FILMIC_CURVE,
  filmicToneMappingNode,
  installFilmicToneMapping,
} from "../src/look/filmic-tone-mapping.js";
import { createRenderer } from "../src/renderer.js";

// Owner 2026-10-22: a renderer with no look options starts with a fresh Unreal 5.8.3 project's tone curve.
function webgpu(withLibrary: boolean) {
  const addToneMapping = vi.fn();
  const canvas = new EventTarget() as EventTarget & Partial<HTMLCanvasElement>;
  const raw: Record<string, unknown> = {
    domElement: canvas,
    init: async () => undefined,
    render: () => undefined,
    setSize: () => undefined,
    ...(withLibrary ? { library: { addToneMapping } } : {}),
  };
  return {
    addToneMapping,
    raw,
    options: {
      canvas: canvas as HTMLCanvasElement,
      pipelineCensus: false as const,
      source: {
        createCanvas: () => canvas as HTMLCanvasElement,
        hasWebGPU: () => true,
        observeResize: () => () => undefined,
        readSize: () => [320, 180] as const,
      },
      webgpuFactory: () => raw,
    },
  };
}

describe("default tone mapping", () => {
  it("starts a WebGPU renderer on Unreal's filmic curve with no options", async () => {
    const f = webgpu(true);
    const renderer = await createRenderer(f.options);
    expect(f.raw.toneMapping).toBe(CustomToneMapping);
    expect(f.addToneMapping).toHaveBeenCalledTimes(1);
    renderer.dispose();
  });

  it.each([
    ["aces", ACESFilmicToneMapping],
    ["agx", AgXToneMapping],
    ["none", NoToneMapping],
  ] as const)("keeps %s as the named override and installs no curve", async (mode, three) => {
    const f = webgpu(true);
    const renderer = await createRenderer({ ...f.options, toneMapping: mode });
    expect(f.raw.toneMapping).toBe(three);
    expect(f.addToneMapping).not.toHaveBeenCalled();
    renderer.dispose();
  });

  it("reports a renderer that cannot run the curve and keeps ACES", async () => {
    const report = vi.fn();
    const f = webgpu(false);
    const renderer = await createRenderer({ ...f.options, report });
    expect(f.raw.toneMapping).toBe(ACESFilmicToneMapping);
    expect(report).toHaveBeenCalledWith(expect.stringContaining("TN_TONEMAP"));
    renderer.dispose();
  });

  it("registers Unreal's curve once per renderer, so a WorldEnvironment install is no redefinition", () => {
    const addToneMapping = vi.fn();
    const raw = { library: { addToneMapping } };
    // `createRenderer` installs the default curve, then `new WorldEnvironment({ tonemapMode: "filmic" })`
    // installs the same one on the same renderer. Three keeps the first and warns `Redefinition of node 5`
    // for the second (r187 src/renderers/common/nodes/NodeLibrary.js:158).
    expect(applyRendererToneMapping(raw, "filmic", () => undefined)).toBe(CustomToneMapping);
    expect(installFilmicToneMapping(raw)).toBe(CustomToneMapping);
    expect(addToneMapping).toHaveBeenCalledTimes(1);
  });

  it("draws the curve a game asks for after the renderer installed the default one", () => {
    // three's NodeLibrary.addType and the Wasm engine's library: the first registration of a mode stays.
    const toneMappingNodes = new Map<number, unknown>();
    const addToneMapping = (node: unknown, mode: number) => {
      if (!toneMappingNodes.has(mode)) toneMappingNodes.set(mode, node);
    };
    const raw = { library: { addToneMapping, toneMappingNodes } };
    applyRendererToneMapping(raw, "filmic", () => undefined);
    const first = toneMappingNodes.get(CustomToneMapping);
    expect(installFilmicToneMapping(raw, { ...FILMIC_CURVE, slope: 0.5 })).toBe(CustomToneMapping);
    expect(toneMappingNodes.get(CustomToneMapping)).not.toBe(first);
  });

  // CI run 42263498963: the old `fract(sin(dot(p, k)) * 43758.5453)` grain multiplied float rounding
  // by 43758, so Chrome and the desktop host drew uncorrelated grain and 57% of a dithered frame differed.
  it("draws the output dither from integer math, with no sine to round apart per backend", async () => {
    const { float, vec3 } = await import("three/tsl");
    const ops = new Set<string>();
    const seen = new Set<object>();
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      const n = node as { method?: string; getChildren?: () => Iterable<unknown> };
      if (typeof n.method === "string") ops.add(n.method);
      for (const child of n.getChildren?.() ?? []) walk(child);
    };
    walk(filmicToneMappingNode({ ...FILMIC_CURVE, dither: 1 })(vec3(0.2, 0.3, 0.4), float(1)));
    expect(ops.has("sqrt"), "the walk reaches the grain").toBe(true);
    expect(ops.has("sin")).toBe(false);
  });

  it("throws on an unknown mode instead of falling back", () => {
    expect(() => applyRendererToneMapping({}, "lumen" as never, () => undefined)).toThrow(
      /Unknown toneMapping 'lumen'/,
    );
  });
});
