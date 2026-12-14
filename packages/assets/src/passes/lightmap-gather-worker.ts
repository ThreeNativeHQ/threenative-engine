import { parentPort, workerData } from "node:worker_threads";
import {
  type ILightmapIndirect,
  type IPunctualLight,
  type ITriangle,
  gatherTexels,
  lightmapOcclusionIndex,
  shadeTriangles,
} from "./lightmap-bake.js";

/**
 * One CPU lightmap bake worker: shades triangle chunks (direct light), then texel chunks (bounce
 * light), pulling each chunk from a shared counter until none remain.
 */
interface IBakeJob {
  /** [next triangle chunk, next texel chunk, shadowed writes] */
  readonly counters: SharedArrayBuffer;
  readonly height: number;
  readonly indirect: ILightmapIndirect;
  readonly lights: readonly IPunctualLight[];
  readonly output: SharedArrayBuffer | null;
  readonly owners: SharedArrayBuffer;
  readonly pixels: SharedArrayBuffer;
  readonly texelChunk: number;
  readonly triangleChunk: number;
  readonly triangles: readonly ITriangle[];
  readonly width: number;
}

const job = workerData as IBakeJob;
const occlusion = await lightmapOcclusionIndex(job.triangles);
try {
  const scene = { indirect: job.indirect, lights: job.lights, occlusion, triangles: job.triangles };
  const counters = new Int32Array(job.counters);
  const owners = new Int32Array(job.owners);
  const pixels = new Uint8Array(job.pixels);
  const triangles = job.triangles.length;
  let occluded = 0;
  for (;;) {
    const first = Atomics.add(counters, 0, 1) * job.triangleChunk;
    if (first >= triangles) break;
    const last = Math.min(triangles, first + job.triangleChunk);
    occluded += shadeTriangles(scene, job.width, job.height, owners, pixels, first, last);
  }
  Atomics.add(counters, 2, occluded);
  if (job.output !== null) {
    const output = new Float32Array(job.output);
    const texels = job.width * job.height;
    for (;;) {
      const first = Atomics.add(counters, 1, 1) * job.texelChunk;
      if (first >= texels) break;
      const last = Math.min(texels, first + job.texelChunk);
      gatherTexels(scene, job.width, job.height, owners, output, first, last);
    }
  }
} finally {
  occlusion.dispose();
}
parentPort?.postMessage("done");
