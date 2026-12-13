import { MathUtils, type PerspectiveCamera, Vector3 } from "three";
import type { IRaycastOptions } from "./picking.js";
import { reportMarkerOnce } from "./report-once.js";

/**
 * The spring arm's collision: how far a ray from `origin` along the unit `direction` runs before it
 * meets something solid, or `undefined` when nothing lies within `far`.
 */
export type SpringArmProbe = (
  origin: Vector3,
  direction: Vector3,
  far: number,
) => number | undefined;

/** Anything with the shape of `ctx.raycast`, so `probe: ctx` works with no adapter. */
export interface ISpringArmRaycaster {
  raycast(options: IRaycastOptions): { readonly distance: number } | undefined;
}

export interface ISpringArm3DOptions {
  /**
   * What the arm may not pass through: a ray function (a physics cast, a mesh ray) or `ctx` itself.
   * Required while `collision` is on.
   */
  readonly probe?: SpringArmProbe | ISpringArmRaycaster;
  /** Default `true`: the arm pulls in front of what the probe hits. `false` is reported once as `TN_SPRING_ARM`. */
  readonly collision?: boolean;
  /** Metres the lens stops short of a hit. Default 0.12. A `FollowCamera3D` raises it to its own near-plane reach. */
  readonly margin?: number;
  /** The arm never pulls in closer than this, in metres. Default 0. */
  readonly minLength?: number;
  /** With `probe: ctx`, what the ray may hit. Defaults to the whole scene. */
  readonly targets?: IRaycastOptions["targets"];
  /** With `probe: ctx`, what the ray never hits: the subject itself, its weapon. */
  readonly exclude?: IRaycastOptions["exclude"];
}

const SPRING_ARM_MARKER = "TN_SPRING_ARM";
const DEFAULT_MARGIN = 0.12;

/**
 * Godot's SpringArm3D: an arm from a pivot to a lens that shortens in front of whatever lies
 * between them, so a wall, a pillar or a cliff never hides the subject. Pure mechanism: where the
 * pivot and the lens sit comes from the game.
 */
export class SpringArm3D {
  readonly collision: boolean;
  readonly margin: number;
  readonly minLength: number;
  /** The arm's length after the last `resolve`, in metres. */
  length = 0;
  /** True when the last `resolve` pulled the lens in. */
  pulled = false;
  readonly #probe: SpringArmProbe | undefined;
  readonly #direction = new Vector3();

  constructor(options: ISpringArm3DOptions = {}) {
    this.collision = options.collision ?? true;
    this.margin = options.margin ?? DEFAULT_MARGIN;
    this.minLength = options.minLength ?? 0;
    if (!(this.margin >= 0) || !(this.minLength >= 0))
      throw new Error("SpringArm3D: margin and minLength must be finite metres >= 0.");
    const probe = options.probe;
    if (this.collision && probe === undefined)
      throw new Error(
        "SpringArm3D: collision is on by default and needs a probe (a ray function or ctx). Pass `probe`, or `collision: false` to let the lens pass through walls.",
      );
    if (!this.collision)
      reportMarkerOnce(
        SPRING_ARM_MARKER,
        "collision: false, so the camera arm passes through walls and geometry may hide the subject.",
      );
    if (probe === undefined || typeof probe === "function") this.#probe = probe;
    else {
      const query = {
        direction: new Vector3(),
        far: 0,
        origin: new Vector3(),
        targets: options.targets,
        exclude: options.exclude,
      };
      this.#probe = (origin, direction, far) => {
        query.origin.copy(origin);
        query.direction.copy(direction);
        query.far = far;
        return probe.raycast(query)?.distance;
      };
    }
  }

  /**
   * Writes into `out` the lens position on the segment `pivot` -> `lens`, pulled in front of the
   * first hit, and returns the arm length. `out` may be `lens`.
   */
  resolve(pivot: Vector3, lens: Vector3, out: Vector3, margin = this.margin): number {
    const direction = this.#direction.subVectors(lens, pivot);
    const full = direction.length();
    out.copy(lens);
    this.length = full;
    this.pulled = false;
    if (!this.collision || this.#probe === undefined || full <= this.minLength || full === 0)
      return full;
    direction.multiplyScalar(1 / full);
    const hit = this.#probe(pivot, direction, full + margin);
    if (hit === undefined || hit - margin >= full) return full;
    this.length = Math.max(this.minLength, hit - margin);
    this.pulled = true;
    out.copy(pivot).addScaledVector(direction, this.length);
    return this.length;
  }
}

/** A position in the follow frame: `x` metres to the right, `y` up, `z` behind the heading. */
export interface IFollowOffset {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
}

