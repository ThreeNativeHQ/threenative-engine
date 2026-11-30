// Hugging Face uploader: node upload.mjs --dest <publish dir> [--repo <owner/name>] [--yes]
// Dry run by default; --yes uploads with the token from ~/.cache/huggingface/token.
import { createHash } from "node:crypto";
import { open, readFile, readdir, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const HF = "https://huggingface.co";
const SOURCE = "liumindmind/Fable-Kawaii-3D-ThreeJS";
const DEFAULT_REPO = "jonit-dev/fable-kawaii-props";
const MAX_FILES_PER_COMMIT = 500;
const MAX_BYTES_PER_COMMIT = 40 * 1024 * 1024;
const PREUPLOAD_CHUNK = 256;
const UPLOAD_CONCURRENCY = 4;

const README = `# Fable-Kawaii props

Reusable props cut from the [Fable-Kawaii-3D-ThreeJS](https://huggingface.co/datasets/${SOURCE}) dataset
of 3,822 Three.js diorama scenes by [liumindmind](https://huggingface.co/liumindmind).

- License: MIT, see [LICENSE](./LICENSE).
- \`catalog.json\` lists every prop. Each GLB lives at \`props/<scene-id>/<name>.glb\`.
- Scene ids follow the source dataset: \`L3_171_D1_Nature_Terrain\` (\`L3\` = level,
  \`D1 Nature Terrain\` = domain).

Props were cut automatically by builder function and spatial cluster, then verified by
re-rendering the reassembled scene.
`;

const FALLBACK_LICENSE = `MIT License

Copyright (c) 2026 Fable-Kawaii-3D-ThreeJS Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

function parseArgs(argv) {
  const known = new Set(["dest", "repo", "yes"]);
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--yes") {
      flags.set("yes", "1");
      continue;
    }
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const key = token.slice(2);
    if (!known.has(key)) throw new Error(`unknown option --${key}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${key} needs a value`);
    flags.set(key, value);
    i++;
  }
  const dest = flags.get("dest") ?? positional[0];
  if (!dest) throw new Error("--dest is required");
  return {
    dest: path.resolve(dest),
    repo: flags.get("repo") ?? DEFAULT_REPO,
    yes: flags.has("yes"),
  };
}

function mb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function walk(dir, base = "") {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(abs, rel)));
    else if (entry.isFile()) files.push({ path: rel, abs, size: (await stat(abs)).size });
  }
  return files;
}

async function sourceLicense() {
  try {
    const res = await fetch(`${HF}/datasets/${SOURCE}/resolve/main/LICENSE`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return await res.text();
  } catch {}
  return FALLBACK_LICENSE;
}

async function writeMeta(dest) {
  await writeFile(path.join(dest, "README.md"), README);
  await writeFile(path.join(dest, "LICENSE"), await sourceLicense());
}

async function sampleOf(abs, size) {
  const length = Math.min(512, size);
  if (length === 0) return Buffer.alloc(0);
  const fh = await open(abs, "r");
  try {
    const buf = Buffer.alloc(length);
    const { bytesRead } = await fh.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

function batches(files) {
  const out = [];
  let current = [];
  let bytes = 0;
  for (const file of files) {
    if (
      current.length > 0 &&
      (current.length >= MAX_FILES_PER_COMMIT || bytes + file.size > MAX_BYTES_PER_COMMIT)
    ) {
      out.push(current);
      current = [];
      bytes = 0;
    }
    current.push(file);
    bytes += file.size;
  }
  if (current.length) out.push(current);
  return out;
}

function authHeaders(token) {
  return { authorization: `Bearer ${token}` };
}

async function apiJson(url, token, body, accept) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      ...authHeaders(token),
      "content-type": "application/json",
      ...(accept ? { accept } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${url}: ${res.status} ${(await res.text()).slice(0, 500)}`);
  return res.json();
}

async function preupload(repo, token, files) {
  const modes = new Map();
  for (let i = 0; i < files.length; i += PREUPLOAD_CHUNK) {
    const chunk = files.slice(i, i + PREUPLOAD_CHUNK);
    const payload = {
      files: await Promise.all(
        chunk.map(async (f) => ({
          path: f.path,
          size: f.size,
          sample: (await sampleOf(f.abs, f.size)).toString("base64"),
        })),
      ),
    };
    const info = await apiJson(`${HF}/api/datasets/${repo}/preupload/main`, token, payload);
    for (const row of info.files ?? []) {
      if (row.shouldIgnore) throw new Error(`preupload wants to ignore ${row.path}`);
      modes.set(row.path, row.uploadMode);
    }
  }
  return modes;
}

