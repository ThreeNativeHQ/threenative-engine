import { Bone, Group, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  type HumanoidBone,
  type IPhysicalBoneSimulator3DOptions,
  PhysicalBoneSimulator3D,
} from "../src/physical-bone-simulator.js";

const STEP = 1 / 60;
const flat = () => 0;

/** [bone, parent, world position] of a standing man who faces +z, his left side at +x. */
const MAN: readonly (readonly [HumanoidBone, HumanoidBone | undefined, number, number, number])[] =
  [
    ["Hips", undefined, 0, 0.95, 0],
    ["Spine", "Hips", 0, 1.05, -0.01],
    ["Chest", "Spine", 0, 1.18, -0.02],
    ["Neck", "Chest", 0, 1.48, -0.02],
    ["Head", "Neck", 0, 1.57, 0],
    ...([1, -1] as const).flatMap((n) => {
      const side = n > 0 ? "Left" : "Right";
      return [
        [`${side}UpperArm`, "Chest", 0.18 * n, 1.42, -0.02],
        [`${side}LowerArm`, `${side}UpperArm`, 0.24 * n, 1.15, -0.03],
        [`${side}Hand`, `${side}LowerArm`, 0.26 * n, 0.92, 0.06],
        [`${side}UpperLeg`, "Hips", 0.1 * n, 0.91, 0],
        [`${side}LowerLeg`, `${side}UpperLeg`, 0.11 * n, 0.49, 0.03],
        [`${side}Foot`, `${side}LowerLeg`, 0.11 * n, 0.09, -0.02],
        [`${side}Toes`, `${side}Foot`, 0.12 * n, 0.02, 0.12],
      ] as const;
    }),
  ];

const godot = (role: HumanoidBone): string => role;
const MIXAMO: Partial<Record<string, string>> = {
  Chest: "Spine1",
  UpperArm: "Arm",
  LowerArm: "ForeArm",
  UpperLeg: "UpLeg",
  LowerLeg: "Leg",
  Toes: "ToeBase",
};
const UNREAL: Partial<Record<string, string>> = {
  Hips: "pelvis",
  Spine: "spine_01",
  Chest: "spine_02",
  Neck: "neck_01",
  LowerLeg: "calf",
  UpperLeg: "thigh",
  Toes: "ball",
};
const split = (role: HumanoidBone) => /^(Left|Right)?(.*)$/.exec(role) as unknown as string[];
const mixamo = (role: HumanoidBone): string => {
  const [, side = "", part = ""] = split(role);
  return `mixamorig${side}${MIXAMO[part] ?? part}`;
};
const unreal = (role: HumanoidBone): string => {
  const [, side, part = ""] = split(role);
  const name = UNREAL[part] ?? part.toLowerCase();
  return side ? `${name}_${side[0]?.toLowerCase()}` : name;
};
const blender = (role: HumanoidBone): string => {
  const [, side, part = ""] = split(role);
  return side ? `${part}.${side[0]}` : part;
};

function rig(name = godot, scale = 1): { root: Group; at: (role: HumanoidBone) => Vector3 } {
  const root = new Group();
  const bones = new Map<HumanoidBone, Bone>();
  const places = new Map(MAN.map(([role, , x, y, z]) => [role, new Vector3(x, y, z)]));
  for (const [role, parent] of MAN) {
    const bone = new Bone();
    bone.name = name(role);
    const place = places.get(role) as Vector3;
    bone.position.copy(place).multiplyScalar(scale);
    if (parent) {
      bone.position.sub((places.get(parent) as Vector3).clone().multiplyScalar(scale));
      (bones.get(parent) as Bone).add(bone);
    } else root.add(bone);
    bones.set(role, bone);
  }
  new Group().add(root);
  return { root, at: (role) => (bones.get(role) as Bone).getWorldPosition(new Vector3()) };
}

const shot = (zone: "head" | "chest" | "leg", z = -1) => ({
  zone,
  position: { x: 0.1, y: zone === "leg" ? 0.5 : 1.3, z: 0 },
  direction: { x: 0, y: 0, z },
});

