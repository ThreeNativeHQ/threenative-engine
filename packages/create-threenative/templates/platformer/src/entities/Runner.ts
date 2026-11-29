import { type ICtx, SkeletalMesh3D, normaliseToMetres } from "@threenative/core";
import { CharacterBody3D, CollisionShape3D, type IPhysicsContext } from "@threenative/physics";
import { type AnimationClip, Box3, Group, MathUtils, type Object3D, Vector3 } from "three";
import { runnerMaterial } from "../render/materials.js";
import type { ITouchInput } from "../render/touch-layout.js";
import type { GameState } from "../state.js";

export type GameCtx = ICtx<GameState, IPhysicsContext>;

/** What `ctx.assets.model("mannequin-combat.glb")` hands back. */
export interface IMannequin {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

/** A ray against the static world: the nearest hit's point and unit normal, or undefined. */
export type WorldRay = (
  from: Vector3,
  to: Vector3,
) => { readonly normal: Vector3; readonly point: Vector3 } | undefined;

/**
 * The capsule's half-height and radius, and therefore how far the rig's feet sit below the body
 * origin. A `CollisionShape3D` capsule is centred on the body's origin, at the runner's waist, so
 * the figure is pushed down by exactly this much or it floats a body-length above every surface.
 * The two add up to the 1.8 m the mannequin is scaled to.
 */
const CAPSULE = { halfHeight: 0.6, radius: 0.3 } as const;
export const FOOT_OFFSET = CAPSULE.halfHeight + CAPSULE.radius;

/**
 * The scale from the reference to this kit: 1 reference unit is 1 cm and the reference runs at
 * 30 Hz, so a speed in units per frame is `x * 0.3` m/s. The reference's single jump (42) is
 * 12.6 m/s, this kit's `jumpSpeed` is 13.5, and every reference number below is used as it is,
 * unscaled, so the ratios between the moves stay the reference's.
 */
const SM64 = 0.3;
const REFERENCE_HZ = 30;

/**
 * The runner's feel, in metres and seconds.
 *
 * These are the numbers the whole route is balanced around, so they live in one table where a
 * change is visible instead of scattered through the step. Coyote 0.12 s is 7 ticks at the fixed
 * step: `playtests/coyote.playtest.json` runs off the ledge at x=30, waits 4 ticks and jumps,
 * which is inside the window with margin. Change the window and change that wait with it.
 * A value with no sm64 citation (run, gravity, coyote, buffer, dash, stomp, hurt) is this kit's
 * own tuning, not borrowed from a reference card.
 */
export const RUNNER_FEEL = {
  /** Air control is this fraction of ground acceleration. */
  airAcceleration: 0.55,
  blinkRate: 14,
  coyoteTime: 0.12,
  dashCooldown: 0.55,
  dashSpeed: 18,
  dashTime: 0.22,
  groundAcceleration: 60,
  gravity: -38,
  invulnerabilityTime: 1.3,
  /** The second jump, out of the air, at 88% of the first. */
  jumpBoost: 0.88,
  jumpBuffer: 0.16,
  jumpSpeed: 13.5,
  maxFallSpeed: 34,
  runSpeed: 9.5,
  /** Sideways speed is 0.75 of forward: the route is a line, not a field. */
  strafeScale: 0.75,
  stompBounce: 12,
  /** Below this the runner has fallen out of the world and the checkpoint takes over. */
  killPlane: -28,
  zMax: 5.2,
  zMin: -6.2,

  /**
   * The ground jump chain. A jump pressed this soon after landing from a jump is the next one:
   * single, double, triple. The window is this kit's value, near the reference's 4 landing frames
   * plus its 5-frame chain timer at 30 Hz (mario_actions_moving.c:26-52, mario.c:1030-1065).
   */
  chainWindow: 0.3,
  /** The chained double jump's rise: 52 units/frame, the reference's second jump (kit value). */
  doubleJumpSpeed: 52 * SM64,
  /** Third jump of the chain: launch 69 units/frame, sm64 mario.c:797. */
  tripleJumpSpeed: 69 * SM64,
  /** The triple jump retains 80 percent of the forward speed, sm64 mario.c:798. */
  tripleForwardKeep: 0.8,
  /** The triple needs this forward speed at take-off, 20 units/frame, sm64 mario.c:1051. */
  tripleMinSpeed: 20 * SM64,

  /** A crouch slide starts at this speed and a jump inside its window is a long jump. */
  slideMinSpeed: 10 * SM64, // 10 units/frame, sm64 mario_actions_moving.c:1462
  slideWindow: 30 / REFERENCE_HZ, // 30 frames at 30 Hz, sm64 mario_actions_moving.c:1459
  /** How fast a slide loses speed (kit value, the reference's friction is surface-dependent). */
  slideDecel: 6,
  longJumpSpeed: 30 * SM64, // launch 30 units/frame, sm64 mario.c:865
  longJumpScale: 1.5, // forward speed x1.5, sm64 mario.c:870
  longJumpMaxSpeed: 48 * SM64, // capped at 48 units/frame, sm64 mario.c:870
  /** The long jump floats: half the ordinary gravity (kit value). */
  longJumpGravityScale: 0.5,

  /** A hit on a wall at this speed or more bounces off and opens the kick window: 16 units/frame, sm64 mario_actions_airborne.c:391. */
  wallHitSpeed: 16 * SM64,
  /** Early window 2 frames (airborne.c:1314) plus the 5-frame kick timer (airborne.c:1321). */
  wallKickWindow: (2 + 5) / REFERENCE_HZ,
  wallKickSpeed: 62 * SM64, // launch 62 units/frame, sm64 mario.c:830
  wallKickForward: 24 * SM64, // forward speed at least 24 units/frame, sm64 mario.c:832
  /** How far past the capsule a wall still counts as touched, metres. */
  wallReach: 0.25,

  /** The ground pound hangs 10 frames, rising by 20, 18, ... 2 units a frame, sm64 airborne.c:925-926. */
  poundHang: 10 / REFERENCE_HZ,
  poundRiseStart: 20,
  poundRiseDecay: 2,
  poundSpeed: 50 * SM64, // slam at -50 units/frame, sm64 mario_actions_airborne.c:934
  /** How long the runner stays down after the slam, and how far the shock reaches (kit values). */
  poundRecover: 0.3,
  poundRadius: 2.5,

  /** Held after a hit and before a respawn: the length of the flinch and of the fall. */
  hurtTime: 0.33,
  deathTime: 1.6,
} as const;

/** The clips `assets/mannequin-combat.glb` ships, by the action this file plays them under. */
const CLIPS = {
  dash: "Sprint_Loop",
  dead: "Death01",
  fall: "Jump_Loop",
  hurt: "Hit_Chest",
  idle: "Idle_Loop",
  jump: "Jump_Start",
  land: "Jump_Land",
  pound: "Crouch_Idle_Loop",
  roll: "Roll",
  run: "Jog_Fwd_Loop",
  slide: "Crouch_Fwd_Loop",
  slideStill: "Crouch_Idle_Loop",
} as const;

export type RunnerState =
  | "dash"
  | "dead"
  | "double"
  | "fall"
  | "idle"
  | "jump"
  | "longJump"
  | "pound"
  | "poundLand"
  | "run"
  | "slide"
  | "triple"
  | "wallHit"
  | "wallKick";

/** Actions that leave the ground with a held horizontal launch the stick only nudges. */
const COMMITTED: ReadonlySet<RunnerState> = new Set(["longJump", "triple", "wallKick"]);

/** States that end themselves, or on a landing: the stick and the speed do not pick them. */
const OWNED: ReadonlySet<RunnerState> = new Set([
  "dead",
  "longJump",
  "pound",
  "poundLand",
  "slide",
  "triple",
  "wallHit",
  "wallKick",
]);

const _from = new Vector3();
const _to = new Vector3();

export class Runner {
  /** The body object. Its origin is the runner's waist, because that is what a capsule is centred on. */
  readonly mesh = new Group();
  #body: CharacterBody3D | undefined;
  readonly character: SkeletalMesh3D;
  readonly tags = ["player"];
  coyoteJumps = 0;
  dashes = 0;
  doubles = 0;
  jumps = 0;
  longJumps = 0;
  pounds = 0;
  triples = 0;
  wallKicks = 0;
  /** Set on the tick a ground pound lands; `takeImpact` reads and clears it. */
  #impact = false;
  state: RunnerState = "idle";
  /** The widest horizontal distance of the last long jump, and the apex of the last triple jump. */
  longJumpDistance = 0;
  tripleApex = 0;
  wallKickRise = 0;
  readonly #figure = new Group();
  readonly #ray: WorldRay;
  #groundY = 0;
  #coyote = 0;
  #buffered = 0;
  #airJumpUsed = false;
  #dashTimer = 0;
  #dashCooldown = 0;
  #chainStage = 0;
  #chainTimer = 0;
  #actionTime = 0;
  #slideTime = 0;
  #poundTime = 0;
  #wallTimer = 0;
  #wallLatch = false;
  #hurtTimer = 0;
  #deadTimer = 0;
  #airKind: RunnerState = "fall";
  #airTime = 0;
  #launchSpeed = 0;
  #takeoff = new Vector3();
  #peak = 0;
  #heading = Math.PI / 2;
  #clip = "";
  #serial = 0;
  readonly #wants = new Vector3();
  readonly #dashDirection = new Vector3();
  readonly #slideDirection = new Vector3(1, 0, 0);
  readonly #wallNormal = new Vector3();
  readonly #clipDuration = new Map<string, number>();

