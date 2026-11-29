// The player: a mannequin that runs on whatever planetoid it stands on, jumps between gravity
// fields, spins, and falls out when no field holds it.
//
// Every borrowed number lives in `sim/tuning.ts` and names its reference card there.
import type { ICtx } from "@threenative/core";
import { Group, MathUtils, Matrix4, Quaternion, Vector3 } from "three";
import { type IPlanetoid, TICK } from "../level.js";
import { emitPlaytestEvent } from "../playtest-events.js";
import { type IGravitySample, sampleGravity } from "../sim/gravity.js";
import { rotateToward } from "../sim/rotation.js";
import {
  AIR_ACCEL,
  AIR_SPIN_CAP,
  AIR_SPIN_FORWARD,
  AIR_SPIN_GRAVITY,
  AIR_SPIN_LIFT,
  AIR_SPIN_WINDOW,
  CHAIN_THIRD_RATIO,
  CHAIN_WINDOW,
  GRAVITY,
  HELD_RATIO,
  INERTIA_FULL,
  INERTIA_RELEASED,
  INERTIA_STILL,
  INVULNERABLE,
  JUMP_CARRY,
  JUMP_IMPULSE,
  KNOCKBACK,
  LAND_HOLD,
  MAX_HEALTH,
  SPIN_COOLDOWN,
  SPIN_WINDOW,
  START_LIVES,
  TERMINAL,
  TOP_SPEED,
} from "../sim/tuning.js";
import type { GameState } from "../state.js";
import { CLIPS, HeroRig, type IMannequin } from "./HeroRig.js";

export type GameCtx = ICtx<GameState>;
export type { IMannequin } from "./HeroRig.js";

export type Motion = "ground" | "air" | "launch" | "dead";

const _basis = new Matrix4();
const _side = new Vector3();
const _target = new Quaternion();
const _move = new Vector3();
const _tangent = new Vector3();
const _offset = new Vector3();

/** Remove the component of `v` along unit `n`. */
function flatten(v: Vector3, n: Vector3): Vector3 {
  return v.addScaledVector(n, -v.dot(n));
}

export class Hero {
  /** At the soles, oriented with +Y = up and +Z = facing. Gameplay moves this. */
  readonly mesh = new Group();
  readonly rig: HeroRig;
  readonly velocity = new Vector3();
  /** Minus gravity, or the ground normal while standing. */
  readonly up = new Vector3(0, 1, 0);
  /** Unit, tangent to the ground the hero stands on. */
  readonly facing = new Vector3(0, 0, 1);
  readonly gravity: { down: Vector3; dominant: IPlanetoid | undefined } = {
    down: new Vector3(0, -1, 0),
    dominant: undefined,
  };
  motion: Motion = "ground";
  ground: IPlanetoid | undefined;
  /** The last planetoid stood on: a fall-out respawns here. */
  checkpoint: IPlanetoid;
  /** 0..1, smoothed toward the stick (walk-speed-inertia). */
  walkRatio = 0;
  health = MAX_HEALTH;
  lives = START_LIVES;
  jumpKind = 0;
  jumps = 0;
  spins = 0;
  airSpins = 0;
  spinRefused = 0;
  /** Seconds left in the spin hit window, and in the cooldown. */
  spinTime = 0;
  spinCooldown = 0;
  hurts = 0;
  fallOuts = 0;
  adrift = 0;
  invulnerable = 0;
  /** Highest point above the planetoid jumped from, metres, for the jump scenario. */
  peak = 0;
  #airSpinUsed = false;
  #airSpinGravity = 0;
  #sinceLanding = 1;
  #jumpFrom: IPlanetoid | undefined;
  readonly #planetoids: readonly IPlanetoid[];
  readonly #centres: readonly Vector3[];

  constructor(
    ctx: GameCtx,
    model: IMannequin,
    planetoids: readonly IPlanetoid[],
    centres: readonly Vector3[],
    start: IPlanetoid,
  ) {
    this.#planetoids = planetoids;
    this.#centres = centres;
    this.checkpoint = start;
    this.rig = new HeroRig(model, this.mesh);
    ctx.add(this.mesh);
    this.respawn(start);
  }

  get spinning(): boolean {
    return this.spinTime > 0;
  }

  /** The clip the rig plays now, by its name in the file. */
  get clip(): string {
    return this.rig.clip;
  }

  /** What `assert.animation[]` reads off a registered entity. */
  get animation(): { current: string; finished: boolean; advancedFrames: number } {
    return this.rig.animation;
  }

