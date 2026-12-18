import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { normals } from "../src/dna/mesh.js";
import {
  buildDorsalVeins,
  createExtremityViewport,
  createNailPlate,
  dorsalFootRelief,
  lateralFootRelief,
  nailPadContact,
  nailSkinOverlaps,
  packExtremityAttributes,
  toeOcclusion,
} from "../src/extremities/index.js";

function bed(width: number, length: number, flex: number) {
  const indices: number[] = [];
  const p: number[] = [];
  const direction = new Vector3(0, Math.sin(flex), Math.cos(flex));
  const dorsal = new Vector3(0, Math.cos(flex), -Math.sin(flex));
  for (let y = 0; y <= 24; y++)
    for (let x = 0; x <= 16; x++) {
      const u = x / 8 - 1;
      const v = y / 24;
      const vertex = direction
        .clone()
        .multiplyScalar(length * v)
        .addScaledVector(dorsal, -0.00045 * u * u - 0.0002 * (2 * v - 1) ** 2);
      p.push(u * width, vertex.y, vertex.z);
      if (x < 16 && y < 24) {
        const a = y * 17 + x;
        indices.push(a, a + 17, a + 1, a + 1, a + 17, a + 18);
      }
    }
  return {
    positions: Float32Array.from(p),
    triangles: Uint32Array.from(indices),
    origin: direction.clone().multiplyScalar(length * 0.53),
    forward: direction,
    dorsal,
  };
}

describe("posed extremity details", () => {
  it("builds closed 64/56-segment nail plates within a tenth of a millimetre of the posed bed", () => {
    for (const id of ["index", "bigtoe", "littletoe"] as const)
      for (const flex of [0, 0.7, -1.1]) {
        const skin = bed(id === "bigtoe" ? 0.006 : 0.003, flex === 0.7 ? 0.014 : 0.011, flex);
        const nail = createNailPlate(skin, {
          id,
          halfWidth: id === "bigtoe" ? 0.0048 : 0.0023,
          halfLength: 0.004,
        });
        expect(nail.segments).toBe(id === "index" ? 64 : 56);
        expect(nail.maxBedClearance).toBeLessThanOrEqual(0.0001);
        expect(nailSkinOverlaps(nail, skin)).toBe(false);
        expect(
          nailSkinOverlaps(
            {
              ...nail,
              positions: nail.positions.map((p, i) => p - 0.0002 * skin.dorsal.getComponent(i % 3)),
            },
            skin,
          ),
        ).toBe(true);
        const edges = new Map<string, number>();
        for (let f = 0; f < nail.triangles.length; f += 3)
          for (let k = 0; k < 3; k++) {
            const edge = [nail.triangles[f + k], nail.triangles[f + ((k + 1) % 3)]]
              .sort()
              .join("/");
            edges.set(edge, (edges.get(edge) ?? 0) + 1);
          }
        expect([...edges.values()].every((count) => count === 2)).toBe(true);
      }
  });

  it("refines display buffers without rewriting any base vertex or triangle", () => {
    for (const count of [54_412, 73_639]) {
      const positions = new Float32Array(count * 3);
      positions.set([0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1]);
      const triangles = Uint32Array.of(0, 2, 1, 1, 2, 3);
      const original = positions.slice();
      const { display: mesh } = createExtremityViewport({ positions, triangles }, [0], [1]);
      expect(mesh.positions.length).toBeGreaterThan(positions.length);
      expect(mesh.triangles.length).toBeGreaterThan(triangles.length);
      expect(mesh.positions.buffer).not.toBe(positions.buffer);
      expect(positions).toEqual(original);
      expect([...triangles]).toEqual([0, 2, 1, 1, 2, 3]);
    }
  });

  it("confines the nail pad contact field to the cuticle and sidewall", () => {
    const shade = nailPadContact(
      Float32Array.of(0, 0, 0, 0.02, 0, 0),
      Float32Array.of(0, 0, 0.0001),
      Float32Array.of(0, 0),
    );
    expect(shade[0]).toBeGreaterThan(0.5);
    expect(shade[1]).toBe(0);
  });

  it("keeps disjoint vertex channels and exchanges opposing disk occlusion symmetrically", () => {
    const foot = buildDorsalVeins("foot");
    expect(foot).toHaveLength(29);
    expect(foot.every((path) => path.spans.flat(2).every(Number.isFinite))).toBe(true);
    expect(dorsalFootRelief(149, 53, 102)).toBeGreaterThan(0.001);
    expect(lateralFootRelief(182, 25, 38).metreOffset).not.toBe(0);
    expect(buildDorsalVeins("hand")).toHaveLength(6);
    const coordinates = Float32Array.of(0.5, 0.8, 0, 0.17, 0.04, 0.1, 0, 0.9, 0);
    const packed = packExtremityAttributes(
      coordinates,
      { field: Float32Array.of(1, 2, 3) },
      { field: Float32Array.of(4, 5, 6) },
    );
    expect([...packed.field]).toEqual([1, 5, 6]);
    const positions = Float32Array.of(
      0,
      0,
      0,
      0,
      0.001,
      0,
      0,
      0,
      0.001,
      0.001,
      0,
      0,
      0.001,
      0.001,
      0,
      0.001,
      0,
      0.001,
    );
    const triangles = Uint32Array.of(0, 1, 2, 3, 5, 4);
    const shadow = toeOcclusion(
      { positions, triangles },
      normals(positions, triangles),
      Uint32Array.of(0, 1, 2, 3, 4, 5),
    );
    expect(shadow[0]).toBeGreaterThan(0);
    expect(shadow[3]).toBeCloseTo(shadow[0] as number, 7);
  });
});
