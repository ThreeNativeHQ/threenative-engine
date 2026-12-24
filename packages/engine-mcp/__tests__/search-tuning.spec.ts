import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type IArmModule, loadGoldSet, reportArm } from "../../../scripts/capability-search-ab.js";
import { capabilityDetails, capabilitySituationTokens, searchCapabilities } from "../src/index.js";

const workspaceManifest = path.resolve("packages/core/capabilities.json");
const tuningFile = path.resolve(
  "packages/engine-mcp/__tests__/fixtures/search-tuning-requests.json",
);
const unseenFile = path.resolve(
  "packages/engine-mcp/__tests__/fixtures/search-unseen-requests.json",
);
const goldFile = path.resolve("packages/engine-mcp/__tests__/fixtures/search-gold.json");
const recallCorpusFile = path.resolve("scripts/fixtures/capability-recall/corpus.json");

const TUNING_ROWS = 30;
/** Weighted synonym expansion trades top-1 for fewer regressions; measured 0.700 / 0.967. */
const TUNING_RECALL_1 = 0.7;
const TUNING_RECALL_5 = 0.9;
/** PRD-1022 combines PRD-1002's spent frozen set with the tuning set (60 rows, baseline 0.817 -> 0.883). */
const COMBINED_TUNING_RECALL_5 = 0.88;

const normalize = (query: string) =>
  query
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();

const arm: IArmModule = { capabilityDetails, searchCapabilities };
const kitAwareArm: IArmModule = {
  capabilityDetails: arm.capabilityDetails,
  searchCapabilities(situation, manifestFile, scope) {
    const response = arm.searchCapabilities(situation, manifestFile, scope);
    const kits = response.starterKits ?? [];
    if (kits.length === 0) return response;
    return {
      ...response,
      results: [
        ...kits.map((kit) => ({
          importPath: `starter-kit:${kit.name}`,
          matchedSituation: kit.name,
          score: 5,
          signature: "starter kit",
          symbol: kit.name,
        })),
        ...response.results,
      ],
    };
  },
};

