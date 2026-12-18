import { chromium } from "@playwright/test";
import { BoxGeometry, BufferAttribute, Mesh, PerspectiveCamera, Scene } from "three";
import { lights } from "three/tsl";
import { type Node, WGSLNodeBuilder, WebGPURenderer } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import { sourceAngleShadowFilter } from "../../core/src/index.js";
import { createDermalSkinMaterial } from "../../create-threenative/templates/starter/src/render/character/skin.js";
import {
  createStudioLighting,
  studioMoods,
} from "../../create-threenative/templates/starter/src/render/character/studio-lighting.js";
import { studioLens } from "../src/studio/optics.js";
import { studioBudget, studioQualityOptions } from "../src/studio/quality-bridge.js";
import { frameStudioCrop, studioCrops } from "../src/studio/view.js";

describe("portrait studio", () => {
  it("fits all eleven crops deterministically with a Super-35 lens", () => {
    expect(studioLens(1).focalMm).toBeCloseTo(78.57, 1);
    const bounds = { min: [-0.8, 0, -0.2], max: [0.8, 1.8, 0.2] } as const;
    const views = studioCrops.map((crop) => frameStudioCrop(crop, bounds, 0.8));
    expect(new Set(views.map(({ target, distance }) => [target, distance].join())).size).toBe(11);
    expect(views.every(({ distance }) => distance > 0)).toBe(true);
    expect(studioCrops.map((crop) => frameStudioCrop(crop, bounds, 0.8))).toEqual(views);
    expect(() => studioLens(0)).toThrow();
  });

  it("initializes the authored projection and acne bias before the first shadow pass", () => {
    const studio = createStudioLighting(new Scene(), { sourceAngleShadowFilter }, { close: true });
    try {
      for (const lamp of [studio.key, studio.closeKey]) {
        const camera = lamp.shadow.camera;
        const expected = camera.clone();
        expected.updateProjectionMatrix();
        expect(camera.projectionMatrix.elements).toEqual(expected.projectionMatrix.elements);
      }
      expect(studio.closeKey.shadow.bias).toBe(studio.key.shadow.bias);
      expect(studio.closeKey.shadow.normalBias).toBe(studio.key.shadow.normalBias);
    } finally {
      studio.dispose();
    }
  });

  it("keeps the unused close key's custom shadow filter off the owned engine's shadow path", () => {
    // The owned engine admits only the source-angle and source-radius filters; any other
    // filterNode fails at assignment, so the far-key default must not carry CLOSE_KEY_DISK.
    const studio = createStudioLighting(new Scene(), { sourceAngleShadowFilter });
    try {
      expect(studio.closeKey.visible).toBe(false);
      expect(studio.closeKey.castShadow).toBe(false);
      expect(Reflect.get(studio.closeKey.shadow, "filterNode") ?? null).toBeNull();
      expect(studio.key.visible && studio.key.castShadow).toBe(true);
    } finally {
      studio.dispose();
    }
  });

  it("generates a sampler-free projected flag and compiles studio shadows on WebGPU", async () => {
    const scene = new Scene();
    const filters = { sourceAngleShadowFilter };
    expect(Object.keys(studioMoods)).toEqual([
      "nocturne",
      "daylight",
      "sand",
      "graphite",
      "softbox",
    ]);
    const studio = createStudioLighting(scene, filters, { mood: "softbox", close: true, flag: {} });
    expect(studio.key.shadow.mapSize.x).toBe(2048);
    expect(Reflect.get(studio.key.shadow, "filterNode")).toBeDefined();
    expect(Reflect.get(studio.closeKey.shadow, "filterNode")).toBeDefined();
    expect(studio.closeKey.map).toBeNull();
    expect(studio.points.every((light) => !light.visible)).toBe(true);
    const renderer = new WebGPURenderer({ canvas: new EventTarget() as HTMLCanvasElement });
    Reflect.set(renderer.backend, "renderer", renderer);
    vi.spyOn(
      Reflect.get(renderer.backend, "capabilities"),
      "getUniformBufferLimit",
    ).mockReturnValue(65_536);
    vi.spyOn(renderer, "hasFeature").mockReturnValue(false);
    Reflect.set(renderer, "hasCompatibility", () => true);
    Reflect.set(renderer, "_bindings", { getSharedBindGroup: (group: unknown) => group });
    const geometry = new BoxGeometry();
    geometry.setAttribute("skinOptics", new BufferAttribute(new Float32Array(48), 2));
    const { material } = createDermalSkinMaterial();
    const object = new Mesh(geometry, material);
    scene.add(object);
    object.receiveShadow = true;
    renderer.shadowMap.enabled = true;
    function compile(lamp = studio.closeKey as typeof studio.closeKey | typeof studio.key) {
      const builder = new WGSLNodeBuilder(object, renderer) as unknown as {
        camera: PerspectiveCamera;
        scene: Scene;
        lightsNode: Node;
        build(): void;
        fragmentShader: string;
      };
      builder.camera = new PerspectiveCamera();
      builder.scene = scene;
      builder.lightsNode = lights([lamp]);
      builder.build();
      return builder.fragmentShader;
    }
    const flagged = compile();
    Reflect.deleteProperty(studio.closeKey, "colorNode");
    const plain = compile();
    const bindings = /var \w+ : (?:texture_\w+|sampler)/gu;
    expect(flagged.match(/smoothstep/gu)?.length ?? 0).toBeGreaterThan(
      plain.match(/smoothstep/gu)?.length ?? 0,
    );
    expect(flagged.match(bindings)).toEqual(plain.match(bindings));
    const softbox = compile(studio.key);
    expect(flagged).toContain("textureLoad");
    expect(softbox).toContain("textureLoad");
    const browser = await chromium.launch({
      args: ["--enable-unsafe-webgpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    try {
      const page = await browser.newPage();
      await page.route("http://localhost/", (route) => route.fulfill({ body: "<html></html>" }));
      await page.goto("http://localhost/");
      const errors = await page.evaluate(
        async (sources) => {
          const adapter = await navigator.gpu.requestAdapter();
          if (!adapter) throw new Error("Studio shader test requires WebGPU");
          const device = await adapter.requestDevice();
          try {
            const infos = await Promise.all(
              sources.map((code) => device.createShaderModule({ code }).getCompilationInfo()),
            );
            return infos.flatMap((info) =>
              info.messages
                .filter((message) => message.type === "error")
                .map((message) => message.message),
            );
          } finally {
            device.destroy();
          }
        },
        [flagged, softbox],
      );
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
    scene.remove(object);
    studio.dispose();
    geometry.dispose();
    material.dispose();
    expect(scene.children).toHaveLength(0);
  }, 15_000);

  it("uses the shared look defaults and scales against valid 120 Hz samples", () => {
    expect(studioQualityOptions("Epic")).toEqual({ tier: "high" });
    expect(
      studioQualityOptions("High", {
        tonemapMode: "aces",
        autoExposureEnabled: false,
        exposure: 0.8,
      }),
    ).toEqual({ tier: "medium", tonemapMode: "aces", autoExposureEnabled: false, exposure: 0.8 });
    const budget = studioBudget();
    expect(budget.sample(Number.NaN)).toBe(1);
    expect(Array.from({ length: 180 }, () => budget.sample(14)).at(-1)).toBe(0.625);
    expect(Array.from({ length: 500 }, () => budget.sample(4)).at(-1)).toBe(1);
  });
});
