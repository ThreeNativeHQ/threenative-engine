import { readFile } from "node:fs/promises";
import { BoxGeometry, Matrix4, Quaternion, SphereGeometry, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import type { IAssetCatalog } from "../../create-threenative/src/asset-library/types.js";
import { loadMomentumBody } from "../src/body/momentum/index.js";
import { bodyClearance } from "../src/clothing/tailored/bind.js";
import {
  bakeTailoredGarment,
  bindGarment,
  describeTailoredGarment,
  fitTailoredGarment,
  garmentBinder,
  tailoredGarments,
  wardrobeAssetCatalog,
} from "../src/clothing/tailored/index.js";
import { nailSkinOverlaps } from "../src/extremities/nail-plate.js";
import { chunks } from "../src/rig/sparse.js";

describe("tailored wardrobe", () => {
  it("builds 33 cuts and two variants and keeps material edits independent of geometry", () => {
    expect(Object.keys(tailoredGarments)).toHaveLength(35);
    for (const id of Object.keys(tailoredGarments) as (keyof typeof tailoredGarments)[]) {
      const neutral = bakeTailoredGarment(id);
      const slot = neutral.parts[0]?.slot;
      if (!slot) throw new Error("Missing primary material slot");
      const descriptor = describeTailoredGarment(id);
      expect(descriptor.materialSlots).toContain(slot);
      expect(descriptor.bakeCall).toBe(`bakeTailoredGarment("${id}")`);
      const edited = bakeTailoredGarment(id, { materials: { [slot]: { roughness: 0.1 } } });
      expect(edited.parts[0]?.material.roughness).toBe(0.1);
      expect(edited.anchors).toEqual(neutral.anchors);
      for (const [index, part] of neutral.parts.entries()) {
        expect(edited.parts[index]?.positions).toEqual(part.positions);
        expect(part.positions.every((value) => Number.isFinite(value) && Math.abs(value) < 3)).toBe(
          true,
        );
        const edges = new Map<string, number>();
        for (let i = 0; i < part.triangles.length; i += 3) {
          for (let edge = 0; edge < 3; edge++) {
            const a = part.triangles[i + edge] ?? -1;
            const b = part.triangles[i + ((edge + 1) % 3)] ?? -1;
            const key = a < b ? `${a}:${b}` : `${b}:${a}`;
            edges.set(key, (edges.get(key) ?? 0) + 1);
          }
        }
        expect([...edges.values()].every((value) => value === 2)).toBe(true);
      }
    }
  });

  it("validates dimensions and exposes independent sleeve and hem controls", () => {
    const base = bakeTailoredGarment("jacket");
    expect(bakeTailoredGarment("jacket", { sleeve: 0.25 }).parts[1]?.positions).not.toEqual(
      base.parts[1]?.positions,
    );
    expect(bakeTailoredGarment("jacket", { hem: 0.75 }).parts[0]?.positions).not.toEqual(
      base.parts[0]?.positions,
    );
    expect(() => bakeTailoredGarment("jacket", { ease: Number.NaN })).toThrow();
    expect(() =>
      bakeTailoredGarment("jacket", { materials: { missing: { roughness: 0 } } }),
    ).toThrow();
  });

  it("transfers skinning and projects offsets through rotation and translation", () => {
    const reference = new BoxGeometry(1, 1, 1);
    const positions = new Float32Array(reference.getAttribute("position").array);
    const triangles = Uint32Array.from(reference.index?.array ?? []);
    const joints = new Uint16Array((positions.length / 3) * 4);
    const weights = new Float32Array(joints.length);
    for (let i = 0; i < weights.length; i += 4) {
      joints.set([1, 2, 3, 4], i);
      weights.set([0.4, 0.3, 0.2, 0.1], i);
    }
    const source = Float32Array.of(0.12, 0.1, 0.55, 0.15, 0.1, 0.55, 0.12, 0.2, 0.55);
    const binding = bindGarment({ positions, triangles, joints, weights }, source);
    expect(Array.from(binding.joints.slice(0, 4))).toEqual([1, 2, 3, 4]);
    expect(binding.weights.slice(0, 4).reduce((a, b) => a + b)).toBeCloseTo(1);
    const transform = (v: Vector3) => v.set(v.z + 1, v.y + 2, -v.x + 3);
    const posed = positions.slice();
    for (let i = 0; i < posed.length; i += 3)
      transform(new Vector3().fromArray(positions, i)).toArray(posed, i);
    const result = binding.project(posed);
    expect(
      new Vector3().fromArray(result).distanceTo(transform(new Vector3().fromArray(source))),
    ).toBeLessThan(1e-6);
  });
});

it("settles a welded Sand garment against neutral and posed skin", () => {
  const geometry = new BoxGeometry(0.33, 0.52, 0.2).translate(0, 1.22, 0);
  const positions = new Float32Array(geometry.getAttribute("position").array);
  const triangles = Uint32Array.from(geometry.index?.array ?? []);
  const joints = new Uint16Array((positions.length / 3) * 4);
  const weights = Float32Array.from(joints, (_, i) => (i % 4 === 0 ? 1 : 0));
  const body = { positions, triangles, joints, weights };
  const fit = fitTailoredGarment("sandTop", body);
  const posed = positions.map((p, i) => (i % 3 === 2 ? p * 1.8 : p));
  const projected = fit.pose(posed);
  expect(projected).toHaveLength(fit.parts.length);
  for (const part of projected) {
    for (let i = 0; i < part.positions.length; i += 3) {
      const x = part.positions[i] ?? 0;
      const y = part.positions[i + 1] ?? 0;
      const z = part.positions[i + 2] ?? 0;
      expect(Math.abs(x) >= 0.16499 || y <= 0.96001 || y >= 1.47999 || Math.abs(z) >= 0.17999).toBe(
        true,
      );
    }
  }
});

it("keeps chain links volumetric with consistent winding around the whole ellipse", () => {
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (const id of ["pendant", "crossChain", "lockChain", "hipChain"] as const) {
    const links = bakeTailoredGarment(id).parts.filter(({ slot }) => slot === "chain");
    expect(links).toHaveLength(35);
    const volumes = links.map(({ positions, triangles }) => {
      let volume = 0;
      for (let i = 0; i < triangles.length; i += 3) {
        a.fromArray(positions, 3 * (triangles[i] ?? 0));
        b.fromArray(positions, 3 * (triangles[i + 1] ?? 0));
        c.fromArray(positions, 3 * (triangles[i + 2] ?? 0));
        volume += a.dot(b.cross(c)) / 6;
      }
      return volume;
    });
    expect(
      volumes.every((v) => Math.abs(v) > 1e-9 && Math.sign(v) === Math.sign(volumes[0] ?? 0)),
    ).toBe(true);
  }
});

it("keeps lens transmission when editing an unrelated material factor", () => {
  const frames = bakeTailoredGarment("glasses", { materials: { lenses: { roughness: 0.3 } } });
  expect(frames.parts.find(({ slot }) => slot === "lenses")?.material.opacity).toBe(0.24);
});

it("places shoe details on each foot and places dress straps over the shoulder", () => {
  for (const id of ["boots", "buckles", "strider", "highTops"] as const) {
    const footwear = bakeTailoredGarment(id);
    const trim = footwear.parts.filter(({ slot }) => slot !== "shell" && slot !== "sole");
    expect(trim.length).toBeGreaterThan(2);
    expect(trim.every(({ positions }) => Math.abs(positions[0] ?? 0) > 0.035)).toBe(true);
  }
  for (const id of ["plaidDress", "slipDress"] as const) {
    const dress = bakeTailoredGarment(id);
    const shoulders = dress.parts.filter(({ slot }) => slot === "straps");
    expect(shoulders).toHaveLength(2);
    expect(
      shoulders.every(({ positions }) => positions.some((y, i) => i % 3 === 1 && y > 1.47)),
    ).toBe(true);
  }
});

it("moves independent feet and blends the uppers from ankle to shin", () => {
  const geometry = new BoxGeometry(0.4, 1, 0.22).translate(0, 0.95, 0);
  const positions = new Float32Array(geometry.getAttribute("position").array);
  const triangles = Uint32Array.from(geometry.index?.array ?? []);
  const joints = new Uint16Array((positions.length / 3) * 4);
  const weights = Float32Array.from(joints, (_, i) => (i % 4 === 0 ? 1 : 0));
  const boots = fitTailoredGarment("boots", { positions, triangles, joints, weights });
  const moved = boots.pose(positions, {
    left: {
      restAnkle: new Vector3(0.1, 0.1, 0),
      posedAnkle: new Vector3(0.15, 0.1, 0),
      ankle: new Quaternion(),
      shin: new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 6),
    },
  });
  const leftSole = moved.find(({ slot, foot }) => slot === "sole" && foot === "left");
  const original = boots.parts.find(({ slot, foot }) => slot === "sole" && foot === "left");
  expect((leftSole?.positions[0] ?? 0) - (original?.positions[0] ?? 0)).toBeCloseTo(0.05);
  expect(moved.find(({ slot, foot }) => slot === "sole" && foot === "right")?.positions).toEqual(
    boots.parts.find(({ slot, foot }) => slot === "sole" && foot === "right")?.positions,
  );
});

