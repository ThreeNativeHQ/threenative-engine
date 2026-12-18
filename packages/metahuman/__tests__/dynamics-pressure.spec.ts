import { Quaternion, Vector3 } from "three";
import { expect, it } from "vitest";
import { SoftTissue3D, bakeMotion, createDynamics, openBake } from "../src/dynamics/index.js";
const positions = new Float32Array(54412 * 3);
for (const [i, y] of [1, 0.5, 1.1].entries()) {
  positions.set(
    [0.08, y - 0.01, 0, 0.12, y - 0.01, 0, 0.08, y + 0.01, 0, 0.12, y + 0.01, 0],
    i * 12,
  );
}
const triangles = Uint32Array.of(0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7, 8, 9, 10, 10, 9, 11);
const mesh = { positions, triangles };
const frame = () => ({
  positions: positions.slice(),
  joints: Float32Array.of(0, 1, 0),
  rotations: Float32Array.of(0, 0, 0, 1),
});
const dynamics = () =>
  createDynamics(mesh, [
    { id: "waist", vertices: [0, 1, 2, 3], level: 1, halfWidth: 0.02, limit: 0.015, recovery: 100 },
    {
      id: "cuff",
      vertices: [4, 5, 6, 7],
      edges: [[4, 5, [4, 5]]],
      level: 0.5,
      halfWidth: 0.025,
      limit: 0.03,
      recovery: 100,
    },
    {
      id: "cuff2",
      vertices: [4, 5, 6, 7],
      level: 0.5,
      halfWidth: 0.02,
      limit: 0.03,
      recovery: 100,
    },
  ]);
it("indents both bands, caps stacked loads and refines only the viewport contact patches", () => {
  const sim = dynamics();
  const initial = sim.step(frame(), { loads: { waist: 0.025, cuff: 0.025, cuff2: 0.025 } }, 0);
  const high = sim.step(frame(), { loads: { waist: 1, cuff: 1, cuff2: 1 } }, 0.01);
  for (const i of [2, 14]) {
    expect(initial.positions[i] as number).toBeLessThan(0);
    expect(high.positions[i] as number).toBeLessThan(initial.positions[i] as number);
    expect(high.positions[i] as number).toBeGreaterThanOrEqual(-0.015001);
  }
  expect(high.positions.length).toBe(54412 * 3);
  expect(high.refinement?.triangles.length).toBe(4 * 16 * 3 + 6);
  expect(high.refinement?.positions.subarray(0, positions.length)).toEqual(high.positions);
  expect(high.positions.slice(24, 36)).toEqual(positions.slice(24, 36));
  expect(frame().positions).toEqual(positions);
  let previous = high.positions[2] as number;
  for (let i = 1; i <= 10; i++) {
    const next = sim.step(frame(), {}, 0.01 + i * 0.01).positions[2] as number;
    expect(next).toBeGreaterThan(previous);
    previous = next;
  }
  expect(previous / (high.positions[2] as number)).toBeCloseTo(0.01, 5);
});
it("restores both solvers around fractional source ticks and round-trips v2 refined frames", () => {
  const sim = dynamics();
  const soft = new SoftTissue3D("spine_04", positions, [
    { center: new Vector3(-0.11, 1, 0.12), vertices: [] },
    { center: new Vector3(0.11, 1, 0.12), vertices: [{ vertex: 0, u: 0, h: 0, edge: 1 }] },
  ]);
  const spin = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.025);
  const pose = (t: number) => {
    const base = frame();
    soft.apply(base.positions, spin, new Vector3(0, t * 0.15, 0), t);
    return sim.step(
      base,
      {
        loads: { waist: t === 0 ? 1 : 0 },
        grips: [
          {
            id: "pull",
            center: new Vector3(0.08, 1, 0),
            radius: 0.03,
            displacement: new Vector3(0.03 * Math.cos(t * 14), 0, 0),
          },
        ],
      },
      t,
    );
  };
  const bytes = bakeMotion(mesh, pose, {
    sourceFps: 30,
    fps: 60,
    start: 0,
    end: 0.1,
    state: [sim, soft],
  });
  const view = new DataView(bytes.buffer);
  expect(view.getUint32(0, true)).toBe(0x32444855);
  sim.restore(null);
  soft.restore(null);
  pose(0);
  const before = [sim.snapshot(), soft.snapshot()] as const;
  const fractional = pose(1 / 60);
  const padded = new Uint8Array(bytes.length + 1);
  padded.set(bytes, 1);
  const baked = openBake(padded.subarray(1), mesh, 1);
  const restored = baked.sample(1 / 60);
  expect(restored.refinement?.triangles).toEqual(fractional.refinement?.triangles);
  expect(restored.positions[2] as number).toBeCloseTo(fractional.positions[2] as number, 4);
  sim.restore(before[0]);
  soft.restore(before[1]);
  for (let i = 1; i <= 3; i++) {
    const live = pose(i / 30);
    const cached = baked.sample(i / 30);
    for (let k = 0; k < 36; k++)
      expect(
        Math.abs((cached.positions[k] as number) - (live.positions[k] as number)),
      ).toBeLessThan(0.00002);
  }
  expect(() => openBake(bytes.subarray(0, -1), mesh, 1)).toThrow();
});

it("uses viewport-only single-level detail for local contacts and gates toe relaxation by clearance", () => {
  const positions = Float32Array.of(0, 0.08, 0, 0.02, 0.08, 0, 0, 0.1, 0);
  const mesh = { positions, triangles: Uint32Array.of(0, 1, 2) };
  const frame = { positions, joints: new Float32Array(), rotations: new Float32Array() };
  const sim = createDynamics(mesh, [], 1);
  const feet = [
    { sole: [0, 1, 2], offsets: new Map([[0, new Vector3(0, -0.005, 0)]]), floor: 0.08 },
  ];
  expect(sim.step(frame, { feet }, 0).positions).toEqual(positions);
  const loads = {
    feet: [
      { ...feet[0], sole: [0, 1, 2], offsets: new Map([[0, new Vector3(0, -0.005, 0)]]), floor: 0 },
    ],
    pads: [{ center: new Vector3(0.02, 0.08, 0.005), vertices: [1] }],
    tears: [{ center: new Vector3(0, 0.1, 0), radius: 0.008, rise: 0.002 }],
  };
  const result = sim.step(frame, loads, 1 / 60);
  expect(result.positions[1]).toBeLessThan(positions[1] as number);
  expect(result.positions[5]).toBeLessThan(0);
  expect(result.positions[8]).toBeGreaterThan(0);
  expect(result.refinement?.triangles.length).toBe(12);
  const bytes = bakeMotion(mesh, (t) => sim.step(frame, loads, t), {
    start: 0,
    end: 1 / 60,
    fps: 60,
    sourceFps: 60,
    state: [sim],
  });
  expect(openBake(bytes, mesh, 0).sample(1 / 60).refinement?.triangles).toEqual(
    result.refinement?.triangles,
  );
});