export interface IFollowCamera3DOptions {
  /** Where the lens sits from the target, in the follow frame (`z` is behind). */
  readonly offset: IFollowOffset;
  /** The arm that keeps the lens out of walls, or its options. Collision is on by default. */
  readonly arm: SpringArm3D | ISpringArm3DOptions;
  /** Metres above the target where the arm starts. Default 1: the chest, never the ground. */
  readonly pivotHeight?: number;
  /** Where the lens looks, from the target, in the follow frame. Default `{ y: pivotHeight }`. */
  readonly lookOffset?: IFollowOffset;
  /** Metres the look point leads ahead along the heading. Default 0. */
  readonly leadBase?: number;
  /** Seconds of horizontal velocity the look point leads by, eased at `rotationLag`. Default 0. */
  readonly leadPerMps?: number;
  /** Rate per second the lens closes on its place. Default 0: rigid. */
  readonly positionLag?: number;
  /** Rate per second the heading turns toward the travel direction. Default 0: it snaps. */
  readonly rotationLag?: number;
  /** Below this horizontal speed, in m/s, the heading follows `heading`, above it the velocity. Default 0.5. */
  readonly velocityFollowSpeed?: number;
  /** The lens's resting FOV in degrees. Default: the camera's FOV is left alone. */
  readonly fov?: number;
  /** Degrees a boost adds to `fov`. Default 0. */
  readonly boostFov?: number;
  /** Metres a boost adds behind the lens. Default 0. */
  readonly boostBack?: number;
  /** Rates per second the boost surge rises and falls. Defaults 5 and 2.2. */
  readonly boostRise?: number;
  readonly boostFall?: number;
  /** The most the lens banks, in radians, at `bank` 1. Default 0. */
  readonly maxBank?: number;
  /** Orbit elevation limits, in radians. Defaults -1.4 and 1.4. */
  readonly minPitch?: number;
  readonly maxPitch?: number;
  /** Orbit yaw limit either side of the heading, in radians. Default: unlimited. */
  readonly maxYaw?: number;
}

/** What the subject did this frame. Vectors are read, never kept. */
export interface IFollowCamera3DInput {
  readonly target: Vector3;
  /** The subject's nose. Without it and without speed the heading holds. */
  readonly heading?: { readonly x: number; readonly z: number };
  /** The subject's velocity: above `velocityFollowSpeed` the camera follows travel, not the nose. */
  readonly velocity?: { readonly x: number; readonly z: number };
  readonly boosting?: boolean;
  /** -1..1, scaled by `maxBank`. */
  readonly bank?: number;
}

const UP = new Vector3(0, 1, 0);

/**
 * A third-person follow camera: a heading eased toward travel, a damped lens on a `SpringArm3D`,
 * a look point that leads the motion, a boost FOV surge and an orbit with clamped pitch. Every
 * distance, rate and angle comes from the game; all state lives on the instance, so a new scene or
 * a hot reload starts clean.
 */
export class FollowCamera3D {
  readonly arm: SpringArm3D;
  /** The heading the frame follows, radians in the XZ plane (`atan2(z, x)`). Starts down -Z. */
  yaw = -Math.PI / 2;
  orbitYaw = 0;
  orbitPitch = 0;
  /** 0 at rest, 1 in a boost. */
  surge = 0;
  readonly #options: IFollowCamera3DOptions;
  readonly #eye = new Vector3();
  readonly #pivot = new Vector3();
  readonly #desired = new Vector3();
  readonly #look = new Vector3();
  /** The look-ahead, eased at `rotationLag` like the heading it leads along. */
  readonly #lead = new Vector3();
  readonly #forward = new Vector3();
  readonly #right = new Vector3();
  #snap = true;

  constructor(options: IFollowCamera3DOptions) {
    this.#options = options;
    this.arm = options.arm instanceof SpringArm3D ? options.arm : new SpringArm3D(options.arm);
  }

  /** Cut on the next update: no lag, the heading jumps. Call it after a teleport. */
  snap(): void {
    this.#snap = true;
  }

  /** Forget the orbit and the boost and cut on the next update. */
  reset(): void {
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    this.surge = 0;
    this.yaw = -Math.PI / 2;
    this.#snap = true;
  }

  /** Turn the orbit by pointer or stick deltas, in radians, inside the pitch and yaw limits. */
  orbit(yawDelta: number, pitchDelta: number): void {
    const o = this.#options;
    const maxYaw = o.maxYaw ?? Number.POSITIVE_INFINITY;
    this.orbitYaw = Number.isFinite(maxYaw)
      ? MathUtils.clamp(this.orbitYaw + yawDelta, -maxYaw, maxYaw)
      : MathUtils.euclideanModulo(this.orbitYaw + yawDelta + Math.PI, Math.PI * 2) - Math.PI;
    this.orbitPitch += pitchDelta;
    const base = this.#baseElevation();
    this.orbitPitch =
      MathUtils.clamp(base + this.orbitPitch, o.minPitch ?? -1.4, o.maxPitch ?? 1.4) - base;
  }

  update(camera: PerspectiveCamera, input: IFollowCamera3DInput, dt: number): void {
    if (!(dt >= 0)) throw new Error(`FollowCamera3D.update: dt must be seconds >= 0, got ${dt}.`);
    const cut = this.#snap;
    this.#snap = false;
    this.#turn(input, cut, dt);
    this.#boost(camera, input.boosting === true, cut, dt);
    this.#place(camera, input.target, cut, dt);
    this.#aim(camera, input, cut, dt);
  }

