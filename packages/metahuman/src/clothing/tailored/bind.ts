import { Box3, Ray, Triangle, Vector3 } from "three";
import { surfaceTree } from "../../extremities/surface-tree.js";

export interface IGarmentBody {
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
  readonly joints: Uint16Array;
  readonly weights: Float32Array;
}

interface ILeaf {
  box: Box3;
  faces: number[];
}

interface IBranch {
  box: Box3;
  left: Node;
  right: Node;
}

type Node = ILeaf | IBranch;

function triangleAt(
  triangle: Triangle,
  positions: Float32Array,
  triangles: Uint32Array,
  face: number,
) {
  triangle.a.fromArray(positions, 3 * (triangles[face] ?? -1));
  triangle.b.fromArray(positions, 3 * (triangles[face + 1] ?? -1));
  triangle.c.fromArray(positions, 3 * (triangles[face + 2] ?? -1));
  return triangle;
}

function searchSurface(positions: Float32Array, triangles: Uint32Array) {
  const triangle = new Triangle();
  const center = new Vector3();
  const centers = new Float64Array(triangles.length);
  const faces = [];
  for (let face = 0; face < triangles.length; face += 3) {
    triangleAt(triangle, positions, triangles, face);
    if (triangle.getArea() <= 1e-14) continue;
    faces.push(face);
    triangle.getMidpoint(center).toArray(centers, face);
  }
  if (!faces.length) throw new Error("Garment binding needs nondegenerate body triangles");

  function build(faces: number[]): Node {
    const box = new Box3();
    for (const face of faces) {
      triangleAt(triangle, positions, triangles, face);
      box.expandByPoint(triangle.a).expandByPoint(triangle.b).expandByPoint(triangle.c);
    }
    if (faces.length <= 10) return { box, faces };
    const { x, y, z } = box.getSize(center);
    const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
    faces.sort((a, b) => (centers[a + axis] ?? 0) - (centers[b + axis] ?? 0) || a - b);
    const mid = faces.length >>> 1;
    return { box, left: build(faces.slice(0, mid)), right: build(faces.slice(mid)) };
  }
  const tree = build(faces);
  const closest = new Vector3();
  const clamped = new Vector3();

  return (point: Vector3) => {
    let face = -1;
    let best = Number.POSITIVE_INFINITY;
    function distance(node: Node) {
      return node.box.clampPoint(point, clamped).distanceToSquared(point);
    }
    function visit(node: Node, bound: number) {
      if (bound > best) return;
      if ("faces" in node) {
        for (const id of node.faces) {
          triangleAt(triangle, positions, triangles, id).closestPointToPoint(point, closest);
          const d = closest.distanceToSquared(point);
          if (d < best || (d === best && id < face)) {
            face = id;
            best = d;
          }
        }
        return;
      }
      const left = distance(node.left);
      const right = distance(node.right);
      if (left <= right) {
        visit(node.left, left);
        visit(node.right, right);
      } else {
        visit(node.right, right);
        visit(node.left, left);
      }
    }
    visit(tree, distance(tree));
    if (face < 0) throw new Error("Garment binding could not find the body");
    return face;
  };
}