  constructor(ctx: GameCtx, model: IMannequin, spawn: Vector3, ray: WorldRay) {
    this.#ray = ray;
    this.character = new SkeletalMesh3D({
      clips: model.animations,
      requiredClips: Object.values(CLIPS),
      source: model.scene,
      // The body is the stride root: the run clip plays at the rate the ground it covers asks for.
      strideRoot: this.mesh,
    });
    for (const clip of model.animations) this.#clipDuration.set(clip.name, clip.duration);
    // A skinned figure is measured from its origin to its crown joint, `Head`: 1.545 m at that
    // joint puts the top of the head at 1.8 m, the height the capsule is built for.
    normaliseToMetres(this.character.root, { axis: "height", metres: 1.545 });
    this.character.root.traverse((object) => {
      object.castShadow = true;
      const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
      if (mesh.isSkinnedMesh === true) mesh.material = runnerMaterial;
    });
    this.#figure.add(this.character.root);
    this.mesh.add(this.#figure);
    // Measured, not guessed: the figure sinks by the distance from its own origin to its lowest
    // posed point, so the soles meet the bottom of the capsule.
    const soles = new Box3().setFromObject(this.#figure, true).min.y;
    this.#figure.position.y = -FOOT_OFFSET - 0.01 - soles;
    this.mesh.position.copy(spawn);
    this.#groundY = spawn.y - FOOT_OFFSET;
    ctx.add(this.mesh);
    this.#play("idle");
  }

  /**
   * Builds the body in `Play.enter()`: Rapier initializes while the scene loads, so `ctx.physics`
   * exists only from `enter()` on (TN_PHYSICS_NOT_READY). The body starts where `load()` or a
   * scenario's `setup.place` left the mesh.
   */
  attach(ctx: GameCtx): void {
    this.#body ??= new CharacterBody3D({
      autostep: { maxHeight: 0.4, minWidth: 0.2 },
      collisionMask: 0xffff,
      entity: "player",
      gravity: RUNNER_FEEL.gravity,
      maxFallSpeed: RUNNER_FEEL.maxFallSpeed,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.capsule(CAPSULE.halfHeight, CAPSULE.radius),
      // Sticking to a downslope is what makes a dash across the islands land instead of skipping.
      snapToGround: 0.4,
    });
    this.#figure.rotation.y = this.#heading;
  }

