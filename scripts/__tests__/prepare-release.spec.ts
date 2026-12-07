import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test-support/temp-dir.js";
import type { RegistryLookup } from "../check-publish-state.js";
import {
  assertOneZeroGatesClosed,
  nextPatch,
  selectReleaseVersions,
  syncPeerRanges,
  syncSourceVersions,
} from "../prepare-release.js";

describe("release preparation", () => {
  it("increments only the patch component", () => {
    expect(nextPatch("0.3.0")).toBe("0.3.1");
    expect(nextPatch("1.2.9")).toBe("1.2.10");
  });

  it("keeps an entirely absent cohort idempotent", () => {
    const packages = [
      { name: "@threenative/core", version: "0.3.1" },
      { name: "create-threenative", version: "0.2.4" },
    ];
    const selected = selectReleaseVersions(packages, () => ({ state: "absent" }));

    expect([...selected.values()]).toEqual([
      { current: "0.3.1", next: "0.3.1", published: false },
      { current: "0.2.4", next: "0.2.4", published: false },
    ]);
  });

  it("bumps an absent cohort when told to, because a runtime tag can hold a release npm cannot see", () => {
    const selected = selectReleaseVersions(
      [{ name: "@threenative/core", version: "0.3.7" }],
      () => ({ state: "absent" }),
      true,
    );
    expect([...selected.values()]).toEqual([{ current: "0.3.7", next: "0.3.8", published: false }]);
  });

  it("bumps the entire cohort and skips occupied patch versions", () => {
    const packages = [
      { name: "@threenative/core", version: "0.3.0" },
      { name: "@threenative/ui", version: "0.3.0" },
    ];
    const occupied = new Set([
      "@threenative/core@0.3.0",
      "@threenative/core@0.3.1",
      "@threenative/ui@0.3.0",
    ]);
    const lookup: RegistryLookup = (name, version) => ({
      state: occupied.has(`${name}@${version}`) ? "present" : "absent",
    });
    const selected = selectReleaseVersions(packages, lookup);

    expect([...selected.values()]).toEqual([
      { current: "0.3.0", next: "0.3.2", published: true },
      { current: "0.3.0", next: "0.3.1", published: true },
    ]);
  });

  it("fails closed when npm cannot answer", () => {
    expect(() =>
      selectReleaseVersions([{ name: "@threenative/core", version: "0.3.0" }], () => ({
        state: "unreachable",
      })),
    ).toThrow(/TN_RELEASE_REGISTRY_UNREACHABLE/u);
  });

  it("writes the core bump into the checked-in replay assertion", async () => {
    const repo = await makeTempDir("threenative-replay-pin-");
    const replay = "examples/abyss-framework/playtests/replay.playtest.json";
    const sourceRoot = path.resolve(import.meta.dirname, "../..");
    const copied = [
      "packages/core/src/index.ts",
      "packages/create-threenative/src/doctor.ts",
      "packages/create-threenative/src/mcp-servers.ts",
      "packages/engine-mcp/src/index.ts",
      "packages/engine-mcp/__tests__/server.spec.ts",
      "packages/core/mcp/servers.mjs",
      "packages/create-threenative/engine-mcp-tools.json",
      "packages/terrain/src/core/io.ts",
      "docs/guides/no-build.md",
      "docs/guides/zero-build.md",
      "docs/guides/agents.md",
      "packages/threenative/README.md",
      replay,
    ];
    for (const relative of copied) {
      const target = path.join(repo, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(sourceRoot, relative), target);
    }
    // A different artifact version proves that its pins follow the threenative package, not core.
    const versions = new Map([
      ["@threenative/core", "9.9.9"],
      ["@threenative/terrain", "9.9.9"],
      ["threenative", "9.9.8"],
      ["threenative-engine-mcp", "9.9.9"],
    ]);

    syncSourceVersions(repo, versions);

    const scenario = JSON.parse(fs.readFileSync(path.join(repo, replay), "utf8")) as {
      assert: { movement?: unknown; world: { runtime: { core: string } } };
    };
    expect(scenario.assert.world.runtime.core).toBe("9.9.9");
    expect(scenario.assert.movement).toBeDefined();
    // The copyable import map and no-install commands move with the cohort.
    const noBuild = fs.readFileSync(path.join(repo, "docs/guides/no-build.md"), "utf8");
    const agents = fs.readFileSync(path.join(repo, "docs/guides/agents.md"), "utf8");
    expect(noBuild).toContain("@threenative/core@9.9.9/dist/index.js");
    expect(noBuild).toContain("`@threenative/core` 9.9.9");
    expect(noBuild).not.toMatch(/@threenative\/core(?:@|` )(?!9\.9\.9)\d/u);
    const zeroBuild = fs.readFileSync(path.join(repo, "docs/guides/zero-build.md"), "utf8");
    expect(zeroBuild).toContain("npm/threenative@9.9.8/dist/threenative.mjs");
    // The prose pin keeps the full stop that ends its sentence.
    expect(zeroBuild).toContain("`threenative` 9.9.8. A pinned URL");
    expect(zeroBuild).not.toMatch(/threenative(?:@|` )(?!9\.9\.8)\d/u);
    expect(agents).toContain("npm/threenative@9.9.8/dist/threenative.mjs");
    const readme = fs.readFileSync(path.join(repo, "packages/threenative/README.md"), "utf8");
    expect(readme).toContain("npm/threenative@9.9.8/dist/threenative.mjs");
    expect(readme).toContain("@threenative/core@9.9.9/capabilities.json");
    expect(readme).toContain("`@threenative/core` 9.9.9");
    expect(readme).not.toMatch(/threenative@(?!9\.9\.8)\d/u);
    expect(agents).toContain("@threenative/core@9.9.9/capabilities.json");
    expect(agents).toContain("npx -y threenative-engine-mcp@9.9.9");
    expect(agents).toContain("@threenative/terrain@9.9.9 terrain");
  });

  // PRD-827 AC-2: the animation server had three numbers (servers.mjs 0.1.3, package 0.1.8,
  // serverInfo 0.1.3). The checked-in pins equal the package, and a bump moves every pin.
  it("keeps one animation server version and moves it with a bump", async () => {
    const sourceRoot = path.resolve(import.meta.dirname, "../..");
    const pins = [
      ["packages/core/mcp/servers.mjs", /name: "threenative-animation-mcp", version: "([^"]+)"/u],
      ["packages/animation-mcp/src/index.ts", /name: "threenative-animation", version: "([^"]+)"/u],
    ] as const;
    const read = (root: string) =>
      pins.map(
        ([file, pattern]) => fs.readFileSync(path.join(root, file), "utf8").match(pattern)?.[1],
      );
    const { version } = JSON.parse(
      fs.readFileSync(path.join(sourceRoot, "packages/animation-mcp/package.json"), "utf8"),
    ) as { version: string };
    expect(read(sourceRoot)).toEqual([version, version]);

    const repo = await makeTempDir("threenative-animation-pin-");
    const copied = [
      "packages/core/src/index.ts",
      "packages/create-threenative/src/doctor.ts",
      "packages/create-threenative/src/mcp-servers.ts",
      "packages/engine-mcp/src/index.ts",
      "packages/engine-mcp/__tests__/server.spec.ts",
      "packages/core/mcp/servers.mjs",
      "packages/create-threenative/engine-mcp-tools.json",
      "packages/terrain/src/core/io.ts",
      "packages/animation-mcp/src/index.ts",
      "docs/guides/no-build.md",
      "docs/guides/zero-build.md",
      "docs/guides/agents.md",
      "packages/threenative/README.md",
      "examples/abyss-framework/playtests/replay.playtest.json",
    ];
    for (const relative of copied) {
      const target = path.join(repo, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(sourceRoot, relative), target);
    }
    syncSourceVersions(
      repo,
      new Map([
        ["@threenative/core", "9.9.9"],
        ["@threenative/terrain", "9.9.9"],
        ["threenative", "9.9.9"],
        ["threenative-engine-mcp", "9.9.9"],
        ["threenative-animation-mcp", "7.7.7"],
      ]),
    );
    expect(read(repo)).toEqual(["7.7.7", "7.7.7"]);
    expect(fs.readFileSync(path.join(repo, "docs/guides/agents.md"), "utf8")).toContain(
      "npx -y threenative-animation-mcp@7.7.7",
    );
  });
});

