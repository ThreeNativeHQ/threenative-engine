import { unzlibSync } from "fflate";
import { DirectionalLight, Matrix4, Mesh, PerspectiveCamera, Scene, Vector2, Vector3 } from "three";
import { lights } from "three/tsl";
import { type Node, WGSLNodeBuilder, WebGPURenderer } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import { createTeethMaterial } from "../../create-threenative/templates/starter/src/render/character/teeth.js";
import {
  bakeEnamelGlb,
  buildDentition,
  createCrownShadows,
  createDentalSurface,
} from "../src/head/dentition/index.js";
import { chunks } from "../src/rig/sparse.js";

function readPixels(png: Uint8Array) {
  expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const data = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect(data.getUint32(16)).toBe(512);
  expect(data.getUint32(20)).toBe(512);
  expect(data.getUint8(25)).toBe(6);
  const idatLength = data.getUint32(33);
  const scan = unzlibSync(png.subarray(41, 41 + idatLength));
  const out = new Uint8Array(512 * 512 * 4);
  for (let y = 0; y < 512; y++) {
    const row = y * 2049;
    expect(scan[row]).toBe(0);
    out.set(scan.subarray(row + 1, row + 2049), y * 2048);
  }
  return out;
}

describe("enamel surface export", () => {
  it("embeds the same 512² albedo, normal and ORM texels used by the live TSL material", () => {
    const shape = buildDentition({ wear: 0.6 });
    const surface = createDentalSurface(shape, { wear: 0.6, plaque: 0.6 });
    const shadows = createCrownShadows(shape);
    const { material } = createTeethMaterial(surface, {
      centre: new Vector3(0, 1.536, 0.12),
      opening: new Vector2(0.018, 0.012),
      crowns: shadows.spheres,
    });
    const { json, bin } = chunks(bakeEnamelGlb(surface));
    const primitive = json.meshes?.[0]?.primitives?.[0];
    expect(primitive).toMatchObject({
      attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, COLOR_0: 3 },
      indices: 4,
      material: 0,
    });
    expect(json.materials).toMatchObject([
      {
        normalTexture: { index: 1 },
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicRoughnessTexture: { index: 2 },
          metallicFactor: 0,
        },
      },
    ]);
    const images = json.images as { bufferView: number; mimeType: string }[];
    const maps = [surface.map, surface.normalMap, surface.roughnessMap];
    expect([material.map, material.normalMap, material.roughnessMap]).toEqual(maps);
    expect(images).toHaveLength(maps.length);
    images.forEach(({ bufferView, mimeType }, i) => {
      const view = json.bufferViews?.[bufferView];
      if (!view || view.byteOffset === undefined || view.byteLength === undefined)
        throw new Error("Missing embedded image");
      expect(mimeType).toBe("image/png");
      expect(view.byteOffset % 4).toBe(0);
      const decoded = readPixels(bin.subarray(view.byteOffset, view.byteOffset + view.byteLength));
      const rgba = (maps[i]?.image as { data: Uint8Array }).data;
      expect(decoded.every((byte, at) => byte === rgba[at])).toBe(true);
      const channel = i === 0 ? 0 : 1;
      expect(decoded.some((byte, at) => at % 4 === channel && byte !== decoded[channel])).toBe(
        true,
      );
    });
    expect(
      surface.geometry.getAttribute("uv").array.every((value) => value >= 0 && value <= 1),
    ).toBe(true);
    expect(material.metalness).toBe(0);

    const renderer = new WebGPURenderer({ canvas: new EventTarget() as HTMLCanvasElement });
    Reflect.set(renderer.backend, "renderer", renderer);
    vi.spyOn(
      Reflect.get(renderer.backend, "capabilities"),
      "getUniformBufferLimit",
    ).mockReturnValue(65_536);
    vi.spyOn(renderer, "hasFeature").mockReturnValue(false);
    Reflect.set(renderer, "hasCompatibility", () => true);
    Reflect.set(renderer, "_bindings", { getSharedBindGroup: (group: unknown) => group });
    const object = new Mesh(surface.geometry, material);
    const light = new DirectionalLight();
    const scene = new Scene();
    scene.add(object, light);
    const builder = new WGSLNodeBuilder(object, renderer) as unknown as {
      camera: PerspectiveCamera;
      scene: Scene;
      lightsNode: Node;
      build(): void;
      vertexShader: string;
      fragmentShader: string;
    };
    builder.camera = new PerspectiveCamera();
    builder.scene = scene;
    builder.lightsNode = lights([light]);
    builder.build();
    expect(builder.vertexShader).toMatch(/array<\s*vec4<f32>,\s*28\s*>/u);
    expect(builder.fragmentShader).toMatch(/smoothstep\(\s*0\.55,\s*1\.45,/u);
    expect(builder.fragmentShader).toContain("cameraWorldMatrix");
    material.dispose();
    surface.dispose();
  });

  it("updates exactly the lower fourteen nonzero shadow spheres on jaw motion", () => {
    const shape = buildDentition();
    const shadow = createCrownShadows(shape);
    const surface = createDentalSurface(shape);
    const lowerStart = shape.arches[1].start;
    const position = surface.geometry.getAttribute("position");
    const initial = position.getY(lowerStart);
    const before = shadow.spheres.map((sphere) => sphere.clone());
    const pose = [new Matrix4(), new Matrix4().makeTranslation(0, -0.012, 0.002)] as const;
    surface.pose(pose);
    shadow.pose(pose);
    expect(position.getY(lowerStart)).toBeCloseTo(initial - 0.012, 6);
    expect(shadow.spheres).toHaveLength(28);
    shadow.spheres.forEach((sphere, i) => {
      const neutral = before[i];
      if (!neutral) throw new Error("Missing rest sphere");
      expect(sphere.w).toBeGreaterThan(0);
      expect(sphere.y).toBeCloseTo(neutral.y - (i < 14 ? 0 : 0.012), 10);
      expect(sphere.z).toBeCloseTo(neutral.z + (i < 14 ? 0 : 0.002), 10);
    });
    surface.pose(pose);
    expect(position.getY(lowerStart)).toBeCloseTo(initial - 0.012, 6);
    surface.dispose();
  });

  it("applies deterministic plaque only to the enamel surface", () => {
    const shape = buildDentition();
    const clean = createDentalSurface(shape);
    const stained = createDentalSurface(shape, { plaque: 0.85 });
    const orig = clean.geometry.getAttribute("color");
    const tint = stained.geometry.getAttribute("color");
    expect(shape.crowns.some(({ start }) => orig.getZ(start + 300) > tint.getZ(start + 300))).toBe(
      true,
    );
    for (const { gums, end } of shape.arches)
      expect(tint.array.slice(gums * 3, end * 3)).toEqual(orig.array.slice(gums * 3, end * 3));
    clean.dispose();
    stained.dispose();
  });
});
