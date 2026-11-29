import { MathUtils, Vector3 } from "three";
import { NEST, UNIT } from "../level.js";
import { type IPredatorMesh, createPredator, posePredator } from "../render/props.js";
import { pushOutOfRocks } from "../systems/field.js";
import type { GameCtx } from "./Fighter.js";
import { FOLLOWER_RADIUS, type Follower } from "./Follower.js";

/**
 * The ground predator. Reference: pikmin `ground-enemy-territory`
 * (src/plugPikiNakata/taichappy.cpp:115-131) and `ground-enemy-swallow-and-shake`
 * (src/plugPikiNakata/taichappy.cpp:106-128).
 */
const LIFE = 100;
const RUN_SPEED = 50 * UNIT;
const TURN_SPEED = 1.8;
export const SIGHT = 95 * UNIT;
/** Strike when a target is this close to the mouth and inside the angle. */
const ATTACK_RANGE = 18 * UNIT;
const ATTACK_ANGLE = MathUtils.degToRad(40);
/** Swallow what is this close to the mouth at the bite frame, up to the swallow count. */
const MOUTH_RANGE = 10 * UNIT;
const SWALLOW_COUNT = 1;
/** Clinging hits before a shake-off: 1 for one or two clingers, 2 for three or more. */
const shakeThreshold = (clingers: number): number => (clingers >= 3 ? 2 : 1);
/** How far a shake throws a clinger off the body, metres (upper-body knockback 60). */
const SHAKE_KNOCKBACK = 60 * UNIT;
/** Body radius: the mouth sits on the front of it. Sized by this kit, not the card. */
export const BODY_RADIUS = 0.8;
/** The strike is a wind-up to the bite frame, then a recovery. Timed by this kit, seconds. */
const BITE_WINDUP = 0.45;
const BITE_RECOVER = 0.6;
const SHAKE_TIME = 0.6;

export type PredatorState = "idle" | "chase" | "return" | "bite" | "shake" | "down";

export class Predator {
  readonly mesh: IPredatorMesh;
  state: PredatorState = "idle";
  health = LIFE;
  yaw = 0;
  /** Followers swallowed so far. */
  eaten = 0;
  shakes = 0;
  #hits = 0;
  #timer = 0;
  #bitten = false;
  #target: Follower | undefined;
  readonly #mouth = new Vector3();

  constructor(ctx: GameCtx) {
    this.mesh = createPredator(BODY_RADIUS);
    this.mesh.root.position.set(NEST.x, 0, NEST.z);
    this.yaw = Math.PI;
    ctx.add(this.mesh.root);
  }

  get position(): Vector3 {
    return this.mesh.root.position;
  }

  get alive(): boolean {
    return this.state !== "down";
  }

  /** The point a clinger holds on to, `angle` round the body. */
  clingPoint(angle: number, out: Vector3): Vector3 {
    return out.set(
      this.position.x + Math.sin(angle) * BODY_RADIUS * 0.9,
      BODY_RADIUS * 0.9,
      this.position.z + Math.cos(angle) * BODY_RADIUS * 0.9,
    );
  }

