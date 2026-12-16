import { Quaternion, Vector3 } from "three";
import { type IBuoyancyHullPoint, pointVector, shapeVolume } from "./Buoyancy3D.js";
import type { RigidBody3D } from "./RigidBody3D.js";
import type { IPhysicsContext } from "./plugin.js";

/** The fluid under one point. `ShallowWaterField.sample` and `FluidParticles3D.sample` both fit. */
export interface IFluidForceSample {
  /** Surface height in metres. */
  readonly height: number;
  /** Water depth in metres; a point over a dry cell (depth 1 mm or less) feels no fluid. */
  readonly depth?: number;
  /** Horizontal flow in m/s. Absent means still water. */
  readonly velocity?: { readonly x: number; readonly z: number };
}

/** What `displace` wrote for one hull point; `release` takes exactly that back. */
export interface IFluidDisplacement {
  release(): void;
}

/** A fluid a body sits in. `displace` is the body-into-water half; without it coupling is one way. */
export interface IFluidForceField {
  readonly buoyancy?: boolean;
  readonly dragEnabled?: boolean;
  readonly twoWayInteraction?: boolean;
  /** Wave fields respond to changes in immersion instead of holding an occupied volume. */
  interact?(
    x: number,
    z: number,
    radius: number,
    previous: number,
    fraction: number,
    velocity: { x: number; y: number; z: number },
    dt: number,
  ): void;
  sample(x: number, z: number): IFluidForceSample | undefined;
  displace?(x: number, z: number, radius: number, volume: number): IFluidDisplacement | undefined;
}

export interface IFluidForce3DOptions {
  readonly body: RigidBody3D;
  readonly fluid: IFluidForceField;
  readonly hullPoints: readonly IBuoyancyHullPoint[];
  readonly physics?: IPhysicsContext;
  /** Fluid density in the same units as the body's mass. Default 1000. */
  readonly density?: number;
  /**
   * Drag rate in 1/s: the force is `density · drag · submergedVolume · (flow - bodyVelocity)`, so a
   * neutrally buoyant body closes 63% of its speed gap to the flow each `1 / drag` seconds.
   * Default 1.
   */
  readonly drag?: number;
  readonly gravity?: number;
  /** Total displaced volume when points do not carry individual volumes. Default: the shape's. */
  readonly volume?: number;
  /** Vertical sample span that turns a hull point into a partial volume. */
  readonly pointSpacing?: number;
  /**
   * Write the submerged volume back into the fluid through `fluid.displace`, so the body pushes a
   * bow wave. Default true when the fluid has `displace`; `false` is the named one-way override.
   */
  readonly displace?: boolean;
  /** Convention switch: false stops applying force; measurement continues. Default true. */
  readonly force?: boolean;
}

interface IPointState {
  readonly position: Vector3;
  readonly volume: number;
  readonly spacing: number;
  /** Horizontal radius of the column this point stands for. */
  readonly radius: number;
  readonly world: Vector3;
  readonly force: { x: number; y: number; z: number };
  previous: number;
  fraction: number;
  flowX: number;
  flowZ: number;
  /** What this point last wrote into the fluid, so it can take exactly that back. */
  written: IFluidDisplacement | undefined;
}

/** A point over less water than this is on dry ground. */
const DRY_DEPTH = 1e-3;

function positive(name: string, value: number): number {
  if (!Number.isFinite(value) || value <= 0)
    throw new Error(`FluidForce3D.${name} must be positive.`);
  return value;
}

/**
 * Two-way coupling between a rigid body and a fluid that moves: buoyancy plus drag toward the
 * fluid's own velocity under each hull point, applied before the fixed physics step, and the
 * body's submerged volume written back into the fluid. `Buoyancy3D` floats a body on a surface
 * that only rises and falls; this one is carried by a current and pushes the water aside.
 *
 * After Unreal's pontoon model (`UE 5.8.3: Engine/Plugins/Experimental/Water/Source/Runtime/Public/
 * BuoyancyComponentSimulation.h:239` `ComputeWaterForce`, `:306` `ComputeBuoyancy`): buoyancy from
 * the submerged volume, and a drag linear in the velocity difference to the water
 * (`BuoyancyTypes.h:222-235`, `DragCoefficient`). The write-back follows Niagara's
 * `Grid2D_SW_DistributeOverlapVolume`.
 */
export class FluidForce3D {
  readonly body: RigidBody3D;
  readonly fluid: IFluidForceField;
  readonly density: number;
  readonly drag: number;
  readonly gravity: number;
  readonly displaces: boolean;
  force: boolean;
  readonly #physics: IPhysicsContext;
  readonly #points: readonly IPointState[];
  readonly #rotation = new Quaternion();
  #submergedFraction = 0;
  #disposed = false;

