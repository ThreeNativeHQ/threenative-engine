import type { IGroundSnapRequest } from "@threenative/core";
import { MathUtils, Vector3 } from "three";
import { UNIT } from "../level.js";
import { dress, followerMaterial } from "../render/props.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";

/** The clips `assets/mannequin-combat.glb` ships, by the state this file plays them under. */
const CLIPS = {
  idle: "Idle_Loop",
  walk: "Walk_Loop",
  run: "Sprint_Loop",
  airborne: "Jump_Loop",
  land: "Jump_Land",
  carry: "Crouch_Fwd_Loop",
  strain: "Crouch_Idle_Loop",
  attack: "Punch_Jab",
  hit: "Hit_Chest",
  death: "Death01",
} as const;

/**
 * Every state a follower is in, in one place:
 * - `dormant`: not on the field yet (a sprout the base has not grown).
 * - `idle`: standing free, waiting for the whistle; scans for a job close by.
 * - `follow`: in the squad, running to its slot in the formation.
 * - `toHand`: picked for a throw, running to the leader's hand.
 * - `held`: in the leader's hand.
 * - `thrown`: flying the throw arc.
 * - `carry`: holding a load.
 * - `attack`: clinging to the predator, striking.
 * - `knocked`: shaken off or landed hard; gets up after a moment.
 * - `eaten`: swallowed. Gone for good.
 * - `stranded`: left out in the field at sunset. Gone for good.
 */
export type FollowerState =
  | "dormant"
  | "idle"
  | "follow"
  | "toHand"
  | "held"
  | "thrown"
  | "carry"
  | "attack"
  | "knocked"
  | "eaten"
  | "stranded";

/** Body radius on the floor. Reference: pikmin `piki-speed-by-stage` (include/PikiMgr.h:81), 8 units. */
export const FOLLOWER_RADIUS = 8 * UNIT;
/** The figure is a third of the leader: a 0.6 m mannequin, the combat rig at 1/3 scale. */
const FIGURE_SCALE = 1 / 3;
/** Walk 84 and basic-stage run 162.5 units/s (include/PikiMgr.h:48-49). */
export const FOLLOWER_WALK = 84 * UNIT;
export const FOLLOWER_RUN = 162.5 * UNIT;
/** Followers ease to their target velocity faster than the leader (include/CreatureProp.h:23), seconds. */
const ACCELERATION_TIME = 0.1;
/**
 * Slot seeking. Reference: pikmin `follower-slot-seeking` (src/plugPikiKando/aiCrowd.cpp:395-397):
 * full speed to the slot, braking inside 15 units, settled inside 7.
 */
const BRAKE_ZONE = 15 * UNIT;
export const SETTLE_RADIUS = 7 * UNIT;
/** Gravity every body shares (include/AIConstant.h:26), 550 units/s². */
export const GRAVITY = 550 * UNIT;
/** How long a shaken-off follower lies before it gets up, seconds. */
const KNOCK_TIME = 0.8;

export class Follower extends Fighter {
  state: FollowerState = "dormant";
  /** Index of the slot in the formation, or -1 out of the squad. */
  slot = -1;
  /** Where this follower is running to this tick: a slot, the hand, a carry point. */
  readonly target = new Vector3();
  /** Seconds since the slot first lay farther than the lost distance; 0 when close. */
  lostTimer = 0;
  /** Horizontal distance to the slot, metres (squad members only). */
  slotDistance = 0;
  /** In flight: the velocity of the throw arc. */
  readonly air = new Vector3();
  /** The load it holds, the predator it clings to, by id; "" for none. */
  job = "";
  /** Seconds to the next strike on the predator, or to getting up when knocked. */
  timer = 0;
  /** Seconds a run to the hand has lasted (it gives up after 3). */
  handTime = 0;
  readonly velocity = new Vector3();
  /** Arrived at its target and standing; cleared when the target moves out of the brake zone. */
  settled = false;
  /** Ticks this body was posed, the frozen pose after the day included. */
  posed = 0;

  constructor(
    ctx: GameCtx,
    model: IMannequin,
    readonly id: string,
  ) {
    super(ctx, model, CLIPS, { halfExtent: 0, scale: FIGURE_SCALE });
    dress(this.character.root, followerMaterial);
    this.mesh.visible = false;
  }

  /** On the field and able to act: not dormant, swallowed or stranded. */
  get alive(): boolean {
    return this.state !== "dormant" && this.state !== "eaten" && this.state !== "stranded";
  }

  get inSquad(): boolean {
    return this.state === "follow" || this.state === "toHand" || this.state === "held";
  }

  /** Bring a follower onto the field, idle, at a point. */
  spawn(x: number, z: number): void {
    this.state = "idle";
    this.mesh.visible = true;
    this.mesh.position.set(x, 0, z);
    this.velocity.set(0, 0, 0);
    this.slot = -1;
    this.job = "";
  }

  /** Leave the squad or a job and stand on the field at the same X/Z. */
  free(): void {
    this.state = "idle";
    this.mesh.position.y = 0;
    this.slot = -1;
    this.job = "";
    this.lostTimer = 0;
  }

