import { createHash } from "node:crypto";
import { channel } from "node:diagnostics_channel";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Document } from "@gltf-transform/core";
import { KHRLightsPunctual } from "@gltf-transform/extensions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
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
  AUTO_CUDA_MIN_TEXELS,
  DIRECT_LIGHT_ONLY,
  type ILightmapTimingSpan,
  type IPunctualLight,
  type ITriangle,
  LIGHTMAP_TIMING_CHANNEL,
  bakeStaticLightmap,
  cudaSpotCheck,
  lightmapOcclusionIndex,
  lightmapSceneInputs,
} from "../src/passes/lightmap-bake.js";
import { createLightmapPass, lightmapPass } from "../src/passes/lightmap.js";
import { lightmapRoomGlb } from "./fixtures/lightmap-scene.js";

// The GPU suite needs nvcc and an NVIDIA device. TN_REQUIRE_CUDA=1 turns a missing toolkit or
// device into a failure, so a machine that claims the proof cannot skip it in silence.
const required = process.env.TN_REQUIRE_CUDA === "1";
const available = resolveNvcc() !== null && existsSync("/dev/nvidiactl");

const TRIANGLE: ITriangle = {
  albedo: [0.5, 0.5, 0.5],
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

const NAN3: [number, number, number] = [Number.NaN, Number.NaN, Number.NaN];

/** NaN normals: the CPU stores every texel as [0,0,0,255] but still casts its shadow rays. */
function withNanNormals(triangles: readonly ITriangle[]): ITriangle[] {
  return triangles.map((triangle) => ({ ...triangle, normals: [NAN3, NAN3, NAN3] }));
}

/** Runs the exported spot check with the CPU's own occlusion index for `document`. */
async function spotCheck(
  document: Document,
  raster: Parameters<typeof cudaSpotCheck>[3],
): Promise<string | null> {
  const { lights, triangles } = lightmapSceneInputs(document);
  const occlusion = await lightmapOcclusionIndex(triangles);
  try {
    return cudaSpotCheck(
      { indirect: DIRECT_LIGHT_ONLY, lights, occlusion, triangles },
      24,
      24,
      raster,
    );
  } finally {
    occlusion.dispose();
  }
}

/** Stands in for the compiled kernel: a fluent, well-formed and wrong answer. */
const LIAR_KERNEL = `#!${process.execPath}
const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk));
process.stdin.on("end", () => {
  const input = Buffer.concat(chunks);
  const texels = input.readUInt32LE(8) * input.readUInt32LE(12);
  const out = Buffer.alloc(288 + texels * 9);
  out.writeUInt32LE(0x4f4c4e54, 0);
  out.writeUInt32LE(3, 4);
  out.write("liar", 32);
  out.fill(255, 288, 288 + texels * 5);
  process.stdout.write(out);
});
`;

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

  it("auto bakes on the CPU, says why and cooks the CPU bytes when no toolkit is found", async () => {
    const noToolkit = { env: { PATH: "/nonexistent-tn-cuda" }, nvccFallbacks: [] };
    const document = blockerScene([0, 0, 1, 0, 1, 1, 0, 1]);
    const cpu = await bakeStaticLightmap(document, 512, 512, 1, "cpu");
    const auto = await bakeStaticLightmap(document, 512, 512, 1, "auto", { cuda: noToolkit });

    expect(auto.backend).toBe("cpu");
    // A box with the driver must reach the toolkit seam; others stop earlier and say so.
    expect(auto.fallbackReason).toMatch(
      existsSync("/dev/nvidiactl") && process.platform === "linux"
        ? /no nvcc was found/u
        : /no NVIDIA driver device|supports Linux only/u,
    );
    expect(Buffer.from(auto.pixels).equals(Buffer.from(cpu.pixels))).toBe(true);
    await expect(
      bakeStaticLightmap(document, 512, 512, 1, "cuda", { cuda: noToolkit }),
    ).rejects.toThrow(/TN_ASSETS_LIGHTMAP_CUDA_UNAVAILABLE/u);
  });

  it("auto keeps a small atlas on the CPU without touching CUDA", async () => {
    const result = await bakeStaticLightmap(blockerScene([0, 0, 1, 0, 1, 1, 0, 1]), 16, 16, 0);
    expect(result.backend).toBe("cpu");
    expect(result.fallbackReason).toContain(`below the ${String(AUTO_CUDA_MIN_TEXELS)}-texel`);
  });

  it("makes auto the default without changing the cook-cache key", () => {
    const options = { atlasSize: 128, padding: 2 };
    expect(lightmapPass({ ...options, backend: "auto" }).cacheKey).toBe(
      lightmapPass(options).cacheKey,
    );
    expect(lightmapPass({ ...options, backend: "cpu" }).cacheKey).toBe(
      lightmapPass(options).cacheKey,
    );
  });

  it("spot check passes the CPU's own raster and names each kind of wrong one", async () => {
    const document = overlapScene(true);
    const cpu = await bakeStaticLightmap(document, 24, 24, 0, "cpu");
    // The upper quad (triangles 2 and 3) covers every texel; 2 wins where x + y > 23 and 3 wins
    // the rest, including the shared diagonal it writes last.
    const owners = Int32Array.from({ length: 24 * 24 }, (_, pixel) =>
      (pixel % 24) + Math.floor(pixel / 24) > 23 ? 2 : 3,
    );
    const truth = { owners, pixels: cpu.pixels, valid: new Uint8Array(24 * 24).fill(1) };
    const check = (mutate: (copy: typeof truth) => void) => {
      const copy = {
        owners: truth.owners.slice(),
        pixels: truth.pixels.slice(),
        valid: truth.valid.slice(),
      };
      mutate(copy);
      return spotCheck(document, copy);
    };

    expect(cpu.validTexels).toBe(24 * 24);
    expect(await check(() => {})).toBeNull();
    expect(await check((copy) => copy.pixels.fill(7))).toMatch(/on the GPU and \[.*\] on the CPU/u);
    // Triangle 3 wrote these texels after triangle 2; a GPU that kept triangle 2 broke the order.
    expect(
      await check((copy) =>
        copy.owners.forEach((owner, pixel) => {
          if (owner === 3) copy.owners[pixel] = 2;
        }),
      ),
    ).toMatch(/kept triangle 2, but triangle 3 writes it later/u);
    expect(await check((copy) => copy.valid.fill(0))).toMatch(/is empty on the GPU/u);
    expect(await check((copy) => copy.owners.fill(99))).toMatch(
      /written on the GPU by no triangle/u,
    );
    // Triangle 3 does not cover what triangle 2 won.
    expect(
      await check((copy) =>
        copy.owners.forEach((owner, pixel) => {
          if (owner === 2) copy.owners[pixel] = 3;
        }),
      ),
    ).toMatch(/lies outside triangle 3 that claims it/u);
  });

  it("spot check accepts NaN light stored as 0, as the CPU and the kernel both store it", async () => {
    const document = overlapScene(true);
    const { lights, triangles } = lightmapSceneInputs(document);
    const broken = withNanNormals(triangles);
    const pixels = new Uint8Array(24 * 24 * 4);
    for (let pixel = 0; pixel < 24 * 24; pixel += 1) pixels[pixel * 4 + 3] = 255;
    const owners = Int32Array.from({ length: 24 * 24 }, (_, pixel) =>
      (pixel % 24) + Math.floor(pixel / 24) > 23 ? 2 : 3,
    );
    const occlusion = await lightmapOcclusionIndex(broken);
    try {
      const raster = { owners, pixels, valid: new Uint8Array(24 * 24).fill(1) };
      const scene = { indirect: DIRECT_LIGHT_ONLY, lights, occlusion, triangles: broken };
      expect(cudaSpotCheck(scene, 24, 24, raster)).toBeNull();
    } finally {
      occlusion.dispose();
    }
  });

  it("spot check shades a bounded share of a large atlas with large charts", async () => {
    // NaN normals make every correct texel [0,0,0,255] while still casting shadow rays, so an
    // all-black 2048x2048 raster passes and the check runs to the end: its worst case.
    const size = 2048;
    const { lights, triangles } = lightmapSceneInputs(overlapScene(true));
    const broken = withNanNormals(triangles);
    const pixels = new Uint8Array(size * size * 4);
    for (let pixel = 0; pixel < size * size; pixel += 1) pixels[pixel * 4 + 3] = 255;
    const owners = Int32Array.from({ length: size * size }, (_, pixel) =>
      (pixel % size) + Math.floor(pixel / size) > size - 1 ? 2 : 3,
    );
    const occlusion = await lightmapOcclusionIndex(broken);
    let rays = 0;
    const counting = {
      closest: occlusion.closest,
      dispose: () => occlusion.dispose(),
      hits: (...args: Parameters<typeof occlusion.hits>) => {
        rays += 1;
        return occlusion.hits(...args);
      },
    };
    try {
      const raster = { owners, pixels, valid: new Uint8Array(size * size).fill(1) };
      const scene = { indirect: DIRECT_LIGHT_ONLY, lights, occlusion: counting, triangles: broken };
      expect(cudaSpotCheck(scene, size, size, raster)).toBeNull();
    } finally {
      counting.dispose();
    }
    // About 1% of the atlas texels, one ray per light each, and never a full re-bake.
    expect(rays).toBeGreaterThan(0);
    expect(rays).toBeLessThanOrEqual(Math.ceil(size * size * 0.0105) * lights.length);
  }, 20_000);

  it("rejects a response with the wrong length or header", () => {
    expect(() => decodeCudaResponse(Buffer.alloc(10), 2, 2)).toThrow(
      /TN_ASSETS_LIGHTMAP_CUDA_FAILED: .*returned 10 bytes/u,
    );
    expect(() => decodeCudaResponse(Buffer.alloc(288 + 36), 2, 2)).toThrow(
      /TN_ASSETS_LIGHTMAP_CUDA_FAILED: .*unknown header/u,
    );
  });
});

