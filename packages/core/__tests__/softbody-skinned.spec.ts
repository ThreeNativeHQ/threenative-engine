import {
  Bone,
  BufferAttribute,
  type BufferGeometry,
  CylinderGeometry,
  Group,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Scene,
  Skeleton,
  SkinnedMesh,
  Vector3,
  type Vector4,
} from "three";
import { Fn, context, instanceIndex, instancedArray, normalize, uint } from "three/tsl";
import { MeshStandardNodeMaterial, WGSLNodeBuilder } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import type { IRendererLike } from "../src/renderer.js";
import {
  MAX_BODY_CAPSULES,
  buildClothAdjacency,
  buildTethers,
  clothMaskFromBones,
  clothSettingsFromUserData,
  colourClothConstraints,
  createSkinnedCloth,
  fictitiousAngularVelocity,
  fitCapsule,
  frameCarry,
  measureBodyCapsules,
  readClothMask,
  resolveClothOptions,
  skinnedWorldPosition,
} from "../src/softbody-skinned.js";
import { SoftBody3D, buildClothTopology } from "../src/softbody.js";
import { WindField3D } from "../src/wind-field.js";
import { mannequinBindPose } from "./mannequin-bind-pose.js";

function renderer(dispatched: unknown[]): IRendererLike {
  return {
    compileAsync: async () => undefined,
    compute: (node: unknown) => dispatched.push(node),
    dispose: () => undefined,
    domElement: new EventTarget() as HTMLCanvasElement,
    gpuFrameMs: () => undefined,
    info: {},
    kind: "webgpu",
  } as unknown as IRendererLike;
}

/** A renderer whose first readback lands `sample`, then never lands another copy. */
function samplingRenderer(sample: () => ArrayBuffer): IRendererLike {
  let calls = 0;
  return {
    ...(renderer([]) as unknown as Record<string, unknown>),
    readback: () => {
      const bytes = calls++ === 0 ? sample() : undefined;
      return bytes === undefined ? new Promise<ArrayBuffer>(() => {}) : Promise.resolve(bytes);
    },
  } as unknown as IRendererLike;
}

/** The cloth's rest sample in unique-vertex order, with vertex 0 pushed up by `stretch` metres. */
function stretchedCape(cape: SkinnedMesh, stretch: number): Float32Array<ArrayBuffer> {
  const sample = new Float32Array(buildClothTopology(cape.geometry, { pinned: [0] }).positions);
  sample[1] = (sample[1] as number) + stretch;
  return sample;
}

function skin(geometry: BufferGeometry, boneIndex: number): BufferGeometry {
  const count = geometry.getAttribute("position").count;
  const index = new Uint16Array(count * 4);
  const weight = new Float32Array(count * 4);
  for (let v = 0; v < count; v++) {
    index[v * 4] = boneIndex;
    weight[v * 4] = 1;
  }
  geometry.setAttribute("skinIndex", new BufferAttribute(index, 4));
  geometry.setAttribute("skinWeight", new BufferAttribute(weight, 4));
  return geometry;
}

/** A 1.8 m character: hips -> chest -> head, a cylinder body on the chest bone, and a cape. */
function character(capeSegments: readonly [number, number] = [4, 6]) {
  const hips = new Bone();
  hips.position.set(0, 1, 0);
  const chest = new Bone();
  chest.position.set(0, 0.4, 0);
  const head = new Bone();
  head.position.set(0, 0.4, 0);
  // The cape's own bone: what the cloth's pins and free vertices ride, apart from the body's bones.
  const capeBone = new Bone();
  capeBone.position.set(0, 0.3, -0.25);
  hips.add(chest);
  chest.add(head);
  chest.add(capeBone);
  const root = new Group();
  root.add(hips);
  const scene = new Scene();
  scene.add(root);
  root.updateMatrixWorld(true);
  const skeleton = new Skeleton([hips, chest, head, capeBone]);
  const bodyGeometry = skin(new CylinderGeometry(0.15, 0.15, 0.4, 24, 6).translate(0, 1.6, 0), 1);
  const body = new SkinnedMesh(bodyGeometry, new MeshStandardNodeMaterial());
  root.add(body);
  body.bind(skeleton);
  const capeGeometry = skin(
    new PlaneGeometry(0.5, 0.8, capeSegments[0], capeSegments[1]).translate(0, 1.4, -0.25),
    3,
  );
  const colour = new Float32Array(capeGeometry.getAttribute("position").count * 3);
  const position = capeGeometry.getAttribute("position");
  for (let v = 0; v < position.count; v++) colour[v * 3] = position.getY(v) > 1.79 ? 1 : 0;
  capeGeometry.setAttribute("color", new BufferAttribute(colour, 3));
  const cape = new SkinnedMesh(capeGeometry, new MeshStandardNodeMaterial());
  root.add(cape);
  cape.bind(skeleton);
  root.updateMatrixWorld(true);
  return { scene, root, hips, chest, capeBone, cape };
}

