import { Matrix4, Vector3 } from "three";
import { slidingContact } from "./occlusion.js";
import type { IDentition } from "./types.js";

type Pins = readonly [number, number, number];
export type DentalJawPose = readonly [Matrix4, Matrix4];

function basis(points: Float32Array, [left, right, front]: Pins) {
  const a = new Vector3().fromArray(points, left * 3);
  const b = new Vector3().fromArray(points, right * 3);
  const c = new Vector3().fromArray(points, front * 3);
  const x = b.clone().sub(a);
  const forward = c.clone().sub(a.lerp(b, 0.5));
  const y = forward.cross(x);
  if (!Number.isFinite(y.lengthSq()) || y.lengthSq() < 1e-20)
    throw new Error("Degenerate rigid dental jaw pins");
  x.normalize();
  y.normalize();
  return new Matrix4().makeBasis(x, y, x.clone().cross(y)).setPosition(c);
}

/**
 * Track both rigid jaw frames using three non-crown vertex IDs per jaw in FACE order.
 * @requires npm i @threenative/metahuman
 * @situation attach procedurally generated dentition to a fitted head and its evaluated facial poses
 * @example const jaws = trackDentalJaws(neutralFrame.open, pins).pose(animatedFrame.positions, dentition);
 */
export function trackDentalJaws(rest: Float32Array, pins: readonly [Pins, Pins]) {
  if (
    rest.length % 3 ||
    pins.some((row) =>
      row.some((id) => !Number.isInteger(id) || id < 0 || id * 3 + 2 >= rest.length),
    )
  )
    throw new Error("Invalid dental jaw pin indices");
  const upper: Pins = [...pins[0]];
  const lower: Pins = [...pins[1]];
  const upperInverse = basis(rest, upper).invert();
  const lowerInverse = basis(rest, lower).invert();
  return {
    pose(points: Float32Array, shape?: IDentition): DentalJawPose {
      if (points.length !== rest.length) throw new Error("Mismatched dental jaw positions");
      const top = basis(points, upper).multiply(upperInverse);
      const bottom = basis(points, lower).multiply(lowerInverse);
      if (shape) {
        const drop = slidingContact(shape, top.clone().invert().multiply(bottom));
        const offset = new Vector3().setFromMatrixColumn(top, 1).multiplyScalar(-drop);
        bottom.setPosition(offset.add(new Vector3().setFromMatrixPosition(bottom)));
      }
      return [top, bottom];
    },
  };
}
