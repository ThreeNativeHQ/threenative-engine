import type { Matrix4 } from "three";
import { N, stride } from "./curves.js";
import { commitShape, shapeStroke } from "./shape-stroke.js";
import type { IShapeHit, IShapeProjection } from "./shape-stroke.js";
import type { IHairEdit } from "./types.js";

// Headless counterpart of lock-shape's preview: convert a Shape stroke's
// integer hundredth-millimetre paths into a per-guide RGBA delta image.
export function shapePreviewDelta(stroke: IHairEdit | undefined, guideCount: number): Float32Array {
  const delta = new Float32Array(guideCount * N * 4);
  for (const [id, path] of (stroke?.hits as [number, number[]][] | undefined) ?? []) {
    let k = 1;
    const first = path[0] as number;
    for (let j = first; j < N; j += 1) {
      for (let d = 0; d < 3; d += 1) {
        delta[(id * N + j) * 4 + d] = (path[k] as number) * 0.00001;
        k += 1;
      }
    }
  }
  return delta;
}

/** Apply a Shape stroke's integer deltas to cloned guide positions. */
export function applyShapePreview(
  guides: Float32Array,
  stroke: IHairEdit | undefined,
): Float32Array {
  const out = guides.slice();
  for (const [id, path] of (stroke?.hits as [number, number[]][] | undefined) ?? []) {
    let k = 1;
    const first = path[0] as number;
    for (let j = first; j < N; j += 1) {
      for (let d = 0; d < 3; d += 1) {
        out[id * stride + 3 * j + d] =
          (out[id * stride + 3 * j + d] ?? 0) + (path[k] as number) * 0.00001;
        k += 1;
      }
    }
  }
  return out;
}

/** Trace one headless shape stroke and persist it through commitShape. */
export function lockShapeStroke(
  groom: { edits: IHairEdit[] },
  projection: IShapeProjection,
  hits: readonly IShapeHit[],
  camera: { matrixWorld: Matrix4; projectionMatrix: Matrix4 },
  root: { matrixWorld: Matrix4 },
  points: readonly { x: number; y: number }[],
): IHairEdit | undefined {
  const stroke = shapeStroke(projection, hits, camera, root)(points);
  if (stroke) commitShape(groom, stroke);
  return stroke;
}
