import { chromium } from "@playwright/test";
import {
  BoxGeometry,
  BufferAttribute,
  DataArrayTexture,
  DataTexture,
  DirectionalLight,
  LinearFilter,
  type Material,
  Mesh,
  PerspectiveCamera,
  RGBAFormat,
  Scene,
  Vector2,
} from "three";
import { lights } from "three/tsl";
import { type Node, WGSLNodeBuilder, WebGPURenderer } from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import {
  createEyeMaterial,
  createEyeShellMaterial,
  createLacrimalMaterial,
  createPortraitFibreMaterial,
} from "../../create-threenative/templates/starter/src/render/character/eyes.js";
import { applyPortraitMakeup } from "../../create-threenative/templates/starter/src/render/character/makeup.js";
import { createDermalSkinMaterial } from "../../create-threenative/templates/starter/src/render/character/skin.js";

interface IBuilt {
  readonly vertexShader: string;
  readonly fragmentShader: string;
}

/** Real WGSL generation through r187's node builder; only device probes are stubbed. */
function compile(material: Material, geometry: BoxGeometry): IBuilt {
  const renderer = new WebGPURenderer({ canvas: new EventTarget() as HTMLCanvasElement });
  Reflect.set(renderer.backend, "renderer", renderer);
  vi.spyOn(Reflect.get(renderer.backend, "capabilities"), "getUniformBufferLimit").mockReturnValue(
    65_536,
  );
  vi.spyOn(renderer, "hasFeature").mockReturnValue(false);
  Reflect.set(renderer, "hasCompatibility", () => true);
  Reflect.set(renderer, "_bindings", { getSharedBindGroup: (group: unknown) => group });
  const object = new Mesh(geometry, material);
  const scene = new Scene();
  const light = new DirectionalLight(0xffffff, 3);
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
  return { vertexShader: builder.vertexShader, fragmentShader: builder.fragmentShader };
}

const textureCount = (shader: string) => [...shader.matchAll(/var \w+ : texture_\w+/gu)].length;

