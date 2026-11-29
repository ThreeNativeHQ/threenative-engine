import { attachToBone } from "@threenative/core";
import { CharacterBody3D, CollisionShape3D } from "@threenative/physics";
import { MathUtils, Object3D, Vector2, Vector3 } from "three";
import { UNIT } from "../level.js";
import { dress, leaderMaterial } from "../render/props.js";
import type { ITouchInput } from "../render/touch-controls.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";

/** The clips `assets/mannequin-combat.glb` ships, by the action this file plays them under. */
const CLIPS = {
  idle: "Idle_Loop",
  run: "Jog_Fwd_Loop",
  whistle: "Spell_Simple_Idle_Loop",
  throw: "Spell_Simple_Shoot",
} as const;

export const WORLD_LAYER = 1;
export const LEADER_LAYER = 2;
const HALF_HEIGHT = 0.6;
export const LEADER_RADIUS = 0.3;

/** Reference: pikmin `captain-run-speed-and-easing` (include/NaviMgr.h:31), 210 units/s. */
export const RUN_SPEED = 210 * UNIT;
/** First-order lag toward the stick velocity (src/plugPikiKando/navi.cpp:307), seconds. */
const ACCELERATION_TIME = 0.2;
/**
 * The cursor is an offset from the leader that the stick pushes at a constant speed, clamped to a
 * disc it slides round. Reference: pikmin `aim-cursor-steering` (include/NaviMgr.h:74-76):
 * 200 units/s, between 50 and 300 units out.
 */
const CURSOR_SPEED = 200 * UNIT;
export const CURSOR_MAX = 300 * UNIT;
const CURSOR_MIN = 50 * UNIT;
/** A neutral stick this long turns the leader toward the cursor (include/NaviMgr.h:69), seconds. */
const NEUTRAL_AIM_TIME = 2;
/** Share of the angle gap closed per 30 Hz update in aim mode (src/plugPikiKando/navi.cpp:1805). */
const AIM_BLEND = 0.2;

/**
 * The whistle is a circle at the cursor that grows while the button is held, then fires and stays
 * live for a beat, recruiting every update. Reference: pikmin `whistle-call-radius`
 * (include/NaviMgr.h:26-29): 5 to 100 units over 0.2 s, live 0.15 s after it fires.
 */
export const WHISTLE_MIN = 5 * UNIT;
export const WHISTLE_MAX = 100 * UNIT;
const WHISTLE_GROW = 0.2;
const WHISTLE_HOLD = 0.15;

/** "off", growing while held, or "calling": fired and recruiting. */
export type WhistlePhase = "off" | "growing" | "calling";

export class Leader extends Fighter {
  readonly body: CharacterBody3D;
  /** The cursor, as an offset on the floor from the leader. Throws and whistles land here. */
  readonly cursorOffset = new Vector2(0, -3);
  readonly cursor = new Vector3();
  whistle: WhistlePhase = "off";
  whistleRadius = 0;
  whistles = 0;
  #whistleTime = 0;
  #neutral = 0;
  readonly #velocity = new Vector2();
  readonly #move = new Vector2();

  constructor(ctx: GameCtx, model: IMannequin, spawn: Vector3) {
    super(ctx, model, CLIPS, { halfExtent: HALF_HEIGHT + LEADER_RADIUS });
    dress(this.character.root, leaderMaterial);
    // Unique contact markers let the playtest sample this rig among the identical follower rigs.
    for (const side of ["l", "r"]) {
      const contact = new Object3D();
      contact.name = `leader-ball-${side}`;
      attachToBone(this.character.root, `ball_${side}`, contact);
    }
    this.mesh.position.copy(spawn);
    this.body = new CharacterBody3D({
      collisionLayer: LEADER_LAYER,
      collisionMask: WORLD_LAYER,
      gravity: 0,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.capsule(HALF_HEIGHT, LEADER_RADIUS),
    });
    this.#placeCursor();
  }

  /** Planar speed right now, m/s. Followers read it to drop the plate's start offset. */
  get speed(): number {
    return this.#velocity.length();
  }

