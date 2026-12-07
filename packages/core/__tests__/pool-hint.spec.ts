import { BoxGeometry, Mesh, MeshBasicMaterial, Scene } from "three";
import { describe, expect, it } from "vitest";
import { PoolHint } from "../src/profiling/pool-hint.js";

describe("PoolHint", () => {
  it("names mid-game geometry creation once per scene, and stays quiet for reused geometry", () => {
    const scene = new Scene();
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    for (let at = 0; at < 50; at += 1) scene.add(new Mesh(new BoxGeometry(), material));
    const hint = new PoolHint();
    const owner = {};
    // The settled scene is the baseline, however much it holds.
    expect(hint.check(owner, scene)).toBeUndefined();
    // Pooled sparks: new meshes, shared geometry and material. Not a creation.
    for (let at = 0; at < 100; at += 1) scene.add(new Mesh(geometry, material));
    expect(hint.check(owner, scene)).toBeUndefined();
    // A burst that builds its geometry and material per spark.
    for (let at = 0; at < 10; at += 1)
      scene.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    expect(hint.check(owner, scene)).toMatchObject({ geometries: 11, materials: 10, windows: 2 });
    // Once per scene.
    for (let at = 0; at < 20; at += 1) scene.add(new Mesh(new BoxGeometry(), material));
    expect(hint.check(owner, scene)).toBeUndefined();
    // A mesh with an empty geometry or material slot is skipped, never thrown on.
    const empty = new Mesh();
    (empty as unknown as { geometry: null }).geometry = null;
    (empty as unknown as { material: null[] }).material = [null];
    scene.add(empty);
    expect(() => hint.check(owner, scene)).not.toThrow();
    // A new scene starts a new baseline.
    expect(hint.check({}, scene)).toBeUndefined();
  });
});
