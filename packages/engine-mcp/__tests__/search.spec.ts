import { readFileSync } from "node:fs";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import {
  RELEVANCE_FLOOR,
  capabilityDetail,
  capabilitySituationTokens,
  defaultManifestPath,
  loadCapabilityManifest,
  searchCapabilities,
  toolDefinitions,
} from "../src/index.js";
import { november25CapabilityTraces } from "./fixtures/nov25-search.js";

const workspaceManifest = path.resolve("packages/core/capabilities.json");

function searchResults(
  situation: string,
  manifestFile = workspaceManifest,
  scope: "mechanic" | "request" = "mechanic",
) {
  return searchCapabilities(situation, manifestFile, scope).results;
}

describe("threenative-engine-mcp", () => {
  it.each(["lossless web GLB compression", "compress a model without quantization"])(
    "finds the exact web cook for %s",
    (query) => {
      expect(searchResults(query)[0]?.symbol).toBe("losslessWebModelPass");
    },
  );

  it("explains zero-byte prefetch and one-time geometry copies", () => {
    const loader = searchResults("prefetch settled with zero bytes")[0];
    expect(loader?.symbol).toBe("createAssetLoader");
    expect(loader?.constraints.join(" ")).toContain("settledBytes");
    expect(
      searchResults("copy model geometry before a streamed LOD swap")[0]?.overrides?.join(" "),
    ).toContain("whole: true");
  });

  it.each(november25CapabilityTraces)(
    "Nov 25 trace: $id",
    ({ situation, scope, expected, excluded }) => {
      const symbols = searchResults(situation, workspaceManifest, scope).map(
        ({ symbol }) => symbol,
      );

      if (expected !== undefined) {
        expect(symbols.slice(0, expected.rank)).toContain(expected.symbol);
      }
      expect(symbols.filter((symbol) => excluded?.includes(symbol))).toEqual([]);
    },
  );

  it("keeps an explicit app quit in a complete request", () => {
    const results = searchResults(
      "Drive around the city and let the player close the app from the pause menu",
      workspaceManifest,
      "request",
    );
    expect(results.map(({ symbol }) => symbol)).toContain("ctx.quit");
  });

  it("drops a stop word in every inflection, so 'keeps' cannot match a 'keep' situation", () => {
    expect(capabilitySituationTokens("keeps the arena readable")).not.toContain("keep");
    const symbols = searchResults(
      "Use an angled camera that keeps the player and the arena readable at once.",
    ).map((r) => r.symbol);
    expect(symbols[0]).toBe("defineGame");
    expect(symbols).not.toContain("Billboard3D");
  });
  it("drops an inflection whose stem is no longer the stop word itself", () => {
    // `make`, `give`, `take` and `have` are stop words; their inflections stem to `mak`, `giv`,
    // `tak` and `hav`, which the raw set never matched, so they survived the post-stem filter.
    expect(capabilitySituationTokens("makes gives takes having")).toEqual([]);
  });
  it("leads an Xbox, Steam Deck or stick-drift request with the controller map (PRD-880)", () => {
    for (const situation of ["xbox controller", "steam deck", "stick drift"]) {
      expect(searchResults(situation).map((result) => result.symbol)[0]).toBe("InputMap");
    }
  });
  it("finds the traced probe field by its Unreal name (PRD-603)", () => {
    expect(searchResults("lumen radiance cache").map((r) => r.symbol)[0]).toBe("RadianceCache");
    expect(
      searchResults("lamp that switches off and the bounce light follows").map((r) => r.symbol),
    ).toContain("RadianceCache");
  });
  it("finds the screen probe gather by Unreal's name (PRD-640)", () => {
    const symbols = (situation: string) => searchResults(situation).map((r) => r.symbol);
    expect(symbols("lumen screen probe gather")[0]).toBe("ScreenProbeGather");
    expect(symbols("lumen final gather")).toContain("ScreenProbeGather");
    expect(symbols("bounce light that reads the room off screen")).toContain("ScreenProbeGather");
  });
  it("finds the global illumination and shadow quality tier watchers by Unreal's names", () => {
    const symbols = (situation: string) => searchResults(situation).map((r) => r.symbol);
    expect(symbols("global illumination quality")).toContain("GIBudget");
    expect(symbols("lumen scalability")).toContain("GIBudget");
    expect(symbols("sg.GlobalIlluminationQuality")).toContain("GIBudget");
    expect(symbols("shadow quality")).toContain("ShadowFilterBudget");
    expect(symbols("virtual shadow map scalability")).toContain("ShadowFilterBudget");
    expect(symbols("sg.ShadowQuality")).toContain("ShadowFilterBudget");
  });

  it("finds the indirect diffuse visualize mode by Unreal's names", () => {
    const symbols = (situation: string) => searchResults(situation).map((r) => r.symbol);
    expect(symbols("lumen visualize indirect diffuse")).toContain("GIVisualize");
    expect(symbols("indirect diffuse only")).toContain("GIVisualize");
    expect(symbols("r.Lumen.Visualize.IndirectDiffuse")).toContain("GIVisualize");
  });

  it("exposes capability and reference tools", () => {
    expect(toolDefinitions().map((tool) => tool.name)).toEqual([
      "engine_search_capabilities",
      "engine_capability_detail",
      "engine_search_references",
      "engine_reference_detail",
      "engine_save_reference",
      "engine_watch_reference",
      "engine_query_telemetry",
    ]);
  });

  it("leads a reverse-engineer request with the reference tools (PRD-735)", () => {
    for (const situation of ["reverse engineer the mario long jump", "read the sm64 decomp"]) {
      const response = searchCapabilities(situation, workspaceManifest);
      expect(response.referenceTools).toEqual([
        "engine_search_references",
        "engine_reference_detail",
        "engine_save_reference",
        "engine_watch_reference",
      ]);
      expect(response.guidance).toContain("engine_search_references");
    }
    // PRD-827 AC-3: every search names the reference tools, with no special wording.
    const plain = searchCapabilities("double jump", workspaceManifest);
    expect(plain.referenceTools).toEqual([
      "engine_search_references",
      "engine_reference_detail",
      "engine_save_reference",
      "engine_watch_reference",
    ]);
    expect(plain.guidance).not.toContain("Reverse engineer the game");
    for (const tool of toolDefinitions().filter((t) => t.name.includes("reference")))
      expect(tool.description.toLowerCase()).toContain("reverse engineer");
  });

  it("returns a matched verdict and exposes a numeric score on every result", () => {
    const response = searchCapabilities("enemy walks around a wall", workspaceManifest);

    expect(response.verdict).toBe("matched");
    expect(response.guidance).toBe("");
    expect(response.results.length).toBeGreaterThan(0);
    expect(response.results.every((result) => typeof result.score === "number")).toBe(true);
    expect(response.results.every((result) => result.matchedSituation.length > 0)).toBe(true);
  });

  // PRD-099 AC-9: the framework owns cloud saves now, so a save request is answered by the
  // client instead of the "write it in src/" guidance that said no save system existed.
  it("answers a save-system request with the cloud save client", () => {
    const response = searchCapabilities("save the player progress", workspaceManifest, "request");

    expect(response.verdict).toBe("matched");
    expect(response.results.map((result) => result.symbol)).toContain("createBackend");
    expect(response.results.map((result) => result.importPath)).toContain("@threenative/backend");
    expect(response.guidance).not.toMatch(/owns no save system/iu);
  });

  // PRD-943: agents read `.d.ts` files for the fields of an options bag and for a node's own
  // methods, because `signature` cut every declaration at its first `{`. The detail answer now
  // carries that surface; the search answer does not, because its size belongs to Studio PRD-136.
  it("carries the option fields and public members of a node class in detail (PRD-943)", () => {
    const members = (
      capabilityDetail("VehicleBody3D", workspaceManifest, "@threenative/physics").members ?? []
    ).join("\n");
    for (const field of ["options.mass?", "options.wheels", "options.shape"]) {
      expect(members, field).toMatch(new RegExp(`^${field.replace("?", "\\?")}\\S*: `, "mu"));
    }
    for (const member of [
      "brake: number",
      "steering: number",
      "engineForce: number",
      "setWheelFrictionSlip(index: number, frictionSlip: number): void",
      'teleport(position: Pick<Object3D["position"], "x" | "y" | "z">, yaw: number): void',
    ]) {
      expect(members, member).toContain(member);
    }
    // A private field never reaches the answer: `#brake` is not a surface an author can call.
    expect(members).not.toContain("#");
  });

  it("carries a bake function's options fields in detail (PRD-943)", () => {
    const members = (
      capabilityDetail("exportProceduralGlb", workspaceManifest, "@threenative/core/bake")
        .members ?? []
    ).join("\n");
    for (const field of [
      "options.prompt: string",
      "options.groundToZero?: boolean",
      "options.merge?: boolean",
      "options.validateBounds?:",
    ]) {
      expect(members, field).toContain(field);
    }
  });

  // PRD-943 AC-5: the wording is the trace's own, so a bake script that asks for what it is writing
  // finds the symbol instead of writing a fourth copy of the math.
  it("finds the bake kit by the wording a bake script uses (PRD-943)", () => {
    const loft = searchResults("loft a car body from cross-sections", workspaceManifest).map(
      (result) => result.symbol,
    );
    const preset = searchResults(
      "glass and rubber material for a baked prop",
      workspaceManifest,
    ).map((result) => result.symbol);

    expect(loft.slice(0, 3)).toContain("loftSections");
    expect(preset.slice(0, 3)).toContain("pbrPreset");
  });

  it("keeps the member list out of the search answer (PRD-943)", () => {
    const results = searchResults("enemy walks around a wall", workspaceManifest);
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) expect(result).not.toHaveProperty("members");
  });

  it("shows near matches on a generic miss, and never a not-owned one (PRD-063)", () => {
    const miss = searchCapabilities("procedural wildlife migration", workspaceManifest, "request");
    expect(miss.verdict).toBe("none");
    expect(miss.results).toEqual([]);
    const near = miss.nearMatches ?? [];
    expect(near.length).toBeGreaterThanOrEqual(1);
    expect(near.length).toBeLessThanOrEqual(3);
    for (const row of near) {
      // A suggestion sits under the floor by definition; a row at or above it is a result.
      expect(row.score).toBeGreaterThan(0);
      expect(row.score).toBeLessThan(RELEVANCE_FLOOR);
      expect(row.matchedSituation.length).toBeGreaterThan(0);
      expect(row.symbol.length).toBeGreaterThan(0);
      expect(row.importPath.length).toBeGreaterThan(0);
      expect(row.summary.length).toBeGreaterThan(0);
      // A suggestion is not a result row: it carries none of the detail a hit is used for.
      expect(row).not.toHaveProperty("signature");
      expect(row).not.toHaveProperty("example");
      expect(row).not.toHaveProperty("constraints");
    }
    // "write it in src/" is the whole answer for a not-owned request; a near symbol there misleads.
    for (const query of ["make an inventory system", "dialogue with an NPC"]) {
      const notOwned = searchCapabilities(query, workspaceManifest, "request");
      expect(notOwned.verdict, query).toBe("none");
      expect(notOwned.nearMatches, query).toBeUndefined();
    }
    // A matched search is not a miss and carries no suggestions.
    expect(
      searchCapabilities("enemy walks around a wall", workspaceManifest).nearMatches,
    ).toBeUndefined();
    // Neither is a starter kit: the kit is the answer, and a suggestion beside it reads as a second.
    const kit = searchCapabilities("action-rpg", workspaceManifest, "request");
    expect(kit.verdict).toBe("starterKit");
    expect(kit.nearMatches).toBeUndefined();
  });

  it("returns actionable guidance for measured not-owned requests", () => {
    const cases = [
      ["make an inventory system", "src/"],
      ["dialogue with an NPC", "src/"],
      ["authoritative replication", "@threenative/core/net"],
      ["client prediction", "@threenative/core/net"],
    ] as const;

    for (const [query, expectedGuidance] of cases) {
      const response = searchCapabilities(query, workspaceManifest, "request");
      expect(response.verdict, query).toBe("none");
      expect(response.results, query).toEqual([]);
      expect(response.guidance, query).toContain(expectedGuidance);
    }
  });

  it("points a two-handed grip request at the copy-in IK integration", () => {
    const manifest = loadCapabilityManifest(workspaceManifest);
    const response = searchCapabilities("two-handed weapon grip", workspaceManifest, "request");

    expect(manifest.notOwned.map((entry) => entry.id)).toContain("constrained-ik");
    expect(response.verdict).toBe("none");
    expect(response.results).toEqual([]);
    expect(response.guidance).toContain("examples/integrations/ik/src/");
    expect(response.guidance).toContain("ConstrainedIK");
    expect(response.guidance).toContain("examples/constrained-ik/");
  });

  it("finds the portable transport while leaving replication game-owned", () => {
    const transport = searchCapabilities(
      "exchange multiplayer messages",
      workspaceManifest,
      "request",
    );
    expect(transport.verdict).toBe("matched");
    expect(transport.results[0]?.symbol).toBe("connect");
    expect(transport.results[0]?.importPath).toBe("@threenative/core/net");
    expect(transport.results[0]?.constraints.join(" ")).toContain("HTTPS");
    expect(transport.results[0]?.constraints.join(" ")).toContain("queues");

    const replication = searchCapabilities(
      "authoritative replication",
      workspaceManifest,
      "request",
    );
    expect(replication.verdict).toBe("none");
    expect(replication.results).toEqual([]);
    expect(replication.guidance).toContain("authoritative replication");
  });

  it("finds the Surface Cache from Unreal's vocabulary (PRD-639)", () => {
    for (const query of [
      "lumen surface cache",
      "lumen scene",
      "mesh cards",
      "give a traced bounce ray the texture colour and glow of the surface it hits",
    ]) {
      expect(
        searchResults(query, workspaceManifest)
          .slice(0, 3)
          .map((result) => result.symbol),
        query,
      ).toContain("SurfaceCache");
    }
  });

  it("finds camera framing from third-person vocabulary", () => {
    const results = searchResults("third person camera follow", workspaceManifest);
    expect(results.slice(0, 3).map((result) => result.symbol)).toContain("defineGame");
  });

  it("finds platformer traversal from double-jump vocabulary", () => {
    const results = searchResults("make a platformer with double jump", workspaceManifest);
    expect(results.slice(0, 3).map((result) => result.symbol)).toContain("CharacterBody3D");
  });

  it("finds the ctx members an author searches for by name (PRD-872)", () => {
    const cases = [
      ["cache generated geometry between page loads", "ctx.assets.memo"],
      ["boot progress bar", "ctx.startup.progress"],
      ["run a callback after a delay", "ctx.after"],
      ["run a callback before the frame renders", "ctx.beforeRender"],
    ] as const;
    for (const [situation, symbol] of cases) {
      expect(
        searchResults(situation)
          .slice(0, 3)
          .map((result) => result.symbol),
        situation,
      ).toContain(symbol);
    }
  });

  it("finds the agent-token tooling by the words an author types (PRD-926)", () => {
    const cases = [
      ["stop writing a script to parse a playtest report", "threenative-playtest --summary"],
      [
        "read a playtest result without parsing megabytes of JSON",
        "threenative-playtest --summary",
      ],
      ["check that a baked glb stands on the floor", "threenative inspect"],
      ["audit the assets folder against the manifest", "threenative inspect"],
      ["export a procedural model to a glb with a node script", "exportProceduralGlb"],
      ["wait in a playtest until a game resource reaches a value", "waitForResource"],
      ["release every held key when the window loses focus", "InputMap.clear"],
      ["read the persistent contact points between two colliders", "readContacts"],
      ["turn off the local exposure pass", "localExposureEnabled"],
    ] as const;
    for (const [situation, symbol] of cases) {
      expect(
        searchResults(situation, workspaceManifest)
          .slice(0, 3)
          .map((result) => result.symbol),
        situation,
      ).toContain(symbol);
    }
  });

  it("finds measured miss-list vocabulary across the owning packages", () => {
    const cases = [
      ["different props in each area", "createAssetLoader"],
      ["journal objective panel", "publishUiState"],
      ["landmarks points of interest", "InstancedBatch"],
      ["bright sky saturated green platforms", "Atmosphere"],
      ["raised platform gap hazard restart", "CharacterBody3D"],
    ] as const;

    for (const [query, symbol] of cases) {
      expect(
        searchResults(query, workspaceManifest).map((result) => result.symbol),
        query,
      ).toContain(symbol);
    }
  });

  it("ranks the terrain streamer above virtual geometry for chunk streaming", () => {
    const results = searchResults("stream terrain across chunks", workspaceManifest);
    const terrainIndex = results.findIndex((result) => result.symbol === "TerrainTiles");
    const clusteredIndex = results.findIndex((result) => result.symbol === "ClusteredMesh");

    expect(terrainIndex).toBe(0);
    expect(clusteredIndex === -1 || clusteredIndex > terrainIndex).toBe(true);
    expect(results[terrainIndex]?.importPath).toBe("@threenative/core/world");
    expect(results[terrainIndex]?.matchedSituation).toBe("stream terrain without cracks");
  });

  it("does not advertise health while retaining the owned hitscan primitive", () => {
    const manifest = loadCapabilityManifest(workspaceManifest);
    const defineGame = manifest.entries.find((entry) => entry.symbol === "defineGame");
    const physicsQuery = manifest.entries.find(
      (entry) => entry.symbol === "PhysicsDirectSpaceState3D",
    );

    expect(defineGame?.aliases).not.toContain("health never regenerates");
    expect(physicsQuery?.aliases).toContain("hitscan camera");
    expect(
      searchResults("health never regenerates", workspaceManifest).map((result) => result.symbol),
    ).not.toContain("defineGame");
    expect(searchResults("hitscan camera", workspaceManifest)[0]?.symbol).toBe(
      "PhysicsDirectSpaceState3D",
    );
  });

  it("finds TracedReflections by Unreal's names for it, ahead of the screen-space stage", () => {
    for (const phrase of ["lumen reflections", "dedicated reflection rays"])
      expect(searchResults(phrase, workspaceManifest)[0]?.symbol, phrase).toBe("TracedReflections");
  });

  it("explains an alias hit with a readable situation", () => {
    const manifest = loadCapabilityManifest(workspaceManifest);
    const result = searchResults("third person camera follow", workspaceManifest).find(
      (candidate) => candidate.symbol === "defineGame",
    );
    const defineGame = manifest.entries.find((entry) => entry.symbol === "defineGame");

    expect(result?.matchedSituation).toBe("frame a camera behind the player");
    expect(defineGame?.aliases).toContain("third-person camera");
    expect(defineGame?.aliases).not.toContain(result?.matchedSituation);
  });

  it("uses an alias score while keeping a readable situation for explanation", async () => {
    const root = await makeTempDir("threenative-engine-mcp-alias-score-");
    try {
      const file = path.join(root, "capabilities.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        JSON.stringify({
          version: 2,
          notOwned: [],
          entries: [
            {
              aliases: ["camera player"],
              constraints: [],
              example: "const capability = new CameraCapability();",
              importPath: "@threenative/core",
              kind: "class",
              package: "@threenative/core",
              signature: "class CameraCapability",
              situations: ["frame the player from behind"],
              summary: "Frames a player camera.",
              symbol: "CameraCapability",
            },
          ],
        }),
      );

      const response = searchCapabilities("camera player", file);
      expect(response.results).toContainEqual(
        expect.objectContaining({
          matchedSituation: "frame the player from behind",
          symbol: "CameraCapability",
        }),
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("never returns an alias as the explanation for a match", () => {
    const manifest = loadCapabilityManifest(workspaceManifest);
    const aliases = new Set(manifest.entries.flatMap((entry) => entry.aliases));

    for (const alias of aliases) {
      const results = searchResults(alias, workspaceManifest);
      expect(results.every((result) => !aliases.has(result.matchedSituation))).toBe(true);
    }
  });

  it("does not return an alias hit when no readable situation is relevant", async () => {
    const root = await makeTempDir("threenative-engine-mcp-unexplained-alias-");
    try {
      const file = path.join(root, "capabilities.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        JSON.stringify({
          version: 2,
          notOwned: [],
          entries: [
            {
              aliases: ["field of view while aiming"],
              constraints: [],
              example: "const game = defineGame({});",
              importPath: "@threenative/core",
              kind: "function",
              package: "@threenative/core",
              signature: "function defineGame()",
              situations: [],
              summary: "Define a game.",
              symbol: "defineGame",
            },
          ],
        }),
      );

      const response = searchCapabilities("field of view while aiming", file);
      expect(response.verdict).toBe("none");
      expect(response.results).toEqual([]);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("finds every manifest entry by its own words, and resolves it through detail", () => {
    const { entries } = loadCapabilityManifest(workspaceManifest);
    // Search collapses entries that share import path, summary and situations into one answer, so
    // the collapsed twin counts as found; anything else a search can never return is an orphan.
    const answerKey = (entry: { importPath: string; summary: string }): string =>
      `${entry.importPath}\n${entry.summary}`;
    const unreachable = entries.filter(
      (entry) =>
        ![...entry.situations, ...(entry.aliases ?? [])].some((situation) =>
          searchCapabilities(situation, workspaceManifest).results.some(
            (result) => answerKey(result) === answerKey(entry),
          ),
        ),
    );
    const undetailed = entries.filter(
      (entry) =>
        capabilityDetail(entry.symbol, workspaceManifest, entry.importPath).importPath !==
        entry.importPath,
    );

    expect(entries.length).toBeGreaterThan(0);
    expect(unreachable.map((entry) => `${entry.importPath}#${entry.symbol}`)).toEqual([]);
    expect(undetailed.map((entry) => `${entry.importPath}#${entry.symbol}`)).toEqual([]);
  });

  it("refuses to guess between two packages exporting one symbol", () => {
    expect(() => capabilityDetail("createThreeObject", workspaceManifest)).toThrow(
      /Ambiguous.*'@threenative\/raw-unreal'.*'@threenative\/ueformat'/u,
    );
  });

  it("returns install requirements in detail and search results", () => {
    const detail = capabilityDetail(
      "createThreeObject",
      workspaceManifest,
      "@threenative/raw-unreal",
    );

    expect(detail.importPath).toBe("@threenative/raw-unreal");
    expect(detail.requires).toContain("npm i @threenative/raw-unreal");

    const rawMesh = searchResults(
      "put a raw .uasset mesh on screen without converting it to glTF first",
      workspaceManifest,
    ).find((result) => result.symbol === "createThreeObject");

    expect(rawMesh?.requires).toContain("npm i @threenative/raw-unreal");
  });

  it("ranks NavigationAgent3D for an agent walking around a wall", () => {
    const results = searchResults("enemy walks around a wall", workspaceManifest);
    expect(results.slice(0, 3).map((result) => result.symbol)).toContain("NavigationAgent3D");
    expect(results.find((result) => result.symbol === "NavigationAgent3D")?.importPath).toBe(
      "@threenative/physics/navigation",
    );
    expect(results.find((result) => result.symbol === "NavigationAgent3D")?.example).toContain(
      'from "@threenative/physics/navigation"',
    );
    expect(
      results.find((result) => result.symbol === "NavigationAgent3D")?.constraints.join(" "),
    ).toMatch(/hand-written A\*/u);
  });

  it("finds the texture pass for a GPU texture-optimisation request", () => {
    const results = searchResults("optimize textures for the GPU", workspaceManifest);
    const texture = results.find((result) => result.symbol === "texturePass");

    expect(texture).toBeDefined();
    expect(texture?.importPath).toBe("@threenative/assets");
    expect(texture?.matchedSituation).toBe("optimize textures for the GPU");
  });

  it("states the BC7 block constraint in capability detail", () => {
    const detail = capabilityDetail("texturePass", workspaceManifest);

    expect(detail.constraints.join(" ")).toMatch(
      /BC7.*4x4 blocks.*WebGPU rejects an unaligned texture/u,
    );
  });

  it("marks the deprecated `world` constructor option in detail, not the node class", () => {
    for (const symbol of ["RigidBody3D", "Area3D", "CharacterBody3D", "Joint3D"]) {
      const note =
        capabilityDetail(symbol, workspaceManifest, "@threenative/physics").deprecated?.join(" ") ??
        "";

      // One option is deprecated, and the note has to name it: an agent told only "deprecated"
      // would stop using a node class that is current, supported and recommended.
      expect(note, symbol).toContain("`world`");
      expect(note, symbol).toContain("`physics`");
      expect(note, symbol).toMatch(/constructor option/iu);
      expect(note, symbol).toMatch(/not deprecated/iu);
    }

    // A sibling entry that never deprecated an option must not inherit a blanket marker.
    expect(
      capabilityDetail("CollisionShape3D", workspaceManifest, "@threenative/physics").deprecated,
    ).toBeUndefined();
  });

  it("ranks NavigationAgent3D for the exact patrol and line-of-sight task", () => {
    const results = searchResults(
      "enemy walks around a patrol path and chases the player when it sees them",
      workspaceManifest,
    );
    const navigationIndex = results.findIndex((result) => result.symbol === "NavigationAgent3D");
    const pathFollowIndex = results.findIndex((result) => result.symbol === "PathFollow3D");
    expect(navigationIndex).toBeGreaterThanOrEqual(0);
    expect(navigationIndex).toBeLessThan(3);
    expect(navigationIndex).toBe(0);
    if (pathFollowIndex >= 0) expect(navigationIndex).toBeLessThan(pathFollowIndex);
    const navigation = results[navigationIndex];
    expect(navigation?.importPath).toBe("@threenative/physics/navigation");
    expect(navigation?.example).toContain(
      'import { NavigationAgent3D } from "@threenative/physics/navigation"',
    );
    expect(navigation?.constraints.join(" ")).toContain(
      "import NavigationAgent3D from exactly `@threenative/physics/navigation`",
    );
    expect(navigation?.constraints.join(" ")).toContain(
      "`@threenative/physics` is not a valid import for this symbol",
    );
  });

  it("ranks attachToBone for putting a weapon in a character's hand", () => {
    const results = searchResults("put a weapon in a character's hand", workspaceManifest);
    expect(results.slice(0, 3).map((result) => result.symbol)).toContain("attachToBone");
    expect(results.find((result) => result.symbol === "attachToBone")?.example).toContain(
      'from "@threenative/core"',
    );
    expect(
      results.find((result) => result.symbol === "attachToBone")?.constraints.join(" "),
    ).toMatch(/import and call `attachToBone` from `@threenative\/core`/u);
  });

  it("does not pretend a genre label is a concrete capability recipe", () => {
    const response = searchCapabilities("make a pirate game", workspaceManifest);
    expect(response.verdict).toBe("none");
    expect(response.results).toEqual([]);
  });

  describe("starter kits", () => {
    // Copies the real manifest and injects two kits, so the test does not depend on which
    // kit.json files exist when it runs.
    async function kitManifest(): Promise<{ file: string; root: string }> {
      const root = await makeTempDir("threenative-engine-mcp-starter-kits-");
      const manifest = JSON.parse(readFileSync(workspaceManifest, "utf8")) as object;
      const kit = (name: string, title: string, words: string[]) => ({
        blurb: `${title} blurb`,
        name,
        title,
        words,
      });
      const file = path.join(root, "capabilities.json");
      await writeFile(
        file,
        JSON.stringify({
          ...manifest,
          starterKits: [
            kit("adventure", "Lantern Vale", ["action-adventure", "zelda"]),
            kit("collectathon", "Hop Garden", ["collectathon", "3d-platformer", "mario"]),
            kit("kart", "Clover Cup", ["kart-racer", "mario-kart", "mk64", "kart"]),
          ],
        }),
      );
      return { file, root };
    }

    it("leads with the kit a request names and still returns its mechanics", async () => {
      const { file, root } = await kitManifest();
      try {
        const bare = searchCapabilities("make me a game similar to mario", file);
        expect(bare.verdict).toBe("starterKit");
        expect(bare.starterKits).toEqual([
          {
            blurb: "Hop Garden blurb",
            command: "npx create-threenative <dir> --template collectathon",
            name: "collectathon",
            title: "Hop Garden",
          },
        ]);
        expect(Object.keys(bare)[0]).toBe("starterKits");
        expect(bare.guidance).toContain("starter kit first");

        const mixed = searchCapabilities(
          "a mario platformer where the player aims a flashlight and drags a crate by clicking",
          file,
          "request",
        );
        expect(mixed.starterKits?.map(({ name }) => name)).toEqual(["collectathon"]);
        expect(mixed.verdict).toBe("matched");
        expect(mixed.results.length).toBeGreaterThan(0);
        expect(mixed.results).toEqual(
          searchCapabilities(
            "a mario platformer where the player aims a flashlight and drags a crate by clicking",
            workspaceManifest,
            "request",
          ).results,
        );
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    });

    it("routes zelda words to adventure, orders several kits by the request, and ignores others", async () => {
      const { file, root } = await kitManifest();
      try {
        const names = (text: string) =>
          searchCapabilities(text, file).starterKits?.map(({ name }) => name);
        expect(names("a zelda-like")).toEqual(["adventure"]);
        expect(names("something like Super Mario or Zelda")).toEqual(["collectathon", "adventure"]);
        expect(names("a 3D platformer, zelda style")).toEqual(["collectathon", "adventure"]);
        expect(names("a 3d-platformer")).toEqual(["collectathon"]);
        expect(names("make a pirate game")).toBeUndefined();
        expect(names("marionette puppets")).toBeUndefined();
        expect(searchCapabilities("make a pirate game", file).verdict).toBe("none");
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    });

    it("gives a longer kit phrase to its kit, not to the kit owning a word inside it", async () => {
      const { file, root } = await kitManifest();
      try {
        const names = (text: string) =>
          searchCapabilities(text, file).starterKits?.map(({ name }) => name);
        expect(names("a game like mario kart")).toEqual(["kart"]);
        expect(names("create me a Mario-Kart clone")).toEqual(["kart"]);
        expect(names("a kart racer like mk64")).toEqual(["kart"]);
        expect(names("mario, then mario kart")).toEqual(["collectathon", "kart"]);
        expect(names("a game similar to mario")).toEqual(["collectathon"]);
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    });
  });

  // Authoring-layer regression guard (PRD-750): every lookup word the shipped kits declare sends a
  // cold "game like <word>" request to its own kit first, so a new kit cannot take another's word.
  it("routes every shipped kit word to its own kit first", () => {
    const { starterKits = [] } = JSON.parse(readFileSync(workspaceManifest, "utf8")) as {
      starterKits?: { name: string; words: string[] }[];
    };
    expect(starterKits.length).toBeGreaterThan(0);
    const misrouted = starterKits.flatMap(({ name, words }) =>
      words
        .map((word) => ({
          first: searchCapabilities(`make me a game like ${word}`, workspaceManifest)
            .starterKits?.[0]?.name,
          word,
        }))
        .filter(({ first }) => first !== name)
        .map(({ first, word }) => `${word} -> ${first ?? "no kit"} (want ${name})`),
    );
    expect(misrouted).toEqual([]);
  });

  it("routes whole-game asks by kit genre and aliases ahead of near-name kits", () => {
    const platformer = searchCapabilities(
      "build me a bouncy 3D platform game with floating islands and coins",
      workspaceManifest,
      "request",
    );
    expect(platformer.starterKits?.[0]?.name).toBe("platformer");

    const shooter = searchCapabilities(
      "I want a first person gun game set in a dark warehouse",
      workspaceManifest,
      "request",
    );
    expect(shooter.starterKits?.[0]?.name).toBe("shooter");

    const rain = searchCapabilities(
      "build a moody coastal storm scene with wet streets and heavy showers",
      workspaceManifest,
      "request",
    );
    expect(rain.starterKits?.[0]?.name).toBe("rain");
  });

  it("keeps sibling exports as their own search rows", () => {
    const symbols = searchResults(
      "put a virtual thumbstick and gas button on phone screens",
      workspaceManifest,
    ).map((result) => result.symbol);
    expect(symbols.slice(0, 5)).toEqual(
      expect.arrayContaining(["TouchControls", "clampStickDelta"]),
    );
  });

  it("does not let repeated sibling answers crowd a distinct capability out of the top five", () => {
    const symbols = searchResults(
      "The direct proof supplies no gameplay entity identifiers; the replay proof reads resource `state` paths `state.replayPhase` and `state.replayMatch`.",
      workspaceManifest,
    ).map((result) => result.symbol);
    expect(symbols.slice(0, 5)).toContain("subscribeUiState");
  });

  it("finds a cross-system set from a mechanically explicit complete request", () => {
    const results = searchResults(
      "sailing ship on ocean waves with buoyancy, cloth sails in wind, cannonball physics and smoke particles, crew navigating a deck with swords, islands and coastlines, and positional sound",
      workspaceManifest,
      "request",
    );
    const symbols = results.map((result) => result.symbol);

    expect(symbols).toEqual(
      expect.arrayContaining([
        "AudioBus",
        "FluidField2D",
        "GPUParticles3D",
        "GPUReadback",
        "Heightfield",
        "NavigationAgent3D",
        "RigidBody3D",
        "SoftBody3D",
        "SpectralOcean",
        "attachToBone",
      ]),
    );
    expect(symbols).not.toContain("SharpenNode");
    expect(results.length).toBeLessThanOrEqual(15);
    expect(results.every((result) => result.matchedSituation.length > 0)).toBe(true);
  });

  it("finds cloth simulation from natural sail vocabulary", () => {
    const results = searchResults("cloth sails blowing in wind on a ship", workspaceManifest);
    expect(results[0]?.symbol).toBe("SoftBody3D");
  });

  // PRD-911: the brief never says "cloth". A cape is a cape, a skirt is a skirt, and both ride a
  // skinned character; the row has to come first and carry the skinned example with it.
  it.each(["character with a cape", "skirt on a skinned mesh"])(
    "leads '%s' with SoftBody3D and its skinned example (PRD-911)",
    (query) => {
      const first = searchResults(query, workspaceManifest)[0];
      expect(first?.symbol, query).toBe("SoftBody3D");
      expect(first?.example, query).toContain("SkinnedMesh");
    },
  );

  // PRD-1046: a brief says ragdoll or limp body, never the Godot class name.
  it.each(["ragdoll", "shot enemy goes limp and falls", "explosion throws a soldier's body"])(
    "leads '%s' with PhysicalBoneSimulator3D (PRD-1046)",
    (query) => {
      expect(searchResults(query, workspaceManifest)[0]?.symbol, query).toBe(
        "PhysicalBoneSimulator3D",
      );
    },
  );

  // PRD-912: a ponytail is the chain case; the row must come first for the words a brief uses.
  it.each(["ponytail", "hair that moves"])(
    "leads '%s' with SpringBoneChain3D (PRD-912)",
    (query) => {
      expect(searchResults(query, workspaceManifest)[0]?.symbol, query).toBe("SpringBoneChain3D");
    },
  );
  // PRD-912: card or strand hair that follows the head is the GPU guide case.
  it.each(["hair cards follow the head", "simulate hair guide strands on the GPU"])(
    "leads '%s' with HairStrands3D (PRD-912)",
    (query) => {
      expect(searchResults(query, workspaceManifest)[0]?.symbol, query).toBe("HairStrands3D");
    },
  );

  it("ranks fluid simulation for ocean currents affecting a ship", () => {
    const results = searchResults(
      "ocean fluid dynamics and currents affect the ship",
      workspaceManifest,
    );
    expect(results[0]?.symbol).toBe("FluidField2D");
    expect(results[0]?.matchedSituation).toContain("fluid dynamics");
  });

  it("does not advertise SpectralOcean as the ocean-current solver", () => {
    expect(capabilityDetail("SpectralOcean", workspaceManifest).situations).not.toContain(
      "simulate ocean waves and currents that affect a sailing ship",
    );
  });

  it("finds physical cannonballs and pooled cannon smoke without broad-result noise", () => {
    const results = searchResults(
      "fire a cannonball projectile with cannon smoke particles",
      workspaceManifest,
    );
    expect(results.map((result) => result.symbol)).toEqual(
      expect.arrayContaining(["GPUParticles3D", "RigidBody3D"]),
    );
    expect(results.length).toBeLessThanOrEqual(5);
  });

  it("filters one-word coincidences from a verbose mechanic query", () => {
    const results = searchResults(
      "detect overlap with a treasure chest, collect it, update score, and reach a win state",
      workspaceManifest,
    );
    expect(results.map((result) => result.symbol)).not.toContain("NavigationAgent3D");
    expect(results.length).toBeLessThanOrEqual(5);
  });

  /**
   * The index is written in the vocabulary of the situation, and a request is written in the
   * vocabulary of the game. "clicking" and "click", "instanced" and "instance" are the same word
   * to an author and were different tokens to the matcher, so a request that named the mechanic
   * outright returned nothing and the agent hand-wrote a Raycaster that was already installed.
   */
  it("finds the pointer capabilities from an inflected pointer request", () => {
    const results = searchResults(
      "drag a crate with the mouse by clicking on it in the 3D scene",
      workspaceManifest,
    );

    expect(results.map((result) => result.symbol)).toEqual(
      expect.arrayContaining(["PointerEvents3D"]),
    );
  });

  /**
   * The request an author writes once they know the name: "turn on godrays", "what is traa",
   * "use mergeParts". Every one of those answered `verdict: none` because the index read only the
   * situations and aliases, so a symbol the manifest exports by that exact name was invisible.
   */
  /**
   * The forest floor had no row at all before PRD-889: `engine_search_capabilities` returned nothing
   * for deadwood, litter or reeds, so an agent asking for a realistic forest floor hand-wrote what
   * the bake already grows.
   */
  it.each([
    "a fallen mossy log and leaf litter on the forest floor",
    "reeds and cattails at a pond edge",
  ])("finds the forest-floor bake for '%s' first", (query) => {
    expect(searchResults(query, workspaceManifest)[0]?.symbol).toBe("bakeVegetation");
  });

  /**
   * The bake that grows the debris is half the answer; the other half is the system that scatters it.
   * Without a pinned rank, a scoring change could quietly drop `ScatterField3D` from the very query
   * its own situations were written for, and nothing would fail — the row would still be in the
   * manifest and still be invisible.
   */
  it.each([
    ["scatter fallen logs, twigs and leaf litter on the forest floor", 1],
    ["stream instanced props around the player", 1],
    ["scatter rocks and debris over terrain", 3],
  ])("finds the runtime scatter for '%s' in the top %i", (query, within) => {
    const symbols = searchResults(query, workspaceManifest)
      .slice(0, within)
      .map((row) => row.symbol);
    expect(symbols).toContain("ScatterField3D");
  });

  // PR #643 (PRD-860, 861, 867): every streaming and decoder abstraction answers its own words.
  it.each([
    ["game takes too long to download before first play", "createAssetLoader"],
    ["stream textures by mip level", "createAssetLoader"],
    ["stream meshes coarse lod first", "createAssetLoader"],
    ["streamTextures", "createAssetLoader"],
    ["streamMeshes", "createAssetLoader"],
    ["TN_STREAMING_POOL", "createAssetLoader"],
    ["TN_ASSET_LATE", "createAssetLoader"],
    ["an asset pops in after the reveal", "createAssetLoader"],
    ["a model texture looks blurry right after load", "createAssetLoader"],
    ["collider built from a streamed model is coarse", "isStreamedGeometry"],
    ["wait for the whole model before building a trimesh collider", "isStreamedGeometry"],
    ["TN_COLLIDER_COARSE", "isStreamedGeometry"],
    ["ktx2 texture on the wasm engine", "createAssetLoader"],
    ["meshopt compressed model on the web engine", "createAssetLoader"],
    ["compressed texture upload BC7", "createAssetLoader"],
    ["range request ktx2 mips", "createAssetLoader"],
  ])("finds '%s' among the first three results (PRD-860)", (query, symbol) => {
    const top = searchResults(query, workspaceManifest)
      .slice(0, 3)
      .map((result) => result.symbol);
    expect(top).toContain(symbol);
  });

  it.each([
    ["godrays", "godrays"],
    ["traa", "traa"],
    ["mergeParts", "mergeParts"],
    ["request the godrays stage for this scene", "godrays"],
  ])("finds '%s' by the symbol name the manifest exports", (query, symbol) => {
    expect(searchResults(query, workspaceManifest)[0]?.symbol).toBe(symbol);
  });

  /**
   * Spelling a name is a lead in proportion to how much of the request the name accounts for. `view`
   * is also a symbol, so a camera request that says "view" in passing ranks it below the camera it
   * asks for; it does not lead.
   */
  it("does not answer a request with a common word that also names a symbol", () => {
    const results = searchResults(
      "first person view with a weapon held in the hand",
      workspaceManifest,
    );
    expect(results[0]?.symbol).not.toBe("View");
  });

  /**
   * A request that spells a node's name inside a sentence is asking for that node. The name channel
   * matched only whole-query equality once, so `GPUParticles3D sparks` and `Area3D trigger` fell
   * back to situation scoring and missed the node the request named outright.
   */
  it.each([
    ["GPUParticles3D sparks", "GPUParticles3D"],
    ["Area3D trigger", "Area3D"],
    ["CharacterBody3D movement", "CharacterBody3D"],
    ["RigidBody3D crate", "RigidBody3D"],
    ["NavigationAgent3D chase", "NavigationAgent3D"],
    ["enable ssgi", "ssgi"],
    ["use rapier", "rapier"],
    ["add atmosphere", "Atmosphere"],
    ["use addInSlices for loading", "addInSlices"],
    ["check isMobile", "isMobile"],
  ])("finds '%s' when the request spells the node name", (query, symbol) => {
    expect(searchResults(query, workspaceManifest)[0]?.symbol).toBe(symbol);
  });

  /**
   * A one-word name is also an ordinary English word. Spelled inside a longer request it must not
   * displace the mechanic the request is about: `View` is a React rectangle, `scene`, `depth`,
   * `velocity` and `connect` are `three/tsl` buffers and a transport. The word has to hold a real
   * share of the request, and it has to be rare in the name index, or the row is a wrong lead.
   */
  it.each([
    ["camera follows the player with a third person view", "View"],
    ["the enemy velocity should push the player back when hit", "velocity"],
    ["make the water depth fog darker underwater", "depth"],
    ["make the scene feel foggy and moody", "Scene"],
  ])("does not answer '%s' with the ordinary word '%s'", (query, symbol) => {
    expect(searchResults(query, workspaceManifest)[0]?.symbol).not.toBe(symbol);
  });

  it("keeps a one-word name that holds the request", () => {
    expect(searchResults("add godrays", workspaceManifest)[0]?.symbol).toBe("godrays");
    expect(searchResults("enable ssgi", workspaceManifest)[0]?.symbol).toBe("ssgi");
    expect(searchResults("use rapier", workspaceManifest)[0]?.symbol).toBe("rapier");
  });

  /** Spelling `characterbody3d` or `Area3D` as words means the same node as the camel case. */
  it.each([
    ["character body 3d movement", "CharacterBody3D"],
    ["area 3d trigger", "Area3D"],
    ["gpu particles trailing the runner", "GPUParticles3D"],
  ])("finds '%s' spelled as words", (query, symbol) => {
    expect(searchResults(query, workspaceManifest)[0]?.symbol).toBe(symbol);
  });

  /**
   * The row has to equal the detail minus its situations and aliases, or the authoring rule still
   * forces a detail call per hit: `signature` was the only field those calls added.
   */
  it("answers a search row with the signature, overrides and deprecations detail carries", () => {
    const merged = searchResults("merge static meshes into one mesh", workspaceManifest).find(
      (result) => result.symbol === "mergeParts",
    );
    expect(merged?.signature.length).toBeGreaterThan(0);
    expect(merged?.overrides?.join(" ")).toContain("color");

    const body = searchResults(
      "move a character with collision against the level",
      workspaceManifest,
    ).find((result) => result.symbol === "CharacterBody3D");
    expect(body?.deprecated?.join(" ")).toContain("world");
  });

  it("finds the batching and particle capabilities a runner request names outright", () => {
    const results = searchResults(
      "an endless runner where procedurally generated track chunks stream toward the player, obstacles repeat as thousands of identical instanced blocks, dust particles trail behind, and the camera shakes on a near miss",
      workspaceManifest,
      "request",
    );

    expect(results.map((result) => result.symbol)).toEqual(
      expect.arrayContaining(["CameraShake", "GPUParticles3D", "InstancedBatch"]),
    );
  });

  /**
   * The batching situation an author actually describes when a model arrives as many static pieces:
   * they do not know it is called `mergeParts`, they say "merge these meshes into one while keeping
   * the UVs and the normals that were authored". Before the situations named those words the search
   * answered with `lightmapPass` and `createThreeGeometry` and the author hand-wrote the merge.
   *
   * The original miss was a focused `mechanic` query, so that scope is asserted directly; `request`
   * is the same body over the complete-request scope so both surfaces stay covered.
   */
  it.each(["mechanic", "request"] as const)(
    "finds mergeParts for a static-mesh batching request in %s scope",
    (scope) => {
      const results = searchResults(
        "Merge multiple static Three.js meshes into one mesh per material while preserving texture UV coordinates and authored normals and baking object transforms",
        workspaceManifest,
        scope,
      );

      expect(results.map((result) => result.symbol)).toContain("mergeParts");
    },
  );

  it("finds an exported class when the request names one of its methods", () => {
    const results = searchResults(
      "track transforms in Scene.render using ctx.alpha for smooth between-step motion",
      workspaceManifest,
    );
    expect(results[0]?.symbol).toBe("Scene");
  });

  it("finds the joint and pointer capabilities a physics-puzzle request names outright", () => {
    const results = searchResults(
      "a physics puzzle room where the player drags crates with the mouse, swings a hinged pendulum weight on a joint to knock a ball loose, and wins when the ball rolls into a goal zone on the floor",
      workspaceManifest,
      "request",
    );

    expect(results.map((result) => result.symbol)).toEqual(
      expect.arrayContaining(["Area3D", "Joint3D", "RigidBody3D"]),
    );
  });

  /**
   * A rare word is not automatically the right word.
   *
   * Weighting a single distinctive token highly is what let `drag a crate … clicking on it` find
   * `PointerEvents3D` at all. It also let homonyms win outright: `cycle` (a walk cycle),
   * `health` (an asset health report), `guard` (a blank-frame capture guard) and `cone` (a
   * godray's cone) each appear in one or two situations, so each cleared the floor alone and
   * displaced answers the previous ranking got right. Agreement on several words has to beat
   * agreement on one rare word, or the search is confidently wrong exactly where it used to be
   * honestly silent.
   */
  it.each([
    ["a day and night cycle", "solarPosition", "AnimationPlayer"],
    ["a health bar that shows the player's damage", "publishUiState", "formatHealthReport"],
  ])("ranks %s above its homonym", (query, expected, homonym) => {
    const symbols = searchResults(query, workspaceManifest, "request").map(
      (result) => result.symbol,
    );
    const wanted = symbols.indexOf(expected);
    const wrong = symbols.indexOf(homonym);

    expect(wanted, `${expected} missing entirely for '${query}'`).toBeGreaterThanOrEqual(0);
    if (wrong >= 0) expect(wanted, `${homonym} outranked ${expected}`).toBeLessThan(wrong);
  });

  it("returns one compilable example for the plain-language zoom capability", async () => {
    const results = searchResults(
      "let the player zoom the camera with a wheel, pinch, or gamepad axis",
      workspaceManifest,
    );
    const zoom = results.find((result) => result.symbol === "defineGame");
    expect(zoom).toBeDefined();
    const example = zoom?.example ?? "";
    expect(example.match(/\bconst game\b/gu) ?? []).toHaveLength(1);

    const root = await makeTempDir("threenative-engine-mcp-zoom-example-");
    try {
      const file = path.join(root, "zoom-example.ts");
      await writeFile(
        file,
        [
          "declare const Play: unknown;",
          "declare function defineGame(config: unknown): unknown;",
          example,
          "",
        ].join("\n"),
      );
      const options: ts.CompilerOptions = {
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        noEmit: true,
        skipLibCheck: true,
        strict: true,
        target: ts.ScriptTarget.ES2022,
      };
      const program = ts.createProgram([file], options);
      const diagnostics = ts.getPreEmitDiagnostics(program);
      expect(
        diagnostics.map((diagnostic) =>
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        ),
      ).toEqual([]);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("answers that native image ray tracing is unavailable until readable output interop exists", () => {
    const results = searchResults("can I raytrace on native", workspaceManifest);
    const platform = results.find((result) => result.symbol === "getPlatform");
    expect(platform).toBeDefined();
    expect(platform?.constraints.join(" ")).toContain("ray tracing is unavailable on native");
    expect(platform?.constraints.join(" ")).toContain("buffer-to-texture copy-out interop exists");
    expect(platform?.constraints.join(" ")).toContain("traceRays");
  });

  it("answers that a native desktop host with ray tracing hardware traces ray batches", () => {
    const results = searchResults("can I raytrace on native", workspaceManifest);
    const platform = results.find((result) => result.symbol === "getPlatform");
    expect(platform?.constraints.join(" ")).toContain("mystralRT.traceRayBatch");
    expect(platform?.constraints.join(" ")).toContain("mystralRT.capabilities().rayBatch");
  });

  it("ranks attachToBone for holding a rifle in a character's right hand", () => {
    const results = searchResults("hold a rifle in a character's right hand", workspaceManifest);
    const attachmentIndex = results.findIndex((result) => result.symbol === "attachToBone");
    expect(attachmentIndex).toBeGreaterThanOrEqual(0);
    expect(attachmentIndex).toBeLessThan(3);
    const attachment = results[attachmentIndex];
    expect(attachment?.importPath).toBe("@threenative/core");
    expect(attachment?.example).toContain('attachToBone(character, "RightHand", rifle);');
    expect(attachment?.constraints.join(" ")).toContain(
      "when a request is to hold or attach a weapon to a hand, import and call `attachToBone` from `@threenative/core`",
    );
    expect(attachment?.constraints.join(" ")).toContain(
      "do not manually parent, position, or rotate the rifle",
    );
    expect(attachment?.constraints.join(" ")).toContain(
      "add a portable Three.js Bone named `RightHand`",
    );
  });

  it("returns attachment guidance for the exact full enemy task", () => {
    const results = searchResults(
      "Add an enemy that patrols the level, chases the player when it sees them, and holds a rifle in its right hand.",
      workspaceManifest,
    );
    const attachment = results.find((result) => result.symbol === "attachToBone");
    expect(results.slice(0, 3).map((result) => result.symbol)).toContain("attachToBone");
    expect(attachment?.importPath).toBe("@threenative/core");
    expect(attachment?.example).toContain('import { attachToBone } from "@threenative/core"');
    expect(attachment?.example).toContain('attachToBone(character, "RightHand", rifle);');
  });

  it("finds GroundSnap for a crowd that floats or is slow to ground", () => {
    const first = (query: string) =>
      searchCapabilities(query, workspaceManifest).results[0]?.symbol;
    expect(first("ground a horde of zombies")).toBe("GroundSnap");
    expect(first("keep an army of soldiers on the ground without a slow frame")).toBe("GroundSnap");
  });

  it("surfaces GroundSnap's enabled override in detail", () => {
    const detail = capabilityDetail("GroundSnap", workspaceManifest);
    expect(detail.overrides?.join(" ")).toMatch(/enabled/u);
    expect(detail.constraints.join(" ")).toContain("physics collider");
  });

  it("throws with the manifest path when the committed file is missing", async () => {
    const root = await makeTempDir("threenative-engine-mcp-missing-");
    try {
      const file = path.join(root, "capabilities.json");
      expect(() => loadCapabilityManifest(file)).toThrow(file);
      expect(() => searchCapabilities("enemy walks around a wall", file)).toThrow(file);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("throws with the manifest path when the committed file is unparseable", async () => {
    const root = await makeTempDir("threenative-engine-mcp-unparseable-");
    try {
      const file = path.join(root, "capabilities.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, "not json");
      expect(() => loadCapabilityManifest(file)).toThrow(file);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("rejects an entry that carries no usage example rather than answering with undefined", async () => {
    const root = await makeTempDir("threenative-engine-mcp-no-example-");
    try {
      const file = path.join(root, "capabilities.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        JSON.stringify({
          version: 2,
          notOwned: [],
          entries: [
            {
              symbol: "GroundSnap",
              package: "@threenative/core",
              importPath: "@threenative/core",
              kind: "class",
              signature: "class GroundSnap",
              summary: "Keeps a character's feet on the floor.",
              situations: ["keep a character's feet on the floor"],
              constraints: [],
            },
          ],
        }),
      );
      expect(() => loadCapabilityManifest(file)).toThrow("entry 0 is malformed");
      expect(() => searchCapabilities("feet on the floor", file)).toThrow("entry 0 is malformed");
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("prefers the manifest installed with @threenative/core over a committed project copy", async () => {
    // A committed copy drifts the moment the engine dependency moves; the installed package's
    // manifest is generated by the same build as the engine the game actually runs.
    const root = await makeTempDir("threenative-engine-mcp-installed-");
    try {
      const installed = path.join(
        root,
        "node_modules",
        "@threenative",
        "core",
        "capabilities.json",
      );
      await mkdir(path.dirname(installed), { recursive: true });
      await writeFile(installed, JSON.stringify({ entries: [], notOwned: [], version: 2 }));
      await writeFile(
        path.join(root, "capabilities.json"),
        JSON.stringify({ entries: [], notOwned: [], version: 2 }),
      );
      expect(defaultManifestPath(root)).toBe(installed);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("finds the installed manifest from a working directory nested under the project root", async () => {
    const root = await makeTempDir("threenative-engine-mcp-nested-");
    try {
      const installed = path.join(
        root,
        "node_modules",
        "@threenative",
        "core",
        "capabilities.json",
      );
      await mkdir(path.join(root, "src", "render"), { recursive: true });
      await mkdir(path.dirname(installed), { recursive: true });
      await writeFile(installed, JSON.stringify({ entries: [], notOwned: [], version: 2 }));
      expect(defaultManifestPath(path.join(root, "src", "render"))).toBe(installed);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("answers with the engine repository's own manifest when no installed package provides one", async () => {
    // Committed or absent, a bare project's copy loses to the repository manifest the running
    // server was built from — the same drift argument as the installed-package case.
    const root = await makeTempDir("threenative-engine-mcp-bare-");
    try {
      await writeFile(
        path.join(root, "capabilities.json"),
        JSON.stringify({ entries: [], notOwned: [], version: 2 }),
      );
      expect(defaultManifestPath(root)).toBe(path.resolve("packages/core/capabilities.json"));
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("ignores an ancestor node_modules symlink owned by another project", async () => {
    const root = await makeTempDir("threenative-engine-mcp-bare-link-");
    const other = await makeTempDir("threenative-engine-mcp-other-");
    try {
      const foreign = path.join(other, "@threenative", "core", "capabilities.json");
      await mkdir(path.dirname(foreign), { recursive: true });
      await writeFile(foreign, JSON.stringify({ entries: [], notOwned: [], version: 2 }));
      await symlink(other, path.join(root, "node_modules"), "dir");
      expect(defaultManifestPath(root)).toBe(path.resolve("packages/core/capabilities.json"));
    } finally {
      await rm(root, { force: true, recursive: true });
      await rm(other, { force: true, recursive: true });
    }
  });

  it("honours THREENATIVE_CAPABILITIES_MANIFEST over every default", async () => {
    const root = await makeTempDir("threenative-engine-mcp-override-");
    const previous = process.env.THREENATIVE_CAPABILITIES_MANIFEST;
    try {
      process.env.THREENATIVE_CAPABILITIES_MANIFEST = "/tmp/tn-explicit-manifest.json";
      expect(defaultManifestPath(root)).toBe("/tmp/tn-explicit-manifest.json");
    } finally {
      // `Reflect.deleteProperty` rather than `delete`: biome's lint, and a true removal — an
      // `undefined` assignment would coerce to the string "undefined" and read as an override.
      if (previous === undefined)
        Reflect.deleteProperty(process.env, "THREENATIVE_CAPABILITIES_MANIFEST");
      else process.env.THREENATIVE_CAPABILITIES_MANIFEST = previous;
      await rm(root, { force: true, recursive: true });
    }
  });

  it("rejects a structurally malformed manifest with the exact reason", async () => {
    const root = await makeTempDir("threenative-engine-mcp-malformed-");
    try {
      const file = path.join(root, "capabilities.json");
      const entry = {
        constraints: [],
        example: "const game = defineGame({});",
        importPath: "@threenative/core",
        kind: "class",
        package: "@threenative/core",
        signature: "class GroundSnap",
        situations: ["keep feet on the floor"],
        summary: "Feet meet floor.",
        symbol: "GroundSnap",
      };
      const entries = (overrides: Record<string, unknown>): string =>
        JSON.stringify({ entries: [{ ...entry, ...overrides }], notOwned: [], version: 2 });
      const cases: ReadonlyArray<[string, string, RegExp]> = [
        [
          "nonobject-root",
          "[]",
          /root must contain manifest version 2.*entries array.*notOwned array/u,
        ],
        [
          "nonnumeric-version",
          JSON.stringify({ entries: [entry], version: "1" }),
          /root must contain manifest version 2.*entries array.*notOwned array/u,
        ],
        [
          "entries-not-array",
          JSON.stringify({ entries: {}, notOwned: [], version: 2 }),
          /entries array/u,
        ],
        ["nonstring-symbol", entries({ symbol: 7 }), /entry 0 is malformed/u],
        ["nonstring-situations", entries({ situations: [1, 2] }), /entry 0 is malformed/u],
        ["nonstring-constraints", entries({ constraints: [false] }), /entry 0 is malformed/u],
        [
          "nonrecord-entry",
          JSON.stringify({ entries: [42], notOwned: [], version: 2 }),
          /entry 0 is malformed/u,
        ],
      ];
      for (const [name, content, expected] of cases) {
        await writeFile(file, content);
        expect(() => loadCapabilityManifest(file), name).toThrow(expected);
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("rejects a v2 manifest whose notOwned section is malformed", async () => {
    const root = await makeTempDir("threenative-engine-mcp-malformed-not-owned-");
    try {
      const file = path.join(root, "capabilities.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        JSON.stringify({
          entries: [],
          notOwned: [{ guidance: "write it in src/", id: "save-load", situations: [7] }],
          version: 2,
        }),
      );
      expect(() => loadCapabilityManifest(file)).toThrow("notOwned 0 is malformed");
      expect(() => searchCapabilities("save the player progress", file)).toThrow(
        "notOwned 0 is malformed",
      );
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("rejects a v1 manifest that has no notOwned section", async () => {
    const root = await makeTempDir("threenative-engine-mcp-v1-manifest-");
    try {
      const file = path.join(root, "capabilities.json");
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify({ entries: [], version: 1 }));
      expect(() => loadCapabilityManifest(file)).toThrow(/manifest version 2.*notOwned array/u);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
