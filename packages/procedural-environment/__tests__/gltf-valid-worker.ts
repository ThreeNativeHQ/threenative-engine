// PRD-987: bakes and validates `environment.environmentElements()` elements in its own process
// for as long as the controller keeps sending indices on stdin. The bake is CPU-bound and uneven
// (one heavy element would hold a fixed shard far past the others), so the controller hands out
// one element at a time and reports each result as a line prefixed `TN_GLTF_RESULT `.
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import validator from "gltf-validator";
import * as environment from "../src/index.js";

// The Khronos validator's codes for the two spec violations the generators once wrote.
const CODES = ["ACCESSOR_NON_CLAMPED", "ACCESSOR_VECTOR3_NON_UNIT"];

type Baker = (options: Record<string, unknown>) => Promise<{ path: string }[]>;

/** Bakes an element through the call its `bake` field documents, into `out`. */
export async function bakeElement(bake: string, out: string): Promise<string[]> {
  const call = /^(\w+)\((.*)\)$/s.exec(bake);
  if (call === null) throw new Error(`unparsable bake call: ${bake}`);
  const options = new Function(`return (${call[2]})`)() as Record<string, unknown>;
  const fn = (environment as unknown as Record<string, Baker>)[call[1] ?? ""];
  if (fn === undefined) throw new Error(`no export ${call[1]}`);
  // A ground's texture size does not reach its accessors, which are what this gate reads.
  const pixels = call[1] === "bakeGround" ? { resolution: 128 } : {};
  return (await fn({ ...options, ...pixels, out })).map((baked) => baked.path);
}

const out = process.argv[2];
if (out === undefined) throw new Error("usage: gltf-valid-worker.ts <out-dir>");

const elements = environment.environmentElements();
const lines = readline.createInterface({
  input: process.stdin,
  crlfDelay: Number.POSITIVE_INFINITY,
});
for await (const line of lines) {
  if (line.trim() === "") continue;
  const index = Number(line);
  const element = elements[index];
  if (element === undefined) throw new Error(`unknown environment element index: ${line}`);
  const failures: string[] = [];
  const directory = path.join(out, element.id);
  try {
    for (const file of await bakeElement(element.bake, directory)) {
      const report = await validator.validateBytes(new Uint8Array(await readFile(file)));
      for (const message of report.issues.messages)
        if (CODES.includes(message.code)) failures.push(`${element.id}: ${message.code}`);
    }
  } finally {
    // The composite district alone is 170 MB; a full queue would exhaust the temp filesystem.
    await rm(directory, { force: true, recursive: true });
  }
  process.stdout.write(`TN_GLTF_RESULT ${JSON.stringify({ index, failures })}\n`);
}
