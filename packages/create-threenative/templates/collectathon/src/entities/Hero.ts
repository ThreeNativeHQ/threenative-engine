import { type ICtx, SkeletalMesh3D, normaliseToMetres } from "@threenative/core";
import { CharacterBody3D, CollisionShape3D, type IPhysicsContext } from "@threenative/physics";
import { type AnimationClip, Box3, Group, MathUtils, type Object3D, Vector3 } from "three";
import { dress, heroMaterial } from "../render/props.js";
import type { ITouchInput } from "../render/touch-layout.js";
import type { GameState } from "../state.js";

export type GameCtx = ICtx<GameState, IPhysicsContext>;

/** What `ctx.assets.model("mannequin-combat.glb")` hands back. */
export interface IMannequin {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

/**
 * The capsule, and so how far the rig's feet sit below the body origin. A `CollisionShape3D`
 * capsule is centred on the body's origin — the hero's waist — so the rig is pushed down by
 * `halfHeight + radius` or the hero floats a body-length above everything it lands on.
 */
const CAPSULE = { halfHeight: 0.45, radius: 0.35 } as const;
export const FOOT_OFFSET = CAPSULE.halfHeight + CAPSULE.radius;
/** The physics layer of the static world. Probes scan only it, so they never hit the hero. */
export const WORLD_LAYER = 1;
const HERO_LAYER = 2;

/**
 * The whole feel, in metres and seconds, from the 30 Hz reference (1 unit = 1 cm: units/frame
 * × 0.3 = m/s, units/frame² × 9 = m/s²). The course is laid out from this table, never the other
 * way round: change a number here and the gaps in `level/Course.ts` change their meaning. Each
 * number cites its sm64 decomp card (`n64decomp/sm64` at 9921382a, via the reverse-engineer MCP);
 * a number with no citation is this kit's own.
 */
export const HERO_FEEL = {
  /**
   * Target ground speed at full stick (kit value), and the speed nothing but a long jump or dive
   * exceeds: 48 units/frame, `mario.c:870` (long jump) and `mario.c:857` (dive).
   */
  runCap: 9.6,
  hardCap: 14.4,
  /** Ground acceleration toward the stick target: `runAccel - runDrag · speed` m/s². */
  runAccel: 9.9,
  runDrag: 0.7,
  /** Slowing down to a lower target. */
  overspeedDecel: 9,
  /** Stopping with the stick released (kit value: the reference's coast is longer). */
  stopDecel: 18,
  /** Face yaw approaches the stick yaw at this rate, rad/s (337.5 °/s). */
  turnRate: (337.5 * Math.PI) / 180,
  /** A stick this far from the facing, at speed, is a turn-around skid. */
  skidAngle: (100 * Math.PI) / 180,
  skidMinSpeed: 4.8,
  skidDecel: 36,
  gravity: 36,
  terminalFall: 22.5,
  /** Letting go of jump while still rising faster than this cuts the rise to a quarter. */
  jumpCutSpeed: 6,
  jumpCutFactor: 0.25,
  /** 42 units/frame, `mario.c:824`. */
  jumpSpeed: 12.6,
  /** Each running jump adds 0.25 of forward speed to its rise and keeps 0.8 of it (`mario.c:824-825`, `mario.c:786-787`). */
  jumpForwardLift: 0.25,
  jumpForwardKeep: 0.8,
  /** 52 units/frame, `mario.c:786`. */
  doubleJumpSpeed: 15.6,
  /** 69 units/frame, `mario.c:797`; kept 0.8 of the forward speed (`mario.c:798`). */
  tripleJumpSpeed: 20.7,
  /** The third jump needs 20 units/frame of forward speed, `mario.c:1051`. */
  tripleMinSpeed: 6,
  /**
   * A landing from a single jump, a fall or a side flip opens a double jump, and a landing from a
   * double opens a triple, for this long: the classic's 4 landing frames plus its 5-frame
   * double-jump timer at 30 Hz (sm64 decomp, mario_actions_moving.c:26-52 and :1767,
   * mario.c:1030-1065 and :1411).
   */
  chainWindow: 0.3,
  /**
   * A jump pressed this long before touchdown counts as pressed on landing, so a double tap that
   * comes a little early still chains. The classic has no such buffer: a press before touchdown
   * was simply lost, which is the miss players remember.
   */
  jumpBuffer: 0.12,
  /**
   * The air double jump, the owner's addition to the classic chain (2026-10-24): a second press
   * this long after take-off, from a single jump, a walk-off fall or a wall kick, rises again at
   * `jumpSpeed`. One per flight, back on a landing, a wall kick or a ledge grab. A press the
   * buffer would carry to touchdown stays the chain's.
   */
  airJumpGuard: 0.1,
  /** 62 units/frame up and 16 units/frame backward, `mario.c:793` and `mario.c:792`. */
  backflipSpeed: 18.6,
  backflipBack: 4.8,
  /** 62 units/frame up and 8 units/frame forward, `mario.c:838` and `mario.c:839`. */
  sideflipSpeed: 18.6,
  sideflipForward: 2.4,
  /**
   * Crouch at speed starts a slide; jump inside the window at speed is a long jump. The slide needs
   * 10 units/frame (`mario_actions_moving.c:1462`) and the reference's window is 30 frames
   * (`mario_actions_moving.c:1459`, 1.0 s); this kit shortens it to half a second.
   */
  crouchSlideMinSpeed: 3,
  crouchSlideDecel: 6,
  longJumpWindow: 0.5,
  /** 30 units/frame up (`mario.c:865`), forward speed times 1.5 (`mario.c:870`). */
  longJumpSpeed: 9,
  longJumpScale: 1.5,
  longJumpGravity: 18,
  /**
   * A wall hit above 16 units/frame bounces the hero off (`mario_actions_airborne.c:391`) and opens
   * a 5-frame wall-kick window (`mario_actions_airborne.c:1321`); the kick is 62 units/frame up
   * (`mario.c:830`) and at least 24 units/frame forward (`mario.c:832`).
   */
  wallBonkSpeed: 4.8,
  wallKickWindow: 0.167,
  wallKickSpeed: 18.6,
  wallKickForward: 7.2,
  /**
   * A dive adds 15 units/frame once (`mario.c:857`). The reference dives in the air only above
   * 28 units/frame (`mario_actions_airborne.c:110`); this kit dives from 4.8 m/s so the move is
   * always within reach (kit value).
   */
  diveBoost: 4.5,
  diveMinSpeed: 4.8,
  diveHop: 4.5,
  diveSlideDecel: 9,
  /** The slam falls at 50 units/frame (`mario_actions_airborne.c:934`); the hang is this kit's. */
  poundHang: 0.25,
  poundSpeed: 15,
  poundRecover: 0.3,
  /** Air steering acceleration; the hero cannot steer past `runCap` in the air. */
  airAccel: 13.5,
  /** The ledge probe: 0.6 m past the wall, from 1.6 m above the feet down to 1.0 m above them. */
  ledgeAhead: 0.6,
  ledgeTop: 1.6,
  ledgeBottom: 1.0,
  /** Hang time before a forward press climbs, so the grab reads before the climb. */
  ledgeHangMin: 0.25,
  ledgeClimbTime: 0.3,
  /** Below this the hero has fallen out of the world and the checkpoint takes over. */
  killPlane: -6,
  /**
   * Swimming, from `mario_actions_submerged.c` (sm64 decomp, 30 Hz: units/frame × 0.3 = m/s,
   * units/frame² × 9 = m/s²). Pressing jump strokes: 0.5 units/frame² for the first 5 frames
   * (:533-534) and 1.5 from frame 9 (:537-538) of a 14-frame stroke (:525), then holding jump
   * kicks toward 12 units/frame by +0.1 or -0.15 per frame (:625). Letting go glides, losing
   * 0.25 units/frame per frame (:602). Speed tops at 28 units/frame (:232) and anything over a
   * tenth of the 160 swim strength, 16 units/frame, loses 0.5 per frame (:246-247). A jump press
   * near the surface leaves the water at 42 units/frame (`mario.c:808`, :496). The surface float,
   * the steering rate and the breath are this kit's own.
   */
  swim: {
    kickAccel: 0.9,
    kickDecel: 1.35,
    kickSpeed: 3.6,
    glideDecel: 2.25,
    maxSpeed: 8.4,
    overspeedDecel: 4.5,
    overspeedAbove: 4.8,
    strokeTime: 14 / 30,
    strokeEarlyTime: 5 / 30,
    strokeEarlyAccel: 4.5,
    strokeLateFrom: 9 / 30,
    strokeLateAccel: 13.5,
    /** The water jump needs the feet within 0.8 m of the surface (`mario_actions_submerged.c:496`). */
    surfaceReach: 0.8,
    waterJumpSpeed: 12.6,
    /** Kit: the stick pushed this far toward the bank stands in for the reference's pitch and stick-back test. */
    waterJumpStick: 0.6,
    turnRate: Math.PI,
    /** Kit: the waist floats at the surface; rate of the settle, 1/s. */
    floatRate: 6,
    /** Kit: seconds in the water before the hero is out of breath and the checkpoint takes over. */
    breath: 12,
  },
} as const;

export type HeroAction =
  | "idle"
  | "run"
  | "skid"
  | "crouch"
  | "crouchSlide"
  | "diveSlide"
  | "poundLand"
  | "single"
  | "double"
  | "triple"
  | "backflip"
  | "sideflip"
  | "longJump"
  | "wallKick"
  | "dive"
  | "groundPound"
  | "fall"
  | "ledgeHang"
  | "ledgeClimb"
  | "swim"
  | "waterJump";

const GROUND: ReadonlySet<HeroAction> = new Set([
  "idle",
  "run",
  "skid",
  "crouch",
  "crouchSlide",
  "diveSlide",
  "poundLand",
]);
/** Airborne actions a wall can stop and a ledge can catch. */
const WALL_AIR: ReadonlySet<HeroAction> = new Set([
  "single",
  "double",
  "triple",
  "backflip",
  "sideflip",
  "longJump",
  "wallKick",
  "fall",
  "waterJump",
]);
/** Airborne actions a second press turns into the air double jump. */
const AIR_JUMP: ReadonlySet<HeroAction> = new Set(["single", "fall", "wallKick"]);
/** Dev builds log every jump press and its touchdown as `TN_HERO_INPUT`. */
const DEV = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV === true;
/** Jumps whose rise the jump button controls. */
const VARIABLE: ReadonlySet<HeroAction> = new Set(["single", "double"]);
/** Jumps a scenario measures: apex above take-off and ground distance along the take-off facing. */
const MEASURED = ["single", "double", "triple", "backflip", "sideflip", "longJump", "wallKick"];

interface IClip {
  readonly clip: string;
  /** Plays once and holds its last pose, instead of looping. */
  readonly once: boolean;
  /** Playback rate: a one-shot is sped up to fit the time the action takes. */
  readonly speed: number;
}

/**
 * Every action that is not the walk-run blend, as the clip of `assets/mannequin-combat.glb` it
 * plays. Jump_Start is the take-off pose, Jump_Loop the fall, Roll every somersault and the dive,
 * Crouch_Idle_Loop the crouch and the pound's tuck, Jump_Land the skid's brake and the pound's
 * landing. A name the file lacks fails the load (`requiredClips`).
 */
const CLIPS: Readonly<Record<Exclude<HeroAction, "idle" | "run" | "swim">, IClip>> = {
  backflip: { clip: "Roll", once: true, speed: 1.45 },
  crouch: { clip: "Crouch_Idle_Loop", once: false, speed: 1 },
  crouchSlide: { clip: "Crouch_Fwd_Loop", once: false, speed: 1 },
  dive: { clip: "Roll", once: true, speed: 1.6 },
  diveSlide: { clip: "Roll", once: true, speed: 1.4 },
  double: { clip: "Jump_Start", once: true, speed: 2.8 },
  fall: { clip: "Jump_Loop", once: false, speed: 1 },
  groundPound: { clip: "Crouch_Idle_Loop", once: false, speed: 1 },
  ledgeClimb: { clip: "PickUp_Table", once: true, speed: 2.8 },
  ledgeHang: { clip: "Interact", once: false, speed: 0.6 },
  longJump: { clip: "Jump_Loop", once: false, speed: 1.5 },
  poundLand: { clip: "Jump_Land", once: true, speed: 3 },
  sideflip: { clip: "Roll", once: true, speed: 1.45 },
  single: { clip: "Jump_Start", once: true, speed: 2.2 },
  skid: { clip: "Jump_Land", once: true, speed: 2.5 },
  triple: { clip: "Roll", once: true, speed: 1.3 },
  wallKick: { clip: "Jump_Start", once: true, speed: 2.5 },
  waterJump: { clip: "Jump_Start", once: true, speed: 2.2 },
};
/** The ground blend by speed, the knock-back flinch, and the swim's stroke, kick and float. */
const LOCOMOTION = {
  idle: "Idle_Loop",
  jog: "Jog_Fwd_Loop",
  walk: "Walk_Loop",
} as const;
const HURT_CLIP = "Hit_Chest";
const SWIM_CLIPS = {
  float: "Crouch_Idle_Loop",
  kick: "Sprint_Loop",
  stroke: "Punch_Cross",
} as const;
const REQUIRED_CLIPS = [
  ...new Set([
    ...Object.values(CLIPS).map((entry) => entry.clip),
    ...Object.values(LOCOMOTION),
    ...Object.values(SWIM_CLIPS),
    HURT_CLIP,
  ]),
];
/** The hurt flinch plays for the first of the knock-back's 1.5 s of invulnerability. */
const HURT_SECONDS = 0.35;
const HURT_TOTAL = 1.5;

export interface IWallHit {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly nx: number;
  readonly nz: number;
}

/** A ray against the static world: the hit point and normal, or undefined. */
export type WorldRay = (
  from: Vector3,
  to: Vector3,
) => { position: Vector3; normal: Vector3 } | undefined;

const _from = new Vector3();
const _to = new Vector3();

/** The nearest wall one probe height found, its unit normal flattened to the ground. */
interface IWallProbe {
  found: boolean;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
}
const _lower: IWallProbe = { found: false, nx: 0, nz: 0, x: 0, y: 0, z: 0 };
const _upper: IWallProbe = { found: false, nx: 0, nz: 0, x: 0, y: 0, z: 0 };
/** The wall probe's rays: along the travel and 45° to either side of it. */
const WALL_FAN = [0, Math.PI / 4, -Math.PI / 4] as const;

/** A named empty at a bone, so a scenario can follow the foot by name. */
function soleMarker(root: Object3D, bone: string, name: string): Object3D {
  const parent = root.getObjectByName(bone);
  if (parent === undefined) throw new Error(`mannequin-combat.glb has no bone '${bone}'.`);
  const marker = new Group();
  marker.name = name;
  parent.add(marker);
  return marker;
}

function forwardOf(yaw: number, target: Vector3): Vector3 {
  return target.set(-Math.sin(yaw), 0, -Math.cos(yaw));
}

function angleTo(from: number, to: number): number {
  return MathUtils.euclideanModulo(to - from + Math.PI, Math.PI * 2) - Math.PI;
}

/**
 * The hero: one action state machine on a `CharacterBody3D`, driven by a camera-relative
 * stick and three buttons (jump, crouch, attack). Ground motion is a speed along the facing, as in
 * the reference; air motion is a horizontal velocity the stick nudges. The wall and ledge are found
 * with rays against the static world, because `moveAndSlide` reports the floor and not the wall.
 */
export class Hero {
  /** The body object. Its origin is the hero's waist, because that is what a capsule is centred on. */
  readonly mesh: Group;
  readonly body: CharacterBody3D;
  /** The mannequin: the clips, the stride sync and the skeleton. */
  readonly character: SkeletalMesh3D;
  /** The rigged root, turned to the hero's yaw, its soles on the capsule's bottom. */
  readonly figure = new Group();
  /** The two sole markers (`footL`, `footR`): a planted one is within 10 cm of the ground. */
  readonly soles: readonly Object3D[];
  readonly tags = ["player"];
  action: HeroAction = "idle";
  yaw = 0;
  landings = 0;
  wallHits = 0;
  /** Ground speed along `yaw`. */
  #speed = 0;
  readonly #air = new Vector3();
  #actionTime = 0;
  #chainStage = 0;
  #chainTimer = 0;
  #jumpBuffer = 0;
  #airJumpReady = true;
  /** Seconds off the ground, and when in this flight jump was last pressed (-1: not yet). */
  #airTime = 0;
  #pressedAt = -1;
  #wallTimer = 0;
  #wallKickRise = 0;
  #wallKickFrom = 0;
  readonly #wall: { nx: number; nz: number } = { nx: 0, nz: 0 };
  readonly #ledge = new Vector3();
  #cut = false;
  #groundY = 0;
  readonly #takeoff = new Vector3();
  #takeoffYaw = 0;
  #takeoffSpeed = 0;
  #peak = 0;
  #airKind: HeroAction = "fall";
  #stickYaw = 0;
  readonly #counts: Record<string, number> = {};
  readonly #apex: Record<string, number> = {};
  readonly #distance: Record<string, number> = {};
  readonly #takeoffSpeeds: Record<string, number> = {};
  #sideflipFacingError = 0;
  #wallKicks = 0;
  #ledgeGrabs = 0;
  #pounds = 0;
  readonly #ray: WorldRay;
  readonly #intended = new Vector3();
  readonly #scratch = new Vector3();
  /** The clip or blend playing now, so a held action does not restart it every tick. */
  #clipKey = "";
  /** Counts action entries, so the same action entered twice restarts its clip. */
  #serial = 0;
  /** The yaw the figure shows, easing toward `yaw`. */
  #heading = 0;
  /** Where the water's surface is, metres: the hero swims when it falls through it. */
  readonly #waterLevel: number;
  #swimTime = 0;
  #swimClock = 0;
  #swimSpeed = 0;
  #strokes = 0;
  #swimKick = false;
  #waterJumps = 0;
  #swimTotal = 0;
  /** Metres the planted sole slid over the ground while running, and the seconds it was planted. */
  #slid = 0;
  #plantedTime = 0;
  #planted = -1;
  readonly #sole = new Vector3();
  /** Seconds the hero is still invulnerable after a hit. */
  hurtTimer = 0;

