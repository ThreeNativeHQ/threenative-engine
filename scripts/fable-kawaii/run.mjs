// Bulk bake driver.
//   node run.mjs --html <dir> --out <dir> [--cache <dir>] [--shard i/n] [--pages k] [--only <id,...>]
//   node run.mjs <htmlDir> <outDir> [cacheDir]                    (positional form kept)
//   node run.mjs --fetch-source <dir>                             (download the 3,822 source HTML files)
// One browser per process, k scenes in parallel, every failure is recorded and the batch continues.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../packages/playtest/package.json", import.meta.url));
const { chromium } = require("playwright");

const TOOL = path.dirname(fileURLToPath(import.meta.url));
const THREE = "https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.js";
const SCENE_TIMEOUT = 120_000;
const HF = "https://huggingface.co";
const DATASET = "datasets/liumindmind/Fable-Kawaii-3D-ThreeJS";
const INSTRUMENT = `
;(() => {
  const S = (globalThis.__tnStacks = new WeakMap());
  Error.stackTraceLimit = 80;
  const add = Object3D.prototype.add;
  Object3D.prototype.add = function (...a) {
    const s = new Error().stack;
    for (const o of a) if (o && o !== this && !S.has(o)) S.set(o, s);
    return add.apply(this, a);
  };
})();`;

// r160 defines render inside the WebGLRenderer constructor, so patch the source, not the prototype.
const RENDER = "\t\tthis.render = function ( scene, camera ) {";
function instrument(src) {
  if (!src.includes(RENDER)) throw new Error("three r160 render hook not found");
  return (
    src.replace(
      RENDER,
      `${RENDER}\n\t\t\tif ( camera && camera.isPerspectiveCamera && scene && scene.isScene ) globalThis.__tn = { scene, camera, renderer: this };`,
    ) + INSTRUMENT
  );
}

function parseArgs(argv) {
  const known = new Set(["html", "out", "cache", "shard", "pages", "only", "fetch-source"]);
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      positional.push(token);
    } else {
      const key = token.slice(2);
      if (!known.has(key)) throw new Error(`unknown option --${key}`);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`--${key} needs a value`);
      flags.set(key, value);
      i++;
    }
  }
  return resolveArgs(
    flags,
    positional.filter((v) => v !== ""),
  );
}

function resolveArgs(flags, pos) {
  const opts = {
    html: flags.get("html") ?? pos[0],
    out: flags.get("out") ?? pos[1],
    cache: flags.get("cache") ?? pos[2],
    fetchSource: flags.get("fetch-source"),
    shard: flags.get("shard") ?? "0/1",
    pages: Number(flags.get("pages") ?? 3),
    only:
      flags
        .get("only")
        ?.split(",")
        .map((s) => s.trim())
        .filter(Boolean) ?? null,
  };
  const m = /^(\d+)\/(\d+)$/.exec(opts.shard);
  if (!m) throw new Error(`--shard wants i/n, got ${opts.shard}`);
  opts.shardIndex = Number(m[1]);
  opts.shardCount = Number(m[2]);
  if (opts.shardCount < 1 || opts.shardIndex >= opts.shardCount)
    throw new Error(`--shard out of range: ${opts.shard}`);
  if (!Number.isInteger(opts.pages) || opts.pages < 1)
    throw new Error(`--pages wants a positive integer, got ${opts.pages}`);
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function retryFetch(url, init = {}, tries = 3) {
  let last;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429)) return res;
      last = new Error(`${res.status} ${url}`);
    } catch (e) {
      last = e;
    }
    if (attempt < tries) await sleep(1000 * attempt);
  }
  throw last;
}

function nextLink(header) {
  const m = /<([^>]+)>;\s*rel="next"/.exec(header ?? "");
  return m ? m[1] : null;
}

