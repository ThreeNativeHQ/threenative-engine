import { readFile } from "node:fs/promises";
import path from "node:path";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, SphereGeometry } from "three";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import {
  addPart,
  createEmissiveMaterial,
  createPbrMaterial,
  exportProceduralGlb,
  loftSections,
  pbrPreset,
  prepareDonorWithoutMaterials,
} from "../src/bake.js";

function glbJson(bytes: Buffer): {
  asset: Record<string, unknown>;
  materials: { name: string }[];
  meshes: unknown[];
} {
  expect(bytes.readUInt32LE(0)).toBe(0x46546c67);
  return JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
}

describe("@threenative/core/bake", () => {
  it("writes a grounded, merged, procedural-stamped binary glb from Node", async () => {
    const dir = await makeTempDir("tn-bake-");
    const out = path.join(dir, "assets", "lamp.glb");
    const paint = createPbrMaterial(0xcc2222, { metalness: 0.5, name: "paint" });
    const neon = createEmissiveMaterial(0x33ffee, 2, { name: "neon" });
    const root = new Group();
    addPart(root, new BoxGeometry(1, 1, 1), paint, { position: [0, 5.5, 0] });
    addPart(root, new BoxGeometry(1, 1, 1), paint, { position: [2, 6.5, 0] });
    addPart(root, new SphereGeometry(0.5, 8, 6), neon, { position: [0, 7.5, 0] });

    const receipt = await exportProceduralGlb(root, out, { prompt: "test lamp" });

    expect(receipt).toMatchObject({
      drawGroups: 2,
      materials: ["paint", "neon"],
      minY: 0,
      path: out,
    });
    expect(receipt.triangles).toBe(12 + 12 + 80);
    expect(receipt.size[1]).toBeCloseTo(3);
    const json = glbJson(await readFile(out));
    expect(json.asset.extras).toEqual({ tnOrigin: "procedural", tnPrompt: "test lamp" });
    expect(json.meshes).toHaveLength(2);
    expect(json.materials.map(({ name }) => name).sort()).toEqual(["neon", "paint"]);
  });

  it("refuses an empty model and a model outside the bounds", async () => {
    const dir = await makeTempDir("tn-bake-");
    const out = path.join(dir, "x.glb");
    await expect(exportProceduralGlb(new Group(), out, { prompt: "empty" })).rejects.toThrow();
    const root = new Group();
    addPart(root, new BoxGeometry(50, 1, 1), createPbrMaterial(0xffffff));
    await expect(
      exportProceduralGlb(root, out, { prompt: "huge", validateBounds: { max: 10 } }),
    ).rejects.toThrow("outside");
  });

  // PRD-943: 17 bake scripts wrote their own cross-section sweep and 31 wrote their own glass,
  // rubber, alloy, paint or carbon. Both rows below are the shapes the trace repeated.
  it("lofts a hull from cross-sections and writes a loadable procedural glb", async () => {
    const dir = await makeTempDir("tn-bake-");
    const out = path.join(dir, "assets", "car.glb");
    const root = new Group();
    const paint = pbrPreset("paint");
    const rubber = pbrPreset("rubber", { roughness: 0.9 });
    addPart(
      root,
      loftSections(
        [
          { bottom: 0.2, halfWidth: 0.36, top: 0.44, topScale: 0.82, x: 2.02 },
          { bottom: 0.13, halfWidth: 0.81, top: 0.56, topScale: 0.78, x: 1.16 },
          { bottom: 0.3, halfWidth: 0.4, top: 0.5, topScale: 0.9, x: -2.06 },
        ],
        { segments: 16 },
      ),
      createPbrMaterial(paint.color, paint),
      { name: "body" },
    );
    addPart(root, new BoxGeometry(0.4, 0.4, 0.3), createPbrMaterial(rubber.color, rubber), {
      position: [1, 0.2, 0],
    });

    const receipt = await exportProceduralGlb(root, out, { prompt: "lofted car body" });
    const json = glbJson(await readFile(out));

    expect(json.asset.extras).toEqual({ tnOrigin: "procedural", tnPrompt: "lofted car body" });
    expect(json.materials.map(({ name }) => name).sort()).toEqual(["paint", "rubber"]);
    // Two section pairs at 16 segments (64 triangles), two caps (32) and the 12-triangle box.
    expect(receipt.triangles).toBe(108);
    expect(receipt.minY).toBe(0);
  });

  it("closes the hull: one ring of quads per section pair and a cap at each end", () => {
    const sections = [
      { bottom: 0, halfWidth: 1, top: 1, topScale: 0.8, x: 0 },
      { bottom: 0, halfWidth: 1, top: 1, topScale: 0.8, x: 2 },
      { bottom: 0, halfWidth: 1, top: 1, topScale: 0.8, x: 4 },
    ];
    const geometry = loftSections(sections, { segments: 8 });

    // Two pairs of sections at six vertices each, plus two caps of eight triangles.
    expect(geometry.getAttribute("position").count).toBe(2 * 8 * 6 + 2 * 8 * 3);
    const normals = geometry.getAttribute("normal");
    expect(normals.count).toBe(geometry.getAttribute("position").count);
    // Sorted by position, not taken as given: a nose-first list must not build the hull inside out.
    const reversed = loftSections([...sections].reverse(), { segments: 8 });
    expect([...reversed.getAttribute("position").array]).toEqual([
      ...geometry.getAttribute("position").array,
    ]);
  });

  it("refuses a loft it cannot close", () => {
    expect(() => loftSections([], { segments: 8 })).toThrow(/two sections/u);
    expect(() =>
      loftSections([{ bottom: 0, halfWidth: 1, top: 1, topScale: 1, x: 0 }], { segments: 8 }),
    ).toThrow(/two sections/u);
    expect(() =>
      loftSections(
        [
          { bottom: 0, halfWidth: 1, top: 1, topScale: 1, x: 0 },
          { bottom: 0, halfWidth: 1, top: 1, topScale: 1, x: 1 },
        ],
        { segments: 2 },
      ),
    ).toThrow(/segments/u);
  });

  it("presets the five baked finishes from the racing kit's materials, overridable per field", () => {
    expect(pbrPreset("paint")).toEqual({
      color: 0xd93a3a,
      metalness: 0.18,
      name: "paint",
      roughness: 0.3,
    });
    expect(pbrPreset("glass")).toMatchObject({ color: 0x3f5a70, metalness: 0.55, roughness: 0.1 });
    expect(pbrPreset("rubber")).toMatchObject({ color: 0x1a1d22, metalness: 0, roughness: 0.94 });
    expect(pbrPreset("alloy")).toMatchObject({ color: 0xb9c0c8, metalness: 0.86, roughness: 0.26 });
    expect(pbrPreset("carbon")).toMatchObject({
      color: 0x3a3f47,
      metalness: 0.24,
      roughness: 0.46,
    });
    expect(pbrPreset("paint", { color: 0x1166ff }).color).toBe(0x1166ff);
    expect(pbrPreset("paint", { color: 0x1166ff }).roughness).toBe(0.3);
  });

  it("repaints a donor with one material and drops its vertex colours", () => {
    const donor = new Group();
    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
    mesh.geometry.setAttribute("color", mesh.geometry.getAttribute("position").clone());
    donor.add(mesh);
    const base = createPbrMaterial(0x888888, { name: "base" });
    prepareDonorWithoutMaterials(donor, base);
    expect(mesh.material).toBe(base);
    expect(mesh.geometry.getAttribute("color")).toBeUndefined();
  });
});
