import {
  Bone,
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Points,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from "three";
import { describe, expect, it, vi } from "vitest";
import { GroundSnap } from "../src/grounding.js";
import { measureThreePose, posedBounds } from "../src/pose-measure.js";

const vector3Allocations = vi.hoisted(() => ({ count: 0 }));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  return {
    ...actual,
    Vector3: class CountingVector3 extends actual.Vector3 {
      constructor(...args: ConstructorParameters<typeof actual.Vector3>) {
        super(...args);
        vector3Allocations.count += 1;
      }
    },
  };
});

/** A two-bone rig; `copies` repeats its four vertices to scale the vertex count. */
function rig(copies = 1): { root: Group; mesh: SkinnedMesh; hip: Bone } {
  const repeat = (values: number[]) => Array.from({ length: copies }, () => values).flat();
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute(repeat([-0.1, 0, 0, 0.1, 0, 0, -0.1, 2, 0, 0.1, 2, 0]), 3),
  );
  geometry.setAttribute(
    "skinIndex",
    new Float32BufferAttribute(repeat([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4),
  );
  geometry.setAttribute(
    "skinWeight",
    new Float32BufferAttribute(repeat([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4),
  );

  const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
  const hip = new Bone();
  hip.name = "Hips";
  const crown = new Bone();
  crown.name = "HeadTop";
  crown.position.y = 1;
  hip.add(crown);
  mesh.add(hip);
  mesh.bind(new Skeleton([hip, crown]));

  const root = new Group();
  root.add(mesh);
  root.updateWorldMatrix(true, true);
  return { root, mesh, hip };
}

/** Counts reads of `key` made by pose-measure itself; three's own skinning reads it per vertex. */
function countMeasureReads(target: object, key: string): { reads: number } {
  // On the native host every property read crosses to the engine; `bones` wraps each bone.
  const value = (target as Record<string, unknown>)[key];
  const counter = { reads: 0 };
  Object.defineProperty(target, key, {
    get: () => {
      if (new Error().stack?.split("\n")[2]?.includes("pose-measure")) counter.reads += 1;
      return value;
    },
  });
  return counter;
}

describe("posedBounds", () => {
  it("calibrates upright static copies from shared geometry bounds without walking every vertex", () => {
    const geometry = new BoxGeometry(2, 4, 3);
    geometry.translate(0, 3, 0);
    const material = new MeshBasicMaterial();
    for (const scale of [0.5, 2, -1]) {
      const mesh = new Mesh(geometry, material);
      mesh.position.set(4, 7, -3);
      mesh.rotation.y = 0.7;
      mesh.scale.setScalar(scale);
      const vertices = vi.spyOn(mesh, "getVertexPosition");
      const bounds = posedBounds(mesh);
      expect(bounds.min[1]).toBeCloseTo(7 + (scale < 0 ? 5 : 1) * scale, 6);
      expect(vertices).not.toHaveBeenCalled();
    }
  });

  it("still measures the exact lowest vertex on a tilted static copy", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 2, 0, 0, 0, 3, 0], 3));
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    mesh.rotation.z = -Math.PI / 4;
    const vertices = vi.spyOn(mesh, "getVertexPosition");
    expect(posedBounds(mesh).min[1]).toBeCloseTo(-Math.SQRT2, 6);
    expect(vertices).not.toHaveBeenCalled();
  });

  it("tracks the posed skeleton instead of returning the bind-pose box", () => {
    const { root, mesh, hip } = rig();
    const bindCheapMin = posedBounds(root, [mesh]).min[1];
    const bindPreciseMin = measureThreePose(root, { bounds: [mesh] }).bounds?.min[1] ?? 0;

    hip.position.y = 0.5;
    root.updateWorldMatrix(true, true);
    const posed = posedBounds(root, [mesh]);
    const precise = measureThreePose(root, { bounds: [mesh] }).bounds;

    expect(precise).not.toBeNull();
    expect(Math.abs(posed.min[1] - bindCheapMin)).toBeGreaterThan(0.05);
    expect(Math.abs((precise?.min[1] ?? 0) - bindPreciseMin)).toBeGreaterThan(0.05);
    expect(Math.abs(posed.min[1] - (precise?.min[1] ?? 0))).toBeLessThanOrEqual(0.02);
  });

  it("stays within two centimetres of precise bounds across a posed animation", () => {
    const { root, mesh, hip } = rig();
    posedBounds(root, [mesh]);

    for (let frame = 0; frame < 30; frame += 1) {
      hip.position.y = Math.sin(frame / 5) * 0.5;
      root.updateWorldMatrix(true, true);
      const cheap = posedBounds(root, [mesh]);
      const precise = measureThreePose(root, { bounds: [mesh] }).bounds;
      expect(precise).not.toBeNull();
      expect(Math.abs(cheap.min[1] - (precise?.min[1] ?? 0))).toBeLessThanOrEqual(0.02);
    }
  });

  it("reads the skeleton's bones once per mesh, not once per vertex", () => {
    const { root, mesh } = rig();
    const bones = countMeasureReads(mesh.skeleton, "bones");

    posedBounds(root, [mesh]);

    expect(bones.reads).toBe(1);
  });

  it("reads world matrices a fixed number of times, whatever the vertex count", () => {
    const worldReads = (copies: number) => {
      const { root, mesh, hip } = rig(copies);
      const counters = [mesh, hip, hip.children[0] as Bone].map((object) =>
        countMeasureReads(object, "matrixWorld"),
      );
      posedBounds(root, [mesh]);
      return counters.map((counter) => counter.reads);
    };

    expect(worldReads(25)).toEqual(worldReads(1));
  });

  it("skips a vertex whose dominant bone the skeleton lacks", () => {
    const { root, mesh } = rig();
    // With every weight zero, skinning ignores the index and the dominant one names no bone.
    mesh.geometry.getAttribute("skinIndex").setX(3, 7);
    mesh.geometry.getAttribute("skinWeight").setX(3, 0);

    const bounds = posedBounds(root, [mesh]);

    expect([...bounds.min, ...bounds.max].every(Number.isFinite)).toBe(true);
  });

  it("does not reuse an explicit subset for an unscoped measurement", () => {
    const { root, mesh } = rig();
    const other = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
    other.position.x = 10;
    root.add(other);

    const subset = posedBounds(root, [mesh]);
    const all = posedBounds(root);

    expect(all).not.toBe(subset);
    expect(all.max[0]).toBeGreaterThan(9);
  });

  it("reuses its result and does not allocate a bounds object per call", () => {
    const { root, mesh } = rig();
    const first = posedBounds(root, [mesh]);
    const constructionAllocations = vector3Allocations.count;
    expect(constructionAllocations).toBeGreaterThan(0);
    let observedY = first.min[1];

    for (let index = 0; index < 1_000; index += 1) {
      const result = posedBounds(root, [mesh]);
      expect(result).toBe(first);
      observedY = result.min[1];
    }

    expect(observedY).toBe(first.min[1]);
    expect(vector3Allocations.count).toBe(constructionAllocations);
  });
});