it("registers one editable asset descriptor per wardrobe preset", () => {
  const catalog = wardrobeAssetCatalog() satisfies IAssetCatalog;
  expect(catalog.elements.map(({ id }) => id)).toEqual(Object.keys(tailoredGarments));
  for (const { id, materialSlots, bake } of catalog.elements) {
    const controls = catalog.controls.wardrobe.filter(({ only }) => only.includes(id));
    expect(controls.some(({ key, group }) => key === "sleeve" && group === "Fit")).toBe(true);
    expect(bake).toBe(`bakeTailoredGarment("${id}")`);
    for (const slot of materialSlots) {
      expect(controls.find(({ key }) => key === `materials.${slot}.normalMap`)?.type).toBe("text");
    }
  }
});

it("checks master triangles for neutral and posed clearance across two synthetic fitting forms", () => {
  const forms = [
    new SphereGeometry(1, 16, 12).scale(0.17, 0.39, 0.13).translate(0, 1.14, 0),
    new SphereGeometry(1, 16, 12).scale(0.18, 0.43, 0.135).translate(0.016, 1.12, -0.011),
  ];
  for (const form of forms) {
    const positions = new Float32Array(form.getAttribute("position").array);
    const triangles = Uint32Array.from(form.index?.array ?? []);
    const joints = new Uint16Array((positions.length / 3) * 4);
    const weights = new Float32Array(joints.length);
    for (let i = 0; i < joints.length; i += 4) {
      joints.set([0, 1, 2, 3], i);
      weights.set([0.4, 0.3, 0.2, 0.1], i);
    }
    const bones = ["pelvis", "spine_01", "spine_05", "neck_01"].map((name, i) => ({
      name,
      parent: i - 1,
      matrix: i ? new Matrix4().makeTranslation(0, 0.15, 0) : new Matrix4(),
    }));
    const body = { positions, triangles, joints, weights };
    const posed = {
      ...body,
      positions: positions.map((value, i) =>
        i % 3 === 0 ? value + 0.017 : i % 3 === 2 ? value * 1.06 + 0.008 : value,
      ),
    };
    for (const id of Object.keys(tailoredGarments) as (keyof typeof tailoredGarments)[]) {
      const fit = fitTailoredGarment(id, body);
      for (const part of fit.parts)
        expect(nailSkinOverlaps(part, body), `${id} / ${part.slot} / bind`).toBe(false);
      for (const part of fit.pose(posed.positions)) {
        expect(nailSkinOverlaps(part, posed), `${id} / ${part.slot} / pose`).toBe(false);
      }
      const bytes = garmentBinder(body, fit.parts, bones);
      expect(chunks(bytes).json.meshes?.[0]?.primitives).toHaveLength(fit.parts.length);
    }
  }
}, 15_000);