  constructor(ctx: GameCtx, model: IMannequin, spawn: Vector3, ray: WorldRay, waterLevel: number) {
    this.#ray = ray;
    this.#waterLevel = waterLevel;
    this.mesh = new Group();
    // `strideRoot` is the body: the walk and run play at the rate the ground it covers asks for.
    this.character = new SkeletalMesh3D({
      clips: model.animations,
      requiredClips: REQUIRED_CLIPS,
      source: model.scene,
      strideRoot: this.mesh,
    });
    // One metre is one metre: the Head joint 1.3 m up puts the crown near 1.5 m, inside the capsule.
    normaliseToMetres(this.character.root, { axis: "height", metres: 1.3 });
    dress(this.character.root, heroMaterial);
    this.character.root.traverse((object) => {
      object.castShadow = true;
    });
    // The model faces +Z; the hero's forward is -Z at yaw 0.
    this.figure.add(this.character.root);
    this.figure.rotation.y = Math.PI;
    this.mesh.add(this.figure);
    // Measured, not guessed: the figure sinks by the distance from its origin to its lowest posed
    // point, so the soles land on the capsule's bottom whatever the clip authored them at.
    this.figure.position.y =
      -FOOT_OFFSET - 0.01 - new Box3().setFromObject(this.figure, true).min.y;
    this.soles = [
      soleMarker(this.character.root, "ball_l", "footL"),
      soleMarker(this.character.root, "ball_r", "footR"),
    ];
    this.mesh.position.copy(spawn);
    this.#groundY = spawn.y - FOOT_OFFSET;
    ctx.add(this.mesh);
    this.body = new CharacterBody3D({
      autostep: { maxHeight: 0.3, minWidth: 0.2 },
      collisionLayer: HERO_LAYER,
      collisionMask: 0xffff,
      entity: "player",
      gravity: -HERO_FEEL.gravity,
      maxFallSpeed: HERO_FEEL.terminalFall,
      object: this.mesh,
      physics: ctx.physics,
      shape: CollisionShape3D.capsule(CAPSULE.halfHeight, CAPSULE.radius),
      snapToGround: 0.3,
    });
  }

