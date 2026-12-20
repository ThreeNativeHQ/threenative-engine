import { constants as constants_ } from "node:buffer";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  constants,
  accessSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { LIGHTMAP_CUDA_SOURCE } from "./lightmap-bake-kernel.js";
import {
  DIRECT_LIGHT_ONLY,
  type ILightmapIndirect,
  type IPunctualLight,
  type ITriangle,
  publishLightmapDuration,
  publishLightmapSpan,
} from "./lightmap-bake.js";

/**
 * Optional development-time CUDA backend for the static lightmap bake (PRD-981).
 *
 * The CPU baker in `lightmap-bake.ts` stays the default and the reference. This backend runs the
 * same texel walk on an NVIDIA GPU: per-triangle coverage, then one thread per texel write that
 * shades every light and casts its shadow ray through a BVH. The kernel repeats the CPU arithmetic
 * operation for operation in double precision, compiled with `-fmad=false` because JavaScript never
 * fuses a multiply-add, so its output matches the CPU bake byte for byte on the parity fixtures.
 *
 * Nothing here is a runtime dependency: players load the same standard `.ktx2`. The kernel is
 * compiled once per source/toolkit pair with the machine's own `nvcc` into a private cache and run
 * as a child process with a fixed argument list (no shell). Every failure throws a named error;
 * an explicit CUDA request never falls back to the CPU in silence.
 */

const execFileAsync = promisify(execFile);
const COMPILE_TIMEOUT_MS = 180_000;
const BAKE_TIMEOUT_MS = 30 * 60_000;
const STDERR_LIMIT = 16_384;
const INPUT_MAGIC = 0x4d4c4e54; // "TNLM"
const OUTPUT_MAGIC = 0x4f4c4e54; // "TNLO"
const PROTOCOL_VERSION = 3;
// Per texel: RGBA, a valid flag, and the int32 index of the triangle that wrote it (-1: none).
const BYTES_PER_TEXEL = 4 + 1 + 4;
/** Raw bounce light (RGB) and occlusion as float32, present when bounce light or AO is on. */
const INDIRECT_BYTES_PER_TEXEL = 16;
const TRIANGLE_DOUBLES = 27;
const HEADER_BYTES = 4 * 6 + 4 * 4 + 4 * 8;
const LIGHT_BYTES = 8 + 13 * 8;
const OUTPUT_HEADER_BYTES = 4 + 4 + 8 + 8 + 8 + 256;
// sm_75 (Turing) is the oldest architecture CUDA 13 still targets; the embedded PTX lets the
// driver JIT the same kernel for any newer GPU.
const NVCC_ARCH = ["-gencode", "arch=compute_75,code=[sm_75,compute_75]"];
// -fmad=false is what keeps the kernel byte-identical to the CPU: every flag is in the cache hash.
const NVCC_FLAGS = ["-O3", "-std=c++17", "-fmad=false", ...NVCC_ARCH];

export interface ICudaLightmapRaster {
  readonly device: string;
  readonly deviceBytes: number;
  readonly kernelMs: number;
  readonly occludedTexels: number;
  /** Unfiltered bounce light and occlusion, four float32 per texel; absent for direct light only. */
  readonly indirect?: Float32Array;
  /** The triangle whose write survived on each texel, or -1; the CPU spot check reads it. */
  readonly owners: Int32Array;
  readonly pixels: Uint8Array;
  readonly valid: Uint8Array;
}

/** Test seams only: a toolkit environment, fallback roots and a deadline. */
export interface ICudaRunOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly nvccFallbacks?: readonly string[];
  readonly timeoutMs?: number;
}

export function cudaUnavailable(reason: string): Error {
  return new Error(
    `TN_ASSETS_LIGHTMAP_CUDA_UNAVAILABLE: lightmap backend "cuda" was requested but ${reason}. Remove assets.models.lightmap.backend (or set it to "cpu") to bake on the CPU.`,
  );
}

/**
 * A cached kernel runs only when this user owns it and its folder and neither is group- or
 * world-writable: the cache path is predictable, so a shared XDG_CACHE_HOME must not plant code.
 */
