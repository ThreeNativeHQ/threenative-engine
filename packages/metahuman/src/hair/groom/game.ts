import { Vector3 } from "three";
import { N, stride } from "../curves.js";
import { scalpOrigin } from "../scalp-field.js";
import type { IGroomLock } from "./cluster.js";
import { viewDirections } from "./exposure.js";
import { type IGameHairClipOptions, gameHairClip } from "./game-clip.js";
import { reduceHairCore, surfaceHairCore } from "./game-core.js";
import { gameHairRig } from "./game-rig.js";
import type { PreparedHairGroom } from "./prepare.js";

const levels = [
  {
    id: "portrait",
    minHeadPixels: 270,
    budget: 64000,
    core: 4000,
    chains: 8,
    joints: [6, 12, 18, 23],
    rows: 12,
  },
  {
    id: "near",
    minHeadPixels: 180,
    budget: 3000,
    core: 1100,
    chains: 5,
    joints: [8, 16, 23],
    rows: 11,
  },
  { id: "mid", minHeadPixels: 65, budget: 1500, core: 500, chains: 2, joints: [12, 23], rows: 8 },
  { id: "crowd", minHeadPixels: 0, budget: 500, core: 500, chains: 0, joints: [], rows: 0 },
] as const;

type Level = (typeof levels)[number];

export interface IGameHairLod {
  id: Level["id"];
  minHeadPixels: number;
  budget: number;
  positions: Float32Array;
  indices: Uint32Array;
  uv: Float32Array;
  coreIndexCount: number;
  detailIndexStart: number;
  silhouette: readonly (readonly [number, number, number])[];
  cardLocks: readonly number[];
  strands: number;
  rig: ReturnType<typeof gameHairRig> | undefined;
}

function rankedLocks(locks: readonly IGroomLock[]) {
  const picks = new Set<number>();
  for (const direction of viewDirections()) {
    let best = Number.NEGATIVE_INFINITY;
    let pick = 0;
    locks.forEach((lock, id) => {
      for (let i = 0; i < stride; i += 3) {
        const projection =
          direction.x * (lock.centers[i] as number) +
          direction.y * (lock.centers[i + 1] as number) +
          direction.z * (lock.centers[i + 2] as number);
        if (projection > best) {
          best = projection;
          pick = id;
        }
      }
    });
    picks.add(pick);
  }
  return [
    ...picks,
    ...locks
      .map((_, id) => id)
      .filter((id) => !picks.has(id))
      .sort(
        (a, b) => (locks[b] as IGroomLock).members.length - (locks[a] as IGroomLock).members.length,
      ),
  ];
}

function ribbon(
  positions: number[],
  indices: number[],
  uv: number[],
  binding: number[],
  id: number,
  rows: number,
  center: (station: number, target: Vector3) => Vector3,
  across: (station: number, axis: Vector3) => Vector3,
  width: (station: number) => number,
  texel: (u: number, v: number) => readonly [number, number],
) {
  const axis = new Vector3();
  const point = new Vector3();
  for (let row = 0; row < rows; row++) {
    const v = row / (rows - 1);
    const station = Math.round(v * (N - 1));
    const k = positions.length / 3;
    center(station, point);
    across(station, axis).multiplyScalar(width(station));
    positions.push(
      point.x - axis.x,
      point.y - axis.y,
      point.z - axis.z,
      point.x + axis.x,
      point.y + axis.y,
      point.z + axis.z,
    );
    binding.push(id * N + station, id * N + station);
    uv.push(...texel(0, v), ...texel(1, v));
    if (row) indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
  }
}

