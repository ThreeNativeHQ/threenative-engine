// Adapted from Humanoit character-maps/index.mjs (MIT; see THIRD_PARTY_NOTICES.md).
import { normals } from "../src/dna/mesh.js";
import type { bakeRayMaps } from "./bake-ray-maps.mjs";

interface IBodySurface {
  readonly base: Float32Array;
  readonly baseIndex: Uint32Array;
  readonly quads: Uint32Array;
  readonly diagonal: Uint8Array;
}

function distance(values: Float32Array, i: number, j: number): number {
  return Math.hypot(
    (values[3 * i] as number) - (values[3 * j] as number),
    (values[3 * i + 1] as number) - (values[3 * j + 1] as number),
    (values[3 * i + 2] as number) - (values[3 * j + 2] as number),
  );
}

function triangulate(mesh: IBodySurface, skin: boolean): Uint32Array {
  const { base, baseIndex, quads, diagonal } = mesh;
  const triangles = new Uint32Array((quads.length / 4) * 6);
  for (let i = 0, j = 0; i < quads.length; i += 4, j += 6) {
    const a = baseIndex[quads[i] as number] as number;
    const b = baseIndex[quads[i + 1] as number] as number;
    const c = baseIndex[quads[i + 2] as number] as number;
    const d = baseIndex[quads[i + 3] as number] as number;
    // The reference AO mesh uses the shortest diagonal; the skin mesh uses the quality split.
    const flip = skin ? diagonal[i / 4] === 1 : distance(base, a, c) > distance(base, b, d);
    triangles.set([a, b, flip ? d : c, flip ? b : a, c, d], j);
  }
  return triangles;
}

function curvature(positions: Float32Array, normal: Float32Array, triangles: Uint32Array) {
  const neighbors = Array.from({ length: positions.length / 3 }, () => new Set<number>());
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] as number;
    const b = triangles[i + 1] as number;
    const c = triangles[i + 2] as number;
    neighbors[a]?.add(b).add(c);
    neighbors[b]?.add(a).add(c);
    neighbors[c]?.add(a).add(b);
  }
  let values = Float32Array.from(neighbors, (ring, i) => {
    let change = 0;
    let length = 0;
    for (const j of ring) {
      change += distance(normal, i, j);
      length += distance(positions, i, j);
    }
    return Math.min(1, change / Math.max(0.00001, 500 * length));
  });
  for (let k = 0; k < 2; k++) {
    values = values.map((v, i) => {
      const ring = neighbors[i] as Set<number>;
      let sum = 0;
      for (const j of ring) sum += values[j] as number;
      return (sum + 2 * v) / (2 + ring.size);
    });
  }
  return values;
}

export async function bakeBodyMaps(surface: IBodySurface, bake: typeof bakeRayMaps) {
  const positions = Float32Array.from(surface.base, (value) => value * 0.01);
  const aoTriangles = triangulate(surface, false);
  const skinTriangles = triangulate(surface, true);
  const skinNormals = normals(positions, skinTriangles);
  const { ao } = await bake({
    positions,
    normals: normals(positions, aoTriangles),
    triangles: aoTriangles,
  });
  const { skin } = await bake({ positions, normals: skinNormals, triangles: skinTriangles });
  for (const [i, value] of curvature(positions, skinNormals, skinTriangles).entries()) {
    skin[2 * i] = Math.round(255 * value);
  }
  return { ao, skin };
}