export function bindGarment(body: IGarmentBody, garment: Float32Array, clearance?: number) {
  const { positions, triangles } = body;
  const count = positions.length / 3;
  if (
    !positions.length ||
    positions.length % 3 ||
    !positions.every(Number.isFinite) ||
    !triangles.length ||
    triangles.length % 3 ||
    triangles.some((id) => id >= count) ||
    body.weights.length !== count * 4 ||
    body.joints.length !== body.weights.length ||
    body.weights.some((w) => !Number.isFinite(w) || w < 0)
  )
    throw new Error("Invalid garment binding body");
  if (
    !garment.length ||
    garment.length % 3 ||
    !garment.every(Number.isFinite) ||
    (clearance !== undefined && (!Number.isFinite(clearance) || clearance < 0))
  )
    throw new Error("Invalid garment binding geometry");

  const topology = triangles.slice();
  const closestFace = searchSurface(positions, topology);
  const size = garment.length / 3;
  const joints = new Uint16Array(size * 4);
  const weights = new Float32Array(size * 4);
  const faces = new Uint32Array(size);
  const barycentrics = new Float64Array(size * 3);
  const offsets = new Float64Array(size * 3);
  const triangle = new Triangle();
  const point = new Vector3();
  const closest = new Vector3();
  const bary = new Vector3();
  const tangent = new Vector3();
  const normal = new Vector3();
  const binormal = new Vector3();
  function frame() {
    triangle.getNormal(normal);
    if (!normal.lengthSq()) throw new Error("Garment anchor collapsed in the posed body");
    tangent.subVectors(triangle.b, triangle.a).normalize();
    binormal.crossVectors(normal, tangent);
  }

  for (let i = 0; i < size; i++) {
    point.fromArray(garment, 3 * i);
    const face = closestFace(point);
    faces[i] = face;
    triangleAt(triangle, positions, topology, face).closestPointToPoint(point, closest);
    if (!triangle.getBarycoord(closest, bary)) throw new Error("Invalid garment anchor");
    bary.toArray(barycentrics, i * 3);
    frame();
    point.sub(closest);
    const n = point.dot(normal);
    offsets.set(
      [
        point.dot(tangent),
        point.dot(binormal),
        clearance === undefined ? n : Math.max(clearance, n),
      ],
      i * 3,
    );

    const blended = new Map<number, number>();
    for (let corner = 0; corner < 3; corner++) {
      const vertex = topology[face + corner] ?? 0;
      for (let slot = 0; slot < 4; slot++) {
        const source = vertex * 4 + slot;
        const joint = body.joints[source] ?? 0;
        const weight = Math.max(0, bary.getComponent(corner)) * (body.weights[source] ?? 0);
        if (weight > 0) blended.set(joint, (blended.get(joint) ?? 0) + weight);
      }
    }
    const palette = [...blended].sort(([a, w], [b, v]) => v - w || a - b).slice(0, 4);
    const total = palette.reduce((sum, [, weight]) => sum + weight, 0);
    if (!(total > 0)) throw new Error("Garment anchor has no skin weights");
    for (const [slot, [joint, weight]] of palette.entries()) {
      joints[4 * i + slot] = joint;
      weights[4 * i + slot] = weight / total;
    }
  }

  return {
    joints,
    weights,
    project(posed: Float32Array, ease = 0): Float32Array {
      if (
        posed.length !== positions.length ||
        !posed.every(Number.isFinite) ||
        !Number.isFinite(ease)
      ) {
        throw new Error("Invalid posed garment body");
      }
      const result = new Float32Array(garment.length);
      for (let i = 0; i < size; i++) {
        const j = 3 * i;
        triangleAt(triangle, posed, topology, faces[i] ?? 0);
        frame();
        bary.fromArray(barycentrics, j);
        point
          .copy(triangle.a)
          .multiplyScalar(bary.x)
          .addScaledVector(triangle.b, bary.y)
          .addScaledVector(triangle.c, bary.z);
        point
          .addScaledVector(tangent, offsets[j] ?? 0)
          .addScaledVector(binormal, offsets[j + 1] ?? 0)
          .addScaledVector(normal, (offsets[j + 2] ?? 0) + ease);
        point.toArray(result, j);
      }
      return result;
    },
  };
}

