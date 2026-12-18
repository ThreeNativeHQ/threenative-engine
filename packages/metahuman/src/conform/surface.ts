import { Box3, Triangle, Vector3 } from "three";

export interface IConformMesh {
  /** Packed XYZ positions in metres, Y up and Z forward. */
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
}

interface INode {
  readonly box: Box3;
  readonly faces?: readonly number[];
  readonly children?: readonly INode[];
}

export function readTriangle(mesh: IConformMesh, face: number, triangle: Triangle) {
  const { positions, triangles } = mesh;
  triangle.a.fromArray(positions, (triangles[face] as number) * 3);
  triangle.b.fromArray(positions, (triangles[face + 1] as number) * 3);
  triangle.c.fromArray(positions, (triangles[face + 2] as number) * 3);
  return triangle;
}

export function checkMesh(mesh: IConformMesh) {
  const { positions, triangles } = mesh;
  if (
    positions.length < 9 ||
    positions.length % 3 ||
    !positions.every(Number.isFinite) ||
    !triangles.length ||
    triangles.length % 3 ||
    triangles.some((i) => 3 * i >= positions.length)
  )
    throw new Error("Invalid conform mesh positions or triangle indices");
}

export function nearestSurface(mesh: IConformMesh) {
  const triangle = new Triangle();
  const centroids: Vector3[] = [];
  const faces: number[] = [];
  for (let face = 0; face < mesh.triangles.length; face += 3) {
    readTriangle(mesh, face, triangle);
    if (triangle.getArea() === 0) continue;
    centroids[face] = triangle.getMidpoint(new Vector3());
    faces.push(face);
  }
  if (!faces.length) throw new Error("Scan has no nondegenerate surface");
  function build(ids: number[]): INode {
    const box = new Box3();
    for (const face of ids) {
      readTriangle(mesh, face, triangle);
      box.expandByPoint(triangle.a).expandByPoint(triangle.b).expandByPoint(triangle.c);
    }
    if (ids.length <= 8) return { box, faces: ids };
    const { x, y, z } = box.getSize(new Vector3());
    const axis = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
    ids.sort(
      (a, b) =>
        (centroids[a] as Vector3).getComponent(axis) -
          (centroids[b] as Vector3).getComponent(axis) || a - b,
    );
    const middle = ids.length >>> 1;
    return { box, children: [build(ids.slice(0, middle)), build(ids.slice(middle))] };
  }
  const root = build(faces);
  const candidate = new Vector3();
  const boxPoint = new Vector3();
  return (point: Vector3, out: Vector3) => {
    let distance = Number.POSITIVE_INFINITY;
    function visit(node: INode) {
      if (node.box.clampPoint(point, boxPoint).distanceToSquared(point) >= distance) return;
      if (node.children) {
        for (const child of node.children) visit(child);
        return;
      }
      for (const face of node.faces as readonly number[]) {
        readTriangle(mesh, face, triangle).closestPointToPoint(point, candidate);
        const squared = point.distanceToSquared(candidate);
        if (squared < distance) {
          out.copy(candidate);
          distance = squared;
        }
      }
    }
    visit(root);
    return distance;
  };
}

export function foldGuard(mesh: IConformMesh) {
  const triangle = new Triangle();
  const normal = new Vector3();
  const faces: { face: number; normal: Vector3 }[] = [];
  for (let face = 0; face < mesh.triangles.length; face += 3) {
    const reference = readTriangle(mesh, face, triangle).getNormal(new Vector3());
    if (reference.lengthSq()) faces.push({ face, normal: reference });
  }
  if (!faces.length) throw new Error("Template has no nondegenerate triangles");
  return (positions: Float32Array) => {
    const trial = { positions, triangles: mesh.triangles };
    return faces.every(
      (face) => readTriangle(trial, face.face, triangle).getNormal(normal).dot(face.normal) > 0,
    );
  };
}
