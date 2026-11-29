// The player: walk, run, jump, glide (once the ability is taken), a two-swing melee chain, health
// with upgrades, and death.
//
// Every number below that comes from the reference game cites its card in the reverse-engineering
// MCP (legacy-of-kain-soul-reaver) and the pinned source line. The reference game counts in engine
// units per 33 ms update; this kit converts at 256 units per metre and 30 updates per second, so a
// speed of N units per update is N * 30 / 256 m/s and an acceleration is N * 900 / 256 m/s^2.
import { CharacterBody3D, CollisionShape3D } from "@threenative/physics";
import { MathUtils, Vector2, Vector3 } from "three";
import { PIT_DEPTH } from "../level.js";
import { UNITS_PER_METRE } from "../render/camera.js";
import { dress, playerMaterial } from "../render/props.js";
import type { ITouchInput } from "../render/touch-controls.js";
import type { AirState } from "../state.js";
import { Fighter, type GameCtx, type IMannequin } from "./Fighter.js";

/** The clips `assets/mannequin-combat.glb` ships, by the action this file plays them under. */
const CLIPS = {
  idle: "Idle_Loop",
  walk: "Walk_Loop",
  jog: "Jog_Fwd_Loop",
  sprint: "Sprint_Loop",
  jump: "Jump_Start",
  fall: "Jump_Loop",
  glide: "Spell_Simple_Idle_Loop",
  jab: "Punch_Jab",
  cross: "Punch_Cross",
  take: "PickUp_Table",
  save: "Interact",
  hit: "Hit_Chest",
  death: "Death01",
} as const;

export const WORLD_LAYER = 1;
export const PLAYER_LAYER = 2;

const HALF_HEIGHT = 0.6;
const RADIUS = 0.3;
/** From the capsule centre down to the soles. */
export const FEET = HALF_HEIGHT + RADIUS;

/** Units per update to m/s, and units per update squared to m/s^2. */
const speed = (units: number): number => (units * 30) / UNITS_PER_METRE;
const accel = (units: number): number => (units * 900) / UNITS_PER_METRE;

/**
 * Gait ladder. Reference: `gait-ladder`. Stick magnitude (4096 = full) picks one of three cycles,
 * each with its own playback-rate band; ground speed is the cycle's root travel times its rate.
 * Root travel: slow 16, middle 35, fast 60 units per update (src/Game/RAZIEL/RAZLIB.c:1067-1070).
 */
const GAITS = [
  // Fast cycle above 3768: rate 3547..4096 over 3768..4096 (RAZLIB.c:1046, 1050).
  { action: "sprint", floor: 3768, ceiling: 4096, rateMin: 3547, rateMax: 4096, travel: 60 },
  // Middle cycle 2784..3768: rate 3276..6144 (RAZLIB.c:1027).
  { action: "jog", floor: 2783, ceiling: 3768, rateMin: 3276, rateMax: 6144, travel: 35 },
  // Slow cycle below 2784: rate 4096..7168 over 2300..2783 (RAZLIB.c:1008-1012).
  { action: "walk", floor: 2300, ceiling: 2783, rateMin: 4096, rateMax: 7168, travel: 16 },
] as const;

/** Jump as a velocity write. Reference: `jump-impulse` (src/Game/RAZIEL/RAZIEL.c). */
const JUMP_UP = speed(154); // RAZIEL.c:1989, 18.0 m/s
const JUMP_FORWARD = speed(40); // RAZIEL.c:1989, a standing or walking jump
const RUN_JUMP_FORWARD = speed(83); // RAZIEL.c:1963, the longer jump from the fast cycle
const GRAVITY = -accel(16); // RAZIEL.c:225, -56 m/s^2
/** Per-axis speed clamp, the terminal velocity: 256 units per update (RAZIEL.c:217-219). */
const MAX_SPEED = speed(256);

/** Glide as a velocity override. Reference: `fall-and-glide` (src/Game/RAZIEL/RAZIEL.c). */
const GLIDE_FORWARD = speed(52); // RAZIEL.c:2599, 6.1 m/s
const GLIDE_SINK = -speed(24); // RAZIEL.c:2599, 2.8 m/s down
/** A release ends the glide only past frame 12 of its cycle, 12 frames at 30 fps (RAZIEL.c:2637). */
const GLIDE_MIN_SECONDS = 12 / 30;
/** A pose change ramps the velocity over 4 updates (RAZIEL.c:2660). */
const GLIDE_RAMP_SECONDS = 4 / 30;
/** Leaving the ground starts the fall below -32 units per update (RAZIEL.c:204). */
const FALL_ENTRY = -speed(32);

