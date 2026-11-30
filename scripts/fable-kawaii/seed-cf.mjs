// Seed the Fable-Kawaii props into the shared Cloudflare asset catalog (PRD-950).
//   node seed-cf.mjs --dest <publish dir>                 # dry run: validate rows, print what would change
//   OPS_TOKEN=… node seed-cf.mjs --dest <dir> --yes       # upsert into https://studio.threenative.com
//   … --only <slug,slug> --target http://127.0.0.1:8787   # a few rows, or a local Worker
//   … --prune                                           # also delete kawaii-* rows this catalog no longer lists
// Same operator route as scripts/seed-cf-procedural-catalog.ts. The route upserts by slug, and rows whose
// prompt and tags already match the public catalog are skipped, so a rerun uploads nothing.
import { readFile } from "node:fs/promises";
import path from "node:path";

const OPS_PATH = "/ops/asset-cache/public";
const PUBLIC_CATALOG = "https://gateway.threenative.com/api/assets/public/catalog.json";
const COLLECTION = "fable-kawaii";
const AUTHOR = "liumindmind (Fable-Kawaii-3D-ThreeJS, MIT)";
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_PROMPT = 600;
const MAX_TAGS = 200;
const SOURCE = "liumindmind/Fable-Kawaii-3D-ThreeJS";
const SOURCE_URL = `https://huggingface.co/datasets/${SOURCE}`;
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

const args = {};
for (let i = 2; i < process.argv.length; i++)
  if (process.argv[i].startsWith("--")) args[process.argv[i].slice(2)] = process.argv[i + 1];
if (!args.dest) throw new Error("--dest <publish dir> is required");
const dest = path.resolve(args.dest);
const yes = process.argv.includes("--yes");
const target = args.target ?? "https://studio.threenative.com";
const only = args.only ? new Set(args.only.split(",")) : undefined;
const prune = process.argv.includes("--prune");
if (prune && only) throw new Error("--prune needs the whole catalog, not --only");

/** `kawaii-<label slug>-<level>-<scene number>`: unique per scene, readable, under the route's 64 chars. */
export function cfSlug(row) {
  const scene = row.scene.split("_").slice(0, 2).join("-").toLowerCase(); // L4_7895_D8_… -> l4-7895
  const name = row.name.slice(0, 63 - COLLECTION.length - scene.length - 8).replace(/-+$/, "");
  return `kawaii-${name}-${scene}`;
}

/** Label, description, then the metadata suffix the Asset Library parses: (Category; fable-kawaii; 0.35m; settings; biomes). */
export function cfPrompt(row) {
  const meta = ` (${row.category}; ${COLLECTION}; ${row.heightMeters}m; ${row.settingTags.join(",")}; ${row.biomes.join(",")})`;
  const text = `${row.label}. ${row.description}`;
  return `${text.slice(0, MAX_PROMPT - meta.length).trim()}${meta}`;
}

export function cfTags(row) {
  const words = [...new Set([row.category, ...row.tags, ...row.settingTags, "kawaii"])];
  let out = "";
  for (const w of words) if (`${out} ${w}`.trim().length <= MAX_TAGS) out = `${out} ${w}`.trim();
  return out;
}

const catalog = JSON.parse(await readFile(path.join(dest, "catalog.json"), "utf8"));
// MIT asks that the notice travels with every copy: each asset carries the source LICENSE as a companion.
const license = await fetch(`${SOURCE_URL}/resolve/main/LICENSE`, {
  signal: AbortSignal.timeout(15_000),
})
  .then((r) => (r.ok ? r.text() : FALLBACK_LICENSE))
  .catch(() => FALLBACK_LICENSE);
const licenseMember = {
  path: "LICENSE.txt",
  role: "license",
  base64: Buffer.from(license).toString("base64"),
};
const existing = new Map();
try {
  const res = await fetch(PUBLIC_CATALOG, { signal: AbortSignal.timeout(15_000) });
  for (const item of (await res.json()).items ?? []) existing.set(item.slug, item);
} catch (e) {
  console.warn(`public catalog unreadable (${e.message}); every row counts as new`);
}

const token = process.env.OPS_TOKEN ?? "";
if (yes && !token) throw new Error("OPS_TOKEN is required with --yes");
const stats = { rows: 0, unchanged: 0, upload: 0, uploaded: 0, failed: 0, bytes: 0 };
const seen = new Set();
for (const row of catalog.items) {
  const slug = cfSlug(row);
  if (only && !only.has(slug)) continue;
  if (!SLUG_RE.test(slug) || seen.has(slug))
    throw new Error(`bad or duplicate slug ${slug} (${row.id})`);
  seen.add(slug);
  stats.rows++;
  const prompt = cfPrompt(row);
  const tags = cfTags(row);
  const old = existing.get(slug);
  if (old && old.prompt === prompt && old.tags === tags) {
    stats.unchanged++;
    continue;
  }
  const glb = await readFile(path.join(dest, row.path));
  const preview = await readFile(path.join(dest, row.preview));
  stats.upload++;
  stats.bytes += glb.byteLength;
  if (!yes) {
    if (stats.upload <= 5)
      console.log(`would upload ${slug} ${glb.byteLength}B | ${prompt} | ${tags}`);
    continue;
  }
  const res = await fetch(new URL(OPS_PATH, target), {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      slug,
      prompt,
      tags,
      type: "model",
      origin: "custom",
      license: "MIT",
      author: AUTHOR,
      glbBase64: glb.toString("base64"),
      previewBase64: preview.toString("base64"),
      companions: {
        members: [licenseMember],
        provenance: {
          sourceUrl: SOURCE_URL,
          provider: "huggingface",
          nativeId: `${row.scene}#${row.name}`,
          author: "liumindmind",
          license: { name: "MIT", url: `${SOURCE_URL}/blob/main/LICENSE` },
          importer: { name: "threenative fable-kawaii cutter" },
        },
      },
    }),
  });
  if (res.ok) stats.uploaded++;
  else {
    stats.failed++;
    console.error(`FAIL ${slug} ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
}
// A relabel renames the slug, so the old row stays live until it is pruned.
const stale = prune
  ? [...existing.values()].filter((item) => item.slug.startsWith("kawaii-") && !seen.has(item.slug))
  : [];
stats.pruned = 0;
for (const item of stale) {
  if (!yes) {
    console.log(`would prune ${item.slug}`);
    continue;
  }
  const res = await fetch(new URL(`/ops/asset-cache/${item.id}`, target), {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
  if (res.ok) stats.pruned++;
  else {
    stats.failed++;
    console.error(`FAIL prune ${item.slug} ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
}
console.log(
  `${yes ? "seeded" : "dry run"}: rows=${stats.rows} unchanged=${stats.unchanged} toUpload=${stats.upload} uploaded=${stats.uploaded} stale=${stale.length} pruned=${stats.pruned} failed=${stats.failed} bytes=${stats.bytes}`,
);
if (stats.failed) process.exitCode = 1;
