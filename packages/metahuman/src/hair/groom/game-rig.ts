import { Quaternion, Vector3 } from "three";
import { N } from "../curves.js";
import { scalpOrigin } from "../scalp-field.js";
import type { IGroomLock } from "./cluster.js";
import type { gameHairClip } from "./game-clip.js";

interface IHairBone {
  parent: number;
  rest: Vector3;
  translations: Float32Array;
  rotations: Float32Array;
}

type Clip = ReturnType<typeof gameHairClip>;
const origin = new Vector3(...scalpOrigin);
const identity = new Quaternion();

function chains(locks: readonly IGroomLock[], maxChains: number) {
  const rows = locks.map(({ centers }) =>
    [4, 11, 17, 23].flatMap((j) => Array.from(centers.subarray(j * 3, j * 3 + 3))),
  );
  const distance = (a: readonly number[], b: readonly number[]) =>
    a.reduce((sum, value, i) => sum + (value - (b[i] as number)) ** 2, 0);
  const means: number[][] = [];
  for (let i = 0; i < Math.min(maxChains, rows.length); i++) {
    let best = Number.NEGATIVE_INFINITY;
    let pick = 0;
    rows.forEach((row, id) => {
      const score =
        (locks[id] as IGroomLock).members.length *
        (means.length ? Math.min(...means.map((mean) => distance(mean, row))) : 1);
      if (score > best) {
        best = score;
        pick = id;
      }
    });
    if (i > 0 && best < 1e-12) break;
    means.push((rows[pick] as number[]).slice());
  }
  let groups: number[][] = [];
  for (let pass = 0; pass < 5; pass++) {
    groups = means.map(() => []);
    rows.forEach((row, id) => {
      let best = Number.POSITIVE_INFINITY;
      let pick = 0;
      means.forEach((mean, i) => {
        const error = distance(row, mean);
        if (error < best) {
          best = error;
          pick = i;
        }
      });
      (groups[pick] as number[]).push(id);
    });
    groups.forEach((members, i) => {
      if (!members.length) return;
      const mass = members.reduce((sum, id) => sum + (locks[id] as IGroomLock).members.length, 0);
      means[i] = (means[i] as number[]).map((_, axis) =>
        members.reduce(
          (sum, id) =>
            sum +
            (((rows[id] as number[])[axis] as number) * (locks[id] as IGroomLock).members.length) /
              mass,
          0,
        ),
      );
    });
  }
  return groups.filter((group) => group.length);
}

