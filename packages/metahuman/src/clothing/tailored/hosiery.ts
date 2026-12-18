import { BufferAttribute, BufferGeometry, type Matrix4, Vector3 } from "three";
import { type IGarmentBody, bindGarment } from "./bind.js";

export function fittedHosiery(body: IGarmentBody, hem: number, clearance = 0.001) {
  if (!Number.isFinite(hem) || !Number.isFinite(clearance) || clearance < 0)
    throw new Error("Invalid hosiery fit");
  const coordinates: number[] = [];
  const faces: number[] = [];
  const lookup = new Map<string, number>();
  function vertex(v: Vector3) {
    const key = v.toArray().map(Math.fround).join(",");
    const existing = lookup.get(key);
    if (existing !== undefined) return existing;
    const id = coordinates.length / 3;
    coordinates.push(...v.toArray());
    lookup.set(key, id);
    return id;
  }
  for (let i = 0; i < body.triangles.length; i += 3) {
    const corners = Array.from({ length: 3 }, (_, j) =>
      new Vector3().fromArray(body.positions, 3 * (body.triangles[i + j] ?? -1)),
    );
    if (!corners.every((v) => [v.x, v.y, v.z].every(Number.isFinite)))
      throw new Error("Invalid hosiery body triangle");
    const polygon: number[] = [];
    for (const [j, a] of corners.entries()) {
      const b = corners[(j + 1) % 3];
      if (!b) continue;
      if (a.y <= hem) polygon.push(vertex(a));
      if ((a.y < hem && b.y > hem) || (a.y > hem && b.y < hem)) {
        const lo = a.y < b.y ? a : b;
        const hi = a.y < b.y ? b : a;
        const edge = lo.clone().lerp(hi, (hem - lo.y) / (hi.y - lo.y));
        edge.y = hem;
        polygon.push(vertex(edge));
      }
    }
    for (let j = 1; j + 1 < polygon.length; j++) {
      const a = polygon[0] ?? 0;
      const b = polygon[j] ?? 0;
      const c = polygon[j + 1] ?? 0;
      if (a !== b && b !== c && a !== c) faces.push(a, b, c);
    }
  }
  if (!faces.length) throw new Error("Hosiery hem did not intersect the body coverage");
  const positions = Float32Array.from(coordinates);
  const triangles = Uint32Array.from(faces);
  const geometry = new BufferGeometry()
    .setAttribute("position", new BufferAttribute(positions, 3))
    .setIndex(new BufferAttribute(triangles, 1));
  geometry.computeVertexNormals();
  const normals = geometry.getAttribute("normal");
  const pos = new Vector3();
  const normal = new Vector3();
  for (let i = 0; i < normals.count; i++) {
    pos
      .fromArray(positions, 3 * i)
      .addScaledVector(normal.fromBufferAttribute(normals, i), clearance);
    pos.toArray(positions, 3 * i);
  }
  geometry.dispose();
  return { positions, triangles, ...bindGarment(body, positions) };
}

const rays: readonly Vector3[] = [
  ...Array.from({ length: 160 }, (_, i) => {
    const z = -0.4 + (1.4 * (i + 0.5)) / 160;
    const r = Math.sqrt(1 - z * z);
    const a = i * Math.PI * (3 - Math.sqrt(5));
    return new Vector3(r * Math.cos(a), r * Math.sin(a), z);
  }),
  ...Array.from(
    { length: 28 },
    (_, i) => new Vector3(Math.cos((i * Math.PI) / 14), Math.sin((i * Math.PI) / 14), 0),
  ),
  new Vector3(0, 0, 1),
];

export function toeEnvelope(skin: Float32Array, frame: Matrix4, clearance: number) {
  if (
    !skin.length ||
    skin.length % 3 ||
    !skin.every(Number.isFinite) ||
    !frame.elements.every(Number.isFinite) ||
    Math.abs(frame.determinant()) < 1e-12 ||
    !Number.isFinite(clearance) ||
    clearance < 0
  ) {
    throw new Error("Invalid toe envelope");
  }
  const world = frame.clone();
  const inverse = world.clone().invert();
  const support = new Float32Array(rays.length);
  const point = new Vector3();
  for (let i = 0; i < skin.length; i += 3) {
    point.fromArray(skin, i).applyMatrix4(inverse);
    for (const [j, ray] of rays.entries()) support[j] = Math.max(support[j] ?? 0, ray.dot(point));
  }
  for (const [i, ray] of rays.entries()) {
    support[i] = (support[i] ?? 0) + clearance + 0.00045 * (1 + Math.max(0, -ray.y));
  }
  const planes = support.slice();
  return {
    support,
    cast(direction: Vector3) {
      if (
        ![direction.x, direction.y, direction.z].every(Number.isFinite) ||
        direction.lengthSq() === 0
      )
        throw new Error("Invalid toe ray");
      const unit = direction.clone().normalize();
      let reach = Number.POSITIVE_INFINITY;
      for (const [i, ray] of rays.entries()) {
        const d = ray.dot(unit);
        if (d > 1e-9) reach = Math.min(reach, (planes[i] ?? 0) / d);
      }
      return unit.multiplyScalar(reach).applyMatrix4(world);
    },
  };
}