  /** The capsule body, from `attach()` on. */
  get body(): CharacterBody3D {
    if (this.#body === undefined)
      throw new Error("Runner.body is built by attach() in Play.enter().");
    return this.#body;
  }

  /** The height of the last surface the runner stood on, at its feet. */
  get groundY(): number {
    return this.#groundY;
  }

  /** The body's origin is its waist, so the runner's centre of mass is the body's origin. */
  get centre(): Vector3 {
    return this.mesh.position;
  }

  /** True while the runner is out of play: dying, until the checkpoint puts it back. */
  get dead(): boolean {
    return this.state === "dead";
  }

  /** True once after a ground pound lands: the scene turns it into a shock around the runner. */
  takeImpact(): boolean {
    const impact = this.#impact;
    this.#impact = false;
    return impact;
  }

  update(ctx: GameCtx, dt: number, touch?: ITouchInput): void {
    this.#dashTimer = Math.max(0, this.#dashTimer - dt);
    this.#dashCooldown = Math.max(0, this.#dashCooldown - dt);
    this.#coyote = Math.max(0, this.#coyote - dt);
    this.#buffered = Math.max(0, this.#buffered - dt);
    this.#chainTimer = Math.max(0, this.#chainTimer - dt);
    this.#wallTimer = Math.max(0, this.#wallTimer - dt);
    this.#hurtTimer = Math.max(0, this.#hurtTimer - dt);
    this.#actionTime += dt;
    const move = ctx.input.vector("move");
    this.#wants.set(move.x, 0, -move.y);
    if (touch !== undefined) {
      this.#wants.x += touch.move.x;
      this.#wants.z -= touch.move.y;
    }
    if (this.#wants.lengthSq() > 1) this.#wants.normalize();
    if (ctx.input.justPressed("jump") || touch?.jumpPressed === true)
      this.#buffered = RUNNER_FEEL.jumpBuffer;
    const keys = {
      crouchHeld: ctx.input.pressed("crouch") || touch?.crouchHeld === true,
      crouchPressed: ctx.input.justPressed("crouch") || touch?.crouchPressed === true,
      dashPressed: ctx.input.justPressed("dash") || touch?.dashPressed === true,
    };
    this.body.gravity =
      RUNNER_FEEL.gravity * (this.state === "longJump" ? RUNNER_FEEL.longJumpGravityScale : 1);

    if (this.state === "dead") this.#stepDead(dt);
    else {
      // A ground pound lands in its own step: it counts the slam and starts the recovery.
      if (
        this.body.grounded &&
        this.body.velocity.y <= 0 &&
        !this.#onGround() &&
        this.state !== "pound"
      )
        this.#land();
      if (this.body.grounded) {
        this.#coyote = RUNNER_FEEL.coyoteTime;
        this.#airJumpUsed = false;
        this.#groundY = this.mesh.position.y - FOOT_OFFSET;
      } else this.#airTime += dt;
      this.#step(dt, keys);
    }
    this.body.moveAndSlide(dt);
    // The route is a line: the authored ground is 13 m wide and the runner is not going for a walk
    // in the clouds, so the sideways axis is clamped rather than left to a wall 60 m away.
    const z = this.mesh.position.z;
    if (z < RUNNER_FEEL.zMin || z > RUNNER_FEEL.zMax)
      this.mesh.position.z = MathUtils.clamp(z, RUNNER_FEEL.zMin, RUNNER_FEEL.zMax);
    this.#peak = Math.max(this.#peak, this.mesh.position.y);
    this.#face(dt);
    this.#animate(dt);
  }

  /** The stomp bounce: one jump, and no coyote window for the frames it spends rising. */
  bounce(): void {
    this.body.velocity.y = RUNNER_FEEL.stompBounce;
    this.#coyote = 0;
    this.#buffered = 0;
    this.#leaveGround("jump");
    this.#enter("jump");
  }

  /** A walker hit: the flinch clip plays over the knock-back the checkpoints apply. */
  flinch(): void {
    if (this.state === "dead") return;
    this.#hurtTimer = RUNNER_FEEL.hurtTime;
    this.#serial += 1;
  }

  /** Out of hearts: the fall plays through, then `dieDone` says the checkpoint may take over. */
  die(): void {
    this.#enter("dead");
    this.#deadTimer = RUNNER_FEEL.deathTime;
    this.body.velocity.set(0, 0, 0);
  }

  /** True once the death clip has had its time. */
  get dieDone(): boolean {
    return this.state === "dead" && this.#deadTimer <= 0;
  }

  teleport(position: Vector3): void {
    this.body.teleport(position);
    this.recover();
  }

  /** After a respawn: the body is already at the checkpoint, so drop every timer and fall in. */
  recover(): void {
    this.body.velocity.set(0, 0, 0);
    this.#groundY = this.mesh.position.y - FOOT_OFFSET;
    this.#dashTimer = 0;
    this.#dashCooldown = 0;
    this.#chainTimer = 0;
    this.#wallTimer = 0;
    this.#hurtTimer = 0;
    this.#leaveGround("fall");
    this.#enter("fall");
  }

  /** Blinks while invulnerable; the frames it does not draw are the ones that read as a flicker. */
  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  debug(): Record<string, unknown> {
    return {
      chain: this.#chainTimer > 0 ? this.#chainStage : 0,
      clip: this.character.current ?? "",
      coyoteJumps: this.coyoteJumps,
      dashes: this.dashes,
      doubles: this.doubles,
      grounded: this.#body?.grounded ?? false,
      groundY: this.#groundY,
      jumps: this.jumps,
      longJumpDistance: this.longJumpDistance,
      longJumps: this.longJumps,
      pounds: this.pounds,
      position: this.mesh.position.toArray(),
      speed:
        this.#body === undefined ? 0 : Math.hypot(this.#body.velocity.x, this.#body.velocity.z),
      state: this.state,
      tripleApex: this.tripleApex,
      triples: this.triples,
      velocity: this.#body?.velocity.toArray() ?? [0, 0, 0],
      wallKickRise: this.wallKickRise,
      wallKicks: this.wallKicks,
    };
  }

  dispose(): void {
    this.#body?.dispose();
    this.mesh.removeFromParent();
  }

  /** Whether the current action is one the ground carries. */
  #onGround(): boolean {
    return (
      this.state === "idle" ||
      this.state === "run" ||
      this.state === "dash" ||
      this.state === "slide" ||
      this.state === "poundLand"
    );
  }

  #enter(state: RunnerState): void {
    this.state = state;
    this.#actionTime = 0;
    this.#serial += 1;
  }

