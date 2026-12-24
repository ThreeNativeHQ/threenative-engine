import { createHash } from "node:crypto";
/**
 * Full lightmap cook phase timing (engine foundations P3): pairs complete CPU and CUDA lightmap
 * passes on the room fixture, checks that their GLB and KTX2 hashes match, and reports the phase
 * spans the pass publishes on diagnostics channel `threenative:assets:lightmap-timing`.
 *
 *   pnpm exec tsx scripts/bench-lightmap-cook.ts [--atlas 4096] [--detail 3] [--pairs 5] [--gi] [--out file.json]
 *
 * `--gi` keeps the pass defaults (3 bounces, 64 samples per texel); without it the cook is direct
 * light only (`bounces: 0`), as in the PRD-983 large-cook table. Takes the shared GPU measurement
 * slot (~/.cache/tmp-tn/gpu-measure.owner, the protocol scripts/stress-fair.mjs uses) and waits
 * while another session holds it. One warm-up pass per backend runs before the timed pairs.
 */
import { channel } from "node:diagnostics_channel";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { lightmapRoomGlb } from "../packages/assets/__tests__/fixtures/lightmap-scene.js";
import type { IAssetPassOutput } from "../packages/assets/src/compile.js";
import { cudaLightmapBinary } from "../packages/assets/src/passes/lightmap-bake-cuda.js";
import {
  type ILightmapTimingSpan,
  LIGHTMAP_TIMING_CHANNEL,
} from "../packages/assets/src/passes/lightmap-bake.js";
import { createLightmapPass } from "../packages/assets/src/passes/lightmap.js";

type Backend = "cpu" | "cuda";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
};
const atlasSize = Number(flag("--atlas") ?? 4096);
const detail = Number(flag("--detail") ?? 3);
const pairs = Number(flag("--pairs") ?? 5);
const gi = args.includes("--gi");
const out = flag("--out");
const SLOT = process.env.TN_GPU_SLOT ?? path.join(homedir(), ".cache/tmp-tn/gpu-measure.owner");

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const median = (values: number[]) => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};
const round = (value: number) => Math.round(value * 10) / 10;
const sha256 = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");

interface ICookRun {
  readonly backend: Backend;
  readonly glbSha256: string;
  readonly ktx2Sha256: string;
  readonly metadata: Readonly<Record<string, unknown>> | undefined;
  readonly pair: number;
  readonly spans: readonly ILightmapTimingSpan[];
  readonly totalMs: number;
}

async function takeSlot(minutes: number): Promise<() => void> {
  while (existsSync(SLOT)) {
    const [owner, start, held] = readFileSync(SLOT, "utf8").trim().split(" ");
    if (Date.now() > Date.parse(start ?? "") + Number(held) * 60_000) break;
    console.error(`GPU slot held by ${owner ?? "?"}, waiting`);
    await sleep(15_000);
  }
  const mine = `lightmap-cook ${new Date().toISOString()} ${String(minutes)}`;
  mkdirSync(path.dirname(SLOT), { recursive: true });
  writeFileSync(SLOT, `${mine}\n`);
  return () => {
    if (existsSync(SLOT) && readFileSync(SLOT, "utf8").trim() === mine)
      rmSync(SLOT, { force: true });
  };
}

async function cook(glb: Buffer, backend: Backend): Promise<Omit<ICookRun, "pair">> {
  const spans: ILightmapTimingSpan[] = [];
  const listener = (message: unknown) => spans.push(message as ILightmapTimingSpan);
  channel(LIGHTMAP_TIMING_CHANNEL).subscribe(listener);
  const startedAt = performance.now();
  let output: IAssetPassOutput;
  try {
    output = (await createLightmapPass({
      atlasSize,
      backend,
      padding: 2,
      ...(gi ? {} : { bounces: 0 }),
    }).apply(glb, "room.glb")) as IAssetPassOutput;
  } finally {
    channel(LIGHTMAP_TIMING_CHANNEL).unsubscribe(listener);
  }
  const totalMs = performance.now() - startedAt;
  const lightmap = output.auxiliaryOutputs?.find((item) => item.role === "lightmap");
  if (lightmap === undefined) throw new Error(`${backend} cook returned no lightmap output`);
  return {
    backend,
    glbSha256: sha256(output.buffer),
    ktx2Sha256: sha256(lightmap.buffer),
    metadata: lightmap.metadata,
    spans,
    totalMs,
  };
}

