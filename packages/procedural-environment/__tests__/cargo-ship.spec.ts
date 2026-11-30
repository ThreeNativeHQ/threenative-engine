import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bakeCargoShip, environmentElements } from "../src/index.js";

async function glb(file: string) {
  const bytes = await readFile(file);
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()) as {
    nodes: { name: string; matrix?: number[] }[];
    meshes: unknown[];
    images: { mimeType: string }[];
    materials: { name: string; pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  };
}

describe("Cargo Ship Kit", () => {
  it("exports independently adjustable catwalks at a shared seam and preserves geometry under a finish override", async () => {
    const out = await makeTempDir("tn-cargo-catwalk-");
    const module = "cargo-ship-catwalk";
    const [stock] = await bakeCargoShip({ module, out });
    const [long] = await bakeCargoShip({ module, out, length: 14 });
    const [painted] = await bakeCargoShip({
      module,
      out,
      length: 14,
      materials: { safety: { color: "#ff0000", metalness: 0.6 } },
    });
    if (!stock || !long || !painted) throw new Error("Missing catwalk bake");
    const [standard, extended, variant] = await Promise.all([
      glb(stock.path),
      glb(long.path),
      glb(painted.path),
    ]);
    const snap = (doc: typeof standard, end: string) =>
      doc.nodes.find(({ name }) => name === `snap-${end}`);
    expect(snap(standard, "front")?.matrix?.slice(12, 15)).toEqual([0, 0, 5]);
    expect(snap(extended, "back")?.matrix?.slice(12, 15)).toEqual([0, 0, -7]);
    expect(snap(extended, "back")?.matrix?.[10]).toBeCloseTo(-1);
    expect(snap(extended, "front")?.matrix?.slice(12, 15)).toEqual([0, 0, 7]);
    expect(variant.nodes).toEqual(extended.nodes);
    expect(variant.meshes).toEqual(extended.meshes);
    expect(painted.bounds).toEqual(long.bounds);
    expect(painted.triangles).toBe(long.triangles);
    expect(long.path).not.toBe(stock.path);
    expect(painted.path).not.toBe(long.path);
    expect(
      variant.materials.find(({ name }) => name === "safety")?.pbrMetallicRoughness
        ?.baseColorFactor,
    ).toEqual([1, 0, 0, 1]);
    expect(variant.images.every(({ mimeType }) => mimeType === "image/webp")).toBe(true);
    expect(variant.images).toHaveLength(2);
    await expect(bakeCargoShip({ module, out, length: 1 })).rejects.toThrow("between 4 and 16");
  });

  it("exports the assembled ship and its key standalone modules with named anchors", async () => {
    const names = environmentElements({ kind: "cargo-ship" }).map(({ id }) => id);
    for (const id of [
      "scene",
      "hull",
      "foredeck",
      "crane",
      "bridge",
      "hold",
      "corridor",
      "catwalk",
      "container",
    ])
      expect(names).toContain(`cargo-ship-${id}`);
    const out = await makeTempDir("tn-cargo-scene-");
    const [scene] = await bakeCargoShip({ module: "cargo-ship-scene", out });
    if (!scene) throw new Error("Missing assembled cargo ship");
    const doc = await glb(scene.path);
    const nodes = new Set(doc.nodes.map(({ name }) => name.replace(/_\d+$/u, "")));
    for (const node of [
      "waterline-origin",
      "conning-position",
      "foredeck-mount",
      "crane-boom-pivot",
      "load-hook",
      "upper-landing",
      "hold-side-opening",
      "engine-room-corridor",
    ])
      expect(nodes.has(node)).toBe(true);
    expect(scene.bounds.min[1]).toBeLessThan(0);
    expect(scene.bounds.max[1]).toBeGreaterThan(25);
  });
});
