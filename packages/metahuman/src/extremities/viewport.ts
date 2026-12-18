import { Vector3 } from "three";
import { normals } from "../dna/mesh.js";
import { type IExtremityMesh, validateMesh } from "./nail-plate.js";

interface IDisplayFace {
  a: number;
  b: number;
  c: number;
  remaining: number;
  seat: boolean;
}

const edgeKey = (a: number, b: number) => (a < b ? `${a}/${b}` : `${b}/${a}`);

function split(face: IDisplayFace, edges: ReadonlyMap<string, number>, out: IDisplayFace[]) {
  const { a, b, c, remaining, seat } = face;
  const u = edges.get(edgeKey(a, b));
  const v = edges.get(edgeKey(b, c));
  const w = edges.get(edgeKey(c, a));
  const add = (x: number, y: number, z: number) =>
    out.push({ a: x, b: y, c: z, remaining: Math.max(remaining - 1, 0), seat });
  if (u !== undefined && v !== undefined && w !== undefined) {
    add(a, u, w);
    add(u, b, v);
    add(w, v, c);
    add(u, v, w);
  } else if (u !== undefined && v !== undefined) {
    add(a, u, c);
    add(u, v, c);
    add(u, b, v);
  } else if (v !== undefined && w !== undefined) {
    add(b, v, a);
    add(v, w, a);
    add(v, c, w);
  } else if (w !== undefined && u !== undefined) {
    add(c, w, b);
    add(w, u, b);
    add(w, a, u);
  } else if (u !== undefined) {
    add(a, u, c);
    add(u, b, c);
  } else if (v !== undefined) {
    add(b, v, a);
    add(v, c, a);
  } else if (w !== undefined) {
    add(c, w, b);
    add(w, a, b);
  } else out.push(face);
}

function reconstruct(positions: number[], faces: IDisplayFace[]) {
  const normal = normals(
    positions,
    faces.flatMap(({ a, b, c }) => [a, b, c]),
  );
  const edges = new Map<string, number>();
  const p = new Vector3();
  const q = new Vector3();
  const n = new Vector3();
  const m = new Vector3();
  const edge = new Vector3();
  const offset = new Vector3();
  const midpoint = (a: number, b: number, seat: boolean) => {
    const key = edgeKey(a, b);
    if (edges.has(key)) return;
    edges.set(key, positions.length / 3);
    p.fromArray(positions, 3 * a);
    q.fromArray(positions, 3 * b);
    n.fromArray(normal, 3 * a);
    m.fromArray(normal, 3 * b);
    edge.subVectors(q, p);
    // Phong correction is limited to 0.35 mm, including the nail-seat recess.
    offset
      .copy(n)
      .multiplyScalar(-edge.dot(n) * 0.25)
      .addScaledVector(m, edge.dot(m) * 0.25);
    if (seat)
      offset.addScaledVector(n.add(m).normalize(), -Math.min(0.00015, edge.length() * 0.06));
    offset.clampLength(0, 0.00035);
    positions.push(...p.lerp(q, 0.5).add(offset).toArray());
  };
  // Give a nail-seat edge precedence when it shares a toe-rounding boundary.
  for (const seat of [true, false])
    for (const face of faces) {
      if (!face.remaining || face.seat !== seat) continue;
      const { a, b, c } = face;
      midpoint(a, b, seat);
      midpoint(b, c, seat);
      midpoint(c, a, seat);
    }
  const result: IDisplayFace[] = [];
  for (const face of faces) split(face, edges, result);
  return result;
}

/**
 * Produce owned viewport buffers with one toe-rounding level and two nail-seat levels.
 * @requires npm i @threenative/metahuman
 * @situation Round displayed toes and recess nail seats while retaining welded skinning and export IDs.
 * @constraint Selection uses base triangle ordinals. The returned display mesh has its own vertex indices.
 * @example const viewport = createExtremityViewport(baseSkin, toeFaces, seatFaces);
 */
export function createExtremityViewport(
  base: IExtremityMesh,
  toeFaces: Iterable<number>,
  nailSeatFaces: Iterable<number>,
) {
  validateMesh(base);
  const positions = Array.from(base.positions);
  const faceCount = base.triangles.length / 3;
  const levels = new Uint8Array(faceCount);
  for (const [faces, level] of [
    [toeFaces, 1],
    [nailSeatFaces, 2],
  ] as const)
    for (const f of faces) {
      if (!Number.isInteger(f) || f < 0 || f >= faceCount)
        throw new RangeError("Invalid display face");
      levels[f] = level;
    }
  const faces = Array.from(levels, (remaining, i) => ({
    a: base.triangles[3 * i] as number,
    b: base.triangles[3 * i + 1] as number,
    c: base.triangles[3 * i + 2] as number,
    remaining,
    seat: remaining === 2,
  }));
  const triangles = Uint32Array.from(
    reconstruct(positions, reconstruct(positions, faces)).flatMap(({ a, b, c }) => [a, b, c]),
  );
  const display = Float32Array.from(positions);
  return {
    kind: "extremity-viewport" as const,
    baseVertexCount: base.positions.length / 3,
    display: { positions: display, triangles, normals: normals(display, triangles) },
  };
}
