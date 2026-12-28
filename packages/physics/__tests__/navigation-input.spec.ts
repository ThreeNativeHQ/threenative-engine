import { BoxGeometry, Mesh, MeshBasicMaterial } from "three";
import { describe, expect, it, vi } from "vitest";
import "../src/index.js";
import { NavigationRegion3D, recast } from "../src/navigation/index.js";
import { rapier } from "../src/plugin.js";

const input = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("recast-navigation/generators", async (original) => {
  const real = await original<typeof import("recast-navigation/generators")>();
  return {
    ...real,
    generateSoloNavMesh: (...args: Parameters<typeof real.generateSoloNavMesh>) => {
      input.calls.push(args);
      return real.generateSoloNavMesh(...args);
    },
  };
});

describe("NavigationRegion3D generator input", () => {
  it("hands the generator world vertices and offset indices in buffers sized once", async () => {
    const physics = rapier();
    const plugin = recast();
    const ctx = { physics: undefined } as never;
    await physics.setup?.(ctx);
    await plugin.setup?.(ctx);
    const meshes = [0, 12].map((x) => {
      const mesh = new Mesh(new BoxGeometry(10, 0.4, 10), new MeshBasicMaterial());
      mesh.position.set(x, -0.2, 0);
      return mesh;
    });
    new NavigationRegion3D({
      meshes,
      navigation: (ctx as { physics: { navigation: never } }).physics.navigation,
    });
    const [positions, indices] = input.calls[0] as [Float64Array, Uint32Array];
    expect(positions).toBeInstanceOf(Float64Array);
    expect(indices).toBeInstanceOf(Uint32Array);
    const box = meshes[1] as Mesh;
    const count = box.geometry.getAttribute("position").count;
    expect(positions).toHaveLength(count * 2 * 3);
    expect(positions[count * 3]).toBe(box.geometry.getAttribute("position").getX(0) + 12);
    expect(indices[box.geometry.index?.count ?? 0]).toBe(
      count + (box.geometry.index?.getX(0) ?? 0),
    );
    plugin.dispose?.(ctx);
    physics.dispose?.(ctx);
  });
});
