// Catalog builder (v2): node catalog.mjs --out <bake dir> --dest <publish dir>
//   [--html <html dir>] [--max-tris 50000] [--require-labels]
// Labels decide which candidates are published; without labels, only kind=prop (v1 behavior).
// Published GLBs are uniformly rescaled so their height equals heightMeters.
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(
  new URL("../../packages/create-threenative/package.json", import.meta.url),
);
const { NodeIO } = require("@gltf-transform/core");
const { ALL_EXTENSIONS } = require("@gltf-transform/extensions");
const { getBounds } = require("@gltf-transform/functions");
const { PNG } = require("pngjs");

const CAP_PER_NAME = 12;
const TRIS_TOLERANCE = 0.1;
const SIZE_TOLERANCE = 0.15;
const DEFAULT_MAX_TRIS = 50_000;
const KINDS = new Set(["prop", "part", "scatter", "effect"]);
const SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PHYSICAL_EXTENSIONS = [
  "KHR_materials_clearcoat",
  "KHR_materials_sheen",
  "KHR_materials_iridescence",
  "KHR_materials_specular",
  "KHR_materials_ior",
  "KHR_materials_anisotropy",
  "KHR_materials_dispersion",
  "KHR_materials_volume",
];
const MATERIAL_ORDER = ["standard", "physical", "unlit", "transmission", "emissive"];

