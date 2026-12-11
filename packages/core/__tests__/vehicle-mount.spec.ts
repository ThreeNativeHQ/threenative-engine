import { BoxGeometry, Group, Mesh, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  mountVehicleBody,
  vehicleHeadingRotation,
  vehicleRideHeight,
} from "../src/vehicle-mount.js";

/**
 * Mounting a sculpted car on a ray-cast vehicle.
 *
 * The fixtures are measured, not guessed: a 2 m nose-to-tail body whose wheels are 0.7 m tall
 * boxes 1.5 m apart, so every expectation below is a number an author could read off the geometry.
 * What these cases pin is the arithmetic that shipped wrong once — the ride height, the wheel
 * radius, the yaw sign and the write-back onto the drawn nodes.
 */

const WHEELS = ["wheel-front-left", "wheel-front-right", "wheel-rear-left", "wheel-rear-right"];

/** A body with four wheel nodes named the way a kit names them, plus a placeholder shell. */
function sculpt(options: { wheelHeight?: number; wheelBase?: number } = {}): Group {
  const height = options.wheelHeight ?? 0.7;
  const halfBase = (options.wheelBase ?? 1.5) / 2;
  const root = new Group();
  const body = new Mesh(new BoxGeometry(2, 0.6, 1));
  body.name = "body";
  root.add(body);
  const shell = new Mesh(new BoxGeometry(1, 1, 1));
  shell.name = "placeholder-wheels";
  root.add(shell);
  for (const [index, name] of WHEELS.entries()) {
    const wheel = new Mesh(new BoxGeometry(height, height, height));
    wheel.name = name;
    // Front pair toward +x, left/right split on z: the nose is the sculpt's +x.
    wheel.position.set(index < 2 ? halfBase : -halfBase, 0, index % 2 === 0 ? 0.5 : -0.5);
    root.add(wheel);
  }
  return root;
}

describe("vehicleRideHeight", () => {
  it("sags a mass-normalised strut and reports the body offset", () => {
    // g = 24 m/s², stiffness 220: sag = 24 / 880 = 27.27 mm of a 240 mm strut.
    const { ride, sag } = vehicleRideHeight({ gravity: 24, restLength: 0.24, stiffness: 220 });
    expect(sag).toBeCloseTo(0.0272727, 6);
    expect(ride).toBeCloseTo(0.2127273, 6);
  });

  it("never draws the body below the road when the strut bottoms out", () => {
    // A 10 mm strut sags 27 mm: it is already on its bump stops, so there is no ride height left.
    const { ride } = vehicleRideHeight({ gravity: 24, restLength: 0.01, stiffness: 220 });
    expect(ride).toBe(0);
  });

  it("refuses a suspension it cannot ground", () => {
    expect(() => vehicleRideHeight({ gravity: 24, restLength: 0.24, stiffness: 0 })).toThrow(
      /TN_VEHICLE_MOUNT_INVALID/u,
    );
    expect(() => vehicleRideHeight({ gravity: 24, restLength: 0, stiffness: 220 })).toThrow(
      /TN_VEHICLE_MOUNT_INVALID/u,
    );
  });
});

