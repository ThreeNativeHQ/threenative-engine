import type { ICtx } from "@threenative/core";
import { CharacterBody3D, CollisionShape3D, type IPhysicsContext } from "@threenative/physics";
import { Group, MathUtils, type Object3D, Vector2, Vector3 } from "three";
import {
  HERO_CLIPS,
  type HeroAction,
  type IHeroRig,
  type IMannequin,
  createBlade,
  createHero,
  giveBlade,
} from "../render/hero.js";
import type { ITouchInput } from "../render/touch-controls.js";
import type { GameState } from "../state.js";
import type { ITarget, LockOn } from "./LockOn.js";

export type GameCtx = ICtx<GameState, IPhysicsContext>;

/** Collision layers. Static level geometry, doors and the push block stay on the default layer 1. */
export const LAYER = { world: 1, hero: 2, foe: 4 } as const;

const DEG = Math.PI / 180;

/**
 * The hero's feel, in metres and seconds, in one table.
 *
 * Borrowed from the reference game's `oot` mechanic cards (pinned to zeldaret/oot 14759abf). It
 * runs at 20 Hz with 1 unit = 2.5 cm, so one update is 0.05 s and one unit per update is 0.5 m/s.
 * Each borrowed constant names its source line, `z_player.c` unless stated. A value the kit tunes
 * to its 1.4 m hero says so. `playtests/move.playtest.json` proves the first three.
 */
const OOT_UPDATE = 0.05;
const OOT_UNIT = 0.025;
/** Metres per second for a speed in reference units per update (the 1.5x position factor included). */
const mps = (units: number): number => (units * 1.5 * OOT_UNIT) / OOT_UPDATE;
/** Metres per second for a speed in reference units per update, without the 1.5x factor. */
const mpsFlat = (units: number): number => (units * OOT_UNIT) / OOT_UPDATE;
/** Seconds for a count of reference updates. */
const updates = (count: number): number => count * OOT_UPDATE;

export const ADVENTURE_FEEL = {
  // ground-speed card: run cap 600 outdoors (z_player_lib.c:45) and 500 indoors (z_player_lib.c:620),
  // read without the 1.5x factor so the 1.4 m hero keeps a calm 3.0 and 2.5 m/s.
  runSpeedVale: mpsFlat(6),
  runSpeedHollow: mpsFlat(5),
  // Tuned: the reference slows by 8.0 per update (z_player_lib.c:44); 20 m/s^2 is the kit's softer stop.
  acceleration: 20,
  turnRate: 220 * DEG,
  /** While locked on, the hero turns to face the target this much faster than she turns to run. */
  lockTurnScale: 3,
  // roll card: 1.5x the walk target (z_player.c:9761) with a floor of 3.0 (z_player.c:9765) is
  // 4.5 m/s here; the kit rolls at 5.5 to clear the same distance in the 0.45 s it holds the roll.
  rollSpeed: 5.5,
  // The roll ends at animation frame 20 (z_player.c:9750), about 10.5 updates; the kit rounds to 0.45 s.
  rollTime: 0.45,
  hopSpeed: 3.2,
  hopRise: 3.6,
  slashWindup: 0.2,
  slashActive: 0.15,
  slashRecovery: 0.25,
  slashArc: 120 * DEG,
  slashReach: 1.4,
  // sword-combo card: a swing keeps the chain alive for 8 updates (z_player.c:4521); the third swing
  // of a chain is the finisher (z_player.c:4531); the chain window opens when a swing ends.
  comboWindow: updates(8),
  comboFinisherAt: 3,
  finisherDamage: 2,
  finisherReach: 1.7,
  // A forward-stick stab lunges at 15 units (z_player.c:14667) and slows by 5 per update (z_player.c:14675).
  lungeSpeed: mps(15),
  lungeDecay: mps(5) / OOT_UPDATE,
  // spin-attack card: charge grows 0.02 per update (z_player.c:9873); a release under 0.1 cancels
  // (z_player.c:9897); 0.85 or more is the strong spin (z_player.c:9829); the spin is invulnerable
  // for 8 updates (z_player.c:9836).
  chargePerSecond: 0.02 / OOT_UPDATE,
  chargeCancelBelow: 0.1,
  chargeStrongFrom: 0.85,
  spinInvulnerable: updates(8),
  spinTime: 0.5,
  spinReach: 1.6,
  strongSpinReach: 2.2,
  strongSpinDamage: 2,
  // ledge-climb card, child set (the hero is 1.4 m): ledges under 18 units are ignored
  // (z_player.c:11265); under 27 units hop (z_player.c:474); under 39 step up short (z_player.c:473);
  // under 47 step up tall; 47 and over pull up hanging (z_player.c:472). The pull-up reaches 2 m by design.
  ledgeIgnore: 18 * OOT_UNIT,
  ledgeStepFrom: 27 * OOT_UNIT,
  ledgeTallFrom: 39 * OOT_UNIT,
  ledgeHangFrom: 47 * OOT_UNIT,
  ledgeMax: 2,
  // A hop starts after 3 updates of pushing (z_player.c:5086); a step-up after 6 (z_player.c:5028).
  // The hop launches at 0.08 per unit of height plus 5.5 (z_player.c:5087)
  // and moves forward at 2.5 (z_player.c:5089).
  hopPushDelay: updates(3),
  climbPushDelay: updates(6),
  hopLaunchBase: 5.5,
  hopLaunchPerUnit: 0.08,
  hopForwardUnits: 2.5,
  // Climb animation plays at 1.3x (z_player.c:5078): the kit fits the clip to these seconds instead.
  stepSeconds: 0.5,
  tallSeconds: 0.65,
  hangSeconds: 1,
  shieldCone: 100 * DEG,
  /** Start health: 3 hearts, counted in half-hearts. */
  startHalves: 6,
  // damage-reaction card: a hit grants 20 updates of intangibility (z_player.c:4956), one second.
  invulnerableTime: updates(20),
  hurtTime: 0.35,
  // The reference knocks back at 4.0 units (z_player.c:4956); the kit pushes harder at 4 m/s.
  knockback: 4,
  deathTime: 1.2,
  gravity: -20,
  killPlane: -10,
} as const;

