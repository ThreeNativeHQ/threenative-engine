import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { type Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRLightsPunctual } from "@gltf-transform/extensions";
import { Ray, Vector3 } from "three";
import { beforeAll, describe, expect, it } from "vitest";
import type { IAssetPassOutput } from "../src/compile.js";
import { rasterizeCuda, resolveNvcc } from "../src/passes/lightmap-bake-cuda.js";
import {
  DEFAULT_AMBIENT_OCCLUSION,
  DIRECT_LIGHT_ONLY,
  type ILightmapIndirect,
  bakeStaticLightmap,
  composeIndirect,
  cudaSpotCheck,
  lightmapMaterialAlbedo,
  lightmapOcclusionIndex,
  lightmapSceneInputs,
  rasterize,
  shadeIndirect,
} from "../src/passes/lightmap-bake.js";
import { createLightmapPass, lightmapIndirect } from "../src/passes/lightmap.js";
import { lightmapRoomGlb } from "./fixtures/lightmap-scene.js";

// Bounce light and ambient occlusion (PRD-981 phase 4). The CPU suite runs everywhere; the GPU
// suite needs nvcc and an NVIDIA device, and TN_REQUIRE_CUDA=1 turns a missing one into a failure.
const required = process.env.TN_REQUIRE_CUDA === "1";
const available = resolveNvcc() !== null && existsSync("/dev/nvidiactl");

const FEW: ILightmapIndirect = { ambientOcclusion: null, bounces: 2, samples: 8 };
const FEW_AO: ILightmapIndirect = { ...FEW, ambientOcclusion: DEFAULT_AMBIENT_OCCLUSION };

/** The room fixture after the pass wrote its UV2 atlas, ready for direct bakes. */
async function room(
  atlasSize: number,
): Promise<{ document: Document; height: number; width: number }> {
  const cooked = (await createLightmapPass({
    atlasSize,
    backend: "cpu",
    bounces: 0,
    padding: 2,
  }).apply(await lightmapRoomGlb(0.5), "room.glb")) as IAssetPassOutput;
  const atlas = cooked.entry?.lightmapAtlas as { height: number; width: number };
  const document = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(cooked.buffer);
  return { document, height: atlas.height, width: atlas.width };
}

function sum(pixels: Uint8Array): number {
  return pixels.reduce((total, value) => total + value, 0);
}

