import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import { describe, expect, it } from "vitest";
import { GroundSnap } from "../src/index.js";

function model(): { root: Group; mesh: Mesh } {
  const root = new Group();
  const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
  mesh.position.y = 1;
  root.add(mesh);
  root.updateWorldMatrix(true, true);
  return { root, mesh };
}

describe("GroundSnap", () => {
  it("rests the lowest posed point on the surface", () => {
    const { root, mesh } = model();
    root.position.y = 0.75;
    const snap = new GroundSnap(root, { meshes: [mesh] });

    snap.apply(root, 0, 1 / 60);

    expect(snap.clearance).toBeCloseTo(0, 6);
    expect(root.position.y).toBeCloseTo(-0.5, 6);
  });

  it("keeps reporting clearance while disabled", () => {
    const { root, mesh } = model();
    root.position.y = 0.75;
    const snap = new GroundSnap(root, { enabled: false, meshes: [mesh] });

    snap.apply(root, 0, 1 / 60);

    expect(root.position.y).toBeCloseTo(0.75, 6);
    expect(snap.clearance).toBeGreaterThan(0.5);
  });

  it("does not exceed maxRate when damping", () => {
    const { root, mesh } = model();
    root.position.y = 0.75;
    const snap = new GroundSnap(root, { maxRate: 0.25, meshes: [mesh] });

    snap.apply(root, 0, 1);

    expect(root.position.y).toBeCloseTo(0.5, 6);
    expect(snap.clearance).toBeCloseTo(1, 6);
  });

  it("raises a sunken pose at once even with maxRate", () => {
    const { root, mesh } = model();
    root.position.y = -1;
    const snap = new GroundSnap(root, { maxRate: 0.25, meshes: [mesh] });

    snap.apply(root, 0, 1 / 60);

    expect(snap.clearance).toBeCloseTo(0, 6);
    expect(root.position.y).toBeCloseTo(-0.5, 6);
  });

  it("converts a world correction through a scaled and rotated parent", () => {
    const parent = new Group();
    parent.position.set(3, -2, 1);
    parent.rotation.z = Math.PI / 4;
    parent.scale.set(2, 3, 1);
    const { root, mesh } = model();
    root.position.y = 0.75;
    parent.add(root);
    parent.updateWorldMatrix(true, true);
    const snap = new GroundSnap(root, { meshes: [mesh] });

    snap.apply(root, 0, 1 / 60);

    expect(snap.clearance).toBeCloseTo(0, 6);
  });

  it("can compare the cheap envelope with a precise measurement on demand", () => {
    const { root, mesh } = model();
    const snap = new GroundSnap(root, { meshes: [mesh] });

    expect(snap.audit()).toBeCloseTo(0, 6);
  });

  it("grounds a crowd as one apply per character does, on plain three.js", () => {
    const crowd = [0.75, -1, 2].map((y) => {
      const { root, mesh } = model();
      root.position.y = y;
      return {
        snap: new GroundSnap(root, { meshes: [mesh] }),
        group: root,
        surfaceY: 0.25,
        dt: 0.1,
      };
    });

    GroundSnap.applyAll(crowd);

    for (const { snap, group } of crowd) {
      expect(snap.clearance).toBeCloseTo(0, 6);
      expect(group.position.y).toBeCloseTo(-0.25, 6);
    }
  });

  it("grounds a crowd in one engine call, and moves nobody when one request is wrong", () => {
    const calls: { groups: readonly unknown[]; values: readonly number[] }[] = [];
    const hooks = {
      __tnSphereBoundsAttach: () => {},
      __tnSphereBounds: () => [],
      __tnSphereBoundsBuild: () => 0.125,
      __tnGroundSnapApply: () => {
        throw new Error("one call per character");
      },
      __tnGroundSnapApplyAll: (
        models: readonly unknown[],
        groups: readonly unknown[],
        values: readonly number[],
      ) => {
        calls.push({ groups, values });
        return models.map((_, index) => (index === 1 ? Number.NaN : index));
      },
    };
    const crowd = [1, 2, 3].map((surfaceY) => {
      const root = Object.assign(model().root, hooks);
      return {
        snap: new GroundSnap(root, { enabled: surfaceY !== 3 }),
        group: root,
        surfaceY,
        dt: 0.5,
      };
    });

    GroundSnap.applyAll(crowd);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.groups).toEqual(crowd.map(({ group }) => group));
    expect(calls[0]?.values).toEqual([
      1, 0.5, -1, 1, 0.125, 2, 0.5, -1, 1, 0.125, 3, 0.5, -1, 0, 0.125,
    ]);
    expect(crowd.map(({ snap }) => snap.clearance)).toEqual([0, null, 2]);

    const [first] = crowd;
    if (first === undefined) throw new Error("no crowd");
    expect(() => GroundSnap.applyAll([first, { ...first, dt: -1 }])).toThrow(/dt must be finite/u);
    expect(calls).toHaveLength(1);
    GroundSnap.applyAll([]);
    expect(calls).toHaveLength(1);
  });
});
