import { BufferAttribute, BufferGeometry, Vector2, Vector3 } from "three";
import { headIndex } from "../indexed.js";
export interface IEyeOpening {
  readonly upper: readonly Vector3[];
  readonly lower: readonly Vector3[];
}
/**
 * Sample upper and lower lid paths for the optical shader in eye-local millimetres.
 * @requires npm i @threenative/metahuman
 * @situation update the 33 lacrimal and shadow samples from posed eyelid lands
 * @example const lidSamples = sampleEyeLids(opening, eyeCentre);
 */
export function sampleEyeLids(opening: IEyeOpening, centre: Vector3): Vector2[] {
  const { upper, lower } = opening;
  if (
    [upper, lower].some(
      (path) =>
        path.length !== 33 ||
        path.some((point) => ![point.x, point.y, point.z].every(Number.isFinite)),
    )
  )
    throw new RangeError("Eye opening requires 33 finite samples per lid");
  return upper.map(
    (point, i) =>
      new Vector2(
        (point.y - centre.y) * 1000 - 0.31,
        (headIndex(lower, i).y - centre.y) * 1000 - 0.07,
      ),
  );
}
/**
 * Build the eye opening shell or a narrow lower-lid meniscus from posed skin landmarks in metres.
 * @requires npm i @threenative/metahuman
 * @situation render socket occlusion and the wet tear film on separate surfaces
 * @example const film = buildEyeAccessory(opening, "lacrimal");
 */
export function buildEyeAccessory(
  opening: IEyeOpening,
  kind: "shell" | "lacrimal",
): BufferGeometry {
  sampleEyeLids(opening, new Vector3());
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= 32; i++) {
    const lower = headIndex(opening.lower, i);
    const upper = headIndex(opening.upper, i);
    const t = i / 32;
    const wetWidth = 0.000065 + 0.00018 * Math.sin(Math.PI * t);
    position.push(lower.x, lower.y, lower.z + 0.00009);
    if (kind === "shell") position.push(upper.x, upper.y, upper.z + 0.00009);
    else position.push(lower.x, lower.y + wetWidth, lower.z + 0.00011);
    uv.push(t, 0, t, 1);
    const v = i * 2;
    if (i) index.push(v - 2, v, v - 1, v - 1, v, v + 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