describe("capability search tuning requests", () => {
  it("holds 30 labelled tuning requests disjoint from the frozen and gold sets", async () => {
    const tuning = await loadGoldSet(workspaceManifest, tuningFile);
    const unseen = await loadGoldSet(workspaceManifest, unseenFile);
    const searchGold = JSON.parse(await readFile(goldFile, "utf8")) as {
      rows: readonly { query: string }[];
    };
    const recallCorpus = JSON.parse(await readFile(recallCorpusFile, "utf8")) as {
      rows: readonly { query: string }[];
    };
    const existing = new Set(
      [...searchGold.rows, ...recallCorpus.rows, ...unseen.rows].map((row) => normalize(row.query)),
    );
    const overlaps = tuning.rows.filter((row) => existing.has(normalize(row.query)));

    expect(tuning.rows).toHaveLength(TUNING_ROWS);
    expect(overlaps).toEqual([]);
  });

  it("drops common grammar words and keeps inflection stems aligned", () => {
    expect(capabilitySituationTokens("the car at my speed")).toEqual(["car", "speed"]);
    expect(capabilitySituationTokens("build a 3D platform game")).toEqual(["3d", "platform"]);
    expect(capabilitySituationTokens("speeds")).toEqual(capabilitySituationTokens("speed"));
    expect(capabilitySituationTokens("swings")).toEqual(capabilitySituationTokens("swing"));
    expect(capabilitySituationTokens("springs")).toEqual(capabilitySituationTokens("spring"));
    expect(capabilitySituationTokens("feet")).toEqual(capabilitySituationTokens("foot"));
    expect(capabilitySituationTokens("focus")).toEqual(capabilitySituationTokens("focused"));
    expect(capabilitySituationTokens("smoothly")).toEqual(capabilitySituationTokens("smooth"));
    expect(capabilitySituationTokens("RigidBody3D constructor")).toEqual([
      "rigid",
      "body3",
      "constructor",
    ]);
    expect(capabilitySituationTokens("toString valueOf __proto__")).toEqual([
      "string",
      "valu",
      "proto",
    ]);
  });

  it("combines evidence across multiple situations and fields on tuning misses", () => {
    const pointer = searchCapabilities(
      "clicking on a chest should open it and let me drag items out",
      workspaceManifest,
    );
    expect(pointer.results.slice(0, 5).map((row) => row.symbol)).toContain("PointerEvents3D");

    const tracer = searchCapabilities(
      "I want to see a line streak through the air where each shot goes",
      workspaceManifest,
    );
    expect(tracer.results.slice(0, 5).map((row) => row.symbol)).toContain("TracerPool3D");

    const dust = searchCapabilities(
      "a puff of grit appears under my feet when I land from a jump",
      workspaceManifest,
    );
    expect(dust.results.slice(0, 5).map((row) => row.symbol)).toContain("GPUParticles3D");

    const character = searchCapabilities(
      "my character can only jump once, I want a second jump in the air",
      workspaceManifest,
    );
    expect(character.results.slice(0, 5).map((row) => row.symbol)).toContain("CharacterBody3D");
  });

  it("matches starter kits by title, words and blurb on whole-game asks without false positives", () => {
    const coastal = searchCapabilities(
      "a coastal weather study with clouds, wind, fog and wetness",
      workspaceManifest,
      "request",
    );
    expect(coastal.starterKits?.map((kit) => kit.name)).toContain("rain");

    const none = searchCapabilities("make a pirate game", workspaceManifest, "request");
    expect(none.starterKits).toBeUndefined();
    expect(none.verdict).toBe("none");
  });

  it("finds effect gaps through authored player vocabulary on the tuning requests", () => {
    const top = (query: string) =>
      searchCapabilities(query, workspaceManifest)
        .results.slice(0, 5)
        .map((row) => row.symbol);

    expect(top("the screen should jolt slightly whenever my character stomps a monster")).toContain(
      "CameraShake",
    );
    expect(top("a burst of blue flames shooting out the tailpipe when I hit turbo")).toContain(
      "createJetFlame",
    );
    expect(top("turn down the engine roar separately from the announcer voice")).toContain(
      "AudioBus",
    );
    const floating = top("wooden barrels should bob up and down on the river instead of sinking");
    expect(floating.some((symbol) => symbol === "Buoyancy3D" || symbol === "FluidForce3D")).toBe(
      true,
    );
    expect(top("a fiery blast of smoke and flames when a grenade blows up")).toContain(
      "createExplosionCloud",
    );
  });

  it("reaches the tuning recall floor through engine_search_capabilities", async () => {
    const tuning = await loadGoldSet(workspaceManifest, tuningFile);
    const report = reportArm(kitAwareArm, tuning, workspaceManifest, "dev");

    expect(report.rows).toBe(TUNING_ROWS);
    expect(report.recall1).toBeGreaterThanOrEqual(TUNING_RECALL_1);
    expect(report.recall5).toBeGreaterThanOrEqual(TUNING_RECALL_5);
  });

  it("raises combined 60-row PRD-1022 tuning recall above the PRD-1002 baseline", async () => {
    const tuning = await loadGoldSet(workspaceManifest, tuningFile);
    const spent = await loadGoldSet(workspaceManifest, unseenFile);
    const tuningReport = reportArm(kitAwareArm, tuning, workspaceManifest, "dev");
    const spentReport = reportArm(kitAwareArm, spent, workspaceManifest, "heldout");
    const combinedHits =
      tuningReport.results.filter((row) => row.rank >= 0 && row.rank < 5).length +
      spentReport.results.filter((row) => row.rank >= 0 && row.rank < 5).length;
    const combinedRecall5 = combinedHits / (tuningReport.rows + spentReport.rows);

    expect(combinedRecall5).toBeGreaterThanOrEqual(COMBINED_TUNING_RECALL_5);
  });
});
