// PRD-987: one shard of `environment.environmentElements()`, baked and validated with the
// Khronos validator in its own process. The bake is CPU-bound, so a promise pool inside one
// Node process ran them one at a time; separate processes are what use more than one core.
import { readFile } from "node:fs/promises";
import path from "node:path";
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
  return (await fn({ ...options, out })).map((baked) => baked.path);
}

const shard = Number(process.argv[2]);
const shards = Number(process.argv[3]);
const out = process.argv[4];
if (
  !Number.isSafeInteger(shard) ||
  !Number.isSafeInteger(shards) ||
  shards < 1 ||
  out === undefined
)
  throw new Error("usage: gltf-valid-worker.ts <shard> <shards> <out-dir>");

const failures: string[] = [];
let checked = 0;
const elements = environment.environmentElements();
for (const [index, element] of elements.entries()) {
  if (index % shards !== shard) continue;
  checked += 1;
  const directory = path.join(out, element.id);
  for (const file of await bakeElement(element.bake, directory)) {
    const report = await validator.validateBytes(new Uint8Array(await readFile(file)));
    for (const message of report.issues.messages)
      if (CODES.includes(message.code)) failures.push(`${element.id}: ${message.code}`);
  }
}
process.stdout.write(`${JSON.stringify({ checked, failures })}\n`);
