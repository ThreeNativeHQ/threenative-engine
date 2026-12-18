import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  Bone,
  BoxGeometry,
  BufferAttribute,
  DataArrayTexture,
  DataTexture,
  DepthTexture,
  DirectionalLight,
  LessEqualCompare,
  LinearFilter,
  type Material,
  Matrix4,
  Mesh,
  PerspectiveCamera,
  RGBAFormat,
  Scene,
  Skeleton,
  SkinnedMesh,
} from "three";
import { float, lights, texture, uv, vec2 } from "three/tsl";
import {
  MeshBasicNodeMaterial,
  type MeshPhysicalNodeMaterial,
  type Node,
  WGSLNodeBuilder,
  WebGPURenderer,
} from "three/webgpu";
import { describe, expect, it, vi } from "vitest";
import {
  DERMAL_SKIN_DEFAULTS,
  type ISkinKeyShadow,
  SKIN_DIAGNOSTIC_VIEWS,
  SKIN_THICKNESS_CAP_MM,
  createDermalSkinMaterial,
  dermalBacklightTransmission,
  dermalMicroNormal,
  dermalSilhouetteSpecular,
} from "../../create-threenative/templates/starter/src/render/character/skin.js";
import {
  SEPARABLE_SSS_NOTICE,
  SEPARABLE_SSS_PROFILE,
  SEPARABLE_SSS_TAPS,
  createSeparableSSSDiffuseNode,
  createSeparableSSSNode,
  separableSSSDiffusePass,
} from "../src/skin/separable-sss.js";

interface IBuilt {
  readonly vertexShader: string;
  readonly fragmentShader: string;
}