/** The capsule's origin is the hero's waist; her feet sit this far below it (half-height + radius). */
const CAPSULE = { halfHeight: 0.55, radius: 0.3 } as const;
export const FOOT_OFFSET = CAPSULE.halfHeight + CAPSULE.radius;

export type HeroState =
  | "idle"
  | "run"
  | "roll"
  | "hop"
  | "slash"
  | "block"
  | "push"
  | "charge"
  | "spin"
  | "climb"
  | "hurt"
  | "dead";

/** The clip each non-locomotion state plays; idle and run blend the three gait clips instead. */
const ACTION_CLIP: Partial<Record<HeroState, HeroAction>> = {
  block: "block",
  charge: "block",
  climb: "climb",
  dead: "dead",
  hop: "hop",
  hurt: "hurt",
  push: "push",
  roll: "roll",
  slash: "slash",
  spin: "slash",
};
/** Seconds a one-shot state lasts, so its clip is fitted to the rule: pose and rule end together. */
const ACTION_SECONDS: Partial<Record<HeroState, number>> = {
  dead: ADVENTURE_FEEL.deathTime,
  hurt: ADVENTURE_FEEL.hurtTime,
  roll: ADVENTURE_FEEL.rollTime,
  slash: ADVENTURE_FEEL.slashWindup + ADVENTURE_FEEL.slashActive + ADVENTURE_FEEL.slashRecovery,
  spin: ADVENTURE_FEEL.spinTime,
};
/** States whose clip loops for as long as the state holds. */
const LOOPED = new Set<HeroState>(["block", "charge", "hop", "push"]);

export interface IHeroInput {
  readonly move: Vector2;
  readonly attack: boolean;
  /** The attack button is down now: holding it after a swing charges the spin. */
  readonly attackHeld: boolean;
  readonly action: boolean;
  readonly block: boolean;
  readonly target: boolean;
  readonly targetPressed: boolean;
  /** The lock toggle (Tab, middle click) went down this step. */
  readonly lockPressed: boolean;
  readonly interact: boolean;
}

const inputScratch = new Vector2();
const scratch = new Vector3();

/**
 * Keyboard, mouse, gamepad and the touch buttons, merged into the verbs the hero reads. `mouseArmed` is
 * whether the pointer was already captured on the previous step: a click that captures it lands
 * between two steps, so reading the capture on the same step would let that click swing the sword.
 */
