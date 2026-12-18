import { Quaternion, Vector3 } from "three";
import { type IGarmentPart, bakeTailoredGarment } from "./bake.js";
import { type IGarmentBody, bindGarment, bodyClearance } from "./bind.js";
import type { GarmentId, IGarmentControls } from "./catalog.js";

// Keep the boundary courses firmer than the interior while the welded cut settles.
function settle(part: IGarmentPart, clear: ReturnType<typeof bodyClearance>) {
  const positions = part.positions.slice();
  const next = positions.slice();
  const adjacent = Array.from({ length: positions.length / 3 }, () => new Set<number>());
  for (let i = 0; i < part.triangles.length; i += 3) {
    for (let corner = 0; corner < 3; corner++) {
      const a = part.triangles[i + corner] ?? 0;
      const b = part.triangles[i + ((corner + 1) % 3)] ?? 0;
      adjacent[a]?.add(b);
      adjacent[b]?.add(a);
    }
  }
  for (let pass = 0; pass < 12; pass++) {
    for (const [i, neighbors] of adjacent.entries()) {
      const retention = neighbors.size < 5 ? 0.974 : 0.92;
      for (let axis = 0; axis < 3; axis++) {
        const at = i * 3 + axis;
        let total = 0;
        for (const other of neighbors) total += positions[other * 3 + axis] ?? 0;
        next[at] = (positions[at] ?? 0) * retention + (total / neighbors.size) * (1 - retention);
      }
    }
    positions.set(next);
    if (pass === 0 || pass === 5 || pass === 11) clear(positions, undefined, part.wallVertices);
  }
  return positions;
}

export interface IFootwearPose {
  readonly restAnkle: Vector3;
  readonly posedAnkle: Vector3;
  /** Relative ankle rotation from the bind frame. */
  readonly ankle: Quaternion;
  /** Relative shin rotation from the bind frame. */
  readonly shin: Quaternion;
}

function shoePose(output: Float32Array, rest: Float32Array, frame: IFootwearPose) {
  const { restAnkle, posedAnkle, ankle, shin } = frame;
  if (
    ![...restAnkle.toArray(), ...posedAnkle.toArray(), ...ankle.toArray(), ...shin.toArray()].every(
      Number.isFinite,
    ) ||
    ankle.lengthSq() < 1e-12 ||
    shin.lengthSq() < 1e-12
  )
    throw new Error("Invalid footwear pose");
  const a = ankle.clone().normalize();
  const b = shin.clone().normalize();
  const rotation = new Quaternion();
  const point = new Vector3();
  for (let i = 0; i < rest.length; i += 3) {
    point.fromArray(rest, i).sub(restAnkle);
    const t = Math.max(0, Math.min(1, point.y / 0.16));
    rotation.slerpQuaternions(a, b, t * t * (3 - 2 * t));
    point.applyQuaternion(rotation).add(posedAnkle).toArray(output, i);
  }
}

export function fitTailoredGarment(id: GarmentId, body: IGarmentBody, controls?: IGarmentControls) {
  const cut = bakeTailoredGarment(id, controls);
  if (
    body.positions.length % 3 ||
    !body.positions.every(Number.isFinite) ||
    !body.triangles.length ||
    body.triangles.length % 3 ||
    body.triangles.some((i) => i >= body.positions.length / 3)
  ) {
    throw new Error("Invalid body for tailored fitting");
  }
  const topology = body.triangles.slice();
  const clear = bodyClearance(body.positions, topology, 0.004);
  const positions = cut.parts.map((part) =>
    clear(
      id === "sandTop" || id === "sandShorts" ? settle(part, clear) : part.positions.slice(),
      part.triangles,
      part.wallVertices,
    ),
  );
  const all = new Float32Array(positions.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of positions) {
    all.set(part, at);
    at += part.length;
  }
  const binding = bindGarment(body, all);
  let offset = 0;
  const ranges = positions.map((position) => {
    const start = offset;
    offset += position.length;
    return { start, end: offset };
  });
  function partsOf(projected: Float32Array) {
    return cut.parts.map((part, i) => {
      const range = ranges[i];
      if (!range) throw new Error("Garment fit lost a material part");
      const { start, end } = range;
      return {
        ...part,
        positions: projected.slice(start, end),
        joints: binding.joints.slice((start / 3) * 4, (end / 3) * 4),
        weights: binding.weights.slice((start / 3) * 4, (end / 3) * 4),
      };
    });
  }
  return {
    ...cut,
    parts: partsOf(all),
    pose(posed: Float32Array, feet?: Partial<Record<"left" | "right", IFootwearPose>>) {
      const projected = binding.project(posed);
      const clear = bodyClearance(posed, topology, 0.004);
      return partsOf(projected).map((part, i) => {
        const frame = part.foot && feet?.[part.foot];
        const rest = positions[i];
        if (frame && rest) shoePose(part.positions, rest, frame);
        clear(part.positions, part.triangles, part.wallVertices);
        return part;
      });
    },
  };
}
