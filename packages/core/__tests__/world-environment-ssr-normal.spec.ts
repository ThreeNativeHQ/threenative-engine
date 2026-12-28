import { PerspectiveCamera, Scene } from "three";
import { vec4 } from "three/tsl";
import { expect, it, vi } from "vitest";
import { type OutputRenderer, WorldEnvironment } from "../src/look/world-environment.js";

const normals = vi.hoisted(() => [] as { levelNode?: unknown }[]);
vi.mock("three/addons/tsl/display/SSRNode.js", async (actual) => {
  const real = await actual<typeof import("three/addons/tsl/display/SSRNode.js")>();
  return {
    ...real,
    ssr: (_color: unknown, _depth: unknown, normal: { levelNode?: unknown }) => {
      normals.push(normal);
      return Object.assign(vec4(0), { maxDistance: { value: 0 }, maxSteps: { value: 0 } });
    },
  };
});

// The starter on Windows CI (D3D12, Microsoft Basic Render Driver): three's SSRNode samples the normal inside
// its march loop, and an implicit-gradient sample in a dynamic loop makes FXC try to unroll it and fail
// ("X3511: unable to unroll loop"). The normal target has no mips, so level 0 reads the same texels.
it("hands the reflection march a normal sampled at level 0, so FXC compiles the loop", () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const target: OutputRenderer = {
    kind: "webgpu",
    raw: {},
    createRenderChain({ stages }) {
      const stage = stages?.find((entry) => entry.name === "ssr");
      if (!stage) throw new Error("missing ssr stage");
      try {
        stage.build(vec4(1), { tier: "high" });
      } catch {
        // The fake march is enough to reach the normal input; the composite is not under test.
      }
      return { applied: { stages: ["ssr"], dropped: [] }, dispose() {} };
    },
  };
  new WorldEnvironment({
    autoExposureEnabled: false,
    tonemapMode: "aces",
    ssrEnabled: true,
    bloomEnabled: false,
    screenSpaceAA: "disabled",
  })
    .apply(target, new Scene(), new PerspectiveCamera())
    ?.dispose?.();
  expect(normals.length).toBeGreaterThan(0);
  for (const normal of normals) expect(normal.levelNode ?? null).not.toBeNull();
});

// three r188's SSRNode returns the reflected light without a BRDF; r187 had weighted it by metalness and by
// 1 - cos² of the view angle. Added as it comes, every smooth non-metal edge in the frame glinted like a mirror.
it.each([
  { engine: "three", raw: {}, weighted: true },
  { engine: "owned", raw: { info: { engine: {} } }, weighted: false },
])("weights the $engine march's reflections by metalness: $weighted", ({ raw, weighted }) => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  let composite: object | undefined;
  const target: OutputRenderer = {
    kind: "webgpu",
    raw,
    createRenderChain({ stages }) {
      const stage = stages?.find((entry) => entry.name === "ssr");
      if (!stage) throw new Error("missing ssr stage");
      composite = stage.build(vec4(1), { tier: "high" }) as object;
      return { applied: { stages: ["ssr"], dropped: [] }, dispose() {} };
    },
  };
  new WorldEnvironment({
    autoExposureEnabled: false,
    tonemapMode: "aces",
    ssrEnabled: true,
    bloomEnabled: false,
    screenSpaceAA: "disabled",
  })
    .apply(target, new Scene(), new PerspectiveCamera())
    ?.dispose?.();
  const reads = new Set<string>();
  const seen = new Set<object>();
  const normalized = new Set<string>();
  const visit = (value: unknown, inNormalize: boolean): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    const name = Reflect.get(value, "textureName");
    if (typeof name === "string") (inNormalize ? normalized : reads).add(name);
    const inside = inNormalize || Reflect.get(value, "method") === "normalize";
    if (Array.isArray(value)) for (const entry of value) visit(entry, inNormalize);
    else if (Reflect.get(value, "isNode") === true)
      for (const entry of Object.values(value)) visit(entry, inside);
  };
  visit(composite, false);
  // A plain background clears the normal to zero: normalize(0) is NaN there, and bloom spreads it over the frame.
  expect([...normalized]).toEqual([]);
  expect(reads.has("roughness")).toBe(true); // The cut-off reads it on both engines: the walk reaches the composite.
  expect(reads.has("metalness")).toBe(weighted);
});