describe("skinned SoftBody3D helpers", () => {
  it("builds stretch edges and one bend pair across a shared edge", () => {
    // Quad 0-1-2-3 split along 0-2: triangles (0,1,2) and (0,2,3); bend pair 1-3.
    const unique = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    const { neighbors, counts, maxNeighbors } = buildClothAdjacency(
      unique,
      new Uint32Array([0, 1, 2, 0, 2, 3]),
    );
    const rest = (v: number) =>
      Array.from(
        { length: counts[v] as number },
        (_, s) => neighbors[(v * maxNeighbors + s) * 2 + 1] as number,
      );
    expect([...counts]).toEqual([3, 3, 3, 3]);
    expect(rest(1).filter((r) => r < 0)).toHaveLength(1);
    expect(rest(1).find((r) => r < 0)).toBeCloseTo(-Math.SQRT2, 6);
    expect(rest(0).every((r) => r > 0)).toBe(true);
  });

  it("colours the springs so no two in a batch share a particle, bend batches before stretch batches (PRD-913)", () => {
    const plane = new PlaneGeometry(1, 1, 5, 5);
    const topology = buildClothTopology(plane, { pinned: [0] });
    const adjacency = buildClothAdjacency(
      topology.positions,
      new Uint32Array(plane.getIndex()?.array ?? []),
    );
    const pinned = (v: number) => v < 6; // the top row
    const coloured = colourClothConstraints(adjacency, pinned);
    let stretch = 0;
    let bend = 0;
    for (const batch of coloured.batches) {
      const seen = new Set<number>();
      for (let k = batch.start; k < batch.start + batch.count; k++) {
        const i = coloured.data[k * 4] as number;
        const j = coloured.data[k * 4 + 1] as number;
        expect(seen.has(i) || seen.has(j)).toBe(false);
        seen.add(i);
        seen.add(j);
        // The weight is the share of the correction the first particle takes: 0 when it is pinned.
        expect(coloured.data[k * 4 + 3]).toBe(pinned(i) ? 0 : pinned(j) ? 1 : 0.5);
        expect(pinned(i) && pinned(j)).toBe(false);
        if ((coloured.data[k * 4 + 2] as number) < 0) bend++;
        else stretch++;
      }
    }
    // Every spring between particles that are not both pinned appears once.
    let expected = 0;
    adjacency.counts.forEach((count, v) => {
      for (let slot = 0; slot < count; slot++) {
        const n = adjacency.neighbors[(v * adjacency.maxNeighbors + slot) * 2] as number;
        if (v < n && !(pinned(v) && pinned(n))) expected++;
      }
    });
    expect(stretch + bend).toBe(expected);
    expect(bend).toBeGreaterThan(0);
    const firstBend = coloured.batches.findIndex((batch) => batch.bend);
    const firstStretch = coloured.batches.findIndex((batch) => !batch.bend);
    expect(firstBend).toBe(0);
    expect(coloured.batches.slice(0, firstStretch).every((batch) => batch.bend)).toBe(true);
    expect(coloured.batches.slice(firstStretch).every((batch) => !batch.bend)).toBe(true);
  });

  it("tethers each vertex to its nearest pin by geodesic distance", () => {
    const unique = new Float32Array([0, 0, 0, 0, -1, 0, 0, -3, 0]);
    const edges = new Map([
      [0, [1]],
      [1, [0, 2]],
      [2, [1]],
    ]);
    const { anchor, distance } = buildTethers(unique, edges, (v) => v === 0);
    expect([...anchor]).toEqual([0, 0, 0]);
    expect([...distance]).toEqual([0, 1, 3]);
  });

  /** A square cloth with equal steps, so many vertices tie on distance. */
  function squareCloth(side: number) {
    const unique = new Float32Array(side * side * 3);
    const edges = new Map<number, number[]>();
    for (let v = 0; v < side * side; v++) {
      const [x, y] = [v % side, Math.floor(v / side)];
      unique.set([x, y, 0], v * 3);
      const near: number[] = [];
      if (x > 0) near.push(v - 1);
      if (x < side - 1) near.push(v + 1);
      if (y > 0) near.push(v - side);
      if (y < side - 1) near.push(v + side);
      edges.set(v, near);
    }
    return { unique, edges };
  }

  it("gives a tied vertex the anchor that a scan in vertex order gives it", () => {
    const { unique, edges } = squareCloth(12);
    const pins = new Set([0, 5, 11, 77, 140]);
    const { anchor, distance } = buildTethers(unique, edges, (v) => pins.has(v));
    const wantAnchor = Array.from(anchor, (_, v) => (pins.has(v) ? v : -1));
    const want = wantAnchor.map((v) => (v < 0 ? Number.POSITIVE_INFINITY : 0));
    const open = new Set(want.keys());
    while (open.size > 0) {
      const best = [...open].reduce((a, b) => ((want[b] as number) < (want[a] as number) ? b : a));
      open.delete(best);
      for (const n of edges.get(best) ?? [])
        if ((want[best] as number) + 1 < (want[n] as number)) {
          want[n] = (want[best] as number) + 1;
          wantAnchor[n] = wantAnchor[best] as number;
        }
    }
    expect([...distance]).toEqual(want);
    expect([...anchor]).toEqual(wantAnchor);
  });

  it("tethers a dense cape without a scan of every vertex for each vertex", () => {
    const { unique, edges } = squareCloth(220);
    const from = performance.now();
    const { distance } = buildTethers(unique, edges, (v) => v < 220);
    // The scan takes more than 2 s here, the heap about 50 ms.
    expect(performance.now() - from).toBeLessThan(1000);
    expect(distance[220 * 220 - 1]).toBe(219);
  });

  it("reads the mask from a colour channel or an array and fails closed on a missing channel", () => {
    const plane = new PlaneGeometry(1, 1, 1, 1);
    expect(readClothMask(plane, [1, 1, 0, 0], () => false).mask).toEqual(
      new Float32Array([1, 1, 0, 0]),
    );
    expect(() => readClothMask(plane, "color.g", () => false)).toThrow(/no color attribute/);
    expect(readClothMask(plane, undefined, (v) => v > 1)).toMatchObject({ chosen: "leaf-bones" });
    plane.setAttribute(
      "color",
      new BufferAttribute(new Float32Array([1, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0]), 3),
    );
    expect(readClothMask(plane, undefined, () => false).mask).toEqual(
      new Float32Array([1, 0.5, 0, 0]),
    );
  });

  it("carries a quarter of the reference motion with Unreal's 0.75 scales, all of it on a teleport", () => {
    const out = { rotation: new Quaternion(), translation: new Vector3() };
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 1);
    frameCarry(new Vector3(), new Quaternion(), new Vector3(4, 0, 0), turn, 0.75, 0.75, out);
    expect(out.translation.x).toBeCloseTo(1);
    expect(out.rotation.angleTo(new Quaternion())).toBeCloseTo(0.25);
    frameCarry(new Vector3(), new Quaternion(), new Vector3(4, 0, 0), turn, 0, 0, out);
    expect(out.translation.x).toBeCloseTo(4);
    expect(out.rotation.angleTo(turn)).toBeCloseTo(0);
  });

  it("gives Chaos's fictitious angular velocity: the whole turn of the reference bone, per second, in world space", () => {
    const out = new Vector3();
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.1);
    // 0.1 rad about world Y in 1/60 s is 6 rad/s, whatever angularVelocityScale carried.
    fictitiousAngularVelocity(new Quaternion(), turn, 1 / 60, 1, out);
    expect(out.toArray()).toEqual([0, expect.closeTo(6, 5), 0]);
    expect(fictitiousAngularVelocity(new Quaternion(), turn, 1 / 60, 2, out).y).toBeCloseTo(12, 5);
    expect(fictitiousAngularVelocity(new Quaternion(), turn, 1 / 60, 0, out).length()).toBe(0);
    // The turn is read in the old frame and carried by the new rotation: a bone lying on its back that
    // turns about its own up axis spins about the world axis that axis now points along.
    const lying = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
    const lyingTurned = lying.clone().multiply(turn);
    fictitiousAngularVelocity(lying, lyingTurned, 1 / 60, 1, out);
    expect(out.length()).toBeCloseTo(6, 4);
    expect(out.z).toBeCloseTo(6, 0);
    // The short way round: a negated quaternion is the same turn, and a still bone has none.
    const negated = new Quaternion(-turn.x, -turn.y, -turn.z, -turn.w);
    expect(fictitiousAngularVelocity(new Quaternion(), negated, 1 / 60, 1, out).y).toBeCloseTo(
      6,
      4,
    );
    expect(fictitiousAngularVelocity(turn, turn, 1 / 60, 1, out).length()).toBe(0);
  });

  it("reports the fictitious angular velocity of a turning reference bone and none after a teleport", () => {
    const { scene, root, cape } = character();
    const cloth = new SoftBody3D(cape, { bodyColliders: false });
    scene.add(cloth);
    cloth.process(renderer([]));
    expect(cloth.debug().fictitiousAngularVelocity).toEqual([0, 0, 0]);
    root.rotation.y += 0.05;
    root.updateMatrixWorld(true);
    cloth.process(renderer([]));
    const [x, y, z] = cloth.debug().fictitiousAngularVelocity as number[];
    expect(y).toBeCloseTo(3, 4); // 0.05 rad in 1/60 s
    expect(Math.hypot(x as number, z as number)).toBeLessThan(1e-4);
    root.rotation.y += 2; // past teleportRotation: the carry takes all of it
    root.updateMatrixWorld(true);
    cloth.process(renderer([]));
    expect(cloth.debug().fictitiousAngularVelocity).toEqual([0, 0, 0]);
    const off = new SoftBody3D(character().cape, {
      bodyColliders: false,
      fictitiousAngularScale: 0,
    });
    expect(off.debug().fictitiousAngularVelocity).toEqual([0, 0, 0]);
    expect(() => new SoftBody3D(character().cape, { fictitiousAngularScale: 3 })).toThrow(
      /fictitiousAngularScale/,
    );
  });

  it("measures a body capsule from the skin: a 0.15 m cylinder gives a 0.15 m capsule", () => {
    const { cape, chest } = character();
    const capsules = measureBodyCapsules(cape);
    expect(capsules).toHaveLength(1);
    expect(capsules[0]?.bone).toBe(chest);
    expect(capsules[0]?.radius).toBeCloseTo(0.15, 2);
  });

  it("merges a bone smaller than Unreal's 20 cm MinBoneSize into its parent, as fingers into a hand", () => {
    const { root, chest, cape } = character();
    const hand = new Bone();
    hand.position.set(0.4, 0, 0);
    chest.add(hand);
    const finger = new Bone();
    finger.position.set(0.15, 0, 0);
    hand.add(finger);
    root.updateMatrixWorld(true);
    const skeleton = new Skeleton([...cape.skeleton.bones, hand, finger]);
    const parts = [
      skin(new CylinderGeometry(0.15, 0.15, 0.4, 24, 6).translate(0, 1.6, 0), 1),
      skin(
        new CylinderGeometry(0.05, 0.05, 0.3, 12, 4).rotateZ(Math.PI / 2).translate(0.55, 1.4, 0),
        4,
      ),
      skin(
        new CylinderGeometry(0.01, 0.01, 0.06, 8, 2).rotateZ(Math.PI / 2).translate(0.75, 1.4, 0),
        5,
      ),
    ];
    for (const geometry of parts) {
      const mesh = new SkinnedMesh(geometry, new MeshStandardNodeMaterial());
      root.add(mesh);
      mesh.bind(skeleton);
    }
    cape.bind(skeleton);
    root.updateMatrixWorld(true);
    const bones = measureBodyCapsules(cape).map((capsule) => capsule.bone);
    expect(bones).toContain(hand);
    expect(bones).not.toContain(finger);
  });

  it("fits Unreal's auto capsule: along the skin's long axis, enclosing it, past the child joint", () => {
    // A 0.6 m arm of radius 0.05 skinned to one bone whose child joint sits 0.1 m out: the capsule
    // follows the skin, not the bone-to-child segment (PhysicsAssetUtils.cpp:944-965).
    const points: Vector3[] = [];
    for (let i = 0; i <= 12; i++)
      for (let k = 0; k < 8; k++) {
        const angle = (k / 8) * Math.PI * 2;
        points.push(new Vector3(i * 0.05, 1.4 + Math.cos(angle) * 0.05, Math.sin(angle) * 0.05));
      }
    const fit = fitCapsule(points);
    expect(fit.radius).toBeCloseTo(0.0505, 3);
    expect(Math.abs(fit.end.x - fit.start.x)).toBeCloseTo(0.303, 3);
    expect((fit.end.x + fit.start.x) / 2).toBeCloseTo(0.3, 3);
    expect(fit.start.y).toBeCloseTo(1.4, 3);
  });

  it("shrinks an auto capsule so the cloth's rest pose clears it by the collider thickness", () => {
    const { cape } = character();
    // A rest cloth vertex 0.1 m behind the chest axis, inside the 0.15 m measured skin.
    const capsules = measureBodyCapsules(cape, 16, [0, 1.6, -0.1], 0.01);
    expect(capsules[0]?.radius).toBeCloseTo(0.09, 4);
  });
});

