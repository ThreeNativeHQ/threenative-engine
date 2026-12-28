import { readFileSync } from "node:fs";
import * as RAPIER from "@dimforge/rapier3d-compat";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../src/native.js";
import type { INativePhysicsHost } from "../src/native/host.js";
import { createWasmPhysicsHost } from "../src/native/wasm-host.js";
import {
  type IPhysicsBodyCreateOptions,
  type IPhysicsRuntimeSimulation,
  PHYSICS_TRANSFORM_STRIDE,
  createWebPhysicsSimulation,
  physicsSimulationBackend,
} from "../src/simulation.js";

// PRD-899: the crate's standalone Wasm module drives the shared native backend on web.
const fixtures = new URL("./fixtures/", import.meta.url);
const scenario = JSON.parse(
  readFileSync(new URL("physics-parity.scenario.json", fixtures), "utf8"),
) as {
  gravity: [number, number, number];
  deltaTime: number;
  steps: number;
  removeAtStep: number;
  removeBodyId: number;
  teleportAtStep: number;
  teleportBodyId: number;
  teleportPosition: [number, number, number];
  bodies: {
    id: number;
    type: IPhysicsBodyCreateOptions["type"];
    shape: "box" | "capsule" | "sphere";
    shapeSize: [number, number, number];
    position: [number, number, number];
    mass: number;
    collisionLayer: number;
    collisionMask: number;
    sensor: boolean;
  }[];
  character: {
    bodyId: number;
    offset: number;
    maxSlopeClimbAngle: number;
    autostep: [number, number, number];
    snapToGround: number;
    oneWayLayers: number;
  };
  motions: { bodyId: number; startStep: number; endStep: number; delta: number[] }[];
  checkpoints: number[];
};
const table = JSON.parse(
  readFileSync(new URL("physics-parity.native-transforms.json", fixtures), "utf8"),
) as {
  rapierVersion: string;
  tolerance: number;
  checkpoints: { step: number; transforms: number[][] }[];
};

const calls = new Map<string, number>();
let memory: WebAssembly.Memory;
let host: INativePhysicsHost;

beforeAll(async () => {
  const bytes = readFileSync(new URL("../wasm/threenative_native_physics.wasm", import.meta.url));
  const { instance } = await WebAssembly.instantiate(bytes, {});
  memory = instance.exports.memory as WebAssembly.Memory;
  // Count every export call (over a copy: the exports object is frozen).
  const counted = new Proxy(
    { ...instance.exports },
    {
      get(target, name: string) {
        const value = target[name];
        if (typeof value !== "function") return value;
        return (...args: number[]) => {
          calls.set(name, (calls.get(name) ?? 0) + 1);
          return (value as (...values: number[]) => number)(...args);
        };
      },
    },
  );
  host = createWasmPhysicsHost(counted);
  globalThis.__THREENATIVE_NATIVE__ = { physics: host };
});

afterAll(() => {
  globalThis.__THREENATIVE_NATIVE__ = undefined;
});

function box(x: number, y: number, z: number, layer = 1, sensor = false) {
  return { collisionLayer: layer, collisionMask: 0xffff, kind: "box" as const, sensor, x, y, z };
}

function body(
  type: IPhysicsBodyCreateOptions["type"],
  position: { x: number; y: number; z: number },
  shape: IPhysicsBodyCreateOptions["shape"] = box(0.5, 0.5, 0.5),
): IPhysicsBodyCreateOptions {
  return {
    mass: type === "dynamic" ? 1 : 0,
    position,
    rotation: { w: 1, x: 0, y: 0, z: 0 },
    sensor: shape.sensor,
    shape,
    type,
  };
}

function simulation(): IPhysicsRuntimeSimulation {
  const [x, y, z] = scenario.gravity;
  return physicsSimulationBackend().createSimulation({ gravity: { x, y, z } });
}

