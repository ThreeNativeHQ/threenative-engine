import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MCP_PACKAGES, MCP_SERVERS } from "../../packages/core/mcp/servers.mjs";
import { graphViolations } from "../../packages/core/scripts/build-zero-build.mjs";
import { guideExample } from "../zero-build-gate.mjs";

/**
 * The no-build guide and the agent guide hold copyable pins: an import map and `npx` commands. A
 * reader pastes them as they are, so each pin must equal what the engine builds and launches. The
 * release scripts rewrite the cohort pins (`syncSourceVersions`, `bumpExternalPins`); this spec
 * fails when a pin or an import-map entry drifts from the source it copies.
 */
const REPO = path.resolve(import.meta.dirname, "../..");
const read = (file: string) => readFileSync(path.join(REPO, file), "utf8");
const json = <T>(file: string) => JSON.parse(read(file)) as T;

const noBuild = read("docs/guides/no-build.md");
const agents = read("docs/guides/agents.md");
const coreVersion = json<{ version: string }>("packages/core/package.json").version;
const artifact = json<{
  name: string;
  version: string;
  files: string[];
  exports: Record<string, string>;
  jsdelivr: string;
  unpkg: string;
}>("packages/threenative/package.json");
const artifactUrl = `https://cdn.jsdelivr.net/npm/threenative@${artifact.version}/dist/threenative.mjs`;

function catalogVersion(name: string): string {
  const line = new RegExp(`^ {2}"?${name.replaceAll(".", "\\.")}"?: (\\S+)$`, "mu").exec(
    read("pnpm-workspace.yaml"),
  );
  if (line?.[1] === undefined) throw new Error(`${name} is not in the pnpm catalog`);
  return line[1];
}

function importMap(): Record<string, string> {
  const html = /```html\n([\s\S]*?)\n```/u.exec(noBuild)?.[1];
  const map = html && /<script type="importmap">([\s\S]*?)<\/script>/u.exec(html)?.[1];
  if (!map) throw new Error("no-build.md has no import map");
  return (JSON.parse(map) as { imports: Record<string, string> }).imports;
}

