import { Box3, Vector3 } from "three";
import { normals } from "../../dna/mesh.js";
import { MetaHumanAssetError } from "../../errors.js";

export interface ICoutureSurface {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
}

export interface ICoutureLayer extends ICoutureSurface {
  readonly opacity?: number;
  readonly thickness?: number;
}

export function validateSurface({ positions, indices }: ICoutureSurface): void {
  if (positions.length % 3 || indices.length % 3 || !positions.every(Number.isFinite)) {
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      "Expected finite couture position and triangle triples",
    );
  }
  if (indices.some((i) => i >= positions.length / 3)) {
    throw new MetaHumanAssetError(
      "TN_MH_INDEX_RANGE",
      "Couture triangle index outside the surface",
    );
  }
}

function trilinear(
  x: number,
  y: number,
  z: number,
  width: number,
  stride: number,
  visit: (index: number, weight: number) => void,
): void {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const base = i + width * j + stride * k;
  const fx = x - i;
  const fy = y - j;
  const fz = z - k;
  for (let c = 0; c < 2; c++) {
    for (let b = 0; b < 2; b++) {
      const at = base + b * width + c * stride;
      const weight = (b ? fy : 1 - fy) * (c ? fz : 1 - fz);
      visit(at, weight * (1 - fx));
      visit(at + 1, weight * fx);
    }
  }
}

function scatter(
  src: ICoutureLayer,
  dst: ICoutureSurface,
  box: Box3,
  norm: Float32Array,
  out: Float32Array,
  radius: number,
): void {
  const opacity = src.opacity ?? 1;
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
    throw new MetaHumanAssetError("TN_MH_BAD_DOMAIN", "Couture layer opacity must be in [0, 1]");
  }
  if (!opacity || !src.indices.length) return;
  const overlap = new Box3().setFromArray(src.positions).intersect(box);
  if (overlap.isEmpty()) return;
  const span = overlap.getSize(new Vector3());
  let pitch = radius;
  const cells = (d: number) => Math.ceil(d / pitch) + 10;
  while (cells(span.x) * cells(span.y) * cells(span.z) > 400_000) pitch *= 1.5;
  const width = cells(span.x);
  const height = cells(span.y);
  const depth = cells(span.z);
  const stride = width * height;
  const grid = new Float32Array(stride * depth);
  const origin = overlap.min.addScalar(-4 * pitch);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const center = new Vector3();
  const inside = ({ x, y, z }: Vector3) =>
    x >= 2 && x < width - 3 && y >= 2 && y < height - 3 && z >= 2 && z < depth - 3;

  for (let i = 0; i < src.indices.length; i += 3) {
    a.fromArray(src.positions, (src.indices[i] as number) * 3);
    b.fromArray(src.positions, (src.indices[i + 1] as number) * 3);
    c.fromArray(src.positions, (src.indices[i + 2] as number) * 3);
    center
      .copy(a)
      .add(b)
      .add(c)
      .multiplyScalar(1 / 3)
      .sub(origin)
      .divideScalar(pitch);
    if (!inside(center)) continue;
    const area = (opacity * b.sub(a).cross(c.sub(a)).length()) / (2 * pitch * pitch);
    trilinear(center.x, center.y, center.z, width, stride, (j, weight) => {
      grid[j] = (grid[j] as number) + area * weight;
    });
  }

  // Separable tent blur approximates the solid angle of the neighbouring cloth.
  const temp = new Float32Array(grid.length);
  for (const [offset, count] of [
    [1, width],
    [width, height],
    [stride, depth],
  ] as const) {
    for (let i = 0; i < grid.length; i++) {
      const axis = Math.floor(i / offset) % count;
      temp[i] =
        0.5 * (grid[i] as number) +
        0.25 *
          ((axis ? (grid[i - offset] as number) : 0) +
            (axis + 1 < count ? (grid[i + offset] as number) : 0));
    }
    grid.set(temp);
  }

  const sample = (x: number, y: number, z: number) => {
    let sum = 0;
    trilinear(x, y, z, width, stride, (j, weight) => {
      sum += (grid[j] as number) * weight;
    });
    return sum;
  };
  for (let i = 0; i < dst.positions.length; i += 3) {
    center.fromArray(dst.positions, i).sub(origin).divideScalar(pitch);
    if (!inside(center)) continue;
    const { x, y, z } = center;
    const nx = norm[i] as number;
    const ny = norm[i + 1] as number;
    const nz = norm[i + 2] as number;
    const near = sample(x + 0.45 * nx, y + 0.45 * ny, z + 0.45 * nz);
    const far = sample(x + 1.65 * nx, y + 1.65 * ny, z + 1.65 * nz);
    out[i / 3] = 1 - (1 - (out[i / 3] as number)) / (1 + 3.8 * (near + 0.52 * far));
  }
}

/** Bake area-weighted inter-layer occlusion into one scalar per receiver vertex. */
export function bakeLayerLight(
  receiver: ICoutureSurface,
  layers: readonly ICoutureLayer[],
  radius = 0.024,
): Float32Array {
  validateSurface(receiver);
  if (!Number.isFinite(radius) || radius < 0.001 || radius > 1) {
    throw new MetaHumanAssetError(
      "TN_MH_BAD_DOMAIN",
      "Couture AO radius must be in [0.001, 1] metres",
    );
  }
  const ao = new Float32Array(receiver.positions.length / 3);
  const box = new Box3().setFromArray(receiver.positions).expandByScalar(radius * 3);
  const normal = normals(receiver.positions, receiver.indices);
  for (const layer of layers) {
    validateSurface(layer);
    if (layer !== receiver) scatter(layer, receiver, box, normal, ao, radius);
  }
  return ao;
}