async function listTree(dir) {
  const rows = [];
  let url = `${HF}/api/${DATASET}/tree/main/${dir}?limit=1000`;
  while (url) {
    const res = await retryFetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HF tree ${dir}: ${res.status}`);
    rows.push(...(await res.json()));
    url = nextLink(res.headers.get("link"));
  }
  return rows;
}

async function fetchSource(dir) {
  await mkdir(dir, { recursive: true });
  const entries = [];
  async function walk(prefix) {
    for (const entry of await listTree(prefix)) {
      if (entry.type === "directory") await walk(entry.path);
      else if (entry.path.endsWith(".html")) entries.push(entry);
    }
  }
  await walk("html_3822");
  entries.sort((a, b) => a.path.localeCompare(b.path));
  console.log(`source: ${entries.length} html files`);

  const tally = { downloaded: 0, skipped: 0, failed: 0 };
  const failures = [];
  const queue = entries.slice();
  async function worker() {
    for (;;) {
      const entry = queue.shift();
      if (!entry) return;
      const name = path.basename(entry.path);
      const dest = path.join(dir, name);
      try {
        if (
          await readFile(dest).then(
            () => true,
            () => false,
          )
        ) {
          tally.skipped++;
          continue;
        }
        // Untrusted data: store the bytes, never execute them outside the bake page.
        const url = `${HF}/${DATASET}/resolve/main/${entry.path.split("/").map(encodeURIComponent).join("/")}`;
        const res = await retryFetch(url);
        if (!res.ok) throw new Error(`${res.status}`);
        const tmp = `${dest}.tmp`;
        await writeFile(tmp, Buffer.from(await res.arrayBuffer()));
        await rename(tmp, dest);
        tally.downloaded++;
      } catch (e) {
        tally.failed++;
        failures.push(`${entry.path}: ${e.message}`);
        console.error(`ERR  ${entry.path} ${e.message}`);
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  for (const line of failures.slice(0, 20)) console.error(line);
  console.log(
    `fetched downloaded=${tally.downloaded} skipped=${tally.skipped} failed=${tally.failed} total=${entries.length}`,
  );
  if (tally.failed) process.exitCode = 1;
}

function routeHandler(htmlDir, cacheDir) {
  const files = new Map();
  return async function handle(route) {
    const url = route.request().url();
    try {
      if (url.startsWith("http://fable.local/__tn/"))
        return route.fulfill(js(await readFile(path.join(TOOL, url.split("/__tn/")[1]), "utf8")));
      if (url.startsWith("http://fable.local/"))
        return route.fulfill({
          status: 200,
          contentType: "text/html",
          body: await readFile(path.join(htmlDir, path.basename(url)), "utf8"),
        });
      if (
        /three\.js\/0\.160\.0\/three\.module\.min\.js$|three@0\.160\.0\/build\/three\.module(\.min)?\.js$/.test(
          url,
        )
      )
        return route.fulfill(js(`export * from "${THREE}";`));
      if (url === THREE) return route.fulfill(js(instrument(await cached(cacheDir, url))));
      if (url.startsWith("https://cdn.jsdelivr.net/npm/three@0.160.0/"))
        return route.fulfill(
          js((await cached(cacheDir, url)).replace(/from\s+['"]three['"]/g, `from "${THREE}"`)),
        );
      return route.abort();
    } catch (e) {
      console.error("route", url, e.message);
      return route.abort();
    }
  };
  function js(body) {
    return {
      status: 200,
      contentType: "text/javascript",
      body,
      headers: { "access-control-allow-origin": "*" },
    };
  }
}

const inflight = new Map();
async function cached(cacheDir, url) {
  if (inflight.has(url)) return inflight.get(url);
  const task = (async () => {
    await mkdir(cacheDir, { recursive: true });
    const file = path.join(cacheDir, createHash("sha1").update(url).digest("hex"));
    try {
      return await readFile(file, "utf8");
    } catch {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      const text = await res.text();
      await writeFile(file, text);
      return text;
    }
  })();
  inflight.set(url, task);
  try {
    return await task;
  } finally {
    inflight.delete(url);
  }
}

function makeBrowserPool(htmlDir, cacheDir) {
  const state = { browser: null, ctx: null, launching: null };
  async function launch() {
    await state.browser?.close().catch(() => {});
    const browser = await chromium.launch({
      headless: true,
      args: (process.env.TN_GL_ARGS ?? "--enable-unsafe-swiftshader").split(" "),
    });
    const ctx = await browser.newContext({ viewport: { width: 960, height: 720 } });
    await ctx.route("**/*", routeHandler(htmlDir, cacheDir));
    state.browser = browser;
    state.ctx = ctx;
  }
  async function ensure() {
    if (state.launching) return state.launching;
    if (state.browser?.isConnected()) return state.ctx;
    const task = launch().then(() => state.ctx);
    state.launching = task;
    try {
      return await task;
    } finally {
      if (state.launching === task) state.launching = null;
    }
  }
  async function close() {
    await state.browser?.close().catch(() => {});
    state.browser = null;
    state.ctx = null;
  }
  return { ensure, close };
}

async function probePage(page) {
  if (!page) return "no page";
  return page
    .evaluate(() => ({ stacks: !!globalThis.__tnStacks, tn: !!globalThis.__tn }))
    .catch((x) => x.message);
}

async function bakeScene(file, outDir, pool) {
  const id = file.replace(/\.html$/, "");
  const dir = path.join(outDir, id);
  await mkdir(path.join(dir, "props"), { recursive: true });
  const log = [];
  const t0 = Date.now();
  let page;
  let row;
  try {
    const ctx = await pool.ensure();
    page = await ctx.newPage();
    page.on("pageerror", (e) => log.push(`pageerror: ${e.message}`));
    page.on(
      "console",
      (m) =>
        (m.type() === "error" || m.type() === "warning") && log.push(`${m.type()}: ${m.text()}`),
    );
    row = await Promise.race([
      (async () => {
        await page.goto(`http://fable.local/${file}`, { waitUntil: "load", timeout: 60_000 });
        await page.waitForFunction(() => globalThis.__tn, null, { timeout: 45_000 });
        await page.waitForTimeout(2500);
        await page.evaluate(() => {
          window.requestAnimationFrame = () => 0;
          globalThis.__tn.renderer.setAnimationLoop(null);
        });
        await page.waitForTimeout(300);
        return page.evaluate(async () => (await import("http://fable.local/__tn/bake.js")).bake());
      })(),
      new Promise((_, rej) => setTimeout(() => rej(new Error("scene timeout")), SCENE_TIMEOUT)),
    ]);
  } catch (e) {
    row = { error: `${e.message} ${JSON.stringify(await probePage(page))}` };
  }
  if (page) await Promise.race([page.close().catch(() => {}), sleep(10_000)]);
  const ms = Date.now() - t0;
  if (row.error)
    return {
      row: { id, status: "error", error: row.error, ms, log: log.slice(0, 10) },
      line: `ERR  ${id} ${row.error}`,
    };
  await storeScene(dir, row);
  const kinds = {};
  for (const p of row.props) kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
  const bad = row.props.filter((p) => !p.ok).map((p) => p.name);
  const status = bad.length ? "fail" : row.diff > 0.05 ? "check" : "ok";
  await writeFile(path.join(dir, "report.json"), JSON.stringify({ ...row, ms, log }, null, 2));
  const kindLine = Object.entries(kinds)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, n]) => `${k}:${n}`)
    .join(",");
  return {
    row: {
      id,
      status,
      diff: +row.diff.toFixed(4),
      props: kinds.prop ?? 0,
      base: kinds.base ?? 0,
      tiny: kinds.tiny ?? 0,
      kinds,
      bad,
      ms,
      adapter: row.adapter,
      warnings: log.length,
    },
    line: `${status.padEnd(5)}${id} diff=${row.diff.toFixed(4)} props=${kinds.prop ?? 0} base=${kinds.base ?? 0} kinds=${kindLine || "none"} ${ms}ms`,
  };
}

