import { GPUReadback, type ICtx, LeafFoliage3D, MeadowGrass3D, Scene } from "@threenative/core";
import {
  FOLIAGE_STYLES,
  MEADOW_STYLES,
  MeadowSurroundings,
  meadowFoliage,
  meadowGrass,
} from "@threenative/procedural-environment/meadow";
import { LinearSRGBColorSpace, type Object3D, type PerspectiveCamera, Vector4 } from "three";
import { cameraPosition, uniform } from "three/tsl";
import type { WebGPURenderer } from "three/webgpu";
import { PLANTS, layout } from "../layout.js";
import { createAir } from "../render/air.js";
import { createGround, startStand } from "../render/ground.js";
import { createSky } from "../render/sky.js";
import { type Kernel, terrain } from "../terrain.js";

export type MeadowState = Record<string, never>;

const EYE = 1.36;
const FIELD = { minX: -260, minZ: -260, maxX: 260, maxZ: 260 };
const query = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
const asked = (key: string, fallback: number): number => {
  const value = Number.parseFloat(query.get(key) ?? "");
  return Number.isFinite(value) ? value : fallback;
};

const named = <Style>(styles: Record<string, Style>, key: string): Style | undefined =>
  styles[query.get(key) ?? ""];
/** The entry after `key`, round again at the end. */
function after<Style>(styles: Record<string, Style>, key: string): [string, Style] {
  const all = Object.entries(styles);
  return all[(all.findIndex(([name]) => name === key) + 1) % all.length] as [string, Style];
}
/** Every number of a style the page's address names, such as `?height=0.6&flowers=3`. */
const tuned = (...keys: string[]): Record<string, number> =>
  Object.fromEntries(keys.filter((key) => query.has(key)).map((key) => [key, asked(key, 1)]));

/**
 * A walk through a meadow. `?x&z&yaw&pitch&eye&time` pins the reference page's view, `?style=savanna`
 * and `?season=autumn` pick a ready look, and `?height&flowers&variety&dryness&tall` tune the grass.
 * E walks through the grass styles and R through the seasons, live.
 * `?density&leaves&wind&sun&turn` set the grass density, leaf pixels, wind and sun angles in degrees.
 */
export class Meadow extends Scene<MeadowState> {
  static override readonly initialState: MeadowState = {};
  /** What the GPU drew, read back a few times a second for the playtest and for the curious. */
  readonly drawn = { blades: 0, heads: 0, leaves: 0, season: "summer", stems: 0, style: "meadow" };
  readonly #clock = uniform(new Vector4());
  readonly #still = query.has("time") ? asked("time", 0) : undefined;
  #x = asked("x", 0);
  #z = asked("z", 0);
  #yaw = asked("yaw", 0);
  #seconds = 0;
  #plants: Object3D[] = [];
  #cycle: (kind: "style" | "season") => void = () => {};

  override async load(ctx: ICtx<MeadowState>): Promise<void> {
    const models = await Promise.all(
      PLANTS.map((id) => ctx.assets.model<{ scene: Object3D }>(`plants/meadow-${id}.glb`)),
    );
    this.#plants = models.map(({ scene }) => scene);
  }

