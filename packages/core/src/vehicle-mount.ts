import { Box3, type Object3D, Vector3 } from "three";

/**
 * Mounting a sculpted body and its wheels onto a ray-cast vehicle, and grounding it.
 *
 * Every vehicle game writes this same block by hand: read each wheel node's centre and radius off
 * the mesh, feed them to `VehicleBody3D`'s suspension, write the solved spin and steer back onto
 * the nodes, and lower the drawn body by the strut's sag so the tyres sit on the tarmac instead of
 * hovering a strut above it. Getting one of those wrong is invisible until it is measured — a kit
 * shipped a 3 m car whose body stood 11.6 cm above its own collider, and the only evidence was
 * tires floating over asphalt in a screenshot.
 *
 * The mechanism lives here, in one place, with the numbers measured from the geometry the game
 * gave it. It moves what it is handed and decides no look: the sculpt, the wheel names, the
 * suspension, the placeholders and the yaw all come from the game.
 *
 * The two yaw conventions meet here too. A heading is measured the way a map is — `atan2(z, x)` of
 * the direction the nose points — while three's `rotation.y` turns +x toward -z, so the drawn
 * body's rotation is the negated heading. {@link vehicleHeadingRotation} is that one line, exported
 * so a game that sets its own rotation does not re-derive the sign.
 */

export interface IVehicleSuspension {
  /** Godot's `suspensionRestLength`: the strut's length before sag, metres. */
  readonly restLength: number;
  /**
   * Mass-normalised stiffness — a frequency squared, as Godot's `VehicleWheel3D` takes it. The
   * sag is `gravity / (4 * stiffness)`; a classic newtons-per-metre stiffness here bottoms the
   * suspension out, which reads as a car sitting on its bump stops.
   */
  readonly stiffness: number;
  /** World gravity, metres per second squared. */
  readonly gravity: number;
}

export interface IVehicleMountOptions {
  /** The sculpted body. Its origin becomes the chassis origin; its nose is its local +x. */
  readonly visual: Object3D;
  /** Wheel node names, in the physics vehicle's wheel order. */
  readonly wheelNames: readonly string[];
  readonly suspension: IVehicleSuspension;
  /**
   * The uniform scale the game already applied to the sculpt (for example `normaliseToMetres`),
   * so measured wheel positions come back in chassis metres rather than the sculpt's own units.
   */
  readonly scale?: number;
  /** Heading the nose points along, `atan2(z, x)`. Default 0 (nose along +x). */
  readonly yaw?: number;
  /**
   * Placeholder shells to hide — a kit's stand-in wheels or body while a sculpted asset loads.
   * A name that is not in the sculpt is skipped: the game may already have removed it.
   */
  readonly placeholders?: readonly string[];
  /**
   * The object the solved chassis transform is written onto. Defaults to the visual itself; a game
   * that parents the sculpt inside a rigid-body group passes that group.
   */
  readonly rigidBody?: Object3D;
}

/** One wheel as the physics needs it and as the sculpt draws it. */
export interface IVehicleWheelMount {
  readonly node: Object3D;
  /** Wheel centre in the chassis frame, metres. */
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  /** Wheel radius, measured from the node's own bounds, metres. */
  readonly wheelRadius: number;
}

/** What the solved vehicle reports back each step. */
export interface IVehicleWheelState {
  /** Signed rotation about the wheel's axle, radians, as the physics solved it. */
  wheelRotation(index: number): number;
  /** Solved strut length in metres when the physics provides it. */
  wheelSuspensionLength?(index: number): number;
  /** Front-wheel steer angle, radians. */
  readonly steering: number;
}

export interface IVehicleMount {
  /** The sculpt, lowered by {@link ride} and turned to {@link IVehicleMountOptions.yaw}. */
  readonly chassis: Object3D;
  /** The object the chassis transform is written onto. */
  readonly rigidBody: Object3D;
  readonly wheels: readonly IVehicleWheelMount[];
  /** Strut sag for this world: `gravity / (4 * stiffness)`, metres. */
  readonly sag: number;
  /** How far the body was lowered: the settled strut length, metres. */
  readonly ride: number;
  /** Names hidden as placeholder shells, in the order they were asked for. */
  readonly hidden: readonly string[];
  /** Place the chassis at a solved body transform: world position and map heading. */
  follow(
    position: { readonly x: number; readonly y: number; readonly z: number },
    yaw: number,
  ): void;
  /** Copy the physics wheels' spin and steer onto the sculpt's nodes. */
  settle(wheels: IVehicleWheelState): void;
}

/** The one place the two yaw conventions meet: a map heading is the negated `rotation.y`. */
export function vehicleHeadingRotation(yaw: number): number {
  return -yaw;
}

/**
 * A strut's sag and the body offset it implies.
 *
 * `sag = gravity / (4 * stiffness)` is what mass-normalised stiffness means: the strut settles a
 * quarter of `g/k` below its rest length. The body is drawn one settled strut above the wheel
 * contacts, so the offset is the rest length minus that sag.
 */
