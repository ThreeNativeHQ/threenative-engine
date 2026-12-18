import {
  DataTexture,
  type Object3D,
  RGBAFormat,
  RedIntegerFormat,
  UnsignedIntType,
  Vector3,
} from "three";
import { N, stride } from "../curves.js";
import { fitLockFrames } from "./frames.js";
import type { IGroomCapsule } from "./motion.js";
import type { PreparedHairGroom } from "./prepare.js";
import type { HairGroom3D } from "./render.js";

export interface IDenseGroomOptions {
  bone: Object3D;
  colliders?: readonly IGroomCapsule[];
  readbackEveryFrames?: number;
}

interface IGuideSample {
  readonly data: Float32Array;
}

interface IDenseGuideOptions extends IDenseGroomOptions {
  pointsPerStrand: number;
  timeStep: number;
  substeps: number;
}

/**
 * Compose with the game's HairStrands3D constructor. Mount the returned node at the scene root
 * so core can read the scene WindField3D, and pull completed samples after the fixed-step compute.
 */
export function createDenseGroomMotion<
  T extends Object3D & { readonly sample: IGuideSample | undefined },
>(
  groom: PreparedHairGroom,
  Solver: new (guides: Float32Array, options: IDenseGuideOptions) => T,
  options: IDenseGroomOptions,
) {
  options.bone.updateWorldMatrix(true, false);
  const point = new Vector3();
  const guides = new Float32Array(groom.locks.length * stride);
  groom.locks.forEach((lock, i) => {
    for (let k = 0; k < stride; k += 3) {
      guides.set(
        point.fromArray(lock.centers, k).applyMatrix4(options.bone.matrixWorld).toArray(),
        i * stride + k,
      );
    }
  });
  const solver = new Solver(guides, {
    ...options,
    pointsPerStrand: N,
    timeStep: 1 / 60,
    substeps: 2,
    readbackEveryFrames: options.readbackEveryFrames ?? 1,
  });
  return {
    solver,
    applySample(target: HairGroom3D): boolean {
      const sample = solver.sample?.data;
      if (!sample) return false;
      if (sample.length !== guides.length || !sample.every(Number.isFinite))
        throw new Error("Invalid dense groom sample.");
      target.updateWorldMatrix(true, false);
      const inverse = target.matrixWorld.clone().invert();
      const frames = groom.locks.map((lock, id) => {
        const centers = new Float32Array(stride);
        for (let k = 0; k < stride; k += 3) {
          centers.set(
            point
              .fromArray(sample, id * stride + k)
              .applyMatrix4(inverse)
              .toArray(),
            k,
          );
        }
        const frame = fitLockFrames(centers, [0], 0);
        return { ...frame, roll: lock.roll, widths: lock.widths, depths: lock.depths };
      });
      target.updateFrames(frames);
      return true;
    },
  };
}

/** Strand-major slot indices and quantized follower offsets in the rest lock frame. */
export function packDenseFollowers(groom: PreparedHairGroom) {
  const count = groom.paths.length / 3;
  const width = Math.min(count, 1024);
  const height = Math.ceil(count / width);
  const slots = new Uint32Array(width * height);
  const local = new Float32Array(count * 3);
  const p = new Vector3();
  const center = new Vector3();
  const n = new Vector3();
  const b = new Vector3();
  const t = new Vector3();
  let extent = 0;
  groom.locks.forEach((lock, id) => {
    for (const fiber of lock.members) {
      for (let j = 0; j < N; j++) {
        const k = j * 3;
        const offset = fiber * stride + k;
        p.fromArray(groom.paths, offset).sub(center.fromArray(lock.centers, k));
        t.fromArray(lock.tangents, k);
        n.fromArray(lock.normals, k).applyAxisAngle(t, lock.roll[j] as number);
        b.crossVectors(t, n);
        const x = p.dot(n);
        const y = p.dot(b);
        const z = p.dot(t);
        local.set([x, y, z], offset);
        extent = Math.max(extent, Math.abs(x), Math.abs(y), Math.abs(z));
        slots[offset / 3] = id * N + j;
      }
    }
  });
  const scale = extent / 127;
  const offsets = new Uint8Array(width * height * 4);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 3; j++)
      offsets[i * 4 + j] = 128 + (scale ? Math.round((local[i * 3 + j] as number) / scale) : 0);
    offsets[i * 4 + 3] = 255;
  }
  const slotMap = new DataTexture(slots, width, height, RedIntegerFormat, UnsignedIntType);
  slotMap.internalFormat = "R32UI";
  slotMap.needsUpdate = true;
  const followerOffsets = new DataTexture(offsets, width, height, RGBAFormat);
  followerOffsets.needsUpdate = true;
  return { slotMap, followerOffsets, scale };
}