/** A dynamic convex hull (a square pyramid plus an interior point) dropped onto a floor: its pose. */
function hullDrop(world: IPhysicsRuntimeSimulation): number[] {
  world.createBody(body("fixed", { x: 0, y: -0.5, z: 0 }, box(20, 0.5, 20)));
  const hull = {
    ...box(0, 0, 0),
    kind: "convexHull" as const,
    vertices: new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, 0, 1.5, 0, 0, 0.5, 0]),
  };
  const id = world.createBody(body("dynamic", { x: 0, y: 3, z: 0 }, hull)).body.id;
  const none = { kinematicCount: 0, kinematicTransforms: new Float32Array(0) };
  for (let step = 0; step < 180; step += 1) world.step(1 / 60, none);
  const pose = world.readBodyTransform?.(id);
  if (pose === undefined) throw new Error("missing hull body");
  world.dispose();
  const { position: p, rotation: q } = pose;
  return [p.x, p.y, p.z, q.x, q.y, q.z, q.w];
}

/** The web backend over Rapier's own JS build; call after `RAPIER.init()`. */
function compat(): IPhysicsRuntimeSimulation {
  return createWebPhysicsSimulation({
    eventQueue: new RAPIER.EventQueue(true),
    rapier: RAPIER,
    version: RAPIER.version(),
    world: new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
  });
}

/** A walker capsule (radius 0.3, half height 0.6) standing on a floor at `x`. */
function addWalker(scene: IPhysicsRuntimeSimulation, x: number, sensor = false): number {
  const shape = { ...box(0.6, 0.3, 0, 1, sensor), kind: "capsule" as const };
  const { id } = scene.createBody(body("character", { x, y: 0.92, z: 0 }, shape)).body;
  scene.configureCharacter(id, {
    autostep: { includeDynamicBodies: false, maxHeight: 0.4, minWidth: 0.2 },
    maxSlopeClimbAngle: Math.PI / 4,
    offset: 0.01,
    oneWayLayers: 0,
    pushesDynamicBodies: false,
    snapToGround: 0.3,
  });
  return id;
}

/** Steps `walker` by `dx`, `dz` and 3 cm down for `ticks`; `before` runs before each step. */
function walk(
  scene: IPhysicsRuntimeSimulation,
  walker: number,
  [dx, dz]: readonly [number, number],
  ticks: number,
  before = () => {},
) {
  const at = () => scene.readBodyTransform?.(walker)?.position ?? { x: Number.NaN, y: 0, z: 0 };
  for (let tick = 0; tick < ticks; tick += 1) {
    before();
    const { x, y, z } = at();
    const input = new Float32Array([walker, x + dx, y - 0.03, z + dz, 0, 0, 0, 1]);
    scene.step(1 / 60, { kinematicCount: 1, kinematicTransforms: input });
  }
  return at();
}

/** Two capsules (radius 0.3, half height 0.6) that each ask for one fixed step a tick. */
function walkers(
  world: IPhysicsRuntimeSimulation,
  starts: readonly [number, number][],
  moves: readonly [number, number][],
  ticks: number,
  crateX?: number,
) {
  world.createBody(body("fixed", { x: 0, y: -0.5, z: 0 }, box(20, 0.5, 20)));
  const crate =
    crateX === undefined
      ? undefined
      : world.createBody(body("dynamic", { x: crateX, y: 0.5, z: 0 }, box(0.5, 0.5, 0.5))).body.id;
  const ids = starts.map(([x, y]) => {
    const shape = { ...box(0.6, 0.3, 0), kind: "capsule" as const };
    const { id } = world.createBody(body("character", { x, y, z: 0 }, shape)).body;
    world.configureCharacter(id, {
      autostep: { includeDynamicBodies: false, maxHeight: 0.4, minWidth: 0.2 },
      maxSlopeClimbAngle: Math.PI / 4,
      offset: 0.01,
      oneWayLayers: 0,
      pushesDynamicBodies: crate !== undefined,
      snapToGround: 0.3,
    });
    return id;
  });
  const at = (id: number) => world.readBodyTransform?.(id)?.position ?? { x: Number.NaN, y: 0 };
  // The first step only builds the query tree.
  world.step(1 / 60, { kinematicCount: 0, kinematicTransforms: new Float32Array(0) });
  const input = new Float32Array(ids.length * 8);
  for (let tick = 0; tick < ticks; tick += 1) {
    for (const [index, id] of ids.entries()) {
      const { x, y } = at(id);
      const [dx, dy] = moves[index] as [number, number];
      input.set([id, x + dx, y + dy, 0, 0, 0, 0, 1], index * 8);
    }
    world.step(1 / 60, { kinematicCount: ids.length, kinematicTransforms: input });
  }
  const ends = [...ids, ...(crate === undefined ? [] : [crate])].map((id) => ({
    grounded: world.readCharacterState?.(id)?.grounded,
    x: at(id).x,
    y: at(id).y,
  }));
  world.dispose();
  return ends as [(typeof ends)[number], (typeof ends)[number], (typeof ends)[number]];
}

