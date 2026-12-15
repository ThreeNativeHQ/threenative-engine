import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import * as environment from "../src/index.js";

const repo = path.resolve(import.meta.dirname, "../../..");
const worker = path.join(import.meta.dirname, "gltf-valid-worker.ts");

/**
 * PRD-987: one serial loop over every element took 407.5 s in `test-unit` shard 3/4. The bake is
 * CPU-bound, so the work is split across separate processes (`--import tsx`, the same loader the
 * spec runs under). Elements vary widely in cost, and a fixed round-robin shard left one worker
 * far behind the others, so the controller feeds each worker the next index as it reports a
 * result (dynamic work queue). Bounded so a small runner is not oversubscribed.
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

describe("every baked recipe is valid glTF", () => {
  it("has no unclamped COLOR_0 and no non-unit NORMAL", { timeout: 1_200_000 }, async () => {
    const elements = environment.environmentElements();
    const expected = elements.length;
    const out = makeTempDirSync("tn-gltf-valid-");
    const workers = workerCount(undefined, expected);
    const failures: string[] = [];
    let next = 0;
    let completed = 0;
    let settled = false;

    await new Promise<void>((resolve, reject) => {
      const children: ReturnType<typeof spawn>[] = [];
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve();
      };
      const dispatch = (child: ReturnType<typeof spawn>) => {
        if (next >= expected) {
          child.stdin?.end();
          return;
        }
        child.stdin?.write(`${next}\n`);
        next += 1;
      };
      const spawnWorker = () => {
        const child = spawn(process.execPath, ["--import", "tsx", worker, out], {
          cwd: repo,
          stdio: ["pipe", "pipe", "pipe"],
        });
        children.push(child);
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => {
          stdout += String(chunk);
          const lines = stdout.split("\n");
          stdout = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("TN_GLTF_RESULT ")) continue;
            const result = JSON.parse(line.slice("TN_GLTF_RESULT ".length)) as {
              index: number;
              failures: string[];
            };
            failures.push(...result.failures);
            completed += 1;
            if (completed === expected) {
              for (const workerChild of children) workerChild.stdin?.end();
              finish();
            } else {
              dispatch(child);
            }
          }
        });
        child.stderr.on("data", (chunk) => {
          stderr += String(chunk);
        });
        child.on("error", (error) => finish(error));
        child.on("close", (code) => {
          if (code !== 0)
            finish(new Error(`glTF validation worker exited ${String(code)}:\n${stderr}`));
        });
        dispatch(child);
      };
      for (let index = 0; index < workers; index += 1) spawnWorker();
    });

    expect(completed).toBe(expected);
    expect([...new Set(failures)]).toEqual([]);
  });
});
