import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { type IArmModule, loadGoldSet, reportArm } from "../../../scripts/capability-search-ab.js";
import { capabilityDetails, searchCapabilities } from "../src/index.js";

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
/** Weighted synonym expansion trades top-1 for fewer regressions; measured 0.733 / 0.933. */
const TUNING_RECALL_1 = 0.7;
const TUNING_RECALL_5 = 0.9;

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

  it("reaches the tuning recall floor through engine_search_capabilities", async () => {
    const tuning = await loadGoldSet(workspaceManifest, tuningFile);
    const report = reportArm(kitAwareArm, tuning, workspaceManifest, "dev");

    expect(report.rows).toBe(TUNING_ROWS);
    expect(report.recall1).toBeGreaterThanOrEqual(TUNING_RECALL_1);
    expect(report.recall5).toBeGreaterThanOrEqual(TUNING_RECALL_5);
  });
});
