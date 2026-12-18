import { Box3, Matrix4, Vector3, Vector4 } from "three";
import { headIndex } from "../indexed.js";
import type { DentalJawPose } from "./dental-frame.js";
import { checkDentalMatrix } from "./dental-identity.js";
import type { IDentition } from "./types.js";

/**
 * Fit 28 shadow spheres to the body of the crowns and move them with the jaws.
 * @requires npm i @threenative/metahuman
 * @situation approximate occlusion from neighboring and opposing crowns without baking scene lighting
 * @example const shadow = createCrownShadows(dentition); shadow.pose(jaws);
 */
export function createCrownShadows(shape: IDentition) {
  const point = new Vector3();
  const box = new Box3();
  const rest = shape.crowns.map(({ start, end }) => {
    box.makeEmpty();
    for (let i = start; i < end; i++) {
      const level = headIndex(shape.tissue, i * 4 + 1);
      if (level > 0.15 && level < 0.55) box.expandByPoint(point.fromArray(shape.positions, i * 3));
    }
    const centre = box.getCenter(new Vector3());
    box.getSize(point);
    return { centre, radius: 0.47 * Math.max(point.x, point.z) };
  });
  const spheres = rest.map(() => new Vector4());
  const pose = (jaws: DentalJawPose) => {
    for (const jaw of jaws) checkDentalMatrix(jaw);
    const scales = jaws.map((jaw) => Math.cbrt(jaw.determinant()));
    rest.forEach(({ centre, radius }, i) => {
      const jaw = i < 14 ? 0 : 1;
      point.copy(centre).applyMatrix4(jaws[jaw]);
      headIndex(spheres, i).set(point.x, point.y, point.z, radius * headIndex(scales, jaw));
    });
  };
  const identity = new Matrix4();
  pose([identity, identity]);
  return { spheres, pose };
}