/** Engine hooks on `root`: the build answers `biasY`, or NaN for a rig the engine cannot measure. */
function engineHooks(root: Group, biasY = 0.25) {
  const hooks = {
    __tnSphereBoundsAttach: vi.fn(),
    __tnSphereBounds: vi.fn(() => [-1, -2, -3, 4, 5, 6]),
    __tnSphereBoundsBuild: vi.fn((_meshes: unknown) => biasY),
    __tnGroundSnapApply: vi.fn(() => 0),
  };
  Object.assign(root, hooks);
  return hooks;
}

describe("posedBounds on the owned engine", () => {
  it("lets the engine build the envelope, with no call per vertex", () => {
    const { root, mesh } = rig(25);
    const hooks = engineHooks(root);
    const vertices = vi.spyOn(mesh, "getVertexPosition");

    const first = posedBounds(root, [mesh]);
    const second = posedBounds(root, [mesh]);

    expect(vertices).not.toHaveBeenCalled();
    expect(hooks.__tnSphereBoundsBuild).toHaveBeenCalledTimes(1);
    expect(hooks.__tnSphereBoundsBuild).toHaveBeenCalledWith([mesh]);
    expect(hooks.__tnSphereBoundsAttach).not.toHaveBeenCalled();
    expect(first).toEqual({ min: [-1, -1.75, -3], max: [4, 5.25, 6], size: [5, 7, 9] });
    expect(second).toBe(first);
  });

  it("shares one build with GroundSnap on the same model", () => {
    const { root } = rig();
    const hooks = engineHooks(root);
    const snap = new GroundSnap(root);
    for (let frame = 0; frame < 3; frame += 1) {
      snap.apply(root, 0, 1 / 60);
      posedBounds(root);
    }
    expect(hooks.__tnSphereBoundsBuild).toHaveBeenCalledTimes(1);
  });

  it("does not rebuild when two mesh selections of one model take turns", () => {
    const { root, mesh } = rig();
    const hooks = engineHooks(root);
    for (let frame = 0; frame < 5; frame += 1) {
      posedBounds(root);
      posedBounds(root, [mesh]);
    }
    expect(hooks.__tnSphereBoundsBuild).toHaveBeenCalledTimes(1);
    expect(posedBounds(root)).not.toBe(posedBounds(root, [mesh]));
  });

  it("keeps one result object per mesh selection, whichever side built its envelope", () => {
    const { root, mesh } = rig();
    engineHooks(root);
    const all = posedBounds(root);
    const subset = posedBounds(root, [mesh]);
    new GroundSnap(root, { meshes: [mesh] }).apply(root, 0, 1 / 60);
    expect(posedBounds(root, [mesh])).toBe(subset);
    expect(posedBounds(root)).toBe(all);
    new GroundSnap(root).apply(root, 0, 1 / 60);
    expect(posedBounds(root)).toBe(all);
  });

  it("builds in JavaScript, once, for a rig the engine refuses", () => {
    const { root, mesh } = rig();
    const hooks = engineHooks(root, Number.NaN);
    const vertices = vi.spyOn(mesh, "getVertexPosition");

    posedBounds(root, [mesh]);
    const walked = vertices.mock.calls.length;
    posedBounds(root, [mesh]);

    expect(walked).toBeGreaterThan(0);
    expect(vertices).toHaveBeenCalledTimes(walked);
    expect(hooks.__tnSphereBoundsBuild).toHaveBeenCalledTimes(1);
    expect(hooks.__tnSphereBoundsAttach).toHaveBeenCalledTimes(1);
  });

  it("hands the engine the meshes JavaScript would measure, so sibling Points stay out", () => {
    const { root, mesh } = rig();
    root.add(new Points(new BoxGeometry()));
    const hooks = engineHooks(root);
    posedBounds(root);
    expect(hooks.__tnSphereBoundsBuild).toHaveBeenCalledWith([mesh]);
    expect(() => {
      const empty = new Group();
      engineHooks(empty);
      posedBounds(empty);
    }).toThrow(/could not find any mesh geometry/u);
  });

  it("asks the engine once for a refused rig under GroundSnap, not every frame", () => {
    const { root } = rig();
    const hooks = engineHooks(root, Number.NaN);
    const snap = new GroundSnap(root);
    for (let frame = 0; frame < 5; frame += 1) snap.apply(root, 0, 1 / 60);
    expect(hooks.__tnSphereBoundsBuild).toHaveBeenCalledTimes(1);
  });

  it("does not rebuild when GroundSnap and posedBounds measure different meshes of one model", () => {
    const { root, mesh } = rig();
    const hooks = engineHooks(root);
    const snap = new GroundSnap(root);
    for (let frame = 0; frame < 5; frame += 1) {
      snap.apply(root, 0, 1 / 60);
      posedBounds(root, [mesh]);
    }
    expect(hooks.__tnSphereBoundsBuild).toHaveBeenCalledTimes(1);
  });

  it("still refuses an empty mesh list", () => {
    const { root } = rig();
    engineHooks(root);
    expect(() => posedBounds(root, [])).toThrow(/at least one Object3D/u);
  });
});

describe("the JavaScript envelope", () => {
  it("leaves out a child of a skinned mesh that the caller did not select", () => {
    const { root, mesh } = rig();
    const alone = posedBounds(root, [mesh]).min[1];
    const low = new Mesh(new BoxGeometry());
    low.position.y = -5;
    const other = rig();
    other.mesh.add(low);
    expect(posedBounds(other.root, [other.mesh]).min[1]).toBeCloseTo(alone, 9);
  });

  it("measures a bone whose vertices all sit at its head", () => {
    const { root, mesh } = rig();
    const position = mesh.geometry.getAttribute("position");
    const skinIndex = mesh.geometry.getAttribute("skinIndex");
    const heads = mesh.skeleton.bones.map((bone) => bone.getWorldPosition(new Vector3()));
    for (let i = 0; i < position.count; i += 1) {
      const head = heads[skinIndex.getX(i)] as Vector3;
      position.setXYZ(i, head.x, head.y, head.z);
      mesh.geometry.getAttribute("skinWeight").setXYZW(i, 1, 0, 0, 0);
    }
    expect(Number.isFinite(posedBounds(root).min[1])).toBe(true);
  });
});