/** A character crossing a bumpy trimesh, with the ground normal it reads after each step. */
function trimeshWalkNormals(world: IPhysicsRuntimeSimulation): number[][] {
  const n = 40;
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= n; i += 1)
    for (let j = 0; j <= n; j += 1) {
      const x = (i / n - 0.5) * 20;
      const z = (j / n - 0.5) * 20;
      vertices.push(x, 0.3 * Math.sin(x * 0.7) * Math.cos(z * 0.5), z);
    }
  for (let i = 0; i < n; i += 1)
    for (let j = 0; j < n; j += 1) {
      const a = i * (n + 1) + j;
      indices.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1);
    }
  const ground = {
    ...box(0, 0, 0),
    indices: new Uint32Array(indices),
    kind: "trimesh" as const,
    vertices: new Float32Array(vertices),
  };
  world.createBody(body("fixed", { x: 0, y: 0, z: 0 }, ground));
  const capsule = { ...box(0.4, 0.5, 0, 2), kind: "capsule" as const, z: 0 };
  const id = world.createBody(body("character", { x: -8, y: 1.5, z: -6 }, capsule)).body.id;
  world.configureCharacter(id, {
    maxSlopeClimbAngle: Math.PI / 4,
    offset: 0.01,
    oneWayLayers: 0,
    snapToGround: 0.15,
  });
  const input = new Float32Array(PHYSICS_TRANSFORM_STRIDE);
  const normals: number[][] = [];
  for (let step = 0; step < 300; step += 1) {
    const p = world.readBodyTransform?.(id)?.position;
    if (p === undefined) throw new Error("missing character");
    input.set([id, p.x + 0.05, p.y - 0.03, p.z + 0.04, 0, 0, 0, 1]);
    world.step(1 / 60, { kinematicCount: 1, kinematicTransforms: input });
    const state = world.readCharacterState?.(id);
    const normal = state?.groundNormal ?? { x: 0, y: 1, z: 0 };
    normals.push([normal.x, normal.y, normal.z]);
  }
  world.dispose();
  return normals;
}