  #centre(planetoid: IPlanetoid): Vector3 {
    const centre = this.#centres[this.#planetoids.indexOf(planetoid)];
    if (centre === undefined) throw new Error(`Planetoid '${planetoid.id}' has no centre.`);
    return centre;
  }

  /** Stand on a planetoid at its spawn point, still. */
  respawn(planetoid: IPlanetoid, up?: Vector3): void {
    const at = up ?? new Vector3(...planetoid.spawnUp).normalize();
    this.placeOn(planetoid, at);
    this.velocity.set(0, 0, 0);
    this.walkRatio = 0;
    this.adrift = 0;
    this.spinTime = 0;
    this.spinCooldown = 0;
    this.#airSpinGravity = 0;
    this.#airSpinUsed = false;
    this.#jumpFrom = undefined;
    this.#sinceLanding = 1;
    this.peak = 0;
    this.rig.figure.rotation.y = 0;
  }

  /** Put the soles on `planetoid` at unit `up`, grounded, keeping the facing tangent. */
  placeOn(planetoid: IPlanetoid, up: Vector3, facing?: Vector3): void {
    this.up.copy(up);
    this.mesh.position.copy(this.#centre(planetoid)).addScaledVector(up, planetoid.radius);
    if (facing !== undefined) this.facing.copy(facing);
    this.#retangent();
    this.motion = "ground";
    this.ground = planetoid;
    this.checkpoint = planetoid;
    this.gravity.down.copy(up).negate();
    this.#orient(1);
  }

  #retangent(): void {
    flatten(this.facing, this.up);
    if (this.facing.lengthSq() < 1e-6) {
      // Degenerate facing (parallel to up): rebuild it from the side axis (gravity-facing).
      this.facing.set(1, 0, 0).cross(this.up);
      if (this.facing.lengthSq() < 1e-6) this.facing.set(0, 0, 1).cross(this.up);
    }
    this.facing.normalize();
  }

  /**
   * One tick. `move` is the stick in camera space (x right, y forward), already rotated onto the
   * ground plane by the caller as `wish`, a world vector whose length is the stick tilt.
   */
  update(
    dt: number,
    wish: Vector3,
    input: { jumpPressed: boolean; jumpHeld: boolean; spinPressed: boolean },
  ): void {
    this.invulnerable = Math.max(0, this.invulnerable - dt);
    if (this.motion === "dead" || this.motion === "launch") {
      this.#animate(dt);
      return;
    }
    const previousSpin = this.spinTime;
    this.spinTime = Math.max(0, this.spinTime - dt);
    if (previousSpin > 0 && this.spinTime === 0) this.#airSpinGravity = 0;
    this.spinCooldown = Math.max(0, this.spinCooldown - dt);
    this.#sinceLanding += dt;

    if (this.motion === "ground") this.#groundTick(dt, wish, input);
    else this.#airTick(dt, wish, input);
    this.#orient(this.motion === "ground" ? 1 : MathUtils.damp(0, 1, 10, dt));
    this.#animate(dt);
  }

  #startSpin(window = SPIN_WINDOW): void {
    if (this.spinning || this.spinCooldown > 0) {
      this.spinRefused += 1;
      emitPlaytestEvent({ entity: "player", name: "spin-refused" });
      return;
    }
    this.spinTime = window;
    this.spinCooldown = SPIN_COOLDOWN;
    this.spins += 1;
    this.rig.play(CLIPS.spin, window);
    emitPlaytestEvent({ entity: "player", name: "spin" });
  }

  #groundTick(
    dt: number,
    wish: Vector3,
    input: { jumpPressed: boolean; jumpHeld: boolean; spinPressed: boolean },
  ): void {
    const ground = this.ground;
    if (ground === undefined) throw new Error("A grounded hero has no planetoid.");
    const centre = this.#centre(ground);
    this.up.subVectors(this.mesh.position, centre).normalize();
    this.gravity.down.copy(this.up).negate();
    this.gravity.dominant = ground;
    this.#retangent();
    const tilt = Math.min(1, wish.length());
    if (tilt > 0.05) {
      _move.copy(wish);
      flatten(_move, this.up);
      // Turn toward the stick; the kit's own damping rate.
      if (_move.lengthSq() > 1e-6)
        rotateToward(this.facing, _move.normalize(), MathUtils.damp(0, 1, 12, dt), this.up);
    }
    const steps = dt / TICK;
    const inertia =
      tilt > 0.05 ? MathUtils.lerp(INERTIA_STILL, INERTIA_FULL, this.walkRatio) : INERTIA_RELEASED;
    const k = inertia ** steps;
    this.walkRatio = this.walkRatio * k + tilt * (1 - k);
    if (this.walkRatio < 0.002) this.walkRatio = 0;
    // Walk along the tangent, then put the soles back on the sphere: running around a planetoid
    // is a step along the ground followed by a re-projection, never a fall.
    this.mesh.position.addScaledVector(this.facing, this.walkRatio * TOP_SPEED * dt);
    _offset.subVectors(this.mesh.position, centre).setLength(ground.radius);
    this.mesh.position.copy(centre).add(_offset);
    this.up.copy(_offset).normalize();
    this.#retangent();

    if (input.spinPressed) this.#startSpin();
    if (input.jumpPressed) this.#jump();
  }

  #jump(): void {
    const ratio = this.walkRatio;
    let kind = this.#sinceLanding <= CHAIN_WINDOW ? this.jumpKind + 1 : 0;
    if (kind === 2 && ratio < CHAIN_THIRD_RATIO) kind = 0;
    if (kind > 2) kind = 0;
    this.jumpKind = kind;
    this.velocity
      .copy(this.up)
      .multiplyScalar(JUMP_IMPULSE[kind] ?? JUMP_IMPULSE[0])
      .addScaledVector(this.facing, ratio * JUMP_CARRY);
    this.motion = "air";
    this.#jumpFrom = this.ground;
    this.ground = undefined;
    this.#airSpinUsed = false;
    this.peak = 0;
    this.jumps += 1;
    this.rig.play(CLIPS.jumpStart, 0.25);
    emitPlaytestEvent({ entity: "player", kind, name: "jump" });
  }

  #airTick(
    dt: number,
    wish: Vector3,
    input: { jumpPressed: boolean; jumpHeld: boolean; spinPressed: boolean },
  ): void {
    // Any airborne update clears the spin cooldown (star-spin-attack, MarioActor.cpp:1247).
    this.spinCooldown = 0;
    if (input.spinPressed) {
      const boost = !this.#airSpinUsed && !this.spinning;
      if (boost) {
        // Once per jump: the facing times the walk ratio times 5 plus 12 up replaces the jump vector.
        this.#airSpinUsed = true;
        this.airSpins += 1;
        this.velocity
          .copy(this.up)
          .multiplyScalar(AIR_SPIN_LIFT)
          .addScaledVector(this.facing, this.walkRatio * AIR_SPIN_FORWARD);
        this.#airSpinGravity = AIR_SPIN_GRAVITY;
      }
      this.#startSpin(boost ? SPIN_WINDOW : AIR_SPIN_WINDOW);
    }
    sampleGravity(
      this.#planetoids,
      this.#centres,
      this.mesh.position,
      this.gravity.down,
      this.gravity,
    );
    const sample: IGravitySample = this.gravity;
    if (sample.dominant === undefined) {
      this.adrift += dt;
    } else {
      this.adrift = 0;
      this.up.copy(sample.down).negate();
      const falling = this.velocity.dot(sample.down) > 0;
      let accel = this.#airSpinGravity > 0 ? this.#airSpinGravity : GRAVITY;
      if (this.#airSpinGravity > 0 && falling) accel *= 0.25;
      if (input.jumpHeld || falling || this.jumpKind === 2) accel *= HELD_RATIO;
      this.velocity.addScaledVector(sample.down, accel * dt);
      const along = this.velocity.dot(sample.down);
      if (along > TERMINAL) this.velocity.addScaledVector(sample.down, TERMINAL - along);
    }
    // Steering: accelerate along the stick, capped at the top ground speed across the field.
    _tangent.copy(this.velocity);
    flatten(_tangent, this.up);
    if (wish.lengthSq() > 0.0025) {
      _move.copy(wish);
      flatten(_move, this.up);
      this.velocity.addScaledVector(_move, AIR_ACCEL * dt);
      _tangent.copy(this.velocity);
      flatten(_tangent, this.up);
      if (_move.lengthSq() > 1e-6) {
        this.#retangent();
        rotateToward(this.facing, _move.normalize(), MathUtils.damp(0, 1, 6, dt), this.up);
      }
    }
    const cap = this.#airSpinGravity > 0 ? AIR_SPIN_CAP : TOP_SPEED;
    const speed = _tangent.length();
    if (speed > cap) this.velocity.addScaledVector(_tangent, cap / speed - 1);
    this.#retangent();
    this.mesh.position.addScaledVector(this.velocity, dt);

    if (this.#jumpFrom !== undefined) {
      const height =
        this.mesh.position.distanceTo(this.#centre(this.#jumpFrom)) - this.#jumpFrom.radius;
      this.peak = Math.max(this.peak, height);
    }
    // Land on any planetoid the soles reach while moving into it.
    for (const planetoid of this.#planetoids) {
      _offset.subVectors(this.mesh.position, this.#centre(planetoid));
      const distance = _offset.length();
      if (distance > planetoid.radius) continue;
      _offset.divideScalar(distance);
      if (this.velocity.dot(_offset) > 0) continue;
      this.#land(planetoid, _offset);
      return;
    }
    if (this.rig.clip === CLIPS.jumpStart && !this.rig.holding) this.rig.play(CLIPS.fall);
  }

  #land(planetoid: IPlanetoid, normal: Vector3): void {
    _tangent.copy(this.velocity);
    flatten(_tangent, normal);
    this.walkRatio = Math.min(1, _tangent.length() / TOP_SPEED);
    this.placeOn(planetoid, normal.clone());
    this.velocity.set(0, 0, 0);
    this.#sinceLanding = 0;
    this.#airSpinGravity = 0;
    if (!this.spinning) this.rig.play(CLIPS.land, LAND_HOLD);
    emitPlaytestEvent({ entity: "player", name: "landed", on: planetoid.id });
  }

  /** A touch from a hazard: lose one health, get knocked up and back, then two seconds of grace. */
  hurt(from: Vector3): boolean {
    if (this.invulnerable > 0 || this.motion === "dead" || this.motion === "launch") return false;
    this.health -= 1;
    this.hurts += 1;
    this.invulnerable = INVULNERABLE;
    emitPlaytestEvent({ entity: "player", health: this.health, name: "hurt" });
    if (this.health <= 0) {
      this.loseLife();
      return true;
    }
    _move.subVectors(this.mesh.position, from);
    flatten(_move, this.up);
    if (_move.lengthSq() < 1e-6) _move.copy(this.facing).negate();
    this.velocity
      .copy(this.up)
      .multiplyScalar(KNOCKBACK)
      .addScaledVector(_move.normalize(), KNOCKBACK);
    this.motion = "air";
    this.#jumpFrom = this.ground;
    this.ground = undefined;
    this.rig.play(CLIPS.hit, 0.4);
    return true;
  }

  /** A fall-out or a last hit: one life, a full refill and a respawn at the checkpoint. */
  loseLife(): void {
    this.lives -= 1;
    emitPlaytestEvent({ entity: "player", lives: this.lives, name: "life-lost" });
    if (this.lives <= 0) {
      this.lives = 0;
      this.motion = "dead";
      this.velocity.set(0, 0, 0);
      this.rig.play(CLIPS.death);
      return;
    }
    this.health = MAX_HEALTH;
    this.invulnerable = INVULNERABLE;
    this.respawn(this.checkpoint);
    this.rig.play(CLIPS.idle);
  }

  /** Adrift past the limit, or swallowed by the void. */
  fallOut(): void {
    this.fallOuts += 1;
    emitPlaytestEvent({ entity: "player", name: "fall-out" });
    this.loseLife();
  }

  /** Hand the body to a launch pad, or take it back with the flight's speed. */
  setLaunched(launched: boolean, release?: Vector3): void {
    if (launched) {
      this.motion = "launch";
      this.ground = undefined;
      this.velocity.set(0, 0, 0);
      this.rig.play(CLIPS.launchHold);
      return;
    }
    this.motion = "air";
    this.#jumpFrom = undefined;
    this.#airSpinUsed = false;
    if (release !== undefined) this.velocity.copy(release);
    this.rig.play(CLIPS.fall);
  }

  /**
   * While a pad holds the hero: crouched through the pull and the wind-up, then facing the travel
   * direction in the flight.
   */
  flyPose(dt: number, travel: Vector3, up: Vector3, flying: boolean): void {
    if (flying && travel.lengthSq() > 1e-8) this.facing.copy(travel).normalize();
    rotateToward(this.up, up, MathUtils.damp(0, 1, 6, dt), this.facing);
    this.#retangent();
    if (flying && this.rig.clip === CLIPS.launchHold) this.rig.play(CLIPS.fall);
    this.#orient(MathUtils.damp(0, 1, 10, dt));
  }

  #orient(blend: number): void {
    _side.crossVectors(this.up, this.facing).normalize();
    _basis.makeBasis(_side, this.up, this.facing);
    _target.setFromRotationMatrix(_basis);
    if (blend >= 1) this.mesh.quaternion.copy(_target);
    else this.mesh.quaternion.slerp(_target, blend);
  }

  #animate(dt: number): void {
    // The spin turns the whole figure once about its own up axis inside the hit window.
    this.rig.figure.rotation.y = this.spinning
      ? (1 - this.spinTime / SPIN_WINDOW) * Math.PI * 2
      : 0;
    // Blink while invulnerable, so the grace period reads.
    this.rig.figure.visible =
      this.invulnerable <= 0 || Math.floor(this.invulnerable * 10) % 2 === 0;
    if (!this.rig.holding && this.motion === "ground" && !this.spinning) {
      this.rig.play(
        this.walkRatio > 0.55 ? CLIPS.run : this.walkRatio > 0.05 ? CLIPS.walk : CLIPS.idle,
      );
    }
    if (!this.rig.holding && this.motion === "air" && this.rig.clip !== CLIPS.fall)
      this.rig.play(CLIPS.fall);
    this.rig.update(dt);
  }
}
