import { BoxGeometry, Matrix4, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { buildPatchPreview, choosePatchPreview } from "../../assets/src/lod/patch-preview.js";
import {
  bakeKnitAtlas,
  bakeMandrelJewelry,
  createHosieryGrip,
  createKnitDamage,
  fittedHosiery,
  garmentBinder,
  importCustomGarmentGlb,
  jewelryContactAtlas,
  knitMipmaps,
  silverJewelry,
  toeEnvelope,
  toeTracker,
} from "../src/clothing/tailored/index.js";
import { chunks, writeGlb } from "../src/rig/sparse.js";

function bodyBox() {
  const geometry = new BoxGeometry(1, 1, 1);
  const positions = new Float32Array(geometry.getAttribute("position").array);
  const joints = new Uint16Array((positions.length / 3) * 4);
  const weights = Float32Array.from(joints, (_, i) => (i % 4 === 0 ? 1 : 0));
  return { positions, triangles: Uint32Array.from(geometry.index?.array ?? []), joints, weights };
}

describe("hosiery and jewelry", () => {
  it("clips hosiery to a selected height, follows skin and resolves local pulls", () => {
    const body = bodyBox();
    const shell = fittedHosiery(body, 0, 0.002);
    expect(shell.triangles.length).toBeGreaterThan(0);
    const posed = body.positions.map((v, i) => v + (i % 3 === 1 ? 0.1 : 0));
    const front = shell.project(posed);
    for (let i = 1; i < front.length; i += 3) expect(front[i]).toBeLessThanOrEqual(0.103);
    const grip = createHosieryGrip(front, shell.triangles, 0, 0.3);
    const pulled = grip.pull(new Vector3(0, 0.04, 0), 0.2);
    expect(pulled[1]).toBeGreaterThan(front[1] ?? Number.NaN);
    expect(pulled[4]).toBe(front[4]);
  });

  it("tracks a dynamically curled set of toes with 189 support directions", () => {
    const toe = Float32Array.of(-0.03, -0.02, 0.06, 0.03, 0.02, 0.09, 0, 0.05, 0.08, 0, 0, 0);
    const frame = new Matrix4();
    const envelope = toeEnvelope(toe, frame, 0.002);
    expect(envelope.support).toHaveLength(189);
    const curled = toe.map((value, i) => (i % 3 === 2 ? value * 1.25 : value));
    expect(toeEnvelope(curled, frame, 0.002).cast(new Vector3(0, 0, 1)).z).toBeGreaterThan(
      envelope.cast(new Vector3(0, 0, 1)).z,
    );
  });

  it("generates damage, repair and mip levels without image assets", () => {
    const state = createKnitDamage();
    const clean = bakeKnitAtlas(64, 32, state.marks);
    const index = state.add({ u: 0.5, v: 0.55, width: 0.15, length: 0.35, seed: 7 });
    const torn = bakeKnitAtlas(64, 32, state.marks);
    expect(torn.filter((c, i) => i % 4 === 3 && c === 0).length).toBeGreaterThan(0);
    expect(knitMipmaps(torn, 64, 32).map((mip) => mip.length)).toEqual([
      8192, 2048, 512, 128, 32, 8, 4,
    ]);
    state.remove(index);
    expect(bakeKnitAtlas(64, 32, state.marks)).toEqual(clean);
    for (let i = 0; i < 128; i++) state.add({ u: 0, v: 0, width: 0.1, length: 0.2, seed: i });
    expect(() => state.add({ u: 0, v: 0, width: 0.1, length: 0.2, seed: 0 })).toThrow();
  });

  it("round trips a self-contained top-4 skinned GLB and retains local offsets", async () => {
    const body = bodyBox();
    const positions = Float32Array.of(0, 0, 0.55, 0.12, 0, 0.55, 0, 0.12, 0.55);
    const triangles = Uint32Array.of(0, 1, 2);
    const bytes = garmentBinder(
      body,
      [
        {
          slot: "fabric",
          positions,
          triangles,
          material: { color: "#444444", metalness: 0, roughness: 0.8, opacity: 1 },
        },
      ],
      [{ name: "body", parent: -1, matrix: new Matrix4() }],
    );
    const { json } = chunks(bytes);
    expect(json.accessors?.filter((a) => a.type === "VEC4")).toHaveLength(2);
    expect(json.nodes?.find(({ name }) => name === "body")?.children).toBeUndefined();
    const [piece] = await importCustomGarmentGlb(body, bytes);
    expect(piece?.triangles).toEqual(triangles);
    const morphed = body.positions.map((value, i) => (i % 3 === 2 ? 2 * value : value));
    expect(piece?.project(morphed)[2]).toBeCloseTo(1.05);
    await expect(
      importCustomGarmentGlb(
        body,
        writeGlb(
          {
            asset: { version: "2.0" },
            images: [{ uri: "https://example.invalid/map.png" }],
          },
          new Uint8Array(0),
        ),
      ),
    ).rejects.toThrow(/embedded/);
  });

  it("rejects cyclic custom garment scenes before loading geometry", async () => {
    const malformed = writeGlb(
      {
        asset: { version: "2.0" },
        scenes: [{ nodes: [0] }],
        nodes: [{ children: [1] }, { children: [0] }],
      },
      new Uint8Array(0),
    );
    await expect(importCustomGarmentGlb(bodyBox(), malformed)).rejects.toThrow(/cyclic/i);
  });

  it("keeps a rigid bore under toe curl and packs shadows into one atlas", () => {
    const neutral = { base: new Vector3(), tip: new Vector3(0, 0, 1), up: new Vector3(0, 1, 0) };
    const posed = { ...neutral, tip: new Vector3(0, -1, 1) };
    const frame = toeTracker(neutral, posed);
    expect(
      new Vector3(0, 0, 1).transformDirection(frame).dot(posed.tip.clone().normalize()),
    ).toBeCloseTo(1);
    expect(frame.determinant()).toBeCloseTo(1);
    const designs = silverJewelry.designs.map((design) => bakeMandrelJewelry(design));
    expect(designs).toHaveLength(4);
    expect(
      designs.every(
        (design) => design.positions.every(Number.isFinite) && design.indices.length > 0,
      ),
    ).toBe(true);
    const atlas = jewelryContactAtlas(designs.map((design) => ({ design, matrix: frame })));
    expect(atlas.samplers).toBe(1);
    expect(atlas.pixels.length).toBe(1024 * 256 * 4);
    expect(atlas.pixels.some((value) => value > 0)).toBe(true);
    expect(atlas.sample(new Vector3(5, 5, 5))).toBe(0);
    const ring = designs[3];
    if (!ring) throw new Error("Missing silver ring");
    const ringAtlas = jewelryContactAtlas([{ design: ring, matrix: frame }]);
    expect(ringAtlas.sample(new Vector3(0, 0, ring.bore).applyMatrix4(frame))).toBeGreaterThan(0.8);
    expect(
      new Vector3(0, -1, 1).applyMatrix4(atlas.jewelryToLocal[0] ?? new Matrix4()).y,
    ).toBeCloseTo(0);
  });

  it("wraps a full negative turn within its own contact atlas row", () => {
    const [base] = silverJewelry.designs;
    if (!base) throw new Error("Missing silver cuff");
    const normalized = bakeMandrelJewelry({ ...base, fit: { ...base.fit, turn: 0 } });
    const rotated = bakeMandrelJewelry({ ...base, fit: { ...base.fit, turn: -360 } });
    const matrix = new Matrix4();
    const a = jewelryContactAtlas([{ design: normalized, matrix }]);
    const b = jewelryContactAtlas([{ design: rotated, matrix }]);
    expect(a.pixels.every((value, i) => value === b.pixels[i])).toBe(true);
  });

  it("keeps a 2,048-triangle preview cap and applies 20% switching hysteresis", async () => {
    const side = 34;
    const positions = Float32Array.from({ length: side * side * 3 }, (_, i) =>
      i % 3 === 0
        ? (Math.floor(i / 3) % side) * 0.002
        : i % 3 === 1
          ? Math.floor(i / 3 / side) * 0.002
          : 0,
    );
    const triangles: number[] = [];
    for (let y = 0; y < side - 1; y++)
      for (let x = 0; x < side - 1; x++) {
        const a = y * side + x;
        triangles.push(a, a + 1, a + side, a + 1, a + side + 1, a + side);
      }
    const master = Uint32Array.from(triangles);
    const patches = await buildPatchPreview(positions, master);
    expect(patches.map((p) => p.count / 3)).toEqual([2048, 130]);
    const patch = patches[0];
    const first = patch?.levels[0];
    if (!patch || !first) throw new Error("Missing first preview level");
    expect(first.indices.length).toBeLessThan(patch.count);
    const density = 0.9 / first.error;
    expect(choosePatchPreview(patch, density, 1, -1)).toBe(-1);
    expect(choosePatchPreview(patch, density, 1, 0)).toBeGreaterThanOrEqual(0);
    expect(Array.from(master)).toEqual(triangles);
  });
});