  /**
   * Run toward `target` at up to `topSpeed`: full speed outside the brake zone, then a speed that
   * falls with the distance so it arrives without overshooting. Returns the distance left.
   */
  seek(dt: number, topSpeed: number): number {
    const dx = this.target.x - this.mesh.position.x;
    const dz = this.target.z - this.mesh.position.z;
    const distance = Math.hypot(dx, dz);
    // Settled stays settled until the target leaves the brake zone, so a crowd jostling at its
    // slots stands still instead of walking in place.
    if (distance <= SETTLE_RADIUS) this.settled = true;
    else if (distance >= BRAKE_ZONE) this.settled = false;
    let speed = this.settled ? 0 : topSpeed;
    if (!this.settled && distance < BRAKE_ZONE) speed = topSpeed * (distance / BRAKE_ZONE);
    const ease = Math.min(1, dt / ACCELERATION_TIME);
    const wantX = distance > 1e-6 ? (dx / distance) * speed : 0;
    const wantZ = distance > 1e-6 ? (dz / distance) * speed : 0;
    this.velocity.x += (wantX - this.velocity.x) * ease;
    this.velocity.z += (wantZ - this.velocity.z) * ease;
    this.mesh.position.x += this.velocity.x * dt;
    this.mesh.position.z += this.velocity.z * dt;
    return distance;
  }

  /** Stop where it stands (easing out), for idle, carry and attack. */
  halt(dt: number): void {
    const ease = Math.min(1, dt / ACCELERATION_TIME);
    this.velocity.x -= this.velocity.x * ease;
    this.velocity.z -= this.velocity.z * ease;
    this.mesh.position.x += this.velocity.x * dt;
    this.mesh.position.z += this.velocity.z * dt;
  }

  /** Released from the hand on a solved arc. */
  launch(from: Vector3, velocity: Vector3): void {
    this.state = "thrown";
    this.slot = -1;
    this.mesh.position.copy(from);
    this.air.copy(velocity);
    this.play("airborne", { fade: 0.05 });
  }

  /** One step of flight. Returns true on the tick it lands. */
  fly(dt: number): boolean {
    this.air.y -= GRAVITY * dt;
    this.mesh.position.addScaledVector(this.air, dt);
    this.figure.rotation.y = Math.atan2(this.air.x, this.air.z);
    if (this.mesh.position.y > 0) return false;
    this.mesh.position.y = 0;
    this.velocity.set(0, 0, 0);
    return true;
  }

  /** Thrown off the predator: a short hop away, then down for a moment. */
  knock(awayX: number, awayZ: number): void {
    this.state = "knocked";
    this.job = "";
    this.timer = KNOCK_TIME;
    this.mesh.position.x += awayX;
    this.mesh.position.z += awayZ;
    this.mesh.position.y = 0;
    this.play("hit", { fade: 0.04, hold: KNOCK_TIME });
  }

  /** Swallowed or left behind: the death clip, then the figure leaves the field. */
  remove(state: "eaten" | "stranded"): void {
    this.state = state;
    this.slot = -1;
    this.job = "";
    this.play("death", { fade: 0.05, hold: Number.POSITIVE_INFINITY });
  }

  /**
   * Pick the clip from the state and what the body is really doing, then advance the rig. A body
   * that owes grounding joins `grounded`; the caller hands the whole crowd to `GroundSnap.applyAll`.
   */
  animate(dt: number, loadMoving: boolean, grounded: IGroundSnapRequest[]): void {
    if (this.state === "dormant") return;
    this.posed += 1;
    if (this.state === "eaten" || this.state === "stranded") {
      this.character.update(dt);
      return;
    }
    const planar = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.state === "held" || this.state === "thrown") {
      this.walkAction = "airborne";
      this.idleAction = "airborne";
    } else if (this.state === "carry") {
      this.walkAction = "carry";
      this.idleAction = loadMoving ? "carry" : "strain";
    } else {
      this.walkAction = planar > FOLLOWER_WALK * 0.75 ? "run" : "walk";
      this.idleAction = "idle";
    }
    const heading = planar > 0.05 ? Math.atan2(this.velocity.x, this.velocity.z) : undefined;
    this.animateRig(
      dt,
      this.state === "carry" || this.state === "attack" ? undefined : heading,
      loadMoving ? 1 : planar,
    );
    if (this.state !== "thrown" && this.state !== "held" && this.state !== "attack")
      grounded.push(this.conventions.grounding(0, dt));
  }

  /** Face a point on the floor (a load it carries, the predator it hits). */
  face(x: number, z: number): void {
    this.figure.rotation.y = Math.atan2(x - this.mesh.position.x, z - this.mesh.position.z);
  }

  debug(): Record<string, unknown> {
    return {
      action: this.action,
      animation: this.animation,
      clip: this.character.current ?? "",
      elevation: Math.round(this.mesh.position.y * 100) / 100,
      height: Math.round(this.height * 100) / 100,
      job: this.job,
      lostTimer: Math.round(this.lostTimer * 100) / 100,
      posed: this.posed,
      position: this.mesh.position.toArray().map((value) => Math.round(value * 100) / 100),
      slot: this.slot,
      slotDistance: Math.round(this.slotDistance * 100) / 100,
      state: this.state,
      yaw: Math.round(MathUtils.euclideanModulo(this.figure.rotation.y, Math.PI * 2) * 1000) / 1000,
    };
  }
}