describe("mountVehicleBody", () => {
  it("measures every wheel from its own mesh and grounds the body", () => {
    const visual = sculpt();
    const mount = mountVehicleBody({
      placeholders: ["placeholder-wheels", "already-removed"],
      suspension: { gravity: 24, restLength: 0.24, stiffness: 220 },
      visual,
      wheelNames: WHEELS,
    });
    expect(mount.wheels).toHaveLength(4);
    const [frontLeft, frontRight, rearLeft] = mount.wheels;
    expect(frontLeft?.position.x).toBeCloseTo(0.75, 6);
    expect(frontLeft?.position.z).toBeCloseTo(0.5, 6);
    expect(frontRight?.position.z).toBeCloseTo(-0.5, 6);
    expect(rearLeft?.position.x).toBeCloseTo(-0.75, 6);
    // Half the wheel's own height, read off the mesh rather than typed a second time.
    expect(frontLeft?.wheelRadius).toBeCloseTo(0.35, 6);
    // The body is lowered by the settled strut, not left a strut in the air.
    expect(mount.chassis.position.y).toBeCloseTo(-mount.ride, 6);
    expect(mount.ride).toBeGreaterThan(0);
    // A placeholder the sculpt still carries is hidden; one already gone is not an error.
    expect(mount.hidden).toEqual(["placeholder-wheels"]);
    expect(visual.getObjectByName("placeholder-wheels")?.visible).toBe(false);
  });

  it("scales measured positions into chassis metres", () => {
    const mount = mountVehicleBody({
      scale: 0.5,
      suspension: { gravity: 24, restLength: 0.24, stiffness: 220 },
      visual: sculpt(),
      wheelNames: WHEELS,
    });
    expect(mount.wheels[0]?.position.x).toBeCloseTo(0.375, 6);
  });

  it("aligns the drawn body to a map heading and writes the solved wheels back", () => {
    const visual = sculpt();
    const mount = mountVehicleBody({
      suspension: { gravity: 24, restLength: 0.24, stiffness: 220 },
      visual,
      wheelNames: WHEELS,
      yaw: Math.PI / 2,
    });
    // A map heading of +90° is three's -90°: +x turns toward -z.
    expect(mount.rigidBody.rotation.y).toBeCloseTo(-Math.PI / 2, 6);
    mount.follow({ x: 3, y: 1, z: -2 }, 0);
    expect(mount.rigidBody.position).toMatchObject({ x: 3, y: 1 - mount.ride, z: -2 });
    expect(mount.rigidBody.rotation.y).toBeCloseTo(0, 6);

    const rotations = [0.1, 0.2, 0.3, 0.4];
    mount.settle({ steering: 0.25, wheelRotation: (index) => rotations[index] ?? 0 });
    // The sign is inverted because the physics reports the rotation the other way round.
    expect(mount.wheels[2]?.node.rotation.z).toBeCloseTo(-0.3, 6);
    // Only the front pair steers.
    expect(mount.wheels[0]?.node.rotation.y).toBeCloseTo(0.25, 6);
    expect(mount.wheels[2]?.node.rotation.y).toBeCloseTo(0, 6);
  });

  it("moves wheel meshes with the solved suspension travel", () => {
    const visual = sculpt();
    visual.scale.setScalar(0.5);
    const chassis = new Group();
    chassis.add(visual);
    const mount = mountVehicleBody({
      rigidBody: chassis,
      scale: 0.5,
      suspension: { gravity: 24, restLength: 0.24, stiffness: 220 },
      visual,
      wheelNames: WHEELS,
    });
    mount.settle({
      steering: 0,
      wheelRotation: () => 0,
      wheelSuspensionLength: (index) => mount.ride + (index === 0 ? -0.04 : 0.02),
    });
    expect(mount.wheels[0]?.node.getWorldPosition(new Vector3()).y).toBeCloseTo(-mount.ride + 0.04);
    expect(mount.wheels[1]?.node.getWorldPosition(new Vector3()).y).toBeCloseTo(-mount.ride - 0.02);
  });

  it("fails naming a wheel the sculpt does not have", () => {
    expect(() =>
      mountVehicleBody({
        suspension: { gravity: 24, restLength: 0.24, stiffness: 220 },
        visual: sculpt(),
        wheelNames: ["wheel-missing"],
      }),
    ).toThrow(/the sculpt has no 'wheel-missing' node/u);
  });

  it("maps a heading to three's rotation in one place", () => {
    expect(vehicleHeadingRotation(0)).toBeCloseTo(0, 12);
    expect(vehicleHeadingRotation(Math.PI)).toBeCloseTo(-Math.PI, 12);
  });
});