describe("body capsules on the real mannequin", () => {
  it("measures the bind pose's capsules from the skin: torso, pelvis, thighs and upperarms, no fingers or toes", async () => {
    const { cape } = await mannequinBindPose();
    const capsules = measureBodyCapsules(cape());
    const measured = capsules.map((capsule) => `${capsule.bone.name}:${capsule.radius.toFixed(3)}`);
    console.info(`TN_SOFTBODY_AUTO_CAPSULES:${JSON.stringify(measured)}`);
    const bones = capsules.map((capsule) => capsule.bone.name);
    expect(bones).toContain("pelvis");
    expect(bones.some((name) => name === "spine_03" || name === "spine_02")).toBe(true);
    expect(bones).toEqual(
      expect.arrayContaining(["thigh_l", "thigh_r", "upperarm_l", "upperarm_r"]),
    );
    expect(bones.filter((name) => /(index|middle|pinky|ring|thumb|ball)/.test(name))).toEqual([]);
    for (const capsule of capsules) {
      expect(Number.isFinite(capsule.radius)).toBe(true);
      expect(capsule.radius).toBeGreaterThan(0.02);
      expect(capsule.radius).toBeLessThan(0.3);
    }
    expect(capsules.length).toBeGreaterThan(0);
    expect(capsules.length).toBeLessThanOrEqual(MAX_BODY_CAPSULES);
  });

  it("replaces the measured capsules with an explicit bodyColliders array, and turns them off with false", async () => {
    const { cape, spine } = await mannequinBindPose();
    const source = cape();
    const measured = measureBodyCapsules(source);
    expect(measured.length).toBeGreaterThan(1);
    const explicit = { bone: spine, end: new Vector3(0, 0.2, 0), radius: 0.42 };
    const override = createSkinnedCloth(source, { bodyColliders: [explicit] });
    expect(override.capsules).toHaveLength(1);
    expect(override.capsules[0]).toBe(explicit);
    const replaced = new SoftBody3D(source, { bodyColliders: [explicit] });
    expect(replaced.debug().bodyCapsules).toBe(1);
    const auto = new SoftBody3D(source, {});
    expect(auto.debug().bodyCapsules).toBe(measured.length);
    const off = new SoftBody3D(source, { bodyColliders: false });
    expect(off.debug().bodyCapsules).toBe(0);
  });
});

