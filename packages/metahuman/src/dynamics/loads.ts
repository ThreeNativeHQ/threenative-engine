import { type IMeshTopology, smooth } from "../dna/mesh.js";
type Edge = readonly [a: number, b: number, seeds: readonly number[]];
export interface IElasticBand {
  readonly id: string;
  readonly vertices: readonly number[];
  readonly level: number;
  readonly halfWidth: number;
  readonly limit: number;
  readonly recovery: number;
  readonly spread?: number;
  readonly bulge?: number;
  readonly edges?: readonly Edge[];
}
export function checkVertex(i: number, count: number) {
  if (!Number.isInteger(i) || i < 0 || i >= count) throw new RangeError("Invalid contact vertex");
}
function bindEdges(
  rest: Float32Array,
  adjacency: IMeshTopology,
  band: IElasticBand,
  radius: number,
) {
  const distance = new Float32Array(rest.length / 3).fill(Number.POSITIVE_INFINITY);
  const allowed = new Set(band.vertices);
  const { offsets, neighbors } = adjacency;
  for (const [a, b, seeds] of band.edges ?? []) {
    for (const i of [a, b, ...seeds]) checkVertex(i, distance.length);
    const start = 3 * a;
    const dx = (rest[3 * b] as number) - (rest[start] as number);
    const dy = (rest[3 * b + 1] as number) - (rest[start + 1] as number);
    const dz = (rest[3 * b + 2] as number) - (rest[start + 2] as number);
    const length = dx * dx + dy * dy + dz * dz;
    const seen = new Set<number>();
    const stack = [...seeds];
    while (stack.length) {
      const i = stack.pop() as number;
      if (seen.has(i) || !allowed.has(i)) continue;
      seen.add(i);
      const x = (rest[3 * i] as number) - (rest[start] as number);
      const y = (rest[3 * i + 1] as number) - (rest[start + 1] as number);
      const z = (rest[3 * i + 2] as number) - (rest[start + 2] as number);
      const t = length ? Math.min(1, Math.max(0, (x * dx + y * dy + z * dz) / length)) : 0;
      const d = Math.hypot(x - t * dx, y - t * dy, z - t * dz);
      if (d > radius + 0.024) continue;
      distance[i] = Math.min(distance[i] as number, d);
      for (let j = offsets[i] as number; j < (offsets[i + 1] as number); j++)
        stack.push(neighbors[j] as number);
    }
  }
  return distance;
}
export function createLoadFields(
  rest: Float32Array,
  adjacency: IMeshTopology,
  bands: readonly IElasticBand[],
) {
  const ids = new Set<string>();
  return bands.map((band) => {
    const { level, halfWidth, limit, recovery, spread = 0, bulge = 0 } = band;
    if (
      !band.id ||
      ids.has(band.id) ||
      ![level, halfWidth, limit, recovery, spread, bulge].every(Number.isFinite) ||
      halfWidth <= 0 ||
      Math.min(limit, recovery, spread, bulge) < 0
    )
      throw new RangeError("Invalid elastic band");
    ids.add(band.id);
    const shoulder = Math.min(0.022, Math.max(0.005, halfWidth * 0.85));
    const radius = spread ? halfWidth + 3 * spread : halfWidth + 2 * shoulder;
    const edge = Math.min(halfWidth * 0.7, shoulder);
    const distances = band.edges && bindEdges(rest, adjacency, band, radius);
    const vertices = [...new Set(band.vertices)];
    const points = vertices.flatMap((vertex) => {
      checkVertex(vertex, rest.length / 3);
      const d = distances
        ? (distances[vertex] as number)
        : Math.abs((rest[3 * vertex + 1] as number) - level);
      if (d >= radius + 0.024) return [];
      return [{ vertex, d }];
    });
    function deformation(d: number) {
      if (d >= radius) return 0;
      if (spread) {
        const u = Math.max(0, d - halfWidth * 0.6) / spread;
        const roll = smooth(0, 1.85, u) * (1 - smooth(1.85, 3, u));
        return Math.exp(-u * u) * (1 - smooth(2, 3, u)) - 0.0038 * bulge * roll;
      }
      const bed = 1 - smooth(halfWidth - edge, halfWidth + edge * 0.7, d);
      const roll =
        smooth(halfWidth, halfWidth + shoulder, d) * (1 - smooth(halfWidth + shoulder, radius, d));
      return bed - 0.0045 * bulge * roll;
    }
    return { ...band, points, radius, deformation, distances };
  });
}