/**
 * Melee chain. Reference: `attack-chain`: a press at or past the swing's ignore delay is buffered,
 * and the swing ends into the next row of the table. The row values are data in the reference, not
 * source, so the delays, holds and contact times below are this game's.
 */
const SWINGS = [
  { action: "jab", hold: 0.45, contact: 0.2, ignore: 0.15, power: 4096 },
  { action: "cross", hold: 0.55, contact: 0.25, ignore: 0.2, power: 4096 },
] as const;

/**
 * Health. Reference: `health-planes` (src/Game/RAZIEL/HEALTH.c). The ceiling is (upgrades + 1) x
 * 100000 units (HEALTH.c:119), and a 4096-power hit is worth 20000 units (HEALTH.c:41). This kit
 * shows health in thousands: 100 per level, 20 per full hit.
 */
export const HEALTH_PER_LEVEL = 100000 / 1000;
const HEALTH_PER_POWER = 20000 / 1000 / 4096;
/** The invincibility after a hit is a tuning-table value in the reference; this kit's is 1 s. */
const INVINCIBLE_SECONDS = 1;
/** How long the death clip plays before the save point takes the player back. */
export const DEATH_SECONDS = 2;

const _facing = new Vector3();

export class Player extends Fighter {
  readonly body: CharacterBody3D;
  upgrades = 0;
  health = HEALTH_PER_LEVEL;
  dead = false;
  deathTimer = 0;
  /** Set by the scene when the glide ability is held. */
  canGlide = false;
  air: AirState = "ground";
  gait = "idle";
  glideTime = 0;
  jumps = 0;
  glides = 0;
  /** Swings that reached their contact frame. */
  swings = 0;
  /** Called at a swing's contact frame with its power; the scene decides what it hit. */
  onStrike: (power: number) => void = () => {};
  #swing = -1;
  #swingTime = 0;
  #buffered = false;
  #struck = false;
  #invincible = 0;
  readonly #move = new Vector2();

  constructor(ctx: GameCtx, model: IMannequin, spawn: Vector3) {
    super(ctx, model, CLIPS, { halfExtent: FEET });
    dress(this.character.root, playerMaterial);
    this.mesh.position.copy(spawn);
    this.body = new CharacterBody3D({
      collisionLayer: PLAYER_LAYER,
      collisionMask: WORLD_LAYER,
      gravity: GRAVITY,
      maxFallSpeed: MAX_SPEED,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.capsule(HALF_HEIGHT, RADIUS),
    });
  }

  get maxHealth(): number {
    return (this.upgrades + 1) * HEALTH_PER_LEVEL;
  }

  /** The soles' height. */
  get feetY(): number {
    return this.mesh.position.y - FEET;
  }

