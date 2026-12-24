#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { characterAssetsDir } from "./character-assets.js";
import { pairsWithCore } from "./core-pair.js";
import { inspectCommand, inspectHelp } from "./inspect.js";
import {
  CORE_PACKAGE_NAME,
  CORE_PACKAGE_VERSION,
  MCP_SERVERS,
  ensureHostMcpConfigs,
  serverEntryPath,
} from "./mcp-servers.js";

// The one config loader every tool uses. runtime-native's native bundlers resolve this package from
// the game project and call it, so a native bundle carries the project init record only for a
// config that loads and validates (TN_CONFIG_*), never for a file that merely exists.
export { type IResolvedThreeNativeConfig, loadConfig } from "./config.js";
export { createEngineCatalogPlugin } from "./engine-catalog.js";
export { createEngineFreshnessPlugin, hashEngineDist } from "./engine-freshness.js";
export { createWebBrandPlugin, renderWebManifest } from "./web-brand.js";
export { type IAssetLibraryOptions, createAssetLibraryPlugin } from "./asset-library/plugin.js";
export {
  type IThreeNativeKitOptions,
  createAssetsWatchPlugin,
  threenative,
} from "./kit-plugins.js";
export { compileKernel } from "./kernels.js";
export { defineAssetStory } from "./asset-story.js";
export { webRuntimeDecoders } from "./web-engine.js";

export type ScaffoldTemplate = string;

const PACKAGE_SOURCE_FLAGS = {
  "@threenative/core": "--core-package",
  "@threenative/assets": "--assets-package",
  "@threenative/physics": "--physics-package",
  "@threenative/playtest": "--playtest-package",
  "@threenative/runtime-native": "--runtime-native-package",
  "@threenative/ui": "--ui-package",
  "threenative-engine-mcp": "--engine-mcp-package",
  "create-threenative": "--cli-package",
} as const;

/** The unscoped workspace packages, keyed by their flag suffix. Scoped packages derive their flag
 * from the package name; these cannot, so the alias and the name live in one table rather
 * than in a chain of equality checks that a third unscoped package would have to be added to in
 * two places. */
const UNSCOPED_PACKAGE_FLAG_ALIASES: Readonly<Record<string, string>> = {
  "animation-mcp": "threenative-animation-mcp",
  cli: "create-threenative",
  "engine-mcp": "threenative-engine-mcp",
  "zero-build": "threenative",
};

type PackageSourceName = keyof typeof PACKAGE_SOURCE_FLAGS;
type PackageSources = Partial<Record<PackageSourceName, string>> & {
  readonly [packageName: string]: string | undefined;
};

export interface IKitManifest {
  /** Extra exact words `--genre` resolves to this kit, e.g. "mario". Optional in kit.json. */
  readonly aliases: readonly string[];
  readonly blurb: string;
  readonly genre: string;
  readonly kit: boolean;
  readonly name: ScaffoldTemplate;
  readonly title: string;
}

export interface IScaffoldOptions {
  install?: boolean;
  /**
   * `--minimal` / `--strip-demo-playtests`: keep `playtests/survives.playtest.json` and
   * `playtests/checkpoint-smoke.playtest.json` and drop the
   * kit's other demo scenarios, which a divergent brief only deletes again (thousands of lines).
   */
  minimal?: boolean;
  packageSources?: PackageSources;
  target: string;
  template?: ScaffoldTemplate;
  /** The `--genre` word the user asked with; the next-steps line searches references for it. */
  genre?: string;
}

export interface IScaffoldResult {
  installed: boolean;
  target: string;
  template: ScaffoldTemplate;
}

const TEXT_FILE_EXTENSIONS = new Set([".css", ".html", ".json", ".md", ".svg", ".ts", ".tsx"]);
const TEMPLATE_NAME = /^[a-z][a-z0-9-]*$/u;
const SHARED_AGENT_MARKER_LINE = /^<!--\s*(?:shared:\s*[^>]+|\/shared)\s*-->\r?\n?/gmu;
const DEFAULT_TEMPLATE = "starter";
const SUPPORTED_PACKAGE_MANAGER = "pnpm@10.25.0";

export function templateRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../templates");
}

const LOADING_SOURCE_RELATIVE_PATH = path.join("src", "render", "loading.ts");
const LOADING_APPEARANCE_MARKER = "BEGIN THREENATIVE LOADING APPEARANCE";
const TEMPLATE_ICON_NAME = "icon.png";
const LOADING_APPEARANCE_BLOCK_PATTERN =
  /\/\* BEGIN THREENATIVE LOADING APPEARANCE \*\/[\s\S]*?\/\* END THREENATIVE LOADING APPEARANCE \*\//gu;
/**
 * Every kit whose loading screen is stamped from the canonical source, read off disk rather than
 * listed here. A kit added tomorrow is stamped the day it ships its appearance block, and one that
 * drops the block leaves the list by deleting bytes rather than by editing this file.
 */
export function discoverStampedTemplates(root = templateRoot()): readonly ScaffoldTemplate[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right))
    .filter((template) => {
      const file = path.join(root, template, LOADING_SOURCE_RELATIVE_PATH);
      return existsSync(file) && readFileSync(file, "utf8").includes(LOADING_APPEARANCE_MARKER);
    });
}

/** The canonical generated loading implementation ships beside, rather than inside, a kit. */
export function canonicalLoadingPath(root = templateRoot()): string {
  const local = path.resolve(root, "..", "template-assets", "loading.ts");
  if (existsSync(local)) return local;
  return path.resolve(templateRoot(), "..", "template-assets", "loading.ts");
}

function loadingAppearanceBlock(source: string, file: string): string {
  const matches = source.match(LOADING_APPEARANCE_BLOCK_PATTERN) ?? [];
  if (matches.length !== 1) {
    throw new Error(
      `TN_LOADING_TEMPLATE_INVALID: ${file}: expected exactly one loading appearance block, found ${matches.length}.`,
    );
  }
  return matches[0];
}

/** Replaces only the declared per-kit appearance block and preserves the canonical implementation. */
export function stampLoadingSource(canonical: string, template: string): string {
  const canonicalBlock = loadingAppearanceBlock(canonical, "canonical loading source");
  const templateBlock = loadingAppearanceBlock(template, "template loading source");
  return canonical.replace(canonicalBlock, templateBlock);
}

/**
 * Render sources every kit copies verbatim and no kit is expected to edit.
 *
 * `src/render/` is a floor the game rewrites, and almost all of it is a per-kit look. The
 * render-chain plumbing is not: it is the same 600 lines in every kit, and keeping seven copies by
 * hand let one fall a revision behind without anything failing. A file belongs here only when a
 * kit editing it would be a mistake rather than a choice.
 *
 * `__tests__/shared-render-drift.spec.ts` fails on any render source that ships byte-identical in
 * two or more kits and is missing here, so a new copy cannot land unrestamped. The environment
 * measure-and-sample mechanism and the backlight used to be seven of these copies; they live in
 * `@threenative/core/render/environment` now (PRD-833).
 */
export const SHARED_RENDER_SOURCES: readonly string[] = [
  // The backlight shader: mechanism every kit repeats, but its constants decide how a surface
  // looks, so it lives in `src/render/` (rule 3) and is stamped from one source rather than moved
  // into the engine.
  "src/render/backlightControls.ts",
  "src/render/backlightMaterial.ts",
  "src/render/atmosphere.ts",
  "src/render/gpuSky.ts",
  "src/render/kitExposure.ts",
  "src/render/temporalDetailStage.ts",
];

/**
 * The shared sources `createProject` also writes into a kit that does not ship them. A kit owns its
 * look, so presence is per kit: `starter` ships the temporal detail stage and the collectathon kits
 * do not, and all four still get the same plumbing.
 */
export const ADDED_RENDER_SOURCES: readonly string[] = [
  "src/render/kitExposure.ts",
  "src/render/temporalDetailStage.ts",
];

export function canonicalRenderSourcePath(relativePath: string, root = templateRoot()): string {
  const name = path.basename(relativePath);
  const local = path.resolve(root, "..", "template-assets", name);
  if (existsSync(local)) return local;
  const starter = path.resolve(root, "starter", relativePath);
  if (existsSync(starter)) return starter;
  const shared = path.resolve(templateRoot(), "..", "template-assets", name);
  if (existsSync(shared)) return shared;
  return path.resolve(templateRoot(), "starter", relativePath);
}