/**
 * PRD-446: 1.0.0 is the version that promises a game on N keeps working on N+1, so the cohort may not
 * claim it while the proof of that promise is open. The refusal is measured against the real PRD.
 */
describe("the 1.0.0 refusal", () => {
  const gate = "docs/PRDs/done/PRD-446-stable-api-and-upgrade-contract.md";

  it("accepts the real gate now that its last box is ticked, and still refuses one reopened", async () => {
    // The shipped gate is the archived PRD-446. Its proof landed, so a 1.0.0 cohort may proceed…
    expect(() => assertOneZeroGatesClosed()).not.toThrow();
    // …and the refusal is still measured against that real file: one box reopened is refused by
    // name, so the wiring cannot quietly point at a PRD that retired the promise.
    const root = await makeTempDir("threenative-gates-open-");
    const source = path.join(root, gate);
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(
      source,
      fs
        .readFileSync(path.resolve(import.meta.dirname, "../..", gate), "utf8")
        .replace(/^- \[x\]/gmu, "- [ ]"),
    );
    expect(() => assertOneZeroGatesClosed(root, [gate])).toThrow(
      new RegExp(`TN_RELEASE_1_0_0_GATES_OPEN[\\s\\S]*${gate.replaceAll(".", "\\.")}`, "u"),
    );
  });

  it("accepts the same PRD once every phase and acceptance box is ticked", async () => {
    const root = await makeTempDir("threenative-gates-closed-");
    const source = path.join(root, gate);
    fs.mkdirSync(path.dirname(source), { recursive: true });
    const markdown = fs
      .readFileSync(path.resolve(import.meta.dirname, "../..", gate), "utf8")
      .replace(/^- \[ \]/gmu, "- [x]");
    fs.writeFileSync(source, markdown);
    expect(() => assertOneZeroGatesClosed(root, [gate])).not.toThrow();
  });

  it("fails closed when the gate PRD has moved rather than retiring its promise", () => {
    expect(() => assertOneZeroGatesClosed("/nowhere", [gate])).toThrow(
      /TN_RELEASE_1_0_0_GATE_MISSING/u,
    );
  });

  it("refuses a gate PRD with no phase boxes", async () => {
    const root = await makeTempDir("threenative-gates-empty-");
    const source = path.join(root, gate);
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, "# PRD-446\n\nNo phase boxes remain.\n");
    expect(() => assertOneZeroGatesClosed(root, [gate])).toThrow(/TN_RELEASE_1_0_0_GATE_EMPTY/u);
  });
});