describe("skinnedWorldPosition", () => {
  it("matches three's applyBoneTransform on a posed skeleton", () => {
    const { cape, chest, root } = character();
    chest.rotation.set(0.4, 0.3, -0.2);
    root.position.set(1, 0, 2);
    root.updateMatrixWorld(true);
    cape.skeleton.update();
    for (const v of [0, 7, 20]) {
      // SkinnedMesh.getVertexPosition already skins; applyBoneTransform takes the raw position.
      const raw = new Vector3().fromBufferAttribute(cape.geometry.getAttribute("position"), v);
      const expected = cape.applyBoneTransform(v, raw).applyMatrix4(cape.matrixWorld);
      expect(skinnedWorldPosition(cape, v, new Vector3()).distanceTo(expected)).toBeLessThan(1e-6);
    }
  });
});

describe("skinned cloth fixes", () => {
  it("never puts a body capsule on the cloth's own bones, even when another mesh is skinned to them", () => {
    const { scene, root, capeBone, cape } = character();
    // An outline shell skinned to the same cape bone, big enough to pass the MinBoneSize and vertex-count rules.
    const shell = new SkinnedMesh(
      skin(new CylinderGeometry(0.2, 0.2, 0.6, 24, 6).translate(0, 1.5, -0.25), 3),
      new MeshStandardNodeMaterial(),
    );
    root.add(shell);
    shell.bind(cape.skeleton);
    root.updateMatrixWorld(true);
    const bones = (list: ReadonlyArray<{ readonly bone: unknown }>) => list.map((c) => c.bone);
    expect(bones(measureBodyCapsules(cape))).toContain(capeBone);
    expect(bones(measureBodyCapsules(cape, 16, [], 0, new Set([capeBone])))).not.toContain(
      capeBone,
    );
    const cloth = new SoftBody3D(cape, {});
    scene.add(cloth);
    expect(cloth.debug()).toMatchObject({ bodyCapsules: 1 }); // the body on the chest; none on CapeL0
  });

  it("ignores quantised dust weights when it collects pin bones", () => {
    const { root, hips, chest, capeBone, cape } = character();
    const dust = Array.from({ length: 10 }, () => {
      const bone = new Bone();
      chest.add(bone);
      return bone;
    });
    root.updateMatrixWorld(true);
    cape.bind(new Skeleton([hips, chest, capeBone, ...dust]));
    const count = cape.geometry.getAttribute("position").count;
    const index = cape.geometry.getAttribute("skinIndex");
    const weight = cape.geometry.getAttribute("skinWeight");
    for (let v = 0; v < count; v++) {
      index.setXYZW(v, 2, 3 + (v % dust.length), 0, 0);
      weight.setXYZW(v, 0.9999, 0.0001, 0, 0);
    }
    const half = new Array<number>(count).fill(0.5).map((m, v) => (v < 5 ? 1 : m));
    expect(() => new SoftBody3D(cape, { cloth: half, bodyColliders: false })).not.toThrow();
  });

  it("shades the cloth from its simulated surface: the material's normal node reads the particle positions", () => {
    const { scene, cape } = character();
    // What GLTFLoader gives.
    cape.material = new MeshStandardMaterial() as unknown as MeshStandardNodeMaterial;
    const cloth = new SoftBody3D(cape, { bodyColliders: false });
    scene.add(cloth);
    expect((cloth.material as MeshStandardNodeMaterial).normalNode).not.toBeNull();
    // Build the normal into a kernel: it loops over the particle's triangles and reads the positions buffer.
    const state = createSkinnedCloth(cape, { bodyColliders: false });
    const out = instancedArray(1, "vec3");
    const kernel = Fn(() => {
      out.element(instanceIndex).assign(normalize(state.normalAt(uint(0))));
    })().compute(1);
    const gpu = {
      contextNode: context(),
      backend: {
        capabilities: { getUniformBufferLimit: () => 65_536 },
        compatibilityMode: false,
        device: {},
        utils: {},
      },
      hasCompatibility: () => true,
      hasFeature: () => false,
      debug: { diagnostics: { keywords: false } },
    };
    const builder = new WGSLNodeBuilder(null as never, gpu as never) as unknown as {
      build(): void;
      computeShader: string;
    };
    Reflect.set(builder, "compute", kernel);
    builder.build();
    expect(builder.computeShader).toMatch(/for\s*\(/);
    expect(builder.computeShader).toMatch(/cross\(/);
  });

  it("builds a binary cloth mask from bone names: 1 where no ticked bone weighs in, 0 elsewhere", () => {
    const { chest, capeBone, cape } = character();
    const weight = cape.geometry.getAttribute("skinWeight");
    const index = cape.geometry.getAttribute("skinIndex");
    // Vertex 0 blends chest with 0.4 of the cape bone, vertex 1 carries 1e-4 of dust on the cape bone.
    index.setXYZW(0, 1, 3, 0, 0);
    weight.setXYZW(0, 0.6, 0.4, 0, 0);
    index.setXYZW(1, 1, 3, 0, 0);
    weight.setXYZW(1, 0.9999, 0.0001, 0, 0);
    capeBone.name = "CapeL0"; // a glTF always names its bones
    chest.name = "Chest";
    const picked = clothMaskFromBones(cape, ["CapeL0"]);
    expect(picked[0]).toBe(0);
    expect(picked[1]).toBe(1); // dust does not count
    expect(picked[2]).toBe(0); // the rest of the cape is skinned to the cape bone
    expect([...new Set(picked)].sort()).toEqual([0, 1]);
    expect(clothMaskFromBones(cape, ["Chest"]).every((m) => m === 0 || m === 1)).toBe(true);
  });

  it("reads the lab's export from userData.tn_cloth when no options are given, or with fromUserData", () => {
    const { scene, capeBone, cape } = character();
    capeBone.name = "CapeL0";
    // The cape's top row hangs from the chest; the rest rides the cape bone.
    const skinIndex = cape.geometry.getAttribute("skinIndex");
    const at = cape.geometry.getAttribute("position");
    for (let v = 0; v < at.count; v++) if (at.getY(v) > 1.79) skinIndex.setX(v, 1);
    cape.userData.tn_cloth = JSON.stringify({
      model: "hero.glb",
      mesh: "Cape",
      clothBones: ["CapeL0"],
      clip: "Run",
      moveSpeed: 3.15,
      options: { bendStiffness: 0.4, density: 0.5, tethers: 0, bogus: 9, substeps: 3 },
    });
    const stored = clothSettingsFromUserData(cape);
    expect(stored?.options).toEqual({
      bendStiffness: 0.4,
      density: 0.5,
      tethers: false,
      substeps: 3,
    });
    const resolved = resolveClothOptions(cape, undefined);
    expect(resolved).toMatchObject({
      bendStiffness: 0.4,
      density: 0.5,
      tethers: false,
      substeps: 3,
    });
    expect((resolved.cloth as Float32Array).length).toBe(
      cape.geometry.getAttribute("position").count,
    );
    // Explicit options win, and only fromUserData merges the stored ones in.
    expect(resolveClothOptions(cape, { fromUserData: true, density: 0.9 })).toMatchObject({
      bendStiffness: 0.4,
      density: 0.9,
    });
    expect(resolveClothOptions(cape, { density: 0.9 })).toEqual({ density: 0.9 });
    const cloth = new SoftBody3D(cape, { bodyColliders: false, fromUserData: true });
    scene.add(cloth);
    expect(cloth.debug()).toMatchObject({ skinned: true, substeps: 3, maskSource: "array" });
    // No stored settings: no options is an empty set, but asking for them is an error.
    cape.userData = {};
    expect(resolveClothOptions(cape, undefined)).toEqual({});
    expect(() => resolveClothOptions(cape, { fromUserData: true })).toThrow(/userData\.tn_cloth/);
    cape.userData.tn_cloth = { options: { friction: 0.3 } }; // an object works as well as a string
    expect(clothSettingsFromUserData(cape)?.options).toEqual({ friction: 0.3 });
  });

  it("starts the first step from the pose the character is in then, at rest, not the pose it had at construction", () => {
    const { root, cape } = character();
    const cloth = createSkinnedCloth(cape, { bodyColliders: false });
    const x = cloth.positions.value.array as Float32Array;
    const built = Float32Array.from(x);
    // The game places the character after the cloth is built: 2 m sideways, turned a quarter.
    root.position.set(2, 0, -1);
    root.rotation.y = Math.PI / 2;
    root.updateMatrixWorld(true);
    cloth.step(() => undefined);
    cape.skeleton.update();
    const point = new Vector3();
    const first = cloth.originalToUnique.value.array as Uint32Array;
    let moved = 0;
    for (let original = 0; original < first.length; original++) {
      const unique = first[original] as number;
      skinnedWorldPosition(cape, original, point);
      expect(x[unique * 3]).toBeCloseTo(point.x, 5);
      expect(x[unique * 3 + 1]).toBeCloseTo(point.y, 5);
      expect(x[unique * 3 + 2]).toBeCloseTo(point.z, 5);
      moved += Math.abs((built[unique * 3] as number) - point.x);
    }
    expect(moved).toBeGreaterThan(1); // the construction pose really was elsewhere
    // A later step leaves the particles to the solver: it does not re-measure the rest pose.
    root.position.x += 0.1;
    root.updateMatrixWorld(true);
    const before = Float32Array.from(x);
    cloth.step(() => undefined);
    expect([...x]).toEqual([...before]);
  });

  it("puts every particle at rest on the GPU on the first step only, without counting a reset", () => {
    // On a real GPU the CPU rest copy does not reach buffers the warm-up compute owns; the carry
    // pass's rest flag is the path reset() proves, so the first step raises it too.
    const { root, cape } = character();
    const cloth = createSkinnedCloth(cape, { bodyColliders: false });
    root.position.set(2, 0, -1);
    root.updateMatrixWorld(true);
    cloth.step(() => undefined);
    expect((cloth.carry.array[3] as Vector4).y).toBe(1);
    expect(cloth.resets).toBe(0);
    expect(cloth.lastReset).toBeUndefined();
    root.position.x += 0.1;
    root.updateMatrixWorld(true);
    cloth.step(() => undefined);
    expect((cloth.carry.array[3] as Vector4).y).toBe(0);
  });

  it("measures the rest pose from current bone matrices when the bones have not been updated yet", () => {
    const { root, cape } = character();
    root.position.x += 3; // moved by the game, no updateMatrixWorld yet: every bone matrix is stale
    const cloth = createSkinnedCloth(cape, { bodyColliders: false });
    cape.skeleton.update();
    const point = new Vector3();
    const x = cloth.positions.value.array as Float32Array;
    const unique = (cloth.originalToUnique.value.array as Uint32Array)[0] as number;
    skinnedWorldPosition(cape, 0, point);
    expect(x[unique * 3]).toBeCloseTo(point.x, 5);
    expect(point.x).toBeGreaterThan(2.5);
  });
});

describe("SoftBody3D on a SkinnedMesh", () => {
  it("simulates in world space with auto capsules, hides the source and dispatches the whole frame as one kernel", () => {
    const { scene, cape } = character();
    const cloth = new SoftBody3D(cape, { substeps: 4 });
    scene.add(cloth);
    expect(cape.visible).toBe(false);
    expect(cloth.debug()).toMatchObject({
      skinned: true,
      maskSource: "color.r",
      bodyCapsules: 1,
      substeps: 4,
      singleDispatch: true,
    });
    // PRD-913: carry, every substep, every colour sweep and the finalize are one kernel in one compute call.
    expect(cloth.warmupNodes).toHaveLength(1);
    const dispatched: unknown[] = [];
    cloth.process(renderer(dispatched));
    expect(dispatched).toHaveLength(1);
    expect(dispatched.flat()).toHaveLength(1);
    cloth.process(renderer(dispatched));
    expect(dispatched).toHaveLength(2);
  });

  it("keeps one compute call per substep above 256 particles, and when singleDispatch is false", () => {
    const { scene, cape } = character([4, 6]);
    const forced = new SoftBody3D(cape, { substeps: 4, singleDispatch: false });
    scene.add(forced);
    expect(forced.debug()).toMatchObject({ singleDispatch: false });
    expect(forced.warmupNodes).toHaveLength(5);
    const dispatched: unknown[] = [];
    forced.process(renderer(dispatched));
    // One compute call per substep, so the renderer uploads uniforms 4 times, not 13.
    expect(dispatched).toHaveLength(4);
    expect(dispatched.flat()).toHaveLength(1 + 3 * 4);

    const big = character([20, 15]);
    expect(big.cape.geometry.getAttribute("position").count).toBeGreaterThan(256);
    const cloth = new SoftBody3D(big.cape, { substeps: 4 });
    big.scene.add(cloth);
    expect(cloth.debug()).toMatchObject({ singleDispatch: false });
    const bigDispatched: unknown[] = [];
    cloth.process(renderer(bigDispatched));
    expect(bigDispatched).toHaveLength(4);
    expect(() => new SoftBody3D(character([20, 15]).cape, { singleDispatch: true })).toThrow(/256/);
  });

  it("adds two ping-pong passes per substep for each extra pair of iterations, and rejects an odd count", () => {
    const { scene, cape } = character();
    const cloth = new SoftBody3D(cape, { substeps: 4, iterations: 4, singleDispatch: false });
    scene.add(cloth);
    const dispatched: unknown[] = [];
    cloth.process(renderer(dispatched));
    expect(dispatched).toHaveLength(4);
    expect(dispatched.flat()).toHaveLength(1 + 5 * 4);
    expect(
      () => new SoftBody3D(character().cape, { iterations: 3, singleDispatch: false }),
    ).toThrow(/even/);
    // Gauss-Seidel sweeps do not ping-pong, so the one-dispatch path takes any count.
    expect(() => new SoftBody3D(character().cape, { iterations: 3 })).not.toThrow();
    // One sweep is Chaos's stock count; the Jacobi path cannot ping-pong it, and 2.5 is no count.
    expect(() => new SoftBody3D(character().cape, { iterations: 1 })).not.toThrow();
    expect(
      () => new SoftBody3D(character().cape, { iterations: 1, singleDispatch: false }),
    ).toThrow(/even, at least 2/);
    expect(() => new SoftBody3D(character().cape, { iterations: 2.5 })).toThrow(/integer/);
  });

  it("reports a teleport when the reference bone jumps past the auto distance, and a manual reset", () => {
    const { scene, root, cape } = character();
    const cloth = new SoftBody3D(cape, { bodyColliders: false });
    scene.add(cloth);
    const r = renderer([]);
    cloth.process(r);
    root.position.x += 8;
    root.updateMatrixWorld(true);
    cloth.process(r);
    expect(cloth.lastReset).toBe("teleport");
    cloth.reset();
    cloth.process(r);
    expect(cloth.lastReset).toBe("manual");
  });

  it("reads the scene's WindField3D every step, and an explicit wind option overrides it", () => {
    const { scene, cape } = character();
    const field = new WindField3D([4, 0, 1]);
    scene.add(field);
    const cloth = new SoftBody3D(cape, { bodyColliders: false });
    scene.add(cloth);
    cloth.process(renderer([]));
    expect(cloth.wind.toArray()).toEqual([4, 0, 1]);
    field.velocity.set(-2, 0, 0);
    cloth.process(renderer([]));
    expect(cloth.wind.toArray()).toEqual([-2, 0, 0]);
    const fixed = new SoftBody3D(character().cape, { bodyColliders: false, wind: [1, 0, 0] });
    scene.add(fixed);
    fixed.process(renderer([]));
    expect(fixed.wind.toArray()).toEqual([1, 0, 0]);
  });

  it("brings the pin bones to this step's pose before skinning the pins", () => {
    const { scene, root, chest, cape } = character();
    const cloth = new SoftBody3D(cape, { bodyColliders: false });
    scene.add(cloth);
    cloth.process(renderer([]));
    root.position.x += 0.5; // moved by the game, not yet drawn: chest.matrixWorld is stale
    cloth.process(renderer([]));
    expect(chest.matrixWorld.elements[12]).toBeCloseTo(0.5);
  });

  it("fails closed when nothing pins the cloth or when it is not at the scene root", () => {
    const { scene, root, cape } = character();
    expect(() => new SoftBody3D(cape, { cloth: new Array(35).fill(0) })).toThrow(
      /no vertex with mask 1/,
    );
    const cloth = new SoftBody3D(cape, {});
    root.add(cloth);
    expect(() => cloth.process(renderer([]))).toThrow(/scene root/);
    void scene;
  });

  it("ignores a stretched readback sample when extremeDeformationEdgeRatio is off", async () => {
    const { scene, cape } = character();
    const cloth = new SoftBody3D(cape, { bodyColliders: false, readbackEveryFrames: 1 });
    scene.add(cloth);
    const r = samplingRenderer(() => stretchedCape(cape, 100).buffer);
    cloth.process(r);
    await new Promise((resolve) => setTimeout(resolve, 0));
    cloth.process(r);
    expect(cloth.lastReset).toBeUndefined();
    expect(cloth.debug().resets).toBe(0);
  });

  it("resets to the rest pose when an edge stretches past the ratio, once per landed sample", async () => {
    const { scene, cape } = character();
    const cloth = new SoftBody3D(cape, {
      bodyColliders: false,
      extremeDeformationEdgeRatio: 2,
      readbackEveryFrames: 1,
    });
    scene.add(cloth);
    const r = samplingRenderer(() => stretchedCape(cape, 100).buffer);
    const logs: string[] = [];
    const info = vi.spyOn(console, "info").mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    try {
      cloth.process(r);
      await new Promise((resolve) => setTimeout(resolve, 0));
      cloth.process(r);
    } finally {
      info.mockRestore();
    }
    expect(cloth.lastReset).toBe("extremeDeformation");
    expect(cloth.debug().resets).toBe(1);
    expect(
      logs.some((line) =>
        /^TN_SOFTBODY_RESET cause=extremeDeformation ratio=\d+\.\d{3} threshold=2$/.test(line),
      ),
    ).toBe(true);
    cloth.process(r);
    expect(cloth.debug().resets).toBe(1);
  });

  it("keeps a rest-pose sample: every edge reads its rest length in the readback's vertex order", async () => {
    const { scene, cape } = character();
    const cloth = new SoftBody3D(cape, {
      bodyColliders: false,
      extremeDeformationEdgeRatio: 1.01,
      readbackEveryFrames: 1,
    });
    scene.add(cloth);
    const r = samplingRenderer(() => stretchedCape(cape, 0).buffer);
    cloth.process(r);
    await new Promise((resolve) => setTimeout(resolve, 0));
    cloth.process(r);
    expect(cloth.lastReset).toBeUndefined();
    expect(cloth.debug().resets).toBe(0);
  });

  it("fails closed on a ratio at or below 1, a non-finite ratio, or no readback", () => {
    expect(
      () =>
        new SoftBody3D(character().cape, {
          extremeDeformationEdgeRatio: 1,
          readbackEveryFrames: 1,
        }),
    ).toThrow(/greater than 1/);
    expect(
      () =>
        new SoftBody3D(character().cape, {
          extremeDeformationEdgeRatio: Number.NaN,
          readbackEveryFrames: 1,
        }),
    ).toThrow(/finite number/);
    expect(() => new SoftBody3D(character().cape, { extremeDeformationEdgeRatio: 2 })).toThrow(
      /readbackEveryFrames/,
    );
  });
});
