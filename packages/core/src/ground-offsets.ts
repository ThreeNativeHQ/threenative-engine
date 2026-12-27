import { BufferAttribute, InstancedMesh, type Mesh, Quaternion, Vector3 } from "three";
import { yieldForLoading } from "./streaming.js";

type Height = (x: number, z: number) => number;
type Point = { readonly x: number; readonly z: number };
export interface IGroundOffsetOptions {
  /** Maximum distance affected by each reported edit, in world units. */
  readonly radius: number;
  /** Select vertices or instances at bind time. Default includes all of them. */
  readonly include?: (x: number, z: number) => boolean;
  /** Merged vertices that move together using the first vertex as their anchor. Defaults to one. */
  readonly verticesPerPart?: (mesh: Mesh) => number;
  /** Return the distance for slope samples on either side of an instance. Zero keeps its orientation. */
  readonly tiltSpan?: (mesh: Mesh) => number;
}

function normal(height: Height, x: number, z: number, d: number, out: Vector3): Vector3 {
  return out
    .set(height(x - d, z) - height(x + d, z), 2 * d, height(x, z - d) - height(x, z + d))
    .normalize();
}

function cell(x: number, z: number, r: number, dx = 0, dz = 0): string {
  return `${Math.floor(x / r) + dx},${Math.floor(z / r) + dz}`;
}

function affected(
  cells: Map<string, number[]>,
  points: readonly Point[],
  radius: number,
): number[] {
  const ids = new Set<number>();
  for (const { x, z } of points) {
    for (let i = 0; i < 9; i++) {
      const bucket = cells.get(cell(x, z, radius, (i % 3) - 1, Math.floor(i / 3) - 1));
      if (bucket) for (const id of bucket) ids.add(id);
    }
  }
  return [...ids].sort((a, b) => a - b);
}

// Index anchors, not vertices. All selected vertices in a rigid piece use one height query.
function bindMesh(mesh: Mesh, height: Height, options: IGroundOffsetOptions) {
  const instances = mesh instanceof InstancedMesh;
  const buffer = instances ? mesh.instanceMatrix : mesh.geometry.getAttribute("position");
  const step = instances ? 16 : 3;
  const at = instances ? 12 : 0;
  if (!(buffer instanceof BufferAttribute) || buffer.itemSize !== step || buffer.normalized)
    throw new Error(
      "bindGroundOffsets requires packed floating point positions or instance matrices",
    );
  const data = buffer.array;
  if (!(data instanceof Float32Array))
    throw new Error("bindGroundOffsets requires Float32 buffers");
  const count = instances ? mesh.count : buffer.count;
  const width = instances ? 1 : (options.verticesPerPart?.(mesh) ?? 1);
  const span = instances ? (options.tiltSpan?.(mesh) ?? 0) : 0;
  if (
    !Number.isSafeInteger(width) ||
    width < 1 ||
    count % width !== 0 ||
    count > buffer.count ||
    !Number.isFinite(span) ||
    span < 0
  )
    throw new Error("bindGroundOffsets requires complete groups and a non-negative tilt span");
  const cells = new Map<string, number[]>();
  const rest = new Float32Array(count);
  const selected = new Uint8Array(count);
  const base = new Float64Array(count / width);
  const anchors: number[] = [];
  const slopes = new Map<number, Vector3>();
  const { radius, include } = options;
  for (let first = 0; first < count; first += width) {
    let active = false;
    for (let v = first; v < first + width; v++) {
      const i = v * step + at;
      if (include && !include(data[i] as number, data[i + 2] as number)) continue;
      active = true;
      selected[v] = 1;
      rest[v] = data[i + 1] as number;
    }
    if (!active) continue;
    anchors.push(first);
    const i = first * step + at;
    const x = data[i] as number;
    const z = data[i + 2] as number;
    const key = cell(x, z, radius);
    const bucket = cells.get(key);
    if (bucket) bucket.push(first);
    else cells.set(key, [first]);
    base[first / width] = height(x, z);
    if (span) slopes.set(first, normal(height, x, z, span, new Vector3()));
  }
  if (!anchors.length) return undefined;
  const original = span ? data.slice(0, count * step) : undefined;
  const axis = new Vector3();
  const slope = new Vector3();
  const turn = new Quaternion();
  return (points?: readonly Point[]) => {
    let start = -1;
    let end = -1;
    for (const first of points ? affected(cells, points, radius) : anchors) {
      const i = first * step + at;
      const x = data[i] as number;
      const z = data[i + 2] as number;
      if (points && !points.some((p) => (x - p.x) ** 2 + (z - p.z) ** 2 < radius * radius))
        continue;
      const current = height(x, z);
      for (let v = first; v < first + width; v++) {
        if (!selected[v]) continue;
        const offset = v * step;
        const y = (rest[v] as number) + current - (base[first / width] as number);
        if (Math.abs(y - (data[offset + at + 1] as number)) < 1e-4) continue;
        data[offset + at + 1] = y;
        // A short gap is cheaper to upload than another write on the native bridge.
        if (start >= 0 && offset > end + 4096) {
          buffer.addUpdateRange(start, end - start);
          start = -1;
        }
        if (start < 0) start = offset;
        end = offset + step;
        const from = original && slopes.get(first);
        if (original && from) {
          turn.setFromUnitVectors(from, normal(height, x, z, span, slope));
          for (let k = offset; k < offset + 12; k += 4)
            axis.fromArray(original, k).applyQuaternion(turn).toArray(data, k);
        }
      }
    }
    if (start < 0) return;
    buffer.addUpdateRange(start, end - start);
    buffer.needsUpdate = true;
  };
}

/** Bind world-space buffers to a changing ground sampler. */
export async function bindGroundOffsets(
  meshes: Iterable<Mesh>,
  height: Height,
  options: IGroundOffsetOptions,
): Promise<(edits?: readonly Point[]) => void> {
  if (!Number.isFinite(options.radius) || options.radius <= 0)
    throw new Error("bindGroundOffsets requires a positive finite radius");
  const updates: Array<(edits?: readonly Point[]) => void> = [];
  for (const mesh of meshes) {
    await yieldForLoading();
    const update = bindMesh(mesh, height, options);
    if (update) updates.push(update);
  }
  return (edits) => {
    for (const update of updates) update(edits);
  };
}
