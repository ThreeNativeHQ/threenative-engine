import { chmodSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Document } from "@gltf-transform/core";
import { KHRLightsPunctual } from "@gltf-transform/extensions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IAssetPassOutput } from "../src/compile.js";
import {
  cudaLightmapBinary,
  decodeCudaResponse,
  encodeCudaRequest,
  rasterizeCuda,
  resolveNvcc,
  runCudaKernel,
} from "../src/passes/lightmap-bake-cuda.js";
import {
  type IPunctualLight,
  type ITriangle,
  bakeStaticLightmap,
} from "../src/passes/lightmap-bake.js";
import { createLightmapPass } from "../src/passes/lightmap.js";
import { lightmapRoomGlb } from "./fixtures/lightmap-scene.js";

// The GPU suite needs nvcc and an NVIDIA device. TN_REQUIRE_CUDA=1 turns a missing toolkit or
// device into a failure, so a machine that claims the proof cannot skip it in silence.
const required = process.env.TN_REQUIRE_CUDA === "1";
const available = resolveNvcc() !== null && existsSync("/dev/nvidiactl");

const TRIANGLE: ITriangle = {
  material: "m",
  normals: [
    [0, 0, 1],
    [0, 0, 1],
    [0, 0, 1],
  ],
  positions: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ],
  uv: [
    [0, 0],
    [1, 0],
    [0, 1],
  ],
};
const SUN: IPunctualLight = {
  color: [1, 1, 1],
  direction: [0, 0, -1],
  innerConeAngle: 0,
  intensity: 1,
  outerConeAngle: Math.PI / 4,
  position: [0, 0, 0],
  range: null,
  type: "directional",
};

function quad(
  document: Document,
  name: string,
  positions: readonly number[],
  uv2: readonly number[],
) {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer("static-light");
  const accessor = (suffix: string, type: "SCALAR" | "VEC2" | "VEC3", array: ArrayLike<number>) =>
    document
      .createAccessor(`${name}-${suffix}`)
      .setType(type)
      .setArray(type === "SCALAR" ? new Uint16Array(array) : new Float32Array(array))
      .setBuffer(buffer);
  const primitive = document
    .createPrimitive()
    .setIndices(accessor("indices", "SCALAR", [0, 1, 2, 0, 2, 3]))
    .setAttribute("POSITION", accessor("positions", "VEC3", positions))
    .setAttribute("NORMAL", accessor("normals", "VEC3", [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]))
    .setAttribute("TEXCOORD_1", accessor("uv2", "VEC2", uv2))
    .setMaterial(document.createMaterial(name));
  return document.createMesh(name).addPrimitive(primitive);
}

/** A receiver under a half-width blocker, lit by a sun and a ranged point light. */
function blockerScene(receiverUv: readonly number[]): Document {
  const document = new Document();
  const scene = document.createScene("scene");
  scene.addChild(
    document
      .createNode("receiver")
      .setMesh(quad(document, "receiver", [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], receiverUv)),
  );
  scene.addChild(
    document
      .createNode("blocker")
      .setMesh(
        quad(
          document,
          "blocker",
          [-1, -1, 1, 0, -1, 1, 0, 1, 1, -1, 1, 1],
          [0, 0, 0, 0, 0, 0, 0, 0],
        ),
      ),
  );
  const lights = document.createExtension(KHRLightsPunctual);
  scene.addChild(
    document
      .createNode("sun")
      .setExtension(
        "KHR_lights_punctual",
        lights.createLight("sun").setType("directional").setIntensity(0.6),
      ),
  );
  scene.addChild(
    document
      .createNode("lamp")
      .setTranslation([0.5, 0.25, 2])
      .setExtension(
        "KHR_lights_punctual",
        lights.createLight("lamp").setType("point").setIntensity(2).setRange(3),
      ),
  );
  return document;
}

/**
 * Two quads at different heights share one UV square, so every texel is written twice and the
 * later node must win. A ranged point light and a spot cone make the two writes differ.
 */
