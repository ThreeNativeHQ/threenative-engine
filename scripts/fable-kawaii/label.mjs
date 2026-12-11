// Label pass: one DeepSeek chat call per baked scene names each candidate and fills Catalog v2 fields.
//   node label.mjs --out <bake dir> --html <html dir> [--concurrency 6] [--only id,...] [--limit n]
import { randomUUID } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const ENDPOINT = "https://opencode.ai/zen/go/v1/chat/completions";
const MODEL = "deepseek-v4.1-flash";
const KINDS = new Set(["prop", "part", "scatter", "effect"]);
const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
const CODE_LINES = 150;
const CODE_CHARS = 40_000;
const REQUEST_TIMEOUT = 300_000;
const RETRY_DELAYS = [2_000, 8_000, 20_000];

const CATEGORIES = [
  "characters",
  "animals",
  "plants",
  "trees",
  "furniture",
  "food-drink",
  "containers-tableware",
  "lighting",
  "signs-labels",
  "vehicles-boats",
  "structures",
  "tools-instruments",
  "decor",
  "rocks-minerals",
  "toys-games",
];
const SETTING_TAGS = [
  "cozy",
  "fantasy",
  "medieval",
  "rural",
  "town",
  "market",
  "garden",
  "coastal",
  "underwater",
  "night-sky",
  "space",
  "interior",
  "workshop",
  "travel",
  "festival",
  "winter",
  "east-asian",
];
const BIOMES = [
  "forest",
  "meadow",
  "desert",
  "beach",
  "snow",
  "swamp",
  "mountain",
  "underwater",
  "cave",
  "indoor",
  "urban",
  "sky",
];

const SYSTEM = `You are an asset librarian for a ThreeNative game asset library. Each message describes one stylized kawaii diorama scene, the JavaScript that built it, and a list of candidate 3D clusters cut from that scene.

Name what each cluster really is and decide whether a game developer would want it as a reusable library asset. The code is the evidence: read variable names, comments, colors, shapes, the scene title and the concept. Do not trust the candidate name itself; it is the function name that built it.

Return ONE JSON object and no prose:
{"items":[ ... ]}

Give exactly one item per candidate, using the candidate "name" strings exactly.

Every item has:
{"name": "<candidate name>", "keep": true|false, "reason": "<one short sentence>"}
Every item, kept or dropped, MUST include a non-empty "reason"; a description is not a reason.

For keep=true add ALL of these fields:
- "label": 1-4 English words, Title Case, naming the object (for example "Glazed Teacup", "Duck Figurine").
- "slug": kebab-case of the label, matching ^[a-z0-9][a-z0-9-]{0,47}$
- "description": one English sentence: what it is, how it looks, and what a game could use it for.
- "category": exactly one id from ${CATEGORIES.join(", ")}
- "tags": 5-12 lowercase keywords a game developer would search for, including synonyms (a rabbit also gets bunny, hare). No uppercase.
- "settingTags": 0-6 ids from ${SETTING_TAGS.join(", ")}
- "biomes": 0-4 ids from ${BIOMES.join(", ")}
- "heightMeters": the believable real-world height of the object at human scale, in metres (a duck 0.35, a lantern 0.5, a market stall 2.5, a pine 6). Use the candidate size for proportions, not as metres.

keep=true only for a complete, recognizable, reusable object: a character, animal, plant, lantern, stall, furniture, vehicle, boat, tool, container, or sign with a clear shape.
keep=false for: a part of an object, a lone structural piece (beam, disk, stairs, slab, rail), a terrain, deck or soil chunk, a scatter of tiny bits, an effect, a plain blob, or a near-illegible text tag.
A part, scatter or effect candidate is keep=true when its code shows it is a whole object, for example a "disk" function that builds a drum.
Use the scene title and concept to recognize objects the code names poorly. Kawaii is the art style, not part of the name.

A complete kept item looks like this (invent your own values):
{"name":"plaque-2","keep":true,"label":"Painted Wood Sign","slug":"painted-wood-sign","description":"A small hand-painted wooden sign with a warm cream face that a game can hang above a shop door.","category":"signs-labels","tags":["sign","plaque","wooden","label","notice","shop"],"settingTags":["market","town"],"biomes":[],"heightMeters":0.3,"reason":"A complete wooden sign with a clear shape and readable face."}
A dropped item looks like this:
{"name":"beam","keep":false,"reason":"A lone structural beam, not a whole object."}

Every candidate name must appear exactly once. Unknown category, setting or biome ids are errors; use only the listed ids. Output JSON only.`;

