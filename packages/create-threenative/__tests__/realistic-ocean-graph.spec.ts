import { PerspectiveCamera, Scene } from "three";
import { vec3 } from "three/tsl";
import { type NodeBuilder, PhysicalLightingModel } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import {
  createRealisticOcean,
  createSierraWater,
  createUltraWater,
} from "../template-assets/realistic-ocean/src/realisticOcean.js";
import {
  SEA,
  SEA_STATE,
  createRealisticMaps,
  createRealisticSea,
  createRealisticWaterMesh,
} from "../template-assets/realistic-ocean/src/render/realisticSea.js";
import { SeaMaps } from "../template-assets/realistic-ocean/src/render/realisticSeaMaps.js";
import {
  expectedVariance,
  seaBands,
} from "../template-assets/realistic-ocean/src/render/realisticSpectrum.js";
import { sierraControls } from "../template-assets/realistic-ocean/src/render/sierraWater.js";

// Real Three.js/engine nodes, not a fake shader API. This catches graph construction and lifecycle
// errors; it does not compile WGSL or prove pixels without a WebGPU adapter.
function fakeMirror() {
  return {
    reflectionAt: () => vec3(0.2, 0.3, 0.4),
    dispose: vi.fn(),
  };
}

function fakeContext(options: { failOnAdd?: number } = {}) {
  const scene = new Scene();
  const cancelled: boolean[] = [];
  const dispatched: unknown[][] = [];
  let advance = (_dt: number) => {};
  let adds = 0;
  const ctx = {
    beforeRender: () => () => {},
    renderer: {
      kind: "webgpu",
      raw: { isWebGPURenderer: true },
      softwareAdapter: undefined,
      compute: (nodes: unknown) => dispatched.push(Array.isArray(nodes) ? nodes : [nodes]),
    },
    scene,
    camera: new PerspectiveCamera(),
    every: (callback: (dt: number) => void) => {
      advance = callback;
      const index = cancelled.push(false) - 1;
      return {
        cancel: () => {
          cancelled[index] = true;
        },
      };
    },
    add: (object: Parameters<Scene["add"]>[0]) => {
      adds += 1;
      if (adds === options.failOnAdd) throw new Error("add failed");
      scene.add(object);
      return object;
    },
  } as unknown as Parameters<typeof createUltraWater>[0];
  return { ctx, scene, cancelled, dispatched, tick: (dt: number) => advance(dt) };
}

