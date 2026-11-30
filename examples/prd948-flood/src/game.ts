import { type ICtx, Scene, defineGame, fetchAsset } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import {
  Heightfield,
  ShallowWaterField,
  heightSamplerFromHeightmap,
} from "@threenative/core/world";
import { CollisionShape3D, FluidForce3D, RigidBody3D, rapier } from "@threenative/physics";
import { Color, Fog, Object3D, type PerspectiveCamera } from "three";
import {
  POSE,
  SKY,
  crateMesh,
  desertLight,
  floodSurface,
  groundSkirt,
  sandstoneGround,
} from "./render/flood-look.js";

/**
 * The canyon the terrain MCP cooked (`terrain_generate`, desertMesa with a canyon, 128 m, seed
 * 97). Only its heightmap ships; the numbers below are its world.json's extent and terrain rows.
 */
const EXTENT = { minX: -64, minZ: -64, sizeX: 128, sizeZ: 128 };
const TERRAIN = {
  columns: 257,
  heightMax: -25.962427139282227,
  heightMin: -32.974021911621094,
  heightmap: "heightmap.u16",
  rows: 257,
  spacing: 0.5,
};
/** The reservoir on the north-west mesa, released at once: 1200 m³ over an 8 m disc. */
const RESERVOIR = { x: -48, z: -46, radius: 8, volume: 1200 } as const;
/** The crate floats at the reservoir's east rim, where the flood leaves the mesa. */
const CRATE_START = { x: -42, z: -42 } as const;
const CRATE = { size: 2, mass: 3200 } as const;

/**
 * A berm along the square's border: low ground rises to 3 m over the last 12 m, so the flood pools
 * inside the canyon instead of standing against the solver's wall at the edge of the world.
 */
function rim(x: number, z: number): number {
  const edge = Math.min(
    x - EXTENT.minX,
    EXTENT.minX + EXTENT.sizeX - x,
    z - EXTENT.minZ,
    EXTENT.minZ + EXTENT.sizeZ - z,
  );
  const t = Math.min(1, Math.max(0, 1 - edge / 12));
  return 3 * t * t * (3 - 2 * t);
}

/**
 * PRD-948's dam break: the reservoir pours off the mesa into the canyon and carries a crate down
 * with it. `ShallowWaterField` moves the water over the heightfield the ground is drawn from,
 * `FluidForce3D` lets it carry the crate and the crate push back, and a heightfield collider keeps
 * the crate on the ground where the water thins out.
 */
class FloodScene extends Scene {
  static override initialState = {};
  #ground: Heightfield | undefined;
  #seconds = 0;
  #water: ShallowWaterField | undefined;
  #surface: ReturnType<typeof floodSurface> | undefined;

  override async load(ctx: ICtx): Promise<void> {
    const bytes = await (await fetchAsset(ctx.assets, TERRAIN.heightmap)).arrayBuffer();
    const raw = heightSamplerFromHeightmap(TERRAIN, EXTENT, new Uint16Array(bytes));
    // The canyon floor sits at y = 0.
    this.#ground = Heightfield.fromSampler({
      columns: TERRAIN.columns,
      depth: EXTENT.sizeZ,
      origin: { x: EXTENT.minX + EXTENT.sizeX / 2, z: EXTENT.minZ + EXTENT.sizeZ / 2 },
      rows: TERRAIN.rows,
      sampleHeight: (x, z) => Math.max(raw(x, z) - TERRAIN.heightMin, rim(x, z)),
      width: EXTENT.sizeX,
    });
    this.#water = new ShallowWaterField({
      ground: this.#ground,
      resolution: 160,
      size: EXTENT.sizeX,
    });
  }

  override enter(ctx: ICtx): void {
    const ground = this.#ground;
    const water = this.#water;
    if (ground === undefined || water === undefined)
      throw new Error("Flood.enter ran before load.");
    ctx.scene.background = new Color(SKY);
    ctx.scene.fog = new Fog(SKY, 110, 240);
    desertLight(
      ctx.scene,
      ctx.renderer.raw as unknown as { shadowMap: { enabled: boolean; type: number } },
    );
    ctx.add(sandstoneGround(ground));
    ctx.add(groundSkirt(ground, 512));
    const anchor = new Object3D();
    anchor.position.set(ground.origin.x, 0, ground.origin.z);
    ctx.add(anchor);
    new RigidBody3D({
      object: anchor,
      physics: ctx.physics,
      shape: CollisionShape3D.heightfield(ground.rows, ground.columns, ground.toColliderHeights(), {
        x: ground.width,
        y: 1,
        z: ground.depth,
      }),
      type: "fixed",
    });
    water.source(RESERVOIR.x, RESERVOIR.z, RESERVOIR.radius, RESERVOIR.volume);
    const surface = floodSurface(water, ground);
    this.#surface = surface;
    ctx.add(surface.mesh);
    const crate = crateMesh(CRATE.size);
    const start = water.sample(CRATE_START.x, CRATE_START.z)?.height ?? 0;
    crate.position.set(CRATE_START.x, start, CRATE_START.z);
    ctx.add(crate);
    const body = new RigidBody3D({
      mass: CRATE.mass,
      object: crate,
      physics: ctx.physics,
      shape: CollisionShape3D.box(CRATE.size, CRATE.size, CRATE.size),
    });
    const half = CRATE.size / 2;
    const corners = [-half, half].flatMap((x) =>
      [-half, half].flatMap((y) =>
        [-half, half].map((z) => ({ position: [x, y, z] as const, volume: CRATE.size ** 3 / 8 })),
      ),
    );
    const force = new FluidForce3D({ body, fluid: water, hullPoints: corners, pointSpacing: 1 });
    const startGround = ground.heightAt(CRATE_START.x, CRATE_START.z);
    ctx.entities.add("flood", {
      debug: () => ({
        crateDrop: Number(
          (startGround - ground.heightAt(crate.position.x, crate.position.z)).toFixed(3),
        ),
        crateX: Number(crate.position.x.toFixed(2)),
        crateY: Number(crate.position.y.toFixed(2)),
        crateZ: Number(crate.position.z.toFixed(2)),
        seconds: Number(this.#seconds.toFixed(2)),
        submerged: Number(force.submergedFraction.toFixed(2)),
        shown: surface.mesh.visible && crate.visible ? 1 : 0,
        volume: Number(water.volume().toFixed(1)),
      }),
      object: crate,
    });
    const camera = ctx.camera as PerspectiveCamera;
    camera.position.set(...POSE.position);
    camera.lookAt(...POSE.target);
  }

  override update(_ctx: ICtx, dt: number): void {
    this.#seconds += dt;
    this.#water?.advance(dt);
    this.#surface?.update();
  }
}

export default defineGame({
  plugins: [playtest(), rapier()],
  renderer: { preferWebGPU: true },
  scenes: { flood: FloodScene },
  start: "flood",
  step: 1 / 60,
});