function overlapScene(lowerFirst: boolean): Document {
  const document = new Document();
  const scene = document.createScene("scene");
  const full = [0, 0, 1, 0, 1, 1, 0, 1];
  const lower = document
    .createNode("lower")
    .setMesh(quad(document, "lower", [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], full));
  const upper = document
    .createNode("upper")
    .setMesh(quad(document, "upper", [-1, -1, 0.6, 1, -1, 0.6, 1, 1, 0.9, -1, 1, 0.9], full));
  for (const node of lowerFirst ? [lower, upper] : [upper, lower]) scene.addChild(node);
  const lights = document.createExtension(KHRLightsPunctual);
  scene.addChild(
    document
      .createNode("lamp")
      .setTranslation([0.4, -0.3, 1.6])
      .setExtension(
        "KHR_lights_punctual",
        lights.createLight("lamp").setType("point").setIntensity(1.5).setRange(4),
      ),
  );
  scene.addChild(
    document
      .createNode("spot")
      .setTranslation([-0.5, 0.5, 2.5])
      .setExtension(
        "KHR_lights_punctual",
        lights
          .createLight("spot")
          .setType("spot")
          .setColor([0.3, 0.5, 1])
          .setIntensity(4)
          .setInnerConeAngle(0.2)
          .setOuterConeAngle(0.5),
      ),
  );
  return document;
}

describe("CUDA lightmap backend: toolkit and protocol guards", () => {
  it("finds no nvcc when no root, PATH entry or fallback holds one", async () => {
    const env = { PATH: "/nonexistent-tn-cuda" };
    expect(resolveNvcc(env, [])).toBeNull();
    await expect(cudaLightmapBinary(env, [])).rejects.toThrow(
      /TN_ASSETS_LIGHTMAP_CUDA_UNAVAILABLE: .*no nvcc was found/u,
    );
  });

  it("ignores relative PATH entries so a project folder cannot supply nvcc", () => {
    expect(resolveNvcc({ PATH: `bin${path.delimiter}.` }, [])).toBeNull();
  });

  it("rejects a response with the wrong length or header", () => {
    expect(() => decodeCudaResponse(Buffer.alloc(10), 2, 2)).toThrow(
      /TN_ASSETS_LIGHTMAP_CUDA_FAILED: .*returned 10 bytes/u,
    );
    expect(() => decodeCudaResponse(Buffer.alloc(288 + 20), 2, 2)).toThrow(
      /TN_ASSETS_LIGHTMAP_CUDA_FAILED: .*unknown header/u,
    );
  });
});

