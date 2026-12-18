#!/usr/bin/env node

// Locally stage licensed UE character data from the publisher-pinned inputs.
// No acquisition or publication runs in this command.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, realpath, rm, rmdir } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { gzipSync } from "fflate-staging";
import { gzip } from "pako";
import { bakeRayMaps } from "./bake-ray-maps.mjs";

const stages = ["body", "head", "rig", "dna", "maps"];
const pins = JSON.parse(await readFile(new URL("./character-pins.json", import.meta.url), "utf8"));
const provenanceFile = "provenance.json";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function safePath(root, path) {
  if (
    typeof path !== "string" ||
    !path
      .split("/")
      .every((part) => /^[a-zA-Z0-9_.-]+$/.test(part) && part !== "." && part !== "..")
  ) {
    throw new Error("Invalid staging path");
  }
  const target = resolve(root, path);
  const suffix = relative(root, target);
  if (!suffix || suffix === ".." || suffix.startsWith(`..${sep}`) || isAbsolute(suffix)) {
    throw new Error("Staging path escapes its root");
  }
  return target;
}

async function readChecked(root, path, pin) {
  if (!Number.isSafeInteger(pin.bytes) || pin.bytes <= 0 || pin.bytes > 512 * 1024 * 1024) {
    throw new Error(`Invalid byte count in provenance: ${path}`);
  }
  const file = safePath(root, path);
  if ((await realpath(file)) !== file) throw new Error(`Expected a local regular file: ${path}`);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size !== pin.bytes) {
      throw new Error(`Unexpected file size or type: ${path}`);
    }
    const bytes = Buffer.alloc(pin.bytes + 1);
    let filled = 0;
    while (filled < bytes.length) {
      const { bytesRead } = await handle.read(bytes, filled, bytes.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    const payload = bytes.subarray(0, filled);
    if (filled !== pin.bytes || (pin.sha256 !== undefined && digest(payload) !== pin.sha256)) {
      throw new Error(`Provenance hash/size mismatch: ${path}`);
    }
    return payload;
  } finally {
    await handle.close();
  }
}

function provenance(recipe, outputs) {
  return {
    version: 1,
    ueRevision: recipe.revision,
    inputs: recipe.inputs,
    stages: Object.fromEntries(
      stages.map((stage) => [
        stage,
        {
          inputs: recipe.stages[stage].inputs,
          dependsOn: stage === "maps" ? ["body"] : [],
          outputs: Object.fromEntries(
            Object.keys(recipe.stages[stage].outputs).map((key) => [key, outputs[key]]),
          ),
        },
      ]),
    ),
  };
}

function verifyRecipe(recipe) {
  const inputs = new Set();
  const outputs = new Set();
  for (const stage of stages) {
    const row = recipe.stages[stage];
    for (const name of row.inputs) {
      if (!Object.hasOwn(recipe.inputs, name)) throw new Error(`Unpinned input: ${name}`);
      inputs.add(name);
    }
    for (const key of Object.keys(row.outputs)) {
      if (key === provenanceFile || outputs.has(key)) throw new Error(`Duplicate output: ${key}`);
      outputs.add(key);
    }
  }
  if (inputs.size !== Object.keys(recipe.inputs).length) throw new Error("Unused input pin");
}

export async function verifyCharacter(source, destination, recipe = pins) {
  verifyRecipe(recipe);
  const root = await realpath(source);
  const output = await realpath(destination);
  const info = await lstat(join(output, provenanceFile));
  if (!info.isFile() || info.size > 65536) throw new Error("Invalid provenance ledger size");
  const ledger = JSON.parse(
    (await readChecked(output, provenanceFile, { bytes: info.size })).toString("utf8"),
  );
  const outputs = Object.create(null);
  for (const stage of stages) {
    for (const [path, pin] of Object.entries(recipe.stages[stage].outputs)) {
      const record = ledger.stages?.[stage]?.outputs?.[path];
      if (
        record?.bytes !== pin.bytes ||
        !/^[0-9a-f]{64}$/.test(record?.sha256) ||
        (pin.sha256 !== undefined && record.sha256 !== pin.sha256)
      ) {
        throw new Error(`Invalid output provenance: ${path}`);
      }
      const bytes = await readChecked(output, path, record);
      outputs[path] = { bytes: bytes.length, sha256: digest(bytes) };
    }
  }
  if (JSON.stringify(ledger) !== JSON.stringify(provenance(recipe, outputs))) {
    throw new Error("Provenance inventory does not match the staging recipe");
  }
  for (const pin of Object.values(recipe.inputs)) await readChecked(root, pin.path, pin);
  return ledger;
}