  /** A clinger's strike landed. Returns true when it should shake everyone off. */
  hit(damage: number, clingers: number): boolean {
    if (!this.alive || this.state === "shake") return false;
    this.health = Math.max(0, this.health - damage);
    if (this.health === 0) {
      this.state = "down";
      posePredator(this.mesh, "down", 1);
      return false;
    }
    this.#hits += 1;
    if (this.#hits < shakeThreshold(clingers)) return false;
    this.#hits = 0;
    this.shakes += 1;
    this.state = "shake";
    this.#timer = SHAKE_TIME;
    return true;
  }

  /** The direction and distance a shake throws a clinger at `x, z`. */
  knockback(x: number, z: number): { x: number; z: number } {
    const dx = x - this.position.x;
    const dz = z - this.position.z;
    const length = Math.hypot(dx, dz) || 1;
    const reach = BODY_RADIUS + SHAKE_KNOCKBACK;
    return { x: (dx / length) * reach - dx, z: (dz / length) * reach - dz };
  }

  /**
   * One tick of the state machine. `prey` is every follower on the field; it returns the followers
   * swallowed this tick (the scene removes them) and flings clingers on the bite frame.
   */
  update(dt: number, prey: readonly Follower[], fling: () => void): Follower[] {
    const swallowed: Follower[] = [];
    if (this.state === "down") return swallowed;
    const at = this.position;
    const fromNest = Math.hypot(at.x - NEST.x, at.z - NEST.z);
    this.#mouthPoint();

    if (this.state === "shake") {
      this.#timer -= dt;
      if (this.#timer <= 0) this.state = "chase";
    } else if (this.state === "bite") {
      this.#timer += dt;
      // The wind-up lunges forward by the gap between the strike range and the mouth's reach, so
      // a target that triggered the strike is in the mouth at the bite frame (sized by this kit).
      if (!this.#bitten) {
        const lunge = ((ATTACK_RANGE - MOUTH_RANGE) / BITE_WINDUP) * dt;
        this.position.x += Math.sin(this.yaw) * lunge;
        this.position.z += Math.cos(this.yaw) * lunge;
        this.#mouthPoint();
      }
      if (!this.#bitten && this.#timer >= BITE_WINDUP) {
        // The bite frame: fling everyone on the upper body, then swallow what the mouth reaches.
        this.#bitten = true;
        fling();
        for (const follower of prey) {
          if (swallowed.length >= SWALLOW_COUNT) break;
          if (!edible(follower)) continue;
          const reach = Math.hypot(
            follower.mesh.position.x - this.#mouth.x,
            follower.mesh.position.z - this.#mouth.z,
          );
          if (reach <= MOUTH_RANGE + FOLLOWER_RADIUS) swallowed.push(follower);
        }
        this.eaten += swallowed.length;
      }
      if (this.#timer >= BITE_WINDUP + BITE_RECOVER) this.state = "chase";
    } else if (this.state === "return") {
      this.#walkToward(NEST.x, NEST.z, dt);
      if (fromNest <= NEST.safety) this.state = "idle";
    } else {
      // Idle or chasing: hunt the nearest follower on the ground in sight.
      const target = this.#nearest(prey);
      this.#target = target;
      if (target === undefined) {
        if (this.state === "chase") this.state = "return";
      } else if (fromNest > NEST.danger) this.state = "return";
      else {
        this.state = "chase";
        const tx = target.mesh.position.x;
        const tz = target.mesh.position.z;
        const toMouth = Math.hypot(tx - this.#mouth.x, tz - this.#mouth.z);
        const bearing = Math.abs(angleTo(this.yaw, Math.atan2(tx - at.x, tz - at.z)));
        if (toMouth <= ATTACK_RANGE + FOLLOWER_RADIUS && bearing <= ATTACK_ANGLE) {
          this.state = "bite";
          this.#timer = 0;
          this.#bitten = false;
        } else this.#walkToward(tx, tz, dt);
      }
    }
    const amount =
      this.state === "bite"
        ? Math.min(1, this.#timer / BITE_WINDUP)
        : this.state === "shake"
          ? this.#timer / SHAKE_TIME
          : 0;
    posePredator(this.mesh, this.state, amount);
    this.mesh.root.rotation.y = this.yaw;
    return swallowed;
  }

  #mouthPoint(): void {
    this.#mouth.set(
      this.position.x + Math.sin(this.yaw) * BODY_RADIUS,
      0.4,
      this.position.z + Math.cos(this.yaw) * BODY_RADIUS,
    );
  }

  #nearest(prey: readonly Follower[]): Follower | undefined {
    let best: Follower | undefined;
    let bestDistance = SIGHT + BODY_RADIUS;
    for (const follower of prey) {
      if (!edible(follower)) continue;
      const distance = Math.hypot(
        follower.mesh.position.x - this.position.x,
        follower.mesh.position.z - this.position.z,
      );
      if (distance < bestDistance) {
        best = follower;
        bestDistance = distance;
      }
    }
    return best;
  }

  #walkToward(x: number, z: number, dt: number): void {
    const want = Math.atan2(x - this.position.x, z - this.position.z);
    const turn = angleTo(this.yaw, want);
    this.yaw += MathUtils.clamp(turn, -TURN_SPEED * dt, TURN_SPEED * dt);
    this.position.x += Math.sin(this.yaw) * RUN_SPEED * dt;
    this.position.z += Math.cos(this.yaw) * RUN_SPEED * dt;
    pushOutOfRocks(this.position, BODY_RADIUS);
  }

  debug(): Record<string, unknown> {
    return {
      eaten: this.eaten,
      health: this.health,
      position: [Math.round(this.position.x * 100) / 100, Math.round(this.position.z * 100) / 100],
      shakes: this.shakes,
      state: this.state,
      target: this.#target?.id ?? "",
    };
  }
}

/** On the ground and catchable: a held or flying follower is out of reach, a clinger is on its back. */
function edible(follower: Follower): boolean {
  return (
    follower.state === "idle" ||
    follower.state === "follow" ||
    follower.state === "toHand" ||
    follower.state === "carry" ||
    follower.state === "knocked" ||
    (follower.state === "attack" && follower.mesh.position.y <= 0)
  );
}

function angleTo(from: number, to: number): number {
  return MathUtils.euclideanModulo(to - from + Math.PI, Math.PI * 2) - Math.PI;
}