function parseArgs(argv) {
  const known = new Set(["out", "html", "concurrency", "only", "limit"]);
  const flags = new Map();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`unexpected argument ${token}`);
    const key = token.slice(2);
    if (!known.has(key)) throw new Error(`unknown option --${key}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${key} needs a value`);
    flags.set(key, value);
    i++;
  }
  const out = flags.get("out");
  const html = flags.get("html");
  if (!out || !html) throw new Error("--out and --html are required");
  const concurrency = flags.has("concurrency") ? Number(flags.get("concurrency")) : 6;
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("bad --concurrency");
  const only = flags.has("only")
    ? new Set(
        flags
          .get("only")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      )
    : null;
  const limit = flags.has("limit") ? Number(flags.get("limit")) : null;
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) throw new Error("bad --limit");
  return {
    out: path.resolve(out),
    html: path.resolve(html),
    concurrency,
    only,
    limit: limit ?? Number.POSITIVE_INFINITY,
  };
}

function authKey() {
  const file = path.join(homedir(), ".pi", "agent", "auth.json");
  return readFile(file, "utf8").then((text) => {
    const key = JSON.parse(text)["opencode-go"]?.key;
    if (typeof key !== "string" || !key)
      throw new Error("no opencode-go key in ~/.pi/agent/auth.json");
    return key;
  });
}

function decodeEntities(text) {
  return text
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&nbsp;", " ");
}

function sceneContext(htmlText) {
  const meta = /<script[^>]*\bid=["']scene-metadata["'][^>]*>([\s\S]*?)<\/script>/i.exec(htmlText);
  if (meta) {
    try {
      const json = JSON.parse(meta[1]);
      if (json && typeof json === "object") {
        return {
          title: typeof json.title === "string" ? decodeEntities(json.title) : "",
          essence: typeof json.concept_essence === "string" ? json.concept_essence : "",
        };
      }
    } catch {}
  }
  const title = /<title>([\s\S]*?)<\/title>/i.exec(htmlText);
  return { title: title ? decodeEntities(title[1].trim()) : "", essence: "" };
}

function skipString(src, start) {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === "\\") {
      i += 2;
      continue;
    }
    if (src[i] === quote) return i + 1;
    i++;
  }
  return i;
}

function balancedBody(src, open) {
  let depth = 0;
  let i = open;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      i = skipString(src, i);
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      const end = src.indexOf("\n", i);
      i = end < 0 ? src.length : end;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
    i++;
  }
  return src.slice(open);
}

function builderSource(src, builder) {
  const name = builder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const decl = new RegExp(`function\\s+${name}\\s*\\(`).exec(src);
  if (decl) {
    const open = src.indexOf("{", decl.index + decl[0].length);
    if (open >= 0) return balancedBody(src, open);
  }
  const arrow = new RegExp(`(?:const|let|var)\\s+${name}\\s*=\\s*`).exec(src);
  if (arrow) {
    const open = src.indexOf("{", arrow.index + arrow[0].length);
    if (open >= 0) return balancedBody(src, open);
  }
  return null;
}

function codeContext(htmlText, candidates) {
  const maxTris = new Map();
  for (const p of candidates) {
    maxTris.set(p.builder, Math.max(maxTris.get(p.builder) ?? 0, p.tris ?? 0));
  }
  const builders = [...maxTris.keys()].sort((a, b) => maxTris.get(b) - maxTris.get(a));
  const parts = [];
  let total = 0;
  for (const builder of builders) {
    if (total >= CODE_CHARS) break;
    const body = builderSource(htmlText, builder);
    let chunk = body
      ? `// ---- builder ${builder} ----\n${body.split("\n").slice(0, CODE_LINES).join("\n")}`
      : `// ---- builder ${builder}: source not found ----`;
    if (total + chunk.length > CODE_CHARS) {
      chunk = `${chunk.slice(0, CODE_CHARS - total)}\n// ... truncated`;
    }
    parts.push(chunk);
    total += chunk.length;
  }
  return parts.join("\n\n");
}