function spanMedian(runs: readonly ICookRun[], name: string): number | undefined {
  const values = runs
    .map((run) => run.spans.find((span) => span.name === name)?.durationMs)
    .filter((value): value is number => value !== undefined);
  return values.length === 0 ? undefined : round(median(values));
}

function summarize(runs: readonly ICookRun[]) {
  const names = [...new Set(runs.flatMap((run) => run.spans.map((span) => span.name)))];
  const spans = Object.fromEntries(names.map((name) => [name, spanMedian(runs, name)]));
  const totalMs = round(median(runs.map((run) => run.totalMs)));
  const get = (name: string) => spanMedian(runs, name) ?? 0;
  const etaKernel = get("cuda.kernel");
  const cudaPhases =
    runs[0]?.backend === "cuda"
      ? {
          childLaunchMs: round(get("cuda.launch") + Math.max(0, get("cuda.wait") - etaKernel)),
          dilationMs: get("dilate") ?? 0,
          ktx2Ms: get("ktx2"),
          otherMs: round(
            totalMs -
              get("unwrap") -
              get("cuda.request") -
              get("cuda.requestTransfer") -
              get("cuda.response") -
              get("cuda.decode") -
              get("cuda.launch") -
              Math.max(0, get("cuda.wait") - etaKernel) -
              etaKernel -
              get("dilate") -
              get("ktx2"),
          ),
          shadingMs: etaKernel,
          transfersMs: round(
            get("cuda.request") +
              get("cuda.requestTransfer") +
              get("cuda.response") +
              get("cuda.decode"),
          ),
          unwrapMs: get("unwrap"),
        }
      : undefined;
  return {
    phases: cudaPhases,
    spans,
    totalMs,
  };
}

const release = await takeSlot(Number(flag("--minutes") ?? 30));
try {
  const glb = await lightmapRoomGlb(detail);
  const inputSha256 = sha256(glb);
  const compileStartedAt = performance.now();
  await cudaLightmapBinary();
  const compileOrCacheMs = performance.now() - compileStartedAt;
  // Warm both backends at the measured size once before the pairs; hashes must still match.
  const warmup: Partial<Record<Backend, string>> = {};
  const warmStartedAt = performance.now();
  for (const backend of ["cpu", "cuda"] as const) {
    const warmed = await cook(glb, backend);
    warmup[backend] = `${warmed.glbSha256}/${warmed.ktx2Sha256}`;
  }
  const warmupMs = performance.now() - warmStartedAt;
  const runs: ICookRun[] = [];
  for (let pair = 0; pair < pairs; pair += 1) {
    const order: readonly Backend[] = pair % 2 === 0 ? ["cpu", "cuda"] : ["cuda", "cpu"];
    for (const backend of order) {
      const result = await cook(glb, backend);
      runs.push({ ...result, pair });
      console.error(
        `pair ${String(pair + 1)}/${String(pairs)} ${backend}: ${String(Math.round(result.totalMs))} ms`,
      );
    }
  }
  const first = runs[0];
  if (first === undefined) throw new Error("--pairs must be at least 1");
  for (const run of runs) {
    if (run.glbSha256 !== first.glbSha256 || run.ktx2Sha256 !== first.ktx2Sha256) {
      throw new Error(
        `output hash mismatch: ${run.backend} pair ${String(run.pair)} GLB ${run.glbSha256} KTX2 ${run.ktx2Sha256}`,
      );
    }
    const metadata = JSON.stringify({ ...run.metadata, backend: undefined });
    if (metadata !== JSON.stringify({ ...first.metadata, backend: undefined })) {
      throw new Error(`metadata mismatch: ${run.backend} pair ${String(run.pair)}`);
    }
  }
  const cpu = runs.filter((run) => run.backend === "cpu");
  const cuda = runs.filter((run) => run.backend === "cuda");
  const report = {
    atlasSize,
    cuda: summarize(cuda),
    detail,
    gi,
    inputBytes: glb.length,
    inputSha256,
    ktx2Sha256: first.ktx2Sha256,
    node: process.version,
    pairs,
    compileOrCacheMs: Math.round(compileOrCacheMs),
    warmup: { hashes: warmup, ms: Math.round(warmupMs) },
    cpu: summarize(cpu),
    glbSha256: first.glbSha256,
    runs: runs.map((run) => ({
      backend: run.backend,
      pair: run.pair,
      spans: Object.fromEntries(run.spans.map((span) => [span.name, round(span.durationMs)])),
      totalMs: round(run.totalMs),
    })),
  };
  console.log(JSON.stringify(report));
  if (out !== undefined) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
} finally {
  release();
}