  update(ctx: GameCtx, dt: number, touch?: ITouchInput): void {
    this.#invincible = Math.max(0, this.#invincible - dt);
    if (this.dead) {
      this.deathTimer += dt;
      // A body lost to the pit stops where it went under, in the camera's view, rather than
      // falling past the pit floor until the save point takes it back.
      const inPit = this.feetY < PIT_DEPTH;
      this.body.gravity = inPit ? 0 : GRAVITY;
      this.body.velocity.set(0, inPit ? 0 : Math.min(0, this.body.velocity.y), 0);
      this.body.moveAndSlide(dt);
      this.animateStill(dt);
      return;
    }
    const move = this.#move.copy(ctx.input.vector("move"));
    if (touch !== undefined) move.add(touch.move).clampLength(0, 1);
    const jumpPressed = ctx.input.justPressed("jump") || touch?.abilityPressed === true;
    const jumpHeld = ctx.input.pressed("jump") || touch?.abilityHeld === true;
    const attackPressed = ctx.input.justPressed("attack") || touch?.attackPressed === true;
    const velocity = this.body.velocity;

    if (this.air === "ground") {
      if (this.#swing >= 0 || (attackPressed && !this.busy)) this.#melee(dt, attackPressed);
      if (this.#swing >= 0) velocity.x = velocity.z = 0;
      else if (!this.busy && jumpPressed) this.#jump(move);
      else if (!this.busy) this.#walk(move);
      else velocity.x = velocity.z = 0;
    } else if (this.air === "glide") {
      this.glideTime += dt;
      // Steer by turning: the glide keeps its fixed forward speed along the new facing.
      if (move.lengthSq() > 0.01) this.#turnToward(Math.atan2(move.x, -move.y), dt);
      this.facingVector(_facing);
      const ramp = Math.min(1, dt / GLIDE_RAMP_SECONDS);
      velocity.x += (_facing.x * GLIDE_FORWARD - velocity.x) * ramp;
      velocity.z += (_facing.z * GLIDE_FORWARD - velocity.z) * ramp;
      velocity.y += (GLIDE_SINK - velocity.y) * ramp;
      if (!jumpHeld && this.glideTime >= GLIDE_MIN_SECONDS) {
        // Release: gravity back, speed zeroed, into the plain fall.
        velocity.set(0, 0, 0);
        this.body.gravity = GRAVITY;
        this.#enterAir("fall");
      }
    } else if (this.canGlide && jumpHeld && velocity.y <= 0) {
      // The glide replaces gravity with a fixed forward speed and sink, once the body is coming down.
      // A press on the way up is held until the apex.
      this.body.gravity = 0;
      this.glideTime = 0;
      this.glides += 1;
      this.#enterAir("glide");
    }

    this.body.moveAndSlide(dt);
    velocity.x = MathUtils.clamp(velocity.x, -MAX_SPEED, MAX_SPEED);
    velocity.z = MathUtils.clamp(velocity.z, -MAX_SPEED, MAX_SPEED);

    if (this.body.grounded && velocity.y <= 0 && this.air !== "ground") {
      // Landing restores gravity before anything else.
      this.body.gravity = GRAVITY;
      this.air = "ground";
      this.endAction();
    } else if (!this.body.grounded && this.air === "ground" && velocity.y < FALL_ENTRY) {
      // Walked off a ledge.
      this.#enterAir("fall");
    } else if (this.air === "jump" && velocity.y < 0) this.#enterAir("fall");

    if (this.air === "ground") {
      const planar = Math.hypot(velocity.x, velocity.z);
      this.walkAction = this.gait === "idle" ? "walk" : this.gait;
      this.animateRig(dt, planar > 0.05 ? Math.atan2(velocity.x, velocity.z) : undefined, planar);
    } else this.animateStill(dt);
  }

  #walk(move: Vector2): void {
    const magnitude = Math.min(1, move.length()) * 4096;
    // Below the analog dead zone the stick is centred: stand.
    if (magnitude < 0.2 * 4096) {
      this.gait = "idle";
      this.body.velocity.x = this.body.velocity.z = 0;
      return;
    }
    const gait = GAITS.find((band) => magnitude > band.floor) ?? GAITS[2];
    const t = MathUtils.clamp((magnitude - gait.floor) / (gait.ceiling - gait.floor), 0, 1);
    const rate = MathUtils.lerp(gait.rateMin, gait.rateMax, t) / 4096;
    const groundSpeed = speed(gait.travel) * rate;
    const length = move.length();
    this.gait = gait.action;
    this.body.velocity.x = (move.x / length) * groundSpeed;
    this.body.velocity.z = (-move.y / length) * groundSpeed;
  }

  /** The jump writes the whole velocity: the arc never depends on the speed the body carried. */
  #jump(move: Vector2): void {
    // The fast cycle (full stick) takes the longer jump.
    const running = Math.min(1, move.length()) * 4096 > GAITS[0].floor;
    if (move.lengthSq() > 0.01) this.figure.rotation.y = Math.atan2(move.x, -move.y);
    this.facingVector(_facing);
    const forward = running ? RUN_JUMP_FORWARD : JUMP_FORWARD;
    this.body.velocity.set(_facing.x * forward, JUMP_UP, _facing.z * forward);
    this.body.gravity = GRAVITY;
    this.jumps += 1;
    this.#enterAir("jump");
  }

