import { CharacterBody3D, CollisionShape3D } from "@threenative/physics";
import { MathUtils, Vector2, Vector3 } from "three";
import { SPAWN } from "../level.js";
import { dress, playerMaterial } from "../render/props.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";

/** The clips `assets/mannequin-combat.glb` ships, by the state this file plays them in. */
const CLIPS = {
  // Two-handed clips hold the arms forward, so they read as carrying the cube.
  carryIdle: "Rifle_Idle",
  carryRun: "Rifle_Walk",
  fall: "Jump_Loop",
  idle: "Idle_Loop",
  jump: "Jump_Start",
  land: "Jump_Land",
  pickup: "PickUp_Table",
  run: "Jog_Fwd_Loop",
  shoot: "Spell_Simple_Shoot",
} as const;

export const WORLD_LAYER = 1;
export const PLAYER_LAYER = 2;
export const CUBE_LAYER = 4;

export const HALF_HEIGHT = 0.6;
export const RADIUS = 0.3;
/** The capsule's half extent, centre to sole. */
export const HALF_EXTENT = HALF_HEIGHT + RADIUS;
/** Game-owned feel: a jog, a slower walk with the cube, a 1.1 m jump under real gravity. */
export const RUN_SPEED = 4.5;
const CARRY_SPEED = 3.2;
export const GRAVITY = 9.81;
const JUMP_SPEED = Math.sqrt(2 * GRAVITY * 1.1);
/** How fast ground speed meets the stick, per second. Game-owned. */
const GROUND_RATE = 12;
/**
 * Air control: steering in the air adds speed only up to a small cap, so momentum carried out of a
 * portal stays dominant for the whole flight. quake `air-control`: a 30 u/s cap against a 320 u/s
 * run (WinQuake/sv_user.c:213 and :167), and an acceleration coefficient of 10 (sv_user.c:168).
 */
const AIR_CAP = (RUN_SPEED * 30) / 320;
const AIR_ACCEL = 10;
/** Seconds the shot clip holds the arms; also the time between shots. Game-owned. */
export const SHOOT_HOLD = 0.6;
const PICKUP_HOLD = 0.4;
/** Seconds airborne before a landing plays its clip; a step off a kerb does not. */
const LAND_AFTER = 0.35;

export class Player extends Fighter {
  readonly body: CharacterBody3D;
  carrying = false;
  /** Falls that reset the run. crash-bandicoot `checkpoint-respawn` counts each one (src/level.c:559). */
  resets = 0;
  shots = 0;
  /** Seconds since the last portal pass; the pass guard reads it. */
  sincePass = 10;
  /**
   * The velocity this tick asked for, before walls clipped it: what a portal pass reads and keeps.
   * A body pressed into a portal's wall still means to go through it.
   */
  readonly intent = new Vector3();
  readonly #planar = new Vector2();
  readonly #wish = new Vector2();
  #airTime = 0;
  #wasGrounded = true;

  constructor(ctx: GameCtx, model: IMannequin) {
    super(ctx, model, CLIPS, { halfExtent: HALF_EXTENT });
    dress(this.character.root, playerMaterial);
    this.mesh.position.set(SPAWN.x, SPAWN.y, SPAWN.z);
    this.body = new CharacterBody3D({
      collisionLayer: PLAYER_LAYER,
      collisionMask: WORLD_LAYER | CUBE_LAYER,
      gravity: -GRAVITY,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.capsule(HALF_HEIGHT, RADIUS),
    });
  }

  get grounded(): boolean {
    return this.body.grounded;
  }

  get velocity(): Vector3 {
    return this.body.velocity;
  }

