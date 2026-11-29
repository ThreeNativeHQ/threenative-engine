// A crawler circles its planetoid around a fixed axis. A spin knocks it out; touching it awake hurts.
import { Quaternion, Vector3 } from "three";
import type { IPlanetoid } from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { createCrawlerMesh } from "../render/planetoids.js";
import type { Hero } from "./Hero.js";

/** A touch closer than this hurts the player, metres: the kit's own number. */
export const CRAWLER_TOUCH = 0.9;
/** A spin reaches this far, metres: the kit's own number, a little past an arm's length. */
export const SPIN_REACH = 1.7;
/** A knocked-out crawler stays down this long before it wakes, seconds. */
const DOWN_TIME = 6;

export type CrawlerState = "walk" | "down";

const _spin = new Quaternion();
const _facing = new Vector3();

export class Crawler {
  readonly mesh = createCrawlerMesh();
  readonly #up = new Vector3();
  readonly #axis = new Vector3();
  state: CrawlerState = "walk";
  knockouts = 0;
  #downTime = 0;
  /** Radius of the walked circle, metres: angular speed is speed over it. */
  readonly #circle: number;

  constructor(
    readonly id: string,
    readonly planetoid: IPlanetoid,
    readonly centre: Vector3,
    up: readonly [number, number, number],
    axis: readonly [number, number, number],
    readonly speed: number,
  ) {
    this.#up.set(...up).normalize();
    this.#axis.set(...axis).normalize();
    // Turning the start point about the axis keeps its latitude: the walk is one fixed circle.
    this.#circle =
      planetoid.radius * Math.max(0.05, _facing.crossVectors(this.#axis, this.#up).length());
    this.#place();
  }

  get position(): Vector3 {
    return this.mesh.position;
  }

  #place(): void {
    this.mesh.position.copy(this.centre).addScaledVector(this.#up, this.planetoid.radius);
    _facing.crossVectors(this.#axis, this.#up).normalize();
    this.mesh.up.copy(this.#up);
    this.mesh.lookAt(_facing.add(this.mesh.position));
  }

  update(dt: number, hero: Hero): void {
    if (this.state === "down") {
      this.#downTime -= dt;
      this.mesh.scale.set(1, 0.35, 1);
      if (this.#downTime <= 0) {
        this.state = "walk";
        this.mesh.scale.set(1, 1, 1);
      }
      return;
    }
    _spin.setFromAxisAngle(this.#axis, (this.speed / this.#circle) * dt);
    this.#up.applyQuaternion(_spin).normalize();
    this.#place();
    const distance = hero.mesh.position.distanceTo(this.mesh.position);
    if (hero.spinning && distance <= SPIN_REACH) {
      this.state = "down";
      this.#downTime = DOWN_TIME;
      this.knockouts += 1;
      emitPlaytestEvent({ entity: this.id, name: "knocked-out" });
      return;
    }
    if (distance <= CRAWLER_TOUCH) hero.hurt(this.mesh.position);
  }
}
