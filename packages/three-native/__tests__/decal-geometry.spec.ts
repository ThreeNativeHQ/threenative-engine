/**
 * The DecalGeometry port against three's own, both over the pinned three's classes: equal positions,
 * normals and uvs for indexed and non-indexed meshes, with and without normals. The engine side is
 * proved by runtime-native's player-imports test.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it, vi } from "vitest";

import { defineDecalGeometry } from "../src/addons/decal.js";

// Upstream three's own classes, untyped here: "three" maps to the engine's declarations.
// biome-ignore lint/suspicious/noExplicitAny: see above.
type Loose = any;
const fromCore = createRequire(path.join(process.cwd(), "packages/core/package.json"));
const T: Loose = await import(pathToFileURL(fromCore.resolve("three/webgpu")).href);
const upstream: Loose = await import(
  pathToFileURL(fromCore.resolve("three/addons/geometries/DecalGeometry.js")).href
);
const { DecalGeometry: Port } = defineDecalGeometry(T);

const arrays = (geometry: Loose) =>
  Object.fromEntries(
    ["position", "normal", "uv"].map((name) => [
      name,
      geometry.getAttribute(name) ? Array.from(geometry.getAttribute(name).array) : null,
    ]),
  );

const wall = (geometry: Loose) => {
  const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial());
  mesh.position.set(0.3, -0.2, 0);
  mesh.rotation.set(0.1, 0.4, 0);
  mesh.updateMatrixWorld(true);
  return mesh;
};

describe("DecalGeometry port", () => {
  const projector = [
    new T.Vector3(0.2, 0, 0.9),
    new T.Euler(0.2, -0.3, 0.1),
    new T.Vector3(1, 0.8, 1),
  ];

  it("matches three on an indexed mesh with normals", () => {
    const mesh = wall(new T.BoxGeometry(2, 2, 2, 3, 3, 3));
    const expected = arrays(new upstream.DecalGeometry(mesh, ...projector));
    expect(expected.position?.length).toBeGreaterThan(0);
    expect(arrays(new Port(mesh, ...projector))).toEqual(expected);
  });

  it("matches three on a non-indexed mesh and on one without normals", () => {
    const onPlane = [new T.Vector3(0.2, 0, 0.1), projector[1], projector[2]];
    const flat = wall(new T.PlaneGeometry(3, 3, 4, 4).toNonIndexed());
    const expected = arrays(new upstream.DecalGeometry(flat, ...onPlane));
    expect(expected.position?.length).toBeGreaterThan(0);
    expect(arrays(new Port(flat, ...onPlane))).toEqual(expected);
    const bare = wall(new T.PlaneGeometry(3, 3, 4, 4));
    bare.geometry.deleteAttribute("normal");
    const out = arrays(new Port(bare, ...onPlane));
    expect(out.normal).toBeNull();
    expect(out.position?.length).toBeGreaterThan(0);
    expect(out).toEqual(arrays(new upstream.DecalGeometry(bare, ...onPlane)));
  });

  it("matches three from every side of a mesh, on the box limits and with a scale", () => {
    const mesh = wall(new T.SphereGeometry(1, 24, 16));
    mesh.scale.set(1.5, 0.7, 1);
    mesh.updateMatrixWorld(true);
    const box = wall(new T.BoxGeometry(2, 2, 2, 4, 4, 4));
    box.position.set(0, 0, 0);
    box.rotation.set(0, 0, 0);
    box.updateMatrixWorld(true);
    let kept = 0;
    for (let i = 0; i < 40; i += 1) {
      const at = new T.Vector3(Math.sin(i * 1.7), Math.cos(i * 2.3) * 0.8, Math.sin(i * 0.9 + 1));
      const turn = new T.Euler(i * 0.37, i * 0.61, i * 0.13);
      const args = [at, turn, new T.Vector3(0.4, 0.3 + (i % 3), 0.5)];
      const expected = arrays(new upstream.DecalGeometry(mesh, ...args));
      kept += expected.position?.length ?? 0;
      expect(arrays(new Port(mesh, ...args))).toEqual(expected);
      // Whole and half units put faces exactly on the limits of the projector box.
      const snapped = [
        new T.Vector3((i % 5) / 2 - 1, (i % 3) / 2 - 0.5, 1),
        new T.Euler(),
        new T.Vector3(1, 1, i % 2 ? 1 : 2),
      ];
      expect(arrays(new Port(box, ...snapped))).toEqual(
        arrays(new upstream.DecalGeometry(box, ...snapped)),
      );
    }
    expect(kept).toBeGreaterThan(0);
  });

  it("makes no vertex for a face outside the projector box", () => {
    const mesh = wall(new T.PlaneGeometry(40, 40, 100, 100));
    const clone = vi.spyOn(T.Vector3.prototype, "clone");
    const hole = new Port(
      mesh,
      new T.Vector3(0.3, 0, 0),
      new T.Euler(0.1, 0.4, 0),
      new T.Vector3(0.3, 0.3, 0.3),
    );
    const clones = clone.mock.calls.length;
    clone.mockRestore();
    expect(arrays(hole).position?.length).toBeGreaterThan(0);
    // 20,000 faces: two clones for each of the 60,000 corners before this check.
    expect(clones).toBeLessThan(500);
  });

  it("refuses a mesh with a part of a triangle, as upstream does", () => {
    const mesh = wall(new T.PlaneGeometry(1, 1, 1, 1));
    mesh.geometry.setIndex(null);
    const args = [new T.Vector3(), new T.Euler(), new T.Vector3(1, 1, 1)];
    expect(() => new upstream.DecalGeometry(mesh, ...args)).toThrow();
    expect(() => new Port(mesh, ...args)).toThrow("whole triangles");
  });

  it("is empty when the projector misses the mesh", () => {
    const mesh = wall(new T.PlaneGeometry(1, 1));
    const miss = new Port(mesh, new T.Vector3(0, 0, 9), new T.Euler(), new T.Vector3(1, 1, 1));
    expect(arrays(miss).position).toEqual([]);
  });
});