/**
 * PRD-589: the terrain generator literal and its peer ranges travel with the release cohort. Each
 * fixture copies the shipped manifests into a temporary repo, so the sync never writes the checkout.
 */
describe("terrain release metadata", () => {
  const repoFile = (file: string) => path.resolve(import.meta.dirname, "../..", file);
  const terrainManifest = "packages/terrain/package.json";
  const terrainIo = "packages/terrain/src/core/io.ts";
  const peerFiles = [
    "packages/core/package.json",
    "packages/physics/package.json",
    "packages/ui/package.json",
    "packages/create-threenative/package.json",
    terrainManifest,
  ];
  const sourceFiles = [
    "packages/core/src/index.ts",
    "packages/create-threenative/src/doctor.ts",
    "packages/create-threenative/src/mcp-servers.ts",
    "packages/engine-mcp/src/index.ts",
    "packages/engine-mcp/__tests__/server.spec.ts",
    "packages/core/mcp/servers.mjs",
    "packages/create-threenative/engine-mcp-tools.json",
    terrainIo,
    "docs/guides/no-build.md",
    "docs/guides/zero-build.md",
    "docs/guides/agents.md",
    "packages/threenative/README.md",
    "examples/abyss-framework/playtests/replay.playtest.json",
  ];
  const cohort = new Map([
    ["@threenative/core", "0.3.9"],
    ["@threenative/playtest", "0.3.9"],
    ["@threenative/assets", "0.3.9"],
    ["threenative-engine-mcp", "0.3.9"],
    ["threenative-blender-mcp", "0.3.9"],
    ["@threenative/terrain", "0.1.1"],
    ["threenative", "0.3.9"],
  ]);

  async function fixture(files: readonly string[]): Promise<string> {
    const root = await makeTempDir("threenative-terrain-release-");
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.copyFileSync(repoFile(file), path.join(root, file));
    }
    return root;
  }

  it("syncs shipped internal terrain peers and preserves external peers", async () => {
    const root = await fixture(peerFiles);
    const before = JSON.parse(fs.readFileSync(path.join(root, terrainManifest), "utf8"));
    syncPeerRanges(root, new Map([...cohort, ["@threenative/physics", "0.3.9"]]));
    expect(JSON.parse(fs.readFileSync(path.join(root, terrainManifest), "utf8"))).toEqual({
      ...before,
      peerDependencies: {
        ...before.peerDependencies,
        "@threenative/core": ">=0.3.9 <0.4.0",
        "@threenative/physics": ">=0.3.9 <0.4.0",
      },
    });
  });

  it("syncs a terrain peer that names an internal cohort package", async () => {
    const root = await fixture(peerFiles);
    const peers = { "@threenative/core": ">=0.3.4 <0.4.0", three: ">=0.185.0 <0.186.0" };
    fs.writeFileSync(path.join(root, terrainManifest), JSON.stringify({ peerDependencies: peers }));
    syncPeerRanges(root, cohort);
    const synced = JSON.parse(fs.readFileSync(path.join(root, terrainManifest), "utf8"));
    expect(synced.peerDependencies).toEqual({
      "@threenative/core": ">=0.3.9 <0.4.0",
      three: ">=0.185.0 <0.186.0",
    });
  });

  it("bumps a 0.1 terrain peer's floor and keeps its own ceiling", async () => {
    const root = await fixture(peerFiles);
    // `@threenative/procedural-environment` ships on 0.1, so its peer reads `>=0.1.x <0.2.0`. The
    // sync used to hardcode `<0.4.0`, so naming that package in the cohort matched no pattern and
    // aborted the whole bump with TN_RELEASE_METADATA_MISSING after half the manifests were written.
    syncPeerRanges(root, new Map([...cohort, ["@threenative/procedural-environment", "0.1.1"]]));
    const synced = JSON.parse(fs.readFileSync(path.join(root, terrainManifest), "utf8"));
    expect(synced.peerDependencies["@threenative/procedural-environment"]).toBe(">=0.1.1 <0.2.0");
    expect(synced.peerDependencies["@threenative/core"]).toBe(">=0.3.9 <0.4.0");
  });

  it("bumps the terrain generator literal to the terrain cohort version", async () => {
    const root = await fixture(sourceFiles);
    syncSourceVersions(root, cohort);
    expect(fs.readFileSync(path.join(root, terrainIo), "utf8")).toContain(
      'generator: "@threenative/terrain 0.1.1"',
    );
  });

  it("fails closed when the terrain cohort version is missing", async () => {
    const root = await fixture(sourceFiles);
    const withoutTerrain = new Map(cohort);
    withoutTerrain.delete("@threenative/terrain");
    expect(() => syncSourceVersions(root, withoutTerrain)).toThrow(
      /TN_RELEASE_COHORT_INCOMPLETE: @threenative\/terrain/u,
    );
  });
});
