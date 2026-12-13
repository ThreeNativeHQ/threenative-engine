import { DataTexture, Texture } from "three";
import { Fn, vec4 } from "three/tsl";
import { SpriteNodeMaterial } from "three/webgpu";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GPUParticles3D, type IGPUParticles3DSpawnOptions } from "../src/particles.js";
import type { IRendererLike } from "../src/renderer.js";

function computeNode() {
  return Fn(() => {})().compute(1);
}

function spawner(options: Partial<IGPUParticles3DSpawnOptions> = {}) {
  return new GPUParticles3D({
    amount: 8,
    material: new SpriteNodeMaterial(),
    process: () => computeNode(),
    spawn: () => computeNode(),
    ...options,
  });
}

function renderer(dispatched: unknown[]): IRendererLike {
  return { compute: (node: unknown) => dispatched.push(node) } as unknown as IRendererLike;
}

afterEach(() => {
  vi.restoreAllMocks();
});

// First: the soft-sprite note prints once per page, and every spawner below would claim it.
describe("GPUParticles3D softSprite (PRD-973)", () => {
  it("draws a material with no alpha source as a soft round sprite, and says so once", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const first = spawner();
    const second = spawner();
    const map = first.material.map as DataTexture;
    expect(map).toBeInstanceOf(DataTexture);
    expect(map.image.width).toBe(64);
    // Opaque centre, transparent rim: the whole difference between a puff and a square.
    const data = map.image.data as Uint8Array;
    expect(data[(32 * 64 + 32) * 4 + 3]).toBeGreaterThan(200);
    expect(data[3]).toBe(0);
    expect(first.material.transparent).toBe(true);
    expect(second.material.map).toBe(map);
    expect(
      info.mock.calls.filter(([line]) => String(line).startsWith("TN_PARTICLES_SOFT_SPRITE:")),
    ).toHaveLength(1);
  });

  it("keeps the material exactly as given with softSprite: false", () => {
    const particles = spawner({ softSprite: false });
    expect(particles.material.map).toBeNull();
  });

  it("never replaces the game's own map, and leaves a material that decides its own colour alone", () => {
    const own = new Texture();
    const mapped = new SpriteNodeMaterial();
    mapped.map = own;
    expect(spawner({ material: mapped }).material.map).toBe(own);
    const coloured = new SpriteNodeMaterial();
    coloured.colorNode = vec4(1, 0.5, 0.2, 1);
    expect(spawner({ material: coloured }).material.map).toBeNull();
  });

  it("takes the sprite's size and hardness as named overrides", () => {
    const particles = spawner({ softSprite: { size: 16, hardness: 1 } });
    const map = particles.material.map as DataTexture;
    expect(map.image.width).toBe(16);
    expect((map.image.data as Uint8Array)[(8 * 16 + 8) * 4 + 3]).toBe(255);
    expect(() => spawner({ softSprite: { size: 0 } })).toThrow("softCircleDataTexture size");
  });
});

describe("GPUParticles3D before attachRenderer (PRD-973)", () => {
  it("draws nothing and warns once instead of throwing every frame, then queues bursts until attached", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const particles = spawner();
    for (let frame = 0; frame < 77; frame += 1) {
      expect(() => particles.process()).not.toThrow();
      expect(() => particles.emitParticle({ count: 2 })).not.toThrow();
    }
    const unattached = warn.mock.calls.filter(([line]) =>
      String(line).startsWith("TN_PARTICLES_UNATTACHED:"),
    );
    expect(unattached).toHaveLength(1);
    expect(particles.stats.spawned).toBe(0);
    expect(particles.dispatches).toBe(0);

    const dispatched: unknown[] = [];
    particles.attachRenderer(renderer(dispatched));
    // The queue holds at most `amount` (8) requests: the ring would have overwritten older ones.
    // Eight requests of 2 against `maxSpawnPerFrame` 8 land 8 particles this frame and clamp the rest.
    expect(particles.stats.spawned).toBe(8);
    expect(particles.stats.clamped).toBe(8);
    particles.process();
    expect(particles.dispatches).toBe(1);
  });

  it("flushes a queued burst with the request it was given", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const particles = spawner();
    particles.emitParticle({ count: 3, origin: { x: 1, y: 2, z: 3 } });
    const dispatched: unknown[] = [];
    particles.attachRenderer(renderer(dispatched));
    expect(particles.stats.spawned).toBe(3);
    // Reset, then the queued burst's stamp and spawn.
    expect(dispatched).toHaveLength(3);
  });

  it("keeps validating a request it queues, and keeps the post-release errors", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const particles = spawner();
    expect(() => particles.emitParticle({ count: -1 })).toThrow(
      "GPUParticles3D.emitParticle count must be a non-negative integer.",
    );
    particles.attachRenderer(renderer([]));
    particles.detach();
    expect(() => particles.emitParticle()).toThrow("GPUParticles3D cannot emit after release.");
    expect(() => particles.attachRenderer(renderer([]))).toThrow(
      "GPUParticles3D cannot be attached after release.",
    );
  });
});
