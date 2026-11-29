// The player: a box body on the voxel grid, with health, breath and a fall check.
//
// Reference numbers come from the reverse-engineering MCP (luanti): 20 hit points
// (`health-and-respawn`, constants.h:81), breath 10 with a point lost every 2 s under water and
// regained every 0.5 s in air, the eye 1.625 nodes above the feet (`breath-and-drowning`,
// player_sao.cpp:39,155,175), and fall damage past a 14 m/s landing (`fall-damage`,
// clientenvironment.cpp:218-234). A number with no card is marked `kit tuning`.
import { MathUtils, type Vector2, Vector3 } from "three";
import type { AirState } from "../state.js";
import { BLOCKS } from "../world/items.js";
import type { IBody, VoxelWorld } from "../world/voxels.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";

/** The clips `assets/mannequin-combat.glb` ships, by the action this file plays them under. */
const CLIPS = {
  idle: "Idle_Loop",
  walk: "Walk_Loop",
  run: "Jog_Fwd_Loop",
  jump: "Jump_Start",
  fall: "Jump_Loop",
  swim: "Walk_Loop",
  dig: "Punch_Jab",
  punch: "Punch_Cross",
  place: "PickUp_Table",
  craft: "Interact",
  hit: "Hit_Chest",
  death: "Death01",
} as const;

export const HEIGHT = 1.8;
export const WIDTH = 0.6;
/** The soles to the middle of the box; the figure is built around it. */
export const FEET = HEIGHT / 2;
/** Eye height above the feet, in metres. player_sao.cpp:39. */
export const EYE = 1.625;

export const MAX_HEALTH = 20;
export const MAX_BREATH = 10;
const DROWN_INTERVAL = 2;
const BREATH_INTERVAL = 0.5;
/** A landing slower than this costs nothing; above it 1 hit point per m/s. clientenvironment.cpp:219,218. */
const SAFE_LANDING = 14;
/** Gravity at which a 14 m/s landing is a fall of 5 metres, as the card says (kit tuning: 19.6 m/s^2). */
const GRAVITY = 19.6;
/** Ground speed 4 m/s and jump 7 m/s (about 1.25 m up): kit tuning, the card gives neither. */
const WALK_SPEED = 4;
const JUMP_SPEED = 7;
const SWIM_SPEED = 2;
const SWIM_RISE = 3;
const SWIM_SINK = 1.5;
/** Kit tuning: keep swimming within 0.1 m of the surface so a swim kick can clear the bank. */
const SWIM_FOOT_PROBE = 0.1;
/** After death the body lies for this long, then the world puts it back at the spawn (kit tuning). */
export const DEATH_SECONDS = 2;

export type HurtBy = "fall" | "drown" | "prowler";

export class Player extends Fighter {
  readonly body: IBody = { height: HEIGHT, vx: 0, vy: 0, vz: 0, width: WIDTH, x: 0, y: 0, z: 0 };
  health = MAX_HEALTH;
  breath = MAX_BREATH;
  dead = false;
  deathTimer = 0;
  air: AirState = "ground";
  hurtBy: HurtBy | "" = "";
  /** Hit points the last fall cost. */
  fallDamage = 0;
  /** Pitch of the aim, radians; negative looks down. */
  pitch = (-25 * Math.PI) / 180;
  jumps = 0;
  #drownTimer = 0;
  #breathTimer = 0;
  #flinch = 0;
  readonly #move = new Vector3();
  readonly #eye = new Vector3();

  constructor(ctx: GameCtx, model: IMannequin, spawn: Vector3) {
    super(ctx, model, CLIPS, { halfExtent: FEET });
    this.place(spawn);
  }

  /** The aim ray's start: the eye. */
  eye(out: Vector3 = this.#eye): Vector3 {
    return out.set(this.body.x, this.body.y + EYE, this.body.z);
  }

  /** The aim ray's direction: the figure's heading, tilted by the pitch. */
  aim(out: Vector3): Vector3 {
    const cos = Math.cos(this.pitch);
    return out.set(
      Math.sin(this.figure.rotation.y) * cos,
      Math.sin(this.pitch),
      Math.cos(this.figure.rotation.y) * cos,
    );
  }

  /** True when the head is in a fluid that drowns. */
  headUnder(world: VoxelWorld): number {
    const kind = world.kindAt(this.body.x, this.body.y + EYE, this.body.z);
    return kind === undefined ? 0 : (BLOCKS[kind].drowning ?? 0);
  }