describe("CPU lightmap workers where charts overlap", () => {
  it("keep the last writer and count every shadowed write, as the single-thread bake did", async () => {
    // Pinned from commit e1cc214e70, before the CPU bake ran on workers: 24x24 texels written
    // twice, 600 of the 1152 writes shadowed.
    const pinned = {
      lower: "518b0c3a14c0c328d592a9bef2ee32b36b0b0fe762657bec2fa6555748a99eea",
      upper: "68d410af550407ebbb63b2a9c178560ff125cd5ea9ee6c8b29600d6c97458f20",
    };
    for (const cpuThreads of [1, 3]) {
      for (const lowerFirst of [true, false]) {
        const bake = await bakeStaticLightmap(overlapScene(lowerFirst), 24, 24, 0, "cpu", {
          cpuThreads,
        });
        expect([
          createHash("sha256").update(bake.pixels).digest("hex"),
          bake.occludedTexels,
        ]).toEqual([lowerFirst ? pinned.lower : pinned.upper, 600]);
      }
    }
  });
});

describe.skipIf(!available && !required)("CUDA lightmap backend on this GPU", () => {
  let cache = "";
  let previous: string | undefined;

  beforeAll(() => {
    if (!available) throw new Error("TN_REQUIRE_CUDA=1 but nvcc or /dev/nvidiactl is missing.");
    previous = process.env.XDG_CACHE_HOME;
    cache = makeTempDirSync("tn-lightmap-cuda-");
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
    const cpu = await bakeStaticLightmap(blockerScene(uv), size, size, padding, "cpu");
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
    const lowerFirst = await bakeStaticLightmap(overlapScene(true), 24, 24, 0, "cpu");
    const upperFirst = await bakeStaticLightmap(overlapScene(false), 24, 24, 0, "cpu");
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
    const cpu = (await createLightmapPass({ atlasSize: 256, backend: "cpu", padding: 2 }).apply(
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

  it("publishes CUDA launch, transfer, shading and dilation spans", async () => {
    const spans: ILightmapTimingSpan[] = [];
    const listener = (message: unknown) => spans.push(message as ILightmapTimingSpan);
    channel(LIGHTMAP_TIMING_CHANNEL).subscribe(listener);
    try {
      await bakeStaticLightmap(blockerScene([0, 0, 1, 0, 1, 1, 0, 1]), 8, 8, 1, "cuda");
    } finally {
      channel(LIGHTMAP_TIMING_CHANNEL).unsubscribe(listener);
    }
    expect(spans.map((span) => span.name)).toEqual(
      expect.arrayContaining([
        "cuda.binary",
        "cuda.request",
        "cuda.launch",
        "cuda.requestTransfer",
        "cuda.wait",
        "cuda.response",
        "cuda.decode",
        "cuda.kernel",
        "spotCheck",
        "dilate",
      ]),
    );
  });

  it("fails closed, naming the reason, when the GPU is hidden instead of baking on the CPU", async () => {
    const env = { ...process.env, CUDA_VISIBLE_DEVICES: "" };
    // The kernel itself refuses: no device means no texels, not a quiet CPU answer.
    await expect(rasterizeCuda([TRIANGLE], [SUN], 4, 4, { env })).rejects.toThrow(
      /TN_ASSETS_LIGHTMAP_CUDA_UNAVAILABLE: .*device/u,
    );
  });

  it("auto bakes a large atlas on the GPU and cooks the CPU's bytes, manifest included", async () => {
    const glb = await lightmapRoomGlb(0.5);
    // Bounce light stays on, at 16 paths per texel so the CPU reference stays fast on a busy host.
    const light = { padding: 2, samples: 16 };
    const cpu = (await createLightmapPass({ ...light, atlasSize: 512, backend: "cpu" }).apply(
      glb,
      "room.glb",
    )) as IAssetPassOutput;
    const auto = (await createLightmapPass({ ...light, atlasSize: 512 }).apply(
      glb,
      "room.glb",
    )) as IAssetPassOutput;
    const cpuMap = cpu.auxiliaryOutputs?.[0];
    const autoMap = auto.auxiliaryOutputs?.[0];

    expect(auto.entry?.lightmapBackend).toBe("cuda");
    expect(auto.entry).not.toHaveProperty("lightmapFallback");
    expect(cpu.entry?.lightmapBackend).toBe("cpu");
    expect(auto.buffer.equals(cpu.buffer)).toBe(true);
    expect(autoMap?.buffer.equals(cpuMap?.buffer ?? Buffer.alloc(0))).toBe(true);
    expect(autoMap?.metadata).toEqual(cpuMap?.metadata);
  });

  it.each([
    ["the GPU is hidden", { env: { ...process.env, CUDA_VISIBLE_DEVICES: "" } }, /UNAVAILABLE/u],
    ["the kernel misses its deadline", { timeoutMs: 1 }, /TIMEOUT/u],
  ])("auto falls back to the CPU bytes when %s", async (_label, cuda, reason) => {
    const document = blockerScene([0, 0, 1, 0, 1, 1, 0, 1]);
    const cpu = await bakeStaticLightmap(document, 512, 512, 1, "cpu");
    const auto = await bakeStaticLightmap(document, 512, 512, 1, "auto", { cuda });

    expect(auto.backend).toBe("cpu");
    expect(auto.fallbackReason).toMatch(reason);
    expect(Buffer.from(auto.pixels).equals(Buffer.from(cpu.pixels))).toBe(true);
    expect([auto.validTexels, auto.occludedTexels]).toEqual([cpu.validTexels, cpu.occludedTexels]);
  });

  it("falls back on a wrong GPU answer under auto and refuses it under cuda", async () => {
    // A kernel that answers fluently and wrongly: every texel valid, white, owned by triangle 0.
    const cache = makeTempDirSync("tn-lightmap-liar-");
    try {
      const env = { ...process.env, XDG_CACHE_HOME: cache };
      const binary = await cudaLightmapBinary(env);
      writeFileSync(binary, LIAR_KERNEL);
      const document = blockerScene([0, 0, 1, 0, 1, 1, 0, 1]);
      const cpu = await bakeStaticLightmap(document, 512, 512, 1, "cpu");
      const auto = await bakeStaticLightmap(document, 512, 512, 1, "auto", { cuda: { env } });

      expect(auto.backend).toBe("cpu");
      expect(auto.fallbackReason).toMatch(/TN_ASSETS_LIGHTMAP_CUDA_MISMATCH: .*texel/u);
      expect(Buffer.from(auto.pixels).equals(Buffer.from(cpu.pixels))).toBe(true);
      await expect(
        bakeStaticLightmap(document, 512, 512, 1, "cuda", { cuda: { env } }),
      ).rejects.toThrow(/TN_ASSETS_LIGHTMAP_CUDA_MISMATCH/u);
    } finally {
      rmSync(cache, { force: true, recursive: true });
    }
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
