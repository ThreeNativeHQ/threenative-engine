import { existsSync } from "node:fs";
// Stages the bake of each data terrain kit, with credits for what the kit cites:
// its authored inputs plus the look source its bake.mjs imports (render/**, biome.data.json).
// The forest is a source kit (its README copies the whole folder), so it is not staged here.
// It reads packages/terrain/starter and starter-assets. It writes template-assets/terrain.
// It plans every kit before it writes. A missing credit or import stops the run before any file changes.
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KITS = ["alpine", "coastal", "desert", "tundra"];
const INPUTS = [
  "assets.json",
  "bake.mjs",
  "biome.data.json",
  "heightmap.r16",
  "recipe.json",
  "surface.json",
];
const IMPORT = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/gu;
// The sky record names no set. These fields hold its own provenance.
const SKY_FIELDS = ["asset", "author", "bytes", "license", "sha256", "url"];
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const terrainRoot = path.resolve(packageRoot, "..", "terrain");

// Every string inside a parsed JSON value.
function strings(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

function missingRecord(kit, what, ref) {
  return new Error(
    `TN_TERRAIN_STAGE_METADATA: ${kit} cites ${what} ${ref}. starter-assets/credits.json has no record for it.`,
  );
}

// Reads the credit record of the sky the cook copies into sky.hdr; the cook names the file.
function skyRecord(kit, credits, file) {
  const record = credits.files.find((entry) => entry.file === file);
  if (!record) throw missingRecord(kit, "sky HDRI", file);
  for (const field of SKY_FIELDS) {
    if (!record[field]) {
      throw new Error(
        `TN_TERRAIN_STAGE_METADATA: ${kit} sky HDRI ${file} has no ${field}. starter-assets/credits.json must set it.`,
      );
    }
  }
  return record;
}

// Every file a kit's bake imports, relative to the kit folder. bake.mjs runs under tsx, so a `.js`
// specifier resolves to the kit's TypeScript source. A missing target fails before anything is written.
async function bakeSources(kitDir, kit) {
  const files = new Set();
  const read = new Set();
  const pending = [path.join(kitDir, "bake.mjs")];
  while (pending.length > 0) {
    const file = pending.pop();
    const relative = path.relative(kitDir, file).split(path.sep).join("/");
    if (relative.startsWith(".."))
      throw new Error(
        `TN_TERRAIN_STAGE_IMPORT: ${kit}/${relative} resolves outside starter/${kit}.`,
      );
    if (read.has(relative)) continue;
    read.add(relative);
    files.add(relative);
    const source = await readFile(file, "utf8");
    for (const match of source.matchAll(IMPORT)) {
      const specifier = match[1];
      if (!specifier.startsWith(".")) continue;
      const base = path.resolve(path.dirname(file), specifier);
      const candidates = [base];
      if (base.endsWith(".js"))
        candidates.push(`${base.slice(0, -3)}.ts`, `${base.slice(0, -3)}.d.ts`);
      const target = candidates.find((candidate) => existsSync(candidate));
      if (target === undefined)
        throw new Error(
          `TN_TERRAIN_STAGE_IMPORT: ${kit}/${relative} imports '${specifier}', which no file in starter/${kit} provides.`,
        );
      // A JS module's declaration file is part of the source the copied game type-checks.
      if (target.endsWith(".js") && existsSync(`${target.slice(0, -3)}.d.ts`)) {
        const declaration = path
          .relative(kitDir, `${target.slice(0, -3)}.d.ts`)
          .split(path.sep)
          .join("/");
        files.add(declaration);
      }
      if (!read.has(path.relative(kitDir, target).split(path.sep).join("/"))) pending.push(target);
    }
  }
  return [...files].sort();
}

// Selects the credit records one kit cites and the files its bake ships. It writes nothing.
async function planKit(kit, credits) {
  const dir = path.join(terrainRoot, "starter", kit);
  const surface = JSON.parse(await readFile(path.join(dir, "surface.json"), "utf8"));
  const assets = JSON.parse(await readFile(path.join(dir, "assets.json"), "utf8"));

  const files = new Map();
  for (const ref of strings(surface.sources)) {
    const record = credits.files.find((entry) => entry.file === ref);
    if (!record) throw missingRecord(kit, "texture", ref);
    files.set(record.file, record);
  }

  const sets = {};
  for (const { set } of files.values()) {
    if (!Object.hasOwn(credits.sets, set)) throw missingRecord(kit, "set", set);
    sets[set] = credits.sets[set];
  }

  // The sky record names no set, so it joins the files after the set lookup.
  const sky = skyRecord(kit, credits, DEFAULT_SKY_HDRI);
  files.set(sky.file, sky);

  // A prop folder matches a prepared asset by its URL slug, such as fir_tree_01.
  const preparedAssets = new Set();
  for (const ref of strings(assets)) {
    const slug = ref.split("/")[0];
    const matches = credits.prepared.assets.filter((asset) => asset.url.split("/").pop() === slug);
    if (matches.length === 0) throw missingRecord(kit, "prop", ref);
    for (const match of matches) preparedAssets.add(match);
  }

  return {
    kit,
    files: [
      ...new Set([...INPUTS, ...(await bakeSources(path.join(terrainRoot, "starter", kit), kit))]),
    ].sort(),
    credit: {
      version: credits.version,
      kit,
      purpose:
        "Credits for the sets, textures, props and sky this kit cites. Each record is copied from starter-assets/credits.json.",
      source: credits.source,
      sourceUrl: credits.sourceUrl,
      license: credits.license,
      licenseUrl: credits.licenseUrl,
      sets,
      files: [...files.values()],
      prepared: { assets: [...preparedAssets] },
    },
  };
}

async function writeKit(kit, files, credit) {
  const out = path.join(packageRoot, "template-assets", "terrain", kit);
  await rm(out, { force: true, recursive: true });
  for (const file of files) {
    const target = path.join(out, file);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(terrainRoot, "starter", kit, file), target);
  }
  await writeFile(path.join(out, "credits.json"), `${JSON.stringify(credit, null, 2)}\n`);
}

// The terrain package builds first. A cold tree has no dist/, so name the cause.
const { DEFAULT_SKY_HDRI, starterAssetsDir } = await import("../../terrain/dist/kit.js").catch(
  (error) => {
    if (error?.code !== "ERR_MODULE_NOT_FOUND" || !error.message.includes("terrain/dist/kit.js"))
      throw error;
    throw new Error(
      "TN_TERRAIN_STAGE_MISSING_BUILD: packages/terrain/dist/kit.js is missing. Run pnpm --filter @threenative/terrain build.",
      { cause: error },
    );
  },
);
// A dist older than this script still answers `starterAssetsDir`; name the symbol it lacks.
if (typeof DEFAULT_SKY_HDRI !== "string") {
  throw new Error(
    "TN_TERRAIN_STAGE_MISSING_BUILD: packages/terrain/dist/kit.js exports no DEFAULT_SKY_HDRI. Run pnpm --filter @threenative/terrain build.",
  );
}
const credits = JSON.parse(
  await readFile(path.join(await starterAssetsDir(), "credits.json"), "utf8"),
);
const plans = [];
for (const kit of KITS) plans.push(await planKit(kit, credits));
for (const { kit, files, credit } of plans) await writeKit(kit, files, credit);