export function gameHairRig(
  locks: readonly IGroomLock[],
  clip: Clip,
  maxChains: number,
  stations: readonly number[],
  positions: Float32Array,
  binding: readonly number[],
) {
  const frames =
    clip.loop && clip.motion.length > 1
      ? [...clip.motion, clip.motion[0] as Float32Array<ArrayBufferLike>]
      : clip.motion;
  const bones: IHairBone[] = [
    {
      parent: -1,
      rest: new Vector3(),
      translations: new Float32Array(0),
      rotations: new Float32Array(0),
    },
  ];
  const pivots: Vector3[] = [new Vector3()];
  const chainStart = new Uint8Array(locks.length);
  const roots: Vector3[] = [];
  for (const members of chains(locks, maxChains)) {
    const mass = members.reduce((sum, i) => sum + (locks[i] as IGroomLock).members.length, 0);
    function sample(station: number, frame?: Float32Array) {
      const position = new Vector3();
      let twist = 0;
      for (const id of members) {
        const lock = locks[id] as IGroomLock;
        const weight = lock.members.length / mass;
        const offset = (id * N + station) * 4;
        position.addScaledVector(new Vector3().fromArray(lock.centers, station * 3), weight);
        if (frame) {
          position.addScaledVector(new Vector3().fromArray(frame, offset), weight);
          twist += (frame[offset + 3] as number) * weight;
        }
      }
      return { position: position.sub(origin), twist };
    }
    const first = bones.length;
    const root = sample(0).position;
    roots.push(root);
    for (const id of members) chainStart[id] = first;
    let parent = 0;
    for (const station of stations) {
      const { position } = sample(station);
      pivots.push(position);
      bones.push({
        parent,
        rest: position.clone().sub(pivots[parent] as Vector3),
        translations: new Float32Array(frames.length * 3),
        rotations: new Float32Array(frames.length * 4),
      });
      parent = bones.length - 1;
    }
    frames.forEach((frame, key) => {
      let parentPosition = new Vector3();
      let parentRotation = new Quaternion();
      stations.forEach((station, index) => {
        const bone = bones[first + index] as IHairBone;
        const pivot = pivots[first + index] as Vector3;
        const { position, twist } = sample(station, frame);
        const displacement = position.distanceTo(pivot);
        if (displacement)
          position.lerp(pivot, 1 - (0.036 * Math.tanh(displacement / 0.036)) / displacement);
        const from = pivot
          .clone()
          .sub(index ? (pivots[first + index - 1] as Vector3) : root)
          .normalize();
        const to = position
          .clone()
          .sub(index ? parentPosition : root)
          .normalize();
        const rotation = new Quaternion();
        if (from.lengthSq() && to.lengthSq())
          rotation
            .setFromUnitVectors(from, to)
            .premultiply(new Quaternion().setFromAxisAngle(to, twist));
        const angle = rotation.angleTo(identity);
        if (angle) rotation.slerp(identity, 1 - (0.09 * Math.tanh(angle / 0.09)) / angle);
        const inverse = parentRotation.clone().invert();
        position
          .clone()
          .sub(parentPosition)
          .applyQuaternion(inverse)
          .toArray(bone.translations, key * 3);
        const local = inverse.multiply(rotation).normalize();
        if (key && local.dot(new Quaternion().fromArray(bone.rotations, (key - 1) * 4)) < 0)
          local.set(-local.x, -local.y, -local.z, -local.w);
        local.toArray(bone.rotations, key * 4);
        parentPosition = position;
        parentRotation = rotation;
      });
    });
  }
  const joints = new Uint8Array((positions.length / 3) * 4);
  const weights = new Float32Array(joints.length);
  const point = new Vector3();
  const active = new Uint8Array(locks.length * N);
  for (const key of clip.motion) {
    for (let i = 0; i < active.length; i++) {
      const k = i * 4;
      if (key[k] || key[k + 1] || key[k + 2] || key[k + 3]) active[i] = 1;
    }
  }
  for (let i = 0; i < positions.length / 3; i++) {
    const stationId = binding[i] as number;
    const base = i * 4;
    if (stationId >= 0) {
      const station = stationId % N;
      if (!station || (clip.motion.length && !active[stationId])) {
        weights[base] = 1;
        continue;
      }
      const first = chainStart[Math.floor(stationId / N)] as number;
      const next = stations.findIndex((end) => end >= station);
      const lo = next ? (stations[next - 1] as number) : 0;
      const hi = stations[next] as number;
      joints[base] = next ? first + next - 1 : 0;
      joints[base + 1] = first + next;
      const fraction = (station - lo) / (hi - lo);
      weights[base] = 1 - fraction;
      weights[base + 1] = fraction;
      continue;
    }
    point.fromArray(positions, i * 3);
    const rootDistance = Math.min(...roots.map((root) => point.distanceToSquared(root)));
    const neighbors = pivots
      .map((pivot, joint) => ({
        joint,
        distance: joint === 0 ? rootDistance : point.distanceToSquared(pivot),
      }))
      .sort((a, b) => a.distance - b.distance);
    const floor = neighbors[4] ? 1 / (neighbors[4].distance + 0.000025) : 0;
    const influences = neighbors
      .slice(0, 4)
      .map(({ distance }) => 1 / (distance + 0.000025) - floor);
    const mass = influences.reduce((sum, weight) => sum + weight, 0);
    if (!mass) {
      weights[base] = 1;
      continue;
    }
    for (const [j, influence] of influences.entries()) {
      joints[base + j] = (neighbors[j] as { joint: number }).joint;
      weights[base + j] = influence / mass;
    }
  }
  return {
    bones,
    pivots,
    weights,
    joints,
    times: Float32Array.from(frames, (_, i) => i / clip.fps),
  };
}