describe("realistic ocean graph", () => {
  it("builds three cascades and a material with every shaded channel", () => {
    const ocean = createRealisticSea();
    const maps = createRealisticMaps(ocean);
    const mirror = fakeMirror();
    const surface = createRealisticWaterMesh(ocean, maps, mirror);
    try {
      expect(ocean.cascades).toHaveLength(3);
      expect(ocean.resolution).toBe(SEA.resolution);
      const material = surface.mesh.material as unknown as Record<string, unknown>;
      for (const channel of [
        "positionNode",
        "normalNode",
        "colorNode",
        "emissiveNode",
        "roughnessNode",
      ])
        expect(material[channel], channel).toBeDefined();
      // Both foam grids and every cascade's derivatives are reachable by the material.
      expect(maps.foam(0)).toBeDefined();
      expect(maps.foam(1)).toBeDefined();
      for (let c = 0; c < 3; c += 1) {
        expect(maps.slope(c)).toBeDefined();
        expect(maps.shear(c)).toBeDefined();
      }
      expect(() => maps.foam(2)).toThrow("no foam level");
      expect(() => maps.slope(3)).toThrow("no cascade");
    } finally {
      surface.dispose();
      maps.detach();
      ocean.detach();
    }
    expect(mirror.dispose).toHaveBeenCalledTimes(1);
  });

  it("scatters the sky from foam through the irradiance the lighting model reads", () => {
    const ocean = createRealisticSea();
    const maps = createRealisticMaps(ocean);
    const surface = createRealisticWaterMesh(ocean, maps, fakeMirror());
    let read: unknown;
    const base = vi
      .spyOn(PhysicalLightingModel.prototype, "indirectDiffuse")
      .mockImplementation((builder) => {
        read = (builder.context as { irradiance: unknown }).irradiance;
      });
    try {
      const material = surface.mesh.material as unknown as {
        setupLightingModel(): PhysicalLightingModel;
      };
      const irradiance = vec3(0.2, 0.3, 0.4);
      const context = { irradiance };
      material.setupLightingModel().indirectDiffuse({ context } as unknown as NodeBuilder);
      expect(read).toBeDefined();
      expect(read).not.toBe(irradiance);
      expect(context.irradiance).toBe(irradiance);
    } finally {
      base.mockRestore();
      surface.dispose();
      maps.detach();
      ocean.detach();
    }
  });

  it("builds the cheap software material without the maps' normals, foam or mirror", () => {
    const ocean = createRealisticSea();
    const maps = createRealisticMaps(ocean);
    const surface = createRealisticWaterMesh(ocean, maps, fakeMirror(), { software: true });
    try {
      const material = surface.mesh.material as unknown as Record<string, unknown>;
      expect(material.positionNode).toBeDefined();
      expect(material.emissiveNode).toBeNull();
      expect(material.normalNode).toBeNull();
    } finally {
      surface.dispose();
      maps.detach();
      ocean.detach();
    }
  });

  it("rejects a non-finite sun and keeps the old one", () => {
    const ocean = createRealisticSea();
    const maps = createRealisticMaps(ocean);
    const surface = createRealisticWaterMesh(ocean, maps, fakeMirror(), { software: true });
    try {
      expect(() => surface.setSun([0, 0, 0])).toThrow("non-zero");
      expect(() => surface.setSun([Number.NaN, 1, 0])).toThrow("non-zero");
      surface.setSun([2, 2, 0]);
    } finally {
      surface.dispose();
      maps.detach();
      ocean.detach();
    }
  });

  it("refuses a foam grid on a cascade the sea does not have", () => {
    const ocean = createRealisticSea();
    try {
      expect(
        () =>
          new SeaMaps(ocean, {
            foamHalfLife: 4,
            foamThreshold: 0.8,
            foamGain: 4,
            foamCascades: [5],
          }),
      ).toThrow("does not have");
      expect(
        () =>
          new SeaMaps(ocean, {
            foamHalfLife: 0,
            foamThreshold: 0.8,
            foamGain: 4,
            foamCascades: [0],
          }),
      ).toThrow("foamHalfLife");
    } finally {
      ocean.detach();
    }
  });
});