  constructor(options: IFluidForce3DOptions) {
    if (options.hullPoints.length === 0)
      throw new Error("FluidForce3D.hullPoints must contain at least one point.");
    if (typeof options.fluid?.sample !== "function")
      throw new Error("FluidForce3D.fluid must have sample(x, z).");
    const physics = options.physics ?? options.body.physics;
    if (physics === undefined || physics.addBuoyancy === undefined)
      throw new Error("FluidForce3D requires the body's physics context.");
    if (options.body.object === undefined)
      throw new Error("FluidForce3D requires a body with an object.");
    this.body = options.body;
    this.fluid = options.fluid;
    this.density = positive("density", options.density ?? 1_000);
    this.drag = options.fluid.dragEnabled === false ? 0 : (options.drag ?? 1);
    if (!Number.isFinite(this.drag) || this.drag < 0)
      throw new Error("FluidForce3D.drag must be non-negative.");
    this.gravity = positive("gravity", options.gravity ?? 9.81);
    this.displaces =
      options.displace ??
      options.fluid.twoWayInteraction ??
      typeof options.fluid.displace === "function";
    if (this.displaces && !options.fluid.interact && typeof options.fluid.displace !== "function")
      throw new Error("FluidForce3D.displace needs a fluid with displace(x, z, radius, volume).");
    this.force = options.force ?? true;
    this.#physics = physics;

    const total = positive("volume", options.volume ?? shapeVolume(options.body));
    const local = options.hullPoints.map(({ position }) => pointVector(position));
    const ys = local.map((point) => point.y);
    const spacing = options.pointSpacing ?? Math.max(Math.max(...ys) - Math.min(...ys), 1);
    this.#points = options.hullPoints.map((point, index) => {
      const volume = positive("hullPoints.volume", point.volume ?? total / local.length);
      const height = positive("hullPoints.spacing", point.spacing ?? spacing);
      return {
        position: local[index] as Vector3,
        volume,
        spacing: height,
        radius: Math.sqrt(volume / height / Math.PI),
        world: new Vector3(),
        force: { x: 0, y: 0, z: 0 },
        previous: 0,
        fraction: 0,
        flowX: 0,
        flowZ: 0,
        written: undefined,
      };
    });
    physics.addBuoyancy(this);
  }

  /** Submerged share of the hull's volume at the last step, 0..1. */
  get submergedFraction(): number {
    return this.#submergedFraction;
  }

  /** Called by `rapier()` immediately before its fixed-step backend call. */
  apply(deltaTime: number): void {
    if (this.#disposed) return;
    if (!Number.isFinite(deltaTime) || deltaTime < 0)
      throw new Error("FluidForce3D.apply requires a finite non-negative deltaTime.");
    if (this.body.disposed) {
      this.dispose();
      return;
    }
    this.#measure();
    if (this.force) {
      const velocity = this.body.linearVelocity;
      const lift = this.fluid.buoyancy === false ? 0 : this.density * this.gravity;
      for (const point of this.#points) {
        const submerged = point.volume * point.fraction;
        if (submerged === 0) continue;
        const pull = this.density * this.drag * submerged;
        point.force.x = pull * (point.flowX - velocity.x);
        point.force.y = pull * -velocity.y + lift * submerged;
        point.force.z = pull * (point.flowZ - velocity.z);
        this.body.applyForceAtPoint(point.force, point.world);
      }
    }
    if (this.displaces) this.#respond(deltaTime);
  }
  // All probes read the same surface before any point disturbs it.
  #respond(dt: number) {
    if (this.fluid.interact) {
      const velocity = this.body.linearVelocity;
      for (const p of this.#points)
        if (p.previous || p.fraction)
          this.fluid.interact(p.world.x, p.world.z, p.radius, p.previous, p.fraction, velocity, dt);
    } else for (const point of this.#points) this.#write(point);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#physics.removeBuoyancy?.(this);
    for (const point of this.#points) this.#take(point);
  }

  #measure(): void {
    const object = this.body.object as NonNullable<RigidBody3D["object"]>;
    this.#rotation.copy(object.quaternion);
    let volume = 0;
    let submerged = 0;
    for (const point of this.#points) {
      point.world.copy(point.position).applyQuaternion(this.#rotation).add(object.position);
      point.previous = point.fraction;
      const sample = this.fluid.sample(point.world.x, point.world.z);
      if (sample === undefined || (sample.depth !== undefined && sample.depth <= DRY_DEPTH)) {
        point.previous = 0;
        point.fraction = 0;
      } else {
        if (!Number.isFinite(sample.height))
          throw new Error("FluidForce3D.fluid height must be finite.");
        point.fraction = Math.max(
          0,
          Math.min(1, 0.5 + (sample.height - point.world.y) / point.spacing),
        );
        point.flowX = sample.velocity?.x ?? 0;
        point.flowZ = sample.velocity?.z ?? 0;
      }
      volume += point.volume;
      submerged += point.volume * point.fraction;
    }
    this.#submergedFraction = submerged / volume;
  }

  /** Move this point's volume in the fluid from where it was to where it is. */
  #write(point: IPointState): void {
    this.#take(point);
    const volume = point.volume * point.fraction;
    if (volume === 0) return;
    point.written = this.fluid.displace?.(point.world.x, point.world.z, point.radius, volume);
  }

  #take(point: IPointState): void {
    point.written?.release();
    point.written = undefined;
  }
}
