import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { searchCapabilities } from "../../packages/engine-mcp/src/index.js";
import { TOOLING_MANIFEST_ENTRIES } from "../tooling-capabilities.js";

/**
 * Config options and CLI commands are not exports, so the export census cannot see a missing one.
 * `renderer.resolutionScale` and `playtest trace` shipped for months with no row, and an agent that
 * searched "adaptive resolution scaling" was sent to an unrelated class. A new option or command
 * needs a manifest row, or a line here that says why an agent does not need one.
 */
const MANIFEST = "packages/core/capabilities.json";
const entries = (
  JSON.parse(readFileSync(MANIFEST, "utf8")) as {
    entries: readonly { importPath: string; package: string; source?: string; symbol: string }[];
  }
).entries;
const symbols = new Set(entries.map(({ symbol }) => symbol));

const NO_ROW: Readonly<Record<string, string>> = {
  "renderer.android": "The Android half of each option is named in that option's own row.",
  "renderer.preferWebGPU": "Named in the signature of renderer.webglFallback.",
};

describe("performance surface discovery", () => {
  it("should give every renderer config option a manifest row", () => {
    const config = readFileSync("packages/create-threenative/src/config.ts", "utf8");
    const keys = /assertKeys\(renderer, "renderer", \[([^\]]+)\]/u.exec(config)?.[1];
    const options = [...(keys ?? "").matchAll(/"(\w+)"/gu)].map((match) => `renderer.${match[1]}`);
    expect(options.length).toBeGreaterThan(5);
    expect(options.filter((name) => !symbols.has(name) && NO_ROW[name] === undefined)).toEqual([]);
  });

  it("should give every playtest command a manifest row", () => {
    const cli = readFileSync("packages/playtest/src/runner/config.ts", "utf8");
    const help = cli.slice(cli.indexOf("Commands:"));
    const commands = [
      ...help.slice(0, help.indexOf('"Options:"')).matchAll(/^ +" {2}([a-z][a-z-]+)\s/gmu),
    ]
      .map((match) => match[1] as string)
      // `initStandalonePlaytest` answers for `init`.
      .filter((command) => command !== "init");
    expect(commands).toContain("trace");
    expect(commands.filter((name) => !symbols.has(`threenative-playtest ${name}`))).toEqual([]);
  });

  it("should point agents only at guides that exist", () => {
    const guides = JSON.stringify(TOOLING_MANIFEST_ENTRIES).match(
      /node_modules\/create-threenative\/agent-docs\/[\w/-]+\.md/gu,
    );
    expect(guides?.length).toBeGreaterThan(0);
    for (const guide of guides ?? [])
      expect(existsSync(guide.replace("node_modules/", "packages/")), guide).toBe(true);
  });

  it("should name the shipped source of every core export, and only files that exist", () => {
    const core = entries.filter(
      (entry) => entry.package === "@threenative/core" && entry.importPath.startsWith("@"),
    );
    expect(core.filter(({ source }) => source === undefined)).toEqual([]);
    const missing = entries.filter(
      ({ source }) =>
        source !== undefined &&
        !existsSync(source.replace("node_modules/@threenative/", "packages/")),
    );
    expect(missing).toEqual([]);
    expect(searchCapabilities("FrameBudget", MANIFEST).results[0]?.source).toBe(
      "node_modules/@threenative/core/src/frame-budget.ts",
    );
  });
});