describe("Wasm physics host (PRD-899)", () => {
  it("reports the crate's Rapier version", () => {
    expect(host.version).toBe(table.rapierVersion);
  });

  it("one ray query makes one Wasm call and creates no wrapper object", () => {
    const world = simulation();
    const floor = world.createBody(body("fixed", { x: 0, y: -0.5, z: 0 }, box(50, 0.5, 50)));
    const raw = world.rawWorld as ReturnType<INativePhysicsHost["createSimulation"]>;
    const output = new Float32Array(8);
    const query = { collisionMask: 0xffff, from: { x: 0, y: 5, z: 0 }, to: { x: 0, y: -5, z: 0 } };
    expect(raw.intersectRay(query, output)).toBe(1);
    expect(output[0]).toBe(floor.body.id);
    calls.clear();
    let hits = 0;
    for (let index = 0; index < 1000; index += 1) {
      const hit = world.intersectRay({
        collisionMask: 0xffff,
        from: { x: (index % 40) - 20, y: 5, z: 0 },
        to: { x: (index % 40) - 20, y: -5, z: 0 },
      });
      if (hit?.body.id === floor.body.id) hits += 1;
    }
    expect([...calls]).toEqual([["tn_physics_intersect_ray", 1000]]);
    expect(hits).toBe(1000);
    world.dispose();
  });

  it("one fixed step reads every visible body pose with one call", () => {
    const world = simulation();
    world.createBody(body("fixed", { x: 0, y: -0.5, z: 0 }, box(50, 0.5, 50)));
    for (let index = 0; index < 300; index += 1)
      world.createBody(
        body("dynamic", { x: (index % 20) * 1.2, y: 1 + Math.floor(index / 20), z: 0 }),
      );
    const poses = new Float32Array(301 * PHYSICS_TRANSFORM_STRIDE);
    calls.clear();
    world.step(1 / 60);
    expect(world.readVisibleTransforms(poses)).toBe(301);
    expect(calls.get("tn_physics_step")).toBe(1);
    expect(calls.get("tn_physics_read_visible_transforms")).toBe(1);
    expect(poses[PHYSICS_TRANSFORM_STRIDE * 300]).toBe(300);
    world.dispose();
  });

  it("steps the shared parity scenario to the native transform table", () => {
    const world = simulation();
    for (const spec of scenario.bodies) {
      const [x, y, z] = spec.shapeSize;
      const created = world.createBody({
        mass: spec.mass,
        position: { x: spec.position[0], y: spec.position[1], z: spec.position[2] },
        rotation: { w: 1, x: 0, y: 0, z: 0 },
        sensor: spec.sensor,
        shape: {
          collisionLayer: spec.collisionLayer,
          collisionMask: spec.collisionMask,
          kind: spec.shape,
          sensor: spec.sensor,
          x,
          y,
          z,
        },
        type: spec.type,
      });
      expect(created.body.id).toBe(spec.id);
    }
    const { character } = scenario;
    world.configureCharacter(character.bodyId, {
      autostep: {
        includeDynamicBodies: character.autostep[2] === 1,
        maxHeight: character.autostep[0],
        minWidth: character.autostep[1],
      },
      maxSlopeClimbAngle: character.maxSlopeClimbAngle,
      offset: character.offset,
      oneWayLayers: character.oneWayLayers,
      snapToGround: character.snapToGround,
    });
    const count = scenario.bodies.length;
    const poses = new Float32Array(count * PHYSICS_TRANSFORM_STRIDE);
    const events = new Uint32Array(count * count * 4);
    const input = new Float32Array(scenario.motions.length * PHYSICS_TRANSFORM_STRIDE);
    const read = () => {
      const rows = world.readVisibleTransforms(poses);
      return Array.from({ length: rows }, (_, row) =>
        Array.from(poses.subarray(row * 8, row * 8 + 8)),
      );
    };
    const observed: { step: number; transforms: number[][] }[] = [];
    for (let step = 0; step < scenario.steps; step += 1) {
      if (step === scenario.removeAtStep) {
        world.removeBody(scenario.removeBodyId);
        world.drainCollisionEvents(events);
      }
      if (step === scenario.teleportAtStep) {
        const [x, y, z] = scenario.teleportPosition;
        world.setBodyTransform(scenario.teleportBodyId, { x, y, z });
      }
      const active = scenario.motions.filter((m) => step >= m.startStep && step < m.endStep);
      for (const [index, motion] of active.entries()) {
        const pose = world.readBodyTransform?.(motion.bodyId);
        if (pose === undefined) throw new Error(`missing body ${motion.bodyId}`);
        input.set(
          [
            motion.bodyId,
            pose.position.x + (motion.delta[0] as number),
            pose.position.y + (motion.delta[1] as number),
            pose.position.z + (motion.delta[2] as number),
            0,
            0,
            0,
            1,
          ],
          index * 8,
        );
      }
      world.step(scenario.deltaTime, { kinematicCount: active.length, kinematicTransforms: input });
      world.drainCollisionEvents(events);
      if (scenario.checkpoints.includes(step)) observed.push({ step, transforms: read() });
    }
    observed.push({ step: scenario.steps, transforms: read() });
    world.dispose();

    expect(observed.map((o) => o.step)).toEqual(table.checkpoints.map((c) => c.step));
    for (const [index, expected] of table.checkpoints.entries()) {
      const actual = observed[index]?.transforms ?? [];
      expect(actual.map((row) => row[0])).toEqual(expected.transforms.map((row) => row[0]));
      for (const [row, record] of expected.transforms.entries())
        for (let column = 1; column < 8; column += 1)
          expect(
            Math.abs((actual[row]?.[column] as number) - (record[column] as number)),
            `step ${expected.step} body ${record[0]} field ${column}`,
          ).toBeLessThanOrEqual(table.tolerance);
    }
  });

  it("keeps ray results right after Wasm memory grows", () => {
    const world = simulation();
    const floor = world.createBody(body("fixed", { x: 0, y: -0.5, z: 0 }, box(50, 0.5, 50)));
    const query = { collisionMask: 0xffff, from: { x: 0, y: 5, z: 0 }, to: { x: 0, y: -5, z: 0 } };
    expect(world.intersectRay(query)?.distance).toBeCloseTo(5);
    const before = memory.buffer;
    // A 6 MiB trimesh copy forces the module to grow, which detaches the old buffer.
    const vertices = new Float32Array(3 << 19);
    vertices.set([30, 0, 30, 31, 0, 30, 30, 0, 31]);
    world.createBody(
      body("fixed", { x: 0, y: 0, z: 0 }, {
        ...box(1, 1, 1),
        indices: new Uint32Array([0, 1, 2]),
        kind: "trimesh",
        vertices,
      } as unknown as ReturnType<typeof box>),
    );
    expect(memory.buffer).not.toBe(before);
    const hit = world.intersectRay(query);
    expect(hit?.body.id).toBe(floor.body.id);
    expect(hit?.distance).toBeCloseTo(5);
    world.dispose();
  });

  it("fails with the C++ binding's messages", () => {
    const raw = host.createSimulation();
    const valid = {
      collisionLayer: 1,
      collisionMask: 0xffff,
      continuousCollision: true,
      mass: 1,
      position: { x: 0, y: 0, z: 0 },
      rotation: { w: 1, x: 0, y: 0, z: 0 },
      sensor: false,
      shape: box(0.5, 0.5, 0.5),
      type: "dynamic" as const,
    };
    expect(() => raw.createBody({ ...valid, type: "ghost" as "dynamic" })).toThrow(
      "physics body options are invalid",
    );
    expect(() => raw.createBody({ ...valid, position: { x: Number.NaN, y: 0, z: 0 } })).toThrow(
      "physics body options are invalid",
    );
    expect(raw.createBody(valid)).toBe(0);
    expect(() => raw.applyBodyImpulse?.(99, { x: 0, y: 1, z: 0 })).toThrow(
      "TN_PHYSICS_UNKNOWN_BODY",
    );
    expect(() =>
      raw.intersectRay(
        { collisionMask: 1, from: { x: 1, y: 1, z: 1 }, to: { x: 1, y: 1, z: 1 } },
        new Float32Array(8),
      ),
    ).toThrow("intersectRay query options are invalid");
    expect(() =>
      raw.intersectRay({ collisionMask: 1, from: valid.position, to: valid.position }),
    ).toThrow("intersectRay requires query options and output");
    expect(() => raw.readVisibleTransforms(new Float32Array(4))).toThrow(
      "transform buffer is too small",
    );
    raw.dispose();
    expect(() => raw.createBody(valid)).toThrow("physics simulation is disposed");
    expect(() => host.createSimulation({ gravity: "down" })).toThrow(
      "physics options contain invalid gravity",
    );
  });

  it("reports the first walkable contact as ground, as the web backend does", async () => {
    // A character crossing a bumpy trimesh touches two faces in one move; the adventure kit's boss
    // fight drifted when the crate kept the last face's normal and compat the first.
    await RAPIER.init();
    const compat = trimeshWalkNormals(
      createWebPhysicsSimulation({
        eventQueue: new RAPIER.EventQueue(true),
        rapier: RAPIER,
        version: RAPIER.version(),
        world: new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
      }),
    );
    const crate = trimeshWalkNormals(simulation());
    for (const [step, normal] of compat.entries())
      for (const [axis, value] of normal.entries())
        expect(crate[step]?.[axis], `step ${step} axis ${axis}`).toBeCloseTo(value, 4);
  });

  it("lets overlapping characters part, and keeps them solid, on both backends", async () => {
    // Two pedestrians that spawned on one corner stood in each other for good, and each cost
    // 100 to 650 us a step: Rapier spends its 20 move iterations on a contact it cannot leave.
    await RAPIER.init();
    for (const world of [compat, simulation]) {
      for (const start of [0, 0.2]) {
        const [left, right] = walkers(
          world(),
          [
            [0, 0.92],
            [start, 0.92],
          ],
          [
            [-0.02, -0.03],
            [0.02, -0.03],
          ],
          60,
        );
        expect(left.x).toBeLessThan(-1);
        expect(right.x).toBeGreaterThan(start + 1);
      }
      // Both sweeps see the old positions, so a tick may overlap. They must not pass each other.
      const [first, second] = walkers(
        world(),
        [
          [0, 0.92],
          [0.65, 0.92],
        ],
        [
          [0.05, 0],
          [-0.05, 0],
        ],
        16,
      );
      expect(first.x).toBeLessThan(second.x - 0.4);
      // One character stands on the head of another, at the exact contact distance.
      const [, top] = walkers(
        world(),
        [
          [0, 0.92],
          [0, 2.72],
        ],
        [
          [0, 0],
          [0, -0.03],
        ],
        16,
      );
      expect(top).toMatchObject({ grounded: true });
      expect(top.y).toBeGreaterThan(2.7);
      // A long step ends past the other one, with a larger gap. The way there is still blocked.
      const still: [number, number] = [0, 0];
      const pair = (gap: number): [number, number][] => [
        [0, 0.92],
        [gap, 0.92],
      ];
      const [long] = walkers(world(), pair(0.61), [[1.3, 0], still], 1);
      expect(long.x).toBeLessThan(0.05);
      // The floor turns a move that starts away from a higher one into a move under and into it.
      const [under] = walkers(
        world(),
        [
          [0, 0.91],
          [0.48, 2.48],
        ],
        [[0.01, -0.03], still],
        100,
      );
      expect(under.x).toBeLessThan(0.05);
      // Neither does one long step of that kind, that ends past the other one and clear of it.
      const heads: [number, number][] = [
        [0, 0.91],
        [0.06, 2.708],
      ];
      const [past] = walkers(world(), heads, [[0.13, -0.09], still], 4);
      expect(past.x).toBeLessThan(0.05);
      // Two that walk into each other at different heights do not push each other back.
      const slope: [number, number][] = [
        [0, 1.3],
        [0.64747333, 1.44],
      ];
      const against: [number, number][] = [
        [0.03, 0],
        [-0.03, 0],
      ];
      const [climber, stander] = walkers(world(), slope, against, 60);
      expect(climber.x).toBeLessThan(0.1);
      expect(stander.x).toBeLessThan(0.7);
      // Steps too short to see do not add up either.
      const [creep] = walkers(world(), pair(0.004), [[0.000015, 0], still], 400);
      expect(creep.x).toBeLessThan(0.002);
      // Two that overlap almost completely do not walk to each other's far side either.
      const [near] = walkers(world(), pair(0.004), [[0.001, 0], still], 1);
      expect(Math.abs(near.x)).toBeLessThan(0.0005);
      // A walker that leaves another one pushes a crate as far as a walker on its own does.
      const pushed = (other: number): number => {
        const starts: [number, number][] = [
          [other, 0.92],
          [0.2, 0.92],
        ];
        return walkers(world(), starts, [still, [0.03, 0]], 10, 1.05)[2].x;
      };
      expect(pushed(0)).toBeCloseTo(pushed(-5), 3);
      // Half a centimetre a second towards an overlapped one adds up to nothing, far out too.
      const [slow] = walkers(world(), pair(0.59), [[0.00009, 0], still], 2000);
      expect(slow.x).toBeLessThan(0.02);
    }
  });

  it("sees a character added or teleported just before the step, on both backends", async () => {
    // A walker asks for 5 cm a tick towards a capsule 1 cm away. A capsule that the query tree did
    // not hold yet let it walk 4 cm into the other one, and there it stood for good.
    await RAPIER.init();
    const none = { kinematicCount: 0, kinematicTransforms: new Float32Array(0) };
    for (const world of [compat, simulation]) {
      for (const late of ["added", "teleported"] as const) {
        const scene = world();
        scene.createBody(body("fixed", { x: 0, y: -0.5, z: 0 }, box(20, 0.5, 20)));
        const walker = addWalker(scene, 0);
        const far = late === "teleported" ? addWalker(scene, 10) : undefined;
        scene.step(1 / 60, none);
        if (far === undefined) addWalker(scene, 0.61);
        else scene.setBodyTransform(far, { x: 0.61, y: 0.92, z: 0 });
        expect(walk(scene, walker, [0.05, 0], 10).x, `${world.name} ${late}`).toBeLessThan(0.011);
        scene.dispose();
      }
    }
  });

  it("lets a walker leave or pass a character teleported onto it each tick, on both backends", async () => {
    // The cast at a character that is not in the query tree yet held a walker that overlapped or
    // touched it, and stopped a walker for a sensor that the controller itself ignores.
    await RAPIER.init();
    const none = { kinematicCount: 0, kinematicTransforms: new Float32Array(0) };
    for (const world of [compat, simulation]) {
      // Along an overlapped one, a step towards a shallow overlap, and one towards a touching one.
      for (const [gap, move] of [
        [0.4, [0, 0.05]],
        [0.58, [0.001, 0.05]],
        [0.605, [0.001, 0.05]],
      ] as const) {
        const scene = world();
        scene.createBody(body("fixed", { x: 0, y: -0.5, z: 0 }, box(20, 0.5, 20)));
        const walker = addWalker(scene, 0);
        const other = addWalker(scene, 5);
        scene.step(1 / 60, none);
        const teleport = () => scene.setBodyTransform(other, { x: gap, y: 0.92, z: 0 });
        const end = walk(scene, walker, move, 40, teleport);
        expect(Math.hypot(end.x, end.z), `${world.name} ${gap}`).toBeGreaterThan(1.9);
        scene.dispose();
      }
      const scene = world();
      scene.createBody(body("fixed", { x: 0, y: -0.5, z: 0 }, box(20, 0.5, 20)));
      const walker = addWalker(scene, 0);
      scene.step(1 / 60, none);
      addWalker(scene, 0.61, true);
      expect(walk(scene, walker, [0.05, 0], 1).x, `${world.name} sensor`).toBeGreaterThan(0.045);
      scene.dispose();
    }
  });

  it("drops a convex hull body where the web backend does", async () => {
    // Starlance's shot-down towers fall as convex hull chunks: on 0.3.21 the native backend threw
    // TN_NATIVE_PHYSICS_SHAPE_UNSUPPORTED and the chunks never appeared.
    await RAPIER.init();
    const compat = hullDrop(
      createWebPhysicsSimulation({
        eventQueue: new RAPIER.EventQueue(true),
        rapier: RAPIER,
        version: RAPIER.version(),
        world: new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
      }),
    );
    const crate = hullDrop(simulation());
    // The pyramid's base rests on the floor's top (y = 0), so its origin sits at y = 0.
    expect(compat[1]).toBeCloseTo(0, 1);
    for (const [axis, value] of compat.entries())
      expect(crate[axis], `pose field ${axis}`).toBeCloseTo(value, 2);
  });

  it("reads a teleported body at its new position before the next step", () => {
    // The web backend read the pose live; the native host served a cached bulk read and kept the
    // pre-teleport pose until the next step.
    const world = simulation();
    const id = world.createBody(body("dynamic", { x: 0, y: 5, z: 0 })).body.id;
    world.step(1 / 60, { kinematicCount: 0, kinematicTransforms: new Float32Array(0) });
    expect(world.readBodyTransform?.(id)?.position.y).toBeLessThan(5);
    world.setBodyTransform?.(id, { x: 7, y: 8, z: 9 });
    expect(world.readBodyTransform?.(id)?.position).toEqual({ x: 7, y: 8, z: 9 });
    world.dispose();
  });

  it("answers convex hull and trimesh shape queries, as the web backend does", () => {
    const world = simulation();
    const near = world.createBody(body("fixed", { x: 0, y: 0, z: 0 })).body.id;
    const far = world.createBody(body("fixed", { x: 5, y: 0, z: 0 })).body.id;
    const cube = new Float32Array([
      -0.5, -0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, -0.5, -0.5, -0.5, 0.5, 0.5,
      -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5,
    ]);
    const at = (x: number, shape: IPhysicsBodyCreateOptions["shape"]) =>
      world
        .intersectShape({
          collisionMask: 0xffff,
          maxResults: 4,
          position: { x, y: 0, z: 0 },
          rotation: { w: 1, x: 0, y: 0, z: 0 },
          shape,
        })
        .map((hit) => hit.body.id);
    const hull = { ...box(0, 0, 0), kind: "convexHull" as const, vertices: cube };
    expect(at(0, hull)).toEqual([near]);
    expect(at(5, hull)).toEqual([far]);
    expect(at(2.5, hull)).toEqual([]);
    const triangle = {
      ...box(0, 0, 0),
      indices: new Uint32Array([0, 1, 2]),
      kind: "trimesh" as const,
      vertices: new Float32Array([-1, 0, -1, 1, 0, -1, 0, 0, 1]),
    };
    expect(at(5, triangle)).toEqual([far]);
    world.dispose();
  });
});