function map(): DataTexture {
  const tex = new DataTexture(new Uint8Array(16 * 4).fill(128), 4, 4, RGBAFormat);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

describe("editable portrait node materials", () => {
  it("lowers eye refraction, 33 lid samples, caustics, blur and wet film to WGSL", () => {
    const atlas = map();
    const geometry = new BoxGeometry();
    const { material } = createEyeMaterial({ atlas, detail: map(), creator: true });
    const fragment = compile(material, geometry).fragmentShader;
    expect(fragment.match(/refract\(/gu)).toHaveLength(2);
    expect(fragment).toContain("1.41");
    expect(fragment).toMatch(/array<\s*vec4<f32>,\s*33\s*>/u);
    expect(fragment).toContain("fwidth(");
    expect(fragment).toContain("exp(");
    expect(textureCount(fragment)).toBeLessThanOrEqual(5);
    const shell = compile(createEyeShellMaterial(atlas), geometry).fragmentShader;
    expect(shell.match(/textureSample\(/gu)).toHaveLength(16);
    const wet = compile(createLacrimalMaterial(atlas), geometry).fragmentShader;
    expect(wet).toContain("textureSample(");
  });

  it("compiles opacity-compensated brow/lash ribbons and makeup on the skin graph", () => {
    const geometry = new BoxGeometry();
    geometry.setAttribute("browOffset", new BufferAttribute(new Float32Array(24 * 3), 3));
    const brow = compile(createPortraitFibreMaterial("brow"), geometry);
    const lash = compile(createPortraitFibreMaterial("lash"), geometry);
    expect(brow.vertexShader).toContain("browOffset");
    expect(brow.vertexShader).toContain("12.0");
    expect(brow.fragmentShader).toContain("fwidth(");
    expect(lash.fragmentShader).toContain("fwidth(");
    geometry.setAttribute("skinOptics", new BufferAttribute(new Float32Array(24 * 2), 2));
    geometry.setAttribute("lipBand", new BufferAttribute(new Float32Array(24 * 3), 3));
    geometry.setAttribute("periocularAO", new BufferAttribute(new Float32Array(24), 1));
    const dermis = new DataArrayTexture(new Uint8Array(16 * 4 * 3), 4, 4, 3);
    const { material: skin } = createDermalSkinMaterial({
      dermis,
      patchTone: 0.5,
      diffusionLut: map(),
      microNormal: map(),
    });
    const mask = map();
    applyPortraitMakeup(skin, {
      foundation: mask,
      blush: map(),
      eyes: map(),
      lipstick: map(),
      relief: map(),
      useLipBand: true,
      usePeriocular: true,
    });
    const fragment = compile(skin, geometry).fragmentShader;
    expect(fragment).toContain("pow(");
    expect(fragment).toContain("0.985");
    expect(fragment).toContain("0.318");
    expect(fragment).toContain("texture_2d_array<f32>");
    expect(textureCount(fragment)).toBeLessThanOrEqual(14);
    expect(
      [...fragment.matchAll(/var \w+ : sampler(?:_comparison)?;/gu)].length,
    ).toBeLessThanOrEqual(14);
  });

  it("validates each generated shader stage on a real WebGPU device", async () => {
    const atlas = map();
    const geometry = new BoxGeometry();
    geometry.setAttribute("browOffset", new BufferAttribute(new Float32Array(24 * 3), 3));
    const { material: skin } = createDermalSkinMaterial({ tier: "low" });
    applyPortraitMakeup(skin, { lipstick: map(), foundation: map() });
    const materials = [
      createEyeMaterial({ atlas }).material,
      createEyeMaterial({ atlas, creator: true, detail: map() }).material,
      createEyeShellMaterial(atlas),
      createLacrimalMaterial(atlas),
      createPortraitFibreMaterial("brow"),
      createPortraitFibreMaterial("lash"),
      skin,
    ];
    const stages = materials.flatMap((material) => {
      const shaders = compile(material, geometry);
      return [shaders.vertexShader, shaders.fragmentShader];
    });
    const browser = await chromium.launch({
      args: ["--enable-unsafe-webgpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    try {
      const page = await browser.newPage();
      await page.route("http://localhost/", (route) => route.fulfill({ body: "<html></html>" }));
      await page.goto("http://localhost/");
      const errors = await page.evaluate(async (sources) => {
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter) throw new Error("Portrait shaders require WebGPU");
        const device = await adapter.requestDevice();
        try {
          const results = await Promise.all(
            sources.map((code) => device.createShaderModule({ code }).getCompilationInfo()),
          );
          return results.flatMap((info, stage) =>
            info.messages
              .filter((message) => message.type === "error")
              .map((message) => ({ stage, line: message.lineNum, error: message.message })),
          );
        } finally {
          device.destroy();
        }
      }, stages);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 15_000);

  it("updates live pupil and lid inputs without changing atlas or limbus", () => {
    const atlas = map();
    const { material, pupil, blink, lids } = createEyeMaterial({ atlas, radiusMm: 6.04 });
    const version = atlas.version;
    const original = compile(material, new BoxGeometry()).fragmentShader;
    pupil.value = 0.35;
    blink.value = 0.8;
    const bindRows = lids.value;
    lids.value = Array.from({ length: 33 }, () => new Vector2(2, -1));
    expect(bindRows[16]).toEqual(new Vector2(2, -1));
    expect(pupil.value).toBe(0.35);
    expect(blink.value).toBe(0.8);
    expect(lids.value[16]).toEqual(new Vector2(2, -1));
    expect(atlas.version).toBe(version);
    expect(compile(material, new BoxGeometry()).fragmentShader).toBe(original);
    expect(original).toContain("1.336");
    expect(original).toContain("0.94");
  });
});
