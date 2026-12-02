import { readFile } from "node:fs/promises";
import sharp from "sharp";
import {
  Box3,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  Raycaster,
  Vector3,
} from "three";
import { describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bakeNarva } from "../src/index.js";
import { wreck } from "../src/narva-dressing.js";
import { NarvaMesh } from "../src/narva-kit.js";
import { buildNarva, resolveNarva } from "../src/narva.js";
import { staticKitMaterials } from "../src/static-kit-mesh.js";

describe("Narva vehicle construction", () => {
  it("leaves the tracked wreck muzzle recessed behind an open rim", () => {
    const kit = new NarvaMesh(1, "summer");
    const add = vi.spyOn(kit, "add");
    wreck(kit, { width: 3.1, height: 2.17, depth: 5.8, floors: 1 }, "tracked-wreck");
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const meshes = add.mock.calls.map(([, geometry]) => new Mesh(geometry, material));
    const ray = new Raycaster(new Vector3(0, 2.17 * 0.73, 2.5), new Vector3(0, 0, -1));
    expect(ray.intersectObjects(meshes)[0]?.distance).toBeGreaterThan(0.4);
    ray.ray.origin.x = 3.1 * 0.042;
    expect(ray.intersectObjects(meshes)[0]?.distance).toBeLessThan(0.25);
  });
  it("keeps the car donor's source atlas at 2048 pixels", async () => {
    const bytes = await readFile(new URL("../scans/narva-car-wreck.glb", import.meta.url));
    const jsonLength = bytes.readUInt32LE(12);
    const gltf = JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength));
    const view = gltf.bufferViews[gltf.images[0].bufferView];
    const start = 28 + jsonLength + view.byteOffset;
    expect(await sharp(bytes.subarray(start, start + view.byteLength)).metadata()).toMatchObject({
      format: "webp",
      width: 2048,
      height: 2048,
    });
  });
  it("wraps track shoes around the end wheels", () => {
    const kit = new NarvaMesh(1, "summer");
    const add = vi.spyOn(kit, "add");
    wreck(kit, { width: 3.1, height: 2.17, depth: 5.8, floors: 1 }, "tracked-wreck");
    const ray = new Raycaster(new Vector3(1.271, 0.43, 4), new Vector3(0, 0, -1), 0, 1.55);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const shoes = add.mock.calls
      .filter(([slot]) => slot === "rust")
      .map(([, geometry]) => new Mesh(geometry, material));
    expect(ray.intersectObjects(shoes).length).toBeGreaterThan(0);
  });
  it("gives painted and corroded metal distinct PBR finishes", async () => {
    const kit = new NarvaMesh(1, "summer");
    kit.box("paint", [1, 1, 1], [0, 0, 0]);
    kit.box("rust", [1, 1, 1], [2, 0, 0]);
    const group = await kit.finish("vehicle-finish", true, "#ffffff");
    const paint = (group.children[0] as Mesh).material as MeshStandardMaterial;
    const rust = (group.children[1] as Mesh).material as MeshStandardMaterial;
    expect(paint.map?.name).not.toEqual(rust.map?.name);
    expect(paint.roughnessMap).toBeTruthy();
    expect(rust.metalnessMap).toBeTruthy();
    expect(rust.metalness).toBeGreaterThan(0.7);
  });
  it.each(["car-wreck", "truck-wreck"])(
    "preserves %s donor atlas and independent dimensions",
    async (id) => {
      const recipe = resolveNarva({
        module: `narva-${id}`,
        out: "",
        width: 2,
        height: 1.5,
        depth: 4.5,
      });
      const group = await buildNarva(recipe);
      const bounds = new Box3().setFromObject(group);
      expect(bounds.min.y).toBeCloseTo(0, 5);
      expect(bounds.max.x - bounds.min.x).toBeCloseTo(2, 5);
      expect(bounds.max.y - bounds.min.y).toBeCloseTo(1.5, 5);
      expect(bounds.max.z - bounds.min.z).toBeCloseTo(4.5, 5);
      expect([...staticKitMaterials(group).keys()]).toEqual(["paint"]);
      expect(group.userData.source.license).toBe("CC-BY-4.0");
      group.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        const material = child.material as MeshStandardMaterial;
        expect(material.map).toBeTruthy();
        expect(material.map?.flipY).toBe(false);
        const uv = child.geometry.getAttribute("uv");
        expect(uv.count).toBe(child.geometry.getAttribute("position").count);
      });
    },
  );
  it.each(["car-wreck", "truck-wreck"])(
    "exports %s atlas and paint overrides without moving the mesh",
    async (id) => {
      const out = await makeTempDir(`tn-narva-${id}`);
      const options = { module: `narva-${id}`, out };
      const [stock] = await bakeNarva(options);
      const [painted] = await bakeNarva({
        ...options,
        materials: { paint: { color: "#447799", roughness: 0.55 } },
      });
      const [solid] = await bakeNarva({ ...options, finish: "solid" });
      if (!stock || !painted || !solid) throw new Error("Missing donor bake");
      const read = async (file: string) => {
        const bytes = await readFile(file);
        return JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
      };
      const a = await read(stock.path);
      const b = await read(painted.path);
      const c = await read(solid.path);
      expect(stock.materialSlots).toEqual(["paint"]);
      expect(a.images.length).toBe(id === "car-wreck" ? 1 : 3);
      expect(a.images.every((image: { mimeType: string }) => image.mimeType === "image/webp")).toBe(
        true,
      );
      expect(a.accessors).toEqual(b.accessors);
      expect(a.nodes).toEqual(b.nodes);
      expect(stock.bounds).toEqual(painted.bounds);
      expect(c.images ?? []).toHaveLength(0);
      expect(a.materials[0].pbrMetallicRoughness.baseColorFactor).not.toEqual(
        b.materials[0].pbrMetallicRoughness.baseColorFactor,
      );
      expect(a.meshes.map((mesh: { primitives: object[] }) => mesh.primitives.length)).toEqual(
        c.meshes.map((mesh: { primitives: object[] }) => mesh.primitives.length),
      );
    },
  );
});
