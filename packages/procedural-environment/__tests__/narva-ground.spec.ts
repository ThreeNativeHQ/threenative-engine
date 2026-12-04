import { describe, expect, it, vi } from "vitest";
import { NarvaMesh } from "../src/narva-kit.js";
import { river, yard } from "../src/narva-streets.js";

const dimensions = { width: 40, depth: 40, height: 4, floors: 1 };

function separated(a: import("three").BufferGeometry, b: import("three").BufferGeometry) {
  const vertices = (geometry: import("three").BufferGeometry) => {
    const p = geometry.getAttribute("position");
    return Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getZ(i)] as const);
  };
  const first = vertices(a);
  const second = vertices(b);
  // Every boundary edge is present among these pairs. Extra axes cannot falsely separate
  // intersecting polygons, and avoid assuming an ordering in the exported triangle soup.
  for (const polygon of [first, second]) {
    for (const [i, p] of polygon.entries()) {
      for (const q of polygon.slice(i + 1)) {
        const nx = p[1] - q[1];
        const nz = q[0] - p[0];
        if (Math.hypot(nx, nz) < 0.0001) continue;
        const project = (points: typeof first) => points.map(([x, z]) => x * nx + z * nz);
        const ap = project(first);
        const bp = project(second);
        if (Math.max(...ap) < Math.min(...bp) || Math.max(...bp) < Math.min(...ap)) return true;
      }
    }
  }
  return false;
}

