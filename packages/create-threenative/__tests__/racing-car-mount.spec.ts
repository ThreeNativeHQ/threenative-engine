import { mountVehicleBody } from "@threenative/core";
import { Box3, Group, type Object3D } from "three";
import { describe, expect, it } from "vitest";
import { prepareVehicleConventions } from "../templates/racing/src/conventions.js";
import {
  CAR,
  RIDE,
  SAG,
  WHEEL_NAMES,
  noseRotation,
} from "../templates/racing/src/entities/CarBody.js";
import { createMaterials } from "../templates/racing/src/render/materials.js";
import { vehicle } from "../templates/racing/src/render/shapes.js";
import { tarmacPlaneHeight } from "../templates/racing/src/track/circuit.js";

/**
 * The racing kit's car on the racing kit's road, mounted through core's `mountVehicleBody`.
 *
 * `CarBody` used to measure its own wheels, negate its own yaw, subtract its own strut sag and
 * write its own spin and steer. Every one of those is arithmetic the framework now owns, so what
 * this pins is that the kit's *actual* sculpt and *actual* road still stand on each other: with
 * the chassis at a settled pose on the collider, all four tire bottoms land inside five
 * millimetres of the drawn asphalt — the distance the tarmac itself is lifted off its collider.
 */

/** Five millimetres: the budget the road's tarmac lift uses, and the most a tire may miss by. */
const SURFACE_BUDGET = 0.005;
/** The tarmac strips are drawn this far above the collider the tyres stand on. */
const TARMAC_LIFT = 0.004;
/** A straight of the circuit, at its own drawn height. */
const STRAIGHT_Y = 12;

function mountedCar(yaw = 0) {
  const visual = vehicle(createMaterials());
  const scale = prepareVehicleConventions(visual);
  const rigidBody = new Group();
  const mount = mountVehicleBody({
    rigidBody,
    scale,
    suspension: {
      gravity: CAR.gravity,
      restLength: CAR.suspensionRestLength,
      stiffness: CAR.suspensionStiffness,
    },
    visual,
    wheelNames: WHEEL_NAMES,
    yaw,
  });
  // `CarBody` parents the sculpt after mounting, so the harness does too.
  rigidBody.add(visual);
  return { mount, rigidBody, scale, visual };
}

/** Each wheel node's lowest point in world space, after the pose is written. */
function tireBottoms(visual: Object3D, nodes: readonly Object3D[]): number[] {
  visual.updateWorldMatrix(true, true);
  return nodes.map((node) => new Box3().setFromObject(node, true).min.y);
}

describe("the racing kit's car mount", () => {
  it("puts all four tire bottoms within 5 mm of the drawn asphalt at a settled road pose", () => {
    const { mount, rigidBody } = mountedCar();
    const collider = tarmacPlaneHeight(STRAIGHT_Y, 0, 0, 0);
    const asphalt = tarmacPlaneHeight(STRAIGHT_Y, 0, 0, TARMAC_LIFT);
    // The settled pose: the chassis origin rides one settled strut above the wheel contacts.
    rigidBody.position.set(0, collider + mount.ride, 0);
    const bottoms = tireBottoms(
      rigidBody,
      mount.wheels.map((wheel) => wheel.node),
    );
    expect(bottoms).toHaveLength(4);
    for (const [index, bottom] of bottoms.entries()) {
      const gap = Math.abs(bottom - asphalt);
      expect(gap, `${WHEEL_NAMES[index]} bottom vs drawn asphalt`).toBeLessThanOrEqual(
        SURFACE_BUDGET,
      );
      // And it is the road's own tarmac lift, not a coincidence inside the budget: the tyres stand
      // on the collider, and that is what the strips are drawn above.
      expect(asphalt - bottom).toBeCloseTo(TARMAC_LIFT, 6);
    }
    // A level road at a settled pose: every corner is grounded alike, to within a micron of the
    // lathe bounds' own float noise.
    for (const bottom of bottoms.slice(1)) expect(bottom).toBeCloseTo(bottoms[0] as number, 6);
  });

  it("measures the sculpt's own wheels, so reshaping the car moves the suspension with it", () => {
    const { mount, scale } = mountedCar();
    expect(mount.wheels.map((wheel) => wheel.node.name)).toEqual([...WHEEL_NAMES]);
    // `shapes.ts` authors 0.33 m front tyres and 0.37 m rear ones before normalising to metres.
    const radii = mount.wheels.map((wheel) => wheel.wheelRadius);
    expect(radii[0]).toBeCloseTo(0.33 * scale, 6);
    expect(radii[1]).toBeCloseTo(0.33 * scale, 6);
    expect(radii[2]).toBeCloseTo(0.37 * scale, 6);
    expect(radii[3]).toBeCloseTo(0.37 * scale, 6);
    // Front axle ahead of the centre of mass, rear axle behind it, both at the authored track.
    for (const [index, wheel] of mount.wheels.entries()) {
      expect(wheel.position.y).toBeCloseTo(radii[index] as number, 6);
      expect(Math.abs(wheel.position.z)).toBeCloseTo(0.72 * scale, 6);
    }
    expect(mount.wheels[0]?.position.x).toBeCloseTo(1.28 * scale, 6);
    expect(mount.wheels[2]?.position.x).toBeCloseTo(-1.42 * scale, 6);
  });

  it("settles the body by the same ride the kit exports", () => {
    const { mount, visual } = mountedCar();
    expect(mount.sag).toBe(SAG);
    expect(mount.ride).toBe(RIDE);
    expect(mount.ride).toBeGreaterThan(0);
    expect(visual.position.y).toBeCloseTo(-RIDE, 12);
  });

  it("keeps the exact aim: a map heading is the negated rotation.y, as before", () => {
    for (const yaw of [0, 0.7, -2.1, Math.PI, -Math.PI / 2]) {
      const { mount, rigidBody } = mountedCar(yaw);
      expect(rigidBody.rotation.y).toBeCloseTo(-yaw, 12);
      expect(noseRotation(yaw)).toBeCloseTo(-yaw, 12);
      expect(mount.rigidBody).toBe(rigidBody);
      // `follow` is the same conversion for a solved pose, so a tick cannot flip the sign.
      mount.follow({ x: 4, y: RIDE, z: -3 }, yaw);
      expect(rigidBody.position.toArray()).toEqual([4, RIDE, -3]);
      expect(rigidBody.rotation.y).toBeCloseTo(-yaw, 12);
    }
  });
});