function fall(
  options: Partial<IPhysicalBoneSimulator3DOptions> = {},
  { name = godot, scale = 1, phase }: { name?: typeof godot; scale?: number; phase?: number } = {},
) {
  const man = rig(name, scale);
  if (phase !== undefined)
    for (const [side, turn] of [
      ["Left", phase],
      ["Right", phase + Math.PI],
    ] as const) {
      const bend = (part: "UpperLeg" | "LowerLeg", angle: number) =>
        man.root.getObjectByName(name(`${side}${part}`))?.rotateX(angle);
      bend("UpperLeg", -0.35 - 0.7 * Math.sin(turn));
      bend("LowerLeg", 0.5 + 0.9 * Math.max(0, Math.cos(turn)));
    }
  const simulator = new PhysicalBoneSimulator3D(man.root, { ground: flat, ...options });
  let steps = 0;
  while (steps < 600 && !simulator.step(STEP)) steps++;
  return { ...man, simulator, steps };
}

const JOINTS = MAN.map(([role]) => role).filter((role) => !role.endsWith("Toes"));

describe("PhysicalBoneSimulator3D", () => {
  it.each([
    ["Godot", godot],
    ["Mixamo", mixamo],
    ["Unreal", unreal],
    ["Blender", blender],
  ])("finds the bones of a %s rig and lays the man on the ground", (_, name) => {
    for (const zone of ["head", "chest", "leg"] as const)
      for (const z of [1, -1])
        for (const seed of [0.1, 0.5, 0.9]) {
          const { at, steps, simulator } = fall({ hit: shot(zone, z), seed }, { name });
          const label = `${zone} ${z} ${seed}`;
          expect(simulator.settled, label).toBe(true);
          expect(steps, label).toBeLessThan(360);
          expect(at("Hips").y, label).toBeLessThan(0.32);
          expect(at("Head").y, label).toBeLessThan(0.45);
          for (const role of JOINTS) expect(at(role).y, `${label} ${role}`).toBeGreaterThan(-0.02);
        }
  });

  it("comes down in every fall: nobody stays on his knees with his rear in the air", () => {
    const hill = (x: number, z: number) => 0.13 * x - 0.09 * z;
    for (const ground of [flat, hill])
      for (const scale of [0.7, 1, 1.2])
        for (const z of [1, -1])
          for (let seed = 0; seed <= 1; seed += 0.1)
            for (const death of [
              { hit: shot("head", z) },
              { hit: shot("chest", z) },
              { hit: shot("leg", z) },
              { velocity: { x: 0, y: 4, z: 3 * z } },
              {},
            ]) {
              const { at, steps } = fall({ ground, seed, ...death }, { scale });
              const label = `${JSON.stringify(death)} ${scale} ${seed} ${ground.name}`;
              for (const [role, most] of [
                ["Hips", 0.35],
                ["Head", 0.45],
              ] as const) {
                const { x, y, z: deep } = at(role);
                expect((y - ground(x, deep)) / scale, `${role} ${label}`).toBeLessThan(most);
              }
              expect(steps, label).toBeLessThan(330);
            }
  });

  it("lets no leg stand in the air when he was hit in mid stride", () => {
    const hill = (x: number, z: number) => 0.13 * x - 0.09 * z;
    for (const ground of [flat, hill])
      for (const phase of [0.9, 1.2, 1.6, 2.7, 4.5])
        for (const z of [1, -1])
          for (const seed of [0, 0.25, 1])
            for (const death of [
              { hit: shot("chest", z) },
              { hit: shot("leg", z) },
              { velocity: { x: 0, y: 4, z: 3 * z } },
            ]) {
              const { at } = fall(
                { ground, seed, velocity: { x: 0, y: 0, z: 3.4 }, ...death },
                { phase },
              );
              for (const role of ["LeftFoot", "RightFoot"] as const) {
                const foot = at(role);
                expect(
                  foot.y - ground(foot.x, foot.z),
                  `${role} ${JSON.stringify(death)} ${phase} ${seed} ${ground.name}`,
                ).toBeLessThan(0.36);
              }
            }
  });

  it("keeps the length of every limb and scales with the man", () => {
    for (const scale of [0.6, 1, 1.4]) {
      const standing = rig(godot, scale);
      const { at } = fall({ hit: shot("chest") }, { scale });
      for (const [role, parent] of MAN)
        if (parent)
          expect(at(role).distanceTo(at(parent)), role).toBeCloseTo(
            standing.at(role).distanceTo(standing.at(parent)),
            5,
          );
      expect(at("Hips").y).toBeLessThan(0.32 * scale);
    }
  });

  it("points the toes of a dead man away from his shin", () => {
    for (const seed of [0.1, 0.5, 0.9])
      for (const z of [1, -1]) {
        const { at } = fall({ hit: shot("chest", z), seed });
        for (const side of ["Left", "Right"] as const) {
          const shin = at(`${side}Foot`).sub(at(`${side}LowerLeg`));
          const toes = at(`${side}Toes`).sub(at(`${side}Foot`));
          expect((shin.angleTo(toes) * 180) / Math.PI, `${side} ${seed} ${z}`).toBeLessThan(85);
        }
      }
  });

  it("goes over differently for another seed and the same way for the same seed", () => {
    const [a, again, b] = [0.1, 0.1, 0.9].map((seed) =>
      fall({ hit: shot("chest"), seed }).at("Head"),
    );
    expect(a).toEqual(again);
    expect((a as Vector3).distanceTo(b as Vector3)).toBeGreaterThan(0.1);
  });

  it("obeys its named options", () => {
    // Without gravity and without a push nobody falls.
    const still = rig();
    const floating = new PhysicalBoneSimulator3D(still.root, {
      ground: flat,
      gravity: 0,
      velocity: { x: 0, y: 0, z: 0 },
      toppleAcceleration: 0,
    });
    for (let i = 0; i < 60; i++) floating.step(STEP);
    expect(still.at("Hips").y).toBeGreaterThan(0.85);
    // The ankle in the air, before the ground bends it.
    const ankle = (ankleAngle: number) => {
      const { root, at } = rig();
      const man = new PhysicalBoneSimulator3D(root, { ground: () => -50, ankleAngle });
      for (let i = 0; i < 40; i++) man.step(STEP);
      return at("LeftFoot")
        .sub(at("LeftLowerLeg"))
        .angleTo(at("LeftToes").sub(at("LeftFoot")));
    };
    expect(ankle(0.4)).toBeCloseTo(0.4, 2);
    expect(ankle(1.2)).toBeCloseTo(1.2, 2);
    const reach = (hitSpeed: number) => {
      const { root, at } = rig();
      const man = new PhysicalBoneSimulator3D(root, {
        ground: flat,
        hit: shot("head"),
        hitSpeed: { head: hitSpeed },
      });
      for (let i = 0; i < 12; i++) man.step(STEP);
      return at("Head").z;
    };
    expect(reach(8)).toBeLessThan(reach(1) - 0.05);
  });

  it("keeps a lively man on his feet for a while: more life, more time, and he still comes to rest flat", () => {
    const upFor = (liveliness: number, seed: number, zone: "chest" | "leg", z: number) => {
      const man = rig();
      const simulator = new PhysicalBoneSimulator3D(man.root, {
        ground: flat,
        hit: shot(zone, z),
        seed,
        liveliness,
      });
      let up = 0;
      let turned = 0;
      let fastest = 0;
      let foot = man.at("LeftFoot");
      const start = man.at("LeftUpperLeg").sub(man.at("RightUpperLeg"));
      for (let step = 0; step < 600 && !simulator.step(STEP); step++) {
        const now = man.at("LeftFoot");
        fastest = Math.max(fastest, now.distanceTo(foot) / STEP);
        foot = now;
        if (man.at("Hips").y < 0.55) continue;
        up = step * STEP;
        const across = man.at("LeftUpperLeg").sub(man.at("RightUpperLeg"));
        turned = Math.max(turned, start.setY(0).angleTo(across.setY(0)));
      }
      const label = `${liveliness} ${zone} ${seed} ${z}`;
      expect(simulator.settled, label).toBe(true);
      expect(simulator.life, label).toBe(0);
      expect(man.at("Hips").y, `${label} hips`).toBeLessThan(0.36);
      if (liveliness) {
        expect(man.at("Head").y, `${label} head`).toBeLessThan(0.34);
        expect(fastest, `${label} foot`).toBeLessThan(8);
        expect(turned, `${label} spins`).toBeLessThan(1.9);
      }
      return up;
    };
    const mean = (liveliness: number) => {
      let sum = 0;
      for (const seed of [0.1, 0.35, 0.6, 0.9])
        for (const zone of ["chest", "leg"] as const)
          for (const z of [1, -1]) sum += upFor(liveliness, seed, zone, z);
      return sum / 16;
    };
    const [limp, half, full] = [mean(0), mean(0.5), mean(1)] as const;
    expect(limp).toBeLessThan(0.45);
    expect(half).toBeGreaterThan(limp + 0.2);
    expect(full).toBeGreaterThan(half + 0.2);
  });

  it("takes the time of that life from livelyTime and reports what is left", () => {
    const simulator = new PhysicalBoneSimulator3D(rig().root, {
      ground: flat,
      hit: shot("chest"),
      liveliness: 1,
      livelyTime: 0.5,
    });
    expect(simulator.life).toBe(1);
    for (let i = 0; i < 20; i++) simulator.step(STEP);
    expect(simulator.life).toBeGreaterThan(0);
    expect(simulator.life).toBeLessThan(0.7);
    for (let i = 0; i < 20; i++) simulator.step(STEP);
    expect(simulator.life).toBe(0);
    expect(new PhysicalBoneSimulator3D(rig().root, { ground: flat }).life).toBe(0);
  });

  it("carries the speed of the clip into the fall", () => {
    const { root, at } = rig();
    const previousPose = PhysicalBoneSimulator3D.capture(root);
    root.position.x = 3 * STEP;
    const man = new PhysicalBoneSimulator3D(root, {
      ground: flat,
      hit: shot("chest"),
      previousPose,
    });
    const start = at("Hips").x;
    for (let i = 0; i < 10; i++) man.step(STEP);
    expect(at("Hips").x - start).toBeGreaterThan(0.3);
  });

  it("stays out of walls, lies on another body, and floats down in water", () => {
    const { at } = fall({
      hit: shot("chest", -1),
      collide: (p) => {
        if (p.z < -0.2) p.z = -0.2;
      },
    });
    for (const role of JOINTS) expect(at(role).z, role).toBeGreaterThan(-0.3);

    const pile = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((z) => ({
      from: new Vector3(-0.8, 0.13, z),
      to: new Vector3(0.8, 0.13, z),
    }));
    const { trunk } = fall({ hit: shot("chest", 1), bodies: pile }).simulator;
    expect(Math.min(trunk.from.y, trunk.to.y)).toBeGreaterThan(0.3);

    const sink = (waterLevel?: number) => {
      const man = rig();
      const simulator = new PhysicalBoneSimulator3D(man.root, {
        ground: () => -20,
        ...(waterLevel === undefined ? {} : { waterLevel }),
      });
      for (let i = 0; i < 60; i++) simulator.step(STEP);
      return man.at("Hips").y;
    };
    expect(sink(5)).toBeGreaterThan(sink() + 2);
  });

  it("waits for what falls with him, moves again when pushed, and gives the pose back", () => {
    const standing = rig().at("Head");
    const man = rig();
    let calls = 0;
    const simulator = new PhysicalBoneSimulator3D(man.root, {
      ground: flat,
      hit: shot("chest"),
      maxTime: 60,
      onStep: () => ++calls > 600,
    });
    let steps = 0;
    while (!simulator.step(STEP)) steps++;
    expect(steps).toBeGreaterThan(600);
    const before = man.at("Hips");
    simulator.applyImpulse({ x: 0, y: 3, z: 6 }, before);
    expect(simulator.settled).toBe(false);
    for (let i = 0; i < 20; i++) simulator.step(STEP);
    expect(man.at("Hips").z - before.z).toBeGreaterThan(0.2);
    simulator.reset();
    expect(man.at("Head").distanceTo(standing)).toBeLessThan(1e-6);
  });

  it("fails closed on a rig or a number that it cannot use", () => {
    const { root } = rig((role) => (role === "LeftFoot" ? "paw" : role));
    expect(() => new PhysicalBoneSimulator3D(root, { ground: flat })).toThrow(
      /no bone for LeftFoot\..*bones option.*paw/,
    );
    expect(
      () => new PhysicalBoneSimulator3D(root, { ground: flat, bones: { LeftFoot: "paw" } }),
    ).not.toThrow();
    const good = rig().root;
    expect(() => new PhysicalBoneSimulator3D(good, {} as never)).toThrow(/ground/);
    expect(() => new PhysicalBoneSimulator3D(good, { ground: () => Number.NaN })).toThrow(/ground/);
    expect(() => new PhysicalBoneSimulator3D(good, { ground: flat, friction: -1 })).toThrow(
      /friction/,
    );
    expect(() => new PhysicalBoneSimulator3D(good, { ground: flat, previousAge: 0 })).toThrow(
      /previousAge/,
    );
  });
});
