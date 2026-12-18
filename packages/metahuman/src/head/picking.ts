import { Box3, type Ray, Vector3 } from "three";
import { headIndex, headValue } from "./indexed.js";

interface INode {
  box: Box3;
  faces?: number[];
  left?: INode;
  right?: INode;
}

/**
 * Build an unsplit mesh BVH with stable triangle IDs and refittable positions.
 * @requires npm i @threenative/metahuman
 * @situation pick sculpt landmarks against a changing head pose
 * @example const hit = createHeadPicker(positions, triangles).pick(pointerRay);
 */
export function createHeadPicker(positions: Float32Array, triangles: Uint32Array) {
  const size = positions.length;
  if (
    size % 3 ||
    !triangles.length ||
    triangles.length % 3 ||
    triangles.some((i) => i >= size / 3)
  ) {
    throw new Error("Invalid head picking topology");
  }
  const indices = triangles.slice();
  const vertices = positions.slice();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  function face(id: number): void {
    a.fromArray(vertices, headIndex(indices, 3 * id) * 3);
    b.fromArray(vertices, headIndex(indices, 3 * id + 1) * 3);
    c.fromArray(vertices, headIndex(indices, 3 * id + 2) * 3);
  }
  function bounds(faces: readonly number[]): Box3 {
    const box = new Box3();
    for (const id of faces) {
      face(id);
      box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
    }
    return box;
  }
  function build(faces: number[]): INode {
    const box = bounds(faces);
    if (faces.length <= 8) return { box, faces };
    const extent = box.getSize(new Vector3());
    const axis = extent.x >= extent.y && extent.x >= extent.z ? 0 : extent.y >= extent.z ? 1 : 2;
    const centroid = (id: number) => {
      face(id);
      return a.getComponent(axis) + b.getComponent(axis) + c.getComponent(axis);
    };
    faces.sort((x, y) => centroid(x) - centroid(y) || x - y);
    const mid = faces.length >>> 1;
    return { box, left: build(faces.slice(0, mid)), right: build(faces.slice(mid)) };
  }
  function check(next: Float32Array): void {
    if (next.length !== size || !next.every(Number.isFinite))
      throw new Error("Invalid head picking positions");
  }
  check(positions);
  const tree = build(Array.from({ length: indices.length / 3 }, (_, id) => id));
  function update(node: INode): Box3 {
    node.box = node.faces
      ? bounds(node.faces)
      : update(headValue(node.left))
          .clone()
          .union(update(headValue(node.right)));
    return node.box;
  }
  return {
    refit(next: Float32Array): void {
      check(next);
      vertices.set(next);
      update(tree);
    },
    pick(ray: Ray): { triangle: number; point: Vector3; distance: number } | undefined {
      const point = new Vector3();
      let best: { triangle: number; point: Vector3; distance: number } | undefined;
      function visit(node: INode): void {
        if (!node.box.containsPoint(ray.origin)) {
          if (!ray.intersectBox(node.box, point)) return;
          if (best && point.distanceTo(ray.origin) > best.distance) return;
        }
        if (!node.faces) {
          visit(headValue(node.left));
          visit(headValue(node.right));
          return;
        }
        for (const triangle of node.faces) {
          face(triangle);
          if (!ray.intersectTriangle(a, b, c, false, point)) continue;
          const distance = point.distanceTo(ray.origin);
          if (
            !best ||
            distance < best.distance ||
            (distance === best.distance && triangle < best.triangle)
          ) {
            best = { triangle, point: point.clone(), distance };
          }
        }
      }
      visit(tree);
      return best;
    },
  };
}