describe("Narva seasonal ground", () => {
  it.each([1, 7])("breaks both shoreline bands with long open stretches at seed %i", (seed) => {
    for (const width of [40, 80]) {
      const kit = new NarvaMesh(seed, "winter");
      const add = vi.spyOn(kit, "add");
      river(kit, { ...dimensions, width });
      const bounds = add.mock.calls
        .filter(([slot]) => slot === "ice")
        .map(([, geometry]) => {
          geometry.computeBoundingBox();
          if (!geometry.boundingBox) throw new Error("Missing ice bounds");
          return geometry.boundingBox;
        });
      const areas: number[] = [];
      for (const side of [-1, 1]) {
        const bank = bounds.filter((box) => (box.min.x + box.max.x) * side > 0);
        const intervals = bank
          .map((box) => [box.min.z, box.max.z] as const)
          .sort((a, b) => a[0] - b[0]);
        let end = -20;
        let gap = 0;
        for (const [start, stop] of intervals) {
          gap = Math.max(gap, start - end);
          end = Math.max(end, stop);
        }
        gap = Math.max(gap, 20 - end);
        expect(gap).toBeGreaterThan(7);
        areas.push(
          bank.reduce((sum, box) => sum + (box.max.x - box.min.x) * (box.max.z - box.min.z), 0),
        );
      }
      expect(Math.max(...areas) / Math.min(...areas)).toBeGreaterThan(1.4);
      expect(
        bounds.some((box) => width / 2 - Math.max(Math.abs(box.min.x), Math.abs(box.max.x)) > 6),
      ).toBe(true);
    }
  });

  it("keeps snow on the perimeter with a clear central play and walking area", () => {
    const kit = new NarvaMesh(31, "winter");
    const add = vi.spyOn(kit, "add");
    yard(kit, dimensions, "courtyard-winter", "intact");
    const snow = add.mock.calls.filter(([slot]) => slot === "snow");
    expect(snow.length).toBeGreaterThan(0);
    for (const [, geometry] of snow) {
      const position = geometry.getAttribute("position");
      expect(position.count).toBeGreaterThan(24);
      for (let i = 0; i < position.count; i++) {
        expect(Math.max(Math.abs(position.getX(i)), Math.abs(position.getZ(i)))).toBeGreaterThan(
          10,
        );
        expect(Math.abs(position.getX(i))).toBeLessThanOrEqual(20);
        expect(Math.abs(position.getZ(i))).toBeLessThanOrEqual(20);
      }
    }
  });

  it("gives spring thaw wet depressions while preserving tile boundaries", () => {
    const kit = new NarvaMesh(9, "thaw");
    const add = vi.spyOn(kit, "add");
    const anchor = vi.spyOn(kit, "anchor");
    yard(kit, dimensions, "ground-tile", "intact");
    expect(add.mock.calls.some(([slot]) => slot === "water")).toBe(true);
    expect(anchor).toHaveBeenCalledWith("ground-north", [0, 0, 20]);
    const soil = add.mock.calls.find(([slot]) => slot === "ground")?.[1];
    if (!soil) throw new Error("Missing soil surface");
    const position = soil.getAttribute("position");
    const top = Array.from({ length: position.count }, (_, i) => position.getY(i)).filter(
      (y) => y > -0.1,
    );
    expect(new Set(top.map((y) => y.toFixed(4))).size).toBeGreaterThan(8);
  });

  it("keeps shoreline ice out of the open river channel", () => {
    const kit = new NarvaMesh(2, "winter");
    const add = vi.spyOn(kit, "add");
    river(kit, dimensions);
    const ice = add.mock.calls.filter(([slot]) => slot === "ice");
    expect(ice.length).toBeGreaterThan(20);
    const extents = ice.map(([, geometry]) => {
      geometry.computeBoundingBox();
      if (!geometry.boundingBox) throw new Error("Missing ice bounds");
      return geometry.boundingBox;
    });
    const shoreOffsets = new Set(extents.map((box) => ((box.min.x + box.max.x) / 2).toFixed(1)));
    expect(shoreOffsets.size).toBeGreaterThan(20);
    const areas = extents.map((box) => (box.max.x - box.min.x) * (box.max.z - box.min.z));
    expect(Math.max(...areas) / Math.min(...areas)).toBeGreaterThan(8);
    for (const [i, box] of extents.entries()) {
      for (const [j, other] of extents.entries()) {
        if (j <= i || !box.intersectsBox(other)) continue;
        const first = ice[i]?.[1];
        const second = ice[j]?.[1];
        if (!first || !second) throw new Error("Missing ice geometry");
        expect(separated(first, second)).toBe(true);
      }
    }
    for (const [, geometry] of ice) {
      const p = geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        expect(Math.abs(p.getX(i))).toBeGreaterThan(10);
        expect(Math.abs(p.getX(i))).toBeLessThanOrEqual(20);
        expect(Math.abs(p.getZ(i))).toBeLessThanOrEqual(20);
      }
    }
  });
  it("exports mapped granular snow and a separate smoother ice material", async () => {
    const snowKit = new NarvaMesh(31, "winter");
    yard(snowKit, dimensions, "courtyard-winter", "intact");
    const snowy = await snowKit.finish("snow-proof", true, "#ffffff");
    const snow = snowy.children.find((child) => child.name === "snow") as import("three").Mesh;
    const snowMaterial = snow.material as import("three").MeshStandardMaterial;
    expect(snowMaterial.map).toBeTruthy();
    expect(snowMaterial.normalMap).toBeTruthy();
    expect(snowMaterial.roughnessMap).toBeTruthy();
    const colors = snow.geometry.getAttribute("color");
    expect(
      Array.from({ length: colors.count }, (_, i) => colors.getX(i) - colors.getZ(i)).some(
        (difference) => difference > 0.04,
      ),
    ).toBe(true);
    const iceKit = new NarvaMesh(2, "winter");
    river(iceKit, dimensions);
    const frozen = await iceKit.finish("ice-proof", true, "#ffffff");
    const ice = frozen.children.find((child) => child.name === "ice") as import("three").Mesh;
    expect(ice).toBeTruthy();
    const iceMaterial = ice.material as import("three").MeshStandardMaterial;
    expect(iceMaterial.roughness).toBeLessThan(snowMaterial.roughness);
    expect(iceMaterial.color.b).toBeGreaterThan(iceMaterial.color.r);
    expect(iceMaterial.map?.name).toBe("Ice003-diff");
    const edge = frozen.children.find((child) => child.name === "ice-edge") as import("three").Mesh;
    expect(edge).toBeTruthy();
    const edgeMaterial = edge.material as import("three").MeshStandardMaterial;
    expect(edgeMaterial.map).toBeNull();
    expect(edgeMaterial.roughness).toBeLessThan(iceMaterial.roughness);
  });

  it("keeps ice top normals and planar UVs continuous across triangle joins", () => {
    const kit = new NarvaMesh(1, "winter");
    const add = vi.spyOn(kit, "add");
    river(kit, dimensions);
    for (const [slot, geometry] of add.mock.calls) {
      if (slot !== "ice") continue;
      const p = geometry.getAttribute("position");
      const n = geometry.getAttribute("normal");
      const uv = geometry.getAttribute("uv");
      const seen = new Map<string, number[]>();
      const uOffset = uv.getX(0) - p.getX(0) / 3.7;
      const vOffset = uv.getY(0) - p.getZ(0) / 3.7;
      for (let i = 0; i < p.count; i++) {
        const key = `${p.getX(i)},${p.getY(i)},${p.getZ(i)}`;
        const normal = [n.getX(i), n.getY(i), n.getZ(i)];
        const prior = seen.get(key);
        if (prior) normal.forEach((value, axis) => expect(value).toBeCloseTo(prior[axis] ?? 0, 5));
        seen.set(key, normal);
        expect(uv.getX(i) - p.getX(i) / 3.7).toBeCloseTo(uOffset, 5);
        expect(uv.getY(i) - p.getZ(i) / 3.7).toBeCloseTo(vOffset, 5);
      }
    }
  });

  it("tints shallow thaw water with exposed soil instead of an opaque blue disk", () => {
    const kit = new NarvaMesh(1, "thaw");
    const add = vi.spyOn(kit, "add");
    yard(kit, dimensions, "courtyard-thaw", "intact");
    const puddles = add.mock.calls.filter(([slot]) => slot === "water");
    expect(puddles.length).toBeGreaterThan(0);
    for (const [, geometry] of puddles) {
      const c = geometry.getAttribute("color");
      expect(c.getX(0) / c.getZ(0)).toBeGreaterThan(1.5);
    }
  });
});
