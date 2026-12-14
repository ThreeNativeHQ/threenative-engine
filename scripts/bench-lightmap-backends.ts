/**
 * CPU vs CUDA static-lightmap bake on the room fixture (PRD-981).
 *
 *   pnpm exec tsx scripts/bench-lightmap-backends.ts [--out result.json] [--png dir] [--reps 3] [--gi]
 *
 * `--gi` bakes the pass defaults (3 bounces, 64 paths per texel) instead of direct light only, on
 * the CPU's worker threads and on CUDA, up to the 2048 atlas.
 *
 * Takes the shared GPU measurement slot (~/.cache/tmp-tn/gpu-measure.owner, the protocol
 * scripts/stress-fair.mjs uses) and waits while another session holds it. Per size it builds the
 * xatlas UV2 once, warms both backends, then times `bakeStaticLightmap` in A B B A order. The CUDA
 * time includes process spawn, request/response transfer and the JavaScript dilation; the kernel
 * time is the device-side span (BVH build, upload, coverage, shading, download).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { PNG } from "pngjs";
import { lightmapRoomGlb } from "../packages/assets/__tests__/fixtures/lightmap-scene.js";
import type { IAssetPassOutput } from "../packages/assets/src/compile.js";
import {
  cudaLightmapBinary,
  rasterizeCuda,
} from "../packages/assets/src/passes/lightmap-bake-cuda.js";
import {
  bakeStaticLightmap,
  lightmapMaterialAlbedo,
  lightmapSceneInputs,
} from "../packages/assets/src/passes/lightmap-bake.js";
import { createLightmapPass, lightmapIndirect } from "../packages/assets/src/passes/lightmap.js";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
};
const reps = Number(flag("--reps") ?? 3);
const out = flag("--out");
const pngDir = flag("--png");
const gi = args.includes("--gi");
const indirect = lightmapIndirect({ atlasSize: 4, padding: 1, ...(gi ? {} : { bounces: 0 }) });
const SLOT = process.env.TN_GPU_SLOT ?? path.join(homedir(), ".cache/tmp-tn/gpu-measure.owner");
const CASES = [
  { atlasSize: 512, detail: 0.5 },
  { atlasSize: 1024, detail: 1 },
  { atlasSize: 2048, detail: 2 },
  { atlasSize: 4096, detail: 3 },
].filter((row) => !gi || row.atlasSize <= 2048);

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const median = (values: number[]) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};

async function takeSlot(minutes: number): Promise<() => void> {
  while (existsSync(SLOT)) {
    const [owner, start, held] = readFileSync(SLOT, "utf8").trim().split(" ");
    if (Date.now() > Date.parse(start ?? "") + Number(held) * 60_000) break;
    console.error(`GPU slot held by ${owner ?? "?"}, waiting`);
    await sleep(15_000);
  }
  const mine = `lightmap-bench ${new Date().toISOString()} ${String(minutes)}`;
  mkdirSync(path.dirname(SLOT), { recursive: true });
  writeFileSync(SLOT, `${mine}\n`);
  return () => {
    if (existsSync(SLOT) && readFileSync(SLOT, "utf8").trim() === mine)
      rmSync(SLOT, { force: true });
  };
}

function writePng(file: string, pixels: Uint8Array, width: number, height: number): void {
  const png = new PNG({ height, width });
  png.data = Buffer.from(pixels);
  writeFileSync(file, PNG.sync.write(png));
}

const release = await takeSlot(gi ? 120 : 30);
try {
  // Cold compile in an empty cache, then every timed run reuses that binary.
  const coldCache = mkdtempSync(path.join(tmpdir(), "tn-lightmap-bench-"));
  process.env.XDG_CACHE_HOME = coldCache;
  const compileStart = performance.now();
  await cudaLightmapBinary();
  const coldCompileMs = performance.now() - compileStart;
  const rows = [];
  const indirectOptions = gi ? {} : { bounces: 0 };
  for (const { atlasSize, detail } of CASES) {
    const glb = await lightmapRoomGlb(detail);
    const passStart = performance.now();
    const cooked = (await createLightmapPass({
      atlasSize,
      backend: "cpu",
      padding: 2,
      ...indirectOptions,
    }).apply(glb, "room.glb")) as IAssetPassOutput;
    const cpuPassMs = performance.now() - passStart;
    const cudaPassStart = performance.now();
    await createLightmapPass({ atlasSize, backend: "cuda", padding: 2, ...indirectOptions }).apply(
      glb,
      "room.glb",
    );
    const cudaPassMs = performance.now() - cudaPassStart;
    const document = await new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .readBinary(cooked.buffer);
    const atlas = cooked.entry?.lightmapAtlas as { height: number; width: number };
    const triangles = document
      .getRoot()
      .listMeshes()
      .flatMap((mesh) => mesh.listPrimitives())
      .reduce((sum, primitive) => sum + (primitive.getIndices()?.getCount() ?? 0) / 3, 0);
    const bake = (backend: "cpu" | "cuda") =>
      bakeStaticLightmap(document, atlas.width, atlas.height, 2, backend, { indirect });
    // A GI bake is minutes long: no warm-up, and one A B pair per rep.
    if (!gi) {
      await bake("cpu");
      await bake("cuda");
    }
    const times = { cpu: [] as number[], cuda: [] as number[] };
    let cpu = gi ? undefined : await bake("cpu");
    let cuda = gi ? undefined : await bake("cuda");
    for (let rep = 0; rep < reps; rep += 1) {
      for (const backend of rep % 2 === 0
        ? (["cpu", "cuda"] as const)
        : (["cuda", "cpu"] as const)) {
        const start = performance.now();
        const result = await bake(backend);
        times[backend].push(performance.now() - start);
        if (backend === "cpu") cpu = result;
        else cuda = result;
      }
    }
    if (cpu === undefined || cuda === undefined) throw new Error("--reps must be at least 1");
    // Device-side span and allocation from the kernel's own report.
    const inputs = lightmapSceneInputs(document, await lightmapMaterialAlbedo(document));
    const kernel = await rasterizeCuda(
      inputs.triangles,
      inputs.lights,
      atlas.width,
      atlas.height,
      {},
      indirect,
    );
    let differingBytes = 0;
    let maxDifference = 0;
    for (let index = 0; index < cpu.pixels.length; index += 1) {
      const difference = Math.abs((cpu.pixels[index] ?? 0) - (cuda.pixels[index] ?? 0));
      if (difference !== 0) differingBytes += 1;
      maxDifference = Math.max(maxDifference, difference);
    }
    if (pngDir !== undefined) {
      mkdirSync(pngDir, { recursive: true });
      writePng(
        path.join(pngDir, `lightmap-${String(atlasSize)}-cpu.png`),
        cpu.pixels,
        atlas.width,
        atlas.height,
      );
      writePng(
        path.join(pngDir, `lightmap-${String(atlasSize)}-cuda.png`),
        cuda.pixels,
        atlas.width,
        atlas.height,
      );
    }
    const cpuMs = median(times.cpu);
    const cudaMs = median(times.cuda);
    const row = {
      atlas: `${String(atlas.width)}x${String(atlas.height)}`,
      cpuBakeMs: Math.round(cpuMs),
      cpuPassMs: Math.round(cpuPassMs),
      cudaBakeMs: Math.round(cudaMs),
      cudaDeviceMiB: Math.round(kernel.deviceBytes / 2 ** 20),
      cudaKernelMs: Math.round(kernel.kernelMs),
      cudaPassMs: Math.round(cudaPassMs),
      device: cuda.device,
      differingBytes,
      lights: inputs.lights.length,
      maxDifference,
      occludedTexels: cpu.occludedTexels,
      reps,
      speedup: Number((cpuMs / cudaMs).toFixed(2)),
      timeSavedPercent: Number((100 * (1 - cudaMs / cpuMs)).toFixed(1)),
      triangles,
      validTexels: cpu.validTexels,
    };
    console.log(JSON.stringify(row));
    rows.push(row);
  }
  rmSync(coldCache, { force: true, recursive: true });
  const report = {
    coldCompileMs: Math.round(coldCompileMs),
    device: rows[0]?.device,
    node: process.version,
    rows,
  };
  console.log(JSON.stringify({ coldCompileMs: report.coldCompileMs, device: report.device }));
  if (out !== undefined) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
} finally {
  release();
}