  get grounded(): boolean {
    return GROUND.has(this.action);
  }

  /** The height of the last surface the hero stood on, at its feet. */
  get groundY(): number {
    return this.#groundY;
  }

  get speed(): number {
    return this.grounded ? Math.abs(this.#speed) : Math.hypot(this.#air.x, this.#air.z);
  }

  /** Puts the hero at `position` facing `yaw`, standing still. */
  teleport(position: Vector3, yaw: number): void {
    this.body.teleport(position);
    this.mesh.quaternion.identity();
    this.yaw = yaw;
    this.#speed = 0;
    this.#air.set(0, 0, 0);
    this.#groundY = position.y - FOOT_OFFSET;
    this.#enter("fall");
  }

  /** A stomp's rebound: a fresh single-jump rise with no chain. */
  bounce(): void {
    this.#launch("single", HERO_FEEL.jumpSpeed, this.speed);
    this.#cut = true;
  }

  /** A walker hit: knocked back off `from`, and briefly unhittable. */
  knockBack(from: Vector3): void {
    const away = this.#scratch.subVectors(this.mesh.position, from).setY(0);
    if (away.lengthSq() < 1e-6) forwardOf(this.yaw, away).negate();
    away.normalize().multiplyScalar(6);
    this.#launch("fall", 7, 0);
    this.#air.set(away.x, 0, away.z);
    this.hurtTimer = 1.5;
  }

  update(ctx: GameCtx, dt: number, cameraYaw: number, touch?: ITouchInput): void {
    const input = ctx.input;
    const move = input.vector("move");
    let stickX = move.x;
    let stickY = move.y;
    if (touch !== undefined) {
      stickX += touch.move.x;
      stickY += touch.move.y;
    }
    // Camera-relative: up on the stick is the direction the camera looks along the ground.
    const forward = forwardOf(cameraYaw, this.#scratch);
    this.#intended.set(
      forward.x * stickY - forward.z * stickX,
      0,
      forward.z * stickY + forward.x * stickX,
    );
    const magnitude = Math.min(1, this.#intended.length());
    if (magnitude > 0.05) this.#stickYaw = Math.atan2(-this.#intended.x, -this.#intended.z);
    const jumpPressed = input.justPressed("jump") || touch?.jumpPressed === true;
    this.#jumpBuffer = jumpPressed ? HERO_FEEL.jumpBuffer : Math.max(0, this.#jumpBuffer - dt);
    const jumpHeld = input.pressed("jump") || touch?.jumpHeld === true;
    const crouchPressed = input.justPressed("crouch") || touch?.crouchPressed === true;
    const crouchHeld = input.pressed("crouch") || touch?.crouchHeld === true;
    const attackPressed = input.justPressed("attack") || touch?.attackPressed === true;

    this.#actionTime += dt;
    this.#chainTimer = Math.max(0, this.#chainTimer - dt);
    this.#wallTimer = Math.max(0, this.#wallTimer - dt);
    this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    const grounded = this.body.grounded;
    const was = this.action;
    this.#airTime = GROUND.has(was) ? 0 : this.#airTime + dt;

    if (this.action === "ledgeHang" || this.action === "ledgeClimb") {
      this.#ledgeStep(magnitude, jumpPressed, crouchPressed);
    } else if (GROUND.has(this.action)) {
      if (!grounded) this.#leaveGround();
      else {
        // A press buffered in the air fires on the first grounded step.
        const jump = jumpPressed || this.#jumpBuffer > 0;
        this.#groundStep(dt, magnitude, jump, crouchPressed, crouchHeld, attackPressed);
      }
    } else if (this.action === "swim") {
      this.#swimStep(dt, magnitude, jumpPressed, jumpHeld);
    } else {
      if (!grounded && this.#inWater()) {
        this.#enterSwim();
        this.#swimStep(dt, magnitude, jumpPressed, jumpHeld);
      } else if (grounded && this.body.velocity.y <= 0) {
        if (DEV && this.#pressedAt >= 0)
          console.info(
            `TN_HERO_INPUT land airborne=${this.#airTime.toFixed(2)} sincePress=${(this.#airTime - this.#pressedAt).toFixed(2)}`,
          );
        this.#land();
      } else this.#airStep(dt, magnitude, jumpPressed, jumpHeld, crouchPressed, attackPressed);
    }
    if (jumpPressed) {
      this.#pressedAt = GROUND.has(was) ? -1 : this.#airTime;
      if (DEV)
        console.info(
          `TN_HERO_INPUT press airborne=${this.#airTime.toFixed(2)} from=${was} to=${this.action} buffered=${this.#jumpBuffer > 0}`,
        );
    }

    if (GROUND.has(this.action)) {
      forwardOf(this.yaw, this.#scratch);
      this.body.velocity.x = this.#scratch.x * this.#speed;
      this.body.velocity.z = this.#scratch.z * this.#speed;
      this.#groundY = this.mesh.position.y - FOOT_OFFSET;
    } else if (this.action !== "ledgeHang" && this.action !== "ledgeClimb") {
      this.body.velocity.x = this.#air.x;
      this.body.velocity.z = this.#air.z;
      this.#peak = Math.max(this.#peak, this.mesh.position.y);
    }
    this.body.moveAndSlide(dt);
    this.#heading = MathUtils.damp(
      this.#heading,
      this.#heading + angleTo(this.#heading, this.yaw),
      20,
      dt,
    );
    this.figure.rotation.y = this.#heading + Math.PI;
    this.#animate(dt);
    this.#measureSkate(dt);
  }

  /**
   * A sole within 10 cm of the feet line is planted; the ground it covers over consecutive planted
   * frames is how far it slid. Zero means the run cycle matches the ground the body covers.
   */
  #measureSkate(dt: number): void {
    const feet = this.mesh.position.y - FOOT_OFFSET;
    let planted = -1;
    this.soles.forEach((sole, i) => {
      if (planted < 0 && sole.getWorldPosition(_to).y - feet < 0.1) planted = i;
    });
    if (this.action !== "run" || this.#speed < 5.5 || planted < 0 || dt <= 0) {
      this.#planted = -1;
      return;
    }
    if (planted === this.#planted) {
      this.#slid += Math.hypot(_to.x - this.#sole.x, _to.z - this.#sole.z);
      this.#plantedTime += dt;
    }
    this.#planted = planted;
    this.#sole.copy(_to);
  }

  /** The chain jump a press would fire now: 1 a double, 2 a triple, 0 none. */
  get chain(): number {
    return this.#chainTimer > 0 ? this.#chainStage : 0;
  }

  debug(): Record<string, unknown> {
    return {
      action: this.action,
      /** The clip playing, or the heaviest one of the ground blend. */
      clip: this.character.current ?? "none",
      chain: this.chain,
      apex: { ...this.#apex },
      counts: { ...this.#counts },
      distance: { ...this.#distance },
      groundY: this.#groundY,
      grounded: this.grounded,
      landings: this.landings,
      ledgeGrabs: this.#ledgeGrabs,
      pounds: this.#pounds,
      position: this.mesh.position.toArray(),
      sideflipFacingError: this.#sideflipFacingError,
      speed: this.speed,
      stride: this.#strideReport(),
      swim: {
        kicking: this.#swimKick,
        speed: this.#swimSpeed,
        strokes: this.#strokes,
        time: this.#swimTotal,
        waterJumps: this.#waterJumps,
      },
      takeoffSpeed: { ...this.#takeoffSpeeds },
      velocity: this.body.velocity.toArray(),
      wallHits: this.wallHits,
      wallKickRise: this.#wallKickRise,
      wallKicks: this.#wallKicks,
      yaw: this.yaw,
    };
  }

  dispose(): void {
    this.character.dispose();
    this.body.dispose();
    this.mesh.removeFromParent();
  }

  /**
   * Standing and running blend idle, walk and jog by ground speed, and the stride sync
   * re-times each to the ground the body covers. Every other action plays its clip from `CLIPS`;
   * the knock-back flinch and the swim choose theirs from their own state.
   */
  #animate(dt: number): void {
    if (this.hurtTimer > HURT_TOTAL - HURT_SECONDS)
      this.#playClip("hurt", HURT_CLIP, true, 1, 0.05);
    else if (this.action === "swim") {
      if (this.#swimClock < HERO_FEEL.swim.strokeTime)
        this.#playClip("stroke", SWIM_CLIPS.stroke, true, 1 / HERO_FEEL.swim.strokeTime, 0.1);
      else if (this.#swimKick) this.#playClip("kick", SWIM_CLIPS.kick, false, 1, 0.15);
      else this.#playClip("float", SWIM_CLIPS.float, false, 1, 0.25);
    } else if (this.action === "idle" || this.action === "run") {
      const speed = Math.abs(this.#speed);
      const moving = MathUtils.smoothstep(speed, 0.2, 1);
      // Walk hands over to the jog by 4 m/s and the jog is the run: its planted foot sweeps at one
      // steady speed (the sprint clip's two feet differ by a third), so the stride sync can match it.
      const jogging = MathUtils.smoothstep(speed, 2, 4);
      this.#clipKey = "ground";
      this.character.playWeighted(
        [
          { clip: LOCOMOTION.idle, weight: 1 - moving },
          { clip: LOCOMOTION.walk, weight: moving * (1 - jogging) },
          { clip: LOCOMOTION.jog, weight: moving * jogging },
        ],
        { transition: 0.15 },
      );
    } else {
      const entry = CLIPS[this.action];
      this.#playClip(`${this.action}#${this.#serial}`, entry.clip, entry.once, entry.speed, 0.1);
    }
    this.character.update(dt);
  }

  /** Starts `clip` once per `key`, so a held action does not restart it every tick. */
  #playClip(key: string, clip: string, once: boolean, speed: number, fade: number): void {
    if (this.#clipKey === key) return;
    this.#clipKey = key;
    this.character.play(clip, { fade, mode: once ? "once" : "loop", speed });
  }

  /** The stride report, and the foot speed it implies over the ground speed: 1 is no skating. */
  #strideReport(): Record<string, unknown> {
    const stride = this.character.stride;
    const feet = stride.clipGroundSpeed * stride.rate;
    const footRatio = stride.groundSpeed > 0.5 ? feet / stride.groundSpeed : 1;
    return {
      ...stride,
      clip: this.character.current ?? "none",
      footRatio,
      skate: this.#plantedTime > 0 ? this.#slid / this.#plantedTime : 0,
      plantedTime: this.#plantedTime,
      inBand: Math.abs(footRatio - 1) <= 0.1,
    };
  }

  #enter(action: HeroAction): void {
    this.action = action;
    this.#serial += 1;
    this.#actionTime = 0;
    this.body.gravity = -(action === "longJump" ? HERO_FEEL.longJumpGravity : HERO_FEEL.gravity);
  }

  /**
   * Leaves the ground as `action` with vertical speed `vy` and `forward` m/s along the facing,
   * counted under `count`.
   */
  #launch(action: HeroAction, vy: number, forward: number, count: string = action): void {
    this.#enter(action);
    forwardOf(this.yaw, this.#air).multiplyScalar(forward);
    this.body.velocity.y = vy;
    this.#cut = false;
    // An air double jump ends the wall kick's flight before any landing records its rise.
    if (this.#airKind === "wallKick") this.#wallKickRise = this.#peak - this.#wallKickFrom;
    this.#airKind = action;
    this.#takeoff.copy(this.mesh.position);
    this.#takeoffYaw = this.yaw;
    this.#takeoffSpeed = this.speed;
    this.#peak = this.mesh.position.y;
    this.#counts[count] = (this.#counts[count] ?? 0) + 1;
  }

  #groundStep(
    dt: number,
    magnitude: number,
    jumpPressed: boolean,
    crouchPressed: boolean,
    crouchHeld: boolean,
    attackPressed: boolean,
  ): void {
    const feel = HERO_FEEL;
    if (this.action === "poundLand") {
      this.#speed = 0;
      if (this.#actionTime >= feel.poundRecover) this.#enter("idle");
      return;
    }
    if (jumpPressed && this.action !== "diveSlide") {
      this.#jumpFromGround(magnitude);
      return;
    }
    if (attackPressed && this.#speed >= feel.diveMinSpeed) {
      this.#launch("dive", feel.diveHop, Math.min(feel.hardCap, this.#speed + feel.diveBoost));
      return;
    }
    switch (this.action) {
      case "diveSlide":
        this.#speed = Math.max(0, this.#speed - feel.diveSlideDecel * dt);
        if (this.#speed === 0) this.#enter("idle");
        return;
      case "crouchSlide":
        this.#speed = Math.max(0, this.#speed - feel.crouchSlideDecel * dt);
        if (this.#speed === 0 || !crouchHeld) this.#enter(crouchHeld ? "crouch" : "idle");
        return;
      case "crouch":
        this.#speed = Math.max(0, this.#speed - feel.stopDecel * dt);
        if (!crouchHeld) this.#enter("idle");
        return;
      case "skid":
        this.#speed = Math.max(0, this.#speed - feel.skidDecel * dt);
        if (this.#speed === 0) {
          this.yaw = this.#stickYaw;
          this.#enter("run");
        }
        return;
      default:
        break;
    }
    if (crouchPressed || crouchHeld) {
      this.#enter(this.#speed >= feel.crouchSlideMinSpeed ? "crouchSlide" : "crouch");
      return;
    }
    if (magnitude > 0.05) {
      const turn = angleTo(this.yaw, this.#stickYaw);
      if (this.#speed < 0.5) this.yaw = this.#stickYaw;
      else if (Math.abs(turn) > feel.skidAngle && this.#speed >= feel.skidMinSpeed) {
        this.#enter("skid");
        return;
      } else this.yaw += MathUtils.clamp(turn, -feel.turnRate * dt, feel.turnRate * dt);
      const target = magnitude * feel.runCap;
      if (this.#speed <= target)
        this.#speed = Math.min(
          target,
          this.#speed + (feel.runAccel - feel.runDrag * this.#speed) * dt,
        );
      else this.#speed = Math.max(target, this.#speed - feel.overspeedDecel * dt);
      if (this.action !== "run") this.#enter("run");
    } else {
      this.#speed = Math.max(0, this.#speed - feel.stopDecel * dt);
      if (this.#speed === 0 && this.action !== "idle") this.#enter("idle");
    }
  }

  #jumpFromGround(magnitude: number): void {
    const feel = HERO_FEEL;
    const speed = this.#speed;
    if (this.action === "skid") {
      this.yaw = this.#stickYaw;
      this.#launch("sideflip", feel.sideflipSpeed, feel.sideflipForward);
      return;
    }
    if (this.action === "crouchSlide") {
      if (this.#actionTime <= feel.longJumpWindow && speed >= feel.crouchSlideMinSpeed) {
        this.#launch(
          "longJump",
          feel.longJumpSpeed,
          Math.min(feel.hardCap, speed * feel.longJumpScale),
        );
        return;
      }
    } else if (this.action === "crouch") {
      this.#launch("backflip", feel.backflipSpeed, -feel.backflipBack);
      return;
    }
    if (magnitude > 0.05 && speed < 0.5) this.yaw = this.#stickYaw;
    const chained = this.#chainTimer > 0;
    const lift = feel.jumpForwardLift * speed;
    const forward = speed * feel.jumpForwardKeep;
    if (chained && this.#chainStage === 2 && speed > feel.tripleMinSpeed)
      this.#launch("triple", feel.tripleJumpSpeed, forward);
    else if (chained && this.#chainStage === 1)
      this.#launch("double", feel.doubleJumpSpeed + lift, forward);
    else this.#launch("single", feel.jumpSpeed + lift, forward);
    this.#chainTimer = 0;
    this.#jumpBuffer = 0;
  }

  #leaveGround(): void {
    // Walked off an edge: a fall that keeps the ground speed as air speed.
    forwardOf(this.yaw, this.#air).multiplyScalar(this.#speed);
    this.#enter("fall");
    this.#airKind = "fall";
    this.#peak = this.mesh.position.y;
  }

  #airStep(
    dt: number,
    magnitude: number,
    jumpPressed: boolean,
    jumpHeld: boolean,
    crouchPressed: boolean,
    attackPressed: boolean,
  ): void {
    const feel = HERO_FEEL;
    const vy = this.body.velocity.y;
    if (VARIABLE.has(this.action) && !this.#cut && !jumpHeld && vy > feel.jumpCutSpeed) {
      this.body.velocity.y = vy * feel.jumpCutFactor;
      this.#cut = true;
    }
    if (this.action === "groundPound") {
      this.#air.set(0, 0, 0);
      this.body.gravity = 0;
      this.body.velocity.y = this.#actionTime < feel.poundHang ? 0 : -feel.poundSpeed;
      return;
    }
    // A press at the wall is a kick, always: one made just before the contact waits in the buffer
    // for the window, and the air double yields to it while a wall is in reach.
    if ((jumpPressed || this.#jumpBuffer > 0) && this.#wallTimer > 0) {
      this.#jumpBuffer = 0;
      this.#wallKick();
      return;
    }
    if (
      jumpPressed &&
      this.#airJumpReady &&
      AIR_JUMP.has(this.action) &&
      this.#actionTime >= feel.airJumpGuard &&
      !this.#landingSoon() &&
      !this.#wallAhead()
    ) {
      // The air double keeps the air speed: `#launch` would aim it along the facing.
      const { x, z } = this.#air;
      this.#launch("double", feel.jumpSpeed, 0, "airDouble");
      this.#air.set(x, 0, z);
      this.#airJumpReady = false;
      this.#jumpBuffer = 0;
      return;
    }
    if (crouchPressed && this.action !== "dive") {
      this.#enter("groundPound");
      this.#airKind = "groundPound";
      this.#air.set(0, 0, 0);
      return;
    }
    if (attackPressed && this.action !== "dive" && this.speed >= feel.diveMinSpeed * 0.5) {
      const speed = Math.min(feel.hardCap, this.speed + feel.diveBoost);
      this.#enter("dive");
      this.#airKind = "dive";
      this.#counts.dive = (this.#counts.dive ?? 0) + 1;
      forwardOf(this.yaw, this.#air).multiplyScalar(speed);
      return;
    }
    // Air steering: the stick nudges the horizontal velocity, never past the run cap.
    if (magnitude > 0.05 && this.#wallTimer === 0) {
      const before = Math.hypot(this.#air.x, this.#air.z);
      this.#air.addScaledVector(this.#intended, (feel.airAccel * dt) / Math.max(1, magnitude));
      const after = Math.hypot(this.#air.x, this.#air.z);
      const cap = Math.max(before, feel.runCap);
      if (after > cap) this.#air.multiplyScalar(cap / after);
    }
    if (WALL_AIR.has(this.action)) this.#probeWall();
  }

  /**
   * Falling onto ground within the drop the jump buffer covers: a press now lands as the chain's
   * buffered jump, not as the air double jump.
   */
  #landingSoon(): boolean {
    const vy = this.body.velocity.y;
    if (vy >= 0) return false;
    const t = HERO_FEEL.jumpBuffer;
    const drop = -vy * t + 0.5 * HERO_FEEL.gravity * t * t;
    const feet = this.mesh.position.y - FOOT_OFFSET;
    _from.set(this.mesh.position.x, feet + 0.05, this.mesh.position.z);
    _to.set(_from.x, feet - drop, _from.z);
    const ground = this.#ray(_from, _to);
    return ground !== undefined && ground.normal.y > 0.7;
  }

  /**
   * A wall the hero will bonk within the jump buffer: met at the upper check inside the distance
   * the buffer covers, fast enough into it to open the kick window.
   */
  #wallAhead(): boolean {
    const reach = Math.hypot(this.#air.x, this.#air.z) * HERO_FEEL.jumpBuffer;
    if (!this.#wallAt(1.5, _upper, CAPSULE.radius + 0.2 + reach)) return false;
    return -(this.#air.x * _upper.nx + this.#air.z * _upper.nz) >= HERO_FEEL.wallBonkSpeed;
  }

  /**
   * The nearest wall `height` above the feet, on a fan of three rays (the travel and 45° either
   * side), into `out`. The fan stands in for the reference's round wall check, so a wall met at an
   * angle is found too; one ray along the travel missed it.
   */
  #wallAt(height: number, out: IWallProbe, reach = CAPSULE.radius + 0.2): boolean {
    const speed = Math.hypot(this.#air.x, this.#air.z);
    const direction = this.#scratch;
    if (speed > 0.3) direction.set(this.#air.x / speed, 0, this.#air.z / speed);
    else forwardOf(this.yaw, direction);
    const centre = this.mesh.position;
    let best = Number.POSITIVE_INFINITY;
    out.found = false;
    for (const turn of WALL_FAN) {
      const c = Math.cos(turn);
      const s = Math.sin(turn);
      _from.set(centre.x, centre.y - FOOT_OFFSET + height, centre.z);
      _to.set(direction.x * c - direction.z * s, 0, direction.x * s + direction.z * c);
      _to.multiplyScalar(reach).add(_from);
      const hit = this.#ray(_from, _to);
      if (hit === undefined || Math.abs(hit.normal.y) > 0.3) continue;
      const distance = hit.position.distanceToSquared(_from);
      if (distance >= best) continue;
      best = distance;
      const n = Math.hypot(hit.normal.x, hit.normal.z);
      Object.assign(out, {
        found: true,
        nx: hit.normal.x / n,
        nz: hit.normal.z / n,
        x: hit.position.x,
        y: hit.position.y,
        z: hit.position.z,
      });
    }
    return out.found;
  }

  /**
   * The reference's two wall checks, 0.3 m and 1.5 m above the feet (sm64 mario_step.c:401-402).
   * A wall at the low one only is a ledge's face: it never bonks (mario_step.c:471-480), and
   * falling into it the hero grabs a floor 1.0-1.6 m above the feet (mario_step.c:348-374).
   */
  #probeWall(): void {
    const feel = HERO_FEEL;
    const lower = this.#wallAt(0.3, _lower);
    const upper = this.#wallAt(1.5, _upper);
    if (lower && !upper) {
      // Falling, and moving or pushing into the wall: the reference grabs only when the wall
      // stopped it (mario_step.c:354-365).
      const into =
        -(this.#air.x * _lower.nx + this.#air.z * _lower.nz) -
        (this.#intended.x * _lower.nx + this.#intended.z * _lower.nz);
      if (this.body.velocity.y > 0 || into <= 0.1) return;
      const feet = this.mesh.position.y - FOOT_OFFSET;
      _from.set(
        _lower.x - _lower.nx * feel.ledgeAhead,
        feet + feel.ledgeTop,
        _lower.z - _lower.nz * feel.ledgeAhead,
      );
      _to.set(_from.x, feet + feel.ledgeBottom, _from.z);
      const ledge = this.#ray(_from, _to);
      if (ledge !== undefined && ledge.normal.y > 0.7)
        this.#grabLedge(_lower, _lower.nx, _lower.nz, ledge.position);
      return;
    }
    if (!upper) return;
    const wallX = _upper.nx;
    const wallZ = _upper.nz;
    // Only the speed into the wall counts: a glancing contact slides along it. `#air` is this
    // file's own vector, so the part pushing into the wall is removed here, or the stick would
    // keep adding to it while the body stands still against the wall.
    const into = -(this.#air.x * wallX + this.#air.z * wallZ);
    if (into < feel.wallBonkSpeed || this.#wallTimer > 0) {
      if (into > 0) this.#air.addScaledVector(_from.set(wallX, 0, wallZ), into);
      return;
    }
    // A fast hit: bounce off a little, and open the wall-kick window.
    this.wallHits += 1;
    this.#wallTimer = feel.wallKickWindow;
    this.#wall.nx = wallX;
    this.#wall.nz = wallZ;
    this.#air.set(wallX * 1.2, 0, wallZ * 1.2);
    if (this.body.velocity.y > 0) this.body.velocity.y = 0;
    this.#enter("fall");
  }

  #wallKick(): void {
    const feel = HERO_FEEL;
    // Face away from the wall: the facing becomes the wall's normal.
    this.yaw = Math.atan2(-this.#wall.nx, -this.#wall.nz);
    this.#wallTimer = 0;
    this.#airJumpReady = true;
    this.#wallKicks += 1;
    this.#wallKickFrom = this.mesh.position.y;
    this.#launch("wallKick", feel.wallKickSpeed, feel.wallKickForward);
  }

  #grabLedge(wall: { x: number; z: number }, nx: number, nz: number, top: Vector3): void {
    this.#enter("ledgeHang");
    this.#ledgeGrabs += 1;
    this.#airJumpReady = true;
    this.#ledge.copy(top);
    this.yaw = Math.atan2(nx, nz);
    this.#air.set(0, 0, 0);
    this.body.gravity = 0;
    this.body.velocity.set(0, 0, 0);
    this.body.teleport(
      _to.set(
        wall.x + nx * (CAPSULE.radius + 0.02),
        top.y - 1.3 + FOOT_OFFSET,
        wall.z + nz * (CAPSULE.radius + 0.02),
      ),
    );
  }

  #ledgeStep(magnitude: number, jumpPressed: boolean, crouchPressed: boolean): void {
    const feel = HERO_FEEL;
    this.body.velocity.set(0, 0, 0);
    if (this.action === "ledgeClimb") {
      if (this.#actionTime < feel.ledgeClimbTime) return;
      // Stand on the ledge, one step past its lip.
      this.body.teleport(_to.set(this.#ledge.x, this.#ledge.y + FOOT_OFFSET + 0.05, this.#ledge.z));
      this.#speed = 0;
      this.#groundY = this.#ledge.y;
      this.#enter("idle");
      this.landings += 1;
      return;
    }
    if (crouchPressed) {
      this.#enter("fall");
      this.#airKind = "fall";
      return;
    }
    if (this.#actionTime < feel.ledgeHangMin) return;
    const towardWall = Math.abs(angleTo(this.yaw, this.#stickYaw)) < Math.PI / 2;
    if (jumpPressed || (magnitude > 0.5 && towardWall)) this.#enter("ledgeClimb");
  }

  /** Falling through the water's surface, not rising out of it. */
  #inWater(): boolean {
    return this.mesh.position.y - FOOT_OFFSET < this.#waterLevel && this.body.velocity.y <= 0;
  }

  /** The air speed carries into the water along the way it was heading. */
  #enterSwim(): void {
    const feel = HERO_FEEL.swim;
    const air = Math.hypot(this.#air.x, this.#air.z);
    if (air > 0.5) this.yaw = Math.atan2(-this.#air.x, -this.#air.z);
    this.#swimSpeed = Math.min(air, feel.maxSpeed);
    // Not mid-stroke: the clock starts past the stroke, so a press is what starts one.
    this.#swimClock = feel.strokeTime;
    this.#swimTime = 0;
    this.#swimKick = false;
    this.#enter("swim");
    this.body.gravity = 0;
    this.#airKind = "fall";
  }

  /**
   * Pressing jump strokes, holding it kicks, letting go glides; the stick steers; a press with the
   * stick toward the bank, near the surface, leaves the water. Standing on the bed ends the swim.
   */
  #swimStep(dt: number, magnitude: number, jumpPressed: boolean, jumpHeld: boolean): void {
    const feel = HERO_FEEL.swim;
    this.#swimTime += dt;
    this.#swimTotal += dt;
    if (this.body.grounded) {
      this.#land();
      return;
    }
    if (magnitude > 0.05)
      this.yaw += MathUtils.clamp(
        angleTo(this.yaw, this.#stickYaw),
        -feel.turnRate * dt,
        feel.turnRate * dt,
      );
    if (
      jumpPressed &&
      magnitude > feel.waterJumpStick &&
      this.mesh.position.y - FOOT_OFFSET >= this.#waterLevel - feel.surfaceReach
    ) {
      this.#waterJumps += 1;
      this.#launch("waterJump", feel.waterJumpSpeed, this.#swimSpeed, "waterJump");
      return;
    }
    if (jumpPressed) {
      this.#swimClock = 0;
      this.#strokes += 1;
    }
    let speed = this.#swimSpeed;
    this.#swimKick = false;
    if (this.#swimClock < feel.strokeTime) {
      if (this.#swimClock < feel.strokeEarlyTime) speed += feel.strokeEarlyAccel * dt;
      else if (this.#swimClock >= feel.strokeLateFrom) speed += feel.strokeLateAccel * dt;
    } else if (jumpHeld) {
      this.#swimKick = true;
      speed =
        speed < feel.kickSpeed
          ? Math.min(feel.kickSpeed, speed + feel.kickAccel * dt)
          : Math.max(feel.kickSpeed, speed - feel.kickDecel * dt);
    } else speed -= feel.glideDecel * dt;
    if (speed > feel.overspeedAbove) speed -= feel.overspeedDecel * dt;
    this.#swimClock += dt;
    this.#swimSpeed = MathUtils.clamp(speed, 0, feel.maxSpeed);
    forwardOf(this.yaw, this.#air).multiplyScalar(this.#swimSpeed);
    // The waist floats a little above the surface, so the head is out and the feet are in reach of
    // a water jump.
    const target = this.#waterLevel + 0.2;
    this.body.velocity.y = MathUtils.clamp((target - this.mesh.position.y) * feel.floatRate, -8, 8);
  }

  /** Seconds since the hero last fell into the water, 0 while it is out of it. */
  get swimTime(): number {
    return this.action === "swim" ? this.#swimTime : 0;
  }

  #land(): void {
    const feel = HERO_FEEL;
    const kind = this.#airKind;
    this.landings += 1;
    this.#airJumpReady = true;
    this.#pressedAt = -1;
    if (MEASURED.includes(kind)) {
      this.#apex[kind] = this.#peak - this.#takeoff.y;
      const travelled = this.#scratch.subVectors(this.mesh.position, this.#takeoff).setY(0);
      forwardOf(this.#takeoffYaw, _from);
      this.#distance[kind] = travelled.dot(_from);
      this.#takeoffSpeeds[kind] = this.#takeoffSpeed;
      if (kind === "sideflip")
        this.#sideflipFacingError = Math.abs(angleTo(this.yaw, this.#stickYaw));
      if (kind === "wallKick") this.#wallKickRise = this.#peak - this.#wallKickFrom;
    }
    forwardOf(this.yaw, _from);
    this.#speed = Math.max(0, this.#air.x * _from.x + this.#air.z * _from.z);
    this.#chainStage =
      kind === "single" || kind === "fall" || kind === "sideflip" ? 1 : kind === "double" ? 2 : 0;
    this.#chainTimer = this.#chainStage > 0 ? feel.chainWindow : 0;
    this.#air.set(0, 0, 0);
    if (kind === "groundPound") {
      this.#pounds += 1;
      this.#speed = 0;
      this.#enter("poundLand");
    } else if (kind === "dive") this.#enter("diveSlide");
    else if (kind === "backflip") {
      this.#speed = 0;
      this.#enter("idle");
    } else this.#enter(this.#speed > 0 ? "run" : "idle");
    this.#airKind = "fall";
  }
}