// A game hands the chain its scene's triangles (`reflectionTrace` on the target), and the stage traces them
// instead of marching the screen, so a chrome ball reflects what stands around it (Unreal's Lumen reflections).
it("traces the target's reflectionTrace instead of marching the screen", () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  normals.length = 0;
  const weight = vi.fn(() => vec4(1).x);
  const reflectionTrace = { weight, maxRoughnessToTrace: 0.4 } as unknown as NonNullable<
    Parameters<WorldEnvironment["apply"]>[3]
  >["reflectionTrace"];
  const target: OutputRenderer = {
    kind: "webgpu",
    raw: {},
    createRenderChain({ stages }) {
      const stage = stages?.find((entry) => entry.name === "ssr");
      if (!stage) throw new Error("missing ssr stage");
      stage.build(vec4(1), { tier: "high" });
      return { applied: { stages: ["ssr"], dropped: [] }, dispose() {} };
    },
  };
  new WorldEnvironment({
    autoExposureEnabled: false,
    tonemapMode: "aces",
    ssrEnabled: true,
    bloomEnabled: false,
    screenSpaceAA: "disabled",
  })
    .apply(target, new Scene(), new PerspectiveCamera(), { reflectionTrace })
    ?.dispose?.();
  expect(weight).toHaveBeenCalled();
  expect(normals).toEqual([]);
});

// A traced hit in shadow takes the sky light, as Unreal's hit lighting does: E / pi on each axis of the environment.
it("measures the sky light a traced hit takes from a CPU environment", async () => {
  const { DataTexture, FloatType, RGBAFormat } = await import("three");
  const { skyAmbientCube } = await import("../src/look/reflection-trace.js");
  const width = 64;
  const height = 32;
  const data = new Float32Array(width * height * 4);
  // Radiance 1 above the horizon, 0 below: a surface facing up sees all of it, one facing down none.
  for (let row = height / 2; row < height; row++)
    data.fill(1, row * width * 4, (row + 1) * width * 4);
  const cube = skyAmbientCube(new DataTexture(data, width, height, RGBAFormat, FloatType), 2);
  expect(cube?.[2]?.[0]).toBeCloseTo(2, 1);
  expect(cube?.[3]?.[0]).toBeCloseTo(0, 5);
  expect(cube?.[0]?.[1]).toBeCloseTo(1, 1);
  expect(skyAmbientCube(null)).toBeUndefined();
});

it("the ambient cube asks for one sine and cosine per column and row, not per texel", async () => {
  const { DataTexture, SRGBColorSpace } = await import("three");
  const { skyAmbientCube } = await import("../src/look/reflection-trace.js");
  const [width, height] = [64, 32];
  const data = new Uint8Array(width * height * 4).map((_, i) => (i * 37) % 256);
  const sky = new DataTexture(data, width, height);
  sky.colorSpace = SRGBColorSpace;
  const cosine = vi.spyOn(Math, "cos");
  const cube = skyAmbientCube(sky);
  const calls = cosine.mock.calls.length;
  cosine.mockRestore();
  expect(calls).toBeLessThanOrEqual(width + height);

  // The direct sum over every texel.
  const want = Array.from({ length: 6 }, () => [0, 0, 0]);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const elevation = ((row + 0.5) / height - 0.5) * Math.PI;
      const azimuth = ((column + 0.5) / width - 0.5) * 2 * Math.PI;
      const weight = (2 * Math.PI * Math.cos(elevation)) / (width * height);
      const direction = [
        Math.cos(elevation) * Math.cos(azimuth),
        Math.sin(elevation),
        Math.cos(elevation) * Math.sin(azimuth),
      ];
      for (const [axis, along] of direction.entries())
        for (let c = 0; c < 3; c++) {
          const v = (data[(row * width + column) * 4 + c] as number) / 255;
          const linear = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          const sum = want[2 * axis + (along >= 0 ? 0 : 1)] as number[];
          sum[c] = (sum[c] as number) + linear * Math.abs(along) * weight;
        }
    }
  for (const [side, rgb] of want.entries())
    for (const [c, value] of rgb.entries()) expect(cube?.[side]?.[c]).toBeCloseTo(value, 10);
});
