// Catalog builder: node catalog.mjs --out <bake dir> --dest <publish dir>
// Keeps kind=prop + ok props, dedupes across scenes by stripped name + tris + size, writes catalog.json.
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const CAP_PER_NAME = 12;
const TRIS_TOLERANCE = 0.1;
const SIZE_TOLERANCE = 0.15;

function parseArgs(argv) {
  const known = new Set(["out", "dest"]);
  const flags = new Map();
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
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
  const out = flags.get("out") ?? positional[0];
  const dest = flags.get("dest") ?? positional[1];
  if (!out || !dest) throw new Error("--out and --dest are required");
  return { out: path.resolve(out), dest: path.resolve(dest) };
}

function sceneMeta(id) {
  const parts = id.split("_");
  // PRD-950 contract: level is a number (`L3` -> 3); the library source rejects any other row.
  const level = /^L\d+$/.test(parts[0]) ? Number(parts[0].slice(1)) : 0;
  const domain = parts.findIndex((p) => /^D\d+$/.test(p));
  const words = domain >= 0 ? parts.slice(domain + 1) : parts.slice(1);
  return { level, category: words.join(" ").trim() || "Unknown" };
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

async function collect(out) {
  const groups = new Map();
  let scenes = 0;
  let seen = 0;
  for (const id of (await readdir(out)).sort()) {
    let report;
    try {
      report = JSON.parse(await readFile(path.join(out, id, "report.json"), "utf8"));
    } catch {
      continue;
    }
    scenes++;
    const meta = sceneMeta(id);
    for (const p of report.props ?? []) {
      if (p.kind !== "prop" || p.ok !== true) continue;
      seen++;
      const group = p.name.replace(/-\d+$/, "");
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({
        scene: id,
        name: p.name,
        level: meta.level,
        category: meta.category,
        tris: p.tris,
        size: p.size,
      });
    }
  }
  return { groups, scenes, seen };
}

function select(groups) {
  const kept = [];
  let droppedDuplicate = 0;
  let droppedCap = 0;
  for (const group of [...groups.keys()].sort()) {
    const items = groups
      .get(group)
      .sort(
        (a, b) => b.tris - a.tris || a.scene.localeCompare(b.scene) || a.name.localeCompare(b.name),
      );
    const winners = [];
    for (const item of items) {
      if (winners.some((w) => isDuplicate(w, item))) {
        droppedDuplicate++;
        continue;
      }
      winners.push(item);
    }
    const capped = winners.slice(0, CAP_PER_NAME);
    droppedCap += winners.length - capped.length;
    kept.push(...capped);
  }
  return { kept, droppedDuplicate, droppedCap };
}

async function publish(out, dest, kept) {
  const items = [];
  for (const p of kept) {
    const src = path.join(out, p.scene, "props", `prop--${p.name}.glb`);
    const rel = path.join("props", p.scene, `${p.name}.glb`);
    const target = path.join(dest, rel);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(src, target);
    const { size } = await stat(target);
    items.push({
      id: `${p.scene}--${p.name}`,
      name: p.name,
      category: p.category,
      scene: p.scene,
      level: p.level,
      tris: p.tris,
      bytes: size,
      size: p.size,
      path: rel.split(path.sep).join("/"),
    });
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  const catalog = {
    version: 1,
    source: "Fable-Kawaii-3D-ThreeJS",
    license: "MIT",
    author: "liumindmind",
    items,
  };
  await writeFile(path.join(dest, "catalog.json"), JSON.stringify(catalog, null, 2));
  return items;
}

async function main() {
  const { out, dest } = parseArgs(process.argv.slice(2));
  const { groups, scenes, seen } = await collect(out);
  const { kept, droppedDuplicate, droppedCap } = select(groups);
  const items = await publish(out, dest, kept);
  console.log(
    `scenes=${scenes} props-seen=${seen} kept=${items.length} dropped-duplicate=${droppedDuplicate} dropped-cap=${droppedCap}`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
