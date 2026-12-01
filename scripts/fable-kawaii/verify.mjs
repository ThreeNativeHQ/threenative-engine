// Vision check (PRD-950): node verify.mjs --dest <publish dir> [--concurrency 8]
// The text labeler never sees the shape. A cheap vision model names every preview blind (no proposed
// label, so it cannot just agree); when it disagrees with the text label or calls the prop a fragment,
// DeepSeek V4.1 Flash (max) gets a forced choice between both names, "fragment" and "other", in a shuffled order
// and with no hint of which name came from the code (an arbiter told so kept the code name 63/70 times).
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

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
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const args = {};
for (let i = 2; i < process.argv.length; i++)
  if (process.argv[i].startsWith("--")) args[process.argv[i].slice(2)] = process.argv[i + 1];
const dest = path.resolve(args.dest ?? "");
const BLIND = "mimo-v2.6-flash";
const ARBITER = "deepseek-v4.1-flash";
const concurrency = Number(args.concurrency ?? 8);
if (!args.dest) throw new Error("--dest is required");

const key = JSON.parse(await readFile(path.join(homedir(), ".pi", "agent", "auth.json"), "utf8"))[
  "opencode-go"
]?.key;
if (typeof key !== "string" || !key) throw new Error("no opencode-go key in ~/.pi/agent/auth.json");

const RULES = `- complete: a whole, recognizable object worth listing in an asset library. false for a part of an object, a lone
  beam/slab/disk/rod, a featureless blob, oval or bean shape, a scatter of tiny bits, or a terrain chunk.
- label: 1-4 words, Title Case, naming what is shown. category: one of ${CATEGORIES.join(", ")}.
- description: one sentence describing the object as shown (shape, colors, use in a game).`;
const blindPrompt = `This is a render of ONE 3D prop from a stylized kawaii game asset pack. What is it?
Answer with JSON only: {"complete": true|false, "label": "...", "category": "...", "description": "..."}
${RULES}`;
const arbiterPrompt = (row, blind) => {
  const names = [row.label, blind.label].sort(() => Math.random() - 0.5);
  return `This is a render of ONE 3D prop from a stylized kawaii game asset pack. Which fits best?
1. "${names[0]}"
2. "${names[1]}"
3. FRAGMENT: a part of an object, a lone slab/rod/disk, a featureless blob, oval or bean shape, a scatter of bits, a terrain chunk.
4. OTHER: a whole object that neither name describes.
Look at the shape and colors, not at how plausible a name sounds. A smooth blob with no features is 3, whatever the names say.
Answer with JSON only: {"choice": 1|2|3|4, "complete": true|false, "label": "...", "category": "...", "description": "..."}
complete is false for choice 3. label is the chosen name for 1 or 2, your own 1-4 word Title Case name for 4.
${RULES}`;
};

function parse(text) {
  const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  if (typeof json.complete !== "boolean") throw new Error("missing complete");
  if (typeof json.label !== "string" || !json.label.trim() || json.label.length > 48)
    throw new Error("bad label");
  if (!CATEGORIES.includes(json.category)) throw new Error(`bad category ${json.category}`);
  if (typeof json.description !== "string" || json.description.length > 400)
    throw new Error("bad description");
  return json;
}

