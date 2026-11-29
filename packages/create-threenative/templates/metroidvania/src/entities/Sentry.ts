// The sentry: the one enemy type, so health matters. It walks its stretch of the west hall, closes
// on a player who comes near on its floor, and strikes. Two of the player's swings put it down.
import { MathUtils, Vector3 } from "three";
import { UNITS_PER_METRE } from "../render/camera.js";
import { dress, sentryMaterial } from "../render/props.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";
import { FEET } from "./Player.js";

const CLIPS = {
  idle: "Idle_Loop",
  walk: "Walk_Loop",
  chase: "Jog_Fwd_Loop",
  strike: "Punch_Jab",
  hit: "Hit_Head",
  death: "Death01",
} as const;

export type SentryState = "patrol" | "chase" | "strike" | "recover" | "staggered" | "down";

/** Patrol and chase speeds: the slow and middle gait cycles' root travel, 16 and 35 units per 33 ms. */
const PATROL_SPEED = (16 * 30) / UNITS_PER_METRE;
const CHASE_SPEED = (35 * 30) / UNITS_PER_METRE;
/** It notices a player this close on its own floor. */
const AGGRO = 6;
/** It stops to strike at this range, and the strike reaches this far. */
const STRIKE_RANGE = 1.2;
const STRIKE_REACH = 1.6;
/**
 * A strike or a swing lands inside an 85 degree half-angle of the striker's facing.
 * Reference: legacy-of-kain-soul-reaver `engagement-cone`, 967 of 4096 per turn
 * (src/Game/RAZIEL/SENSES.c:83).
 */
export const ENGAGE_HALF_ANGLE = (967 / 4096) * Math.PI * 2;
const STRIKE_HOLD = 0.7;
const STRIKE_CONTACT = 0.35;
const RECOVER = 0.8;
const STAGGER = 0.35;
const HITS_TO_DOWN = 2;
/** It never leaves the hall: x and z bounds of its floor. */
const BOUNDS = { minX: -29, maxX: -7, minZ: -2.4, maxZ: 2.4 } as const;

export interface ISentryTarget {
  readonly position: Vector3;
  readonly feetY: number;
  readonly dead: boolean;
  readonly takeHit: (power: number) => boolean;
}

const _to = new Vector3();
const _facing = new Vector3();

export class Sentry extends Fighter {
  state: SentryState = "patrol";
  hits = 0;
  /** Strikes that connected with the player. */
  landed = 0;
  #timer = 0;
  #struck = false;
  #direction = 1;
  readonly #patrol: { readonly from: number; readonly to: number; readonly z: number };

  constructor(
    ctx: GameCtx,
    model: IMannequin,
    patrol: { readonly from: number; readonly to: number; readonly z: number },
  ) {
    super(ctx, model, CLIPS, { halfExtent: FEET, facing: Math.PI / 2 });
    dress(this.character.root, sentryMaterial);
    this.#patrol = patrol;
    this.reset();
  }

  /** Back on its patrol, unhurt: a respawn at a save point brings it back. */
  reset(): void {
    this.state = "patrol";
    this.hits = 0;
    this.#timer = 0;
    this.#direction = 1;
    this.mesh.position.set(this.#patrol.from, FEET, this.#patrol.z);
    this.figure.rotation.y = Math.PI / 2;
    this.play("idle", { fade: 0 });
  }

  get down(): boolean {
    return this.state === "down";
  }

  /** True when `point` is in reach and inside the engagement cone of this body's facing. */
  inCone(point: Vector3, reach: number): boolean {
    _to.subVectors(point, this.mesh.position).setY(0);
    const distance = _to.length();
    if (distance > reach) return false;
    if (distance < 0.05) return true;
    this.facingVector(_facing);
    return _to.angleTo(_facing) <= ENGAGE_HALF_ANGLE;
  }

  update(dt: number, target: ISentryTarget): void {
    if (this.state === "down") {
      this.animateStill(dt);
      return;
    }
    this.#timer += dt;
    _to.subVectors(target.position, this.mesh.position).setY(0);
    const distance = _to.length();
    const onFloor = !target.dead && Math.abs(target.feetY) < 0.5;
    let speed = 0;
    let heading: number | undefined;
    switch (this.state) {
      case "strike":
        if (!this.#struck && this.#timer >= STRIKE_CONTACT) {
          this.#struck = true;
          if (this.inCone(target.position, STRIKE_REACH) && target.takeHit(4096)) this.landed += 1;
        }
        if (this.#timer >= STRIKE_HOLD) this.#enter("recover");
        break;
      case "recover":
      case "staggered":
        if (this.#timer >= (this.state === "recover" ? RECOVER : STAGGER)) this.#enter("patrol");
        break;
      default: {
        if (onFloor && distance < AGGRO && target.position.x < BOUNDS.maxX + 2) {
          this.state = "chase";
          heading = Math.atan2(_to.x, _to.z);
          if (distance <= STRIKE_RANGE) {
            this.figure.rotation.y = heading;
            this.#enter("strike");
            this.play("strike", { fade: 0.06, hold: STRIKE_HOLD, fit: true });
            break;
          }
          speed = CHASE_SPEED;
        } else {
          this.state = "patrol";
          const goal = this.#direction > 0 ? this.#patrol.to : this.#patrol.from;
          if (Math.abs(goal - this.mesh.position.x) < 0.2) this.#direction *= -1;
          _to.set(goal - this.mesh.position.x, 0, this.#patrol.z - this.mesh.position.z);
          heading = Math.atan2(_to.x, _to.z);
          speed = PATROL_SPEED;
        }
        _to.normalize().multiplyScalar(speed * dt);
        this.mesh.position.x = MathUtils.clamp(
          this.mesh.position.x + _to.x,
          BOUNDS.minX,
          BOUNDS.maxX,
        );
        this.mesh.position.z = MathUtils.clamp(
          this.mesh.position.z + _to.z,
          BOUNDS.minZ,
          BOUNDS.maxZ,
        );
      }
    }
    this.walkAction = this.state === "chase" ? "chase" : "walk";
    this.animateRig(dt, heading, speed);
  }

  #enter(state: SentryState): void {
    this.state = state;
    this.#timer = 0;
    this.#struck = false;
  }

  /** A swing landed. The second one puts it down for good (until the player respawns). */
  takeHit(): void {
    if (this.state === "down") return;
    this.hits += 1;
    if (this.hits >= HITS_TO_DOWN) {
      this.#enter("down");
      this.play("death", { fade: 0.06, hold: Number.POSITIVE_INFINITY });
      return;
    }
    this.#enter("staggered");
    this.play("hit", { fade: 0.04, hold: STAGGER });
  }

  debug(): Record<string, unknown> {
    return {
      action: this.action,
      animation: this.animation,
      clip: this.character.current ?? "",
      hits: this.hits,
      landed: this.landed,
      position: this.mesh.position.toArray(),
      state: this.state,
    };
  }

  dispose(): void {
    this.mesh.removeFromParent();
  }
}