  #step(dt: number, keys: IKeys): void {
    const feel = RUNNER_FEEL;
    const grounded = this.body.grounded;
    if (this.state === "poundLand") {
      this.body.velocity.set(0, this.body.velocity.y, 0);
      if (this.#actionTime >= feel.poundRecover) this.#enter("idle");
      return;
    }
    if (this.state === "pound") {
      this.#stepPound(dt);
      return;
    }
    if (!grounded && this.#onGround()) {
      // Walked off an edge: a fall that keeps the ground speed, with the coyote window still open.
      this.#leaveGround("fall");
      this.#enter("fall");
    }
    if (keys.crouchPressed && !grounded && this.#airTime > 0.08 && this.state !== "wallHit") {
      this.#startPound();
      return;
    }
    if (grounded && keys.crouchHeld && this.state !== "slide") this.#startSlide();
    if (this.state === "slide" && !(grounded && keys.crouchHeld)) this.#enter("idle");
    if (
      keys.dashPressed &&
      this.#dashCooldown <= 0 &&
      this.#dashTimer <= 0 &&
      this.state !== "slide"
    )
      this.#startDash();
    if (this.state === "wallHit" && this.#wallTimer <= 0) this.#enter("fall");

    if (this.state === "slide") this.#driveSlide(dt);
    else if (this.#dashTimer > 0) this.#driveDash();
    else if (this.state !== "wallHit") this.#driveWalk(dt);
    // A jump ends the dash and keeps its speed: left running, the next dash tick zeroed the rise
    // and the jump was spent without leaving the ground.
    if (this.#tryJump()) this.#dashTimer = 0;
    if (!this.body.grounded && this.state !== "wallHit") this.#probeWall();
    if (COMMITTED.has(this.state)) this.#holdAir(dt);
    this.#applyState();
  }

  /** The ground and air states the stick and the speed decide; every move owns its own state. */
  #applyState(): void {
    const s = this.state;
    if (OWNED.has(s)) return;
    if (this.#dashTimer > 0) {
      if (s !== "dash") this.#enter("dash");
      return;
    }
    // `grounded` is last step's answer, so on the first tick of a jump it still reads true while
    // the runner is already rising: a rise means airborne.
    if (!this.body.grounded || this.body.velocity.y > 0.5) {
      if (s === "jump" || s === "double") {
        if (this.body.velocity.y <= 0.2) this.#enter("fall");
      } else if (s !== "fall") this.#enter("fall");
      return;
    }
    const next = Math.hypot(this.body.velocity.x, this.body.velocity.z) > 0.6 ? "run" : "idle";
    if (s !== next) this.#enter(next);
  }

  /** Records the take-off, so the landing can measure the flight. */
  #leaveGround(kind: RunnerState): void {
    this.#airKind = kind;
    this.#airTime = 0;
    this.#takeoff.copy(this.mesh.position);
    this.#peak = this.mesh.position.y;
    this.#wallLatch = false;
    this.#launchSpeed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
  }

  /** Touchdown: records what the flight measured and opens the chain for the next jump. */
  #land(): void {
    const kind = this.#airKind;
    const travelled = _to.subVectors(this.mesh.position, this.#takeoff).setY(0).length();
    if (kind === "longJump") this.longJumpDistance = travelled;
    if (kind === "triple") this.tripleApex = this.#peak - this.#takeoff.y;
    if (kind === "wallKick") this.wallKickRise = this.#peak - this.#takeoff.y;
    this.#wallLatch = false;
    this.#airTime = 0;
    this.#chainStage = kind === "jump" ? 1 : kind === "double" ? 2 : 0;
    this.#chainTimer = this.#chainStage > 0 ? RUNNER_FEEL.chainWindow : 0;
    this.#airKind = "fall";
    this.#enter(Math.hypot(this.body.velocity.x, this.body.velocity.z) > 0.6 ? "run" : "idle");
  }

  #startSlide(): void {
    const speed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    if (speed > 0.1)
      this.#slideDirection.set(this.body.velocity.x / speed, 0, this.body.velocity.z / speed);
    this.#slideTime = 0;
    this.#enter("slide");
  }

