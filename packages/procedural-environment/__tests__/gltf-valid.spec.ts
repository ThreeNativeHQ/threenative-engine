import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import * as environment from "../src/index.js";

const repo = path.resolve(import.meta.dirname, "../../..");
const worker = path.join(import.meta.dirname, "gltf-valid-worker.ts");

/**
 * PRD-987: one serial loop over every element took 407.5 s in `test-unit` shard 3/4. The bake is
 * CPU-bound, so the work is split across separate processes (`--import tsx`, the same loader the
 * spec runs under): each gets an interleaved slice of elements, bakes and validates them in its
 * own directory, and reports its failures. Bounded so a small runner is not oversubscribed.
 */
function workerCount(cores = availableParallelism(), elements = 1): number {
  const requested = Number(process.env.TN_GLTF_VALID_WORKERS);
  // Default to every core (capped at 16): the 690 s serial bake is CPU-bound, and 8 workers alone
  // leaves the ≥90 s target resting on a quiet runner. `TN_GLTF_VALID_WORKERS` overrides for a box
  // with less memory than cores.
  const cap =
    Number.isFinite(requested) && requested >= 1
      ? Math.floor(requested)
      : Math.max(1, Math.min(16, cores));
  return Math.max(1, Math.min(elements, cores, cap, 16));
}

function runShard(
  shard: number,
  shards: number,
  out: string,
): Promise<{ checked: number; failures: string[] }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", worker, String(shard), String(shards), out],
      { cwd: repo, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`glTF validation shard ${shard} exited ${String(code)}:\n${stderr}`));
        return;
      }
      try {
        resolve(
          JSON.parse(stdout.trim().split("\n").at(-1) ?? "") as {
            checked: number;
            failures: string[];
          },
        );
      } catch (error) {
        reject(
          new Error(
            `glTF validation shard ${shard} printed no report:\n${stdout}\n${stderr}\n${String(error)}`,
          ),
        );
      }
    });
  });
}

describe("every baked recipe is valid glTF", () => {
  it("has no unclamped COLOR_0 and no non-unit NORMAL", { timeout: 1_200_000 }, async () => {
    const out = await makeTempDir("tn-gltf-valid-");
    // Every element is covered exactly once: the shards partition `environmentElements()`.
    const expected = environment.environmentElements().length;
    const shards = workerCount(undefined, expected);
    const results = await Promise.all(
      Array.from({ length: shards }, (_, shard) => runShard(shard, shards, out)),
    );
    expect(results.reduce((total, result) => total + result.checked, 0)).toBe(expected);
    expect([...new Set(results.flatMap((result) => result.failures))]).toEqual([]);
  });
});