describe("lightmap bounce light and ambient occlusion on the CPU", () => {
  let scene: Awaited<ReturnType<typeof room>>;
  beforeAll(async () => {
    scene = await room(96);
  });
  const bake = (indirect: ILightmapIndirect, cpuThreads = 1) =>
    bakeStaticLightmap(scene.document, scene.width, scene.height, 2, "cpu", {
      cpuThreads,
      indirect,
    });

  it("keeps a direct-light bake byte-identical to the bake before bounce light, on 1 or 3 threads", async () => {
    // Pinned from commit e1cc214e70, the last bake without bounce light or CPU workers: the room
    // at detail 0.5, atlas 128 (xatlas packs 172x176), padding 2. A change here changes every
    // direct-light lightmap; update the pin only for an intended change of the direct bake.
    const golden = await room(128);
    for (const cpuThreads of [1, 3]) {
      const bake = await bakeStaticLightmap(
        golden.document,
        golden.width,
        golden.height,
        2,
        "cpu",
        {
          cpuThreads,
          indirect: DIRECT_LIGHT_ONLY,
        },
      );
      expect([
        golden.width,
        golden.height,
        createHash("sha256").update(bake.pixels).digest("hex"),
        bake.occludedTexels,
        bake.validTexels,
      ]).toEqual([
        172,
        176,
        "ac540c19549ad1b667d8de06f90c3efe19302d3ed04facbf8a8294fbe983879e",
        3683,
        15121,
      ]);
    }
  });

  it("adds bounce light on top of direct light, and bakes direct light only at zero bounces", async () => {
    const direct = await bake(DIRECT_LIGHT_ONLY);
    const lit = await bake(FEW);
    expect(sum(lit.pixels)).toBeGreaterThan(sum(direct.pixels) * 1.05);
    // Bounce light only adds: no texel gets darker without occlusion.
    for (let index = 0; index < direct.pixels.length; index += 1) {
      expect(lit.pixels[index]).toBeGreaterThanOrEqual(direct.pixels[index] ?? 0);
    }
    expect([lit.validTexels, lit.occludedTexels]).toEqual([
      direct.validTexels,
      direct.occludedTexels,
    ]);
    const zero = await bake({ ambientOcclusion: null, bounces: 0, samples: 32 });
    expect(Buffer.from(zero.pixels).equals(Buffer.from(direct.pixels))).toBe(true);
  });

  it("gives the same bytes on one thread and on worker threads", async () => {
    const one = await bake(FEW_AO, 1);
    const three = await bake(FEW_AO, 3);
    expect(Buffer.from(three.pixels).equals(Buffer.from(one.pixels))).toBe(true);
  });

  it("darkens with ambient occlusion, and a reach shorter than any gap occludes nothing", async () => {
    const plain = await bake({ ambientOcclusion: null, bounces: 0, samples: 8 });
    const occluded = await bake({ ...FEW_AO, bounces: 0 });
    expect(sum(occluded.pixels)).toBeLessThan(sum(plain.pixels));
    for (let index = 0; index < plain.pixels.length; index += 1) {
      expect(occluded.pixels[index]).toBeLessThanOrEqual(plain.pixels[index] ?? 0);
    }
    // A reach shorter than any gap in the room occludes nothing.
    const tiny = await bake({
      ...FEW_AO,
      ambientOcclusion: { ...DEFAULT_AMBIENT_OCCLUSION, maxDistance: 1e-9 },
      bounces: 0,
    });
    expect(Buffer.from(tiny.pixels).equals(Buffer.from(plain.pixels))).toBe(true);
  });

  it("reads albedo from the base colour and metallic factors, so a black room adds nothing", async () => {
    const albedo = await lightmapMaterialAlbedo(scene.document);
    const floor = scene.document
      .getRoot()
      .listMaterials()
      .find((material) => material.getName() === "floor");
    expect(albedo(floor ?? null)).toEqual([0.6, 0.6, 0.6]);
    expect(albedo(null)).toEqual([0, 0, 0]);
    const direct = await bake(DIRECT_LIGHT_ONLY);
    for (const material of scene.document.getRoot().listMaterials()) material.setMetallicFactor(1);
    try {
      const metal = await bake(FEW);
      expect(Buffer.from(metal.pixels).equals(Buffer.from(direct.pixels))).toBe(true);
    } finally {
      for (const material of scene.document.getRoot().listMaterials())
        material.setMetallicFactor(0);
    }
  });

  it("breaks equal hit distances toward the lower triangle index, as the kernel does", async () => {
    const { triangles } = lightmapSceneInputs(scene.document);
    // The same triangle twice: every hit on it is a tie, and the first copy must win.
    const first = triangles[0];
    if (first === undefined) throw new Error("the room has no triangle");
    const index = await lightmapOcclusionIndex([first, { ...first, albedo: [1, 0, 0] }, first]);
    try {
      const [a, b, c] = first.positions;
      const centre: [number, number, number] = [
        (a[0] + b[0] + c[0]) / 3,
        (a[1] + b[1] + c[1]) / 3,
        (a[2] + b[2] + c[2]) / 3,
      ];
      const normal = first.normals[0];
      const origin: [number, number, number] = [
        centre[0] + normal[0],
        centre[1] + normal[1],
        centre[2] + normal[2],
      ];
      const hit = index.closest(origin, [-normal[0], -normal[1], -normal[2]]);
      expect(hit?.triangle).toBe(0);
      expect(hit?.distance).toBeCloseTo(1, 5);
    } finally {
      index.dispose();
    }
  });

  it("finds the same nearest triangle as a brute-force scan of the whole room", async () => {
    const { triangles } = lightmapSceneInputs(scene.document);
    const index = await lightmapOcclusionIndex(triangles);
    const ray = new Ray();
    const target = new Vector3();
    const corners = triangles.map((triangle) =>
      triangle.positions.map((position) => new Vector3(...position.map(Math.fround))),
    );
    try {
      let state = 12345;
      const random = () => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return state / 2 ** 32;
      };
      let hits = 0;
      for (let probe = 0; probe < 300; probe += 1) {
        const origin: [number, number, number] = [
          random() * 16 - 8,
          random() * 5 + 0.2,
          random() * 16 - 8,
        ];
        const direction: [number, number, number] = [
          random() - 0.5,
          random() - 0.5,
          random() - 0.5,
        ];
        ray.origin.set(...origin);
        ray.direction.set(...direction);
        let best: { distance: number; triangle: number } | null = null;
        for (const [triangle, [a, b, c]] of corners.entries()) {
          if (a === undefined || b === undefined || c === undefined) continue;
          if (ray.intersectTriangle(a, b, c, false, target) === null) continue;
          const distance = ray.origin.distanceTo(target);
          if (distance < 1e-6) continue;
          if (best === null || distance < best.distance) best = { distance, triangle };
        }
        const hit = index.closest(origin, direction);
        expect(hit === null ? null : { distance: hit.distance, triangle: hit.triangle }).toEqual(
          best,
        );
        if (hit !== null) hits += 1;
      }
      // Most probes start inside the open room and hit a wall, the floor or an object.
      expect(hits).toBeGreaterThan(150);
    } finally {
      index.dispose();
    }
  });

  it("rejects a bad CPU thread count and null bounce settings", async () => {
    await expect(bake(FEW, Number.NaN)).rejects.toThrow(/cpuThreads must be a positive integer/u);
    await expect(bake(FEW, 0)).rejects.toThrow(/cpuThreads/u);
    for (const bad of [{ bounces: null }, { samples: null }, { ambientOcclusion: null }]) {
      expect(() => createLightmapPass({ atlasSize: 64, padding: 2, ...(bad as object) })).toThrow(
        /TN_ASSETS_LIGHTMAP_CONFIG_INVALID/u,
      );
    }
  });

  it("spot check names a GPU bounce-light value that differs from the CPU's", async () => {
    const { lights, triangles } = lightmapSceneInputs(
      scene.document,
      await lightmapMaterialAlbedo(scene.document),
    );
    const occlusion = await lightmapOcclusionIndex(triangles);
    try {
      const gather = { indirect: FEW, lights, occlusion, triangles };
      const truth = await bake(FEW);
      const raster = rasterize(gather, scene.width, scene.height);
      const { indirect, valid } = raster;
      if (indirect === undefined) throw new Error("bounce light is on, so the raster carries it");
      const texels = scene.width * scene.height;
      expect(cudaSpotCheck(gather, scene.width, scene.height, raster)).toBeNull();
      // Composing the honest raster reproduces the CPU bake before dilation.
      const composed = { ...raster, pixels: raster.pixels.slice() };
      composeIndirect(gather, scene.width, scene.height, composed);
      for (let pixel = 0; pixel < texels; pixel += 1) {
        if (valid[pixel] === 1) {
          expect([...composed.pixels.subarray(pixel * 4, pixel * 4 + 4)]).toEqual([
            ...truth.pixels.subarray(pixel * 4, pixel * 4 + 4),
          ]);
        }
      }
      const liar = indirect.slice();
      for (let index = 0; index < liar.length; index += 4) liar[index] = (liar[index] ?? 0) + 0.25;
      expect(
        cudaSpotCheck(gather, scene.width, scene.height, { ...raster, indirect: liar }),
      ).toMatch(/bounce light is \[.*\] on the GPU and \[.*\] on the CPU/u);
    } finally {
      occlusion.dispose();
    }
  });

  it("keeps filtered bounce light inside one UV chart", () => {
    // Two triangles with no shared UV vertex are two charts; the right one's light stays put.
    const triangle = (x: number) => ({
      albedo: [0.5, 0.5, 0.5] as [number, number, number],
      material: "m",
      normals: [
        [0, 0, 1],
        [0, 0, 1],
        [0, 0, 1],
      ] as [[number, number, number], [number, number, number], [number, number, number]],
      positions: [
        [x, 0, 0],
        [x + 1, 0, 0],
        [x, 1, 0],
      ] as [[number, number, number], [number, number, number], [number, number, number]],
      uv: [
        [x / 8, 0],
        [x / 8 + 0.1, 0],
        [x / 8, 0.1],
      ] as [[number, number], [number, number], [number, number]],
    });
    const width = 8;
    const height = 1;
    const owners = Int32Array.from([0, 0, 0, 0, 1, 1, 1, 1]);
    const indirect = new Float32Array(32);
    for (let pixel = 4; pixel < 8; pixel += 1) indirect[pixel * 4] = 1;
    const pixels = new Uint8Array(32);
    const scene = {
      indirect: FEW,
      lights: [],
      occlusion: { closest: () => null, dispose: () => {}, hits: () => false },
      triangles: [triangle(0), triangle(4)],
    };
    composeIndirect(scene, width, height, { indirect, owners, pixels });
    expect([...pixels.subarray(0, 16)].filter((_, index) => index % 4 === 0)).toEqual([0, 0, 0, 0]);
    expect([...pixels.subarray(16, 32)].filter((_, index) => index % 4 === 0)).toEqual([
      255, 255, 255, 255,
    ]);
  });

  it("rejects out-of-range bounce and occlusion settings by name", () => {
    const options = { atlasSize: 64, padding: 2 };
    expect(lightmapIndirect(options)).toEqual({ ambientOcclusion: null, bounces: 3, samples: 64 });
    expect(lightmapIndirect({ ...options, ambientOcclusion: true }).ambientOcclusion).toEqual(
      DEFAULT_AMBIENT_OCCLUSION,
    );
    expect(
      lightmapIndirect({ ...options, ambientOcclusion: { maxDistance: 0.5 } }).ambientOcclusion,
    ).toEqual({ ...DEFAULT_AMBIENT_OCCLUSION, maxDistance: 0.5 });
    for (const [bad, message] of [
      [{ bounces: -1 }, /bounces must be an integer from 0 to 8/u],
      [{ bounces: 9 }, /bounces must be an integer from 0 to 8/u],
      [{ bounces: 1.5 }, /bounces/u],
      [{ samples: 0 }, /samples must be an integer from 1 to 4096/u],
      [{ samples: 5000 }, /samples/u],
      [{ ambientOcclusion: { maxDistance: 0 } }, /maxDistance must be a positive finite/u],
      [{ ambientOcclusion: { directFraction: 2 } }, /directFraction must be from 0 to 1/u],
      [{ ambientOcclusion: { fullyOccludedFraction: 0 } }, /fullyOccludedFraction/u],
      [{ ambientOcclusion: { reach: 1 } }, /ambientOcclusion.reach is not recognised/u],
      [
        { ambientOcclusion: { maxDistance: "2" } },
        /ambientOcclusion.maxDistance must be a number/u,
      ],
      [{ ambientOcclusion: "yes" }, /ambientOcclusion must be true, false or an object/u],
    ] as const) {
      expect(() => createLightmapPass({ ...options, ...(bad as object) })).toThrow(
        new RegExp(`TN_ASSETS_LIGHTMAP_CONFIG_INVALID: .*${message.source}`, "u"),
      );
    }
  });

  it("seeds each texel's paths by the texel, not by call order", async () => {
    const { lights, triangles } = lightmapSceneInputs(scene.document);
    const occlusion = await lightmapOcclusionIndex(triangles);
    try {
      const gather = { indirect: FEW_AO, lights, occlusion, triangles };
      const triangle = triangles[0];
      if (triangle === undefined) throw new Error("the room has no triangle");
      const at = triangle.positions[0];
      const normal = triangle.normals[0];
      const first = shadeIndirect(7, at, normal, gather);
      shadeIndirect(8, at, normal, gather);
      expect(shadeIndirect(7, at, normal, gather)).toEqual(first);
      expect(shadeIndirect(9, at, normal, gather)).not.toEqual(first);
    } finally {
      occlusion.dispose();
    }
  });
});