function sceneMessage(id, context, candidates, code) {
  const head = [`Scene: ${id}`, `Title: ${context.title || "(unknown)"}`];
  if (context.essence) head.push(`Concept: ${context.essence}`);
  head.push(`Candidates (JSON):\n${JSON.stringify(candidates)}`);
  head.push(`Builder source (each capped at ${CODE_LINES} lines):\n${code || "(none found)"}`);
  return head.join("\n\n");
}

function isTagList(value, min, max) {
  return (
    Array.isArray(value) &&
    value.length >= min &&
    value.length <= max &&
    value.every(
      (t) => typeof t === "string" && t.length > 0 && t.length <= 40 && t === t.toLowerCase(),
    )
  );
}

function validateItems(items, candidates) {
  if (!Array.isArray(items)) throw new Error("items is not an array");
  const byName = new Map();
  for (const item of items) {
    if (!item || typeof item !== "object") throw new Error("item is not an object");
    if (typeof item.name !== "string") throw new Error("item without name");
    if (byName.has(item.name)) throw new Error(`duplicate item ${item.name}`);
    byName.set(item.name, item);
  }
  if (byName.size !== candidates.length) {
    throw new Error(`expected ${candidates.length} items, got ${byName.size}`);
  }
  const categories = new Set(CATEGORIES);
  const settings = new Set(SETTING_TAGS);
  const biomes = new Set(BIOMES);
  for (const candidate of candidates) {
    const item = byName.get(candidate.name);
    if (!item) throw new Error(`missing item ${candidate.name}`);
    if (typeof item.keep !== "boolean") throw new Error(`${candidate.name}: keep is not a boolean`);
    if (typeof item.reason !== "string" || !item.reason.trim()) {
      throw new Error(`${candidate.name}: missing reason (keys: ${Object.keys(item).join(",")})`);
    }
    if (!item.keep) continue;
    if (typeof item.label !== "string") throw new Error(`${candidate.name}: missing label`);
    const words = item.label.trim().split(/\s+/);
    if (
      words.length < 1 ||
      words.length > 4 ||
      !words.every((w) => /^[A-Z0-9][A-Za-z0-9'’&-]*$/.test(w))
    ) {
      throw new Error(`${candidate.name}: bad label ${item.label}`);
    }
    if (typeof item.slug !== "string" || !SLUG.test(item.slug)) {
      throw new Error(`${candidate.name}: bad slug ${item.slug}`);
    }
    if (
      typeof item.description !== "string" ||
      item.description.length < 10 ||
      item.description.length > 400 ||
      item.description.includes("\n")
    ) {
      throw new Error(`${candidate.name}: bad description`);
    }
    if (!categories.has(item.category))
      throw new Error(`${candidate.name}: bad category ${item.category}`);
    if (!isTagList(item.tags, 5, 12)) throw new Error(`${candidate.name}: bad tags`);
    if (!isTagList(item.settingTags, 0, 6)) throw new Error(`${candidate.name}: bad settingTags`);
    if (!Array.isArray(item.settingTags) || item.settingTags.some((t) => !settings.has(t))) {
      throw new Error(`${candidate.name}: unknown settingTag`);
    }
    if (
      !Array.isArray(item.biomes) ||
      item.biomes.length > 4 ||
      item.biomes.some((b) => !biomes.has(b))
    ) {
      throw new Error(`${candidate.name}: unknown biome`);
    }
    if (
      typeof item.heightMeters !== "number" ||
      !Number.isFinite(item.heightMeters) ||
      item.heightMeters <= 0 ||
      item.heightMeters > 1000
    ) {
      throw new Error(`${candidate.name}: bad heightMeters`);
    }
  }
  return items;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ask(key, message) {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      // biome-ignore lint/style/useNamingConvention: HTTP header name.
      Authorization: `Bearer ${key}`,
      "content-type": "application/json",
      "x-opencode-session": randomUUID(),
    },
    body: JSON.stringify({
      model: MODEL,
      // biome-ignore lint/style/useNamingConvention: OpenAI-compatible API field.
      reasoning_effort: "max",
      // biome-ignore lint/style/useNamingConvention: OpenAI-compatible API field.
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: message },
      ],
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`bad response body: ${text.slice(0, 300)}`);
  }
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("response has no content");
  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/, "");
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error(`bad JSON content: ${content.slice(0, 300)}`);
  }
  return { parsed, usage: data.usage ?? null, model: data.model ?? MODEL };
}