// Only library-candidate kinds reach disk; base, loose, decal and dup GLBs serve the in-page
// reassembly check alone (about 4x less disk on the full 3,822-scene run).
const STORED_KINDS = new Set(["prop", "part", "scatter", "effect"]);

async function storeScene(dir, row) {
  for (const p of row.props) {
    if (STORED_KINDS.has(p.kind))
      await writeFile(
        path.join(dir, "props", `${p.kind}--${p.name}.glb`),
        Buffer.from(p.glb, "base64"),
      );
    p.glb = undefined;
  }
  await writeFile(path.join(dir, "pair.png"), Buffer.from(row.pair.split(",")[1], "base64"));
  if (row.sheet)
    await writeFile(path.join(dir, "sheet.png"), Buffer.from(row.sheet.split(",")[1], "base64"));
  row.pair = undefined;
  row.sheet = undefined;
}

async function readRows(file) {
  try {
    const rows = JSON.parse(await readFile(file, "utf8"));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

const byId = (a, b) => String(a.id).localeCompare(String(b.id));

async function mergeSummary(outDir, label, rows) {
  const shardFile = path.join(outDir, `summary.${label}.json`);
  const shard = new Map();
  for (const row of await readRows(shardFile)) shard.set(row.id, row);
  for (const row of rows) shard.set(row.id, row);
  await writeFile(shardFile, JSON.stringify([...shard.values()].sort(byId), null, 2));

  const merged = new Map();
  for (const row of await readRows(path.join(outDir, "summary.json"))) merged.set(row.id, row);
  const shards = (await readdir(outDir)).filter((f) => /^summary\..+\.json$/.test(f)).sort();
  for (const file of shards)
    for (const row of await readRows(path.join(outDir, file))) merged.set(row.id, row);
  for (const row of rows) merged.set(row.id, row);
  await writeFile(
    path.join(outDir, "summary.json"),
    JSON.stringify([...merged.values()].sort(byId), null, 2),
  );
  return shardFile;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.fetchSource) return fetchSource(opts.fetchSource);
  if (!opts.html || !opts.out) throw new Error("--html and --out are required");

  const outDir = path.resolve(opts.out);
  const cacheDir = path.resolve(opts.cache ?? path.join(outDir, ".cache"));
  const htmlDir = path.resolve(opts.html);
  await mkdir(outDir, { recursive: true });

  let files = (await readdir(htmlDir)).filter((f) => f.endsWith(".html")).sort();
  files = files.filter((_, i) => i % opts.shardCount === opts.shardIndex);
  if (opts.only) {
    const wanted = new Set(opts.only.map((id) => id.replace(/\.html$/, "")));
    files = files.filter((f) => wanted.has(f.replace(/\.html$/, "")));
  }

  const pool = makeBrowserPool(htmlDir, cacheDir);
  const queue = files.slice();
  const rows = [];
  const tally = { ok: 0, check: 0, fail: 0, error: 0, skipped: 0 };
  try {
    async function worker() {
      for (;;) {
        const file = queue.shift();
        if (!file) return;
        const id = file.replace(/\.html$/, "");
        const exists = await readFile(path.join(outDir, id, "report.json")).then(
          () => true,
          () => false,
        );
        if (exists) {
          tally.skipped++;
          console.log(`skip  ${id}`);
          continue;
        }
        let result;
        try {
          result = await bakeScene(file, outDir, pool);
        } catch (e) {
          result = {
            row: { id, status: "error", error: String(e), ms: 0, log: [] },
            line: `ERR  ${id} ${e.message}`,
          };
        }
        rows.push(result.row);
        tally[result.row.status]++;
        console.log(result.line);
      }
    }
    await Promise.all(Array.from({ length: Math.min(opts.pages, files.length) }, worker));
  } finally {
    await pool.close();
    const label = `${opts.shardIndex}-${opts.shardCount}`;
    const summaryFile = await mergeSummary(outDir, label, rows);
    console.log(
      `done ok=${tally.ok} check=${tally.check} fail=${tally.fail} error=${tally.error} skipped=${tally.skipped} total=${files.length}`,
    );
    console.log(`summary: ${summaryFile}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
