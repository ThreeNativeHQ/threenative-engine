/**
 * A synthetic head built in code: a parametric shape over unit directions, linear in five
 * centimetre controls (width, depth, jaw, chin, nose). The height stays fixed, so the photo fit can
 * tell head size from camera distance. Units are metres; the head centre is the origin, +Y up and
 * +Z forward (the face). The template, the scan and the display meshes sample the same surface at
 * different resolutions, so the scan has its own topology.
 */
import { SphereGeometry } from "three";

export const CONTROLS = ["width", "depth", "jaw", "chin", "nose"] as const;
/** The scan's identity in centimetres. */
export const TRUTH = Float64Array.of(0.6, -0.5, 0.9, 0.7, 0.5);
const RADII = [0.075, 0.1, 0.09] as const;
const CM = 0.01;

export interface IHeadMesh {
  /** Unit directions, packed XYZ. */
  readonly directions: Float32Array;
  readonly triangles: Uint32Array;
  readonly template: Float32Array;
  /** One packed XYZ column per control: metres per centimetre. */
  readonly basis: readonly Float64Array[];
}

/** Longitude toward +X from the face and latitude toward +Y, in radians. */
export function angles(x: number, y: number, z: number): readonly [number, number] {
  return [Math.atan2(x, z), Math.asin(Math.max(-1, Math.min(1, y)))];
}

export function direction(lon: number, lat: number): readonly [number, number, number] {
  return [Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat)];
}

const nose = (x: number, y: number, z: number) => {
  const [lon, lat] = angles(x, y, z);
  return Math.exp(-((lon / 0.16) ** 2 + ((lat + 0.05) / 0.18) ** 2)) * Math.max(0, z);
};

/** The base surface point and the five control derivatives at one unit direction. */
function sample(x: number, y: number, z: number) {
  const below = Math.max(0, -y);
  const base = [RADII[0] * x, RADII[1] * y, RADII[2] * z + 0.018 * nose(x, y, z)];
  const columns = [
    [CM * x, 0, 0],
    [0, 0, CM * z],
    [CM * x * below, 0, 0],
    [0, 0, CM * below * below * Math.max(0, z)],
    [0, 0, CM * nose(x, y, z)],
  ];
  return { base, columns };
}

export function surfacePoint(
  [x, y, z]: readonly [number, number, number],
  controls: Float64Array,
): [number, number, number] {
  const { base, columns } = sample(x, y, z);
  return [0, 1, 2].map((axis) =>
    columns.reduce(
      (sum, column, i) => sum + (column[axis] as number) * (controls[i] as number),
      base[axis] as number,
    ),
  ) as [number, number, number];
}

/** Samples the head on a latitude-longitude grid of `columns` by `rows` cells. */
export function headMesh(columns: number, rows: number): IHeadMesh {
  const sphere = new SphereGeometry(1, columns, rows);
  const directions = Float32Array.from(sphere.getAttribute("position").array);
  const index = sphere.getIndex();
  if (!index) throw new Error("Head sphere has no index");
  const triangles = Uint32Array.from(index.array);
  sphere.dispose();
  const template = new Float32Array(directions.length);
  const basis = CONTROLS.map(() => new Float64Array(directions.length));
  for (let k = 0; k < directions.length; k += 3) {
    const { base, columns: derivatives } = sample(
      directions[k] as number,
      directions[k + 1] as number,
      directions[k + 2] as number,
    );
    template.set(base, k);
    for (const [i, column] of derivatives.entries()) (basis[i] as Float64Array).set(column, k);
  }
  return { directions, triangles, template, basis };
}

export function evaluate(mesh: IHeadMesh, controls: Float64Array) {
  return mesh.template.map((value, row) =>
    mesh.basis.reduce(
      (sum, column, i) => sum + (column[row] as number) * (controls[i] as number),
      value,
    ),
  );
}

/** Photo landmarks on the surface: both eyes, the nose tip, the mouth, the chin and both jaw sides. */
export const FEATURES = [
  direction(-0.42, 0.12),
  direction(0.42, 0.12),
  direction(0, -0.05),
  direction(0, -0.5),
  direction(0, -0.8),
  direction(-0.75, -0.5),
  direction(0.75, -0.5),
] as const;
export const FEATURE_NAMES = ["eyeR", "eyeL", "nose", "mouth", "chin", "jawR", "jawL"] as const;

export function features(controls: Float64Array) {
  return Float32Array.from(FEATURES.flatMap((d) => surfacePoint(d, controls)));
}