async function labelScene(key, out, html, id) {
  const report = JSON.parse(await readFile(path.join(out, id, "report.json"), "utf8"));
  const candidates = (report.props ?? [])
    .filter((p) => KINDS.has(p.kind))
    .map((p) => ({
      name: p.name,
      builder: p.builder,
      kind: p.kind,
      tris: p.tris,
      meshes: p.meshes,
      size: Array.isArray(p.size) ? p.size.map((v) => Number(Number(v).toFixed(3))) : p.size,
      mats: p.mats,
    }));
  if (candidates.length === 0) return { total: 0, items: [], usage: null, model: MODEL };

  const htmlText = await readFile(path.join(html, `${id}.html`), "utf8");
  const context = sceneContext(htmlText);
  const code = codeContext(htmlText, candidates);
  const message = sceneMessage(id, context, candidates, code);

  let lastError;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    if (attempt > 0) await sleep(RETRY_DELAYS[attempt - 1]);
    try {
      const { parsed, usage, model } = await ask(key, message);
      const items = validateItems(parsed.items, candidates);
      return { total: candidates.length, items, usage, model };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function runPool(items, concurrency, worker) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(lanes);
}

async function main() {
  const { out, html, concurrency, only, limit } = parseArgs(process.argv.slice(2));
  const key = await authKey();
  const ids = (await readdir(out)).sort().filter((id) => !only || only.has(id));
  const pending = [];
  for (const id of ids) {
    try {
      await readFile(path.join(out, id, "report.json"));
    } catch {
      continue;
    }
    try {
      await readFile(path.join(out, id, "labels.json"));
      continue;
    } catch {}
    pending.push(id);
    if (pending.length >= limit) break;
  }

  const stats = { scenes: 0, kept: 0, dropped: 0, errors: 0, prompt: 0, completion: 0 };
  await runPool(pending, concurrency, async (id) => {
    try {
      const result = await labelScene(key, out, html, id);
      const kept = result.items.filter((i) => i.keep).length;
      const labels = {
        model: result.model,
        usage: result.usage ?? null,
        items: result.items,
      };
      await writeFile(path.join(out, id, "labels.json"), JSON.stringify(labels, null, 2));
      stats.scenes++;
      stats.kept += kept;
      stats.dropped += result.total - kept;
      stats.prompt += result.usage?.prompt_tokens ?? 0;
      stats.completion += result.usage?.completion_tokens ?? 0;
      console.log(
        `${id} kept=${kept}/${result.total} prompt=${result.usage?.prompt_tokens ?? 0} completion=${result.usage?.completion_tokens ?? 0}`,
      );
    } catch (error) {
      stats.scenes++;
      stats.errors++;
      const reason = error instanceof Error ? error.message : String(error);
      await writeFile(
        path.join(out, id, "labels.error.json"),
        JSON.stringify({ reason, at: new Date().toISOString() }, null, 2),
      );
      console.log(`${id} ERROR ${reason.slice(0, 160)}`);
    }
  });

  console.log(
    `scenes=${stats.scenes} kept=${stats.kept} dropped=${stats.dropped} errors=${stats.errors} promptTokens=${stats.prompt} completionTokens=${stats.completion} totalTokens=${stats.prompt + stats.completion}`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
