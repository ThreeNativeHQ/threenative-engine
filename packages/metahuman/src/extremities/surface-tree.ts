import { Box3, Triangle, Vector3 } from "three";

interface IFace {
  readonly ids: readonly [number, number, number];
  readonly triangle: Triangle;
  readonly box: Box3;
}

function node(faces: IFace[]): {
  box: Box3;
  visit(box: Box3, callback: (face: IFace) => boolean): boolean;
} {
  const box = new Box3();
  for (const face of faces) box.union(face.box);
  if (faces.length <= 8) {
    return {
      box,
      visit: (query, callback) =>
        box.intersectsBox(query) &&
        faces.some((face) => face.box.intersectsBox(query) && callback(face)),
    };
  }
  const size = box.getSize(new Vector3());
  const axis = size.x >= size.y && size.x >= size.z ? "x" : size.y >= size.z ? "y" : "z";
  faces.sort((a, b) => a.box.min[axis] + a.box.max[axis] - b.box.min[axis] - b.box.max[axis]);
  const half = faces.length >> 1;
  const left = node(faces.slice(0, half));
  const right = node(faces.slice(half));
  return {
    box,
    visit: (query, callback) =>
      box.intersectsBox(query) && (left.visit(query, callback) || right.visit(query, callback)),
  };
}

export function surfaceTree(positions: Float32Array, indices: ArrayLike<number>) {
  const faces: IFace[] = [];
  for (let f = 0; f < indices.length; f += 3) {
    const ids = [indices[f] as number, indices[f + 1] as number, indices[f + 2] as number] as const;
    const triangle = new Triangle(
      ...(ids.map((i) => new Vector3().fromArray(positions, 3 * i)) as [Vector3, Vector3, Vector3]),
    );
    if (triangle.getArea() > 1e-16)
      faces.push({
        ids,
        triangle,
        box: new Box3().setFromPoints([triangle.a, triangle.b, triangle.c]),
      });
  }
  return node(faces);
}