  /** Ease the heading toward travel above `velocityFollowSpeed`, toward the nose below it. */
  #turn(input: IFollowCamera3DInput, cut: boolean, dt: number): void {
    const { velocity, heading } = input;
    const followSpeed = this.#options.velocityFollowSpeed ?? 0.5;
    let wanted: number | undefined;
    if (velocity !== undefined && Math.hypot(velocity.x, velocity.z) > followSpeed)
      wanted = Math.atan2(velocity.z, velocity.x);
    else if (heading !== undefined && Math.hypot(heading.x, heading.z) > 1e-4)
      wanted = Math.atan2(heading.z, heading.x);
    if (wanted === undefined) return;
    const gap = MathUtils.euclideanModulo(wanted - this.yaw + Math.PI, Math.PI * 2) - Math.PI;
    const rate = this.#options.rotationLag ?? 0;
    this.yaw = cut || rate <= 0 ? wanted : this.yaw + gap * MathUtils.damp(0, 1, rate, dt);
  }

  /** The boost surge: eased in at `boostRise`, out at `boostFall`, read by the FOV and the arm. */
  #boost(camera: PerspectiveCamera, boosting: boolean, cut: boolean, dt: number): void {
    const o = this.#options;
    const goal = boosting ? 1 : 0;
    const rate = goal > this.surge ? (o.boostRise ?? 5) : (o.boostFall ?? 2.2);
    this.surge = cut ? goal : MathUtils.damp(this.surge, goal, rate, dt);
    if (o.fov === undefined) return;
    const fov = o.fov + (o.boostFov ?? 0) * this.surge;
    if (Math.abs(camera.fov - fov) <= 0.01) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  /** The lens: the authored offset turned by the orbit, damped, then pulled out of walls. */
  #place(camera: PerspectiveCamera, target: Vector3, cut: boolean, dt: number): void {
    const o = this.#options;
    const up = o.offset.y ?? 0;
    const back = (o.offset.z ?? 0) + (o.boostBack ?? 0) * this.surge;
    const length = Math.hypot(up, back);
    const elevation = Math.atan2(up, back) + this.orbitPitch;
    this.#frame(this.yaw + this.orbitYaw);
    this.#desired
      .copy(target)
      .addScaledVector(this.#right, o.offset.x ?? 0)
      .addScaledVector(UP, length * Math.sin(elevation))
      .addScaledVector(this.#forward, -length * Math.cos(elevation));
    const lag = o.positionLag ?? 0;
    if (cut || lag <= 0) this.#eye.copy(this.#desired);
    else this.#eye.lerp(this.#desired, MathUtils.damp(0, 1, lag, dt));
    this.#pivot.copy(target).addScaledVector(UP, o.pivotHeight ?? 1);
    const margin = Math.max(this.arm.margin, nearPlaneReach(camera));
    this.arm.resolve(this.#pivot, this.#eye, camera.position, margin);
  }

  /** Look at the lead point along the heading, then bank. */
  #aim(camera: PerspectiveCamera, input: IFollowCamera3DInput, cut: boolean, dt: number): void {
    const o = this.#options;
    const look = o.lookOffset ?? { y: o.pivotHeight ?? 1 };
    this.#frame(this.yaw);
    this.#look
      .copy(input.target)
      .addScaledVector(this.#right, look.x ?? 0)
      .addScaledVector(UP, look.y ?? 0)
      .addScaledVector(this.#forward, (o.leadBase ?? 0) - (look.z ?? 0));
    const lead = o.leadPerMps ?? 0;
    const velocity = input.velocity;
    const wantX = velocity === undefined ? 0 : velocity.x * lead;
    const wantZ = velocity === undefined ? 0 : velocity.z * lead;
    const rate = o.rotationLag ?? 0;
    const k = cut || rate <= 0 ? 1 : MathUtils.damp(0, 1, rate, dt);
    this.#lead.x += (wantX - this.#lead.x) * k;
    this.#lead.z += (wantZ - this.#lead.z) * k;
    this.#look.add(this.#lead);
    camera.lookAt(this.#look);
    const bank = input.bank ?? 0;
    if (bank !== 0 && o.maxBank !== undefined)
      camera.rotateZ(MathUtils.clamp(bank, -1, 1) * o.maxBank);
  }

  #baseElevation(): number {
    const o = this.#options.offset;
    return Math.atan2(o.y ?? 0, o.z ?? 0);
  }

  #frame(yaw: number): void {
    this.#forward.set(Math.cos(yaw), 0, Math.sin(yaw));
    this.#right.crossVectors(this.#forward, UP);
  }
}

/** Metres from the eye to a corner of the near plane: the lens must stop at least this far from a wall. */
function nearPlaneReach(camera: PerspectiveCamera): number {
  const halfHeight = Math.tan(MathUtils.degToRad(camera.fov) / 2);
  const halfWidth = halfHeight * (camera.aspect || 1);
  return camera.near * Math.hypot(1, halfHeight, halfWidth);
}