async function ask(model, text, preview) {
  const image = (await readFile(path.join(dest, preview))).toString("base64");
  const body = {
    model,
    // biome-ignore lint/style/useNamingConvention: OpenAI wire format
    ...(model.startsWith("deepseek") ? { reasoning_effort: "max" } : {}),
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text },
          // biome-ignore lint/style/useNamingConvention: OpenAI wire format
          { type: "image_url", image_url: { url: `data:image/png;base64,${image}` } },
        ],
      },
    ],
  };
  let last;
  for (const wait of [0, 2000, 8000, 20000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const res = await fetch("https://opencode.ai/zen/go/v1/chat/completions", {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          "x-opencode-session": randomUUID(),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const out = await res.json();
      return {
        ...parse(out.choices[0].message.content),
        cost: out.usage?.opencode?.list_cost ?? 0,
      };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

const slugOf = (label) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "prop";

const catalogFile = path.join(dest, "catalog.json");
const catalog = JSON.parse(await readFile(catalogFile, "utf8"));
const verdictDir = path.join(dest, "verify");
await mkdir(verdictDir, { recursive: true });
const stats = {
  checked: 0,
  cached: 0,
  arbitrated: 0,
  dropped: 0,
  relabeled: 0,
  kept: 0,
  errors: 0,
  cost: 0,
};

const STOP = new Set([
  "the",
  "and",
  "with",
  "small",
  "mini",
  "little",
  "tiny",
  "big",
  "large",
  "cute",
  "kawaii",
  "stylized",
]);
const words = (label) =>
  new Set(
    label
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length >= 3 && !STOP.has(w))
      .map((w) => w.replace(/(es|s)$/, "")),
  );
const agree = (a, b) => [...words(a)].some((w) => words(b).has(w));

async function verdictFor(row) {
  const file = path.join(verdictDir, `${row.id}.json`);
  const cached = await readFile(file, "utf8").then(JSON.parse, () => undefined);
  if (cached) {
    stats.cached++;
    return cached;
  }
  const blind = await ask(BLIND, blindPrompt, row.preview);
  stats.checked++;
  stats.cost += blind.cost;
  let v;
  if (blind.complete && agree(row.label, blind.label)) v = { ...blind, matches: true, by: BLIND };
  else {
    const final = await ask(ARBITER, arbiterPrompt(row, blind), row.preview);
    stats.arbitrated++;
    stats.cost += final.cost;
    v = { ...final, matches: agree(row.label, final.label), by: ARBITER, blind: blind.label };
  }
  await writeFile(file, JSON.stringify(v));
  return v;
}

const queue = [...catalog.items];
const results = new Map();
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      try {
        results.set(row.id, await verdictFor(row));
      } catch (e) {
        stats.errors++;
        console.error(`ERR ${row.id} ${e.message}`);
      }
    }
  }),
);

const items = [];
const taken = new Set(catalog.items.map((r) => r.id));
for (const row of catalog.items) {
  const v = results.get(row.id);
  if (!v) continue; // unverified rows stay out of the published catalog
  if (!v.complete) {
    stats.dropped++;
    continue;
  }
  if (v.matches) {
    stats.kept++;
    items.push(row);
    continue;
  }
  // Relabel: the vision answer replaces label, category and description; files move to the new slug.
  let slug = slugOf(v.label);
  if (!SLUG_RE.test(slug)) slug = "prop";
  let id = `${row.scene}--${slug}`;
  for (let n = 2; taken.has(id) && id !== row.id; n++) id = `${row.scene}--${slug}-${n}`;
  taken.add(id);
  const name = id.slice(row.scene.length + 2);
  const next = {
    ...row,
    id,
    name,
    label: v.label.trim(),
    category: v.category,
    description: v.description.trim(),
    tags: [...new Set([...slug.split("-"), ...row.tags])].slice(0, 12),
    path: `props/${row.scene}/${name}.glb`,
    preview: `previews/${row.scene}/${name}.png`,
  };
  if (next.path !== row.path) {
    await rename(path.join(dest, row.path), path.join(dest, next.path));
    await rename(path.join(dest, row.preview), path.join(dest, next.preview));
    await rename(path.join(verdictDir, `${row.id}.json`), path.join(verdictDir, `${id}.json`));
  }
  stats.relabeled++;
  items.push(next);
}
await writeFile(catalogFile, `${JSON.stringify({ ...catalog, items }, null, 2)}\n`);
console.log(
  `rows=${catalog.items.length} checked=${stats.checked} cached=${stats.cached} arbitrated=${stats.arbitrated} kept=${stats.kept} relabeled=${stats.relabeled} dropped=${stats.dropped} errors=${stats.errors} cost=$${stats.cost.toFixed(4)}`,
);
