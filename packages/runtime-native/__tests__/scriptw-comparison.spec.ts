import { expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { compareCheckpoints } from "../spikes/scriptc/comparison.mjs";

function pair() {
  const room = {
    background: "color:#95abcd",
    fog: { type: "exponential", color: "#99eeff", density: 0.05 },
    lights: [{ color: "#ffe27a", intensity: 8, type: "PointLight", visible: true }],
    materials: { MeshBasicMaterial: 1 },
    truncated: false,
    worldExtent: { min: [-2, -1, -3], max: [1, 3, 2] },
  };
  const projection = { type: "PerspectiveCamera", fov: 52, near: 0.1, far: 900 };
  const v8 = [60, 120].map((frame, i) => ({
    frame,
    tick: frame,
    state: { coins: i, stats: [true, i / 2] },
    scene: {
      ...structuredClone(room),
      objects: 9,
      camera: { ...projection, position: [0, 1, 0], forward: [0, 0, -1] },
    },
    entities: [{ id: "player", transform: { position: [i, 0, 0], rotation: [0, 0, 0, -1] } }],
  }));
  const scriptw = v8.map(({ frame, state, entities }) => ({
    frame,
    state: structuredClone(state),
    scene: "play",
    ...structuredClone(room),
    nodes: 9,
    camera: { ...projection, position: [0, 1, 0], rotation: [0, 0, 0, 1] },
    entities: {},
    poses: { player: { position: entities[0]?.transform.position, rotation: [0, 0, 0, 1] } },
  }));
  const last = scriptw.at(-1);
  if (!last) throw new Error("test pair");
  return { v8, scriptw, last };
}
it("matches opposing signs of the same quaternion and reports unmeasured fields", () => {
  const { v8, scriptw } = pair();
  const result = compareCheckpoints(v8, scriptw);
  expect(result).toMatchObject({ pass: true, changed: true, differences: [] });
  expect(result.uncompared).toContain("camera.roll");
});
it("reports every measured mismatch, including scene count and fields only one state declared", () => {
  const { v8, scriptw, last } = pair();
  last.nodes++;
  last.state.coins++;
  Object.assign(last.state, { extra: false });
  last.camera.rotation = [0, 1, 0, 0];
  last.poses.player.position = [2, 0, 0];
  expect(compareCheckpoints(v8, scriptw)).toMatchObject({
    pass: false,
    differences: expect.arrayContaining([
      expect.objectContaining({ frame: 120, path: "nodes" }),
      expect.objectContaining({ frame: 120, path: "state.coins" }),
      expect.objectContaining({ frame: 120, path: "state.extra" }),
      expect.objectContaining({ frame: 120, path: "camera.forward" }),
      expect.objectContaining({ frame: 120, path: "poses.player.position" }),
    ]),
  });
});
it("rejects invalid observations, missing checkpoints and absent poses", () => {
  const { v8, scriptw, last } = pair();
  expect(() => compareCheckpoints([], [])).toThrow(/TN_REPLAY/);
  expect(() => compareCheckpoints(v8, scriptw.slice(1))).toThrow(/TN_REPLAY/);
  expect(() => compareCheckpoints(v8, [...scriptw].reverse())).toThrow(/TN_REPLAY/);
  expect(() =>
    compareCheckpoints(
      v8,
      scriptw.map((row) => ({ ...row, poses: {} })),
    ),
  ).toThrow(/TN_REPLAY/);
  last.state.coins = Number.NaN;
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/TN_REPLAY/);
});
it("applies explicit pose tolerance without relaxing counts", () => {
  const { v8, scriptw, last } = pair();
  last.poses.player.position = [1.0001, 0, 0];
  expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
  expect(compareCheckpoints(v8, scriptw, { tolerance: 0.001 }).pass).toBe(true);
  last.state.coins += 1;
  expect(compareCheckpoints(v8, scriptw, { tolerance: 5 }).pass).toBe(false);
});
it("reports the observed room and projection fields independently", () => {
  const { v8, scriptw, last } = pair();
  last.camera.near = 0.2;
  last.camera.fov = 51;
  last.background = "none";
  const light = last.lights[0];
  if (!light) throw new Error("test light");
  light.visible = false;
  last.materials.MeshBasicMaterial++;
  Reflect.deleteProperty(last, "fog");
  last.worldExtent.min[1] = -2;
  const result = compareCheckpoints(v8, scriptw);
  expect(result.pass).toBe(false);
  expect(result.differences.map((entry: { path: string }) => entry.path).sort()).toEqual([
    "camera.fov",
    "camera.near",
    "scene.background",
    "scene.fog",
    "scene.lights.0.visible",
    "scene.materials.MeshBasicMaterial",
    "scene.worldExtent.min",
  ]);
});
it("distinguishes an empty room from a missing, invalid or capped observation", () => {
  const { v8, scriptw, last } = pair();
  for (const room of [v8[1]?.scene, last]) {
    if (!room) throw new Error("test room");
    Reflect.deleteProperty(room, "fog");
    Reflect.deleteProperty(room, "worldExtent");
    room.lights = [];
    room.truncated = true;
    room.camera.type = "OrthographicCamera";
    Reflect.deleteProperty(room.camera, "fov");
  }
  expect(compareCheckpoints(v8, scriptw).uncompared).toContain("scene.truncated");
  last.camera.far = Number.NaN;
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/camera.far/);
  last.camera.far = 900;
  Reflect.deleteProperty(last, "materials");
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/scene.materials/);
});

it("compares resolved pass names and dimensions without comparing GPU durations", async () => {
  // @ts-expect-error Native replay harness has no declarations.
  const { activePasses } = await import("../spikes/scriptc/comparison.mjs");
  const trace = (name: string, ms: number) =>
    `TN_GPU_PASSES:${JSON.stringify({ ms, passes: [{ name, width: 800, height: 600, segment: 0 }] })}`;
  expect(activePasses([trace("sky", 2), trace("sky", 3)])).toEqual(activePasses([trace("sky", 5)]));
  expect(activePasses([trace("sky", 2)])).not.toEqual(activePasses([trace("shadow", 2)]));
  expect(() => activePasses([])).toThrow("TN_REPLAY_PASSES");
  expect(() => activePasses([trace("", 2)])).toThrow("TN_REPLAY_PASSES");
});
