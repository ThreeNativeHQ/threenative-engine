import { BufferAttribute, BufferGeometry, Vector3 } from "three";
import { headIndex } from "../indexed.js";
import { bindSurface } from "./attachment.js";
import { random, smooth } from "./surface.js";
const segments = 6;
/**
 * Bind 1,248 tapered brow ribbons to the forehead of a welded rest mesh.
 * @requires npm i @threenative/metahuman
 * @situation keep brows attached to posed head positions without rebinding each expression
 * @example const brows = bindBrowRibbons(rest, triangles, centres, 0.027);
 */
export function bindBrowRibbons(
  rest: Float32Array,
  triangles: ArrayLike<number>,
  centres: readonly [readonly [number, number, number], readonly [number, number, number]],
  span: number,
): {
  update(posed: Float32Array): BufferGeometry;
  geometry: BufferGeometry;
} {
  if (
    span <= 0 ||
    !Number.isFinite(span) ||
    centres.some((centre) => !centre.every(Number.isFinite))
  )
    throw new RangeError("Invalid brow chart");
  const project = bindSurface(
    rest,
    triangles,
    Math.min(centres[0][1], centres[1][1]) - span * 0.3,
    Math.max(centres[0][1], centres[1][1]) + span * 0.3,
    Math.min(centres[0][2], centres[1][2]) - span * 0.55,
  );
  const bindings: ReturnType<typeof project>[] = [];
  const lift: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  centres.forEach(([cx, cy], side) => {
    const direction = side === 0 ? -1 : 1;
    const rand = random(side === 0 ? 3135 : 27752);
    for (let guide = 0; guide < 208; guide++) {
      const t = 0.012 + (0.923 * (guide + rand())) / 208;
      const inner = 1 - smooth(0.015, 0.27, t);
      const outer = smooth(0.57, 0.98, t);
      const row = ((guide * 0.618034 + 0.21 * rand()) % 1) * 2 - 1;
      const lock = Math.sin(2 * Math.PI * (t * 24 + 0.21 * Math.sin(t * 32 + direction)));
      for (let strand = 0; strand < 3; strand++) {
        const root = row + (rand() - 0.5) * 0.38;
        const reach = (0.25 - 0.12 * outer - 0.18 * inner) * (0.82 + 0.39 * rand());
        const bend = (0.04 + rand() * 0.08) * (1 - outer);
        const radius = (0.0013 + rand() * 0.0011) * span * (1 - 0.28 * outer);
        for (let k = 0; k <= segments; k++) {
          const u = k / segments;
          const across = t - 0.005 * lock + u * reach;
          const arch = 0.11 * Math.sin(Math.PI * across) - 0.11 * across * across;
          const sweep =
            (root * (1 - 0.55 * u) + Math.sin(Math.PI * u) * bend + 2 * inner * u) * 0.075;
          const x = cx + direction * span * (across - 0.5);
          const y = cy + span * (arch + sweep);
          const width = radius * (0.65 + 0.35 * smooth(0, 0.24, u)) * (1 - 0.92 * u * u);
          const vertex = bindings.length;
          for (const edge of [-1, 1]) {
            bindings.push(project(x, y + edge * width));
            lift.push(span * 0.012 * Math.sin(Math.PI * u));
            uv.push(edge < 0 ? 0 : 1, u);
          }
          if (k) index.push(vertex - 2, vertex - 1, vertex, vertex - 1, vertex + 1, vertex);
        }
      }
    }
  });
  const geometry = new BufferGeometry();
  const position = new BufferAttribute(new Float32Array(bindings.length * 3), 3);
  const offset = new BufferAttribute(new Float32Array(bindings.length * 3), 3);
  geometry.setAttribute("position", position);
  geometry.setAttribute("browOffset", offset);
  geometry.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(index);
  const point = new Vector3();
  const edge = new Vector3();
  function update(posed: Float32Array): BufferGeometry {
    if (posed.length < rest.length || !posed.subarray(0, rest.length).every(Number.isFinite))
      throw new RangeError("Invalid posed forehead");
    for (let i = 0; i < bindings.length; i += 2) {
      headIndex(bindings, i)(posed, headIndex(lift, i), point);
      headIndex(bindings, i + 1)(posed, headIndex(lift, i + 1), edge);
      position.setXYZ(i, point.x, point.y, point.z);
      position.setXYZ(i + 1, edge.x, edge.y, edge.z);
      point.sub(edge).multiplyScalar(0.5);
      offset.setXYZ(i, point.x, point.y, point.z);
      offset.setXYZ(i + 1, -point.x, -point.y, -point.z);
    }
    position.needsUpdate = offset.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
  update(rest);
  return { geometry, update };
}