function parseArgs(argv) {
  const known = new Set(["out", "dest", "html", "max-tris", "require-labels"]);
  const flags = new Map();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error(`unexpected argument ${token}`);
    const key = token.slice(2);
    if (!known.has(key)) throw new Error(`unknown option --${key}`);
    if (key === "require-labels") {
      flags.set(key, true);
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${key} needs a value`);
    flags.set(key, value);
    i++;
  }
  const out = flags.get("out");
  const dest = flags.get("dest");
  if (!out || !dest) throw new Error("--out and --dest are required");
  const maxTris = flags.has("max-tris") ? Number(flags.get("max-tris")) : DEFAULT_MAX_TRIS;
  if (!Number.isFinite(maxTris) || maxTris <= 0) throw new Error("bad --max-tris");
  const resolvedOut = path.resolve(out);
  return {
    out: resolvedOut,
    dest: path.resolve(dest),
    html: path.resolve(flags.get("html") ?? path.join(path.dirname(resolvedOut), "html")),
    maxTris,
    requireLabels: flags.get("require-labels") === true,
  };
}

function sceneMeta(id) {
  const parts = id.split("_");
  // PRD-950 contract: level is a number (`L3` -> 3); the library source rejects any other row.
  const level = /^L\d+$/.test(parts[0]) ? Number(parts[0].slice(1)) : 0;
  const domain = parts.findIndex((p) => /^D\d+$/.test(p));
  const words = domain >= 0 ? parts.slice(domain + 1) : parts.slice(1);
  return { level, category: words.join(" ").trim() || "Unknown" };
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

async function sceneTitle(htmlDir, id) {
  try {
    const htmlText = await readFile(path.join(htmlDir, `${id}.html`), "utf8");
    const meta = /<script[^>]*\bid=["']scene-metadata["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      htmlText,
    );
    if (meta) {
      try {
        const json = JSON.parse(meta[1]);
        if (json && typeof json.title === "string" && json.title) return decodeEntities(json.title);
      } catch {}
    }
    const title = /<title>([\s\S]*?)<\/title>/i.exec(htmlText);
    if (title) return decodeEntities(title[1].trim());
  } catch {}
  return id;
}

function relDiff(a, b) {
  const scale = Math.max(Math.abs(a), Math.abs(b));
  return scale === 0 ? 0 : Math.abs(a - b) / scale;
}

function isDuplicate(a, b) {
  if (!(relDiff(a.tris, b.tris) < TRIS_TOLERANCE)) return false;
  if (!Array.isArray(a.size) || !Array.isArray(b.size)) return false;
  return a.size.every((v, i) => relDiff(v, b.size[i]) < SIZE_TOLERANCE);
}

function titleFromName(name) {
  const words = name
    .replace(/-\d+$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_-]+/)
    .filter(Boolean);
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ") || name;
}

function slugify(text) {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function fallbackTags(label, sceneCategory, slug) {
  const tags = [
    ...label.toLowerCase().split(/\s+/),
    ...sceneCategory.toLowerCase().split(/\s+/),
    slug,
  ];
  const clean = [...new Set(tags.filter((t) => t && t.length <= 40))];
  for (const filler of ["prop", "diorama", "asset", "kawaii", "stylized"]) {
    if (clean.length >= 5) break;
    if (!clean.includes(filler)) clean.push(filler);
  }
  return clean.slice(0, 12);
}

function uniqueSlug(slug, used) {
  const base = SLUG.test(slug) ? slug : slugify(slug) || "prop";
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  const next = `${base}-${n}`;
  used.add(next);
  return next;
}

async function readLabels(out, id) {
  const file = path.join(out, id, "labels.json");
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`${id}: unreadable labels.json: ${error.message}`);
  }
}

async function collect(out, opts) {
  const entries = [];
  const titles = new Map();
  let scenes = 0;
  let seen = 0;
  let skippedNoLabels = 0;
  let droppedLabel = 0;
  for (const id of (await readdir(out)).sort()) {
    let report;
    try {
      report = JSON.parse(await readFile(path.join(out, id, "report.json"), "utf8"));
    } catch {
      continue;
    }
    const labels = await readLabels(out, id);
    if (!labels && opts.requireLabels) {
      skippedNoLabels++;
      continue;
    }
    scenes++;
    const meta = sceneMeta(id);
    const title = await sceneTitle(opts.html, id);
    titles.set(id, title);
    const used = new Set();

    if (labels) {
      const byName = new Map((labels.items ?? []).filter((i) => i?.keep).map((i) => [i.name, i]));
      for (const p of report.props ?? []) {
        if (!KINDS.has(p.kind)) continue;
        seen++;
        const label = byName.get(p.name);
        if (!label) {
          droppedLabel++;
          continue;
        }
        const slug = uniqueSlug(
          typeof label.slug === "string" ? label.slug : slugify(label.label),
          used,
        );
        entries.push({
          scene: id,
          cluster: p.name,
          kind: p.kind,
          slug,
          label: label.label,
          description: label.description,
          category: label.category,
          tags: label.tags,
          settingTags: label.settingTags ?? [],
          biomes: label.biomes ?? [],
          heightMeters: label.heightMeters,
          level: meta.level,
          tris: p.tris,
          size: p.size,
        });
      }
    } else {
      for (const p of report.props ?? []) {
        if (p.kind !== "prop" || p.ok !== true) continue;
        seen++;
        const label = titleFromName(p.name);
        const slug = uniqueSlug(slugify(label), used);
        const height = Array.isArray(p.size) && p.size[1] > 0 ? p.size[1] : 0;
        entries.push({
          scene: id,
          cluster: p.name,
          kind: p.kind,
          slug,
          label,
          description: `A prop from the ${title} scene.`,
          category: "decor",
          tags: fallbackTags(label, meta.category, slug),
          settingTags: [],
          biomes: [],
          heightMeters: height > 0 ? height : 0.5,
          level: meta.level,
          tris: p.tris,
          size: p.size,
        });
      }
    }
  }
  return { entries, titles, scenes, seen, skippedNoLabels, droppedLabel };
}

function select(entries, maxTris) {
  const under = [];
  let droppedTris = 0;
  for (const entry of entries) {
    if (entry.tris > maxTris) droppedTris++;
    else under.push(entry);
  }
  const groups = new Map();
  for (const entry of under) {
    const group = entry.slug.replace(/-\d+$/, "");
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(entry);
  }
  const kept = [];
  let droppedDuplicate = 0;
  let droppedCap = 0;
  for (const group of [...groups.keys()].sort()) {
    const items = groups
      .get(group)
      .sort(
        (a, b) => b.tris - a.tris || a.scene.localeCompare(b.scene) || a.slug.localeCompare(b.slug),
      );
    const winners = [];
    for (const item of items) {
      const duplicate = winners.some((w) => w.scene !== item.scene && isDuplicate(w, item));
      if (duplicate) droppedDuplicate++;
      else winners.push(item);
    }
    const capped = winners.slice(0, CAP_PER_NAME);
    droppedCap += winners.length - capped.length;
    kept.push(...capped);
  }
  return { kept, droppedTris, droppedDuplicate, droppedCap };
}

function srgbToLinear(v) {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(v) {
  const c = Math.max(0, Math.min(1, v));
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

function toHex(rgb) {
  return `#${rgb
    .map((v) =>
      Math.round(Math.max(0, Math.min(1, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function textureAverage(texture) {
  try {
    const png = PNG.sync.read(Buffer.from(texture.getImage()));
    const { data } = png;
    let r = 0;
    let g = 0;
    let b = 0;
    let weight = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      r += data[i] * a;
      g += data[i + 1] * a;
      b += data[i + 2] * a;
      weight += a;
    }
    if (weight < 1e-6) return null;
    return [r / weight / 255, g / weight / 255, b / weight / 255];
  } catch {
    return null;
  }
}

function materialInfo(root) {
  const triangles = new Map();
  for (const mesh of root.listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      if (primitive.getMode() !== 4) continue;
      const material = primitive.getMaterial();
      if (!material) continue;
      const indices = primitive.getIndices();
      const position = primitive.getAttribute("POSITION");
      const count = indices ? indices.getCount() : position ? position.getCount() : 0;
      triangles.set(material, (triangles.get(material) ?? 0) + Math.floor(count / 3));
    }
  }

  const materials = new Set();
  const colors = new Map();
  let glossy = false;
  for (const [material, tris] of triangles) {
    const unlit = material.getExtension("KHR_materials_unlit");
    const transmission = material.getExtension("KHR_materials_transmission");
    if (unlit) materials.add("unlit");
    else if (transmission && transmission.getTransmissionFactor() > 0)
      materials.add("transmission");
    else if (PHYSICAL_EXTENSIONS.some((name) => material.getExtension(name)))
      materials.add("physical");
    else materials.add("standard");
    if (material.getEmissiveFactor().some((v) => v > 0) || material.getEmissiveTexture()) {
      materials.add("emissive");
    }
    const clearcoat = material.getExtension("KHR_materials_clearcoat");
    if ((clearcoat && clearcoat.getClearcoatFactor() > 0) || material.getRoughnessFactor() < 0.3) {
      glossy = true;
    }

    const factor = material.getBaseColorFactor();
    const texture = material.getBaseColorTexture();
    let linear = [factor[0], factor[1], factor[2]];
    if (texture) {
      const average = textureAverage(texture);
      if (average) linear = average.map((v, i) => srgbToLinear(v) * factor[i]);
    }
    const hex = toHex(linear.map(linearToSrgb));
    colors.set(hex, (colors.get(hex) ?? 0) + tris);
  }

  const top = [...colors.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([hex]) => hex);
  if (top.length > 0) while (top.length < 3) top.push(top[0]);
  return {
    materials: MATERIAL_ORDER.filter((m) => materials.has(m)),
    colors: top,
    glossy,
  };
}

async function publish(out, dest, entry, title) {
  if (typeof entry.heightMeters !== "number" || !(entry.heightMeters > 0)) {
    throw new Error(`${entry.scene}/${entry.slug}: bad heightMeters`);
  }
  const src = path.join(out, entry.scene, "props", `${entry.kind}--${entry.cluster}.glb`);
  const rel = path.join("props", entry.scene, `${entry.slug}.glb`);
  const target = path.join(dest, rel);
  await mkdir(path.dirname(target), { recursive: true });

  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(src);
  const scene = doc.getRoot().getDefaultScene();
  if (!scene) throw new Error(`${entry.scene}/${entry.slug}: GLB has no scene`);
  const bounds = getBounds(scene);
  if (!bounds) throw new Error(`${entry.scene}/${entry.slug}: GLB has no geometry`);
  const height = bounds.max[1] - bounds.min[1];
  const factor = height > 1e-6 ? entry.heightMeters / height : 1;
  if (Math.abs(factor - 1) > 1e-6) {
    for (const node of scene.listChildren()) {
      node.setScale(node.getScale().map((s) => s * factor));
    }
  }
  const size = [0, 1, 2].map((axis) =>
    Number(((bounds.max[axis] - bounds.min[axis]) * factor).toFixed(3)),
  );
  const info = materialInfo(doc.getRoot());
  await io.write(target, doc);
  const { size: bytes } = await stat(target);

  return {
    id: `${entry.scene}--${entry.slug}`,
    name: entry.slug,
    label: entry.label,
    description: entry.description,
    category: entry.category,
    tags: entry.tags,
    styleTags: ["stylized", "kawaii", ...(info.glossy ? ["glossy"] : [])],
    settingTags: entry.settingTags,
    biomes: entry.biomes,
    heightMeters: entry.heightMeters,
    size,
    tris: entry.tris,
    bytes,
    materials: info.materials,
    colors: info.colors,
    scene: entry.scene,
    sceneTitle: title,
    level: entry.level,
    path: rel.split(path.sep).join("/"),
    preview: `previews/${entry.scene}/${entry.slug}.png`,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { entries, titles, scenes, seen, skippedNoLabels, droppedLabel } = await collect(
    opts.out,
    opts,
  );
  const { kept, droppedTris, droppedDuplicate, droppedCap } = select(entries, opts.maxTris);
  const items = [];
  for (const entry of kept) {
    items.push(await publish(opts.out, opts.dest, entry, titles.get(entry.scene) ?? entry.scene));
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  const catalog = {
    version: 2,
    source: "Fable-Kawaii-3D-ThreeJS",
    license: "MIT",
    author: "liumindmind",
    items,
  };
  await mkdir(opts.dest, { recursive: true });
  await writeFile(path.join(opts.dest, "catalog.json"), JSON.stringify(catalog, null, 2));
  console.log(
    `scenes=${scenes} candidates=${seen} kept=${items.length} dropped-label=${droppedLabel} dropped-tris=${droppedTris} dropped-duplicate=${droppedDuplicate} dropped-cap=${droppedCap} skipped-no-labels=${skippedNoLabels}`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
