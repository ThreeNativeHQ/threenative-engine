import { type Object3D, Vector3 } from "three";
import { N, stride } from "../curves.js";
import type { ILockField } from "./field.js";
import { type ILockFrames, fitLockFrames } from "./frames.js";
import { type HairLockKind, lockFriction } from "./friction.js";
import type { PreparedHairGroom } from "./prepare.js";

export interface IGroomCapsule {
  readonly bone: Object3D;
  readonly start?: Vector3;
  readonly end: Vector3;
  readonly radius: number;
}

export interface ILockMotionOptions {
  /** Groom coordinates in world metres. Moving rigid grooms can use the dense core bridge. */
  readonly colliders?: readonly IGroomCapsule[];
  readonly kinds?: readonly HairLockKind[];
  readonly clearance?: number;
  readonly friction?: number;
  readonly wind?: () => Vector3;
}

const dt = 1 / 60;
const eps = 0.004;

export function createLockMotion(groom: PreparedHairGroom, options: ILockMotionOptions = {}) {
  const { locks, parents } = groom;
  const clearance = options.clearance ?? 0.005;
  const friction = options.friction ?? 1;
  if (
    !Number.isFinite(clearance) ||
    clearance < 0 ||
    !Number.isFinite(friction) ||
    friction < 0 ||
    (options.kinds &&
      (options.kinds.length !== locks.length ||
        options.kinds.some(
          (kind) => !["straight", "wave", "curl", "braid", "short"].includes(kind),
        )))
  ) {
    throw new Error("Invalid groom motion options.");
  }
  const capsules = (options.colliders ?? []).map((collider) => {
    if (!Number.isFinite(collider.radius) || collider.radius <= 0)
      throw new Error("Invalid groom capsule radius.");
    return { collider, a: new Vector3(), b: new Vector3(), axis: new Vector3() };
  });
  const fan = new Float32Array(locks.length * N);
  const motion = new Float32Array(locks.length * N * 4);
  const split = new Uint8Array(locks.length);
  const p = new Vector3();
  const q = new Vector3();
  const rest = new Vector3();
  const velocity = new Vector3();
  const normal = new Vector3();
  const tangent = new Vector3();
  const delta = new Vector3();
  const rail = new Vector3();
  const material = new Vector3();
  const inherited = new Float32Array(stride);
  const rows = locks.map((lock) => ({
    now: lock.centers.slice(),
    previous: lock.centers.slice(),
    sliding: new Uint8Array(N),
    impulse: new Float32Array(stride),
    target: new Float32Array(N),
    lengths: Float32Array.from({ length: N }, (_, i) =>
      i === 0
        ? 0
        : p.fromArray(lock.centers, i * 3).distanceTo(q.fromArray(lock.centers, (i - 1) * 3)),
    ),
    lambda: new Float32Array(N),
  }));
  function project(point: Vector3): void {
    for (const { collider, a, axis } of capsules) {
      const t = Math.max(
        0,
        Math.min(1, delta.subVectors(point, a).dot(axis) / Math.max(1e-12, axis.lengthSq())),
      );
      const closest = q.copy(a).addScaledVector(axis, t);
      delta.subVectors(point, closest);
      const radius = collider.radius + clearance;
      if (delta.lengthSq() >= radius * radius) continue;
      if (delta.lengthSq() < 1e-16) {
        delta.set(Math.abs(axis.x) < 0.5 * axis.length() ? 1 : 0, 0, 1);
        if (axis.lengthSq() > 1e-16)
          delta.addScaledVector(axis, -delta.dot(axis) / axis.lengthSq());
      }
      point.copy(closest).addScaledVector(delta.normalize(), radius);
    }
  }
  function step(field?: ILockField): void {
    const wind = options.wind?.() ?? new Vector3();
    if (!Number.isFinite(wind.lengthSq())) throw new Error("Invalid groom wind.");
    for (const { collider, a, b, axis } of capsules) {
      collider.bone.updateWorldMatrix(true, false);
      a.copy(collider.start ?? p.set(0, 0, 0)).applyMatrix4(collider.bone.matrixWorld);
      b.copy(collider.end).applyMatrix4(collider.bone.matrixWorld);
      axis.subVectors(b, a);
    }
    function solve(id: number, parent: number) {
      const lock = locks[id] as PreparedHairGroom["locks"][number];
      const row = rows[id] as (typeof rows)[number];
      const representative = locks[parent] as PreparedHairGroom["locks"][number];
      const parentRow = rows[parent] as (typeof rows)[number];
      const { now, previous, lengths, lambda, impulse, target, sliding } = row;
      lambda.fill(0);
      impulse.fill(0);
      target.fill(0);
      for (let j = 1; j < N; j++) {
        const k = j * 3;
        p.fromArray(now, k);
        q.fromArray(previous, k);
        velocity.subVectors(p, q).multiplyScalar(0.9);
        previous.set(p.toArray(), k);
        rest.fromArray(lock.centers, k);
        if (id !== parent) {
          rest.add(p.fromArray(parentRow.now, k)).sub(q.fromArray(representative.centers, k));
          p.fromArray(now, k);
        }
        p.add(velocity)
          .addScaledVector(wind, dt * dt * 0.55)
          .addScaledVector(delta.subVectors(rest, p), id === parent ? 0.09 : 0.34);
        if (id === parent) p.y -= 9.81 * dt * dt;
        now.set(p.toArray(), k);
      }
      for (let iteration = 0; iteration < 5; iteration++) {
        for (let j = 1; j < N; j++) {
          const k = 3 * j;
          p.fromArray(now, k);
          rest.fromArray(now, k - 3);
          delta.subVectors(p, rest);
          const length = delta.length();
          if (length > 1e-8) {
            const mass = j === 1 ? 1 : 2;
            const compliance = 1e-7 / (dt * dt);
            const adjustment =
              (length - (lengths[j] as number) + compliance * (lambda[j] as number)) /
              (mass + compliance);
            lambda[j] = (lambda[j] as number) - adjustment;
            p.addScaledVector(delta, -adjustment / length);
            if (j > 1) {
              rest.addScaledVector(delta, adjustment / length);
              project(rest);
              now.set(rest.toArray(), k - 3);
            }
          }
          if (field) {
            now.set(p.toArray(), k);
            field.project(now, k, clearance);
            p.fromArray(now, k);
          }
          project(p);
          now.set(p.toArray(), k);
        }
      }
      split[id] = 0;
      for (let j = 1; j < N; j++) {
        const k = j * 3;
        p.fromArray(now, k);
        let torque = 0;
        if (field) {
          const x = p.x;
          const y = p.y;
          const z = p.z;
          const centerGap = field.gap(x, y, z);
          rail.fromArray(lock.normals, k).multiplyScalar(lock.widths[j] as number);
          const a = field.gap(x + rail.x, y + rail.y, z + rail.z);
          const b = field.gap(x - rail.x, y - rail.y, z - rail.z);
          const gap = Math.min(centerGap, a, b);
          if (gap < clearance + 0.002) {
            if (gap < centerGap) p.addScaledVector(rail, a < b ? 1 : -1);
            normal
              .set(
                field.gap(p.x + eps, p.y, p.z) - field.gap(p.x - eps, p.y, p.z),
                field.gap(p.x, p.y + eps, p.z) - field.gap(p.x, p.y - eps, p.z),
                field.gap(p.x, p.y, p.z + eps) - field.gap(p.x, p.y, p.z - eps),
              )
              .normalize();
            if (normal.lengthSq() > 0) {
              const kind = options.kinds?.[id] ?? "straight";
              const fabric = field.motion(p.x, p.y, p.z, material) === 2;
              const response = lockFriction({
                normal,
                tangent: tangent.fromArray(lock.tangents, k),
                kind,
                fabric,
                sliding: sliding[j] === 1,
                gap: gap - clearance,
                indentation: clearance - gap,
                friction,
                displacement: p.fromArray(now, k).sub(rest.fromArray(previous, k)),
                materialMotion: material,
              });
              sliding[j] = Number(response.sliding);
              impulse.set(response.correction.toArray(), k);
              target[j] = response.fan;
              torque = Math.max(-0.15, Math.min(0.15, (a - b) * 12));
              split[id] = Number(id !== parent);
            }
          } else sliding[j] = 0;
        }
        const spin = id * width + j * 4 + 3;
        motion[spin] = 0.8 * (motion[spin] as number) + 0.2 * torque;
      }
      for (let j = 1; j < N; j++) {
        const k = j * 3;
        const prior = Math.max(1, j - 1);
        const next = Math.min(N - 1, j + 1);
        p.fromArray(now, k)
          .addScaledVector(delta.fromArray(impulse, k), 0.54)
          .addScaledVector(delta.fromArray(impulse, prior * 3), 0.23)
          .addScaledVector(delta.fromArray(impulse, next * 3), 0.23);
        if (field) {
          now.set(p.toArray(), k);
          field.project(now, k, clearance);
          p.fromArray(now, k);
        }
        project(p);
        now.set(p.toArray(), k);
        p.sub(rest.fromArray(lock.centers, k));
        motion.set(p.toArray(), id * width + j * 4);
        const at = id * N + j;
        const goal =
          0.54 * (target[j] as number) +
          0.23 * ((target[prior] as number) + (target[next] as number));
        fan[at] =
          (fan[at] as number) +
          (goal - (fan[at] as number)) * (goal > (fan[at] as number) ? 0.29 : 0.14);
      }
    }
    function inherit(id: number, leader: number): boolean {
      const lock = locks[id] as PreparedHairGroom["locks"][number];
      const row = rows[id] as (typeof rows)[number];
      for (let j = 1; j < N; j++) {
        const k = j * 3;
        const m = leader * width + j * 4;
        delta.fromArray(motion, m);
        p.fromArray(lock.centers, k).add(delta);
        const reserve =
          clearance + 0.002 + Math.max(lock.widths[j] as number, lock.depths[j] as number);
        if (field && field.gap(p.x, p.y, p.z) <= reserve) return false;
        rest.copy(p);
        project(p);
        if (p.distanceToSquared(rest) > 1e-12) return false;
        inherited.set(p.toArray(), k);
      }
      row.previous.set(row.now);
      row.now.set(inherited.subarray(3), 3);
      row.sliding.fill(0);
      for (let j = 1; j < N; j++) {
        const offset = j * 4;
        motion.set(
          motion.subarray(leader * width + offset, leader * width + offset + 3),
          id * width + offset,
        );
        const spin = id * width + offset + 3;
        motion[spin] = 0.8 * (motion[spin] as number);
        fan[id * N + j] = 0.86 * (fan[id * N + j] as number);
      }
      split[id] = 0;
      return true;
    }
    for (const parent of parents) {
      solve(parent.representative, parent.representative);
      for (const id of parent.members) {
        if (id === parent.representative || inherit(id, parent.representative)) continue;
        solve(id, parent.representative);
        split[id] = 1;
      }
    }
  }
  return {
    motion,
    split,
    fan,
    step,
    settle(field?: ILockField): void {
      for (let i = 0; i < 28; i++) step(field);
      for (const row of rows) row.previous.set(row.now);
    },
    frames(): ILockFrames[] {
      return locks.map((lock, id) => {
        const { now } = rows[id] as (typeof rows)[number];
        const frame = fitLockFrames(now, [0], 0);
        frame.widths = lock.widths.map((width, j) => width * (1 + (fan[id * N + j] as number)));
        frame.depths = lock.depths;
        frame.roll = lock.roll.map((roll, j) => roll + (motion[id * width + j * 4 + 3] as number));
        return frame;
      });
    },
  };
}

const width = N * 4;
