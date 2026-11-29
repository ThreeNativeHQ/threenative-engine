import type { Group } from "three";
import { BASE, type ICargoSpec, UNIT } from "../level.js";
import { attachCarryPips, createCargo, showCarryCount } from "../render/props.js";
import { pushOutOfRocks } from "../systems/field.js";
import type { GameCtx } from "./Fighter.js";
import { FOLLOWER_RADIUS, FOLLOWER_RUN } from "./Follower.js";

/**
 * Carry speed. Reference: pikmin `carry-speed-by-weight` (src/plugPikiKando/aiTransport.cpp:825-826):
 * the top speed is 0.7 of the basic run speed and the slowest crew moves at half of that.
 */
const CARRY_TOP = 0.7 * FOLLOWER_RUN;
const CARRY_FLOOR = 0.5 * CARRY_TOP;
/** Delivered when within 10 units of the goal (src/plugPikiKando/aiTransport.cpp:786). */
const DELIVERY_RADIUS = 10 * UNIT;

export type CargoState = "resting" | "moving" | "delivered";

/** A load on the field: it moves home only while at least `min` followers hold it. */
export class Cargo {
  readonly root: Group;
  state: CargoState = "resting";
  /** The followers that claimed a place on the rim, by id, holding or still walking to it. */
  readonly crew: string[] = [];
  /** How many of the crew hold it right now; the squad counts them every tick. */
  holders = 0;
  /** Metres moved since it was last lifted; the playtests read it. */
  travelled = 0;

  /** `root` is a mesh already in the scene (the beaten predator); omitted, a crate is built. */
  constructor(
    ctx: GameCtx,
    readonly spec: ICargoSpec,
    root?: Group,
  ) {
    this.root = root ?? createCargo(spec.radius);
    attachCarryPips(this.root, spec.min, spec.radius);
    if (root === undefined) {
      this.root.position.set(spec.x, 0, spec.z);
      ctx.add(this.root);
    }
  }

  get id(): string {
    return this.spec.id;
  }

  get open(): boolean {
    return this.state !== "delivered" && this.crew.length < this.spec.max;
  }

  /** Where carrier number `index` stands: evenly round the rim, just outside it. */
  carryPoint(index: number, out: { x: number; z: number }): void {
    const angle = (index / this.spec.max) * Math.PI * 2;
    const reach = this.spec.radius + FOLLOWER_RADIUS;
    out.x = this.root.position.x + Math.sin(angle) * reach;
    out.z = this.root.position.z + Math.cos(angle) * reach;
  }

  /**
   * Speed from the crew: weight above the minimum, over the maximum, across the speed span.
   * Every follower here weighs 1 (one growth stage). Fewer than `min` and it does not move.
   */
  get speed(): number {
    const weight = this.holders;
    if (weight < this.spec.min) return 0;
    return ((weight + 1 - this.spec.min) / this.spec.max) * (CARRY_TOP - CARRY_FLOOR) + CARRY_FLOOR;
  }

  /** Move toward the base. Returns true on the tick the load is delivered. */
  update(dt: number): boolean {
    if (this.state === "delivered") return false;
    showCarryCount(this.root, this.holders, this.spec.min);
    const speed = this.speed;
    if (speed === 0) {
      this.state = "resting";
      return false;
    }
    this.state = "moving";
    const dx = BASE.x - this.root.position.x;
    const dz = BASE.z - this.root.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= DELIVERY_RADIUS) {
      this.state = "delivered";
      this.crew.length = 0;
      this.holders = 0;
      this.root.visible = false;
      return true;
    }
    // Written straight into the position, as the card does: no acceleration and no overshoot.
    const step = Math.min(distance, speed * dt);
    const beforeX = this.root.position.x;
    const beforeZ = this.root.position.z;
    this.root.position.x += (dx / distance) * step;
    this.root.position.z += (dz / distance) * step;
    pushOutOfRocks(this.root.position, this.spec.radius);
    this.travelled += Math.hypot(this.root.position.x - beforeX, this.root.position.z - beforeZ);
    return false;
  }

  debug(): Record<string, unknown> {
    return {
      carriers: this.holders,
      crew: this.crew.length,
      min: this.spec.min,
      position: [round(this.root.position.x), round(this.root.position.z)],
      speed: round(this.speed),
      state: this.state,
      travelled: round(this.travelled),
    };
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