describe("realistic ocean lifecycle", () => {
  it("registers the sea, its maps and its mesh exactly once, and dispatches each pass once per step", () => {
    const { ctx, scene, dispatched } = fakeContext();
    const water = createRealisticOcean(ctx, { reflection: false });
    try {
      expect(scene.children).toContain(water.ocean);
      expect(scene.children).toContain(water.maps);
      expect(scene.children).toContain(water.mesh);
      expect(scene.children).toHaveLength(3);
      // The first dispatch clears the foam grids, then derivatives and foam: two `compute()` calls
      // would be two command-buffer submits.
      water.maps.process(ctx.renderer as never);
      expect(dispatched).toHaveLength(1);
      const first = dispatched[0] as unknown[];
      water.maps.process(ctx.renderer as never);
      const second = dispatched[1] as unknown[];
      expect(first.length - second.length).toBe(2);
      expect(dispatched).toHaveLength(2);
      water.reset();
      water.maps.process(ctx.renderer as never);
      expect((dispatched[2] as unknown[]).length).toBe(first.length);
    } finally {
      water.dispose();
    }
  });

  it("releases every resource once on dispose, however many times it is called", () => {
    const { ctx, scene, cancelled } = fakeContext();
    const water = createRealisticOcean(ctx, { reflection: false });
    const geometry = vi.fn();
    water.mesh.geometry.addEventListener("dispose", geometry);
    water.dispose();
    water.dispose();
    expect(water.disposed).toBe(true);
    expect(water.ocean.released).toBe(true);
    expect(water.maps.released).toBe(true);
    expect(geometry).toHaveBeenCalledTimes(1);
    expect(scene.children).toHaveLength(0);
    expect(cancelled).toEqual([true]);
    expect(() => water.follow(1, 2)).toThrow("disposed");
    expect(() => water.reset()).toThrow("disposed");
    expect(() => water.sampleHeight(0, 0)).toThrow("disposed");
  });

  it("disposes through scene removal of the mesh", () => {
    const { ctx, scene } = fakeContext();
    const water = createRealisticOcean(ctx, { reflection: false });
    scene.remove(water.mesh);
    expect(water.disposed).toBe(true);
    expect(water.ocean.released).toBe(true);
    expect(water.maps.released).toBe(true);
  });

  it("survives repeated create and dispose with nothing left behind", () => {
    const { ctx, scene, cancelled } = fakeContext();
    for (let i = 0; i < 6; i += 1) createRealisticOcean(ctx, { reflection: false }).dispose();
    expect(scene.children).toHaveLength(0);
    expect(cancelled).toHaveLength(6);
    expect(cancelled.every(Boolean)).toBe(true);
  });

  it("releases what it built when initialization fails, and reports the original failure", () => {
    const { ctx, scene } = fakeContext({ failOnAdd: 2 });
    expect(() => createRealisticOcean(ctx, { reflection: false })).toThrow("add failed");
    expect(scene.children).toHaveLength(0);
  });

  it("refuses a renderer that is not WebGPU", () => {
    const { ctx } = fakeContext();
    const webgl = {
      ...(ctx as object),
      renderer: { kind: "webgl", raw: {} },
    } as unknown as Parameters<typeof createRealisticOcean>[0];
    expect(() => createRealisticOcean(webgl)).toThrow("requires ThreeNative's WebGPU renderer");
  });

  it("reports no height before a copy lands, never zero", () => {
    const { ctx } = fakeContext();
    const water = createRealisticOcean(ctx, { reflection: false });
    try {
      expect(water.sampleHeight(3, 4)).toBeUndefined();
      vi.spyOn(water.ocean, "sampleHeight").mockReturnValue({
        height: 0.4,
        staleFrames: 3,
        verticalVelocity: 0.1,
      });
      expect(water.sampleHeight(3, 4)).toMatchObject({ height: 0.4, staleFrames: 3 });
    } finally {
      water.dispose();
    }
  });

  it("keeps the shipped sea state internally consistent", () => {
    expect(SEA.windSpeed).toBe(SEA_STATE.wind.speed);
    expect(SEA.readbackResolution).toBeGreaterThan(0);
    // The CPU height copy must be finer than a hull is long, over the broadest cascade.
    expect((SEA.cascades[0]?.patchSize ?? 0) / SEA.readbackResolution).toBeLessThanOrEqual(3);
  });
});