describe.skipIf(!available && !required)("lightmap bounce light on CUDA", () => {
  it("is available when TN_REQUIRE_CUDA=1", () => {
    expect(available).toBe(true);
  });

  it.each([
    ["bounce light", FEW],
    ["bounce light with occlusion", FEW_AO],
    ["occlusion only", { ...FEW_AO, bounces: 0 }],
  ])("matches the CPU byte for byte with %s", async (_label, indirect) => {
    const { document, height, width } = await room(128);
    const cpu = await bakeStaticLightmap(document, width, height, 2, "cpu", { indirect });
    const cuda = await bakeStaticLightmap(document, width, height, 2, "cuda", { indirect });
    expect(cuda.backend).toBe("cuda");
    expect(Buffer.from(cuda.pixels).equals(Buffer.from(cpu.pixels))).toBe(true);
    expect([cuda.validTexels, cuda.occludedTexels, cuda.dilatedTexels]).toEqual([
      cpu.validTexels,
      cpu.occludedTexels,
      cpu.dilatedTexels,
    ]);
  });

  it("matches the CPU far from the origin and under a light along an axis", async () => {
    // The kernel's float32 box test must stay conservative for large coordinates and for rays
    // with exactly zero direction components.
    const { document, height, width } = await room(96);
    for (const node of document.getRoot().listScenes()[0]?.listChildren() ?? []) {
      const [x, y, z] = node.getTranslation();
      node.setTranslation([x + 5000, y + 120, z - 3000]);
    }
    const down = document
      .createExtension(KHRLightsPunctual)
      // No rotation: glTF's -Z exactly, so the shadow rays have two zero components.
      .createLight("down")
      .setType("directional")
      .setIntensity(0.5);
    document
      .getRoot()
      .listScenes()[0]
      ?.addChild(document.createNode("down").setExtension("KHR_lights_punctual", down));
    const cpu = await bakeStaticLightmap(document, width, height, 2, "cpu", { indirect: FEW_AO });
    const cuda = await bakeStaticLightmap(document, width, height, 2, "cuda", {
      indirect: FEW_AO,
    });
    expect(Buffer.from(cuda.pixels).equals(Buffer.from(cpu.pixels))).toBe(true);
    expect(cpu.occludedTexels).toBeGreaterThan(0);
  });

  it("returns the raw float32 bounce light the CPU computes for each texel", async () => {
    const { document, height, width } = await room(64);
    const albedo = await lightmapMaterialAlbedo(document);
    const { lights, triangles } = lightmapSceneInputs(document, albedo);
    const raster = await rasterizeCuda(triangles, lights, width, height, {}, FEW_AO);
    expect(raster.indirect?.length).toBe(width * height * 4);
    const occlusion = await lightmapOcclusionIndex(triangles);
    try {
      const gather = { indirect: FEW_AO, lights, occlusion, triangles };
      expect(cudaSpotCheck(gather, width, height, raster)).toBeNull();
    } finally {
      occlusion.dispose();
    }
  });

  it("auto bakes a small atlas on the GPU once bounce light is on", async () => {
    const { document, height, width } = await room(96);
    const auto = await bakeStaticLightmap(document, width, height, 2, "auto", { indirect: FEW });
    expect(auto.backend).toBe("cuda");
    expect(auto).not.toHaveProperty("fallbackReason");
    const direct = await bakeStaticLightmap(document, width, height, 2, "auto");
    expect(direct.fallbackReason).toMatch(/below the 262144-texel CUDA threshold/u);
  });
});
