import { BoxGeometry, Mesh, MeshBasicMaterial, Scene } from "three";
import { describe, expect, it } from "vitest";
import { PoolHint } from "../src/profiling/pool-hint.js";

/** One spark per call that builds its own geometry and material: the churn the hint names. */
function sparks(scene: Scene, count: number): Mesh[] {
  const made: Mesh[] = [];
  for (let at = 0; at < count; at += 1) {
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    scene.add(mesh);
    made.push(mesh);
  }
  return made;
}

describe("PoolHint", () => {
  it("names short-lived geometry and materials once per scene, and stays quiet for reused ones", () => {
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
    // Sparks that build their geometry and material per spark, then leave: two bursts retire.
    let burst = sparks(scene, 5);
    expect(hint.check(owner, scene)).toBeUndefined();
    scene.remove(...burst);
    burst = sparks(scene, 5);
    expect(hint.check(owner, scene)).toBeUndefined();
    scene.remove(...burst);
    expect(hint.check(owner, scene)).toMatchObject({ geometries: 10, materials: 10, windows: 4 });
    // Once per scene.
    scene.remove(...sparks(scene, 20));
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

  it("stays quiet for content that arrives after the scene settled and stays", () => {
    // Telemetry, engine 0.3.42: midway-open-pacific reported 96 geometries in its first settled
    // window. A level, fleet or streamed chunk that loads late and stays is not churn: no pool helps.
    const scene = new Scene();
    const hint = new PoolHint();
    const owner = {};
    expect(hint.check(owner, scene)).toBeUndefined();
    sparks(scene, 96);
    for (let window = 0; window < 10; window += 1) expect(hint.check(owner, scene)).toBeUndefined();
  });

  it("stays quiet when one late load is swapped out once", () => {
    // One retirement window is a level change, not a stream of short-lived objects.
    const scene = new Scene();
    const hint = new PoolHint();
    const owner = {};
    expect(hint.check(owner, scene)).toBeUndefined();
    const level = sparks(scene, 40);
    expect(hint.check(owner, scene)).toBeUndefined();
    scene.remove(...level);
    for (let window = 0; window < 5; window += 1) expect(hint.check(owner, scene)).toBeUndefined();
  });

  it("does not blame the game for the engine's own AutoBatch rebuilds", () => {
    // AutoBatch merges static meshes after settle and rebuilds the merge when a source changes:
    // new geometry with the game's material, owned by the engine (Dinomon, 0.3.40: 16 geometries, 0 materials).
    const scene = new Scene();
    const material = new MeshBasicMaterial();
    const hint = new PoolHint();
    const owner = {};
    expect(hint.check(owner, scene)).toBeUndefined();
    for (let window = 0; window < 6; window += 1) {
      const merged = Array.from({ length: 8 }, () => {
        const mesh = new Mesh(new BoxGeometry(), material);
        mesh.userData.autoBatch = 4;
        return mesh;
      });
      scene.add(...merged);
      expect(hint.check(owner, scene)).toBeUndefined();
      scene.remove(...merged);
    }
  });
});