function runPython(program, cwd, job) {
  return new Promise((resolveRun, reject) => {
    const env = { ...process.env };
    for (const key of ["OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"])
      env[key] = "1";
    const python = spawn("python3", ["-IB", fileURLToPath(new URL(program, import.meta.url))], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "inherit"],
      timeout: 300_000,
    });
    const chunks = [];
    let size = 0;
    let failure;
    python.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > 35_000_000) {
        python.kill();
        failure ??= new Error(`${program} produced an oversized payload`);
      } else chunks.push(chunk);
    });
    python.on("error", reject);
    python.stdin.on("error", (error) => {
      failure ??= error;
    });
    python.on("close", (code, signal) => {
      if (failure) reject(failure);
      else if (code !== 0) reject(new Error(`${program} failed (${code ?? signal})`));
      else resolveRun(Buffer.concat(chunks));
    });
    python.stdin.end(JSON.stringify(job));
  });
}

const repackLevels = {
  "Runtime/posing/skin-v1.bin": 6,
  "Runtime/head/conform-v1.bin": 2,
  "Runtime/presets/regions-v1.bin": 6,
  "Runtime/dna/assembly-v1.bin": 7,
  "Runtime/dna/face-v1.bin": 7,
  "Runtime/epic/state-lods.bin": 7,
};

function repackArchive(bytes, level) {
  const raw = gunzipSync(bytes, { maxOutputLength: 48 * 1024 * 1024 });
  const packed = Buffer.from(gzip(raw, { level }));
  packed[9] = 19; // Darwin producer byte in the publisher's archived layout.
  return packed;
}

function verifiedArtifact(key, payload, pin) {
  let bytes = payload;
  const matches = (data) =>
    data.length === pin.bytes && (pin.sha256 === undefined || digest(data) === pin.sha256);
  if (matches(bytes)) return bytes;
  const level = repackLevels[key];
  if (level !== undefined) bytes = repackArchive(bytes, level);
  if (key === "Tables/posing/solver-data.js") {
    const text = bytes.toString("utf8");
    const marker = '\nexport const packed="';
    const start = text.lastIndexOf(marker);
    if (start >= 0 && text.endsWith('"\n')) {
      const prefix = text.slice(0, start + marker.length);
      const packed = repackArchive(Buffer.from(text.slice(prefix.length, -2), "base64"), 9);
      bytes = Buffer.from(`${prefix}${packed.toString("base64")}"\n`);
    }
  }
  if (!matches(bytes)) throw new Error(`Generated output failed provenance verification: ${key}`);
  return bytes;
}

