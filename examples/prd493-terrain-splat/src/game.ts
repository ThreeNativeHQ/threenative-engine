import { type ICtx, Scene, defineGame, fetchAsset } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import {
  Heightfield,
  type IWorldPackage,
  ShallowWaterField,
  WorldCells,
  heightSamplerFromHeightmap,
  loadTerrainSplat,
} from "@threenative/core/world";
import { CollisionShape3D, FluidForce3D, RigidBody3D, rapier } from "@threenative/physics";
import { Color, DirectionalLight, Object3D, type PerspectiveCamera } from "three";
import { FLOOD_POSE, crateMesh, floodSurface } from "./render/flood-water.js";
import { heightBlend } from "./render/heightBlend.js";
import {
  CLOSE_POSE,
  SKY_COLOR,
  addDaylight,
  frameTerrain,
  orbitPose,
} from "./render/terrain-look.js";

const BUDGETS = { bytes: 8_000_000, instances: 2_000, residentCells: 9 };

/**
 * Sixteen terrain layers, each with an albedo, a normal and an ORM map, over one streamed
 * heightfield. Every map is an uncompressed JPEG — the shape that used to bind one sampler per map,
 * 48 textures against WebGPU's 16 sampled textures a stage. Same-size layers now stack into one
 * array texture per set, and the material reports what it costs in `userData.TN_TERRAIN_SPLAT`, so
 * this scene publishes those numbers and the playtest scenario asserts them: a regression to one
 * sampler per map fails the run instead of merely looking wrong.
 */
class TerrainSplatScene extends Scene {
  static override initialState = { heightBlend: -1, layers: -1, samplers: -1, stacked: -1 };

  /** The streamed terrain; the flood scene waits on it before it lets the water go. */
  protected world: WorldCells | undefined;
  #surface: Awaited<ReturnType<typeof loadTerrainSplat>> | undefined;
  #sun = new DirectionalLight();
  #elapsed = 0;
  #heightBlend = true;
  #close = false;

