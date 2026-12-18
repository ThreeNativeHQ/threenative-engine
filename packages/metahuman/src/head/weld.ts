import { Matrix4, Vector3 } from "three";
import { headIndex } from "./indexed.js";

type Landmarks = readonly [Vector3, Vector3, Vector3, Vector3];
export type HeadFrameIds = readonly [number, number, number, number];

function landmarks(positions: Float32Array, [a, b, c, d]: HeadFrameIds): Landmarks {
  const point = (id: number) => new Vector3().fromArray(positions, id * 3);
  return [point(a), point(b), point(c), point(d)];
}

function basis([left, right, brow, nose]: Landmarks) {
  const x = left.clone().sub(right);
  const width = x.length();
  const z = x.clone().cross(brow.clone().sub(nose));
  if (!(width > 1e-6 && z.length() > 1e-9)) return undefined;
  x.normalize();
  z.normalize();
  return new Matrix4()
    .makeBasis(x, z.clone().cross(x), z)
    .scale(new Vector3().setScalar(width))
    .setPosition(left.clone().lerp(right, 0.5));
}

export function weldFrame(
  anchor: Float32Array,
  faceIds: HeadFrameIds,
  body: Float32Array,
  bodyIds: HeadFrameIds,
  previous?: Float32Array,
) {
  const reference = landmarks(anchor, faceIds);
  const bind = basis(reference);
  if (!bind) throw new Error("Degenerate FACE weld landmarks");
  const inverse = bind.invert();
  const shape = landmarks(body, bodyIds);
  if (shape.some((v) => ![v.x, v.y, v.z].every(Number.isFinite)))
    throw new Error("Invalid body weld landmarks");
  const fitted = basis(shape)?.multiply(inverse);
  if (!fitted) throw new Error("Degenerate body weld landmarks");
  const scale = (m: Matrix4) => Math.hypot(...m.elements.slice(0, 3));
  const valid = (m: Matrix4) => scale(m) > 0.05 && scale(m) < 10;
  if (!valid(fitted)) throw new Error("Head weld scale outside supported range");
  if (!previous) return fitted;
  const offsets = landmarks(previous, faceIds).map((point, i) =>
    headIndex(reference, i).clone().sub(point),
  );
  let frame = fitted;
  for (let i = 0; i < 14; i++) {
    const linear = frame.clone().setPosition(0, 0, 0);
    const next = basis([
      shape[0].clone().add(headIndex(offsets, 0).clone().applyMatrix4(linear)),
      shape[1].clone().add(headIndex(offsets, 1).clone().applyMatrix4(linear)),
      shape[2].clone().add(headIndex(offsets, 2).clone().applyMatrix4(linear)),
      shape[3].clone().add(headIndex(offsets, 3).clone().applyMatrix4(linear)),
    ])?.multiply(inverse);
    if (!next || !valid(next)) return fitted;
    const error = Math.max(
      ...next.elements.map((value, j) => Math.abs(value - headIndex(frame.elements, j))),
    );
    frame = next;
    if (error < 1e-9) break;
  }
  return frame;
}