export async function bakeGameHairLods(
  groom: PreparedHairGroom,
  options: IGameHairClipOptions = {},
): Promise<IGameHairLod[]> {
  const { paths, locks } = groom;
  if (!paths.length || paths.length % stride || !paths.every(Number.isFinite) || !locks.length)
    throw new Error("Missing or invalid fitted hair.");
  const clip = gameHairClip(locks.length, options);
  const { MeshoptSimplifier } = await import("meshoptimizer/simplifier");
  await MeshoptSimplifier.ready;
  if (!MeshoptSimplifier.supported)
    throw new Error("Game hair baking requires WebAssembly meshoptimizer.");
  const surface = surfaceHairCore(paths);
  if (!surface.indices.length) throw new Error("The fitted hair has no surface.");
  const order = rankedLocks(locks);
  return levels.map((level) => {
    const core = reduceHairCore(surface, level.core, MeshoptSimplifier);
    const positions = Array.from(core.positions);
    const indices = Array.from(core.indices);
    const uv = new Array<number>((positions.length / 3) * 2).fill(0);
    const cardLocks: number[] = [];
    const binding = new Array<number>(positions.length / 3).fill(-1);
    const tangent = new Vector3();
    const portrait = level.id === "portrait";
    const sides = portrait ? 2 : 1;
    const cardLimit = portrait ? 34000 : level.budget;
    for (const id of order) {
      if (!level.rows || positions.length / 3 + level.rows * 2 * sides > cardLimit) break;
      const lock = locks[id] as IGroomLock;
      cardLocks.push(id);
      for (let side = 0; side < sides; side++) {
        ribbon(
          positions,
          indices,
          uv,
          binding,
          id,
          level.rows,
          (j, point) => point.fromArray(lock.centers, j * 3),
          (j, axis) =>
            axis
              .fromArray(side ? lock.binormals : lock.normals, j * 3)
              .applyAxisAngle(tangent.fromArray(lock.tangents, j * 3), lock.roll[j] as number),
          (j) => (side ? (lock.depths[j] as number) : (lock.widths[j] as number)) + 0.00015,
          (u, v) => groom.atlas.uv(id * 2 + side, u, v),
        );
      }
    }
    const detailIndexStart = indices.length;
    let strands = 0;
    if (portrait) {
      // Visit one member per lock before spending the remaining budget on denser locks.
      const rows = Math.max(2, Math.min(N, Math.floor(30000 / (2 * (paths.length / stride)))));
      const point = new Vector3();
      for (let member = 0; ; member++) {
        let available = false;
        for (const id of order) {
          const lock = locks[id] as IGroomLock;
          const fiber = lock.members[member];
          if (fiber === undefined) continue;
          available = true;
          if ((strands + 1) * rows * 2 > 30000 || positions.length / 3 + rows * 2 > level.budget)
            break;
          ribbon(
            positions,
            indices,
            uv,
            binding,
            id,
            rows,
            (j, center) => center.fromArray(paths, fiber * stride + j * 3),
            (j, axis) => {
              tangent
                .fromArray(paths, fiber * stride + Math.min(j + 1, N - 1) * 3)
                .sub(point.fromArray(paths, fiber * stride + Math.max(0, j - 1) * 3))
                .normalize();
              axis.fromArray(lock.normals, j * 3).addScaledVector(tangent, -axis.dot(tangent));
              if (axis.lengthSq() < 1e-8) axis.fromArray(lock.binormals, j * 3);
              return axis.normalize();
            },
            (j) => 0.00015 * (1 - 0.9 * (j / (N - 1)) ** 4),
            (u, v) => [u, v],
          );
          strands++;
        }
        if (
          !available ||
          (strands + 1) * rows * 2 > 30000 ||
          positions.length / 3 + rows * 2 > level.budget
        )
          break;
      }
    }
    const local = Float32Array.from(
      positions,
      (value, i) => value - (scalpOrigin[i % 3] as number),
    );
    return {
      id: level.id,
      minHeadPixels: level.minHeadPixels,
      budget: level.budget,
      positions: local,
      indices: Uint32Array.from(indices),
      uv: Float32Array.from(uv),
      coreIndexCount: core.indices.length,
      detailIndexStart,
      cardLocks,
      strands,
      silhouette: core.silhouette.map(([x, y, z]) => [
        Math.fround(x - scalpOrigin[0]),
        Math.fround(y - scalpOrigin[1]),
        Math.fround(z - scalpOrigin[2]),
      ]),
      rig: level.chains
        ? gameHairRig(locks, clip, level.chains, level.joints, local, binding)
        : undefined,
    };
  });
}