/** Bare specifiers that the main entry loads at runtime, from `src/index.ts` through every relative import. */
function runtimeSpecifiers(): Set<string> {
  const specifiers = new Set<string>();
  const seen = new Set<string>();
  const statement =
    /\b(import|export)\s+(type\s+)?(?:[^;'"]*?\s+from\s+)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gu;
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(statement)) {
      if (match[2] !== undefined) continue;
      const specifier = match[3] ?? match[4] ?? "";
      if (!specifier.startsWith(".")) {
        specifiers.add(specifier);
        continue;
      }
      const base = path.resolve(path.dirname(file), specifier).replace(/\.js$/u, "");
      const next = [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(existsSync);
      if (next !== undefined) visit(next);
    }
  };
  visit(path.join(REPO, "packages/core/src/index.ts"));
  return specifiers;
}

const mapped = (map: Record<string, string>, specifier: string) =>
  specifier in map ||
  Object.keys(map).some((key) => key.endsWith("/") && specifier.startsWith(key));

describe("the no-build import map", () => {
  const map = importMap();

  it("resolves every package the main entry imports at runtime", () => {
    const missing = [...runtimeSpecifiers()].filter(
      (specifier) => !specifier.startsWith("node:") && !mapped(map, specifier),
    );
    expect(missing).toEqual([]);
  });

  it("carries no entry the main entry does not load", () => {
    const used = runtimeSpecifiers();
    const unused = Object.keys(map).filter(
      (key) =>
        key !== "@threenative/core" &&
        ![...used].some((specifier) =>
          key.endsWith("/") ? specifier.startsWith(key) : specifier === key,
        ),
    );
    expect(unused).toEqual([]);
  });

  it("pins the versions the engine is built with", () => {
    const pins: Record<string, string> = {
      "@threenative/core": coreVersion,
      three: catalogVersion("three"),
      "three-mesh-bvh": catalogVersion("three-mesh-bvh"),
      zustand: catalogVersion("zustand"),
    };
    for (const [key, url] of Object.entries(map)) {
      const name = Object.keys(pins).find((pin) => key === pin || key.startsWith(`${pin}/`));
      expect(name, key).toBeDefined();
      expect(url, key).toMatch(
        new RegExp(`^https://cdn\\.jsdelivr\\.net/npm/${name}@${pins[name ?? ""]}/`, "u"),
      );
    }
    expect(noBuild).toContain(`\`@threenative/core\` ${coreVersion}`);
    expect(noBuild).toContain(`\`three@${pins.three}\``);
  });
});

describe("the agent guide", () => {
  it("starts every MCP server at the version the engine pins", () => {
    const launches = [
      ...agents.matchAll(/npx -y (?:-p )?((?:@[\w-]+\/)?[\w-]+)@(\d[\w.-]*)/gu),
    ].map(([, name, version]) => ({ name, version }));
    const pinned = new Map(Object.values(MCP_PACKAGES).map((entry) => [entry.name, entry.version]));
    expect(launches.length).toBeGreaterThan(0);
    for (const { name, version } of launches)
      expect(`${name}@${version}`).toBe(`${name}@${pinned.get(name ?? "")}`);
    for (const entry of Object.values(MCP_PACKAGES))
      expect(agents, entry.name).toContain(`${entry.name}@${entry.version}`);
    for (const server of Object.keys(MCP_SERVERS))
      expect(agents, server).toContain(`| \`${server}\` |`);
  });

  it("passes the DevTools server the flags the engine launches it with", () => {
    const devtools = MCP_PACKAGES.devtools;
    const flags = devtools?.args ?? [];
    expect(flags.length).toBeGreaterThan(0);
    expect(agents).toContain(`npx -y chrome-devtools-mcp@${devtools?.version} ${flags.join(" ")}`);
  });

  it("links the manifest and the server table of the current engine version", () => {
    for (const url of agents.match(
      /https:\/\/cdn\.jsdelivr\.net\/npm\/@threenative\/core@[^/]+\/[\w/.-]+/gu,
    ) ?? []) {
      expect(url).toContain(`@threenative/core@${coreVersion}/`);
      const file = url.split(`@${coreVersion}/`)[1] ?? "";
      expect(
        json<{ files: string[] }>("packages/core/package.json").files.some((entry) =>
          file.startsWith(entry),
        ),
        file,
      ).toBe(true);
    }
  });

  it("names only engine tools the server serves", () => {
    const { tools } = json<{ tools: string[] }>(
      "packages/create-threenative/engine-mcp-tools.json",
    );
    for (const [tool] of agents.matchAll(/(?<![\w-])engine_[a-z]+(?:_[a-z]+)*/gu))
      expect(tools, tool).toContain(tool);
  });

  it("lists built-ins the capability search returns, each with an example", () => {
    const { entries } = json<{
      entries: { symbol: string; importPath: string; example?: string }[];
    }>("packages/core/capabilities.json");
    const table = agents.split("## Reuse the built-ins")[1]?.split("\n## ")[0] ?? "";
    const rows = [...table.matchAll(/^\| [^|]+ \| `(\w+)`[^|]* \| `([^`]+)` \|$/gmu)];
    expect(rows.length).toBeGreaterThan(5);
    for (const [, symbol, importPath] of rows) {
      const entry = entries.find(
        (candidate) => candidate.symbol === symbol && candidate.importPath === importPath,
      );
      expect(entry, `${symbol} from ${importPath}`).toBeDefined();
      expect(entry?.example, symbol).toBeTruthy();
    }
  });
});

describe("the Zero Build guide", () => {
  it("imports one pinned artifact that npm ships, with nothing else to resolve", () => {
    const html = guideExample();
    // The one import is `import(url)`, so the page can say when the module did not load.
    const urls = [...html.matchAll(/https?:\/\/[^"\s`]+/gu)].map(([url]) => url);
    expect(urls).toEqual([artifactUrl]);
    expect(html).not.toMatch(/\bfrom "/u);
    expect(html.match(/\bimport\(/gu)).toEqual(["import("]);
    expect(html).not.toContain("importmap");
    expect(read("docs/guides/zero-build.md")).toContain(`\`threenative\` ${artifact.version}.`);
  });

  // The artifact is its own npm package so core, every scaffold's download, stays lean. It is the
  // core release it bundles, so the two versions are one number.
  it("ships from the threenative package, in lockstep with core, at the URL the docs pin", () => {
    expect(artifact.name).toBe("threenative");
    expect(artifact.version).toBe(coreVersion);
    expect(artifact.files).toEqual(
      expect.arrayContaining(["dist/threenative.mjs", "dist/manifest.json"]),
    );
    expect(artifact.exports["."]).toBe("./dist/threenative.mjs");
    expect([artifact.jsdelivr, artifact.unpkg]).toEqual([
      "./dist/threenative.mjs",
      "./dist/threenative.mjs",
    ]);
    const core = json<{ files: string[]; scripts: { build: string } }>(
      "packages/core/package.json",
    );
    expect(core.scripts.build).not.toContain("build-zero-build");
    for (const doc of ["docs/guides/agents.md", "packages/threenative/README.md"]) {
      const pinned = [
        ...read(doc).matchAll(/https:\/\/cdn\.jsdelivr\.net\/npm\/threenative@[^\s"`)]+/gu),
      ];
      expect(
        pinned.map(([url]) => url),
        doc,
      ).toEqual([artifactUrl]);
    }
    expect(agents).not.toMatch(/dist\/zero-build/u);
  });

  // The npm page is what an agent reads first: it names the one boot call and the discovery files.
  it("gives the npm README the exact import, the boot call and the engine search", () => {
    const readme = read("packages/threenative/README.md");
    expect(readme).toContain("const { THREE, defineGame, Scene, onLaunchFailure } = await import(");
    expect(readme).toContain("await game.start();");
    expect(readme).toContain(
      "`defineGame({ container, scenes, start }).start()` is the only boot call",
    );
    expect(readme).toContain(
      `https://cdn.jsdelivr.net/npm/@threenative/core@${coreVersion}/capabilities.json`,
    );
    expect(readme).toContain("engine_search_capabilities");
    expect(readme).toContain("not a\n  hosted endpoint");
    expect(readme).toContain("https://threenative.com/llms.txt");
    expect(readme).toContain("https://threenative.com/docs/zero-build/");
    expect(readme).not.toMatch(/\bfrom "|importmap/u);
  });

  it("keeps Node-only packages and a second Three.js out of the browser graph", () => {
    const clean = {
      "dist/index.js": {},
      "../../node_modules/three/build/three.core.js": {},
      "../../node_modules/three/build/three.webgpu.js": {},
    };
    expect(graphViolations(clean)).toEqual([]);
    expect(graphViolations({ ...clean, "node:fs": {} })[0]).toMatch(/^TN_ZERO_BUILD_NODE_INPUT/u);
    // Every Node builtin, not a short list: http, stream/web and zlib are as Node-only as fs.
    for (const builtin of ["http", "stream/web", "zlib", "worker_threads"])
      expect(graphViolations({ ...clean, [builtin]: {} }), builtin).toHaveLength(1);
    expect(
      graphViolations({ ...clean, "../../node_modules/chrome-devtools-mcp/build/index.js": {} }),
    ).toHaveLength(1);
    expect(
      graphViolations({
        ...clean,
        "../../node_modules/.pnpm/x/node_modules/three/build/three.core.js": {},
      })[0],
    ).toMatch(/^TN_ZERO_BUILD_THREE_COPIES/u);
    expect(graphViolations({ ...clean, "../../node_modules/three/src/Three.js": {} })).toHaveLength(
      1,
    );
  });
});