  override enter(ctx: ICtx<MeadowState>): void {
    // render/air.ts writes display values itself.
    (ctx.renderer.raw as WebGPURenderer).outputColorSpace = LinearSRGBColorSpace;
    const world = new MeadowSurroundings();
    world.wind.z *= asked("wind", 1);
    if (query.has("sun") || query.has("turn")) {
      const [up, turn] = [asked("sun", 40), asked("turn", 0)].map(
        (degrees) => degrees * (Math.PI / 180),
      ) as [number, number];
      world.sunDirection.set(
        Math.sin(turn) * Math.cos(up),
        Math.sin(up),
        -Math.cos(turn) * Math.cos(up),
      );
    }
    const air = createAir(world);
    const eye = cameraPosition as unknown as Kernel;
    const clock = (this.#clock as unknown as Kernel).x;
    const finish = (color: Kernel, at: Kernel): Kernel => air.finish(color, at, eye);
    const leaves = meadowFoliage({
      finish,
      plants: this.#plants,
      style: named(FOLIAGE_STYLES, "season"),
      surroundings: world,
    });
    const foliage = new LeafFoliage3D({
      look: leaves,
      placements: layout(),
      leafPixels: asked("leaves", 3.4),
      shade: { size: 256, x: 0, z: 0 },
    });
    const look = meadowGrass({
      surroundings: world,
      style: named(MEADOW_STYLES, "style"),
      tall: startStand,
      finish,
      shade: (xz) => foliage.groundShade(xz, 1),
    });
    look.set(tuned("height", "flowers", "variety", "dryness", "tall"));
    const grass = new MeadowGrass3D({ look, getHeight: terrain, bounds: FIELD });
    if (query.has("density")) grass.density = asked("density", 1) * grass.density;
    this.#cycle = (kind) => {
      if (kind === "style") {
        const [name, style] = after(MEADOW_STYLES, this.drawn.style);
        look.restyle(style);
        this.drawn.style = name;
      } else {
        const [name, style] = after(FOLIAGE_STYLES, this.drawn.season);
        leaves.restyle(style);
        this.drawn.season = name;
      }
    };
    this.drawn.style = query.get("style") ?? "meadow";
    this.drawn.season = query.get("season") ?? "summer";
    const counts = [grass, foliage].map(
      ({ drawArgs }) => new GPUReadback({ attribute: drawArgs, everyFrames: 20 }),
    ) as [GPUReadback, GPUReadback];
    ctx.beforeRender(() => {
      for (const count of counts) count.request(ctx.renderer);
      const [a, b] = counts.map(({ data }) =>
        data === undefined ? undefined : new Uint32Array(data.buffer),
      );
      // Five words a draw; the second is its instance count.
      const of = (args: Uint32Array | undefined, draw: number) => args?.[draw * 5 + 1] ?? 0;
      this.drawn.blades = of(a, 0) + of(a, 1) + of(a, 2);
      this.drawn.heads = of(a, 3);
      this.drawn.leaves = of(b, 0) + of(b, 1) + of(b, 2);
      this.drawn.stems = of(b, 3);
    });
    ctx.entities.add("meadow", this.drawn);
    if (this.#still !== undefined) grass.clock = foliage.clock = this.#still;
    ctx.add(foliage);
    ctx.add(grass);
    ctx.add(createGround(world, air, look.groundColor, (xz) => foliage.groundShade(xz)));
    ctx.add(createSky(world, air, clock));
    const camera = ctx.camera as PerspectiveCamera;
    camera.rotation.order = "YXZ";
    this.#look(camera);
  }

  override update(ctx: ICtx<MeadowState>, dt: number): void {
    this.#seconds += dt;
    this.#clock.value.x = this.#still ?? this.#seconds;
    if (ctx.input.justPressed("nextStyle")) this.#cycle("style");
    if (ctx.input.justPressed("nextSeason")) this.#cycle("season");
    const on = (name: string): number => (ctx.input.pressed(name) ? 1 : 0);
    const speed = (on("run") ? 7 : 2.4) * dt;
    const ahead = (on("forward") - on("back")) * speed;
    this.#yaw += (on("right") - on("left")) * dt;
    this.#x += Math.sin(this.#yaw) * ahead;
    this.#z -= Math.cos(this.#yaw) * ahead;
    this.#look(ctx.camera as PerspectiveCamera);
  }

  #look(camera: PerspectiveCamera): void {
    camera.position.set(this.#x, terrain(this.#x, this.#z) + asked("eye", EYE), this.#z);
    camera.rotation.set(asked("pitch", -0.075), -this.#yaw, 0);
  }
}