describe("Ultra Water", () => {
  it("damps buoyancy on land, keeps deep-water height and preserves readback age", () => {
    const { ctx } = fakeContext();
    const water = createUltraWater(ctx, {
      shore: { extent: 64, resolution: 64, heightAt: (x) => -x },
      reflection: false,
    });
    const sample = { height: 2, verticalVelocity: 3, staleFrames: 4 };
    vi.spyOn(water.ocean, "sampleHeight").mockReturnValue(sample);
    expect(water.sampleHeight(-3, 0)).toEqual({ height: 0, verticalVelocity: 0, staleFrames: 4 });
    expect(water.sampleHeight(18, 0)).toEqual(sample);
    expect(water.sampleHeight(1, 0)?.height).toBeLessThan(1);
    water.dispose();
  });
  it("rejects malformed shores and optics before adding scene nodes", () => {
    const { ctx, scene } = fakeContext();
    expect(() =>
      createUltraWater(ctx, { shore: { extent: 12, resolution: 8, heightAt: () => Number.NaN } }),
    ).toThrow("finite");
    expect(() => createUltraWater(ctx, { optics: { turbidity: -1 } })).toThrow("optics");
    expect(() =>
      createUltraWater(ctx, { shore: { extent: 64, resolution: 8, heightAt: () => -1 } }),
    ).toThrow("land");
    expect(scene.children).toHaveLength(0);
  });
  it("keeps the scene clock and disposes the shore field with the ocean", () => {
    const { ctx, scene, cancelled } = fakeContext();
    const water = createUltraWater(ctx, {
      preset: "tropical",
      shore: { extent: 64, resolution: 32, heightAt: (x) => -x },
      reflection: false,
    });
    if (!water.shore) throw new Error("Missing shore bake");
    const release = vi.spyOn(water.shore.texture, "dispose");
    expect(scene.children).toHaveLength(3);
    water.dispose();
    expect(release).toHaveBeenCalledOnce();
    expect(cancelled).toEqual([true]);
    expect(scene.children).toHaveLength(0);
  });
});

it("restores the scene after a dive, surfacing, and removal underwater", () => {
  const { ctx, scene, tick } = fakeContext();
  const water = createUltraWater(ctx, {
    underwater: true,
    spray: 128,
    caustics: 1,
    reflection: false,
    shore: { extent: 32, resolution: 32, heightAt: (x) => -x },
  });
  expect(scene.children).toHaveLength(4);
  ctx.camera.position.y = -2;
  tick(1 / 60);
  expect(scene.fog).not.toBeNull();
  expect(water.submerged).toBe(true);
  ctx.camera.position.y = 2;
  tick(1 / 60);
  expect(scene.fog).toBeNull();
  expect(water.submerged).toBe(false);
  ctx.camera.position.y = -2;
  tick(1 / 60);
  water.dispose();
  expect(water.submerged).toBe(false);
  expect(scene.fog).toBeNull();
  expect(scene.background).toBeNull();
  expect(scene.children).toHaveLength(0);
});

it("keeps waves live across preset changes and runs up above mean sea level", () => {
  const { ctx } = fakeContext();
  const sea = createUltraWater(ctx, {
    reflection: false,
    shore: { extent: 64, resolution: 128, heightAt: (x) => -x * 0.12 },
  });
  const original = sea.mesh.material;
  sea.setPreset("rust orange", { turbidity: 0.08 });
  expect(sea.mesh.material).toBe(original);
  expect(() => sea.setPreset("clear", { absorption: [1, -1, 0] })).toThrow("optics");
  const heights = Array.from(
    { length: 60 },
    (_, i) => sea.shore?.sample(-0.25, 0, i / 10).height ?? 0,
  );
  expect(Math.max(...heights)).toBeGreaterThan(0.03);
  expect(Math.min(...heights)).toBeLessThan(0.03);
  sea.dispose();
  expect(() => sea.setPreset("tropical")).toThrow("disposed");
});

it("routes incoming waves around obstacles while keeping the bed and disposes every shore texture", () => {
  const { ctx } = fakeContext();
  const shore = { extent: 80, resolution: 64, heightAt: (x: number) => -x * 0.12 };
  const beach = createUltraWater(ctx, { reflection: false, shore });
  const reef = createUltraWater(ctx, {
    reflection: false,
    shore: { ...shore, obstacle: (x, z) => 1 - 0.1 * ((x - 12) ** 2 + z * z) },
  });
  if (!beach.shore || !reef.shore) throw new Error("missing wave field");
  const a = beach.shore.texture.image.data;
  const b = reef.shore.texture.image.data;
  if (!a || !b) throw new Error("missing shore data");
  expect(a.filter((_, i) => i % 4 === 0)).toEqual(b.filter((_, i) => i % 4 === 0));
  expect(a.some((v, i) => i % 4 === 1 && b[i] !== v)).toBe(true);
  const textures = [reef.shore.texture, reef.shore.waves, reef.shore.foam].map((t) =>
    vi.spyOn(t, "dispose"),
  );
  beach.dispose();
  reef.dispose();
  for (const release of textures) expect(release).toHaveBeenCalledTimes(1);
});

