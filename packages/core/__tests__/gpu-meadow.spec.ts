import {
  type BufferGeometry,
  Group,
  type Material,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
} from "three";
import { vec3 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { ComputeDrivenRegistry } from "../src/compute-driven.js";
import { type IFoliageLook, type IFoliagePrototype, LeafFoliage3D } from "../src/leaf-foliage.js";
import {
  type IGrassLook,
  type IMeadowGrass3DOptions,
  MeadowGrass3D,
  grassDensityAt,
  grassTiles,
} from "../src/meadow-grass.js";
import type { IRendererLike } from "../src/renderer.js";
import { nodes } from "../src/world-gpu-types.js";

const renderer = (dispatched: unknown[], drawn: unknown[] = [], kind = "webgpu"): IRendererLike =>
  ({
    compute: (node: unknown) => dispatched.push(node),
    kind,
    raw: {
      getClearAlpha: () => 1,
      getClearColor: (target: unknown) => target,
      getDrawingBufferSize: (target: { set(x: number, y: number): unknown }) =>
        target.set(1280, 720),
      getRenderTarget: () => null,
      render: (scene: unknown) => drawn.push(scene),
      setClearColor: () => undefined,
      setRenderTarget: () => undefined,
    },
  }) as unknown as IRendererLike;

const material = (): Material => new MeshBasicNodeMaterial();
const look = (grow: IGrassLook["grow"] = () => undefined): IGrassLook => ({
  grow,
  name: "test grass",
  groups: [
    { capacity: 500, geometry: new PlaneGeometry(), material, name: "near" },
    { capacity: 900, geometry: new PlaneGeometry(1, 1, 1, 2), material, name: "far" },
  ],
  words: 2,
});
const meadow = (options: Partial<IMeadowGrass3DOptions> = {}): MeadowGrass3D =>
  new MeadowGrass3D({
    bounds: { maxX: 8, maxZ: 8, minX: -8, minZ: -8 },
    getHeight: (x) => x * 0.5,
    look: look(),
    ...options,
  });

describe("MeadowGrass3D", () => {
  it("costs one compute call a frame and one indirect draw a group, whatever the density", () => {
    for (const density of [40, 400]) {
      const grass = meadow({ density });
      const dispatched: unknown[] = [];
      grass.process(renderer(dispatched), new PerspectiveCamera());
      expect(dispatched).toEqual([grass.warmupNodes]);
      expect(grass.warmupNodes).toHaveLength(3);
      expect(grass.children).toHaveLength(2);
      const meshes = grass.children as Mesh<BufferGeometry>[];
      expect(meshes.map(({ geometry }) => geometry.indirectOffset)).toEqual([0, 20]);
      // Index counts are fixed; the kernels write every instance count.
      expect([...grass.drawArgs.array]).toEqual([6, 0, 0, 0, 0, 12, 0, 0, 0, 0]);
    }
  });

  it("thins with distance to nothing at the end of the draw distance", () => {
    expect(grassDensityAt(0, 5, 60)).toBe(1);
    expect(grassDensityAt(20, 5, 60)).toBeGreaterThan(grassDensityAt(40, 5, 60));
    expect(grassDensityAt(60, 5, 60)).toBe(0);
    // Every tile a blade can stand in is listed once.
    const tiles = grassTiles(20);
    const seen = new Set(
      Array.from({ length: tiles.length / 2 }, (_, at) => `${tiles[at * 2]},${tiles[at * 2 + 1]}`),
    );
    expect(seen.size).toBe(tiles.length / 2);
    expect(seen.has("0,0")).toBe(true);
  });

  it("changes density and distance live, and refuses more than it was built for", () => {
    const grass = meadow({ density: 200, drawDistance: 60 });
    grass.density = 50;
    grass.drawDistance = 30;
    expect([grass.density, grass.drawDistance]).toEqual([50, 30]);
    expect(() => {
      grass.density = 201;
    }).toThrow("at most the 200");
    expect(() => {
      grass.drawDistance = Number.NaN;
    }).toThrow("drawDistance");
  });

  it("takes four pushers and names the limit past them", () => {
    const grass = meadow();
    const camera = new PerspectiveCamera();
    const walker = { position: new Vector3(1, 0, 2) };
    grass.pushers = [walker, walker, walker, walker];
    expect(() => grass.process(renderer([]), camera)).not.toThrow();
    grass.pushers = [walker, walker, walker, walker, walker];
    expect(() => grass.process(renderer([]), camera)).toThrow("takes 4 characters, got 5");
  });

  it("refuses broken bounds, too fine a ground grid and a renderer without compute", () => {
    expect(() => meadow({ bounds: { maxX: 0, maxZ: 1, minX: 0, minZ: 0 } })).toThrow("bounds");
    expect(() => meadow({ bounds: { maxX: 1e5, maxZ: 1e5, minX: -1e5, minZ: -1e5 } })).toThrow(
      "raise heightSampleSpacing",
    );
    expect(() => meadow().attachRenderer(renderer([], [], "webgl2"))).toThrow("needs WebGPU");
  });

  // Nothing submits the culling of a scene that is not drawn. Behind a menu it piled up, and the
  // first frame after it sent hundreds of frames of culling at once: 20 s on an Intel HD 620.
  it("asks for no work while the scene or a group above it is hidden", () => {
    const grass = meadow();
    const group = new Group().add(grass);
    const scene = new Scene().add(group);
    const dispatched: unknown[] = [];
    const frame = () => grass.process(renderer(dispatched), new PerspectiveCamera());
    for (const above of [scene, group, grass]) {
      above.visible = false;
      frame();
      expect(dispatched).toEqual([]);
      above.visible = true;
    }
    frame();
    expect(dispatched).toEqual([grass.warmupNodes]);
  });

  // The Wasm engine keeps kernels until the next draw, and declines draws while the GPU is behind.
  it("asks for no work on a frame the renderer will not draw", () => {
    const grass = meadow();
    const dispatched: unknown[] = [];
    const gated = renderer(dispatched);
    let busy = true;
    Object.assign(gated.raw as object, { frameGated: () => busy });
    grass.process(gated, new PerspectiveCamera());
    expect(dispatched).toEqual([]);
    busy = false;
    grass.process(gated, new PerspectiveCamera());
    expect(dispatched).toEqual([grass.warmupNodes]);
  });

  // The crash itself: 406 declined frames queued 406 frames of culling, and one draw sent them all.
  it("sends one frame of culling after hundreds of frames the renderer declined", () => {
    const grass = meadow();
    const queued: unknown[] = [];
    const submissions: number[] = [];
    let busy = false;
    const raw = renderer(queued);
    Object.assign(raw.raw as object, { frameGated: () => busy });
    const frame = () => {
      grass.process(raw, new PerspectiveCamera());
      if (busy) return;
      submissions.push(queued.length);
      queued.length = 0;
    };
    frame();
    busy = true;
    for (let at = 0; at < 406; at += 1) frame();
    busy = false;
    frame();
    frame();
    expect(submissions).toEqual([1, 1, 1]);
  });

  // A static screen (`ctx.cover`) stops the world draws, not the frames: 150 s in a menu is 9000 of them.
  it("asks for no work on a frame that a cover leaves undrawn", () => {
    const grass = meadow();
    const dispatched: unknown[] = [];
    const registry = new ComputeDrivenRegistry();
    new Group().add(grass);
    registry.add(grass, renderer(dispatched));
    const frame = (drawsWorld: boolean) =>
      registry.processRender(
        renderer(dispatched),
        new PerspectiveCamera(),
        true,
        undefined,
        drawsWorld,
      );
    for (let at = 0; at < 60; at += 1) frame(false);
    expect(dispatched).toEqual([]);
    // Startup draws the world behind its own cover, and that picture needs the grass.
    frame(true);
    expect(dispatched).toEqual([grass.warmupNodes]);
  });

  it("stops and lets go of its draws when it leaves the tree", () => {
    const grass = meadow();
    grass.detach();
    const dispatched: unknown[] = [];
    grass.process(renderer(dispatched), new PerspectiveCamera());
    expect(dispatched).toEqual([]);
    expect(grass.children).toEqual([]);
  });
});

const prototype = (): IFoliagePrototype => ({
  centre: 1,
  height: 2,
  leafSize: 0.1,
  leaves: new Float32Array(200 * 4),
  radius: 1.5,
  stemReach: [10, 20],
  stems: new Float32Array(3 * 8),
  traits: new Uint32Array(200 * 3),
});
const foliageLook = (extra: Partial<IFoliageLook> = {}): IFoliageLook => ({
  name: "test plants",
  leaves: [0, 1, 2].map((level) => ({
    capacity: 100,
    geometry: new PlaneGeometry(),
    material,
    name: `leaves ${level}`,
  })),
  prototypes: [prototype()],
  silhouette: { geometry: new PlaneGeometry(), position: () => nodes(vec3(0, 0, 0)) },
  stems: { capacity: 100, geometry: new PlaneGeometry(), material, name: "stems" },
  sunDirection: new Vector3(0.3, 0.8, 0.2).normalize(),
  ...extra,
});

describe("LeafFoliage3D", () => {
  it("draws a thousand plants with four indirect draws", () => {
    const placements = Array.from({ length: 1000 }, (_, at) => ({
      plant: 0,
      x: at,
      y: 0,
      z: 0,
    }));
    const foliage = new LeafFoliage3D({ look: foliageLook(), placements });
    expect(foliage.children.filter((child) => child instanceof Mesh)).toHaveLength(4);
  });

  it("draws each level of leaves before the same level of grass, so a bush hides the blades behind", () => {
    const foliage = new LeafFoliage3D({
      look: foliageLook(),
      placements: [{ plant: 0, x: 0, y: 0, z: 0 }],
    });
    const [near, far] = look().groups as [IGrassLook["groups"][0], IGrassLook["groups"][0]];
    const grass = meadow({ look: { ...look(), groups: [near, near, far, far] } });
    const order = (at: { children: { renderOrder: number }[] }): number[] =>
      at.children.map(({ renderOrder }) => renderOrder);
    order(foliage).forEach((leaves, level) => {
      expect(leaves).toBeLessThan(order(grass)[level] as number);
      if (level > 0) expect(leaves).toBeGreaterThan(order(grass)[level - 1] as number);
    });
    expect(Math.max(...order(grass))).toBeLessThan(0);
  });

  it("draws the ground shade once, and again only for a new sun or a new leaf shape", () => {
    const look = { ...foliageLook(), version: 0 };
    const foliage = new LeafFoliage3D({
      look,
      placements: [{ plant: 0, x: 0, y: 0, z: 0 }],
    });
    const drawn: unknown[] = [];
    const frame = (): number => {
      foliage.process(renderer([], drawn), new PerspectiveCamera());
      return drawn.length;
    };
    expect([frame(), frame()]).toEqual([1, 1]);
    look.version = 1;
    expect([frame(), frame()]).toEqual([2, 2]);
    look.sunDirection.set(-0.5, 0.5, 0).normalize();
    expect([frame(), frame()]).toEqual([3, 3]);
  });

  it("neither culls nor draws the ground shade on a declined frame, and does both on the next", () => {
    const foliage = new LeafFoliage3D({
      look: foliageLook(),
      placements: [{ plant: 0, x: 0, y: 0, z: 0 }],
    });
    const dispatched: unknown[] = [];
    const drawn: unknown[] = [];
    const gated = renderer(dispatched, drawn);
    let busy = true;
    Object.assign(gated.raw as object, { frameGated: () => busy });
    foliage.process(gated, new PerspectiveCamera());
    expect([dispatched.length, drawn.length]).toEqual([0, 0]);
    busy = false;
    foliage.process(gated, new PerspectiveCamera());
    expect([dispatched.length, drawn.length]).toEqual([1, 1]);
  });

  it("refuses an unknown plant, no plants and a leaf size of nothing", () => {
    const place = (plant: number) => [{ plant, x: 0, y: 0, z: 0 }];
    expect(() => new LeafFoliage3D({ look: foliageLook(), placements: place(3) })).toThrow("3");
    expect(() => new LeafFoliage3D({ look: foliageLook(), placements: [] })).toThrow("placements");
    const foliage = new LeafFoliage3D({ look: foliageLook(), placements: place(0) });
    expect(() => {
      foliage.leafPixels = 0;
    }).toThrow("above 0");
  });
});