  update(ctx: GameCtx, dt: number, holding: boolean, touch?: ITouchInput): void {
    const move = this.#move.copy(ctx.input.vector("move"));
    if (touch !== undefined) {
      move.x += touch.move.x;
      move.y += touch.move.y;
      move.clampLength(0, 1);
    }
    const deflected = move.lengthSq() > 0.01;
    // Aim mode: the stick moves only the cursor and the leader stands and faces it. The card's
    // light stick tilt has no keyboard equivalent, so a held key stands in for it.
    const aiming = ctx.input.pressed("aim");
    this.#neutral = deflected ? 0 : this.#neutral + dt;

    if (deflected) {
      // The cursor moves at one speed whatever the tilt, and keeps moving while the leader runs,
      // so it leads the run. North on the stick is -z on the floor.
      const length = move.length();
      this.cursorOffset.x += (move.x / length) * CURSOR_SPEED * dt;
      this.cursorOffset.y += (-move.y / length) * CURSOR_SPEED * dt;
      const reach = this.cursorOffset.length();
      if (reach > CURSOR_MAX) this.cursorOffset.multiplyScalar(CURSOR_MAX / reach);
      else if (reach < CURSOR_MIN && reach > 1e-6)
        this.cursorOffset.multiplyScalar(CURSOR_MIN / reach);
    }

    const targetX = deflected && !aiming ? move.x * RUN_SPEED : 0;
    const targetZ = deflected && !aiming ? -move.y * RUN_SPEED : 0;
    const ease = Math.min(1, dt / ACCELERATION_TIME);
    this.#velocity.x += (targetX - this.#velocity.x) * ease;
    this.#velocity.y += (targetZ - this.#velocity.y) * ease;
    this.body.velocity.set(this.#velocity.x, 0, this.#velocity.y);
    this.body.moveAndSlide(dt);
    this.conventions.applyGrounding(0, dt);
    this.#placeCursor();
    this.#updateWhistle(
      ctx.input.justPressed("whistle") || touch?.abilityPressed === true,
      ctx.input.pressed("whistle") || touch?.abilityHeld === true,
      dt,
    );

    const speed = this.speed;
    const faceCursor = aiming || holding || this.#neutral >= NEUTRAL_AIM_TIME;
    if (faceCursor || this.whistle !== "off") {
      const yaw = Math.atan2(this.cursorOffset.x, this.cursorOffset.y);
      const gap =
        MathUtils.euclideanModulo(yaw - this.figure.rotation.y + Math.PI, Math.PI * 2) - Math.PI;
      this.figure.rotation.y += gap * Math.min(1, AIM_BLEND * dt * 30);
    }
    // Keep the running stride when whistling on the move. The standing call uses the raised hand.
    this.idleAction = this.whistle !== "off" ? "whistle" : "idle";
    this.walkAction = "run";
    this.animateRig(
      dt,
      faceCursor ? undefined : Math.atan2(this.#velocity.x, this.#velocity.y),
      speed,
    );
  }

  /** Play the throw clip; the scene owns what is thrown. */
  throwPose(): void {
    this.play("throw", { fade: 0.05, fit: true, hold: 0.45 });
  }

  /** The day is over: stand still while the result shows. */
  freeze(dt: number): void {
    this.#velocity.set(0, 0);
    this.whistle = "off";
    this.whistleRadius = 0;
    this.body.velocity.set(0, 0, 0);
    this.body.moveAndSlide(dt);
    this.animateRig(dt, undefined, 0);
  }

  /** Put the leader somewhere at once (playtest stations), with the cursor at an offset. */
  place(x: number, z: number, cursorX: number, cursorZ: number): void {
    this.mesh.position.set(x, this.mesh.position.y, z);
    this.body.teleport(this.mesh.position);
    this.#velocity.set(0, 0);
    this.cursorOffset.set(cursorX, cursorZ);
    this.figure.rotation.y = Math.atan2(cursorX, cursorZ);
    this.#placeCursor();
  }

  #placeCursor(): void {
    this.cursor.set(
      this.mesh.position.x + this.cursorOffset.x,
      0,
      this.mesh.position.z + this.cursorOffset.y,
    );
  }

  #updateWhistle(justPressed: boolean, pressed: boolean, dt: number): void {
    // A fresh press restarts the call.
    if (justPressed) {
      this.whistle = "growing";
      this.#whistleTime = 0;
      this.whistles += 1;
    }
    if (this.whistle === "growing") {
      this.#whistleTime += dt;
      const grown = Math.min(1, this.#whistleTime / WHISTLE_GROW);
      this.whistleRadius = WHISTLE_MIN + (WHISTLE_MAX - WHISTLE_MIN) * grown;
      // Releasing early fires at the radius reached; holding to the end fires at the maximum.
      if (!pressed || grown >= 1) {
        this.whistle = "calling";
        this.#whistleTime = 0;
      }
    } else if (this.whistle === "calling") {
      this.#whistleTime += dt;
      if (this.#whistleTime >= WHISTLE_HOLD) {
        this.whistle = "off";
        this.whistleRadius = 0;
      }
    }
  }

  debug(): Record<string, unknown> {
    return {
      action: this.action,
      animation: this.animation,
      cursor: [round(this.cursor.x), round(this.cursor.z)],
      groundClearance: this.conventions.groundSnap.clearance,
      normaliseFactor: this.conventions.normaliseFactor,
      position: this.mesh.position.toArray(),
      speed: round(this.speed),
      strideSynced: this.character.stride.synced,
      whistle: this.whistle,
      whistleRadius: round(this.whistleRadius),
      whistles: this.whistles,
    };
  }

  dispose(): void {
    this.body.dispose();
    this.mesh.removeFromParent();
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
