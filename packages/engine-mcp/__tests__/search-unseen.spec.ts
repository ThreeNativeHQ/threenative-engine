import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  GOLD_RELATIVE_PATH,
  type IArmModule,
  loadGoldSet,
  reportArm,
} from "../../../scripts/capability-search-ab.js";
import { capabilityDetails, searchCapabilities } from "../src/index.js";

const workspaceManifest = path.resolve("packages/core/capabilities.json");
const unseenFile = path.resolve(
  "packages/engine-mcp/__tests__/fixtures/search-unseen-requests.json",
);
const prdFile = path.resolve(
  "docs/PRDs/done/PRD-1002-capability-search-recall-on-unseen-requests.md",
);
const goldFile = path.resolve(GOLD_RELATIVE_PATH);
const recallCorpusFile = path.resolve("scripts/fixtures/capability-recall/corpus.json");

const UNSEEN_GENRES = [
  "platformer",
  "shooter/fps",
  "kart/racing",
  "collectathon/adventure",
  "rain",
] as const;
const SEARCH_UNSEEN_COUNT = 30;
const SEARCH_UNSEEN_SHA256 = "c9ebfd7bfdd4ed5f8248ad1cb3983b1bdb88bf0f31b4c5db1b42e0a25eef5344";
/** Honest measurement 2026-12-16 after removing frozen-set-only synonyms and weighting tuning-set expansion: recall@1 0.433, recall@5 0.700 (21/30); the 0.80 target is missed. */
const SEARCH_UNSEEN_RECALL_1 = 0.4;
const SEARCH_UNSEEN_RECALL_5 = 0.7;

const normalize = (query: string) =>
  query
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();

const arm: IArmModule = { capabilityDetails, searchCapabilities };

/**
 * The tool payload lists starter kits before mechanic rows. Folding them into `results` lets the
 * unchanged PRD-865 `reportArm` rank a kit expectation like the lead answer an agent sees.
 */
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

describe("capability search unseen requests", () => {
  it("holds 30 hand-labelled requests, six in each of five genres, with ids present in the manifest", async () => {
    const gold = await loadGoldSet(workspaceManifest, unseenFile);
    const raw = JSON.parse(await readFile(unseenFile, "utf8")) as {
      rows: readonly { genre?: unknown }[];
    };
    const manifest = JSON.parse(await readFile(workspaceManifest, "utf8")) as {
      entries: readonly { symbol: string }[];
      starterKits?: readonly { name: string }[];
    };
    const known = new Set([
      ...manifest.entries.map((entry) => entry.symbol),
      ...(manifest.starterKits ?? []).map((kit) => kit.name),
    ]);
    const unknown = gold.rows.flatMap((row) =>
      row.expect.filter((id) => !known.has(id)).map((id) => `${row.id}:${id}`),
    );

    expect(gold.rows).toHaveLength(SEARCH_UNSEEN_COUNT);
    expect(raw.rows).toHaveLength(SEARCH_UNSEEN_COUNT);
    for (const genre of UNSEEN_GENRES) {
      expect(raw.rows.filter((row) => row.genre === genre)).toHaveLength(6);
    }
    expect(new Set(raw.rows.map((row) => row.genre))).toEqual(new Set(UNSEEN_GENRES));
    expect(unknown).toEqual([]);
  });

  it("keeps every unseen query disjoint from PRD-865's gold set and the recall corpus", async () => {
    const gold = await loadGoldSet(workspaceManifest, unseenFile);
    const searchGold = JSON.parse(await readFile(goldFile, "utf8")) as {
      rows: readonly { query: string }[];
    };
    const recallCorpus = JSON.parse(await readFile(recallCorpusFile, "utf8")) as {
      rows: readonly { query: string }[];
    };
    const existing = new Set(
      [...searchGold.rows, ...recallCorpus.rows].map((row) => normalize(row.query)),
    );
    const overlaps = gold.rows
      .filter((row) => existing.has(normalize(row.query)))
      .map((row) => row.id);

    expect(overlaps).toEqual([]);
  });

  it("freezes all 30 rows by the sha256 recorded in the fixture and PRD-1002", async () => {
    const gold = await loadGoldSet(workspaceManifest, unseenFile);
    expect(gold.heldoutSha256).toBe(SEARCH_UNSEEN_SHA256);
    expect(await readFile(prdFile, "utf8")).toContain(gold.heldoutSha256);
  });

  it("measures top-1 and top-5 recall on the frozen set with the PRD-865 eval path and locks the floor", async () => {
    const gold = await loadGoldSet(workspaceManifest, unseenFile);
    const report = reportArm(kitAwareArm, gold, workspaceManifest, "heldout");

    expect(report.rows).toBe(SEARCH_UNSEEN_COUNT);
    expect(report.recall1).toBeGreaterThanOrEqual(SEARCH_UNSEEN_RECALL_1);
    expect(report.recall5).toBeGreaterThanOrEqual(SEARCH_UNSEEN_RECALL_5);
  });
});