  /** The crouch slide: speed bleeds off along the direction it started, with no steering. */
  #driveSlide(dt: number): void {
    this.#slideTime += dt;
    const speed = Math.max(
      0,
      Math.hypot(this.body.velocity.x, this.body.velocity.z) - RUNNER_FEEL.slideDecel * dt,
    );
    this.body.velocity.x = this.#slideDirection.x * speed;
    this.body.velocity.z = this.#slideDirection.z * speed;
  }

  #startDash(): void {
    if (this.#wants.lengthSq() > 0.01) this.#dashDirection.copy(this.#wants);
    else this.#dashDirection.set(Math.sin(this.#heading), 0, Math.cos(this.#heading));
    this.#dashTimer = RUNNER_FEEL.dashTime;
    this.#dashCooldown = RUNNER_FEEL.dashCooldown;
    this.dashes += 1;
    this.#enter("dash");
  }

  #driveDash(): void {
    this.body.velocity.set(
      this.#dashDirection.x * RUNNER_FEEL.dashSpeed,
      0,
      this.#dashDirection.z * RUNNER_FEEL.dashSpeed,
    );
  }

  #driveWalk(dt: number): void {
    const airborne = !this.body.grounded;
    if (airborne && COMMITTED.has(this.state)) return;
    const acceleration =
      RUNNER_FEEL.groundAcceleration * (airborne ? RUNNER_FEEL.airAcceleration : 1) * dt;
    this.body.velocity.x = approach(
      this.body.velocity.x,
      this.#wants.x * RUNNER_FEEL.runSpeed,
      acceleration,
    );
    this.body.velocity.z = approach(
      this.body.velocity.z,
      this.#wants.z * RUNNER_FEEL.runSpeed * RUNNER_FEEL.strafeScale,
      acceleration,
    );
  }

  /**
   * A committed jump keeps the speed it launched with: the stick only turns it, at a quarter of the
   * ordinary air control, and an idle stick holds it.
   */
  #holdAir(dt: number): void {
    if (this.#wants.lengthSq() < 0.01) return;
    const accel = RUNNER_FEEL.groundAcceleration * RUNNER_FEEL.airAcceleration * 0.25 * dt;
    this.body.velocity.x = approach(this.body.velocity.x, this.#wants.x * this.#launchSpeed, accel);
    this.body.velocity.z = approach(
      this.body.velocity.z,
      this.#wants.z * this.#launchSpeed * RUNNER_FEEL.strafeScale,
      accel,
    );
  }

  /** Which jump a press makes now. Returns true when the runner left the ground. */
  #tryJump(): boolean {
    if (this.#buffered <= 0) return false;
    const feel = RUNNER_FEEL;
    // A press at a wall is a kick, always: it beats the air jump while the window is open.
    if (this.state === "wallHit" && this.#wallTimer > 0) {
      this.#wallKick();
      return true;
    }
    const speed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    // The slide is the long jump's run-up: a jump inside its window, at speed, is the long jump.
    if (
      this.state === "slide" &&
      this.#slideTime <= feel.slideWindow &&
      speed >= feel.slideMinSpeed
    ) {
      this.#longJump(speed);
      return true;
    }
    if (this.#coyote > 0) {
      const chained = this.#chainTimer > 0;
      this.#buffered = 0;
      this.#coyote = 0;
      this.coyoteJumps += 1;
      this.jumps += 1;
      if (chained && this.#chainStage === 2 && speed > feel.tripleMinSpeed) this.#triple(speed);
      else if (chained && this.#chainStage === 1) this.#double();
      else this.#single();
      this.#chainTimer = 0;
      return true;
    }
    if (this.#airJumpUsed || this.state === "wallHit") return false;
    this.body.velocity.y = feel.jumpSpeed * feel.jumpBoost;
    this.#buffered = 0;
    this.#airJumpUsed = true;
    this.jumps += 1;
    this.#enter("jump");
    return true;
  }

  #single(): void {
    this.body.velocity.y = RUNNER_FEEL.jumpSpeed;
    this.#leaveGround("jump");
    this.#enter("jump");
  }

  #double(): void {
    this.body.velocity.y = RUNNER_FEEL.doubleJumpSpeed;
    this.doubles += 1;
    this.#leaveGround("double");
    this.#enter("double");
  }

  #triple(speed: number): void {
    const keep = RUNNER_FEEL.tripleForwardKeep;
    this.body.velocity.x *= keep;
    this.body.velocity.z *= keep;
    this.body.velocity.y = RUNNER_FEEL.tripleJumpSpeed;
    this.triples += 1;
    this.#leaveGround("triple");
    this.#launchSpeed = speed * keep;
    this.#enter("triple");
  }

  #longJump(speed: number): void {
    const feel = RUNNER_FEEL;
    const along = Math.min(feel.longJumpMaxSpeed, speed * feel.longJumpScale);
    this.body.velocity.x = this.#slideDirection.x * along;
    this.body.velocity.z = this.#slideDirection.z * along;
    this.body.velocity.y = feel.longJumpSpeed;
    this.#buffered = 0;
    this.#coyote = 0;
    this.longJumps += 1;
    this.jumps += 1;
    this.#leaveGround("longJump");
    this.#launchSpeed = along;
    this.#enter("longJump");
  }

  /**
   * One ray along the horizontal travel finds the wall. A fast enough hit bounces the runner off,
   * stops its rise and opens the kick window; a press inside it is the kick.
   */
  #probeWall(): void {
    const vx = this.body.velocity.x;
    const vz = this.body.velocity.z;
    const speed = Math.hypot(vx, vz);
    if (speed < 0.5) return;
    _from.copy(this.mesh.position);
    _to
      .set(vx / speed, 0, vz / speed)
      .multiplyScalar(CAPSULE.radius + RUNNER_FEEL.wallReach)
      .add(_from);
    const hit = this.#ray(_from, _to);
    if (hit === undefined || Math.abs(hit.normal.y) > 0.3) {
      this.#wallLatch = false;
      return;
    }
    if (this.#wallLatch || speed < RUNNER_FEEL.wallHitSpeed) return;
    this.#wallLatch = true;
    this.#wallTimer = RUNNER_FEEL.wallKickWindow;
    this.#wallNormal.set(hit.normal.x, 0, hit.normal.z).normalize();
    this.body.velocity.set(
      this.#wallNormal.x * 1.2,
      Math.min(0, this.body.velocity.y),
      this.#wallNormal.z * 1.2,
    );
    this.#enter("wallHit");
  }

  /** Kick off the wall: away along its normal, fast and high, and the air jump is back. */
  #wallKick(): void {
    const feel = RUNNER_FEEL;
    this.#buffered = 0;
    this.#airJumpUsed = false;
    this.wallKicks += 1;
    this.body.velocity.set(
      this.#wallNormal.x * feel.wallKickForward,
      feel.wallKickSpeed,
      this.#wallNormal.z * feel.wallKickForward,
    );
    this.#wallTimer = 0;
    this.#leaveGround("wallKick");
    this.#launchSpeed = feel.wallKickForward;
    this.#enter("wallKick");
  }

  #startPound(): void {
    this.#poundTime = 0;
    this.#airKind = "pound";
    this.#enter("pound");
    this.body.velocity.x = 0;
    this.body.velocity.z = 0;
  }

  /** The reference's ground pound: hang while rising by a shrinking offset, then slam down. */
  #stepPound(dt: number): void {
    const feel = RUNNER_FEEL;
    this.#poundTime += dt;
    this.body.gravity = 0;
    this.body.velocity.x = 0;
    this.body.velocity.z = 0;
    const frame = Math.floor(this.#poundTime * REFERENCE_HZ);
    if (this.#poundTime < feel.poundHang) {
      const offset = Math.max(0, feel.poundRiseStart - feel.poundRiseDecay * frame);
      this.body.velocity.y = offset * 0.01 * REFERENCE_HZ;
    } else this.body.velocity.y = -feel.poundSpeed;
    if (this.body.grounded && this.#poundTime > 0.05) {
      this.pounds += 1;
      this.#impact = true;
      this.body.velocity.y = 0;
      this.#airKind = "fall";
      this.#enter("poundLand");
    }
  }

  /** The heading follows the horizontal velocity, or the stick when the runner stands still. */
  #face(dt: number): void {
    const vx = this.body.velocity.x;
    const vz = this.body.velocity.z;
    if (Math.hypot(vx, vz) > 0.5) this.#heading = Math.atan2(vx, vz);
    else if (this.#wants.lengthSq() > 0.04)
      this.#heading = Math.atan2(this.#wants.x, this.#wants.z);
    const turn =
      MathUtils.euclideanModulo(this.#heading - this.#figure.rotation.y + Math.PI, Math.PI * 2) -
      Math.PI;
    this.#figure.rotation.y += turn * Math.min(1, dt * 14);
  }

  #stepDead(dt: number): void {
    this.#deadTimer = Math.max(0, this.#deadTimer - dt);
    this.body.velocity.x = 0;
    this.body.velocity.z = 0;
  }

  /** Plays a clip once per action: a loop is keyed by its name, a one-shot by the action it began. */
  #play(
    key: keyof typeof CLIPS,
    options: { readonly hold?: number; readonly loop?: boolean } = {},
  ): void {
    const clip = CLIPS[key];
    const id = options.loop === false ? `${clip}#${this.#serial}` : clip;
    if (id === this.#clip) return;
    this.#clip = id;
    const duration = this.#clipDuration.get(clip) ?? 0;
    const fit = options.hold !== undefined && duration > 0 ? duration / options.hold : undefined;
    this.character.play(clip, {
      fade: 0.12,
      mode: options.loop === false ? "once" : "loop",
      ...(fit === undefined ? {} : { speed: fit }),
    });
  }

  /** Every state plays one clip of the mannequin: loops for the ground, one-shots for the moves. */
  #animate(dt: number): void {
    const speed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    if (this.state === "dead") this.#play("dead", { loop: false });
    else if (this.#hurtTimer > 0) this.#play("hurt", { hold: RUNNER_FEEL.hurtTime, loop: false });
    else
      switch (this.state) {
        case "dash":
          this.#play("dash");
          break;
        case "slide":
          this.#play(speed > 0.5 ? "slide" : "slideStill");
          break;
        case "jump":
        case "double":
        case "wallKick":
          this.#play("jump", { hold: 0.45, loop: false });
          break;
        case "triple":
          this.#play("roll", { hold: 0.95, loop: false });
          break;
        case "wallHit":
          this.#play("hurt", { hold: RUNNER_FEEL.hurtTime, loop: false });
          break;
        case "pound":
          this.#play("pound");
          break;
        case "poundLand":
          this.#play("land", { hold: RUNNER_FEEL.poundRecover, loop: false });
          break;
        case "longJump":
        case "fall":
          this.#play("fall");
          break;
        case "run":
          this.#play("run");
          break;
        default:
          this.#play("idle");
      }
    this.character.update(dt);
  }
}

interface IKeys {
  readonly crouchHeld: boolean;
  readonly crouchPressed: boolean;
  readonly dashPressed: boolean;
}

function approach(current: number, target: number, maxDelta: number): number {
  const delta = target - current;
  return Math.abs(delta) <= maxDelta ? target : current + Math.sign(delta) * maxDelta;
}