/** Re-copies every shared render source into each kit that ships it. */
export async function restampSharedRenderCopies(root = templateRoot()): Promise<readonly string[]> {
  const stamped: string[] = [];
  for (const relativePath of SHARED_RENDER_SOURCES) {
    const canonical = await readFile(canonicalRenderSourcePath(relativePath, root), "utf8");
    for (const template of readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right))) {
      const file = path.join(root, template, relativePath);
      if (!existsSync(file)) continue;
      await writeFile(file, canonical);
      stamped.push(file);
    }
  }
  return stamped;
}

/** Re-stamps every tracked full kit from the canonical source, preserving each kit's appearance. */
export async function restampTemplateLoadingCopies(
  root = templateRoot(),
): Promise<readonly string[]> {
  const canonical = await readFile(canonicalLoadingPath(root), "utf8");
  const stamped = [] as string[];
  for (const template of discoverStampedTemplates(root)) {
    const file = path.join(root, template, LOADING_SOURCE_RELATIVE_PATH);
    const source = await readFile(file, "utf8");
    await writeFile(file, stampLoadingSource(canonical, source));
    stamped.push(file);
  }
  return stamped;
}

async function stampTemplateLoading(target: string, template: string, root: string): Promise<void> {
  const sourcePath = path.join(template, LOADING_SOURCE_RELATIVE_PATH);
  if (!existsSync(sourcePath)) return;
  const source = await readFile(sourcePath, "utf8");
  if (!source.includes("BEGIN THREENATIVE LOADING APPEARANCE")) return;
  const canonical = await readFile(canonicalLoadingPath(root), "utf8");
  await writeFile(
    path.join(target, LOADING_SOURCE_RELATIVE_PATH),
    stampLoadingSource(canonical, source),
  );
}

/** Copies the one packaged icon to the fixed output path every generated project advertises. */
async function copyTemplateIcon(target: string, templateRootDirectory: string): Promise<void> {
  const source = path.join(
    path.dirname(templateRootDirectory),
    "template-assets",
    TEMPLATE_ICON_NAME,
  );
  if (!existsSync(source)) {
    throw new Error(
      `TN_TEMPLATE_ICON_MISSING: '${source}' is not in the package; every generated project needs the native icon asset.`,
    );
  }
  const destination = path.join(target, "public", TEMPLATE_ICON_NAME);
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination, { errorOnExist: true, force: false });
}

/**
 * Copies each packaged baseline asset — the sky photograph, the mannequin — into the generated
 * project's `assets/` when, and only when, its source names the file. One copy ships in this
 * package however many kits use it, and a game that never loads one never carries its bytes.
 */
async function copySharedAssets(target: string, templateRootDirectory: string): Promise<void> {
  const shared = path.join(path.dirname(templateRootDirectory), "template-assets", "assets");
  if (!existsSync(shared)) return;
  const source = path.join(target, "src");
  const texts: string[] = [];
  const pending: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (/\.(?:ts|tsx)$/u.test(entry.name)) pending.push(file);
    }
  };
  if (existsSync(source)) await walk(source);
  texts.push(...(await Promise.all(pending.map((file) => readFile(file, "utf8")))));
  const characterNames = ["mannequin-combat.glb", "player-viewmodel.glb"];
  const named = (name: string): boolean => texts.some((text) => text.includes(`"${name}"`));
  const selectedCharacters = characterNames.filter(named);
  // The repository keeps the character GLBs as fixtures; the npm package leaves them out, so they
  // always come from the pinned archive.
  const sources = [
    {
      directory: shared,
      names: readdirSync(shared).filter((name) => !characterNames.includes(name)),
    },
  ];
  if (selectedCharacters.length) {
    const directory = await characterAssetsDir(path.dirname(templateRootDirectory));
    sources.push({ directory, names: await readdir(directory) });
  }
  for (const { directory, names } of sources) {
    for (const name of names) {
      const record = /^(.+)-PROVENANCE\.md$/u.exec(name);
      const copied = record
        ? [...characterNames, ...names].some((other) =>
            other.startsWith(`${record[1]}.`) || other.startsWith(`${record[1]}-`)
              ? named(other)
              : false,
          )
        : named(name);
      if (!copied) continue;
      const destination = path.join(target, "assets", name);
      if (existsSync(destination)) continue; // The template supplied its own variant of this asset.
      await mkdir(path.dirname(destination), { recursive: true });
      await cp(path.join(directory, name), destination, { errorOnExist: true, force: false });
    }
  }
  for (const name of selectedCharacters) {
    if (!existsSync(path.join(target, "assets", name)))
      throw new Error(`TN_TEMPLATE_ASSETS_MISSING: ${name}`);
  }
}

/** Every generated game gets the same two thin configs; the rules live in `create-threenative/quality`
 * and the formatter settings in `biome.json`. Fails closed when the package lacks them. */
async function copyQualityConfig(target: string, templateRootDirectory: string): Promise<void> {
  const shared = path.join(path.dirname(templateRootDirectory), "template-assets", "quality");
  if (!existsSync(shared)) throw new Error(`TN_QUALITY_CONFIG_MISSING: ${shared}`);
  await cp(shared, target, { errorOnExist: true, recursive: true });
}

function invalidManifest(file: string, reason: string): never {
  throw new Error(`TN_KIT_MANIFEST_INVALID: ${file}: ${reason}`);
}

function nonEmptyString(value: unknown, field: string, file: string): string {
  if (typeof value !== "string" || value.trim().length === 0)
    return invalidManifest(file, `${field} must be a non-empty string`);
  return value;
}

