import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { random, sat, smooth } from "./surface.js";

export interface ILashShape {
  readonly upper?: boolean;
  readonly length?: number;
  readonly curl?: number;
  readonly fan?: number;
  readonly clumping?: number;
  readonly width?: number;
}

/**
 * Build ten-segment lash ribbons on the current articulated lid roots.
 * @requires npm i @threenative/metahuman
 * @situation update eyelash pose from the welded lid edge and current blink
 * @example const geometry = lashGeometry(lidRoots, 0.6, { curl: 0.7 });
 */
export function lashGeometry(
  roots: readonly Vector3[],
  blink: number,
  options: ILashShape = {},
): BufferGeometry {
  const {
    upper = true,
    length = 0.5,
    curl = 0.5,
    fan = 0.5,
    clumping = 0.5,
    width = 0.5,
  } = options;
  if (
    ![blink, length, curl, fan, clumping, width].every(
      (value) => Number.isFinite(value) && value >= 0 && value <= 1,
    ) ||
    roots.length < 2 ||
    roots.some((root) => ![root.x, root.y, root.z].every(Number.isFinite))
  )
    throw new RangeError("Invalid lash articulation");
  const rand = random(218782);
  const positions: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  const roll = upper ? smooth(0.32, 1, blink) : 0;
  for (const [i, root] of roots.entries()) {
    const t = i / (roots.length - 1);
    const span =
      (upper ? 0.0068 : 0.003) *
      (0.43 + length) *
      (0.67 + 0.33 * Math.sin(Math.PI * t)) *
      (0.82 + 0.35 * rand());
    const dx = span * ((t - 0.5) * fan + Math.sin(i * 1.57) * clumping * 0.27);
    const dy = span * ((upper ? 1 : -1) * (0.28 + curl * 0.85) - roll * 0.74);
    const dz = span * (0.73 + roll * 0.52);
    const bow = -span * (0.14 + roll * 0.12);
    const gauge = (upper ? 0.000064 : 0.000032) * (0.65 + width * 0.7) * (0.67 + rand() * 0.57);
    const side = new Vector3(dy, -dx, 0);
    if (side.lengthSq() < 1e-12) side.set(1, 0, 0);
    side.normalize();
    for (let k = 0; k <= 10; k++) {
      const u = k / 10;
      const x = root.x + dx * u;
      const y = root.y + dy * u * u + 2 * u * (1 - u) * bow;
      const z = root.z + dz * (u * u + (1.45 + 0.18 * sat(curl)) * u * (1 - u));
      const vertex = positions.length / 3;
      for (const edge of [-1, 1]) {
        const w = edge * gauge * (1 - 0.96 * u * u);
        positions.push(x + side.x * w, y + side.y * w, z);
        uv.push(edge < 0 ? 0 : 1, u);
      }
      if (k) indices.push(vertex - 2, vertex - 1, vertex, vertex - 1, vertex + 1, vertex);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