  override async load(ctx: ICtx): Promise<void> {
    // The renderer is what stacks the uncompressed layers: one GPU copy per layer into one array
    // texture per set, so the surface samples four textures instead of forty-eight.
    // `?heightBlend=off` is the identity seam: the plain mask mix the layers had before, for a
    // side-by-side capture and the cost comparison.
    const query = globalThis.location?.search ?? "";
    this.#heightBlend = !query.includes("heightBlend=off");
    this.#close = query.includes("pose=close");
    this.#surface = await loadTerrainSplat({
      assets: ctx.assets,
      layerWeight: this.#heightBlend ? heightBlend : undefined,
      renderer: ctx.renderer,
      url: "world/world.json",
    });
    this.world = await WorldCells.load({
      assets: ctx.assets,
      budgets: BUDGETS,
      follow: ctx.camera,
      ring: 2,
      surface: this.#surface,
      terrain: { tileResolution: 65 },
      url: "world/world.json",
    });
  }

  override enter(ctx: ICtx): void {
    const world = this.world;
    if (world === undefined) throw new Error("TerrainSplat.enter ran before load() resolved.");
    ctx.add(world);
    ctx.scene.background = new Color(SKY_COLOR);
    addDaylight(ctx.scene, this.#sun);
    if (this.#close) this.#sun.position.copy(CLOSE_POSE.sun);
    frameTerrain(ctx.camera as PerspectiveCamera);
    ctx.entities.add("splat", {
      debug: () => ({
        ...this.#costs(),
        heightBlend: this.#heightBlend ? 1 : 0,
        orbitSeconds: Number(this.#elapsed.toFixed(2)),
        residentCells: world.stats().residentCells,
      }),
      dispose: () => world.dispose(),
      object: world,
    });
  }

  override update(ctx: ICtx, dt: number): void {
    this.#elapsed += dt;
    const pose = this.#close ? CLOSE_POSE : orbitPose(this.#elapsed);
    ctx.camera.position.copy(pose.position);
    ctx.camera.lookAt(pose.target);
  }

  /** The marker's own numbers, so the runner asserts the cost rather than a screenshot's opinion. */
  #costs(): { layers: number; samplers: number; stacked: number } {
    const marker = String(this.#surface?.userData.TN_TERRAIN_SPLAT ?? "");
    const number = (key: string): number => {
      const found = new RegExp(`${key}=(\\d+)`, "u").exec(marker);
      return found === null ? -1 : Number(found[1]);
    };
    return { layers: number("layers"), samplers: number("samplers"), stacked: number("stacked") };
  }
}

/** Water held on the hill's west flank, released at once: 1500 m³ over a 9 m disc at (10, 1). */
const RESERVOIR = { x: 10, z: 1, radius: 9, volume: 1500 } as const;

/**
 * PRD-948's dam break, on this example's terrain: the reservoir pours down the flank into the pit
 * at (-25, 1) and carries a 400 kg crate with it. `ShallowWaterField` moves the water over the
 * same heightmap the tiles draw, `FluidForce3D` lets it carry the crate and the crate push back,
 * and a heightfield collider keeps the crate on the ground where the water thins out.
 */
class FloodScene extends TerrainSplatScene {
  #water: ShallowWaterField | undefined;
  #ground: Heightfield | undefined;
  #crate = crateMesh();
  #force: FluidForce3D | undefined;
  #surface: ReturnType<typeof floodSurface> | undefined;
  #seconds = 0;
  #shown = false;

  override async load(ctx: ICtx): Promise<void> {
    await super.load(ctx);
    const manifest = (await (
      await fetchAsset(ctx.assets, "world/world.json")
    ).json()) as IWorldPackage;
    const terrain = manifest.terrain;
    const bytes = await (await fetchAsset(ctx.assets, "world/terrain/heightmap.u16")).arrayBuffer();
    const sample = heightSamplerFromHeightmap(terrain, manifest.extent, new Uint16Array(bytes));
    const { sizeX, sizeZ, minX, minZ } = manifest.extent;
    this.#ground = Heightfield.fromSampler({
      columns: terrain.columns,
      depth: sizeZ,
      origin: { x: minX + sizeX / 2, z: minZ + sizeZ / 2 },
      rows: terrain.rows,
      sampleHeight: sample,
      width: sizeX,
    });
    this.#water = new ShallowWaterField({ ground: this.#ground, resolution: 96, size: sizeX });
  }

  override enter(ctx: ICtx): void {
    super.enter(ctx);
    const ground = this.#ground;
    const water = this.#water;
    if (ground === undefined || water === undefined)
      throw new Error("Flood.enter ran before load.");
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
    this.#surface = floodSurface(water);
    this.#surface.mesh.visible = false;
    this.#crate.visible = false;
    ctx.add(this.#surface.mesh);
    this.#crate.position.set(
      RESERVOIR.x,
      water.sample(RESERVOIR.x, RESERVOIR.z)?.height ?? 0,
      RESERVOIR.z,
    );
    ctx.add(this.#crate);
    const body = new RigidBody3D({
      mass: 400,
      object: this.#crate,
      physics: ctx.physics,
      shape: CollisionShape3D.box(1, 1, 1),
    });
    const corners = [-0.5, 0.5].flatMap((x) =>
      [-0.5, 0.5].flatMap((y) =>
        [-0.5, 0.5].map((z) => ({ position: [x, y, z] as const, volume: 0.125 })),
      ),
    );
    this.#force = new FluidForce3D({ body, fluid: water, hullPoints: corners, pointSpacing: 1 });
    let valleyFloor = Number.POSITIVE_INFINITY;
    for (const height of ground.toColliderHeights()) valleyFloor = Math.min(valleyFloor, height);
    ctx.entities.add("flood", {
      debug: () => ({
        crateGround: Number(
          ground.heightAt(this.#crate.position.x, this.#crate.position.z).toFixed(3),
        ),
        crateX: Number(this.#crate.position.x.toFixed(2)),
        crateY: Number(this.#crate.position.y.toFixed(2)),
        seconds: Number(this.#seconds.toFixed(2)),
        submerged: Number((this.#force?.submergedFraction ?? 0).toFixed(2)),
        shown: this.#shown ? 1 : 0,
        valleyFloor: Number(valleyFloor.toFixed(3)),
        volume: Number(water.volume().toFixed(1)),
      }),
      object: this.#crate,
    });
    const camera = ctx.camera as PerspectiveCamera;
    camera.position.set(...FLOOD_POSE.position);
    camera.lookAt(...FLOOD_POSE.target);
  }

  override update(ctx: ICtx, dt: number): void {
    // The water runs from the first step; only its look waits for the ground in view, because a
    // sheet over tiles that have not streamed in yet shows the dry cells hidden under them.
    if (!this.#shown) {
      const ready = this.world?.terrainReadinessInView(ctx.camera);
      if (ready !== undefined && ready.loaded >= ready.required) {
        this.#shown = true;
        if (this.#surface !== undefined) this.#surface.mesh.visible = true;
        this.#crate.visible = true;
      }
    }
    this.#seconds += dt;
    this.#water?.advance(dt);
    this.#surface?.update();
  }
}

/** The game with the flood scene as its start, or the splat orbit; the scenes are the same. */
export function terrainGame(flood: boolean) {
  return defineGame({
    plugins: flood ? [playtest(), rapier()] : [playtest()],
    renderer: { preferWebGPU: true },
    scenes: { flood: FloodScene, terrainSplat: TerrainSplatScene },
    start: flood ? "flood" : "terrainSplat",
    step: 1 / 60,
  });
}

// `?scene=flood` picks the dam break on the web. The native player has no query string, so its
// bundle enters through `src/flood-game.ts` instead.
export default terrainGame(
  new URLSearchParams(globalThis.location?.search ?? "").get("scene") === "flood",
);