/** Real WGSL generation through r187's node builder; only device probes are stubbed. */
function compile(
  material: Material,
  geometry: BoxGeometry,
  options: {
    readonly skinned?: boolean;
    readonly morphs?: boolean;
    readonly keyLight?: DirectionalLight;
  } = {},
): IBuilt {
  const renderer = new WebGPURenderer({ canvas: new EventTarget() as HTMLCanvasElement });
  Reflect.set(renderer.backend, "renderer", renderer);
  vi.spyOn(Reflect.get(renderer.backend, "capabilities"), "getUniformBufferLimit").mockReturnValue(
    65_536,
  );
  vi.spyOn(renderer, "hasFeature").mockReturnValue(false);
  Reflect.set(renderer, "hasCompatibility", () => true);
  Reflect.set(renderer, "_bindings", { getSharedBindGroup: (group: unknown) => group });
  const positionCount = geometry.attributes.position?.count ?? 0;
  if (options.morphs === true) {
    geometry.morphAttributes.position = [
      new BufferAttribute(new Float32Array(positionCount * 3), 3),
    ];
    geometry.morphAttributes.normal = [new BufferAttribute(new Float32Array(positionCount * 3), 3)];
    geometry.morphTargetsRelative = true;
  }
  let object: Mesh;
  if (options.skinned === true) {
    const bone = new Bone();
    bone.name = "root";
    const skeleton = new Skeleton([bone]);
    const skinned = new SkinnedMesh(geometry, material);
    skinned.add(bone);
    skinned.bind(skeleton);
    object = skinned;
  } else {
    object = new Mesh(geometry, material);
  }
  if (options.keyLight?.castShadow === true) {
    renderer.shadowMap.enabled = true;
    object.receiveShadow = true;
  }
  const scene = new Scene();
  const light = options.keyLight ?? new DirectionalLight(0xffffff, 3);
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

function textures(): {
  readonly diffusionLut: DataTexture;
  readonly microNormal: DataTexture;
  readonly dermis: DataArrayTexture;
} {
  const diffusionLut = new DataTexture(new Uint16Array(129 * 65 * 4), 129, 65, RGBAFormat);
  diffusionLut.magFilter = LinearFilter;
  diffusionLut.minFilter = LinearFilter;
  diffusionLut.needsUpdate = true;
  const microNormal = new DataTexture(new Uint8Array(16 * 16 * 4).fill(128), 16, 16, RGBAFormat);
  microNormal.magFilter = LinearFilter;
  microNormal.minFilter = LinearFilter;
  microNormal.needsUpdate = true;
  const dermis = new DataArrayTexture(new Uint8Array(8 * 8 * 4 * 3), 8, 8, 3);
  dermis.needsUpdate = true;
  return { diffusionLut, microNormal, dermis };
}

function keyShadow(light: DirectionalLight): ISkinKeyShadow {
  const map = new DepthTexture(8, 8);
  map.compareFunction = LessEqualCompare;
  map.needsUpdate = true;
  return { light, matrix: new Matrix4(), map, bias: 0.0002, intensity: 0.9 };
}

const fragmentTextures = (fragmentShader: string): number =>
  [...fragmentShader.matchAll(/var \w+ : texture_(?:2d|2d_array|depth_2d|cube)(?:<f32>)?;/gu)]
    .length;
const fragmentSamplers = (fragmentShader: string): number =>
  [...fragmentShader.matchAll(/var \w+ : sampler(?:_comparison)?;/gu)].length;

describe("editable dermal skin material", () => {
  it("compiles cleanly under WebGPU WGSL with every dermal term, skinning and morphs preserved", () => {
    const light = new DirectionalLight(0xffffff, 3);
    const { material } = createDermalSkinMaterial({
      optics: { curvature: 0.4, thicknessMm: 4 },
      ...textures(),
      patchTone: 0.5,
      patchFlush: 0.4,
      lipCoating: 0.3,
      keyShadow: keyShadow(light),
    });
    const geometry = new BoxGeometry(1, 1, 1);
    const position = geometry.attributes.position;
    if (position === undefined) throw new Error("geometry has no position attribute");
    const count = position.count;
    geometry.setAttribute("skinOptics", new BufferAttribute(new Float32Array(count * 2), 2));
    const skinIndex = new Uint16Array(count * 4);
    const skinWeight = new Float32Array(count * 4);
    for (let vertex = 0; vertex < count; vertex += 1) skinWeight[vertex * 4] = 1;
    geometry.setAttribute("skinIndex", new BufferAttribute(skinIndex, 4));
    geometry.setAttribute("skinWeight", new BufferAttribute(skinWeight, 4));
    const built = compile(material, geometry, { skinned: true, morphs: true, keyLight: light });
    const fragment = built.fragmentShader;
    expect(fragment).toContain("texture_2d_array<f32>");
    expect(fragment).toContain("textureSampleGrad(");
    expect(fragment).toContain("textureSampleCompare(");
    expect(fragment).toContain("2.399963");
    expect(fragment).toContain("0.0001");
    expect(fragment.match(/clamp\([^;]*0\.0, 32\.0 \)/gu)?.length ?? 0).toBeGreaterThan(0);
    // Positive bias moves the LessEqual compare toward the light, and the penumbra is centred
    // on the unfiltered centre tap so deep umbra and full light both add exactly zero.
    expect(fragment).toMatch(/textureSampleCompare\([^;]*- 0\.0002 \)/u);
    expect(fragment).toMatch(/\* 0\.125 \) - nodeVar\d+ \) \* 0\.9 /u);
    // 129×65 LUT (3 band reads), micro-normal, body-variation array and the key shadow map.
    expect(fragmentTextures(fragment)).toBeGreaterThanOrEqual(5);
    expect(fragmentTextures(fragment)).toBeLessThanOrEqual(14);
    expect(fragmentSamplers(fragment)).toBeLessThanOrEqual(14);
    expect(fragment).toContain("dpdx(");
    expect(fragment).toContain("dpdy(");
    // Skinning and morph data stay in the vertex stage: bone matrices and both morph attributes.
    expect(built.vertexShader.length).toBeGreaterThan(0);
    expect(built.vertexShader).toMatch(/skinIndex/gu);
    expect(built.vertexShader).toMatch(/skinWeight/gu);
    expect(built.vertexShader).toMatch(
      /textureLoad\( nodeUniform\d+, nodeConst\d+, i, u32\( 0u \) \)/gu,
    );
    material.dispose();
    geometry.dispose();
  });

  it("reads the unshadowed light colour for backlight and shadow scatter under a shadowed key", () => {
    const light = new DirectionalLight(0xffffff, 3);
    light.castShadow = true;
    (light.shadow as unknown as { shadowNode?: Node }).shadowNode = float(0.5) as Node;
    const { material } = createDermalSkinMaterial({
      optics: { curvature: 0.4, thicknessMm: 4 },
      keyShadow: keyShadow(light),
    });
    const geometry = new BoxGeometry(1, 1, 1);
    const fragment = compile(material, geometry, { keyLight: light }).fragmentShader;
    expect(fragment).toContain("textureSampleCompare(");
    // The shadow node scales input.lightColor for the base term, but transmission and scatter
    // must keep the raw light colour so thin anatomy still glows through its own shadow.
    const shadowed = fragment.match(
      /(nodeConst\d+) = \( (render\.nodeUniform\d+) \* vec3<f32>\( 0\.5 \) \)/u,
    );
    expect(shadowed).not.toBeNull();
    const shadowedLight = shadowed?.[1] ?? "";
    const rawLight = shadowed?.[2] ?? "";
    const lines = fragment.split("\n");
    const transmission = lines.find((line) => line.includes("smoothstep( 19.0, 31.0")) ?? "";
    const scatter = lines.find((line) => line.includes("0.66, 0.18, 0.07")) ?? "";
    expect(transmission).toContain(rawLight);
    expect(scatter).toContain(rawLight);
    expect(transmission).not.toContain(shadowedLight);
    material.dispose();
    geometry.dispose();
  });

  it("covers all eleven diagnostic views and switches them with the live view uniform", () => {
    expect(SKIN_DIAGNOSTIC_VIEWS).toHaveLength(11);
    expect(SKIN_DIAGNOSTIC_VIEWS[0]).toBe("Shaded");
    expect(SKIN_DIAGNOSTIC_VIEWS[10]).toBe("Detail fade");
    const { material, view } = createDermalSkinMaterial({
      optics: { curvature: 0.4, thicknessMm: 4 },
      ...textures(),
      patchTone: 0.5,
    });
    expect(view.value).toBe(0);
    view.value = 9;
    expect(view.value).toBe(9);
    const geometry = new BoxGeometry(1, 1, 1);
    const fragment = compile(material, geometry).fragmentShader;
    // Ten step thresholds separate the eleven views; step(0.5) keeps mode 0 on the shaded frame.
    for (const threshold of ["1.5", "2.5", "3.5", "4.5", "5.5", "6.5", "7.5", "8.5", "9.5"]) {
      expect(fragment).toContain(threshold);
    }
    expect(fragment).toContain("0.5");
    material.dispose();
    geometry.dispose();
  });

  it("clamps thickness to 0..32 mm with no NaNs through the whole domain and a degenerate rim", () => {
    expect(SKIN_THICKNESS_CAP_MM).toBe(32);
    for (let thickness = 0; thickness <= 32; thickness += 0.25) {
      for (const [penetration, back, forward, cos] of [
        [4, 1, 0.45, -1],
        [4, 0, 0.45, 1],
        [0, 1, 0.45, -1],
        [0.5, 0.2, 0, 0],
      ] as const) {
        const rgb = dermalBacklightTransmission(thickness, penetration, back, forward, cos);
        for (const value of rgb) expect(Number.isFinite(value)).toBe(true);
      }
    }
    const thin = dermalBacklightTransmission(0, 4, 1, 0.45, -1);
    expect(thin[0]).toBeGreaterThan(thin[1] as number);
    expect(thin[1]).toBeGreaterThan(thin[2] as number);
    expect(thin[2]).toBeGreaterThan(0);
    // A sample outside the interval (thin MSAA triangle) clamps into the physical domain.
    for (const thickness of [-5, -1e-6, 40, 1e6]) {
      for (const value of dermalBacklightTransmission(thickness, 4, 1, 0.45, -1))
        expect(Number.isFinite(value)).toBe(true);
    }
    // Thick tissue fades fully before the 32 mm cap, so the exponential stays bounded.
    expect(dermalBacklightTransmission(32, 4, 1, 1, -1)).toEqual([0, 0, 0]);
  });

  it("box-filters base specular over the sub-pixel N·V = 0 band so thin silhouettes cannot sparkle", () => {
    // Inside the surface the band is far away: specular is untouched.
    expect(dermalSilhouetteSpecular(0.6, 0.01)).toBe(1);
    // A silhouette pixel whose N·V sits inside one pixel's worth of N·V change keeps only its coverage.
    expect(dermalSilhouetteSpecular(0.004, 0.02)).toBeLessThan(0.05);
    expect(dermalSilhouetteSpecular(-0.05, 0.02)).toBe(0);
    // The band never eats more than N·V 0.2, so a large flat surface viewed at grazing keeps its rim.
    expect(dermalSilhouetteSpecular(0.25, 5)).toBe(1);
    // A degenerate zero-width band (flat, head-on) stays finite and passes through.
    expect(dermalSilhouetteSpecular(0.5, 0)).toBe(1);
    // Scale 0 is the named opt-out.
    expect(dermalSilhouetteSpecular(0.004, 0.02, 0)).toBe(1);
    expect(DERMAL_SKIN_DEFAULTS.silhouetteSpecularAA).toBe(1);
    const geometry = new BoxGeometry(1, 1, 1);
    const { material } = createDermalSkinMaterial({
      ...textures(),
      optics: { curvature: 0.1, thicknessMm: 2 },
    });
    expect((material as MeshPhysicalNodeMaterial).specularIntensityNode).not.toBeNull();
    const { fragmentShader } = compile(material, geometry);
    expect(fragmentShader).toMatch(/fwidth\(/u);
    material.dispose();
    geometry.dispose();
  });

  it("tilts the micro normal away from rising height so pores read as recessed, not raised", () => {
    // A facing plane: height rises along +x, so the surface gradient pushes the normal toward -x.
    const tilted = dermalMicroNormal([0, 0, 1], [1, 0, 0], [0, 1, 0], 0.1, 0);
    expect(tilted[0]).toBeLessThan(0);
    expect(Math.hypot(...tilted)).toBeCloseTo(1, 6);
    // Mirrored screen axes (negative area) keep the same physical tilt.
    const mirrored = dermalMicroNormal([0, 0, 1], [-1, 0, 0], [0, 1, 0], -0.1, 0);
    expect(mirrored[0]).toBeLessThan(0);
    // A degenerate edge-on footprint stays finite.
    for (const value of dermalMicroNormal([0, 0, 1], [0, 0, 0], [0, 0, 0], 0.1, 0.1))
      expect(Number.isFinite(value)).toBe(true);
  });

  it("offers a plain PBR low-tier fallback with no dermal fetches or custom lighting", () => {
    const { material, tier } = createDermalSkinMaterial({
      tier: "low",
      color: DERMAL_SKIN_DEFAULTS.color,
      roughness: DERMAL_SKIN_DEFAULTS.roughness,
      ...textures(),
    });
    expect(tier).toBe("low");
    expect(material.clearcoatNode).toBeNull();
    expect(material.sheenNode).toBeNull();
    expect(material.normalNode).toBeNull();
    expect(material.outputNode).toBeNull();
    const geometry = new BoxGeometry(1, 1, 1);
    const fragment = compile(material, geometry).fragmentShader;
    expect(fragment).not.toContain("texture_2d_array<f32>");
    // Only three's built-in DFG LUT may be sampled; no dermal textures or custom lighting.
    expect(fragmentTextures(fragment)).toBeLessThanOrEqual(1);
    expect(fragmentSamplers(fragment)).toBeLessThanOrEqual(1);
    material.dispose();
    geometry.dispose();
  });

  it("imports only three/webgpu and three/tsl so the template stays portable", () => {
    const source = readFileSync(
      fileURLToPath(
        new URL(
          "../../create-threenative/templates/starter/src/render/character/skin.ts",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const specifiers = [...source.matchAll(/from\s+["']([^"']+)["']/gu)].map((match) => match[1]);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) expect(specifier?.startsWith("three")).toBe(true);
    expect(source).not.toContain("@threenative/");
    // The material must not opt out of the kit's Unreal 5.8.3 filmic/auto-exposure look.
    const { material } = createDermalSkinMaterial();
    expect(material.toneMapped).not.toBe(false);
    material.dispose();
  });
});

describe("opt-in 17-tap Separable SSS", () => {
  it("retains the Jimenez & Gutierrez notice and the symmetric 17-tap profile", () => {
    expect(SEPARABLE_SSS_TAPS).toBe(17);
    expect(SEPARABLE_SSS_PROFILE).toHaveLength(17);
    expect(SEPARABLE_SSS_NOTICE).toBe(
      "Uses Separable SSS. Copyright (C) 2012 by Jorge Jimenez and Diego Gutierrez.",
    );
    for (const channel of [0, 1, 2] as const) {
      const total = SEPARABLE_SSS_PROFILE.reduce((sum, row) => sum + (row[channel] ?? 0), 0);
      expect(Math.abs(total - 1)).toBeLessThan(1e-5);
    }
    for (let tap = 1; tap < 9; tap += 1) {
      const negative = SEPARABLE_SSS_PROFILE[tap] ?? [0, 0, 0, 0];
      const positive = SEPARABLE_SSS_PROFILE[17 - tap] ?? [0, 0, 0, 0];
      expect(negative[3]).toBeCloseTo(-(positive[3] ?? 0), 6);
      expect(negative[0]).toBeCloseTo(positive[0] ?? 0, 6);
    }
  });

  it("compiles one directional pass into exactly 17 depth-aware texture samples", () => {
    const map = new DataTexture(new Uint8Array(4 * 4 * 4).fill(200), 4, 4, RGBAFormat);
    map.magFilter = LinearFilter;
    map.minFilter = LinearFilter;
    map.needsUpdate = true;
    const input = texture(map, uv());
    const node = createSeparableSSSDiffuseNode(input, { filterStep: vec2(0.01, 0) });
    const renderer = {
      backend: {
        isWebGPUBackend: true,
        capabilities: { getUniformBufferLimit: () => 65_536 },
        utils: { getTextureSampleData: () => ({ primarySamples: 1 }) },
      },
      coordinateSystem: 2001,
      hasCompatibility: () => true,
      hasFeature: () => false,
      getRenderTarget: () => null,
      getOutputBufferType: () => 1016,
      samples: 0,
      getMRT: () => null,
      library: { fromMaterial: () => null },
      shadowMap: { enabled: false, type: 1 },
      debug: { diagnostics: { keywords: false } },
    };
    const builder = new WGSLNodeBuilder(
      new Mesh(new BoxGeometry(), new MeshBasicNodeMaterial()),
      renderer as never,
    ) as unknown as {
      camera: PerspectiveCamera;
      setShaderStage(stage: string): void;
      flowStagesNode(node: Node, output: string): { code: string };
    };
    builder.camera = new PerspectiveCamera();
    builder.setShaderStage("fragment");
    const code = builder.flowStagesNode(node, "vec3").code;
    expect(code.match(/textureSample\(/gu) ?? []).toHaveLength(17);
    expect(code.match(/smoothstep\(/gu) ?? []).toHaveLength(16);
    expect(code).toContain("0.003");
    expect(code).toContain("0.004");
    expect(code).toContain("0.03125");
    map.dispose();
  });

  it("composes the horizontal and vertical passes through one materialised intermediate", () => {
    const map = new DataTexture(new Uint8Array(4 * 4 * 4).fill(200), 4, 4, RGBAFormat);
    map.magFilter = LinearFilter;
    map.minFilter = LinearFilter;
    map.needsUpdate = true;
    const horizontal = separableSSSDiffusePass(texture(map, uv()), {
      filterStep: vec2(0.01, 0),
    });
    const node = createSeparableSSSNode(texture(map, uv()), {
      pixelSize: vec2(1 / 640, 1 / 480),
    }) as unknown as { isNode?: boolean };
    expect(node.isNode).toBe(true);
    const renderer = {
      backend: {
        isWebGPUBackend: true,
        capabilities: { getUniformBufferLimit: () => 65_536 },
        utils: { getTextureSampleData: () => ({ primarySamples: 1 }) },
      },
      coordinateSystem: 2001,
      hasCompatibility: () => true,
      hasFeature: () => false,
      getRenderTarget: () => null,
      getOutputBufferType: () => 1016,
      samples: 0,
      getMRT: () => null,
      library: { fromMaterial: () => null },
      shadowMap: { enabled: false, type: 1 },
      debug: { diagnostics: { keywords: false } },
    };
    const builder = new WGSLNodeBuilder(
      new Mesh(new BoxGeometry(), new MeshBasicNodeMaterial()),
      renderer as never,
    ) as unknown as {
      camera: PerspectiveCamera;
      setShaderStage(stage: string): void;
      flowStagesNode(n: Node, output: string): { code: string; result: string };
    };
    builder.camera = new PerspectiveCamera();
    builder.setShaderStage("fragment");
    // The horizontal pass must hand the RTT a vec4 whose alpha is the sampled centre depth;
    // a vec3 return would make RTTNode write alpha 1.0 everywhere and disable vertical depth
    // rejection across silhouettes.
    const hflow = builder.flowStagesNode(horizontal, "vec4");
    expect(hflow.result).toMatch(/^vec4<f32>\( nodeVar\d+, nodeVar\d+\.w \)$/u);
    expect(hflow.code.match(/textureSample\(/gu) ?? []).toHaveLength(17);
    // The vertical pass reads the materialised intermediate, samples it 17 times and compares
    // alpha (depth) differences with the same bilateral smoothstep.
    const vflow = builder.flowStagesNode(node as unknown as Node, "vec3");
    expect(vflow.code.match(/textureSample\(/gu) ?? []).toHaveLength(17);
    expect(vflow.code.match(/smoothstep\(/gu) ?? []).toHaveLength(16);
    expect(vflow.code).toMatch(/abs\( \( nodeVar\d+\.w - nodeVar\d+\.w \) \)/u);
    map.dispose();
  });
});

describe("skin material defaults", () => {
  it("keeps the documented MaterialProperty defaults", () => {
    const { material } = createDermalSkinMaterial({
      optics: { curvature: 0.1, thicknessMm: 2 },
    });
    const physical = material as MeshPhysicalNodeMaterial;
    expect(physical.roughnessNode).not.toBeNull();
    expect(physical.clearcoatNode).not.toBeNull();
    expect(physical.sheenNode).not.toBeNull();
    expect(DERMAL_SKIN_DEFAULTS.ior).toBe(1.42);
    expect(DERMAL_SKIN_DEFAULTS.penetrationMm).toBe(4);
    physical.dispose();
  });
});