describe.skipIf(!available && !required)("CUDA lightmap backend on this GPU", () => {
  let cache = "";
  let previous: string | undefined;

  beforeAll(() => {
    if (!available) throw new Error("TN_REQUIRE_CUDA=1 but nvcc or /dev/nvidiactl is missing.");
    previous = process.env.XDG_CACHE_HOME;
    cache = mkdtempSync(path.join(tmpdir(), "tn-lightmap-cuda-"));
    process.env.XDG_CACHE_HOME = cache;
  });

  afterAll(() => {
    if (previous === undefined) Reflect.deleteProperty(process.env, "XDG_CACHE_HOME");
    else process.env.XDG_CACHE_HOME = previous;
    if (cache !== "") rmSync(cache, { force: true, recursive: true });
  });

  it.each([
    ["open and occluded texels", [0, 0, 1, 0, 1, 1, 0, 1], 16, 0],
    ["dilated chart borders", [0.25, 0.25, 0.75, 0.25, 0.75, 0.75, 0.25, 0.75], 16, 2],
    ["a chart crossing the atlas edge", [-0.2, -0.1, 1.15, -0.1, 1.15, 1.2, -0.2, 1.2], 20, 1],
  ])("matches the CPU bake byte for byte: %s", async (_label, uv, size, padding) => {
    const cpu = await bakeStaticLightmap(blockerScene(uv), size, size, padding);
    const cuda = await bakeStaticLightmap(blockerScene(uv), size, size, padding, "cuda");

    expect(cpu.backend).toBe("cpu");
    expect(cuda.backend).toBe("cuda");
    expect(cuda.device).toMatch(/\S/u);
    expect(cpu.occludedTexels).toBeGreaterThan(0);
    expect(Buffer.from(cuda.pixels).equals(Buffer.from(cpu.pixels))).toBe(true);
    expect([cuda.validTexels, cuda.occludedTexels, cuda.dilatedTexels]).toEqual([
      cpu.validTexels,
      cpu.occludedTexels,
      cpu.dilatedTexels,
    ]);
  });

  it("keeps the CPU's last writer where charts overlap", async () => {
    const lowerFirst = await bakeStaticLightmap(overlapScene(true), 24, 24, 0);
    const upperFirst = await bakeStaticLightmap(overlapScene(false), 24, 24, 0);
    // The fixture only proves ordering if the order changes the CPU answer.
    expect(Buffer.from(lowerFirst.pixels).equals(Buffer.from(upperFirst.pixels))).toBe(false);
    for (const [order, cpu] of [
      [true, lowerFirst],
      [false, upperFirst],
    ] as const) {
      const cuda = await bakeStaticLightmap(overlapScene(order), 24, 24, 0, "cuda");
      expect(Buffer.from(cuda.pixels).equals(Buffer.from(cpu.pixels))).toBe(true);
      expect(cuda.occludedTexels).toBe(cpu.occludedTexels);
    }
    expect(lowerFirst.occludedTexels).toBeGreaterThan(0);
  });

  it("cooks the same GLB and KTX2 through the asset pass as the CPU does", async () => {
    // Three light types (ranged point, coned spot, sun), a mirrored non-uniform transform and
    // xatlas chart seams with padding dilation: the shipped bytes must not depend on the backend.
    const glb = await lightmapRoomGlb(0.5);
    const cpu = (await createLightmapPass({ atlasSize: 256, padding: 2 }).apply(
      glb,
      "room.glb",
    )) as IAssetPassOutput;
    const cuda = (await createLightmapPass({ atlasSize: 256, backend: "cuda", padding: 2 }).apply(
      glb,
      "room.glb",
    )) as IAssetPassOutput;
    const cpuMap = cpu.auxiliaryOutputs?.[0];
    const cudaMap = cuda.auxiliaryOutputs?.[0];

    expect(cuda.buffer.equals(cpu.buffer)).toBe(true);
    expect(cudaMap?.buffer.equals(cpuMap?.buffer ?? Buffer.alloc(0))).toBe(true);
    expect(cudaMap?.metadata).toEqual({ ...cpuMap?.metadata, backend: "cuda" });
    expect(cpuMap?.metadata).not.toHaveProperty("backend");
    expect(Number(cpuMap?.metadata?.occludedTexels)).toBeGreaterThan(0);
  });

  it("fails closed, naming the reason, when the GPU is hidden instead of baking on the CPU", async () => {
    const env = { ...process.env, CUDA_VISIBLE_DEVICES: "" };
    // The kernel itself refuses: no device means no texels, not a quiet CPU answer.
    await expect(rasterizeCuda([TRIANGLE], [SUN], 4, 4, { env })).rejects.toThrow(
      /TN_ASSETS_LIGHTMAP_CUDA_UNAVAILABLE: .*device/u,
    );
  });

  it("refuses a cached kernel whose folder others can write", async () => {
    const binary = await cudaLightmapBinary();
    const folder = path.dirname(binary);
    chmodSync(folder, 0o777);
    try {
      await expect(cudaLightmapBinary()).rejects.toThrow(
        /TN_ASSETS_LIGHTMAP_CUDA_UNAVAILABLE: .*writable by others/u,
      );
    } finally {
      chmodSync(folder, 0o700);
    }
    await expect(cudaLightmapBinary()).resolves.toBe(binary);
  });

  it("rejects a truncated request and stops a bake past its timeout", async () => {
    const binary = await cudaLightmapBinary();
    await expect(runCudaKernel(binary, Buffer.from([1, 2, 3]), 60_000)).rejects.toThrow(
      /TN_ASSETS_LIGHTMAP_CUDA_FAILED: the request ended early/u,
    );
    // CUDA start-up alone outlasts 1 ms, so the runner must kill a valid request and say so.
    await expect(
      runCudaKernel(binary, encodeCudaRequest([TRIANGLE], [SUN], 4, 4), 1),
    ).rejects.toThrow(/TN_ASSETS_LIGHTMAP_CUDA_TIMEOUT/u);
  });
});
