import { type ICtx, LeafFoliage3D, MeadowGrass3D, Scene } from "@threenative/core";
import {
  MeadowSurroundings,
  meadowFoliage,
  meadowGrass,
} from "@threenative/procedural-environment/meadow";
import { type Object3D, type PerspectiveCamera, Vector4 } from "three";
import { cameraPosition, uniform } from "three/tsl";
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

/** A walk through a meadow; `?x&z&yaw&pitch&eye&time` pins the reference page's view. */
export class Meadow extends Scene<MeadowState> {
  static override readonly initialState: MeadowState = {};
  readonly #clock = uniform(new Vector4());
  readonly #still = query.has("time") ? asked("time", 0) : undefined;
  #x = asked("x", 0);
  #z = asked("z", 0);
  #yaw = asked("yaw", 0);
  #seconds = 0;
  #plants: Object3D[] = [];

  override async load(ctx: ICtx<MeadowState>): Promise<void> {
    const models = await Promise.all(
      PLANTS.map((id) => ctx.assets.model<{ scene: Object3D }>(`plants/meadow-${id}.glb`)),
    );
    this.#plants = models.map(({ scene }) => scene);
  }

  override enter(ctx: ICtx<MeadowState>): void {
    const world = new MeadowSurroundings();
    const air = createAir(world);
    const eye = cameraPosition as unknown as Kernel;
    const clock = (this.#clock as unknown as Kernel).x;
    const finish = (color: Kernel, at: Kernel): Kernel => air.finish(color, at, eye);
    const foliage = new LeafFoliage3D({
      look: meadowFoliage({ finish, plants: this.#plants, surroundings: world }),
      placements: layout(),
      shade: { size: 256, x: 0, z: 0 },
    });
    const grass = new MeadowGrass3D({
      look: meadowGrass({
        surroundings: world,
        tall: startStand,
        finish,
        shade: (xz) => foliage.groundShade(xz, 1),
      }),
      getHeight: terrain,
      bounds: FIELD,
    });
    if (this.#still !== undefined) grass.clock = foliage.clock = this.#still;
    ctx.add(foliage);
    ctx.add(grass);
    ctx.add(createGround(world, air, (xz) => foliage.groundShade(xz)));
    ctx.add(createSky(world, air, clock));
    const camera = ctx.camera as PerspectiveCamera;
    camera.rotation.order = "YXZ";
    this.#look(camera);
  }

  override update(ctx: ICtx<MeadowState>, dt: number): void {
    this.#seconds += dt;
    this.#clock.value.x = this.#still ?? this.#seconds;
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
