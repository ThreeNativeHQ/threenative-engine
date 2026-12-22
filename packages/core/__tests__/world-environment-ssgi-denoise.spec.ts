import { PerspectiveCamera, Scene } from "three";
import { float, vec4 } from "three/tsl";
import { expect, it, vi } from "vitest";
import { type OutputRenderer, WorldEnvironment } from "../src/look/world-environment.js";
import { ResolutionSubrect } from "../src/render/resolution-subrect.js";

const filters = vi.hoisted(() => [] as { resolutionScale?: number; ssgiInput?: number }[]);
vi.mock("three/addons/tsl/display/DenoiseNode.js", async (actual) => {
  const real = await actual<typeof import("three/addons/tsl/display/DenoiseNode.js")>();
  return {
    ...real,
    // r188's denoise(node, options): the owned engine reads `ssgiInput` from the options.
    denoise: (_input: unknown, { ssgiInput }: { ssgiInput?: number } = {}) => {
      const node = Object.assign(vec4(0), { index: { value: 0 }, radius: { value: 0 }, ssgiInput });
      filters.push(node);
      return node;
    },
  };
});
vi.mock("three/addons/tsl/display/SSGINode.js", async (actual) => {
  const real = await actual<typeof import("three/addons/tsl/display/SSGINode.js")>();
  return {
    ...real,
    ssgi: () => ({
      sliceCount: { value: 0 },
      stepCount: { value: 0 },
      radius: { value: 0 },
      aoIntensity: { value: 1 },
      getAONode: () => float(1),
      getGINode: () => vec4(0),
    }),
  };
});

// Lantern Vale at 2560x1440 on an RTX 2080: the SSGI denoise filtered at full resolution over a gather taken at
// half, 3.7 ms of a 15 ms GPU frame. It filters at the gather's resolution, as the AO denoise filters at the AO's.
it.each([
  { name: "owned gather", inputs: [2, 1] },
  { name: "custom radius", radius: 4, inputs: Array(4).fill(undefined) },
  { name: "upstream gather", ownedEngine: false, inputs: Array(4).fill(undefined) },
  { name: "single pass", passes: 1, inputs: [undefined, undefined] },
  { name: "disabled denoise", denoiseEnabled: false, inputs: [] },
  { name: "disabled gather", ssgiEnabled: false, inputs: [] },
])(
  "routes $name at the gather's resolution",
  ({
    ownedEngine = true,
    radius,
    passes = 2,
    denoiseEnabled = true,
    ssgiEnabled = true,
    inputs,
  }) => {
    filters.length = 0;
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const target: OutputRenderer = {
      kind: "webgpu",
      raw: { info: ownedEngine ? { engine: {} } : {} },
      createRenderChain({ request, stages }) {
        const requested = request?.stages ?? [];
        expect(requested.includes("ssgi")).toBe(ssgiEnabled);
        if (ssgiEnabled) {
          const stage = stages?.find((entry) => entry.name === "ssgi");
          if (!stage) throw new Error("missing ssgi stage");
          expect(stage.supportsResolutionSubrect ?? false).toBe(false);
          stage.build(vec4(1), { tier: "high" });
        }
        return { applied: { stages: requested, dropped: [] }, dispose() {} };
      },
    };
    new WorldEnvironment({
      autoExposureEnabled: false,
      tonemapMode: "aces",
      gtaoEnabled: true,
      denoiseEnabled,
      ssgiEnabled,
      ssgiResolutionScale: 0.5,
      ...(radius === undefined ? {} : { ssgiDenoiseRadius: radius }),
      giDenoisePasses: passes,
      bloomEnabled: false,
      screenSpaceAA: "disabled",
    })
      .apply(target, new Scene(), new PerspectiveCamera())
      ?.dispose?.();
    expect(filters.map((filter) => filter.ssgiInput)).toEqual(inputs);
    for (const filter of filters) expect(filter.resolutionScale).toBe(0.5);
  },
);

// The mocked filter has no `_resolution`, like stock three r188's: its texels cover the target, not the view.
it.each([
  { name: "stock three", ownedEngine: false, supported: false },
  { name: "the owned engine", ownedEngine: true, supported: true },
])("on $name filters the contact occlusion, resolution subrect $supported", (row) => {
  filters.length = 0;
  vi.spyOn(console, "info").mockImplementation(() => {});
  let supported: boolean | undefined;
  const target: OutputRenderer = {
    kind: "webgpu",
    raw: { info: row.ownedEngine ? { engine: {} } : {} },
    createResolutionSubrect: () => new ResolutionSubrect(),
    createRenderChain({ stages }) {
      const stage = stages?.find((entry) => entry.name === "ambientOcclusion");
      stage?.build(vec4(1), { tier: "medium" });
      // The chain reads it here, after the build.
      supported = stage?.supportsResolutionSubrect;
      return { applied: { stages: ["ambientOcclusion"], dropped: [] }, dispose() {} };
    },
  };
  new WorldEnvironment({
    autoExposureEnabled: false,
    tonemapMode: "aces",
    gtaoEnabled: true,
    gtaoRadius: 0.35,
    bloomEnabled: false,
    screenSpaceAA: "disabled",
  })
    .apply(target, new Scene(), new PerspectiveCamera())
    ?.dispose?.();
  expect(filters).toHaveLength(1);
  expect(supported).toBe(row.supported);
});