function ownedPrivately(file: string): boolean {
  const uid = process.getuid?.();
  if (uid === undefined) return true;
  return [file, path.dirname(file)].every((entry) => {
    const stats = statSync(entry);
    return stats.uid === uid && (stats.mode & 0o022) === 0;
  });
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

const STANDARD_NVCC = ["/usr/local/cuda/bin/nvcc", "/opt/cuda/bin/nvcc"];

/** The toolkit's own `nvcc`: CUDA_PATH/CUDA_HOME, then PATH, then the standard install roots. */
export function resolveNvcc(
  env: NodeJS.ProcessEnv = process.env,
  fallbacks: readonly string[] = STANDARD_NVCC,
): string | null {
  const roots = [env.CUDA_PATH, env.CUDA_HOME].filter(
    (value): value is string => typeof value === "string" && path.isAbsolute(value),
  );
  const candidates = [
    ...roots.map((root) => path.join(root, "bin", "nvcc")),
    ...(env.PATH ?? "")
      .split(path.delimiter)
      .filter((entry) => path.isAbsolute(entry))
      .map((entry) => path.join(entry, "nvcc")),
    ...fallbacks,
  ];
  return candidates.find(isExecutable) ?? null;
}

function cacheRoot(env: NodeJS.ProcessEnv): string {
  const base =
    typeof env.XDG_CACHE_HOME === "string" && path.isAbsolute(env.XDG_CACHE_HOME)
      ? env.XDG_CACHE_HOME
      : path.join(homedir(), ".cache");
  return path.join(base, "threenative", "lightmap-cuda");
}

const versions = new Map<string, Promise<string>>();
const building = new Map<string, Promise<string>>();

function nvccVersion(nvcc: string): Promise<string> {
  let pending = versions.get(nvcc);
  if (pending === undefined) {
    pending = execFileAsync(nvcc, ["--version"], { timeout: 30_000 }).then(
      (result) => result.stdout,
      (error: unknown) => {
        versions.delete(nvcc);
        throw cudaUnavailable(`'${nvcc} --version' failed (${errorText(error)})`);
      },
    );
    versions.set(nvcc, pending);
  }
  return pending;
}

async function compileKernel(nvcc: string, binary: string): Promise<string> {
  const directory = path.dirname(binary);
  mkdirSync(directory, { mode: 0o700, recursive: true });
  const unique = `${String(process.pid)}-${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
  const source = path.join(directory, `lightmap-bake-${unique}.cu`);
  const output = path.join(directory, `lightmap-bake-${unique}.tmp`);
  writeFileSync(source, LIGHTMAP_CUDA_SOURCE, { mode: 0o600 });
  try {
    await execFileAsync(nvcc, [...NVCC_FLAGS, "-o", output, source], {
      maxBuffer: 4 * 1024 * 1024,
      timeout: COMPILE_TIMEOUT_MS,
    });
    // A rename is atomic: a concurrent worker sees no binary or a whole one, never a partial file.
    renameSync(output, binary);
  } catch (error) {
    rmSync(output, { force: true });
    throw cudaUnavailable(`nvcc could not compile the bake kernel (${errorText(error)})`);
  } finally {
    rmSync(source, { force: true });
  }
  return binary;
}

/** Compiles (or reuses) the bake kernel for this machine's toolkit. Throws the named reason. */
export async function cudaLightmapBinary(
  env: NodeJS.ProcessEnv = process.env,
  fallbacks: readonly string[] = STANDARD_NVCC,
): Promise<string> {
  const nvcc = resolveNvcc(env, fallbacks);
  if (nvcc === null) {
    throw cudaUnavailable(
      "no nvcc was found in CUDA_PATH, CUDA_HOME, PATH, /usr/local/cuda or /opt/cuda",
    );
  }
  const hash = createHash("sha256")
    .update(LIGHTMAP_CUDA_SOURCE)
    .update(await nvccVersion(nvcc))
    .update(NVCC_FLAGS.join(" "))
    .digest("hex")
    .slice(0, 24);
  const binary = path.join(cacheRoot(env), hash, "lightmap-bake");
  if (isExecutable(binary)) {
    if (!ownedPrivately(binary)) {
      throw cudaUnavailable(
        `the cached kernel '${binary}' or its folder is not owned by this user or is writable by others`,
      );
    }
    return binary;
  }
  let pending = building.get(binary);
  if (pending === undefined) {
    // Kept after a failure too: a toolkit that cannot compile is not retried for every model.
    // A different nvcc hashes to a different binary, so a fixed toolkit compiles afresh.
    pending = compileKernel(nvcc, binary);
    building.set(binary, pending);
  }
  return pending;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    const detail =
      typeof stderr === "string" && stderr.trim() !== "" ? stderr.trim() : error.message;
    return detail.slice(0, STDERR_LIMIT);
  }
  return String(error);
}

function lightType(light: IPunctualLight): number {
  return light.type === "directional" ? 0 : light.type === "point" ? 1 : 2;
}

/**
 * Host-endian request (the kernel runs on the same machine): a 6 x u32 header; the bounce settings
 * (u32 samples, bounces, occlusion flag, pad; doubles maxDistance, directFraction,
 * indirectFraction, fullyOccludedFraction); 27 doubles per triangle (world positions, world
 * normals, TEXCOORD_1, diffuse albedo); then per light a u32 type, a u32 pad and 13 doubles.
 */
export function encodeCudaRequest(
  triangles: readonly ITriangle[],
  lights: readonly IPunctualLight[],
  width: number,
  height: number,
  indirect: ILightmapIndirect = DIRECT_LIGHT_ONLY,
): Buffer {
  const headerBytes = HEADER_BYTES;
  const lightsAt = headerBytes + triangles.length * TRIANGLE_DOUBLES * 8;
  const bytes = new ArrayBuffer(lightsAt + lights.length * LIGHT_BYTES);
  new Uint32Array(bytes, 0, 6).set([
    INPUT_MAGIC,
    PROTOCOL_VERSION,
    width,
    height,
    triangles.length,
    lights.length,
  ]);
  const ao = indirect.ambientOcclusion;
  new Uint32Array(bytes, 24, 4).set([indirect.samples, indirect.bounces, ao === null ? 0 : 1, 0]);
  new Float64Array(bytes, 40, 4).set(
    ao === null
      ? [0, 0, 0, 0]
      : [ao.maxDistance, ao.directFraction, ao.indirectFraction, ao.fullyOccludedFraction],
  );
  const doubles = new Float64Array(bytes, headerBytes, triangles.length * TRIANGLE_DOUBLES);
  for (const [index, triangle] of triangles.entries()) {
    doubles.set(
      [
        ...triangle.positions.flat(),
        ...triangle.normals.flat(),
        ...triangle.uv.flat(),
        ...triangle.albedo,
      ],
      index * TRIANGLE_DOUBLES,
    );
  }
  for (const [index, light] of lights.entries()) {
    const at = lightsAt + index * LIGHT_BYTES;
    new Uint32Array(bytes, at, 2).set([lightType(light), 0]);
    new Float64Array(bytes, at + 8, 13).set([
      ...light.color,
      ...light.direction,
      ...light.position,
      light.intensity,
      light.range ?? Number.NaN, // NaN: no range
      // The CPU baker evaluates these cosines in JavaScript; sending them keeps libm out of parity.
      Math.cos(light.outerConeAngle),
      Math.cos(light.innerConeAngle),
    ]);
  }
  return Buffer.from(bytes);
}

function responseBytes(texels: number, gathers: boolean): number {
  return (
    OUTPUT_HEADER_BYTES + texels * (BYTES_PER_TEXEL + (gathers ? INDIRECT_BYTES_PER_TEXEL : 0))
  );
}

export function decodeCudaResponse(
  output: Buffer,
  width: number,
  height: number,
  gathers = false,
): ICudaLightmapRaster {
  const texels = width * height;
  const expected = responseBytes(texels, gathers);
  if (output.length !== expected) {
    throw new Error(
      `TN_ASSETS_LIGHTMAP_CUDA_FAILED: the bake kernel returned ${String(output.length)} bytes; expected ${String(expected)}.`,
    );
  }
  if (output.readUInt32LE(0) !== OUTPUT_MAGIC || output.readUInt32LE(4) !== PROTOCOL_VERSION) {
    throw new Error("TN_ASSETS_LIGHTMAP_CUDA_FAILED: the bake kernel returned an unknown header.");
  }
  const device = output
    .subarray(32, 32 + 256)
    .toString("utf8")
    .replace(/\0[\s\S]*$/u, "");
  const body = OUTPUT_HEADER_BYTES;
  return {
    device,
    deviceBytes: Number(output.readBigUInt64LE(24)),
    kernelMs: output.readDoubleLE(16),
    occludedTexels: Number(output.readBigUInt64LE(8)),
    pixels: new Uint8Array(output.buffer, output.byteOffset + body, texels * 4).slice(),
    owners: new Int32Array(
      new Uint8Array(output.buffer, output.byteOffset + body + texels * 5, texels * 4).slice()
        .buffer,
    ),
    valid: new Uint8Array(output.buffer, output.byteOffset + body + texels * 4, texels).slice(),
    ...(gathers
      ? {
          indirect: new Float32Array(
            new Uint8Array(
              output.buffer,
              output.byteOffset + body + texels * 9,
              texels * 16,
            ).slice().buffer,
          ),
        }
      : {}),
  };
}

/** Runs the compiled kernel on one request; exported for the protocol and timeout specs. */
export function runCudaKernel(
  binary: string,
  input: Buffer,
  timeoutMs: number,
  env: NodeJS.ProcessEnv = process.env,
  maxBytes = Number.POSITIVE_INFINITY,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const spawnStartedAt = performance.now();
    const child = spawn(binary, [], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const chunks: Buffer[] = [];
    let stderr = "";
    let timedOut = false;
    let received = 0;
    let oversized = false;
    let spawnedAt: number | undefined;
    let writtenAt: number | undefined;
    let firstChunkAt: number | undefined;
    child.once("spawn", () => {
      spawnedAt = performance.now();
      publishLightmapSpan("cuda.launch", spawnStartedAt);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (firstChunkAt === undefined) {
        firstChunkAt = performance.now();
        if (writtenAt !== undefined) publishLightmapSpan("cuda.wait", writtenAt);
      }
      received += chunk.length;
      if (received > maxBytes) {
        oversized = true;
        child.kill("SIGKILL");
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < STDERR_LIMIT) stderr += chunk.toString("utf8");
    });
    child.stdin.on("error", () => {
      // The exit handler reports the kernel's own reason; EPIPE only means it stopped reading.
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(cudaUnavailable(`the bake kernel could not start (${error.message})`));
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(
          new Error(
            `TN_ASSETS_LIGHTMAP_CUDA_TIMEOUT: the CUDA bake exceeded ${String(timeoutMs)} ms and was stopped.`,
          ),
        );
        return;
      }
      if (oversized) {
        reject(
          new Error(
            `TN_ASSETS_LIGHTMAP_CUDA_FAILED: the bake kernel wrote more than ${String(maxBytes)} bytes.`,
          ),
        );
        return;
      }
      if (code !== 0) {
        const reason = stderr.trim().slice(0, STDERR_LIMIT) || `exit ${String(code ?? signal)}`;
        // The kernel names its own errors (TN_ASSETS_LIGHTMAP_CUDA_*); keep its line as the message.
        const named = /TN_ASSETS_LIGHTMAP_CUDA_[A-Z_]+: .*/u.exec(reason)?.[0];
        reject(new Error(named ?? `TN_ASSETS_LIGHTMAP_CUDA_FAILED: ${reason}`));
        return;
      }
      try {
        const response = Buffer.concat(chunks);
        if (firstChunkAt !== undefined)
          publishLightmapSpan("cuda.response", firstChunkAt, { bytes: received });
        resolve(response);
      } catch (error) {
        reject(
          new Error(
            `TN_ASSETS_LIGHTMAP_CUDA_FAILED: could not hold the response (${errorText(error)}).`,
          ),
        );
      }
    });
    child.stdin.end(input, () => {
      writtenAt = performance.now();
      publishLightmapSpan("cuda.requestTransfer", spawnedAt ?? spawnStartedAt, {
        bytes: input.length,
      });
    });
  });
}

/** Rasterizes and shades the atlas on the GPU. Dilation and bookkeeping stay in the caller. */
export async function rasterizeCuda(
  triangles: readonly ITriangle[],
  lights: readonly IPunctualLight[],
  width: number,
  height: number,
  options: ICudaRunOptions = {},
  indirect: ILightmapIndirect = DIRECT_LIGHT_ONLY,
): Promise<ICudaLightmapRaster> {
  const env = options.env ?? process.env;
  const gathers = indirect.bounces > 0 || indirect.ambientOcclusion !== null;
  const expected = responseBytes(width * height, gathers);
  if (expected > constants_.MAX_LENGTH) {
    throw new Error(
      `TN_ASSETS_LIGHTMAP_CUDA_FAILED: a ${String(width)}x${String(height)} response needs ${String(expected)} bytes, above Node's ${String(constants_.MAX_LENGTH)}-byte Buffer limit.`,
    );
  }
  const binaryStartedAt = performance.now();
  const binary = await cudaLightmapBinary(env, options.nvccFallbacks ?? STANDARD_NVCC);
  publishLightmapSpan("cuda.binary", binaryStartedAt);
  if (!existsSync(binary)) throw cudaUnavailable(`the compiled kernel '${binary}' is missing`);
  const requestStartedAt = performance.now();
  const request = encodeCudaRequest(triangles, lights, width, height, indirect);
  publishLightmapSpan("cuda.request", requestStartedAt, { bytes: request.length });
  const kernelStartedAt = performance.now();
  const output = await runCudaKernel(
    binary,
    request,
    options.timeoutMs ?? BAKE_TIMEOUT_MS,
    env,
    expected,
  );
  publishLightmapSpan("cuda.kernelWall", kernelStartedAt, { bytes: output.length });
  const decodeStartedAt = performance.now();
  const raster = decodeCudaResponse(output, width, height, gathers);
  publishLightmapSpan("cuda.decode", decodeStartedAt, { bytes: output.length });
  publishLightmapDuration("cuda.kernel", raster.kernelMs, {
    device: raster.device,
    deviceBytes: raster.deviceBytes,
  });
  return raster;
}