export function vehicleRideHeight(suspension: IVehicleSuspension): {
  readonly ride: number;
  readonly sag: number;
} {
  if (!(suspension.stiffness > 0)) {
    throw new Error(
      "TN_VEHICLE_MOUNT_INVALID: suspension.stiffness must be a positive mass-normalised value.",
    );
  }
  if (!(suspension.restLength > 0)) {
    throw new Error(
      "TN_VEHICLE_MOUNT_INVALID: suspension.restLength must be a positive length in metres.",
    );
  }
  const sag = suspension.gravity / (4 * suspension.stiffness);
  // A strut that sags past its own rest length has no ride height left to give; the body sits on
  // its bump stops rather than being drawn below the road.
  return { ride: Math.max(0, suspension.restLength - sag), sag };
}

const _box = new Box3();
const _size = new Vector3();
const _point = new Vector3();

function requireNamed(visual: Object3D, name: string): Object3D {
  const found = visual.getObjectByName(name);
  if (found === undefined) {
    throw new Error(`TN_VEHICLE_MOUNT_INVALID: the sculpt has no '${name}' node.`);
  }
  return found;
}

/**
 * Read one wheel's physics description off its own mesh.
 *
 * The position comes from the node rather than a second copy of the numbers, and the radius from
 * the node's own bounds, so reshaping the sculpt in the game's `render/` code moves the suspension
 * with it and the physics can never describe a wheel the scene does not draw.
 */
function describeWheel(visual: Object3D, name: string, scale: number): IVehicleWheelMount {
  const node = requireNamed(visual, name);
  visual.updateWorldMatrix(true, true);
  _box.setFromObject(node, true);
  if (_box.isEmpty()) {
    throw new Error(`TN_VEHICLE_MOUNT_INVALID: '${name}' has no geometry to measure.`);
  }
  // `worldToLocal` divides out the sculpt's uniform scale; the chassis frame is that times it.
  const local = visual.worldToLocal(_box.getCenter(_point)).multiplyScalar(scale);
  return {
    node,
    position: { x: local.x, y: local.y, z: local.z },
    // Half the wheel's vertical extent. True for any wheel whose axle is horizontal, which is
    // every wheel a ray-cast vehicle casts from: the vertical direction is across its radius.
    wheelRadius: _box.getSize(_size).y / 2,
  };
}

/**
 * Mount a sculpted body on a ray-cast vehicle: measure the wheels, hide the placeholders, ground
 * the chassis, and keep the drawn wheels on the solved suspension.
 *
 * @situation replace a kit's placeholder car with a sculpted body and its own wheel nodes
 * @constraint the wheel names must exist in the sculpt; a missing one fails rather than mounting three wheels
 * @example
 * const mount = mountVehicleBody({ visual: car, wheelNames: ["wheel-front-left", …], suspension: { gravity: 24, restLength: 0.24, stiffness: 220 } });
 * new VehicleBody3D({ shape, wheels: mount.wheels.map(({ position, wheelRadius }) => ({ position, wheelRadius, … })) });
 * onStep(() => { mount.follow(body.position, heading); mount.settle(body); });
 */
export function mountVehicleBody(options: IVehicleMountOptions): IVehicleMount {
  const scale = options.scale ?? 1;
  if (!(scale > 0)) {
    throw new Error("TN_VEHICLE_MOUNT_INVALID: scale must be a positive uniform factor.");
  }
  if (options.wheelNames.length === 0) {
    throw new Error(
      "TN_VEHICLE_MOUNT_INVALID: at least one wheel name is needed to mount a vehicle.",
    );
  }
  const { ride, sag } = vehicleRideHeight(options.suspension);
  const hidden: string[] = [];
  for (const name of options.placeholders ?? []) {
    const shell = options.visual.getObjectByName(name);
    if (shell === undefined) continue;
    shell.visible = false;
    hidden.push(name);
  }
  const wheels = options.wheelNames.map((name) => describeWheel(options.visual, name, scale));
  const up = new Vector3(0, 1, 0).transformDirection(options.visual.matrixWorld);
  const wheelTravel = wheels.map(({ node }) => {
    const origin = node.position.clone();
    const parent = node.parent;
    const localUp =
      parent === null ? up : parent.worldToLocal(parent.getWorldPosition(new Vector3()).add(up));
    return (length: number): void => {
      node.position.copy(origin).addScaledVector(localUp, ride - length);
    };
  });
  // The sculpt's origin sits on its authored ground line; the physics puts the wheel contacts one
  // settled strut below the chassis origin. Lowering the body by exactly that is what stops a car
  // being drawn a strut in the air.
  options.visual.position.y = -ride;
  const rigidBody = options.rigidBody ?? options.visual;
  const rideOffset = rigidBody === options.visual ? ride : 0;
  rigidBody.rotation.y = vehicleHeadingRotation(options.yaw ?? 0);
  return {
    chassis: options.visual,
    hidden,
    ride,
    rigidBody,
    sag,
    wheels,
    follow(position, bodyYaw) {
      rigidBody.position.set(position.x, position.y - rideOffset, position.z);
      rigidBody.rotation.y = vehicleHeadingRotation(bodyYaw);
    },
    settle(wheelsState) {
      for (const [index, wheel] of wheels.entries()) {
        // Rolling forward turns the wheel about its own -z, and the physics reports the rotation
        // the other way, so the sign is inverted here; the front pair also takes its steer angle.
        wheel.node.rotation.z = -wheelsState.wheelRotation(index);
        if (index < 2) wheel.node.rotation.y = wheelsState.steering;
        const length = wheelsState.wheelSuspensionLength?.(index);
        if (length !== undefined && Number.isFinite(length) && length >= 0)
          wheelTravel[index]?.(length);
      }
    },
  };
}
