import { Data3DTexture, FloatType, RedFormat, Vector3 } from "three";
import { N, stride } from "../curves.js";
import type { IGroomLock } from "./cluster.js";

export interface IGroomDensity {
  readonly origin: Vector3;
  readonly size: readonly [number, number, number];
  readonly cell: number;
  readonly values: Float32Array;
}

function grid(paths: Float32Array, minimum: number): IGroomDensity {
  const low = new Vector3(
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  );
  const high = new Vector3(
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  );
  const point = new Vector3();
  for (let i = 0; i < paths.length; i += 3) {
    low.min(point.fromArray(paths, i));
    high.max(point);
  }
  const extent = high.sub(low);
  const cell = Math.max(minimum, extent.x / 96, extent.y / 96, extent.z / 96);
  const size: [number, number, number] = [
    Math.ceil(extent.x / cell) + 4,
    Math.ceil(extent.y / cell) + 4,
    Math.ceil(extent.z / cell) + 4,
  ];
  return {
    origin: low.addScalar(-cell),
    size,
    cell,
    values: new Float32Array(size[0] * size[1] * size[2]),
  };
}

function corners(
  field: IGroomDensity,
  p: Vector3,
  use: (id: number, weight: number) => void,
): void {
  const x = (p.x - field.origin.x) / field.cell;
  const y = (p.y - field.origin.y) / field.cell;
  const z = (p.z - field.origin.z) / field.cell;
  const [w, h, d] = field.size;
  if (x < 0 || y < 0 || z < 0 || x >= w - 1 || y >= h - 1 || z >= d - 1) return;
  const a = Math.floor(x);
  const b = Math.floor(y);
  const c = Math.floor(z);
  const u = x - a;
  const v = y - b;
  const t = z - c;
  const base = a + w * (b + h * c);
  for (let i = 0; i < 8; i++) {
    use(
      base + (i & 1) + (i & 2 ? w : 0) + (i & 4 ? w * h : 0),
      (i & 1 ? u : 1 - u) * (i & 2 ? v : 1 - v) * (i & 4 ? t : 1 - t),
    );
  }
}

export function densityGrid(paths: Float32Array): IGroomDensity {
  const field = grid(paths, 0.005);
  const a = new Vector3();
  const b = new Vector3();
  const p = new Vector3();
  for (let k = 0; k < paths.length; k += stride) {
    for (let j = 1; j < N; j++) {
      a.fromArray(paths, k + (j - 1) * 3);
      b.fromArray(paths, k + j * 3);
      const length = a.distanceTo(b);
      const steps = Math.ceil(length / field.cell);
      const mass =
        (length * 0.000055 * (1 - 0.95 * (j / (N - 1)) ** 6)) / (steps * field.cell ** 2);
      for (let i = 0; i < steps; i++) {
        p.lerpVectors(a, b, (i + 0.5) / steps);
        corners(field, p, (id, weight) => {
          field.values[id] = (field.values[id] as number) + mass * weight;
        });
      }
    }
  }
  return field;
}

export function lockOptics(paths: Float32Array, locks: readonly IGroomLock[]) {
  const optics = densityGrid(paths);
  const orientation = grid(paths, 0.01);
  const tensor = new Float32Array(orientation.values.length * 6);
  const center = new Vector3();
  const p = new Vector3();
  const axis = new Vector3();
  for (const lock of locks) {
    for (let k = 0; k < stride; k += 3) {
      center.fromArray(lock.centers, k);
      const length =
        p.fromArray(lock.centers, Math.min(k + 3, stride - 3)).distanceTo(center) +
        p.fromArray(lock.centers, Math.max(0, k - 3)).distanceTo(center);
      const { x, y, z } = axis.fromArray(lock.tangents, k);
      const row = [x * x, x * y, x * z, y * y, y * z, z * z];
      corners(orientation, center, (id, weight) => {
        const mass = weight * length * lock.members.length;
        for (let i = 0; i < 6; i++)
          tensor[id * 6 + i] = (tensor[id * 6 + i] as number) + (row[i] as number) * mass;
      });
    }
  }
  const lighting = locks.map((lock) => {
    const visibility = new Float32Array(N * 4);
    const sheen = new Float32Array(stride);
    const tangent = new Vector3();
    const projected = new Vector3();
    for (let j = 0; j < N; j++) {
      const k = j * 3;
      center.fromArray(lock.centers, k);
      for (let d = 0; d < 4; d++) {
        axis.fromArray(d < 2 ? lock.normals : lock.binormals, k).multiplyScalar(d % 2 ? -1 : 1);
        let integrated = 0;
        for (let t = optics.cell * 0.5; t < 0.055; t += optics.cell) {
          p.copy(center).addScaledVector(
            axis,
            t + (d < 2 ? (lock.widths[j] as number) : (lock.depths[j] as number)),
          );
          corners(optics, p, (id, weight) => {
            integrated += (optics.values[id] as number) * weight * (1 - t / 0.055);
          });
        }
        visibility[j * 4 + d] = Math.exp(-integrated);
      }
      const { x, y, z } = tangent.fromArray(lock.tangents, k);
      projected.set(0, 0, 0);
      corners(orientation, center, (id, weight) => {
        const a = id * 6;
        const xx = tensor[a] as number;
        const xy = tensor[a + 1] as number;
        const xz = tensor[a + 2] as number;
        const yy = tensor[a + 3] as number;
        const yz = tensor[a + 4] as number;
        const zz = tensor[a + 5] as number;
        projected.addScaledVector(
          p.set(xx * x + xy * y + xz * z, xy * x + yy * y + yz * z, xz * x + yz * y + zz * z),
          weight,
        );
      });
      if (projected.lengthSq() <= 1e-20) projected.copy(tangent);
      else projected.normalize();
      sheen.set(projected.toArray(), k);
    }
    return { visibility, sheen };
  });
  return { optics, lighting };
}

/** Omit the node dependency before shader construction when no sampler is available. */
export function strandShadow(
  usedSamplers: number,
  samplerLimit: number,
  density: IGroomDensity,
): Data3DTexture | null {
  if (
    !Number.isSafeInteger(usedSamplers) ||
    usedSamplers < 0 ||
    !Number.isSafeInteger(samplerLimit) ||
    samplerLimit < 0
  ) {
    throw new Error("Invalid shader sampler budget.");
  }
  if (usedSamplers >= samplerLimit) return null;
  const result = new Data3DTexture(density.values, ...density.size);
  result.format = RedFormat;
  result.type = FloatType;
  // Portable WebGPU does not require filterable 32-bit float textures.
  result.needsUpdate = true;
  return result;
}
