import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type IReliefField,
  checkRelief,
  reliefGrids,
  reliefSource,
  writeRelief,
} from "../runtime/relief.js";

const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
type Grids = ReturnType<typeof reliefGrids>;

function validGrid(grid: Grids[number]): boolean {
  return (
    Number.isSafeInteger(grid.columns) &&
    Number.isSafeInteger(grid.rows) &&
    grid.columns >= 1 &&
    grid.rows >= 1 &&
    grid.cell > 0 &&
    Number.isFinite(grid.cell) &&
    grid.heights.length === grid.columns * grid.rows
  );
}

/** The CPU relief: every grid written at its own column, packed as half-float texels. */
function cpuRelief(grids: Grids, length: number): Buffer {
  const pixels = new Uint16Array(length / 2);
  let start = 0;
  for (const { columns, rows, cell, heights } of grids) {
    writeRelief(pixels.subarray(start), columns, 0, columns, rows, cell, heights);
    start += columns * rows * 4;
  }
  return Buffer.from(pixels.buffer);
}

function cuda(grids: Grids, length: number) {
  const parts = [Buffer.from(new Uint32Array([grids.length]).buffer)];
  for (const { columns, rows, cell, heights } of grids) {
    parts.push(
      Buffer.from(new Uint32Array([columns, rows]).buffer),
      Buffer.from(new Float64Array([cell]).buffer),
      Buffer.from(Float64Array.from(heights).buffer),
    );
  }
  const binary = process.env.TN_RELIEF_CUDA ?? compileRelief();
  const run = spawnSync(binary, [], {
    input: Buffer.concat(parts),
    maxBuffer: length + 65536,
    timeout: 30000,
  });
  if (run.status !== 0 || run.stdout.length !== length)
    throw run.error ?? new Error(`Invalid CUDA output: ${run.stderr}`);
  checkRelief(grids, new Uint16Array(run.stdout.buffer, run.stdout.byteOffset, length / 2), 0);
  return run.stdout;
}

// A private per-process tool is shared across worlds, with no persistent executable cache.
let compiled: string | undefined;
function compileRelief() {
  if (compiled) return compiled;
  const dir = mkdtempSync(join(tmpdir(), "tn-relief-"));
  const binary = join(dir, "relief");
  const clean = () => rmSync(dir, { recursive: true, force: true });
  try {
    const source = fileURLToPath(
      new URL(
        import.meta.url.endsWith(".ts") ? "./relief.cu" : "../src/cook/relief.cu",
        import.meta.url,
      ),
    );
    const root = process.env.CUDA_PATH ?? process.env.CUDA_HOME;
    const nvcc =
      [root && join(root, "bin/nvcc"), "/opt/cuda/bin/nvcc", "/usr/local/cuda/bin/nvcc"].find(
        (p) => p && existsSync(p),
      ) || "nvcc";
    const build = spawnSync(nvcc, ["-arch=native", "-O3", "--fmad=false", source, "-o", binary], {
      timeout: 60000,
    });
    if (build.status !== 0) throw build.error ?? new Error(String(build.stderr));
    process.once("exit", clean);
    compiled = binary;
    return binary;
  } catch (error) {
    clean();
    throw error;
  }
}

/** Bake the two rectangles without atlas padding. The consumer only needs ordinary asset bytes.
 * @requires npm i @threenative/terrain
 * @situation bake terrain collar relief and normals once for all devices
 * @constraint Offline only. Store bytes as world/<sha256>.relief.bin and include relief on the horizon field. Auto falls back to CPU. Explicit CUDA fails on missing tools or validation errors.
 * @example const { bytes, relief } = bakeRelief(field, "auto");
 */
export function bakeRelief(source: IReliefField, backend: "auto" | "cuda" | "cpu" = "auto") {
  const grids = reliefGrids(source);
  if (!grids.every(validGrid)) throw new Error("Invalid relief grid");
  const length = grids.reduce((n, g) => n + 8 * g.rows * g.columns, 0);
  let output: Buffer | undefined;
  if (backend !== "cpu") {
    try {
      output = cuda(grids, length);
    } catch (error) {
      if (backend === "cuda") throw error;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        console.warn("CUDA relief unavailable, baking on CPU", error);
    }
  }
  output ??= cpuRelief(grids, length);
  return {
    bytes: new Uint8Array(output),
    relief: { source: hash(reliefSource(source)), sha256: hash(output) },
  };
}
