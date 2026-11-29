// A body that lives on tiles: it stands on one, and a step slides it to the next while the rig runs
// its stride. The game decides the tile; this class only draws the move, so a turn can wait for it.
import { MathUtils, Vector3 } from "three";
import { type ITile, TILE, tileToWorld } from "../level.js";
import { Fighter, type GameCtx, type IFighterOptions, type IMannequin } from "./Fighter.js";

/** From the capsule centre down to the soles: the mannequin stands 1.8 m. */
export const FEET = 0.9;

export abstract class Actor extends Fighter {
  tile: ITile = { x: 0, y: 0 };
  #from = new Vector3();
  #to = new Vector3();
  #seconds = 0;
  #elapsed = 0;

  protected constructor(
    ctx: GameCtx,
    model: IMannequin,
    clips: Readonly<Record<string, string>>,
    options: Partial<IFighterOptions> = {},
  ) {
    super(ctx, model, clips, { halfExtent: FEET, ...options });
  }

  /** True while a step is still sliding. */
  get moving(): boolean {
    return this.#elapsed < this.#seconds;
  }

  /** Stand on a tile at once, with no slide. */
  place(tile: ITile): void {
    const at = tileToWorld(tile);
    this.tile = tile;
    this.#seconds = this.#elapsed = 0;
    this.mesh.position.set(at.x, FEET, at.z);
  }

  /** Face a neighbouring tile, or the world direction between two tiles. */
  faceToward(tile: ITile): void {
    const from = tileToWorld(this.tile);
    const to = tileToWorld(tile);
    this.figure.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
  }

  /** Slide to a neighbouring tile over `seconds`. */
  stepTo(tile: ITile, seconds: number): void {
    this.faceToward(tile);
    const at = tileToWorld(tile);
    this.#from.copy(this.mesh.position);
    this.#to.set(at.x, FEET, at.z);
    this.tile = tile;
    this.#seconds = seconds;
    this.#elapsed = 0;
  }

  /** Advance the slide and the rig. Ground speed is what the slide really covers, so feet match it. */
  tick(dt: number): void {
    let speed = 0;
    if (this.moving) {
      this.#elapsed = Math.min(this.#seconds, this.#elapsed + dt);
      const t = this.#seconds === 0 ? 1 : this.#elapsed / this.#seconds;
      this.mesh.position.lerpVectors(this.#from, this.#to, MathUtils.clamp(t, 0, 1));
      speed = TILE / this.#seconds;
    }
    this.animateRig(dt, undefined, speed);
  }

  /** Keep a downed body's rig advancing, so the death clip plays out. */
  tickStill(dt: number): void {
    this.animateStill(dt);
  }

  dispose(): void {
    this.character.dispose();
    this.mesh.removeFromParent();
  }
}
