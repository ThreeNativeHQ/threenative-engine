// The prowler: the hostile that walks the world at night. It spawns away from the player, closes
// on foot, strikes in reach, staggers when punched and goes down after a few hits.
//
// No reference card grounds a night spawn rule, a hostile's health or its strike (the cards for
// luanti and minetest-game cover the engine and the base game, which ship no monsters), so every
// number here is `kit tuning`, named once and listed in the evidence as a shortfall. The night
// itself is grounded: the spawn runs only while `isNight` of `systems/clock.ts` holds.
import type { Vector3 } from "three";
import { dress, prowlerMaterial } from "../render/props.js";
import type { IBody, VoxelWorld } from "../world/voxels.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";
import { FEET, HEIGHT, WIDTH } from "./Player.js";

const CLIPS = {
  idle: "Idle_Loop",
  walk: "Jog_Fwd_Loop",
  strike: "Punch_Jab",
  hit: "Hit_Head",
  death: "Death01",
} as const;

export type ProwlerState = "chase" | "strike" | "recover" | "staggered" | "down";

/** Kit tuning: speed under the player's 4 m/s so a run outpaces it. */
const SPEED = 2.8;
const JUMP_SPEED = 7;
const GRAVITY = 19.6;
/** It notices the player within this range, in metres. */
const SIGHT = 18;
const STRIKE_RANGE = 1.3;
const STRIKE_HOLD = 0.7;
const STRIKE_CONTACT = 0.35;
const RECOVER = 0.8;
const STAGGER = 0.3;
/** Hit points, in the hand's 1 hit point punches. */
export const PROWLER_HEALTH = 5;
/** Hit points a landed strike takes. */
export const PROWLER_DAMAGE = 2;

export class Prowler extends Fighter {
  state: ProwlerState = "chase";
  health = PROWLER_HEALTH;
  /** Strikes that connected. */
  landed = 0;
  /** Seconds since it went down; the scene removes it after a moment. */
  downTimer = 0;
  readonly body: IBody = { height: HEIGHT, vx: 0, vy: 0, vz: 0, width: WIDTH, x: 0, y: 0, z: 0 };
  #timer = 0;
  #struck = false;

  constructor(ctx: GameCtx, model: IMannequin, at: Vector3) {
    super(ctx, model, CLIPS, { halfExtent: FEET });
    dress(this.character.root, prowlerMaterial);
    this.body.x = at.x;
    this.body.y = at.y;
    this.body.z = at.z;
    this.#sync();
  }

  get down(): boolean {
    return this.state === "down";
  }

  update(
    dt: number,
    world: VoxelWorld,
    target: { readonly x: number; readonly y: number; readonly z: number; readonly dead: boolean },
    strike: (damage: number) => void,
  ): void {
    const body = this.body;
    if (this.state === "down") {
      this.downTimer += dt;
      body.vx = body.vz = 0;
    }
    body.vy = Math.max(-30, body.vy - GRAVITY * dt);
    const dx = target.x - body.x;
    const dz = target.z - body.z;
    const distance = Math.hypot(dx, dz);
    const sameLevel = Math.abs(target.y - body.y) < 1.5;
    let heading: number | undefined;
    body.vx = body.vz = 0;
    this.#timer += dt;
    switch (this.state) {
      case "down":
        break;
      case "strike":
        if (!this.#struck && this.#timer >= STRIKE_CONTACT) {
          this.#struck = true;
          if (distance <= STRIKE_RANGE + 0.4 && !target.dead && sameLevel) {
            this.landed += 1;
            strike(PROWLER_DAMAGE);
          }
        }
        if (this.#timer >= STRIKE_HOLD) this.#enter("recover");
        break;
      case "recover":
      case "staggered":
        if (this.#timer >= (this.state === "recover" ? RECOVER : STAGGER)) this.#enter("chase");
        break;
      default:
        if (!target.dead && distance < SIGHT) {
          heading = Math.atan2(dx, dz);
          if (distance <= STRIKE_RANGE && sameLevel) {
            this.figure.rotation.y = heading;
            this.#enter("strike");
            this.play("strike", { fade: 0.06, hold: STRIKE_HOLD, fit: true });
          } else if (distance > 0) {
            body.vx = (dx / distance) * SPEED;
            body.vz = (dz / distance) * SPEED;
          }
        }
    }
    const before = { x: body.x, z: body.z };
    const wanted = Math.hypot(body.vx, body.vz);
    const grounded = world.move(body, dt).grounded;
    // Blocked by a block it wanted to cross: hop it, as the player does.
    if (
      grounded &&
      wanted > 0 &&
      Math.hypot(body.x - before.x, body.z - before.z) < wanted * dt * 0.3
    )
      body.vy = JUMP_SPEED;
    this.#sync();
    this.walkAction = "walk";
    if (this.state === "down") this.animateStill(dt);
    else this.animateRig(dt, heading, Math.hypot(body.vx, body.vz));
  }

  #enter(state: ProwlerState): void {
    this.state = state;
    this.#timer = 0;
    this.#struck = false;
  }

  /** A punch landed. Returns true when it put the prowler down. */
  takeHit(damage: number): boolean {
    if (this.state === "down") return false;
    this.health = Math.max(0, this.health - damage);
    if (this.health === 0) {
      this.#enter("down");
      this.play("death", { fade: 0.06, hold: Number.POSITIVE_INFINITY });
      return true;
    }
    this.#enter("staggered");
    this.play("hit", { fade: 0.04, hold: STAGGER });
    return false;
  }

  /** Dawn: it falls without a hit counted against the player. */
  dawn(): void {
    if (this.state === "down") return;
    this.#enter("down");
    this.play("death", { fade: 0.06, hold: Number.POSITIVE_INFINITY });
  }

  #sync(): void {
    this.mesh.position.set(this.body.x, this.body.y + FEET, this.body.z);
  }

  debug(): Record<string, unknown> {
    return {
      action: this.action,
      animation: this.animation,
      clip: this.character.current ?? "",
      health: this.health,
      landed: this.landed,
      position: this.mesh.position.toArray(),
      state: this.state,
    };
  }

  dispose(): void {
    this.mesh.removeFromParent();
  }
}