  /** `cameraYaw` is the lens heading: forward is `(-sin yaw, 0, -cos yaw)`. */
  update(ctx: GameCtx, dt: number, cameraYaw: number, touchMove?: Vector2): void {
    this.sincePass += dt;
    const move = ctx.input.vector("move");
    let mx = move.x;
    let my = move.y;
    if (touchMove !== undefined) {
      mx = Math.max(-1, Math.min(1, mx + touchMove.x));
      my = Math.max(-1, Math.min(1, my + touchMove.y));
    }
    const sin = Math.sin(cameraYaw);
    const cos = Math.cos(cameraYaw);
    // input.vector("move").y is +up, which is forward along the lens.
    const wish = this.#wish.set(-sin * my + cos * mx, -cos * my - sin * mx);
    const amount = Math.min(1, wish.length());
    if (amount > 1e-4) wish.normalize();
    const speed = (this.carrying ? CARRY_SPEED : RUN_SPEED) * amount;
    const planar = this.#planar.set(this.body.velocity.x, this.body.velocity.z);

    const grounded = this.body.grounded;
    if (grounded) {
      planar.x = MathUtils.damp(planar.x, wish.x * speed, GROUND_RATE, dt);
      planar.y = MathUtils.damp(planar.y, wish.y * speed, GROUND_RATE, dt);
    } else if (speed > 0) {
      // PM_AirAccelerate: only the shortfall against the small cap is added, along the stick.
      const add = Math.min(AIR_CAP, speed) - planar.dot(wish);
      if (add > 0) planar.addScaledVector(wish, Math.min(add, AIR_ACCEL * speed * dt));
    }
    if (grounded && ctx.input.justPressed("jump")) {
      this.body.velocity.y = JUMP_SPEED;
      this.play("jump", { fade: 0.05, hold: 0.2 });
    }
    this.body.velocity.x = planar.x;
    this.body.velocity.z = planar.y;
    this.intent.copy(this.body.velocity);
    this.body.moveAndSlide(dt);

    const nowGrounded = this.body.grounded;
    if (nowGrounded) {
      if (!this.#wasGrounded && this.#airTime > LAND_AFTER && !this.busy)
        this.play("land", { fade: 0.05, hold: 0.2 });
      this.#airTime = 0;
      this.conventions.applyGrounding(this.mesh.position.y - HALF_EXTENT, dt);
    } else this.#airTime += dt;
    this.#wasGrounded = nowGrounded;

    const airborne = !nowGrounded && this.#airTime > 0.12;
    this.walkAction = airborne ? "fall" : this.carrying ? "carryRun" : "run";
    this.idleAction = airborne ? "fall" : this.carrying ? "carryIdle" : "idle";
    const ground = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    // Carrying or shooting, the body faces the lens; otherwise it faces where it runs.
    const aim = this.carrying || this.busy;
    if (aim) this.figure.rotation.y = cameraYaw + Math.PI;
    const heading = Math.atan2(this.body.velocity.x, this.body.velocity.z);
    this.animateRig(dt, aim ? undefined : heading, airborne ? 1 : ground);
  }

  /** Play the cast unless another one-shot still runs; true when it played. */
  tryShoot(cameraYaw: number): boolean {
    if (this.busy) return false;
    this.shots += 1;
    this.figure.rotation.y = cameraYaw + Math.PI;
    this.play("shoot", { fade: 0.08, fit: true, hold: SHOOT_HOLD });
    return true;
  }

  pickUp(): void {
    this.play("pickup", { fade: 0.08, fit: true, hold: PICKUP_HOLD });
  }

  /** Put the body somewhere with a velocity: a portal pass or a station. */
  place(at: Vector3, velocity: Vector3): void {
    this.mesh.position.copy(at);
    this.body.teleport(at);
    this.body.velocity.copy(velocity);
    this.#wasGrounded = false;
  }

  /**
   * A fall past the kill height: back to the spawn with nothing carried over. crash-bandicoot
   * `checkpoint-respawn`: the transform comes back, velocity and target rotation clear (src/level.c:536).
   */
  respawn(): void {
    this.place(new Vector3(SPAWN.x, SPAWN.y, SPAWN.z), new Vector3());
    this.figure.rotation.y = SPAWN.yaw + Math.PI;
    this.carrying = false;
    this.resets += 1;
  }

  debug(): Record<string, unknown> {
    return {
      carrying: this.carrying,
      clip: this.character.current ?? "",
      grounded: this.body.grounded,
      position: this.mesh.position.toArray(),
      resets: this.resets,
      velocity: this.body.velocity.toArray().map((value) => Math.round(value * 100) / 100),
    };
  }

  dispose(): void {
    this.body.dispose();
    this.mesh.removeFromParent();
  }
}
