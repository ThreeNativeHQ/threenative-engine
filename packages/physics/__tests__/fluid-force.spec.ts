import * as RAPIER from "@dimforge/rapier3d-compat";
import type { ICtx } from "@threenative/core";
import { BoxGeometry, Mesh } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { FluidParticles3D } from "../../core/src/fluid-particles.js";
import { SpectralOcean } from "../../core/src/ocean/spectral.js";
import { ShallowWaterField } from "../../core/src/shallow-water-field.js";

import "../src/index.js";
import { CollisionShape3D } from "../src/CollisionShape3D.js";
import { RigidBody3D } from "../src/RigidBody3D.js";
import { FluidForce3D } from "../src/fluid-force.js";
import { type IPhysicsContext, rapier } from "../src/plugin.js";

type PhysicsCtx = ICtx<Record<string, unknown>, IPhysicsContext>;

beforeAll(async () => {
  await RAPIER.init();
});

async function setup(gravity = -9.81) {
  const plugin = rapier({ gravity: { x: 0, y: gravity, z: 0 } });
  const ctx = { physics: undefined } as unknown as PhysicsCtx;
  await plugin.setup?.(ctx);
  return { ctx, plugin };
}

/** A 1 m crate's eight corners, each standing for an eighth of its volume. */
const corners = [-0.5, 0.5].flatMap((x) =>
  [-0.5, 0.5].flatMap((y) =>
    [-0.5, 0.5].map((z) => ({ position: [x, y, z] as const, volume: 0.125 })),
  ),
);

function crate(ctx: PhysicsCtx, x: number, y: number, mass: number) {
  const mesh = new Mesh(new BoxGeometry(1, 1, 1));
  mesh.position.set(x, y, 0);
  const body = new RigidBody3D({
    mass,
    object: mesh,
    physics: ctx.physics,
    shape: CollisionShape3D.box(1, 1, 1),
  });
  return { body, mesh };
}

describe("FluidForce3D", () => {
  it("carries a crate in a ShallowWaterField current up to the current's speed within 5 s", async () => {
    const { ctx, plugin } = await setup();
    // A 64 m channel a metre deep, fed along its -x edge and drained along its +x edge.
    const water = new ShallowWaterField({
      ground: { heightAt: () => 0 },
      resolution: 64,
      size: 64,
    });
    water.source(0, 0, 64, 64 * 64);
    const rate = 32; // m³/s through a 64 m wide, 1 m deep section: about 0.5 m/s.
    const feed = (dt: number) => {
      for (let z = -31.5; z < 32; z += 1) {
        water.source(-31.5, z, 0.5, (rate * dt) / 64);
        water.drain(31.5, z, 0.5, (rate * dt) / 64);
      }
    };
    for (let step = 0; step < 60 * 40; step++) {
      feed(1 / 60);
      water.advance(1 / 60);
    }
    const settled = water.currentAt(-10, 0);
    expect(settled?.x).toBeGreaterThan(0.3);

    // 500 kg in a 1 m³ hull floats half submerged.
    const { body, mesh } = crate(ctx, -10, 0.5, 500);
    const coupling = new FluidForce3D({ body, fluid: water, hullPoints: corners, pointSpacing: 1 });
    for (let step = 0; step < 60 * 5; step++) {
      feed(1 / 60);
      water.advance(1 / 60);
      plugin.update?.(ctx, 1 / 60);
    }
    const current = water.currentAt(mesh.position.x, mesh.position.z);
    expect(current).toBeDefined();
    const speed = body.linearVelocity.x;
    expect(Math.abs(speed - (current?.x ?? 0)) / (current?.x ?? 1)).toBeLessThan(0.1);
    expect(coupling.submergedFraction).toBeGreaterThan(0.3);
    expect(coupling.submergedFraction).toBeLessThan(0.7);
    // The crate took its volume into the water with it: occupancy sits where it floats now.
    const total = water.occupied.reduce((sum, value) => sum + value, 0) * water.dx * water.dx;
    expect(total).toBeCloseTo(coupling.submergedFraction, 1);
    coupling.dispose();
    expect(water.occupied.reduce((sum, value) => sum + value, 0)).toBeCloseTo(0, 4);
  });

  it("proves FluidParticles3D colliders do not push a body, and FluidForce3D does", async () => {
    // Zero gravity: anything that moves the body is a force from the water.
    const { ctx, plugin } = await setup(0);
    const water = new FluidParticles3D({
      capacity: 1,
      bounds: { min: [-2, 0, -2], max: [2, 2, 2] },
      voxelSize: 1,
      readbackEvery: 1,
    });
    const [columns, , rows] = water.volumeSize;
    const surface = new Float32Array(16 + columns * rows).fill(1.5, 16);
    const gpu = {
      compute: () => undefined,
      readback: async () => surface.slice().buffer,
    } as unknown as Parameters<FluidParticles3D["process"]>[0];
    const { body, mesh } = crate(ctx, 0, 1, 500);
    for (let step = 0; step < 60; step++) {
      water.setColliders([{ kind: "sphere", center: [0, mesh.position.y, 0], radius: 0.5 }]);
      water.process(gpu);
      await Promise.resolve();
      plugin.update?.(ctx, 1 / 60);
    }
    // Disproven: the collider set is one way. Particles move around it; nothing reaches the body.
    expect(water.sample(0, 0).height).toBe(1.5);
    expect(body.linearVelocity.y).toBe(0);
    expect(mesh.position.y).toBe(1);

    // The same force reaches it through FluidForce3D. With the crate's top corners at the 1.5 m
    // surface, its hull counts three quarters submerged: 750 kg of water lifts 500 kg.
    const coupling = new FluidForce3D({ body, fluid: water, hullPoints: corners, pointSpacing: 1 });
    expect(coupling.displaces).toBe(false);
    plugin.update?.(ctx, 1 / 60);
    expect(coupling.submergedFraction).toBe(0.75);
    expect(body.linearVelocity.y).toBeGreaterThan(0.1);
    coupling.dispose();
    water.detach();
  });

  it("gives no lift to a crate on the dry floor of a FluidParticles3D volume", async () => {
    const { ctx, plugin } = await setup(0);
    const water = new FluidParticles3D({
      capacity: 1,
      bounds: { min: [-2, 0, -2], max: [2, 2, 2] },
      voxelSize: 1,
      readbackEvery: 1,
    });
    // Nothing has landed yet: the volume holds no water, and the crate rests on its floor.
    expect(water.sample(0, 0).depth).toBe(0);
    expect(water.sample(9, 9).depth).toBe(0);
    const { body } = crate(ctx, 0, 0.5, 500);
    const coupling = new FluidForce3D({ body, fluid: water, hullPoints: corners, pointSpacing: 1 });
    plugin.update?.(ctx, 1 / 60);
    expect(coupling.submergedFraction).toBe(0);
    expect(body.linearVelocity.y).toBe(0);
    coupling.dispose();
    water.detach();
  });

  it("gives no lift to a crate resting on the dry bank beside a pool", async () => {
    const { ctx, plugin } = await setup(0);
    // A 0.5 m pool on x < 0 against a 1 m bank; the crate's near corners stand 0.25 m onto the bank.
    const water = new ShallowWaterField({
      ground: { heightAt: (x: number) => (x < 0 ? 0 : 1) },
      resolution: 16,
      size: 16,
    });
    for (let k = 0; k < water.depth.length; k++) if (k % 16 < 8) water.depth[k] = 0.5;
    const { body } = crate(ctx, 0.75, 1.5, 500);
    const coupling = new FluidForce3D({ body, fluid: water, hullPoints: corners, pointSpacing: 1 });
    plugin.update?.(ctx, 1 / 60);
    expect(coupling.submergedFraction).toBe(0);
    expect(body.linearVelocity.y).toBe(0);
    coupling.dispose();
  });

  it("fails closed on a missing fluid, empty hull or negative drag", async () => {
    const { ctx } = await setup();
    const { body } = crate(ctx, 0, 0, 1);
    const fluid = { sample: () => ({ height: 0 }) };
    expect(() => new FluidForce3D({ body, fluid, hullPoints: [] })).toThrow(
      "FluidForce3D.hullPoints",
    );
    expect(() => new FluidForce3D({ body, fluid: {} as never, hullPoints: corners })).toThrow(
      "FluidForce3D.fluid",
    );
    expect(() => new FluidForce3D({ body, fluid, hullPoints: corners, drag: -1 })).toThrow(
      "FluidForce3D.drag",
    );
    expect(() => new FluidForce3D({ body, fluid, hullPoints: corners, displace: true })).toThrow(
      "FluidForce3D.displace",
    );
  });
});

