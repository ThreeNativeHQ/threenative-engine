// The skylight a crown takes from its own inside, baked as COLOR_0. A glTF renderer without screen
// or traced occlusion lights every leaf of a crown with the whole sky, so the crown reads flat.
// Vertex colour, as Arbor's kits and SeedThree's yuccas carry it: every ThreeNative runtime reads
// it, while an occlusionTexture on a second UV set is not honoured by the C++ engine's loader.
import {
  BufferAttribute,
  FrontSide,
  type Material,
  type Mesh,
  type Object3D,
  Vector3,
} from "three";

/** Cells along the crown's longest side. */
const CELLS = 24;
/**
 * Beer-Lambert extinction per unit of leaf area: 0.5 for leaves turned every way, times
 * sqrt(1 - 0.3) for the light a green leaf scatters on instead of absorbing.
 */
const EXTINCTION = 0.5 * Math.sqrt(0.7);
const DIRECTIONS = [-1, 0, 1]
  .flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => new Vector3(x, y, z))))
  .filter((d) => d.lengthSq() > 0)
  .map((d) => d.normalize());

/**
 * The leaf area per unit of triangle area: the share its picture covers (set by engineMaterials on
 * leaves, undefined on every other material), halved where both windings of a card are in the index.
 */
function coverOf(material: Material): number | undefined {
  const cover: number | undefined = material.userData.leafCover;
  return cover === undefined ? undefined : material.side === FrontSide ? cover / 2 : cover;
}

/**
 * Multiplies the ambient-visibility of each vertex into a new COLOR_0 on every mesh of `level`:
 * leaf area density in a coarse grid, marched along 26 directions, weighted by the cosine to the
 * vertex normal. The outside of a crown keeps its colour, its core darkens. `strength` 0 to 1.
 * A level without crown leaves is left alone (a Joshua tree carries its own shade).
 */
export function shadeCrown(level: Object3D, strength: number): void {
  const meshes: Mesh[] = [];
  level.traverse((node) => {
    if ((node as Mesh).isMesh) meshes.push(node as Mesh);
  });
  // Centre and leaf area of every leaf triangle.
  const leaves: number[] = [];
  const min = new Vector3(
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  );
  const max = min.clone().negate();
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (const { geometry, material } of meshes) {
    const { index } = geometry;
    const position = geometry.getAttribute("position");
    const parts = Array.isArray(material)
      ? geometry.groups.map((g) => ({
          ...g,
          cover: coverOf(material[g.materialIndex ?? 0] as Material),
        }))
      : [{ start: 0, count: index?.count ?? position.count, cover: coverOf(material) }];
    for (const { start, count, cover } of parts) {
      if (cover === undefined) continue;
      for (let i = start; i < start + count; i += 3) {
        const at = (k: number) => (index ? index.getX(i + k) : i + k);
        a.fromBufferAttribute(position, at(0));
        b.fromBufferAttribute(position, at(1));
        c.fromBufferAttribute(position, at(2));
        for (const p of [a, b, c]) {
          min.min(p);
          max.max(p);
        }
        const centre = [(a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3];
        const area = b.sub(a).cross(c.sub(a)).length() / 2;
        leaves.push(...(centre as [number, number, number]), area * cover);
      }
    }
  }
  if (leaves.length === 0) return;

  const size = max.clone().sub(min);
  const cell = Math.max(size.x, size.y, size.z) / CELLS;
  const [nx, ny, nz] = size.toArray().map((s) => Math.max(1, Math.ceil(s / cell))) as [
    number,
    number,
    number,
  ];
  const density = new Float32Array(nx * ny * nz);
  const clamp = (v: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor(v)));
  for (let i = 0; i < leaves.length; i += 4) {
    const x = clamp(((leaves[i] as number) - min.x) / cell, nx);
    const y = clamp(((leaves[i + 1] as number) - min.y) / cell, ny);
    const z = clamp(((leaves[i + 2] as number) - min.z) / cell, nz);
    density[(z * ny + y) * nx + x] =
      (density[(z * ny + y) * nx + x] as number) + (leaves[i + 3] as number) / cell ** 3;
  }

  // The light that reaches the middle of each cell from each direction: half of its own cell, then the rest.
  const light = new Float32Array(density.length * DIRECTIONS.length);
  for (let z = 0, at = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++)
        for (const d of DIRECTIONS) {
          let depth = (density[(z * ny + y) * nx + x] as number) / 2;
          for (let s = 1; ; s++) {
            const [i, j, k] = [
              Math.round(x + d.x * s),
              Math.round(y + d.y * s),
              Math.round(z + d.z * s),
            ];
            if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) break;
            depth += density[(k * ny + j) * nx + i] as number;
          }
          light[at++] = Math.exp(-EXTINCTION * depth * cell);
        }

  const normal = new Vector3();
  for (const { geometry } of meshes) {
    const position = geometry.getAttribute("position");
    const normals = geometry.getAttribute("normal");
    const colour = new Uint8Array(position.count * 4).fill(255);
    for (let v = 0; v < position.count; v++) {
      a.fromBufferAttribute(position, v).sub(min).divideScalar(cell).subScalar(0.5);
      normal.fromBufferAttribute(normals, v);
      const x = Math.min(nx - 1, Math.max(0, a.x));
      const y = Math.min(ny - 1, Math.max(0, a.y));
      const z = Math.min(nz - 1, Math.max(0, a.z));
      const [i, j, k] = [clamp(x, nx), clamp(y, ny), clamp(z, nz)];
      let sum = 0;
      let weight = 0;
      for (const [d, direction] of DIRECTIONS.entries()) {
        const facing = normal.dot(direction);
        if (facing <= 0) continue;
        weight += facing;
        for (let corner = 0; corner < 8; corner++) {
          const [p, q, r] = [corner & 1, (corner >> 1) & 1, corner >> 2];
          // At the last cell of an axis the second share is 0 and its cell does not exist.
          const share = (p ? x - i : 1 - x + i) * (q ? y - j : 1 - y + j) * (r ? z - k : 1 - z + k);
          if (share === 0) continue;
          sum +=
            facing *
            share *
            (light[(((k + r) * ny + j + q) * nx + i + p) * DIRECTIONS.length + d] as number);
        }
      }
      colour.fill(
        Math.round(255 * (1 - strength * (1 - (weight > 0 ? sum / weight : 1)))),
        v * 4,
        v * 4 + 3,
      );
    }
    geometry.setAttribute("color", new BufferAttribute(colour, 4, true));
  }
}