function loadManifest(directory: string): IKitManifest {
  const file = path.join(directory, "kit.json");
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error(`TN_KIT_MANIFEST_MISSING: ${file}`);
    throw error;
  }

  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch (error) {
    return invalidManifest(file, `JSON could not be parsed: ${String(error)}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return invalidManifest(file, "the root must be an object");
  const record = value as Record<string, unknown>;
  const directoryName = path.basename(directory);
  const name = nonEmptyString(record.name, "name", file);
  if (!TEMPLATE_NAME.test(name))
    return invalidManifest(file, "name must match /^[a-z][a-z0-9-]*$/");
  if (name !== directoryName)
    return invalidManifest(file, `name '${name}' must match directory '${directoryName}'`);
  const kit = record.kit;
  if (typeof kit !== "boolean") return invalidManifest(file, "kit must be a boolean");
  const rawAliases = record.aliases ?? [];
  if (!Array.isArray(rawAliases)) return invalidManifest(file, "aliases must be an array");
  return {
    aliases: rawAliases.map((alias) => nonEmptyString(alias, "aliases[]", file).toLowerCase()),
    blurb: nonEmptyString(record.blurb, "blurb", file),
    genre: nonEmptyString(record.genre, "genre", file),
    kit,
    name,
    title: nonEmptyString(record.title, "title", file),
  };
}

/** Reads every template directory on each call so a new kit is live without a TypeScript edit. */
export function discoverKitManifests(root = templateRoot()): readonly IKitManifest[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => loadManifest(path.join(root, entry.name)))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function discoverTemplateNames(root = templateRoot()): readonly ScaffoldTemplate[] {
  return discoverKitManifests(root).map(({ name }) => name);
}

export function kitManifest(template: ScaffoldTemplate, root = templateRoot()): IKitManifest {
  const manifest = discoverKitManifests(root).find(({ name }) => name === template);
  if (manifest === undefined)
    throw new Error(
      `Unknown template '${template}'. Available templates: ${discoverTemplateNames(root).join(", ")}.`,
    );
  return manifest;
}

/** Resolve an exact public genre, or an alias a kit declares in its own kit.json, to its kit.
 * Unknown words deliberately start from minimal: genre words are authoring input, not an
 * invitation to guess the closest preset. Two kits claiming one word is a manifest bug. */
export function templateForGenre(genre: string, root = templateRoot()): ScaffoldTemplate {
  const normalized = genre.trim().toLowerCase();
  if (normalized.length === 0) throw new Error("Genre must not be empty.");
  const matches = discoverKitManifests(root).filter(
    (manifest) =>
      manifest.genre.toLowerCase() === normalized || manifest.aliases.includes(normalized),
  );
  if (matches.length > 1)
    throw new Error(
      `TN_KIT_GENRE_AMBIGUOUS: '${normalized}' names ${matches.map(({ name }) => name).join(", ")}.`,
    );
  return matches[0]?.name ?? "minimal";
}

function templateHelp(manifests: readonly IKitManifest[]): string {
  const width = Math.max(...manifests.map(({ name }) => name.length), 0);
  return manifests
    .map(
      ({ aliases, blurb, name, title }) =>
        `  ${name.padEnd(width)}  ${title}: ${blurb}${aliases.length > 0 ? ` (also: ${aliases.join(", ")})` : ""}`,
    )
    .join("\n");
}

export function scaffoldCompletionMessage(
  manifests: readonly IKitManifest[],
  defaultTemplate = DEFAULT_TEMPLATE,
): string {
  const names = manifests
    .map(({ name }) => (name === defaultTemplate ? `${name} (default)` : name))
    .join(", ");
  return `Templates: ${names}. Choose with --template <name>.\n`;
}

/**
 * The scaffold's last line. A host loads the MCP servers in `.mcp.json` only for a session started
 * in the game folder, and an agent that scaffolds mid-session never gets them (PRD-750: five cold
 * builds, zero engine calls). `mcp/call.mjs` starts any of them the way the host would.
 */
export function scaffoldNextSteps(
  target: string,
  installed: boolean,
  servers: readonly string[] = [],
): string {
  const call = `node ${target}/node_modules/@threenative/core/mcp/call.mjs`;
  const agent = `start your coding agent in ${target} so it loads the MCP servers in .mcp.json${servers.length > 0 ? ` (${servers.join(", ")})` : ""}. This session, started elsewhere, has them all through ${call}: \`${call} <server>\` lists its tools, \`${call} <server> <tool> '<json>'\` calls one, e.g. ${call} threenative-engine engine_search_capabilities '{"situation":"<words>"}'`;
  return installed
    ? `Next: ${agent}. Read AGENTS.md once; CLAUDE.md is its copy, and the skills it names are .claude/skills/<name>/SKILL.md. pnpm dev plays the game; pnpm test proves it.\n`
    : `Skipped install (--no-install). Run pnpm install in ${target}, then ${agent}.\n`;
}

/** The server names in the game's `.mcp.json`, or none when the install has not written it. */
export function projectMcpServers(target: string): string[] {
  try {
    return Object.keys(
      JSON.parse(readFileSync(path.join(target, ".mcp.json"), "utf8")).mcpServers ?? {},
    );
  } catch {
    return [];
  }
}

const REFERENCE_DIGEST_SIZE = 5;
/** Hits whose pinned sources print in full: sandbox 6 read the titles and opened none. */
const REFERENCE_DETAIL_SIZE = 3;

interface IReferenceHit {
  game: string;
  id: string;
  kind: string;
  name: string;
  summary: string;
  title: string;
}

interface IReferenceDetail {
  repo: string;
  sha: string;
  card?: {
    behavior: string;
    constants?: { name: string; source: string; unit: string; value: unknown }[];
    sources?: { line: number; path: string }[];
  };
  node?: { functions?: { lines: number[]; name: string; path: string }[]; purpose: string };
  children?: { id: string }[];
}

function referenceLines(detail: IReferenceDetail): string[] {
  const pin = `${detail.repo}@${detail.sha.slice(0, 7)}`;
  if (detail.card !== undefined) {
    const { behavior, constants = [], sources = [] } = detail.card;
    return [
      `  ${pin}: ${behavior}`,
      ...constants
        .slice(0, 4)
        .map((c) => `  ${c.name} = ${String(c.value)} ${c.unit} (${c.source})`),
      `  sources: ${sources.map((source) => `${source.path}:${source.line}`).join(", ")}`,
    ];
  }
  const { functions = [], purpose = "" } = detail.node ?? {};
  const children = (detail.children ?? []).slice(0, 6).map(({ id }) => id);
  return [
    `  ${pin}: ${purpose}`,
    ...functions.slice(0, 4).map((f) => `  ${f.name} ${f.path}:${f.lines[0]}`),
    ...(children.length > 0 ? [`  children: ${children.join(", ")}`] : []),
  ];
}

/**
 * The mechanics references for the game the user named with `--genre`, printed by the scaffold.
 * Cold agents skipped the search even when the next-steps line gave the command (PRD-750
 * sandboxes 4 and 5), and read a title list without opening one (sandbox 6), so the scaffold runs
 * the search through the installed engine and prints the top hits' pinned sources and constants.
 */
export function referenceDigest(
  target: string,
  genre: string,
  run: (args: string[]) => string = (args) =>
    execFileSync(process.execPath, args, { encoding: "utf8", timeout: 60_000 }),
): string {
  const engine = `${target}/node_modules/@threenative/core/mcp/engine.mjs`;
  let results: IReferenceHit[];
  try {
    results = JSON.parse(
      run([engine, "engine_search_references", JSON.stringify({ situation: genre })]),
    ).results;
  } catch (error) {
    return `References unavailable: ${String((error as Error).message).split("\n")[0]}\n`;
  }
  if (results.length === 0) return `No mechanics references match ${JSON.stringify(genre)}.\n`;
  const lines = results.slice(0, REFERENCE_DIGEST_SIZE).flatMap((hit, index) => {
    const head = `- ${hit.title} / ${hit.name}: ${hit.summary}`;
    if (index >= REFERENCE_DETAIL_SIZE) return [head];
    try {
      const { game, id, kind } = hit;
      const detail = run([engine, "engine_reference_detail", JSON.stringify({ game, id, kind })]);
      return [head, ...referenceLines(JSON.parse(detail) as IReferenceDetail)];
    } catch {
      return [head];
    }
  });
  const call = `node ${target}/node_modules/@threenative/core/mcp/call.mjs threenative-engine`;
  return [
    `Mechanics references for ${JSON.stringify(genre)} (borrow the mechanics, not code, layouts or art):`,
    ...lines,
    `Each mechanic you add: ${call} engine_search_references '{"situation":"<mechanic>"}', then engine_reference_detail '{"game":"<game>","id":"<id>","kind":"card|node"}'.`,
    "",
  ].join("\n");
}

export function cliHelp(): string {
  const manifests = discoverKitManifests();
  return `${[
    "Usage: npx create-threenative <directory> [options]",
    "       npx create-threenative inspect <file.glb> [--json]",
    "",
    "Commands:",
    "  inspect <file>      Report the facts in a glTF asset (also: --manifest, --frame <image>).",
    "",
    "Options:",
    "  --template <name>  Choose a template.",
    "  --genre <name>     Choose a kit by its genre or a word its kit.json lists (mario, zelda); unknown words use minimal.",
    "  --no-install       Copy the project without running pnpm install.",
    "  --minimal          Keep only playtests/survives and checkpoint-smoke; drop the kit's other demo",
    "                     playtests (alias: --strip-demo-playtests). For a brief that diverges from the kit.",
    "  --help             Show this help.",
    "",
    "Templates:",
    templateHelp(manifests),
  ].join("\n")}\n`;
}

function packageName(target: string): string {
  const name = path
    .basename(target)
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-");
  if (name.length === 0 || name === "-" || name === "_") {
    throw new Error(`Cannot derive a package name from '${target}'.`);
  }
  return name;
}

/** The template tokens for a game at `target`; the scaffold and `doctor --fix` render with the same values. */
function templateReplacements(target: string): Readonly<Record<string, string>> {
  const projectName = packageName(target);
  const compactProjectId = projectName.toLowerCase().replace(/[^a-z0-9]+/gu, "") || "game";
  const projectId = /^[a-z]/u.test(compactProjectId) ? compactProjectId : `game${compactProjectId}`;
  // Entries rather than an object literal: these are template tokens, not identifiers. Written as
  // property names they read as names the naming rule must judge, and `__PROJECT_NAME__` is
  // neither ours to rename nor expressible in camelCase.
  return Object.fromEntries([
    ["__PROJECT_NAME__", projectName],
    ["__PROJECT_ID__", projectId],
  ]) as Readonly<Record<string, string>>;
}

async function isEmpty(directory: string): Promise<boolean> {
  const entries = await readdir(directory).catch((error: unknown) =>
    (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT" ? [] : undefined,
  );
  if (entries === undefined) return false;
  return entries.length === 0;
}

function substituteTemplateVariables(
  content: string,
  replacements: Readonly<Record<string, string>>,
): string {
  let rendered = content;
  for (const [placeholder, value] of Object.entries(replacements)) {
    rendered = rendered.replaceAll(placeholder, value);
  }
  return rendered;
}

/** Renders every text file under `directory`. One batch per directory, not one file at a time: a
 * scaffold's cost on a loaded runner is the number of waits, not the bytes, and a kit's text files
 * are independent reads. */
async function renderTemplate(
  directory: string,
  replacements: Readonly<Record<string, string>>,
): Promise<void> {
  const files = await readdir(directory, { withFileTypes: true });
  await Promise.all(
    files.map(async (entry) => {
      const source = path.join(directory, entry.name);
      if (entry.isDirectory()) return renderTemplate(source, replacements);
      if (!TEXT_FILE_EXTENSIONS.has(path.extname(entry.name))) return undefined;
      const content = await readFile(source, "utf8");
      let rendered = substituteTemplateVariables(content, replacements);
      if (entry.name === "AGENTS.md" || entry.name === "CLAUDE.md") {
        rendered = rendered.replace(SHARED_AGENT_MARKER_LINE, "");
      }
      // Most of a kit's text carries no token to substitute, and rewriting an identical file only
      // moves its mtime: ~7 MB of template source stays unwritten on every scaffold.
      if (rendered !== content) await writeFile(source, rendered);
      return undefined;
    }),
  );
}

/** Long recipes live in this package and are read where it installs them: every generated project
 * already depends on `create-threenative`, so the scaffold copies no `agent-docs/` of its own
 * (PRD-449). This is the one definition of that path; the link pattern and the existence check
 * both read it. */
const REFERENCE_BUNDLE_PREFIX = "node_modules/create-threenative/agent-docs/references/";
const REFERENCE_FILE_NAME = /^[a-z0-9][a-z0-9-]*\.md$/u;
const AGENT_FILES_DIRECTORY = "agent-files";
const AUTHORING_GITIGNORE_RULES = [
  "# ThreeNative local authoring state and dependency secrets",
  ".dream-loop/",
  // The discovery gate's per-session prompt time (PRD-827).
  ".threenative/discovery-gate.json",
  "node_modules/",
  ".env",
  ".env.*",
  "!.env.example",
  // The asset pipeline's compiled outputs: any project with an assets/ folder gets them in public/
  // on its first dev run or build. Hand-owned public files (favicon, icons) stay committed.
  "public/assets.manifest.json",
  "public/bake.receipt.json",
  "public/*.[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f].*",
] as const;
/** Backticked paths and Markdown links share one prefix so both readers resolve identically. */
const REFERENCE_TOKEN_PATTERN = new RegExp(
  `\`${REFERENCE_BUNDLE_PREFIX}([a-z0-9][a-z0-9./-]*\\.md)\`|` +
    `\\[[^\\]]*\\]\\(${REFERENCE_BUNDLE_PREFIX}([^)#]+\\.md)\\)`,
  "gu",
);

/** Links each stored skill into the Claude host directory. Both host directories must resolve the
 * same bytes, and a duplicated skill drifts the day one adapter is edited, so `.claude/skills` is a
 * relative symlink into the single `.agents/skills` copy — except where Claude Code takes the
 * workflow as a subagent instead, which it already has under `.claude/agents/<name>.md`.
 *
 * Symlinks need a privilege Windows only grants with developer mode, so a failed link falls back
 * to a copy: a duplicated skill beats a scaffold that cannot be created. */
async function linkClaudeSkills(target: string): Promise<void> {
  const stored = path.join(target, ".agents", "skills");
  if (!existsSync(stored)) return;
  const hostSkills = path.join(target, ".claude", "skills");
  const subagents = path.join(target, ".claude", "agents");
  await mkdir(hostSkills, { recursive: true });
  for (const entry of await readdir(stored, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (existsSync(path.join(subagents, `${entry.name}.md`))) continue;
    const link = path.join(hostSkills, entry.name);
    if (await lstat(link).catch(() => undefined)) continue; // doctor --fix: the game already has it
    const relative = path.relative(hostSkills, path.join(stored, entry.name));
    try {
      await symlink(relative, link, "dir");
    } catch (error) {
      // Only the privilege refusal falls back; any other failure is a scaffold bug, not a host.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EACCES") throw error;
      await cp(path.join(stored, entry.name), link, { recursive: true });
    }
  }
}

/** Copies the canonical role contracts and thin provider adapters after the selected template. */
async function copyAgentFiles(target: string, templateRootDirectory: string): Promise<void> {
  const source = path.join(path.dirname(templateRootDirectory), AGENT_FILES_DIRECTORY);
  if (!existsSync(source)) {
    throw new Error(
      `TN_AGENT_FILES_MISSING: '${source}' is not in the package; every generated project needs the canonical agent roles.`,
    );
  }
  await cp(source, target, { recursive: true });
  await linkClaudeSkills(target);
}

/** Installs the same authoring/dependency ignores for every kit without replacing a kit's own
 * asset rules. A packed npm tarball cannot carry `.gitignore`, so templates keep `gitignore` and
 * this live scaffold path is the one place that creates the real file. */
async function installAuthoringGitignore(target: string): Promise<void> {
  const file = path.join(target, ".gitignore");
  const existing = existsSync(file) ? await readFile(file, "utf8") : "";
  const present = new Set(existing.split(/\r?\n/u));
  const missing = AUTHORING_GITIGNORE_RULES.filter((entry) => !present.has(entry));
  if (missing.length === 0) return;
  const prefix = existing.length === 0 || existing.endsWith("\n") ? existing : `${existing}\n`;
  await writeFile(
    file,
    `${prefix}${prefix.length > 0 && !prefix.endsWith("\n\n") ? "\n" : ""}${missing.join("\n")}\n`,
  );
}

/** Fails closed: an instruction that names a recipe the package does not ship strands the agent
 * on a link that goes nowhere. The pages are read from the package's own bundle directory — the
 * exact directory its `files` list installs — because the project has no copy at scaffold time. */
async function assertReferenceBundle(target: string, templateRootDirectory: string): Promise<void> {
  const bundleDirectory = path.join(
    path.dirname(templateRootDirectory),
    "agent-docs",
    "references",
  );
  for (const file of [
    "AGENTS.md",
    "CLAUDE.md",
    ".agents/skills/threenative-visuals/SKILL.md",
    ".claude/skills/threenative-visuals/SKILL.md",
    ".agents/skills/threenative-assets/SKILL.md",
    ".claude/skills/threenative-assets/SKILL.md",
  ]) {
    const filePath = path.join(target, file);
    if (existsSync(filePath)) await assertReferenceTargets(file, filePath, bundleDirectory);
  }
}

async function assertReferenceTargets(
  from: string,
  filePath: string,
  bundleDirectory: string,
): Promise<void> {
  const content = await readFile(filePath, "utf8");
  for (const match of content.matchAll(REFERENCE_TOKEN_PATTERN)) {
    const referenced = match[1] ?? match[2];
    if (referenced === undefined) continue;
    if (!REFERENCE_FILE_NAME.test(referenced) || referenced.includes("/")) {
      throw new Error(
        `RED observed: referenced recipe missing: '${from}' names '${referenced}', which is not a shipped reference page.`,
      );
    }
    if (!existsSync(path.join(bundleDirectory, referenced))) {
      throw new Error(
        `RED observed: referenced recipe missing: '${from}' links '${REFERENCE_BUNDLE_PREFIX}${referenced}', which the package does not ship.`,
      );
    }
  }
}

async function applyPackageSources(
  target: string,
  packageSources: IScaffoldOptions["packageSources"],
): Promise<void> {
  const packagePath = path.join(target, "package.json");
  const packageJson = JSON.parse(await readFile(packagePath, "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
    packageManager?: string;
    pnpm?: { overrides?: Record<string, string> };
  };
  packageJson.packageManager = SUPPORTED_PACKAGE_MANAGER;
  if (packageSources === undefined) {
    await writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
    return;
  }
  const localSource = (source: string): string => {
    const filePath = source.startsWith("file:") ? source.slice("file:".length) : source;
    return `file:${path.resolve(filePath)}`;
  };
  for (const [name, source] of Object.entries(packageSources)) {
    if (source === undefined) continue;
    const resolvedSource = localSource(source);
    const isExistingDevDependency = packageJson.devDependencies?.[name] !== undefined;
    if (packageJson.optionalDependencies?.[name] !== undefined) {
      packageJson.optionalDependencies[name] = resolvedSource;
    } else if (
      isExistingDevDependency ||
      name === "@threenative/playtest" ||
      name === "create-threenative" ||
      name === "threenative-engine-mcp"
    ) {
      packageJson.devDependencies ??= {};
      packageJson.devDependencies[name] = resolvedSource;
    } else {
      packageJson.dependencies ??= {};
      packageJson.dependencies[name] = resolvedSource;
    }
    // Every local source also overrides transitive resolution: the packed CLI itself depends
    // on @threenative/assets, which no direct pin in this manifest reaches — and which is not
    // on the registry, so an install without the override 404s.
    packageJson.pnpm ??= {};
    packageJson.pnpm.overrides ??= {};
    packageJson.pnpm.overrides[name] = resolvedSource;
  }
  await writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
}

const FRAMEWORK_PATCH_DIRECTORY = "patches";

/** One dependency patch a scaffold may apply: the file in the game, and where its bytes live. */
interface IFrameworkPatch {
  /** The file inside the generated project's `patches/` directory. */
  readonly name: string;
  /** The patch in this repository, relative to its root. */
  readonly source: string;
}

/**
 * The dependency patches a scaffold applies, from `template-assets/patches/manifest.json`.
 *
 * One list, three readers: this function copies the ones a kit declares, the prepack step copies
 * the whole set into the tarball, and `__tests__/framework-patches.spec.ts` holds every kit's
 * `patchedDependencies` to it. It used to be spelled in all three places, so a three-version bump
 * needed each edited by hand.
 */
async function frameworkPatches(packageRoot: string): Promise<readonly IFrameworkPatch[]> {
  const manifest = JSON.parse(
    await readFile(
      path.join(packageRoot, "template-assets", FRAMEWORK_PATCH_DIRECTORY, "manifest.json"),
      "utf8",
    ),
  ) as { version?: unknown; patches?: unknown };
  if (manifest.version !== 1 || !Array.isArray(manifest.patches)) {
    throw new Error("TN_FRAMEWORK_PATCH_MANIFEST: expected version 1 with a patches array.");
  }
  return manifest.patches as readonly IFrameworkPatch[];
}

async function copyFrameworkPatches(target: string, templateRootDirectory: string): Promise<void> {
  // Copy exactly the dependency patches declared by this template. In particular, minimal
  // installs no Tailwind, so pnpm must not receive an unused Tailwind patch.
  const manifest = JSON.parse(await readFile(path.join(target, "package.json"), "utf8")) as {
    pnpm?: { patchedDependencies?: Record<string, string> };
  };
  const packageRoot = path.dirname(templateRoot());
  const supported = await frameworkPatches(packageRoot);
  const repositoryRoot = path.resolve(packageRoot, "..", "..");
  for (const relative of Object.values(manifest.pnpm?.patchedDependencies ?? {})) {
    const name = path.basename(relative);
    const patch = supported.find((candidate) => candidate.name === name);
    if (patch === undefined || relative !== `${FRAMEWORK_PATCH_DIRECTORY}/${name}`) {
      throw new Error(`TN_FRAMEWORK_PATCH_MISSING: unsupported template patch '${relative}'.`);
    }
    const candidates = [...new Set([path.dirname(templateRootDirectory), packageRoot])].map(
      (root) => path.join(root, "template-assets", FRAMEWORK_PATCH_DIRECTORY, name),
    );
    const canonical = path.resolve(repositoryRoot, patch.source);
    // A source checkout can have an ignored prepack copy from an earlier build. Packaged CLIs
    // omit src/, so they continue to use only the patch bytes delivered in their tarball.
    if (existsSync(path.join(packageRoot, "src", "index.ts"))) candidates.unshift(canonical);
    else candidates.push(canonical);
    const source = candidates.find((candidate) => existsSync(candidate));
    if (source === undefined) {
      throw new Error(
        `TN_FRAMEWORK_PATCH_MISSING: dependency patch '${name}' is absent from the CLI package.`,
      );
    }
    const destination = path.join(target, relative);
    await mkdir(path.dirname(destination), { recursive: true });
    await cp(source, destination);
  }
}

const NODE_MODULES_PREFIX = "./node_modules/";
// Every server launches through a shim inside `@threenative/core`, the one package a ThreeNative
// project always has as a direct dependency. Pointing straight at `threenative-asset-mcp` only
// works where the package manager hoists, so a project that installed the library without
// scaffolding — or one on pnpm whose lockfile nests differently — silently lost its asset tools.
//
// Derived from core's table rather than retyped beside it: a server added there must appear in a
// scaffolded project, and a hand-kept copy here would have let the scaffold pass while shipping
// a project that is missing it.
const REQUIRED_MCP_SERVERS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(MCP_SERVERS).map(([name, server]) => [name, serverEntryPath(server)]),
);

function mcpPackageName(entry: string): string {
  const segments = entry.slice(NODE_MODULES_PREFIX.length).split("/");
  return entry.startsWith(`${NODE_MODULES_PREFIX}@`)
    ? segments.slice(0, 2).join("/")
    : (segments[0] ?? "");
}

/** Writes the project-scoped MCP config of every supported agent host from the one server table in
 * `@threenative/core`, the same call its postinstall makes (PRD-826). The kits track none of these
 * files, so a kit can never hold a stale copy. A kit that does ship its own config keeps it:
 * "conflict" leaves a differing server alone and `assertMcpConfig` then judges the result. Only a
 * config the writer cannot read or write fails here, because the scaffold would ship without it. */
function writeHostMcpConfigs(target: string): void {
  for (const [host, outcome] of ensureHostMcpConfigs(target)) {
    if (outcome === "unreadable" || outcome === "unwritable") {
      throw new Error(`TN_MCP_HOST_CONFIG: the ${host} MCP config is '${outcome}'.`);
    }
  }
}

/** Fails closed on a host config that names a shim the installed core does not ship (PRD-829):
 * the agent would start none of its servers and report nothing. Only a project that has installed
 * its packages is judged; a scaffold writes the configs before `pnpm install` runs. */
function assertMcpShims(target: string): void {
  if (!existsSync(path.join(target, "node_modules"))) return;
  for (const [name, entry] of Object.entries(REQUIRED_MCP_SERVERS)) {
    if (existsSync(path.resolve(target, entry))) continue;
    throw new Error(
      `MCP server '${name}' launches '${entry}', which this project does not have. Run 'pnpm install', or install one release of both: ${ENGINE_PAIR_UPGRADE}`,
    );
  }
}

/** Fails closed: a project whose MCP config is missing, incomplete, or points at a package it
 * does not install would silently hand the user's agent none of its authoring tools. */
async function assertMcpConfig(target: string): Promise<void> {
  assertMcpShims(target);
  const configPath = path.join(target, ".mcp.json");
  const raw = await readFile(configPath, "utf8").catch(() => {
    throw new Error(`Scaffold produced no .mcp.json at '${configPath}'.`);
  });
  const { mcpServers } = JSON.parse(raw) as {
    mcpServers?: Record<
      string,
      { args?: string[]; command?: string; env?: Record<string, string> }
    >;
  };
  if (mcpServers === undefined || Object.keys(mcpServers).length === 0) {
    throw new Error(`'${configPath}' declares no mcpServers.`);
  }
  for (const name of Object.keys(REQUIRED_MCP_SERVERS)) {
    if (mcpServers[name] === undefined) {
      throw new Error(`'${configPath}' is missing required MCP server '${name}'.`);
    }
  }
  const manifest = JSON.parse(await readFile(path.join(target, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ]);
  for (const [name, server] of Object.entries(mcpServers)) {
    const entry = server.args?.[0];
    if (entry === undefined || !entry.startsWith(NODE_MODULES_PREFIX)) {
      throw new Error(
        `MCP server '${name}' must launch from '${NODE_MODULES_PREFIX}', not '${entry ?? "nothing"}'.`,
      );
    }
    const dependency = mcpPackageName(entry);
    if (!declared.has(dependency)) {
      throw new Error(
        `MCP server '${name}' launches '${dependency}', which this project does not depend on.`,
      );
    }
    // Without a download directory the server writes into ~/Downloads, so a downloaded asset
    // never reaches the game and the agent cannot tell. An absolute or escaping path is the
    // same bug with a different destination.
    for (const [key, value] of Object.entries(server.env ?? {})) {
      if (!key.endsWith("_DOWNLOAD_DIR")) continue;
      if (!value.startsWith("./") || value.includes("..")) {
        throw new Error(
          `MCP server '${name}' sets ${key}='${value}'; it must be a './' path inside the project.`,
        );
      }
    }
  }
  for (const [name, entry] of Object.entries(REQUIRED_MCP_SERVERS)) {
    if (mcpServers[name]?.args?.[0] !== entry) {
      throw new Error(
        `MCP server '${name}' must launch '${entry}', not '${mcpServers[name]?.args?.[0] ?? "nothing"}'.`,
      );
    }
  }
  const codexPath = path.join(target, ".codex", "config.toml");
  const codex = await readFile(codexPath, "utf8").catch(() => {
    throw new Error(`Scaffold produced no Codex MCP config at '${codexPath}'.`);
  });
  for (const [name, entry] of Object.entries(REQUIRED_MCP_SERVERS)) {
    if (!codex.includes(`[mcp_servers.${name}]`) || !codex.includes(`args = ["${entry}"]`)) {
      throw new Error(`'${codexPath}' does not wire required MCP server '${name}' to '${entry}'.`);
    }
  }
}

/** The game's record of the authoring layer the scaffold or `doctor --fix` wrote (PRD-829). */
const AUTHORING_STAMP = path.join(".threenative", "agent-files.json");
const KIT_TITLE = /\bthe ([a-z][a-z0-9-]*) kit\b/u;

interface IAuthoringStamp {
  readonly createThreenative?: string;
  readonly kit?: string;
  readonly files?: Readonly<Record<string, string>>;
}

export interface IAuthoringLayerStatus {
  /** The create-threenative version running this check, which is the one the game installed. */
  readonly installed: string;
  readonly kit?: string;
  /** Why the layer cannot be checked; set instead of `stale`'s meaning. */
  readonly problem?: string;
  /** Layer paths whose bytes differ from the installed package, and dropped files still present. */
  readonly stale: readonly string[];
  readonly stamped?: string;
}

export interface IAuthoringLayerFix {
  readonly deleted: readonly string[];
  readonly kept: readonly string[];
  readonly written: readonly string[];
}

const sha256 = (bytes: Buffer | string): string => createHash("sha256").update(bytes).digest("hex");

async function fileHash(file: string): Promise<string | undefined> {
  return readFile(file).then(sha256, () => undefined);
}

/** Path → sha256 of every regular file under `directory`; linked skill folders are not files. */
async function hashFiles(directory: string, relative = ""): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  for (const entry of await readdir(path.join(directory, relative), { withFileTypes: true })) {
    const next = path.posix.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(hashes, await hashFiles(directory, next));
    else if (entry.isFile()) hashes[next] = sha256(await readFile(path.join(directory, next)));
  }
  return hashes;
}

/**
 * The layer's files as the scaffold just wrote them into `target`, relative to it: the kit router
 * pair, every canonical `agent-files` path, and a skill directory `copyAgentFiles` had to copy
 * where the host refused a link (a link is not a file, a copy is). Sorted, so the stamp's JSON is
 * one byte sequence on every host.
 */
async function writtenAuthoringLayer(
  target: string,
  root: string,
): Promise<Record<string, string>> {
  const agentRoot = path.join(path.dirname(root), AGENT_FILES_DIRECTORY);
  const copies: string[] = [];
  const collect = async (directory: string, ...parts: readonly string[]): Promise<void> => {
    const entries = await readdir(path.join(directory, ...parts), { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      if (entry.isDirectory()) await collect(directory, ...parts, entry.name);
      else if (entry.isFile()) copies.push([...parts, entry.name].join("/"));
    }
  };
  await collect(agentRoot);
  await collect(target, ".claude", "skills");
  const files: Record<string, string> = {};
  const paths = ["AGENTS.md", "CLAUDE.md", ...copies].sort((left, right) =>
    left < right ? -1 : 1,
  );
  const hashes = await Promise.all(paths.map((file) => readFile(path.join(target, file))));
  for (const [index, file] of paths.entries()) files[file] = sha256(hashes[index] as Buffer);
  return files;
}

/**
 * Renders `kit`'s authoring layer for a game at `target` with the scaffold's own writers — the kit
 * router pair, then `copyAgentFiles`, then `renderTemplate` — and returns each path's hash.
 * `directory` receives the bytes when given; otherwise they go to a temporary folder.
 *
 * The scaffold itself hashes what it wrote (`writtenAuthoringLayer`): this render is for comparing
 * a game against the release it installs (`authoringLayerStatus`, `fixAuthoringLayer`).
 */
async function renderedAuthoringLayer(
  target: string,
  kit: string,
  root: string,
  directory?: string,
): Promise<Record<string, string>> {
  const into = directory ?? (await mkdtemp(path.join(tmpdir(), "threenative-authoring-")));
  try {
    for (const file of ["AGENTS.md", "CLAUDE.md"])
      await cp(path.join(root, kit, file), path.join(into, file));
    await copyAgentFiles(into, root);
    await renderTemplate(into, templateReplacements(target));
    return await hashFiles(into);
  } finally {
    if (directory === undefined) await rm(into, { force: true, recursive: true });
  }
}

function packageVersion(root: string): string {
  const manifest = JSON.parse(
    readFileSync(path.join(path.dirname(root), "package.json"), "utf8"),
  ) as { version?: unknown };
  if (typeof manifest.version !== "string")
    throw new Error("TN_AUTHORING_LAYER_VERSION: create-threenative has no version.");
  return manifest.version;
}

async function writeAuthoringStamp(
  target: string,
  kit: string,
  files: Readonly<Record<string, string>>,
  root: string,
): Promise<void> {
  const stamp: IAuthoringStamp = { createThreenative: packageVersion(root), kit, files };
  await mkdir(path.join(target, path.dirname(AUTHORING_STAMP)), { recursive: true });
  await writeFile(path.join(target, AUTHORING_STAMP), `${JSON.stringify(stamp, null, 2)}\n`);
}

async function readJsonRecord(file: string): Promise<Record<string, unknown> | undefined> {
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`TN_AUTHORING_LAYER_STAMP: '${file}' is not a JSON object.`);
  return value as Record<string, unknown>;
}

/** The game's kit: the stamp, else the `kit.json` older scaffolds copied, else the router title. */
async function gameKit(
  game: string,
  stamp: IAuthoringStamp | undefined,
  root: string,
): Promise<string | undefined> {
  const kits = discoverTemplateNames(root);
  const kitJson = (await readJsonRecord(path.join(game, "kit.json")))?.name;
  const title = (await readFile(path.join(game, "AGENTS.md"), "utf8").catch(() => ""))
    .split("\n", 1)[0]
    ?.trim();
  const titleKit =
    title === undefined ? undefined : (KIT_TITLE.exec(title)?.[1] ?? title.split(" ").at(-1));
  return [stamp?.kit, kitJson, titleKit].find(
    (name): name is string => typeof name === "string" && kits.includes(name),
  );
}

async function authoringContext(game: string, root: string) {
  const stamp = (await readJsonRecord(path.join(game, AUTHORING_STAMP))) as
    | IAuthoringStamp
    | undefined;
  return { kit: await gameKit(game, stamp, root), stamp };
}

/**
 * Refuses a game that installed create-threenative by hand (owner, 2026-12-24). `game.start()` asks
 * only for the config and the plugin, so such a game ran on web and had no UI page on native, no
 * agent instructions and no playtests. Core's postinstall refuses the same game one step earlier,
 * where the package manager runs install scripts. The engine checkout's examples are no kits.
 */
export async function assertScaffoldedGame(
  game: string,
  { installed = templateRoot().split(path.sep).includes("node_modules") } = {},
): Promise<void> {
  if (!installed) return;
  // The stamp dates from PRD-829. Older scaffolds carry `kit.json`, the skills or the router title.
  const evidence = [AUTHORING_STAMP, "kit.json", ".agents/skills/threenative-capabilities"];
  const has = (file: string): boolean => existsSync(path.join(game, file));
  if (evidence.some(has)) return;
  // A project derived from a kit carries no record, but it has the kit's two portable entries. A
  // hand-made page has neither: its game and its HUD live in src/main.ts and index.html.
  if (has("src/game.ts") && has("src/ui/main.tsx")) return;
  // "the platformer kit", not any title that ends in a genre: agents write "# Crystal platformer".
  const router = await readFile(path.join(game, "AGENTS.md"), "utf8").catch(() => "");
  const kit = KIT_TITLE.exec(router.split("\n", 1)[0] ?? "")?.[1];
  if (kit !== undefined && discoverTemplateNames(templateRoot()).includes(kit)) return;
  throw new Error(
    `TN_SCAFFOLD_REQUIRED: '${game}' was not made by create-threenative, so it lacks the wiring every kit has: the portable game entry (src/game.ts), the React UI page native builds load (src/ui/main.tsx), the agent instructions, the MCP servers and the playtests.\nRun \`npx -y create-threenative@latest my-game\`, then move this game's src/, public/ and assets/ into the new project. Add \`--template <name>\` or \`--genre <name>\` to pick a kit; \`--help\` lists them. Do not add the missing files by hand.\nIf create-threenative did make this game, restore its .threenative/agent-files.json from Git. For one HTML file with no npm install, use https://threenative.com/docs/zero-build/ instead.`,
  );
}

const NO_KIT =
  "no stamp, kit.json or kit router title names a kit; restore .threenative/agent-files.json from Git, or run `npx -y create-threenative@latest my-game` and move this game's src/, public/ and assets/ into it";

/** The one command that moves create-threenative and the engine packages to one release. */
const ENGINE_PAIR_UPGRADE = "pnpm up --latest create-threenative @threenative/*";

async function installedCoreVersion(game: string): Promise<string | undefined> {
  const manifest = await readFile(
    path.join(game, "node_modules", CORE_PACKAGE_NAME, "package.json"),
    "utf8",
  ).catch(() => undefined);
  if (manifest === undefined) return undefined;
  try {
    const version = (JSON.parse(manifest) as { version?: unknown }).version;
    return typeof version === "string" ? version : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fails closed before `--fix` writes anything when the installed core is older than the release this
 * create-threenative is built against (PRD-829). The layer it writes names core's MCP shims, and the
 * page boots the engine `@threenative/runtime-native` ships, so a stale pair hands the game an
 * authoring layer whose servers do not start and a page that throws `TN_ABI_6` at boot. A *newer*
 * core is the normal case: templates ship `>=`, so a fresh game resolves the newest engine.
 */
async function assertEnginePair(game: string): Promise<void> {
  const installed = await installedCoreVersion(game);
  if (pairsWithCore(installed)) return;
  const got = installed === undefined ? "no installed core" : `${CORE_PACKAGE_NAME}@${installed}`;
  throw new Error(
    `TN_AUTHORING_LAYER_PAIR: this create-threenative pairs with ${CORE_PACKAGE_NAME}@${CORE_PACKAGE_VERSION} or newer, and this game installs ${got}. Run '${ENGINE_PAIR_UPGRADE}' first, then 'pnpm exec threenative doctor --fix'.`,
  );
}

/** How far the game's authoring layer is from what the installed create-threenative renders. */
export async function authoringLayerStatus(
  game: string,
  root = templateRoot(),
): Promise<IAuthoringLayerStatus> {
  const installed = packageVersion(root);
  const { kit, stamp } = await authoringContext(game, root);
  const stamped = stamp?.createThreenative;
  const versions = { installed, ...(stamped === undefined ? {} : { stamped }) };
  if (kit === undefined) return { ...versions, problem: NO_KIT, stale: [] };
  const expected = await renderedAuthoringLayer(game, kit, root);
  const stale: string[] = [];
  for (const [file, hash] of Object.entries(expected))
    if ((await fileHash(path.join(game, file))) !== hash) stale.push(file);
  for (const file of Object.keys(stamp?.files ?? {}))
    if (!(file in expected) && existsSync(path.join(game, file))) stale.push(file);
  return { ...versions, kit, stale: stale.sort() };
}

/**
 * `threenative doctor --fix` (PRD-829): re-renders the authoring layer from the installed package with
 * the scaffold's writers. A file whose bytes still match the stamp is overwritten, an edited one is
 * kept unless `force`, and a file the package dropped is deleted only when unedited. Without a stamp,
 * every differing file counts as edited.
 */
export async function fixAuthoringLayer(
  game: string,
  options: { readonly force: boolean },
  root = templateRoot(),
): Promise<IAuthoringLayerFix> {
  // The layer it writes is what marks a scaffolded game, so a hand-wired one would pass after this.
  await assertScaffoldedGame(game, {
    installed: root.split(path.sep).includes("node_modules"),
  });
  // Before any write: a layer rendered for another release is a layer that does not run.
  await assertEnginePair(game);
  assertMcpShims(game);
  const { kit, stamp } = await authoringContext(game, root);
  if (kit === undefined) throw new Error(`TN_AUTHORING_LAYER_KIT: ${NO_KIT}.`);
  const stamped = stamp?.files ?? {};
  const rendered = await mkdtemp(path.join(tmpdir(), "threenative-authoring-"));
  const result = { deleted: [] as string[], kept: [] as string[], written: [] as string[] };
  try {
    const expected = await renderedAuthoringLayer(game, kit, root, rendered);
    for (const [file, hash] of Object.entries(expected).sort(([left], [right]) =>
      left < right ? -1 : 1,
    )) {
      const current = await fileHash(path.join(game, file));
      if (current === hash) continue;
      if (current !== undefined && current !== stamped[file] && !options.force) {
        result.kept.push(file);
        continue;
      }
      await mkdir(path.dirname(path.join(game, file)), { recursive: true });
      await cp(path.join(rendered, file), path.join(game, file));
      result.written.push(file);
    }
    for (const file of Object.keys(stamped).sort()) {
      if (file in expected) continue;
      const current = await fileHash(path.join(game, file));
      if (current === undefined) continue;
      if (current !== stamped[file] && !options.force) result.kept.push(file);
      else {
        await rm(path.join(game, file));
        result.deleted.push(file);
      }
    }
    await linkClaudeSkills(game);
    writeHostMcpConfigs(game);
    await assertMcpConfig(game);
    await installAuthoringGitignore(game);
    await assertReferenceBundle(game, root);
    // The stamp keeps the package's bytes, so a kept edit still reads as edited next time.
    await writeAuthoringStamp(game, kit, expected, root);
  } finally {
    await rm(rendered, { force: true, recursive: true });
  }
  return result;
}

async function runInstall(target: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn("pnpm", ["install"], { cwd: target, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pnpm install exited with code ${code ?? "unknown"}.`));
    });
  });
}

/** Removes what a failed scaffold wrote. A target the scaffold created goes whole. A target that
 * existed was empty when the scaffold began, so every entry in it now is the scaffold's own. */
async function discardScaffold(target: string, existedBefore: boolean): Promise<void> {
  if (!existedBefore) {
    await rm(target, { force: true, recursive: true });
    return;
  }
  for (const entry of await readdir(target)) {
    await rm(path.join(target, entry), { force: true, recursive: true });
  }
}

/** Every `*.playtest.json` under `playtests/` and `native-playtests/` except the survives proof. */
async function stripDemoPlaytests(target: string): Promise<void> {
  const keep = new Set(
    ["survives.playtest.json", "checkpoint-smoke.playtest.json"].map((name) =>
      path.join(target, "playtests", name),
    ),
  );
  const strip = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await strip(full);
        if ((await readdir(full)).length === 0) await rm(full, { recursive: true });
      } else if (entry.name.endsWith(".playtest.json") && !keep.has(full)) await rm(full);
    }
  };
  await strip(path.join(target, "playtests"));
  await strip(path.join(target, "native-playtests"));
  await rmdir(path.join(target, "native-playtests")).catch(() => undefined); // emptied above; gone if it never existed
  // A script that runs a stripped scenario would fail on a fresh game: drop it with the files.
  const manifestPath = path.join(target, "package.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
    scripts?: Record<string, string>;
  };
  const dangling = Object.keys(manifest.scripts ?? {}).filter((name) =>
    manifest.scripts?.[name]?.includes("native-playtests/"),
  );
  if (dangling.length === 0) return;
  for (const name of dangling) delete manifest.scripts?.[name];
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

export async function createProject(
  options: IScaffoldOptions,
  cwd = process.cwd(),
  root = templateRoot(),
): Promise<IScaffoldResult> {
  const manifests = discoverKitManifests(root);
  const template = options.template ?? DEFAULT_TEMPLATE;
  if (!manifests.some(({ name }) => name === template)) kitManifest(template, root);
  const target = path.resolve(cwd, options.target);
  const targetExists = await isEmpty(target).catch(() => false);
  if (!targetExists) {
    throw new Error(`Target '${target}' already exists and is not empty.`);
  }

  const existedBefore = existsSync(target);
  await mkdir(target, { recursive: true });
  const installed = options.install ?? true;
  try {
    const source = path.join(root, template);
    await cp(source, target, { recursive: true, errorOnExist: true });
    // `kit.json` is lookup data for `--genre` and `engine_search_capabilities`, which read the
    // packaged templates. Nothing in a generated game reads it (PRD-826).
    await rm(path.join(target, "kit.json"), { force: true });
    if (options.minimal === true) await stripDemoPlaytests(target);
    if (["starter", "collectathon", "adventure", "kart"].includes(template))
      for (const relative of ADDED_RENDER_SOURCES)
        await cp(canonicalRenderSourcePath(relative, root), path.join(target, relative));
    await copyTemplateIcon(target, root);
    await copySharedAssets(target, root);
    await copyQualityConfig(target, root);
    // pnpm pack strips `.gitignore` from published tarballs, so the template carries the asset
    // pipeline's ignore rules under a dotless name and the scaffold installs the real one.
    if (existsSync(path.join(target, "gitignore"))) {
      await rename(path.join(target, "gitignore"), path.join(target, ".gitignore"));
    }
    await installAuthoringGitignore(target);
    const replacements = templateReplacements(target);
    await stampTemplateLoading(target, source, root);
    await copyAgentFiles(target, root);
    await renderTemplate(target, replacements);
    await copyFrameworkPatches(target, root);
    await applyPackageSources(target, options.packageSources);
    writeHostMcpConfigs(target);
    await assertMcpConfig(target);
    await assertReferenceBundle(target, root);
    await writeAuthoringStamp(target, template, await writtenAuthoringLayer(target, root), root);
    if (installed) await runInstall(target);
  } catch (error) {
    await discardScaffold(target, existedBefore);
    throw error;
  }
  return { installed, target, template };
}

const PACKAGE_SOURCE_FLAG = /^--([a-z0-9-]+)-package$/u;
const SCOPED_PACKAGE_FLAG_PREFIX = "threenative-";

/** The inverse of `scripts/workspace-packages.ts`'s `workspacePackageSourceFlag`; exported so
 * the pair is gated rather than trusted. */
export function packageNameFromFlag(flag: string): string | undefined {
  const match = flag.match(PACKAGE_SOURCE_FLAG);
  if (match === null) return undefined;
  const suffix = match[1];
  if (suffix === undefined) return undefined;
  // Legacy aliases are retained for the two existing unscoped workspace packages. Scoped package
  // flags use the namespaced spelling generated from the actual package name, so a scoped package
  // can never overwrite one of those unscoped aliases.
  if (suffix.startsWith(SCOPED_PACKAGE_FLAG_PREFIX)) {
    const scopedSuffix = suffix.slice(SCOPED_PACKAGE_FLAG_PREFIX.length);
    return scopedSuffix.length === 0 ? undefined : `@threenative/${scopedSuffix}`;
  }
  if (suffix === "runtime") return undefined;
  const unscoped = UNSCOPED_PACKAGE_FLAG_ALIASES[suffix];
  if (unscoped !== undefined) return unscoped;
  return `@threenative/${suffix}`;
}

const BOOLEAN_FLAGS = new Set([
  "--no-install",
  "--minimal",
  "--strip-demo-playtests",
  "--help",
  "-h",
]);
const VALUE_FLAGS = new Set<string>([
  "--template",
  "--genre",
  "--runtime-package",
  ...Object.values(PACKAGE_SOURCE_FLAGS),
]);
const SCAFFOLD_USAGE = "Usage: pnpm create threenative my-game";

export function parseArgs(argv: readonly string[]): IScaffoldOptions {
  // A real token walk, not a positional guess: flags may precede the target, and every option
  // must be either known or a named failure — a silently ignored flag is how `--tempalte`
  // scaffolds the wrong template without a word of warning.
  const values = new Map<string, string>();
  const booleans = new Set<string>();
  const targets: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? "";
    if (!token.startsWith("-")) {
      targets.push(token);
      continue;
    }
    const equals = token.indexOf("=");
    const name = equals === -1 ? token : token.slice(0, equals);
    const inlineValue = equals === -1 ? undefined : token.slice(equals + 1);
    if (BOOLEAN_FLAGS.has(name)) {
      if (inlineValue !== undefined)
        throw new Error(`Option '${name}' takes no value. ${SCAFFOLD_USAGE}`);
      booleans.add(name);
      continue;
    }
    if (!VALUE_FLAGS.has(name) && !PACKAGE_SOURCE_FLAG.test(name))
      throw new Error(`Unknown option '${name}'. ${SCAFFOLD_USAGE}`);
    const next = argv[index + 1];
    const value = inlineValue ?? next;
    if (value === undefined || value.length === 0 || value.startsWith("-"))
      throw new Error(`Option '${name}' requires a value. ${SCAFFOLD_USAGE}`);
    values.set(name, value);
    if (inlineValue === undefined) index += 1;
  }
  const target = targets[0];
  if (target === undefined) throw new Error(`Missing target directory. ${SCAFFOLD_USAGE}`);
  if (targets.length > 1)
    throw new Error(`Unexpected extra argument '${targets.at(1)}'. ${SCAFFOLD_USAGE}`);
  const template = values.get("--template") as ScaffoldTemplate | undefined;
  if (template !== undefined) kitManifest(template);
  const genre = values.get("--genre");
  if (template !== undefined && genre !== undefined)
    throw new Error(`Options '--template' and '--genre' cannot be combined. ${SCAFFOLD_USAGE}`);
  const resolvedTemplate = genre === undefined ? template : templateForGenre(genre);
  const packageSources: Record<string, string> = {};
  const knownPackageFlags = new Set<string>(Object.values(PACKAGE_SOURCE_FLAGS));
  for (const [name, flag] of Object.entries(PACKAGE_SOURCE_FLAGS)) {
    const source = values.get(flag);
    if (source !== undefined) packageSources[name] = source;
  }
  for (const [flag, source] of values) {
    if (knownPackageFlags.has(flag)) continue;
    const name = packageNameFromFlag(flag);
    if (name !== undefined) packageSources[name] = source;
  }
  const shortRuntimeSource = values.get("--runtime-package");
  if (shortRuntimeSource !== undefined) {
    packageSources["@threenative/runtime-native"] = shortRuntimeSource;
  }
  return {
    install: !booleans.has("--no-install"),
    ...(booleans.has("--minimal") || booleans.has("--strip-demo-playtests")
      ? { minimal: true }
      : {}),
    target,
    ...(Object.keys(packageSources).length === 0 ? {} : { packageSources }),
    ...(resolvedTemplate === undefined ? {} : { template: resolvedTemplate }),
    ...(genre === undefined ? {} : { genre }),
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === "inspect") {
    if (argv.includes("--help") || argv.includes("-h")) {
      process.stdout.write(inspectHelp());
      return;
    }
    await inspectCommand(argv.slice(1));
    return;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(cliHelp());
    return;
  }
  const options = parseArgs(argv);
  const result = await createProject(options);
  process.stdout.write(`Created ${result.template} project at ${result.target}\n`);
  process.stdout.write(scaffoldCompletionMessage(discoverKitManifests()));
  if (options.genre !== undefined && result.installed)
    process.stdout.write(referenceDigest(result.target, options.genre));
  process.stdout.write(
    scaffoldNextSteps(result.target, result.installed, projectMcpServers(result.target)),
  );
}

// `realpathSync`, not `path.resolve`. A package manager installs a `bin` as a symlink, so the
// installed CLI runs as `node_modules/.bin/create-threenative` while `import.meta.url` is the
// real `dist/index.js`. `path.resolve` normalises a path but does not follow symlinks, so the
// two never matched, this guard was false, and the published CLI exited 0 having done nothing —
// no project, no error, no output. It worked in this workspace only because the tests invoke
// `dist/index.js` directly.
//
// `packages/playtest/src/runner/cli.ts:180` carries the same fix for the same reason; its
// regression test is `__tests__/cli-bin.spec.ts`.
const entryPath = process.argv[1];
if (
  entryPath !== undefined &&
  existsSync(entryPath) &&
  realpathSync(path.resolve(entryPath)) === realpathSync(fileURLToPath(import.meta.url))
) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