export function readHeroInput(ctx: GameCtx, touch?: ITouchInput, mouseArmed = false): IHeroInput {
  const move = inputScratch.copy(ctx.input.vector("move"));
  if (touch !== undefined) move.add(touch.move);
  move.clampLength(0, 1);
  return {
    action: ctx.input.justPressed("action") || touch?.pressed.action === true,
    // The click that captures the pointer is not a swing: the mouse slash counts once armed.
    attack:
      ctx.input.justPressed("attack") ||
      (mouseArmed && ctx.input.justPressed("slash")) ||
      touch?.pressed.attack === true,
    attackHeld:
      ctx.input.pressed("attack") ||
      (mouseArmed && ctx.input.pressed("slash")) ||
      touch?.held.attack === true,
    block: ctx.input.pressed("block") || touch?.held.block === true,
    interact: ctx.input.justPressed("interact") || touch?.pressed.interact === true,
    lockPressed: ctx.input.justPressed("lock"),
    move,
    target: ctx.input.pressed("target") || touch?.held.target === true,
    targetPressed: ctx.input.justPressed("target") || touch?.pressed.target === true,
  };
}

/** The angle from a to b, wrapped to (-π, π]. */
function angleTo(a: number, b: number): number {
  return MathUtils.euclideanModulo(b - a + Math.PI, Math.PI * 2) - Math.PI;
}

export class Hero {
  /** The body object; its origin is the hero's waist, because that is where a capsule is centred. */
  readonly mesh = new Group();
  readonly rig: IHeroRig;
  readonly blade: Object3D;
  /** The action clip now playing, so a one-shot starts once and not on every step. */
  #playing = "";
  /** The last one-shot clip, the seconds it needs and the seconds it ran: what `assert.animation[]` reads. */
  #oneShot = { clip: "", frames: 0, lastDt: 0, needed: 0, ran: 0 };
  readonly tags = ["player"];
  body: CharacterBody3D | undefined;
  state: HeroState = "idle";
  /** Facing yaw: forward is (sin yaw, 0, cos yaw). π faces north (-Z). */
  yaw = Math.PI;
  health: number = ADVENTURE_FEEL.startHalves;
  capacity: number = ADVENTURE_FEEL.startHalves;
  hasSword = false;
  slashes = 0;
  /** Place in the sword chain: 1, 2, then 3 is the finisher. 0 before the first swing. */
  combo = 0;
  finishers = 0;
  /** The spin charge, 0 to 1, and how many spins of each kind were released. */
  charge = 0;
  spins = 0;
  strongSpins = 0;
  /** Ledges taken by kind, and the height (m) of the last one met. */
  ledgeHops = 0;
  stepUps = 0;
  pullUps = 0;
  ledgeHeight = 0;
  slashHits = 0;
  shieldBlocks = 0;
  hitsTaken = 0;
  topSpeed = 0;
  stopSeconds = 0;
  turnSeconds = 0;
  #timer = 0;
  #comboLeft = 0;
  #lunge = 0;
  #strong = false;
  #push = 0;
  #climbSeconds = 0;
  readonly #climbFrom = new Vector3();
  readonly #climbTo = new Vector3();
  #drawn = 0;
  #flash = 0;
  #invulnerable = 0;
  #speed = 0;
  #stopClock: number | undefined;
  #turnClock: number | undefined;
  #hitThisSlash = new Set<ITarget>();
  #knock = new Vector3();
  /** Where the last cut met a target, hit or clank. */
  readonly strikeAt = new Vector3();
  /** This step's wish direction on the ground (stick through camera or lock), length up to 1. */
  readonly wish = new Vector3();
  #toTarget = new Vector3();
  /** The distance to the locked target that strafing holds: set on lock and when closing in. */
  lockDistance = 0;

  constructor(model: IMannequin) {
    // `strideRoot` is the body: the walk and run play at the rate the ground it covers asks for.
    this.rig = createHero(model, this.mesh);
    this.rig.group.position.y = -FOOT_OFFSET - this.rig.soles;
    this.mesh.add(this.rig.group);
    this.blade = createBlade();
    this.blade.visible = false;
    // A weapon stays in the hand that holds it: the rig's right hand bone carries the blade.
    giveBlade(this.rig, this.blade);
  }

  /** Builds the physics body where the hero stands now (after any scenario placement). */
  spawn(ctx: GameCtx): void {
    ctx.add(this.mesh);
    this.body = new CharacterBody3D({
      autostep: { maxHeight: 0.3, minWidth: 0.2 },
      collisionLayer: LAYER.hero,
      collisionMask: LAYER.world | LAYER.foe,
      entity: "player",
      gravity: ADVENTURE_FEEL.gravity,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.capsule(CAPSULE.halfHeight, CAPSULE.radius),
      snapToGround: 0.3,
    });
  }

  get alive(): boolean {
    return this.state !== "dead";
  }