async function runStage(stage, { inputs, keys, work, state, root }) {
  switch (stage) {
    case "body": {
      const { stageBody } = await import("./character-body.js");
      const body = inputs["body_model.dna"];
      const result = stageBody(await readChecked(root, body.path, body));
      state.mesh = result.mesh;
      return [result.bytes];
    }
    case "head": {
      const job = Object.fromEntries(
        Object.entries(inputs).map(([key, pin]) => [
          key,
          [safePath(root, pin.path), pin.bytes, pin.sha256],
        ]),
      );
      const raw = await runPython("./character-head/convert.py", work, job);
      if (
        raw.length !== 34893516 ||
        digest(raw) !== "90ef72cd732260578abc779c5f3678b02c6944ee3b01bf956458fe279b76c9f5"
      ) {
        throw new Error("Head converter did not produce the pinned FACE payload");
      }
      return [Buffer.from(gzipSync(raw, { level: 5, mtime: 0 }))];
    }
    case "rig":
    case "dna": {
      const pinned = Object.fromEntries(
        Object.entries(inputs).map(([key, pin]) => [
          key,
          { ...pin, path: safePath(root, pin.path) },
        ]),
      );
      const files = keys.map((_, index) => join(work, String(index)));
      if (stage === "rig") {
        // Limit the input read in the converter to the publisher's bounded size as well.
        await runPython("./character-rig/convert.py", work, {
          sources: pinned,
          outputs: Object.fromEntries(keys.map((key, i) => [key, files[i]])),
        });
      } else {
        await runPython("./character-dna/convert.py", work, pinned);
      }
      return await Promise.all(files.map((file) => readFile(file)));
    }
    case "maps": {
      const { bakeBodyMaps } = await import("./character-map-input.js");
      const { ao, skin } = await bakeBodyMaps(state.mesh, bakeRayMaps);
      return [ao, skin];
    }
    default:
      throw new Error(`Unknown staging step: ${stage}`);
  }
}

export async function stageCharacter(source, destination, recipe = pins, convert = runStage) {
  verifyRecipe(recipe);
  const root = await realpath(source);
  const output = join(
    await realpath(dirname(resolve(destination))),
    basename(resolve(destination)),
  );
  if (root === output) throw new Error("Staging needs a separate output directory");
  for (const pin of Object.values(recipe.inputs)) await readChecked(root, pin.path, pin);

  await mkdir(output, { mode: 0o700 });
  const work = join(output, ".conversion");
  const outputs = Object.create(null);
  const state = {};
  const created = [];
  const directories = new Set();
  try {
    await mkdir(work, { mode: 0o700 });
    for (const stage of stages) {
      const info = recipe.stages[stage];
      const keys = Object.keys(info.outputs);
      const stageWork = join(work, stage);
      await mkdir(stageWork, { mode: 0o700 });
      const inputs = Object.fromEntries(info.inputs.map((key) => [key, recipe.inputs[key]]));
      const files = await convert(stage, { inputs, keys, work: stageWork, state, root });
      if (files.length !== keys.length) throw new Error(`Incomplete staging step: ${stage}`);
      for (const [index, key] of keys.entries()) {
        const bytes = verifiedArtifact(key, files[index], info.outputs[key]);
        const path = safePath(output, key);
        const firstCreated = await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        if (firstCreated !== undefined) {
          for (
            let directory = dirname(path);
            directory !== dirname(firstCreated);
            directory = dirname(directory)
          ) {
            directories.add(directory);
          }
        }
        const handle = await open(path, "wx", 0o600);
        try {
          created.push(path);
          await handle.writeFile(bytes);
        } finally {
          await handle.close();
        }
        outputs[key] = { bytes: bytes.length, sha256: digest(bytes) };
      }
      await rm(stageWork, { recursive: true });
    }
    await rmdir(work);
    const ledger = provenance(recipe, outputs);
    const path = join(output, provenanceFile);
    const handle = await open(path, "wx", 0o600);
    try {
      created.push(path);
      await handle.writeFile(`${JSON.stringify(ledger, null, 2)}\n`);
    } finally {
      await handle.close();
    }
    return ledger;
  } catch (error) {
    await rm(work, { recursive: true, force: true });
    for (const path of created) await rm(path, { force: true });
    for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
      await rmdir(directory).catch(() => {});
    }
    await rmdir(output).catch(() => {});
    throw error;
  }
}

export async function runStageCli(argv, recipe = pins, convert = runStage) {
  const [command, source, destination] = argv;
  if (argv.length !== 3 || !["stage", "verify"].includes(command)) {
    throw new Error("Usage: stage:character <stage|verify> <UE-root> <output-directory>");
  }
  return command === "stage"
    ? await stageCharacter(source, destination, recipe, convert)
    : await verifyCharacter(source, destination, recipe);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const ledger = await runStageCli(process.argv.slice(2));
    console.log(`Verified local character provenance for UE ${ledger.ueRevision}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
