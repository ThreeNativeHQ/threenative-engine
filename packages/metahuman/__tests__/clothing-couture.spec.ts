import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { bakeLayerLight, createSuntunic, createSunveil } from "../src/clothing/patterns/index.js";

const neutral = {
  pelvis: new Vector3(0, 0.935, 0),
  spine: new Vector3(0, 1.281, 0),
  head: new Vector3(0, 1.525, 0),
};
function capsuleSurface() {
  const p: number[] = [];
  const indices: number[] = [];
  const around = 24;
  for (let j = 0; j <= 48; j++) {
    const y = 0.78 + (0.89 * j) / 48;
    const head = y > 1.45;
    const cap = head ? Math.sqrt(Math.max(0, 1 - ((y - 1.56) / 0.113) ** 2)) : 1;
    for (let i = 0; i < around; i++) {
      const a = (2 * Math.PI * i) / around;
      if (j) {
        const a = (j - 1) * around + i;
        const b = (j - 1) * around + ((i + 1) % around);
        indices.push(a, b, b + around, a, b + around, a + around);
      }
      p.push(
        Math.sin(a) * (head ? 0.077 * cap : 0.138),
        y,
        Math.cos(a) * (head ? 0.097 * cap : 0.079),
      );
    }
  }
  return { positions: Float32Array.from(p), indices: Uint32Array.from(indices) };
}

const body = { ...neutral, ...capsuleSurface() };

