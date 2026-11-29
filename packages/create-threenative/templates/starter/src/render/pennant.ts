// Generated for you. This is ordinary Three.js geometry — edit or delete it freely.
import { BufferGeometry, Float32BufferAttribute, Vector2, Vector3 } from "three";

const DIVISIONS = 8;

/** Tessellate a flat triangle so the cloth has enough vertices to bend. */
export function tessellatePennant(): BufferGeometry {
  const [a, b, c] = [
    new Vector3(-0.8, -0.6, 0),
    new Vector3(0.8, -0.6, 0),
    new Vector3(0, 0.8, 0),
  ] as const;
  const [uvA, uvB, uvC] = [
    new Vector2(a.x, a.y),
    new Vector2(b.x, b.y),
    new Vector2(c.x, c.y),
  ] as const;
  const positions: number[] = [];
  const uvs: number[] = [];
  const emit = (row: number, column: number): void => {
    const alongB = row / DIVISIONS;
    const alongC = column / DIVISIONS;
    const alongA = 1 - alongB - alongC;
    positions.push(
      a.x * alongA + b.x * alongB + c.x * alongC,
      a.y * alongA + b.y * alongB + c.y * alongC,
      a.z * alongA + b.z * alongB + c.z * alongC,
    );
    uvs.push(
      uvA.x * alongA + uvB.x * alongB + uvC.x * alongC,
      uvA.y * alongA + uvB.y * alongB + uvC.y * alongC,
    );
  };
  for (let row = 0; row < DIVISIONS; row += 1) {
    for (let column = 0; column < DIVISIONS - row; column += 1) {
      emit(row, column);
      emit(row + 1, column);
      emit(row, column + 1);
      if (row + column >= DIVISIONS - 1) continue;
      emit(row + 1, column);
      emit(row + 1, column + 1);
      emit(row, column + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  return geometry;
}