// Correct signed point clearance first, then crossing edges that vertex projection misses.
export function bodyClearance(positions: Float32Array, topology: Uint32Array, gap: number) {
  const closestFace = searchSurface(positions, topology);
  const skin = surfaceTree(positions, topology);
  const triangle = new Triangle();
  const cloth = new Triangle();
  const garmentPoints = [cloth.a, cloth.b, cloth.c];
  const closest = new Vector3();
  const normal = new Vector3();
  const delta = new Vector3();
  const hit = new Vector3();
  const point = new Vector3();
  const paired = new Vector3();
  const box = new Box3();
  const ray = new Ray();
  const axis = new Vector3();

  function crosses(first: Triangle, second: Triangle): boolean {
    const corners = [first.a, first.b, first.c];
    for (const [i, a] of corners.entries()) {
      const b = corners[(i + 1) % 3];
      if (!b) continue;
      ray.direction.subVectors(b, a);
      const length = ray.direction.length();
      if (length < 1e-9) continue;
      ray.origin.copy(a);
      ray.direction.divideScalar(length);
      if (
        ray.intersectTriangle(second.a, second.b, second.c, false, hit) &&
        hit.distanceToSquared(a) <= length * length
      )
        return true;
    }
    return false;
  }

  function overlapsInPlane(first: Triangle, face: Triangle): boolean {
    face.getNormal(normal);
    const tolerance = 1e-10;
    for (const vertex of [first.a, first.b, first.c]) {
      if (Math.abs(delta.subVectors(vertex, face.a).dot(normal)) > tolerance) return false;
    }
    // Edge rays have no hit in the skin plane. Test the six in-plane separating axes.
    for (const { a, b, c } of [first, face]) {
      for (const [start, end] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        axis.subVectors(end, start).cross(normal).normalize();
        const pa = first.a.dot(axis);
        const pb = first.b.dot(axis);
        const pc = first.c.dot(axis);
        const qa = face.a.dot(axis);
        const qb = face.b.dot(axis);
        const qc = face.c.dot(axis);
        if (
          Math.max(pa, pb, pc) + tolerance < Math.min(qa, qb, qc) ||
          Math.max(qa, qb, qc) + tolerance < Math.min(pa, pb, pc)
        )
          return false;
      }
    }
    return true;
  }

  return (garment: Float32Array, indices?: Uint32Array, wallVertices?: number) => {
    const stride = wallVertices ? 3 * wallVertices : 0;
    function move(at: number, amount: number) {
      point.fromArray(garment, at).addScaledVector(normal, amount).toArray(garment, at);
      if (!stride) return;
      const opposite = at < stride ? at + stride : at - stride;
      paired
        .fromArray(garment, opposite)
        .addScaledVector(normal, amount)
        .toArray(garment, opposite);
    }

    for (let i = 0; i < garment.length; i += 3) {
      point.fromArray(garment, i);
      triangleAt(triangle, positions, topology, closestFace(point));
      triangle.closestPointToPoint(point, closest);
      triangle.getNormal(normal);
      delta.subVectors(point, closest);
      // Exterior vertices far from a sharp ridge have no local contact to resolve.
      const distance = delta.dot(normal);
      if (distance >= 0 && delta.lengthSq() > 0.06 ** 2) continue;
      if (distance < gap) move(i, gap - distance);
    }

    if (!indices) return garment;
    for (let pass = 0; pass < 24; pass++) {
      let moved = false;
      for (let i = 0; i < indices.length; i += 3) {
        triangleAt(cloth, garment, indices, i);
        box.setFromPoints(garmentPoints);
        skin.visit(box, ({ triangle: face }) => {
          if (!crosses(cloth, face) && !crosses(face, cloth) && !overlapsInPlane(cloth, face))
            return false;
          face.getNormal(normal);
          for (let j = 0; j < 3; j++) {
            const at = 3 * (indices[i + j] ?? 0);
            point.fromArray(garment, at);
            const distance = delta.subVectors(point, face.a).dot(normal);
            if (distance < gap) {
              move(at, gap - distance);
              moved = true;
            }
          }
          triangleAt(cloth, garment, indices, i);
          return false;
        });
      }
      if (!moved) break;
    }
    return garment;
  };
}