it("keeps footwear ownership stable when editable width crosses the midline", () => {
  for (const id of ["boots", "buckles", "strider", "highTops"] as const) {
    const defaults = bakeTailoredGarment(id);
    const wide = bakeTailoredGarment(id, { ease: 0.15 });
    expect(wide.parts.map(({ foot }) => foot)).toEqual(defaults.parts.map(({ foot }) => foot));
    expect(wide.parts.filter(({ slot, foot }) => slot === "sole" && foot === "right")).toHaveLength(
      1,
    );
  }
});

const closedFront = ["sandTop", "hoodie", "meshTop", "tourTee", "plaidDress", "slipDress"] as const;

it.skipIf(!process.env.TN_WARDROBE_MHR_LOD0)(
  "clears all six closed-front cuts on MHR LOD 0 in bind and stride",
  async () => {
    const bytes = await readFile(process.env.TN_WARDROBE_MHR_LOD0 ?? "");
    const engine = await loadMomentumBody({ bytes });
    const body = {
      positions: engine.evaluate(undefined, "a", { computeNormals: false }).positions.slice(),
      triangles: engine.indices,
      joints: engine.skinIndices,
      weights: engine.skinWeights,
    };
    const stride = {
      ...body,
      positions: engine.evaluate(undefined, "stride", { computeNormals: false }).positions.slice(),
    };
    expect(body.positions.length / 3).toBe(75_666);
    expect(body.triangles.length / 3).toBe(147_274);
    for (const id of closedFront) {
      const fit = fitTailoredGarment(id, body);
      for (const part of fit.parts)
        expect.soft(nailSkinOverlaps(part, body), `${id} / ${part.slot} / bind`).toBe(false);
      for (const part of fit.pose(stride.positions))
        expect.soft(nailSkinOverlaps(part, stride), `${id} / ${part.slot} / stride`).toBe(false);
    }
  },
  120_000,
);

it("lifts overlapping coplanar panels even when their corners are far from skin", () => {
  const triangles = Uint32Array.of(0, 1, 2);
  const skin = {
    positions: Float32Array.of(-0.02, -0.02, 0, 0.02, -0.02, 0, 0, 0.02, 0),
    triangles,
  };
  const panel = { positions: Float32Array.of(-0.2, -0.2, 0, 0.2, -0.2, 0, 0, 0.2, 0), triangles };
  expect(nailSkinOverlaps(panel, skin)).toBe(true);
  bodyClearance(skin.positions, triangles, 0.004)(panel.positions, triangles);
  expect(nailSkinOverlaps(panel, skin)).toBe(false);
});