export function createHosieryGrip(
  positions: Float32Array,
  triangles: Uint32Array,
  vertex: number,
  radius: number,
) {
  const size = positions.length / 3;
  if (
    !Number.isInteger(size) ||
    !positions.every(Number.isFinite) ||
    !Number.isInteger(vertex) ||
    vertex < 0 ||
    vertex >= size ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    triangles.length % 3 ||
    triangles.some((i) => i >= size)
  )
    throw new Error("Invalid hosiery grip");
  const adjacency = Array.from({ length: size }, () => new Set<number>());
  for (let i = 0; i < triangles.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = triangles[i + j] ?? 0;
      const b = triangles[i + ((j + 1) % 3)] ?? 0;
      adjacency[a]?.add(b);
      adjacency[b]?.add(a);
    }
  }
  const rest = positions.slice();
  const reached = new Map<number, number>([[vertex, 0]]);
  const pending = new Set([vertex]);
  const origin = new Vector3();
  const point = new Vector3();
  while (pending.size) {
    let next = -1;
    let distance = radius;
    for (const id of pending) {
      const d = reached.get(id) ?? radius;
      if (d < distance) {
        next = id;
        distance = d;
      }
    }
    if (next < 0) break;
    pending.delete(next);
    origin.fromArray(rest, next * 3);
    for (const neighbor of adjacency[next] ?? []) {
      const d = distance + origin.distanceTo(point.fromArray(rest, 3 * neighbor));
      if (d >= (reached.get(neighbor) ?? radius)) continue;
      reached.set(neighbor, d);
      pending.add(neighbor);
    }
  }
  let offset = new Vector3();
  let velocity = new Vector3();
  return {
    pull(delta: Vector3, seconds: number) {
      if (![delta.x, delta.y, delta.z, seconds].every(Number.isFinite) || seconds < 0)
        throw new Error("Invalid hosiery pull");
      const frequency = delta.lengthSq() ? 5 : 11;
      const omega = 2 * Math.PI * frequency;
      const error = offset.clone().sub(delta);
      const rate = velocity.clone().addScaledVector(error, omega);
      const decay = Math.exp(-omega * seconds);
      offset = error.addScaledVector(rate, seconds).multiplyScalar(decay).add(delta);
      velocity = velocity.addScaledVector(rate, -omega * seconds).multiplyScalar(decay);
      const output = rest.slice();
      for (const [i, distance] of reached) {
        const x = 1 - distance / radius;
        point
          .fromArray(rest, 3 * i)
          .addScaledVector(offset, x * x * (3 - 2 * x))
          .toArray(output, 3 * i);
      }
      return output;
    },
  };
}

export function ankleStrain(rest: Float32Array, posed: Float32Array, triangles: Uint32Array) {
  if (
    rest.length !== posed.length ||
    rest.length % 3 ||
    triangles.length % 3 ||
    triangles.some((i) => 3 * i >= rest.length) ||
    !rest.every(Number.isFinite) ||
    !posed.every(Number.isFinite)
  ) {
    throw new Error("Invalid ankle strain inputs");
  }
  const sum = new Float32Array(rest.length / 3);
  const mass = new Float32Array(sum.length);
  const a = new Vector3();
  const ab = new Vector3();
  const ac = new Vector3();
  const tangent = new Vector3();
  for (let face = 0; face < triangles.length; face += 3) {
    const i = triangles[face] ?? 0;
    const b = triangles[face + 1] ?? 0;
    const c = triangles[face + 2] ?? 0;
    a.fromArray(rest, 3 * i);
    if (a.y < 0.041 || a.y > 0.159 || a.z < -0.042) continue;
    ab.fromArray(rest, 3 * b).sub(a);
    ac.fromArray(rest, 3 * c).sub(a);
    const dot = ab.dot(ac);
    const bb = ab.lengthSq();
    const cc = ac.lengthSq();
    const area = Math.sqrt(Math.max(0, bb * cc - dot * dot));
    const u = cc * ab.y - dot * ac.y;
    const v = bb * ac.y - dot * ab.y;
    const length = tangent.copy(ab).multiplyScalar(u).addScaledVector(ac, v).length();
    if (area < 1e-9 || length < 1e-15) continue;
    a.fromArray(posed, 3 * i);
    ab.fromArray(posed, 3 * b).sub(a);
    ac.fromArray(posed, 3 * c).sub(a);
    const ratio = ab.multiplyScalar(u).addScaledVector(ac, v).length() / length;
    const strain = Math.min(2, Math.max(-0.7, ratio - 1));
    for (const id of [i, b, c]) {
      sum[id] = (sum[id] ?? 0) + area * strain;
      mass[id] = (mass[id] ?? 0) + area;
    }
  }
  return sum.map((value, i) => value / (mass[i] || 1));
}