  get forward(): Vector3 {
    return new Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  giveSword(): void {
    this.hasSword = true;
  }

  /**
   * One step of the action machine. `cameraYaw` makes the stick camera-relative while unlocked;
   * locked, the stick is target-relative: up closes in, sideways strafes around the target.
   */
  update(
    ctx: GameCtx,
    dt: number,
    input: IHeroInput,
    lock: LockOn,
    cameraYaw: number,
    indoors: boolean,
    targets: readonly ITarget[],
  ): void {
    const body = this.body;
    if (body === undefined) return;
    this.#timer += dt;
    this.#invulnerable = Math.max(0, this.#invulnerable - dt);
    const feel = ADVENTURE_FEEL;
    const runSpeed = indoors ? feel.runSpeedHollow : feel.runSpeedVale;
    const target = lock.target;
    const stick = input.move.length();

    // Stick to world: camera-relative unlocked; locked, relative to the line to the target.
    if (target !== undefined) {
      this.#toTarget.subVectors(target.mesh.position, this.mesh.position).setY(0);
      const distance = this.#toTarget.length();
      this.#toTarget.normalize();
      if (lock.justAcquired || input.move.y > 0.2) this.lockDistance = distance;
      const tx = this.#toTarget.x;
      const tz = this.#toTarget.z;
      this.wish.set(
        tx * input.move.y - tz * input.move.x,
        0,
        tz * input.move.y + tx * input.move.x,
      );
      // Strafing holds the lock distance: a straight sideways step drifts outward on a circle.
      if (Math.abs(input.move.y) < 0.2 && stick > 0.1) {
        const drift = MathUtils.clamp((distance - this.lockDistance) * 3, -0.6, 0.6);
        this.wish.addScaledVector(this.#toTarget, drift);
      }
    } else {
      const sin = Math.sin(cameraYaw);
      const cos = Math.cos(cameraYaw);
      // Camera forward is (-sin, -cos) on the ground; its right is (cos, -sin).
      this.wish.set(
        cos * input.move.x - sin * input.move.y,
        0,
        -sin * input.move.x - cos * input.move.y,
      );
    }

    const busy =
      this.state === "slash" ||
      this.state === "charge" ||
      this.state === "spin" ||
      this.state === "climb" ||
      this.state === "roll" ||
      this.state === "hop" ||
      this.state === "hurt" ||
      this.state === "dead";
    if (!busy) {
      if (input.attack && this.hasSword) {
        this.#begin("slash");
        // A stab with the stick forward lunges, once per swing.
        this.#lunge = stick > 0.1 ? feel.lungeSpeed : 0;
      } else if (input.action && body.grounded) {
        if (target === undefined) this.#begin("roll");
        else {
          this.#begin("hop");
          body.velocity.y = feel.hopRise;
          const away =
            stick > 0.1 ? this.wish.clone().normalize() : this.#toTarget.clone().negate();
          body.velocity.x = away.x * feel.hopSpeed;
          body.velocity.z = away.z * feel.hopSpeed;
        }
      } else if (input.block) this.state = "block";
      else if (this.state === "block") this.state = "idle";
    }
    if (this.state !== "slash") this.#comboLeft = Math.max(0, this.#comboLeft - dt);
    if ((this.state === "idle" || this.state === "run") && body.grounded)
      this.#ledge(ctx, dt, stick, body);
    else this.#push = 0;

    // Facing: toward the target while locked, toward the stick otherwise.
    const turnRate = feel.turnRate * (target !== undefined ? feel.lockTurnScale : 1);
    const goalYaw =
      target !== undefined
        ? Math.atan2(this.#toTarget.x, this.#toTarget.z)
        : stick > 0.1
          ? Math.atan2(this.wish.x, this.wish.z)
          : this.yaw;
    const canTurn =
      this.state === "idle" ||
      this.state === "run" ||
      this.state === "block" ||
      this.state === "push" ||
      (this.state === "slash" && target !== undefined);
    const gap = angleTo(this.yaw, goalYaw);
    if (canTurn && this.state !== "climb") {
      // The 180° turn clock: armed when the stick asks for a reversal, stopped when she faces it.
      if (target === undefined && Math.abs(gap) > 150 * DEG && this.#turnClock === undefined)
        this.#turnClock = 0;
      this.yaw += MathUtils.clamp(gap, -turnRate * dt, turnRate * dt);
    }
    if (this.#turnClock !== undefined) {
      this.#turnClock += dt;
      if (Math.abs(angleTo(this.yaw, goalYaw)) < 1e-4) {
        this.turnSeconds = this.#turnClock;
        this.#turnClock = undefined;
      }
    }

    // Horizontal velocity per state.
    const vx = body.velocity.x;
    const vz = body.velocity.z;
    let nx = vx;
    let nz = vz;
    const forward = this.forward;
    switch (this.state) {
      case "idle":
      case "run":
      case "push": {
        // She plants and pivots rather than running a wide arc: speed follows how far she still
        // has to turn, so a reversal turns on the spot and a right angle slows through the corner.
        const facing = target === undefined ? Math.max(0, Math.cos(angleTo(this.yaw, goalYaw))) : 1;
        const want = stick > 0.1 ? stick * runSpeed * facing : 0;
        this.#speed = approach(this.#speed, want, feel.acceleration * dt);
        if (target !== undefined) {
          const wish = this.wish.lengthSq() > 1e-4 ? this.wish.clone().normalize() : this.wish;
          nx = approach(vx, wish.x * runSpeed * Math.min(1, stick), feel.acceleration * dt);
          nz = approach(vz, wish.z * runSpeed * Math.min(1, stick), feel.acceleration * dt);
        } else {
          nx = forward.x * this.#speed;
          nz = forward.z * this.#speed;
        }
        if (this.state !== "push") this.state = Math.hypot(nx, nz) > 0.2 ? "run" : "idle";
        break;
      }
      case "slash":
        if (this.#lunge > 0) {
          nx = forward.x * this.#lunge;
          nz = forward.z * this.#lunge;
          this.#lunge = Math.max(0, this.#lunge - feel.lungeDecay * dt);
          break;
        }
        this.#speed = approach(this.#speed, 0, feel.acceleration * dt);
        nx = approach(vx, 0, feel.acceleration * dt);
        nz = approach(vz, 0, feel.acceleration * dt);
        break;
      case "block":
      case "charge":
      case "spin":
        this.#speed = approach(this.#speed, 0, feel.acceleration * dt);
        nx = approach(vx, 0, feel.acceleration * dt);
        nz = approach(vz, 0, feel.acceleration * dt);
        break;
      case "roll":
        nx = forward.x * feel.rollSpeed;
        nz = forward.z * feel.rollSpeed;
        this.#speed = feel.rollSpeed;
        if (this.#timer >= feel.rollTime) this.#end(runSpeed * 0.6);
        break;
      case "hop":
        if (this.#timer > 0.1 && body.grounded) this.#end(0);
        break;
      case "climb":
        nx = 0;
        nz = 0;
        break;
      case "hurt":
        nx = this.#knock.x * (1 - this.#timer / feel.hurtTime);
        nz = this.#knock.z * (1 - this.#timer / feel.hurtTime);
        if (this.#timer >= feel.hurtTime) this.#end(0);
        break;
      case "dead":
        nx = 0;
        nz = 0;
        break;
    }
    if (this.state !== "hop") {
      body.velocity.x = nx;
      body.velocity.z = nz;
    }

    // The slash: one shape query over the arc on each active frame, each target hit once. The third
    // swing of a chain is the finisher: more damage, a longer reach.
    if (this.state === "slash") {
      const windup = feel.slashWindup;
      const active = windup + feel.slashActive;
      const finisher = this.combo >= feel.comboFinisherAt;
      if (this.#timer >= windup && this.#timer < active)
        this.#strike(ctx, targets, {
          arc: feel.slashArc,
          damage: finisher ? feel.finisherDamage : 1,
          reach: finisher ? feel.finisherReach : feel.slashReach,
        });
      if (this.#timer >= active + feel.slashRecovery) {
        // The chain stays alive for the combo window; holding attack from here charges a spin.
        this.#comboLeft = feel.comboWindow;
        this.#end(0);
        if (input.attackHeld) this.#begin("charge");
      }
    } else if (this.state === "charge") {
      this.charge = Math.min(1, this.charge + feel.chargePerSecond * dt);
      if (!input.attackHeld) {
        if (this.charge < feel.chargeCancelBelow) this.#end(0);
        else this.#begin("spin");
      }
    } else if (this.state === "spin") {
      const spinning = this.#timer / feel.spinTime;
      if (spinning >= 0.2 && spinning < 0.7)
        this.#strike(ctx, targets, {
          arc: Math.PI * 2,
          damage: this.#strong ? feel.strongSpinDamage : 1,
          reach: this.#strong ? feel.strongSpinReach : feel.spinReach,
        });
      if (this.#timer >= feel.spinTime) this.#end(0);
    } else if (this.state === "climb") {
      const p = Math.min(1, this.#timer / this.#climbSeconds);
      const rise = MathUtils.smoothstep(p, 0, 0.7);
      const across = MathUtils.smoothstep(p, 0.35, 1);
      this.teleport(
        scratch.set(
          this.#climbFrom.x + (this.#climbTo.x - this.#climbFrom.x) * across,
          this.#climbFrom.y + (this.#climbTo.y - this.#climbFrom.y) * rise,
          this.#climbFrom.z + (this.#climbTo.z - this.#climbFrom.z) * across,
        ),
      );
      body.velocity.set(0, 0, 0);
      if (p >= 1) this.#end(0);
    }

    if (this.state !== "climb") body.moveAndSlide(dt);

    // Measured feel, for the HUD-free playtests: top ground speed, release-to-stop time.
    const ground = Math.hypot(body.velocity.x, body.velocity.z);
    if (body.grounded && (this.state === "run" || this.state === "idle"))
      this.topSpeed = Math.max(this.topSpeed, ground);
    if (stick < 0.1 && ground > 0.5 && this.#stopClock === undefined && this.state === "run")
      this.#stopClock = 0;
    if (this.#stopClock !== undefined) {
      this.#stopClock += dt;
      if (ground < 0.05) {
        this.stopSeconds = this.#stopClock;
        this.#stopClock = undefined;
      } else if (stick >= 0.1) this.#stopClock = undefined;
    }

    // The blade comes out for a fight (a lock, a cut, a block) and goes back 3 s after it; both
    // hands go to the block while she pushes.
    if (target !== undefined || this.state === "slash" || this.state === "block") this.#drawn = 3;
    else this.#drawn = Math.max(0, this.#drawn - dt);
    const drawn = this.hasSword && this.#drawn > 0 && this.state !== "push";
    this.blade.visible = drawn;
    this.#flash = Math.max(0, this.#flash - dt * 4);
    // The spin turns the whole body once; the clip is the swing.
    const spun = this.state === "spin" ? (this.#timer / feel.spinTime) * Math.PI * 2 : 0;
    this.rig.group.rotation.y = this.yaw + spun;
    this.rig.shield.visible = drawn;
    this.rig.flashShield(this.#flash);
    this.#animate(dt, Math.hypot(body.velocity.x, body.velocity.z));
  }

  /** Puts the hero into the pushing pose this step, or back out of it. */
  setPushing(pushing: boolean): void {
    if (pushing && (this.state === "idle" || this.state === "run")) this.state = "push";
    else if (!pushing && this.state === "push") this.state = "idle";
  }

  /**
   * A hostile's hit. The shield takes it when raised and the attacker is inside the front cone;
   * otherwise it costs `halves` half-hearts. Returns what happened, for the attacker's reaction.
   */
  takeHit(halves: number, from: Vector3): "blocked" | "hit" | "ignored" {
    if (
      this.state === "dead" ||
      this.state === "roll" ||
      this.state === "climb" ||
      this.#invulnerable > 0
    )
      return "ignored";
    const toAttacker = new Vector3().subVectors(from, this.mesh.position).setY(0).normalize();
    const facing = this.forward.dot(toAttacker);
    if (this.state === "block" && facing >= Math.cos(ADVENTURE_FEEL.shieldCone / 2)) {
      this.shieldBlocks += 1;
      this.#flash = 1;
      return "blocked";
    }
    this.health = Math.max(0, this.health - halves);
    this.hitsTaken += 1;
    this.#invulnerable = ADVENTURE_FEEL.invulnerableTime;
    this.#knock.copy(toAttacker).multiplyScalar(-ADVENTURE_FEEL.knockback);
    this.#begin(this.health <= 0 ? "dead" : "hurt");
    return "hit";
  }

  heal(halves: number): void {
    this.health = Math.min(this.capacity, this.health + halves);
  }

  /** True once the death pose has played: the scene respawns her. */
  get readyToRespawn(): boolean {
    return this.state === "dead" && this.#timer >= ADVENTURE_FEEL.deathTime;
  }

  respawn(at: Vector3, yaw: number): void {
    this.health = this.capacity;
    this.state = "idle";
    this.#speed = 0;
    this.yaw = yaw;
    this.#invulnerable = ADVENTURE_FEEL.invulnerableTime;
    this.teleport(at);
  }

  teleport(at: Vector3): void {
    this.body?.teleport(at);
    this.mesh.position.copy(at);
  }

  /** Blinks while invulnerable. */
  get blinking(): boolean {
    return (
      this.#invulnerable > 0 &&
      Math.floor(this.#invulnerable * 14) % 2 === 0 &&
      this.state !== "dead"
    );
  }

  debug(): Record<string, unknown> {
    return {
      feetY: this.mesh.position.y - FOOT_OFFSET,
      grounded: this.body?.grounded ?? false,
      combo: this.combo,
      health: this.health,
      position: this.mesh.position.toArray(),
      state: this.state,
      stride: this.#strideReport(),
      yawDegrees: Math.round(MathUtils.radToDeg(MathUtils.euclideanModulo(this.yaw, Math.PI * 2))),
    };
  }

  dispose(): void {
    this.rig.character.dispose();
    this.body?.dispose();
    this.mesh.removeFromParent();
  }

  /**
   * On her feet she blends idle, walk and run by ground speed; every other state plays its own clip
   * of the mannequin once, fitted to the seconds the state lasts, so the pose and the rule end
   * together.
   */
  #animate(dt: number, speed: number): void {
    const character = this.rig.character;
    const action = ACTION_CLIP[this.state];
    if (action === undefined) {
      this.#playing = "";
      const moving = MathUtils.smoothstep(speed, 0.2, 0.8);
      const running = MathUtils.smoothstep(speed, 1, 2.4);
      character.playWeighted(
        [
          { clip: HERO_CLIPS.idle, weight: 1 - moving },
          { clip: HERO_CLIPS.walk, weight: moving * (1 - running) },
          { clip: HERO_CLIPS.run, weight: moving * running },
        ],
        { transition: 0.15 },
      );
    } else if (this.#playing !== this.state) {
      this.#playing = this.state;
      const clip = HERO_CLIPS[action];
      const lasts = this.state === "climb" ? this.#climbSeconds : (ACTION_SECONDS[this.state] ?? 0);
      character.play(clip, {
        fade: 0.08,
        mode: LOOPED.has(this.state) ? "loop" : "once",
        ...(lasts > 0 ? { speed: character.clip(clip).duration / lasts } : {}),
      });
      if (lasts > 0 && !LOOPED.has(this.state))
        this.#oneShot = { clip, frames: 0, lastDt: dt, needed: lasts, ran: 0 };
    } else if (this.#oneShot.clip === HERO_CLIPS[action]) {
      this.#oneShot.frames += 1;
      this.#oneShot.lastDt = dt;
      this.#oneShot.ran += dt;
    }
    character.update(dt);
  }

  /** The last one-shot action and whether its whole clip ran before the state ended (one step of slack). */
  get animation(): { advancedFrames: number; current: string; finished: boolean } {
    const { clip, frames, lastDt, needed, ran } = this.#oneShot;
    return {
      advancedFrames: frames,
      current: clip === "" ? (this.rig.character.current ?? "") : clip,
      finished: clip !== "" && ran + lastDt >= needed - 1e-6,
    };
  }

  /** The stride report, and the foot speed it implies over the ground speed: 1 is no skating. */
  #strideReport(): Record<string, unknown> {
    const stride = this.rig.character.stride;
    const feet = stride.clipGroundSpeed * stride.rate;
    const footRatio = stride.groundSpeed > 0.5 ? feet / stride.groundSpeed : 1;
    return {
      ...stride,
      clip: this.rig.character.current ?? "none",
      footRatio,
      inBand: Math.abs(footRatio - 1) <= 0.1,
    };
  }

  #begin(state: HeroState): void {
    this.state = state;
    this.#timer = 0;
    if (state === "slash") {
      this.slashes += 1;
      // Inside the window the chain climbs 1, 2, 3; the swing after the finisher starts over.
      this.combo =
        this.#comboLeft > 0 && this.combo < ADVENTURE_FEEL.comboFinisherAt ? this.combo + 1 : 1;
      if (this.combo === ADVENTURE_FEEL.comboFinisherAt) this.finishers += 1;
      this.#comboLeft = 0;
      this.#hitThisSlash.clear();
    } else if (state === "charge") this.charge = 0;
    else if (state === "spin") {
      this.#strong = this.charge >= ADVENTURE_FEEL.chargeStrongFrom;
      this.spins += 1;
      if (this.#strong) this.strongSpins += 1;
      this.#hitThisSlash.clear();
      this.#invulnerable = Math.max(this.#invulnerable, ADVENTURE_FEEL.spinInvulnerable);
    }
  }

  /**
   * The ledge test: while she pushes into a wall, a ray finds its face and a ray down finds its top.
   * The height picks a hop (a jump over it), a step-up or a hanging pull-up.
   */
  #ledge(ctx: GameCtx, dt: number, stick: number, body: CharacterBody3D): void {
    const feel = ADVENTURE_FEEL;
    const forward = this.forward;
    const feet = this.mesh.position.y - FOOT_OFFSET;
    const pushing =
      stick > 0.1 &&
      this.wish.lengthSq() > 1e-4 &&
      this.wish.clone().normalize().dot(forward) > 0.7;
    const space = ctx.physics.directSpaceState;
    const at = this.mesh.position;
    const wall = pushing
      ? space.intersectRay({
          collisionMask: LAYER.world,
          from: { x: at.x, y: feet + 0.2, z: at.z },
          to: {
            x: at.x + forward.x * (CAPSULE.radius + 0.25),
            y: feet + 0.2,
            z: at.z + forward.z * (CAPSULE.radius + 0.25),
          },
        })
      : undefined;
    // A wall faces her within 45 degrees of head-on; a floor or slope is no wall.
    if (
      wall === undefined ||
      wall.normal.y > 0.5 ||
      -(wall.normal.x * forward.x + wall.normal.z * forward.z) < Math.cos(45 * DEG)
    ) {
      this.#push = 0;
      return;
    }
    const reachX = at.x + forward.x * (wall.distance + 0.1);
    const reachZ = at.z + forward.z * (wall.distance + 0.1);
    const top = space.intersectRay({
      collisionMask: LAYER.world,
      from: { x: reachX, y: feet + feel.ledgeMax + 0.05, z: reachZ },
      to: { x: reachX, y: feet, z: reachZ },
    });
    const height = top === undefined ? 0 : feel.ledgeMax + 0.05 - top.distance;
    if (
      top === undefined ||
      top.normal.y < 0.7 ||
      height < feel.ledgeIgnore ||
      height > feel.ledgeMax
    ) {
      this.#push = 0;
      return;
    }
    this.ledgeHeight = Math.round(height * 1000) / 1000;
    this.#push += dt;
    if (height < feel.ledgeStepFrom) {
      if (this.#push < feel.hopPushDelay) return;
      // A hop: launch from the ledge height and move forward over the lip.
      this.#begin("hop");
      const units = height / OOT_UNIT;
      body.velocity.y = mps(feel.hopLaunchPerUnit * units + feel.hopLaunchBase);
      body.velocity.x = forward.x * mps(feel.hopForwardUnits);
      body.velocity.z = forward.z * mps(feel.hopForwardUnits);
      this.ledgeHops += 1;
    } else {
      if (this.#push < feel.climbPushDelay) return;
      this.#begin("climb");
      const hang = height >= feel.ledgeHangFrom;
      this.#climbSeconds = hang
        ? feel.hangSeconds
        : height >= feel.ledgeTallFrom
          ? feel.tallSeconds
          : feel.stepSeconds;
      if (hang) this.pullUps += 1;
      else this.stepUps += 1;
      this.#climbFrom.copy(this.mesh.position);
      this.#climbTo.set(
        at.x + forward.x * (wall.distance + CAPSULE.radius + 0.1),
        feet + height + FOOT_OFFSET + 0.02,
        at.z + forward.z * (wall.distance + CAPSULE.radius + 0.1),
      );
    }
    this.#push = 0;
  }

  #end(speed: number): void {
    this.state = "idle";
    this.#timer = 0;
    this.#speed = speed;
  }

  #strike(
    ctx: GameCtx,
    targets: readonly ITarget[],
    blow: { readonly arc: number; readonly damage: number; readonly reach: number },
  ): void {
    const hits = ctx.physics.directSpaceState.intersectShape({
      collisionMask: LAYER.foe,
      maxResults: 8,
      position: this.mesh.position,
      shape: CollisionShape3D.sphere(blow.reach + 1),
    });
    const forward = this.forward;
    for (const hit of hits) {
      const target = targets.find((candidate) => candidate.bodyId === hit.body.id);
      if (target === undefined || !target.alive || this.#hitThisSlash.has(target)) continue;
      const to = new Vector3().subVectors(target.mesh.position, this.mesh.position).setY(0);
      // The reach is measured to the target's surface, the arc from the hero's facing.
      if (to.length() - target.radius > blow.reach) continue;
      if (forward.dot(to.normalize()) < Math.cos(blow.arc / 2)) continue;
      this.#hitThisSlash.add(target);
      // Where the blade met it: its surface toward the hero, at her chest. The effects fire here.
      this.strikeAt.copy(target.mesh.position).addScaledVector(to, -target.radius);
      this.strikeAt.y = this.mesh.position.y + 0.35;
      if (target.hurt(blow.damage, this.mesh.position)) this.slashHits += 1;
    }
  }
}

function approach(current: number, target: number, step: number): number {
  const delta = target - current;
  return Math.abs(delta) <= step ? target : current + Math.sign(delta) * step;
}