describe("draped couture", () => {
  it("keeps a rectangular wrap tensioned through ±40° head rotation with a continuous following train", () => {
    const wrap = createSunveil(body);
    const withoutHistory = createSunveil(body, { longWrap: true });
    const train = wrap.mesh.groups.find((group) => group.slot === "train");
    if (!train) throw new Error("Missing train group");
    const hem = (wrap.mesh.indices[train.start + train.count - 1] as number) * 3;
    let previous: Float32Array | undefined;
    let lag = 0;
    let motion = 0;
    for (let frame = 0; frame <= 96; frame++) {
      const angle = (frame * Math.PI) / 48;
      const offset = new Vector3(0.04 * Math.sin(angle), 0, 0.03 * (1 - Math.cos(angle)));
      const pose = {
        head: neutral.head.clone().add(offset),
        spine: neutral.spine.clone().add(offset),
        pelvis: neutral.pelvis.clone().add(offset),
        headRotation: new Quaternion().setFromEuler(
          new Euler(
            (Math.sin(angle) * 40 * Math.PI) / 180,
            (Math.sin(2 * angle) * 40 * Math.PI) / 180,
            0,
          ),
        ),
        positions: body.positions.slice(),
      };
      const point = new Vector3();
      for (let i = 0; i < pose.positions.length; i += 3) {
        point.fromArray(pose.positions, i);
        if (point.y > 1.45)
          point.sub(neutral.head).applyQuaternion(pose.headRotation).add(neutral.head);
        point.add(offset).toArray(pose.positions, i);
      }
      const { maxStrain } = wrap.update(pose, 1 / 60);
      withoutHistory.update(pose, 0);
      const { positions } = wrap.mesh;
      expect(positions.every(Number.isFinite)).toBe(true);
      expect(maxStrain).toBeLessThan(0.2);
      lag = Math.max(
        lag,
        point
          .fromArray(positions, hem)
          .distanceTo(new Vector3().fromArray(withoutHistory.mesh.positions, hem)),
      );
      if (previous) {
        const delta = point
          .fromArray(positions, hem)
          .distanceTo(new Vector3().fromArray(previous, hem));
        expect(delta).toBeLessThan(0.06);
        motion = Math.max(motion, delta);
      }
      previous = positions.slice();
    }
    expect(lag).toBeGreaterThan(0.001);
    expect(motion).toBeGreaterThan(0.001);
  });

  it("keeps the walking wrap outside squared shoulders that the blurred support rounds off", () => {
    // A dress form whose torso widens sharply under the neck, the shape a 9-pass blurred support
    // smooths away. Before the clearance pass the wrap sank 4.5 cm into these shoulders.
    const half = (y: number): [number, number] => {
      if (y > 1.45) {
        const cap = Math.sqrt(Math.max(0, 1 - ((y - 1.56) / 0.113) ** 2));
        return [Math.max(0.05, 0.077 * cap), Math.max(0.05, 0.097 * cap)];
      }
      if (y > 1.4) return [0.05, 0.05];
      const shoulder = Math.exp(-(((y - 1.36) / 0.035) ** 2));
      return [0.138 + 0.06 * shoulder, 0.079 + 0.02 * shoulder];
    };
    const p: number[] = [];
    const indices: number[] = [];
    for (let j = 0; j <= 120; j++) {
      const y = 0.78 + (0.89 * j) / 120;
      const [rx, rz] = half(y);
      for (let i = 0; i < 48; i++) {
        const a = (2 * Math.PI * i) / 48;
        if (j) {
          const k = (j - 1) * 48 + i;
          const l = (j - 1) * 48 + ((i + 1) % 48);
          indices.push(k, l, l + 48, k, l + 48, k + 48);
        }
        p.push(Math.sin(a) * rx, y, Math.cos(a) * rz);
      }
    }
    const form = { positions: Float32Array.from(p), indices: Uint32Array.from(indices) };
    const veil = createSunveil({ ...neutral, ...form });
    const cloth = veil.mesh.groups.filter(
      (group) => group.slot !== "gold" && group.slot !== "sunstone",
    );
    const world = new Matrix4();
    const local = new Matrix4();
    const turn = new Quaternion();
    const point = new Vector3();
    let deepest = 0;
    // Stand, then walk forward at 0.75 m/s with a 1.55 Hz sway and turn left at 0.45 rad/s.
    for (let frame = 0; frame <= 150; frame++) {
      const t = frame / 60;
      const yaw = 0.12 * Math.sin(2 * Math.PI * 1.55 * t) + (frame > 75 ? 0.45 * (t - 1.25) : 0);
      turn.setFromAxisAngle(new Vector3(0, 1, 0), yaw);
      world.compose(new Vector3(0, 0, 0.75 * t), turn, new Vector3(1, 1, 1));
      local.copy(world).invert();
      const positions = form.positions.slice();
      for (let i = 0; i < positions.length; i += 3)
        point.fromArray(positions, i).applyMatrix4(world).toArray(positions, i);
      const { maxStrain } = veil.update(
        {
          positions,
          head: neutral.head.clone().applyMatrix4(world),
          spine: neutral.spine.clone().applyMatrix4(world),
          pelvis: neutral.pelvis.clone().applyMatrix4(world),
          headRotation: turn,
          spineRotation: turn,
          pelvisRotation: turn,
        },
        1 / 60,
      );
      expect(maxStrain).toBeLessThan(0.2);
      for (const group of cloth)
        for (let k = group.start; k < group.start + group.count; k++) {
          point
            .fromArray(veil.mesh.positions, (veil.mesh.indices[k] as number) * 3)
            .applyMatrix4(local);
          // Below the jaw: the hood on the head is the cut's own fit, not this pass's.
          if (point.y < 0.8 || point.y > 1.43) continue;
          const [rx, rz] = half(point.y);
          const inside = 1 - Math.hypot(point.x / rx, point.z / rz);
          if (inside > 0) deepest = Math.max(deepest, inside * Math.min(rx, rz));
        }
    }
    expect(deepest).toBeLessThan(0.0025);
  });

  it("bakes continuous area-weighted trilinear occlusion under a layered cloth", () => {
    const receiver = {
      positions: Float32Array.of(0, 0, 0, 0.01, 0, 0, 0, 0, 0.01),
      indices: Uint32Array.of(0, 2, 1),
    };
    const layer = {
      indices: Uint32Array.of(0, 1, 2, 2, 1, 3),
      positions: Float32Array.of(
        -0.02,
        0.015,
        -0.02,
        0.02,
        0.015,
        -0.02,
        -0.02,
        0.015,
        0.02,
        0.02,
        0.015,
        0.02,
      ),
    };
    const ao = bakeLayerLight(receiver, [layer]);
    expect(ao[0]).toBeGreaterThan(0.05);
    layer.positions[0] = (layer.positions[0] as number) + 0.00001;
    const moved = bakeLayerLight(receiver, [layer]);
    expect(moved[0]).not.toBe(ao[0]);
    expect(Math.abs((moved[0] as number) - (ao[0] as number))).toBeLessThan(0.005);
    expect(bakeLayerLight(receiver, [{ ...layer, opacity: 0 }])).toEqual(new Float32Array(3));
    const tunic = createSuntunic(body);
    expect(tunic.groups.map(({ slot }) => slot)).toEqual(
      expect.arrayContaining(["bodice", "shorts", "peplum", "cascade", "gold", "sunstone"]),
    );
    const wrap = createSunveil(body);
    expect(bakeLayerLight(tunic, [wrap.mesh]).some((value) => value > 0.01)).toBe(true);
  });

  it("cuts a shorter shawl without crushing it to fit an undersized rectangle", () => {
    const short = createSunveil(body, { longWrap: false });
    expect(short.update(body, 0).maxStrain).toBeLessThan(0.2);
    expect(short.mesh.positions.length).toBeLessThan(createSunveil(body).mesh.positions.length);
    const shell = short.mesh.groups.filter(({ slot }) => ["wrap", "hood", "mantle"].includes(slot));
    let torsoSamples = 0;
    let deepest = 1;
    for (const { start, count } of shell) {
      for (const index of short.mesh.indices.subarray(start, start + count)) {
        const x = short.mesh.positions[3 * index] as number;
        const y = short.mesh.positions[3 * index + 1] as number;
        const z = short.mesh.positions[3 * index + 2] as number;
        if (y >= 1.3 && y <= 1.42) {
          deepest = Math.min(deepest, Math.hypot(x / 0.138, z / 0.079));
          torsoSamples++;
        }
      }
    }
    expect(torsoSamples).toBeGreaterThan(0);
    expect(deepest).toBeGreaterThan(0.85);
    const custom = createSunveil(body, { length: 2.3, width: 0.57 });
    expect(custom.update(body, 0).maxStrain).toBeLessThan(0.2);
    expect(() => createSunveil(body, { length: 0.5, width: 0.2 })).toThrow("TN_MH_BAD_DOMAIN");
  });

  it("keeps the suntunic medallion near its cloth and winds the belt and peplum outward", () => {
    const mesh = createSuntunic(body);
    for (const { start, count, slot } of mesh.groups) {
      const indices = mesh.indices.subarray(start, start + count);
      if (slot === "gold" || slot === "sunstone") {
        for (const i of indices)
          expect(Math.abs(mesh.positions[i * 3 + 2] as number)).toBeLessThan(0.5);
      }
      if (slot === "belt" || slot === "peplum") {
        const i = (indices[0] as number) * 3;
        expect(mesh.normals[i + 2]).toBeGreaterThan(0.5);
      }
    }
  });

  it("keeps finish overrides independent of geometry and validates bake options", () => {
    const finish = { color: "#5a4231", roughness: 0.35, maps: { normal: "silk.ktx2" } };
    const base = createSuntunic(body);
    const edited = createSuntunic(body, { materials: { gold: finish } });
    expect(edited.materials.gold).toBe(finish);
    expect(edited.positions).toEqual(base.positions);
    expect(edited.indices).toEqual(base.indices);
    expect(createSuntunic(body, { peplumDrop: 0.4 }).positions).not.toEqual(base.positions);
    expect(() => createSunveil(body, { width: Number.NaN })).toThrow("TN_MH_BAD_DOMAIN");
    expect(() => createSunveil(body, { length: 0 })).toThrow("TN_MH_BAD_DOMAIN");
    expect(() => createSuntunic(body, { materials: { gold: { roughness: 1.2 } } })).toThrow(
      "TN_MH_BAD_DOMAIN",
    );
  });
});