it("floats a moving crate on the ocean and leaves a decaying wake only when enabled", async () => {
  const { ctx, plugin } = await setup();
  const { body, mesh } = crate(ctx, -3, 1.8, 500);
  body.linearVelocity = { x: 4, y: -2, z: 0 };
  const sea = new SpectralOcean({
    cascades: [{ patchSize: 64 }],
    amplitude: 0.0001,
    directionality: 2,
    gravity: 9.81,
    seed: 1,
    smallWaveCutoff: 0.4,
    windDirection: 0,
    windSpeed: 8,
    choppiness: 1,
    readbackEveryFrames: 3,
    resolution: 32,
    readbackResolution: 16,
    physics: { enabled: true, simulationRadius: 12 },
  });
  const fluid = sea.physics;
  if (!fluid) throw new Error("Missing ocean physics");
  fluid.surface = () => 0;
  const force = new FluidForce3D({ body, fluid, hullPoints: corners, drag: 3 });
  let peak = 0;
  for (let i = 1; i <= 360; i++) {
    plugin.update?.(ctx, 1 / 60);
    sea.advance(i / 60);
    peak = Math.max(peak, fluid.ripples.energy());
  }
  expect(peak).toBeGreaterThan(0);
  expect(Math.max(...fluid.ripples.foam)).toBeGreaterThan(0);
  expect(Math.abs(body.linearVelocity.x)).toBeLessThan(0.3);
  expect(Math.abs(mesh.position.y)).toBeLessThan(0.15);
  expect(force.submergedFraction).toBeCloseTo(0.5, 1);
  force.dispose();
  const residual = fluid.ripples.energy();
  for (let i = 361; i <= 540; i++) sea.advance(i / 60);
  expect(fluid.ripples.energy()).toBeLessThan(residual);
  sea.detach();
  expect(fluid.sample(0, 0)).toBeUndefined();
  plugin.dispose?.(ctx);
});

it.each([
  { buoyancy: false, dragEnabled: true },
  { buoyancy: true, dragEnabled: false },
])("switches lift and drag independently %o", async (flags) => {
  const { ctx, plugin } = await setup(0);
  const { body } = crate(ctx, 0, -1, 500);
  body.linearVelocity = { x: 3, y: 0, z: 0 };
  const force = new FluidForce3D({
    body,
    fluid: { ...flags, sample: () => ({ height: 0 }) },
    hullPoints: corners,
  });
  plugin.update?.(ctx, 1 / 60);
  expect(body.linearVelocity.y > 0).toBe(flags.buoyancy);
  expect(body.linearVelocity.x < 3).toBe(flags.dragEnabled);
  force.dispose();
  plugin.dispose?.(ctx);
});