  #inFluid(world: VoxelWorld): boolean {
    const kind = world.kindAt(this.body.x, this.body.y + SWIM_FOOT_PROBE, this.body.z);
    return kind !== undefined && BLOCKS[kind].fluid === true;
  }

  /**
   * One step. `busy` freezes the body (digging or a menu is open); the rig still advances.
   */
  update(
    dt: number,
    world: VoxelWorld,
    controls: { move: Vector2; jumpPressed: boolean; jumpHeld: boolean; frozen: boolean },
  ): void {
    this.#flinch = Math.max(0, this.#flinch - dt);
    const body = this.body;
    if (this.dead) {
      this.deathTimer += dt;
      body.vx = body.vz = 0;
      body.vy = Math.max(-SAFE_LANDING, body.vy - GRAVITY * dt);
      world.move(body, dt);
      this.#sync();
      this.animateStill(dt);
      return;
    }
    const swimming = this.#inFluid(world);
    const move = this.#move.set(controls.move.x, 0, -controls.move.y);
    const moving = !controls.frozen && move.lengthSq() > 0.01;
    const speed = swimming ? SWIM_SPEED : WALK_SPEED;
    if (moving) move.normalize();
    body.vx = moving ? move.x * speed : 0;
    body.vz = moving ? move.z * speed : 0;

    const fallSpeed = -body.vy;
    if (swimming) {
      // Water: no fall damage. Space swims up; with the head under it sinks slowly, and with the
      // head above it floats.
      const rise = controls.jumpHeld && !controls.frozen;
      body.vy = rise ? SWIM_RISE : this.headUnder(world) > 0 ? -SWIM_SINK : 0;
    } else {
      body.vy = Math.max(-60, body.vy - GRAVITY * dt);
    }
    const grounded = world.move(body, dt).grounded;

    if (swimming) this.air = "swim";
    else if (grounded) {
      if (this.air !== "ground" && fallSpeed > SAFE_LANDING) this.#land(fallSpeed);
      this.air = "ground";
      if (!this.dead && controls.jumpPressed && !controls.frozen) {
        body.vy = JUMP_SPEED;
        this.jumps += 1;
        this.air = "jump";
        this.play("jump", { fade: 0.1, hold: Number.POSITIVE_INFINITY });
      }
    } else {
      const airborne = body.vy < 0 ? "fall" : "jump";
      this.air = airborne;
      if (this.action !== airborne)
        this.play(airborne, { fade: 0.1, hold: Number.POSITIVE_INFINITY });
    }
    if (
      (this.air === "ground" || this.air === "swim") &&
      (this.action === "jump" || this.action === "fall")
    )
      this.endAction();

    if (!this.dead) this.#breathe(dt, world);
    this.#sync();
    if (this.dead) {
      this.animateStill(dt);
      return;
    }
    if (this.air === "ground" || this.air === "swim") {
      const planar = Math.hypot(body.vx, body.vz);
      this.walkAction = this.air === "swim" ? "swim" : "run";
      this.idleAction = this.air === "swim" ? "swim" : "idle";
      this.animateRig(dt, planar > 0.05 ? Math.atan2(body.vx, body.vz) : undefined, planar);
    } else this.animateStill(dt);
  }

  /** A landing faster than the safe speed costs the excess in hit points, rounded (clientenvironment.cpp:230-234). */
  #land(fallSpeed: number): void {
    const damage = Math.floor(fallSpeed - SAFE_LANDING + 0.5);
    this.fallDamage = damage;
    if (damage > 0) this.hurt(damage, "fall");
  }

  /** Breath: a point lost every 2 s with the head under water, damage once it is at 0; a point back every 0.5 s in air. */
  #breathe(dt: number, world: VoxelWorld): void {
    const drowning = this.headUnder(world);
    if (drowning > 0) {
      this.#breathTimer = 0;
      this.#drownTimer += dt;
      if (this.#drownTimer < DROWN_INTERVAL) return;
      this.#drownTimer -= DROWN_INTERVAL;
      this.breath = Math.max(0, this.breath - 1);
      // The damage check is a separate test after the decrement: it fires on the tick that reached 0.
      if (this.breath === 0) this.hurt(drowning, "drown");
      return;
    }
    this.#drownTimer = 0;
    this.#breathTimer += dt;
    while (this.#breathTimer >= BREATH_INTERVAL) {
      this.#breathTimer -= BREATH_INTERVAL;
      this.breath = Math.min(MAX_BREATH, this.breath + 1);
    }
  }

  /** The one damage path: clamp, record the cause, die at 0. Returns false when it changed nothing. */
  hurt(amount: number, by: HurtBy): boolean {
    if (this.dead || amount <= 0) return false;
    this.hurtBy = by;
    this.health = Math.max(0, this.health - amount);
    if (this.health === 0) this.#die();
    else if (by !== "drown" && this.air === "ground" && this.#flinch === 0) {
      this.#flinch = 0.3;
      this.play("hit", { fade: 0.04, hold: 0.3 });
    }
    return true;
  }

  #die(): void {
    this.dead = true;
    this.deathTimer = 0;
    this.play("death", { fade: 0.08, hold: Number.POSITIVE_INFINITY });
  }

  /** Back on its feet at `at`, with full health and breath. */
  respawn(at: Vector3): void {
    this.dead = false;
    this.health = MAX_HEALTH;
    this.hurtBy = "";
    this.place(at);
  }

  /** Stand the body with its soles at `at`, at rest. */
  place(at: Vector3): void {
    const body = this.body;
    body.x = at.x;
    body.y = at.y;
    body.z = at.z;
    body.vx = body.vy = body.vz = 0;
    this.air = "fall";
    this.fallDamage = 0;
    this.breath = MAX_BREATH;
    this.#drownTimer = this.#breathTimer = 0;
    this.#sync();
    this.play("idle", { fade: 0 });
  }

  #sync(): void {
    this.mesh.position.set(this.body.x, this.body.y + FEET, this.body.z);
  }

  /** Turn to a heading now, for a station that faces a block. */
  face(yaw: number): void {
    this.figure.rotation.y = MathUtils.euclideanModulo(yaw, Math.PI * 2);
  }

  debug(): Record<string, unknown> {
    return {
      action: this.action,
      air: this.air,
      animation: this.animation,
      breath: this.breath,
      clip: this.character.current ?? "",
      groundClearance: this.conventions.groundSnap.clearance,
      health: this.health,
      jumps: this.jumps,
      position: this.mesh.position.toArray(),
      velocityY: Math.round(this.body.vy * 100) / 100,
      yaw: Math.round(MathUtils.euclideanModulo(this.figure.rotation.y, Math.PI * 2) * 1000) / 1000,
    };
  }

  dispose(): void {
    this.mesh.removeFromParent();
  }
}