  #enterAir(state: Exclude<AirState, "ground">): void {
    this.air = state;
    // A swing never carries into the air: it would resume on landing with no clip.
    this.#swing = -1;
    // Held until the next air state or the landing hands the rig back.
    this.play(state, { fade: 0.1, hold: Number.POSITIVE_INFINITY });
  }

  #melee(dt: number, pressed: boolean): void {
    if (this.#swing < 0) {
      this.#startSwing(0);
      return;
    }
    const swing = SWINGS[this.#swing];
    if (swing === undefined) return;
    this.#swingTime += dt;
    // A press before the ignore delay is dropped; at or past it, it is kept for the swing's end.
    if (pressed && this.#swingTime >= swing.ignore) this.#buffered = true;
    if (!this.#struck && this.#swingTime >= swing.contact) {
      this.#struck = true;
      this.swings += 1;
      this.onStrike(swing.power);
    }
    if (this.#swingTime < swing.hold) return;
    const next = this.#swing + 1;
    if (this.#buffered && next < SWINGS.length) this.#startSwing(next);
    else this.#swing = -1;
  }

  #startSwing(index: number): void {
    const swing = SWINGS[index];
    if (swing === undefined) return;
    this.#swing = index;
    this.#swingTime = 0;
    this.#buffered = false;
    this.#struck = false;
    this.play(swing.action, { fade: 0.06, hold: swing.hold, fit: true });
  }

  #turnToward(heading: number, dt: number): void {
    const turn = MathUtils.euclideanModulo(heading - this.figure.rotation.y + Math.PI, Math.PI * 2);
    this.figure.rotation.y += (turn - Math.PI) * Math.min(1, dt * 6);
  }

  /** A hit from the sentry. Ignored while dead or still flashing from the last one. */
  takeHit(power: number): boolean {
    if (this.dead || this.#invincible > 0) return false;
    this.#invincible = INVINCIBLE_SECONDS;
    this.health = Math.max(0, this.health - power * HEALTH_PER_POWER);
    if (this.health <= 0) this.die();
    else if (this.air === "ground") {
      this.#swing = -1;
      this.play("hit", { fade: 0.04, hold: 0.3 });
    }
    return true;
  }

  die(): void {
    if (this.dead) return;
    this.dead = true;
    this.deathTimer = 0;
    this.health = 0;
    this.#swing = -1;
    this.body.gravity = GRAVITY;
    this.play("death", { fade: 0.08, hold: Number.POSITIVE_INFINITY });
  }

  /** Back on its feet at a save point, at full health. */
  respawn(at: Vector3, upgrades: number): void {
    this.dead = false;
    this.deathTimer = 0;
    this.upgrades = upgrades;
    this.health = this.maxHealth;
    this.place(at);
  }

  /** Stand the body at `at` (its capsule centre), at rest. */
  place(at: Vector3): void {
    this.#swing = -1;
    this.air = "ground";
    this.gait = "idle";
    this.#invincible = 0;
    this.body.gravity = GRAVITY;
    this.body.velocity.set(0, 0, 0);
    this.mesh.position.copy(at);
    this.body.teleport(at);
    this.play("idle", { fade: 0 });
  }

  /** A health upgrade raises the ceiling by one level and refills to it. */
  upgrade(): void {
    this.upgrades += 1;
    this.health = this.maxHealth;
  }

  take(): void {
    this.play("take", { fade: 0.08, hold: 0.6, fit: true });
  }

  save(): void {
    this.health = this.maxHealth;
    this.play("save", { fade: 0.08, hold: 0.6, fit: true });
  }

  debug(): Record<string, unknown> {
    return {
      action: this.action,
      air: this.air,
      animation: this.animation,
      clip: this.character.current ?? "",
      gait: this.gait,
      glides: this.glides,
      groundClearance: this.conventions.groundSnap.clearance,
      health: this.health,
      jumps: this.jumps,
      maxHealth: this.maxHealth,
      position: this.mesh.position.toArray(),
      swings: this.swings,
      velocityY: Math.round(this.body.velocity.y * 100) / 100,
      yaw: Math.round(MathUtils.euclideanModulo(this.figure.rotation.y, Math.PI * 2) * 1000) / 1000,
    };
  }

  dispose(): void {
    this.body.dispose();
    this.mesh.removeFromParent();
  }
}
