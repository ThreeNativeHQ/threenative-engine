import { Quaternion, Vector3 } from "three";
import { expect, it } from "vitest";
import { SoftTissue3D } from "../src/dynamics/soft-tissue.js";
import { shapeTorso } from "../src/dynamics/torso.js";

it.each(["spine_04", "pelvis"] as const)(
  "conserves bilateral cage volume and restores %s",
  (joint) => {
    const skin = Float32Array.of(-0.11, 1, 0.12, 0.11, 1, 0.12);
    const sim = new SoftTissue3D(joint, skin, [
      { center: new Vector3(-0.11, 1, 0.12), vertices: [{ vertex: 0, u: 0, h: 0, edge: 1 }] },
      { center: new Vector3(0.11, 1, 0.12), vertices: [{ vertex: 1, u: 0, h: 0, edge: 1 }] },
    ]);
    const pose = (tick: number, target: Float32Array) => {
      const t = tick / 60;
      const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.45 * Math.sin(6 * t));
      sim.apply(target, q, new Vector3(0, 0.19 * Math.abs(Math.sin(8 * t)), 0), t);
      for (const s of sim.stats()) {
        expect(s.elements).toBe(48);
        expect(Math.abs(1 - s.volumeRatio)).toBeLessThanOrEqual(0.02);
        expect(s.minJ).toBeGreaterThan(0);
        expect(s.midlineGap).toBeGreaterThanOrEqual(0);
      }
    };
    let changed = false;
    for (let i = 0; i <= 180; i++) {
      const target = skin.slice();
      pose(i, target);
      changed ||= target.some((value, j) => value !== skin[j]);
    }
    expect(changed).toBe(true);
    const snapshot = sim.snapshot();
    const a = skin.slice();
    pose(181, a);
    const after = sim.snapshot();
    sim.restore(snapshot);
    const b = skin.slice();
    pose(181, b);
    expect(b).toEqual(a);
    expect(sim.snapshot()).toEqual(after);
  },
);

it("settles the fitted body and follows the named joint around its bind pivot", () => {
  const positions = Float32Array.of(0.11, 1, 0.12);
  const frame = {
    positions,
    joints: Float32Array.of(0, 1, 0, 0, 0.8, 0),
    rotations: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1),
  };
  const torso = shapeTorso(frame, ["spine_04", "pelvis"], {
    breasts: [
      { center: new Vector3(-0.11, 1, 0.12), vertices: [] },
      { center: new Vector3(0.11, 1, 0.12), vertices: [{ vertex: 0, u: 0, h: 0, edge: 1 }] },
    ],
  });
  expect(torso.positions[1]).toBeLessThan(positions[1] as number);
  expect(torso.poseTorso({ ...frame, positions: torso.positions }, 0).positions).toEqual(
    torso.positions,
  );
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.3);
  const rotated = {
    ...frame,
    positions: torso.positions.slice(),
    rotations: frame.rotations.slice(),
  };
  rotation.toArray(rotated.rotations);
  expect(torso.poseTorso(rotated, 1 / 60).positions).not.toEqual(rotated.positions);
  expect(frame.positions).toEqual(Float32Array.of(0.11, 1, 0.12));
});