async function sha256Of(abs) {
  const data = await readFile(abs);
  return { data, oid: createHash("sha256").update(data).digest("hex") };
}

async function uploadLfsObjects(repo, token, objects) {
  const url = `${HF}/api/datasets/${repo}.git/info/lfs/objects/batch`;
  const info = await apiJson(
    url,
    token,
    {
      operation: "upload",
      transfers: ["basic"],
      objects: objects.map((o) => ({ oid: o.oid, size: o.size })),
    },
    "application/vnd.git-lfs+json",
  );
  const errors = (info.objects ?? []).filter((o) => o.error);
  if (errors.length)
    throw new Error(
      `LFS batch error: ${errors.map((e) => `${e.oid}: ${e.error?.message}`).join("; ")}`,
    );
  const work = (info.objects ?? []).filter((o) => o.actions?.upload);
  const queue = work.slice();
  async function worker() {
    for (;;) {
      const object = queue.shift();
      if (!object) return;
      const item = objects.find((o) => o.oid === object.oid);
      const upload = object.actions.upload;
      const res = await fetch(upload.href, {
        method: "PUT",
        headers: upload.header ?? {},
        body: item.data,
      });
      if (!res.ok) throw new Error(`LFS PUT ${item.path}: ${res.status}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, work.length) }, worker));
}

async function uploadBatch(repo, token, files, index, total) {
  const modes = await preupload(repo, token, files);
  const lfs = [];
  for (const file of files) {
    const mode = modes.get(file.path) ?? "regular";
    if (mode === "regular") continue;
    const { data, oid } = await sha256Of(file.abs);
    lfs.push({ ...file, data, oid });
  }
  if (lfs.length) await uploadLfsObjects(repo, token, lfs);
  const lfsByPath = new Map(lfs.map((o) => [o.path, o]));

  const ops = [];
  for (const file of files) {
    const big = lfsByPath.get(file.path);
    if (big) {
      ops.push({
        key: "lfsFile",
        value: { path: file.path, algo: "sha256", oid: big.oid, size: file.size },
      });
    } else {
      const data = await readFile(file.abs);
      ops.push({
        key: "file",
        value: { path: file.path, encoding: "base64", content: data.toString("base64") },
      });
    }
  }
  const body = [
    JSON.stringify({
      key: "header",
      value: { summary: `Add Fable-Kawaii props (${index + 1}/${total})`, description: "" },
    }),
    ...ops.map((op) => JSON.stringify(op)),
  ].join("\n");
  const res = await fetch(`${HF}/api/datasets/${repo}/commit/main`, {
    method: "POST",
    headers: { ...authHeaders(token), "content-type": "application/x-ndjson" },
    body: `${body}\n`,
  });
  if (!res.ok)
    throw new Error(`commit ${index + 1}: ${res.status} ${(await res.text()).slice(0, 500)}`);
  const result = await res.json();
  const bytes = files.reduce((n, f) => n + f.size, 0);
  console.log(
    `commit ${index + 1}/${total} ${files.length} files ${mb(bytes)} ${result.commitUrl ?? ""}`,
  );
}

async function main() {
  const { dest, repo, yes } = parseArgs(process.argv.slice(2));
  await readFile(path.join(dest, "catalog.json"));
  await writeMeta(dest);

  const files = (await walk(dest)).sort((a, b) => a.path.localeCompare(b.path));
  const bytes = files.reduce((n, f) => n + f.size, 0);
  console.log(`dry run: ${files.length} files, ${bytes} bytes (${mb(bytes)})`);
  for (const file of files.slice(0, 10)) console.log(file.path);
  if (!yes) {
    console.log(`dry run only; pass --yes to upload to datasets/${repo}`);
    return;
  }

  const token = (
    await readFile(path.join(os.homedir(), ".cache/huggingface/token"), "utf8")
  ).trim();
  if (!token) throw new Error("empty token at ~/.cache/huggingface/token");
  const plan = batches(files);
  console.log(`uploading ${files.length} files to datasets/${repo} in ${plan.length} commits`);
  for (const [index, batch] of plan.entries())
    await uploadBatch(repo, token, batch, index, plan.length);
  console.log(`done: https://huggingface.co/datasets/${repo}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