it("keeps physics opt-in and follows the rendered patch without applying ripple height twice", () => {
  const { ctx, tick } = fakeContext();
  const off = createUltraWater(ctx, { physics: { enabled: false } });
  expect(off.physics).toBeUndefined();
  off.dispose();
  const water = createUltraWater(ctx, { physics: { enabled: true, simulationRadius: 10 } });
  const fluid = water.physics;
  if (!fluid) throw new Error("Missing ocean physics");
  expect(fluid.sample(0, 0)).toBeUndefined();
  vi.spyOn(water.ocean, "sampleHeight").mockReturnValue({
    height: 2,
    verticalVelocity: 0,
    staleFrames: 1,
  });
  water.follow(40, 0);
  expect(fluid.sample(0, 0)).toBeUndefined();
  fluid.ripples.impulse(40, 0, 1, 0.3);
  tick(1 / 60);
  expect(fluid.sample(40, 0)?.height).toBe(water.sampleHeight(40, 0)?.height);
  expect(fluid.sample(40, 0)?.height).not.toBe(2);
  water.dispose();
  expect(fluid.sample(40, 0)).toBeUndefined();
});

it("shares the lake clock and current between wave sampling and hull drag", () => {
  const { ctx, tick } = fakeContext();
  const lake = createSierraWater(ctx, {
    physics: { enabled: true },
    current: [2, -1],
    caustics: 0,
  });
  expect(lake.ocean.resolution).toBe(64);
  const probe = vi
    .spyOn(lake.ocean, "sampleHeight")
    .mockReturnValue({ height: 0.2, verticalVelocity: 0, staleFrames: 1 });
  tick(0.5);
  expect(lake.physics?.sample(3, 1)?.velocity).toEqual({ x: 2, z: -1 });
  expect(probe).toHaveBeenLastCalledWith(2, 1.5);
  expect(lake.maps.foamCascades).toHaveLength(0);
  lake.setConditions({ current: [0, 1] });
  expect(lake.physics?.sample(3, 1)?.velocity).toEqual({ x: 0, z: 1 });
  expect(probe).toHaveBeenLastCalledWith(2, 1.5);
  tick(0.5);
  lake.sampleHeight(3, 1);
  expect(probe).toHaveBeenLastCalledWith(2, 1);
  expect(() => lake.setConditions({ current: [Number.POSITIVE_INFINITY, 0] })).toThrow();
  lake.setConditions({ clarity: 1.5, polarizer: 1, sediment: 0.2 });
  expect(() => lake.setConditions({ clarity: 0 })).toThrow();
  lake.dispose();
  expect(() => lake.setConditions({ polarizer: 0 })).toThrow();
});
it("rejects invalid lake controls before adding any scene nodes", () => {
  const { ctx, scene } = fakeContext();
  for (const options of [
    { wind: Number.NaN },
    { current: [Number.POSITIVE_INFINITY, 0] as const },
    { polarizer: 1.1 },
    { sediment: -1 },
    { clarity: 0.2 },
  ])
    expect(() => createSierraWater(ctx, options)).toThrow();
  expect(scene.children).toHaveLength(0);
});
it("resolves both wind bands at their specified RMS slope and allows whitecaps", () => {
  const { energy } = sierraControls({ wind: 1 });
  expect(
    expectedVariance((a, b) => energy(a, b) * (a * a + b * b), 64, seaBands(64, [64, 26.4, 5.82])),
  ).toBeCloseTo(0.081 ** 2 + 0.051 ** 2, 8);
  expect(sierraControls({ wind: 0 }).energy(1, 1)).toBe(0);
  const lake = createSierraWater(fakeContext().ctx, { whitecapCoverage: 0.2 });
  expect(lake.maps.foamCascades.length).toBeGreaterThan(0);
  lake.dispose();
});
