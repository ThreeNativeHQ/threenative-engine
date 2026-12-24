import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  GOLD_RELATIVE_PATH,
  type IArmModule,
  type IGoldRow,
  loadGoldSet,
  reportArm,
} from "../../../scripts/capability-search-ab.js";
import { capabilityDetails, searchCapabilities } from "../src/index.js";

const workspaceManifest = path.resolve("packages/core/capabilities.json");
const unseen2File = path.resolve(
  "packages/engine-mcp/__tests__/fixtures/search-unseen-requests-2.json",
);
const unseen1File = path.resolve(
  "packages/engine-mcp/__tests__/fixtures/search-unseen-requests.json",
);
const tuningFile = path.resolve(
  "packages/engine-mcp/__tests__/fixtures/search-tuning-requests.json",
);
const prdFile = path.resolve("docs/PRDs/done/PRD-1022-capability-search-recall-follow-up.md");
const goldFile = path.resolve(GOLD_RELATIVE_PATH);
const recallCorpusFile = path.resolve("scripts/fixtures/capability-recall/corpus.json");

const UNSEEN_GENRES = [
  "platformer",
  "shooter/fps",
  "kart/racing",
  "collectathon/adventure",
  "rain",
] as const;
const SEARCH_UNSEEN_2_COUNT = 30;
const SEARCH_UNSEEN_2_SHA256 = "e59b2643a25ae5aa1dcd1675b4ee988d97605704e6f203c4093f200325672c43";
/** Single honest measurement 2026-12-20 on commit 7dda1502a5: recall@1 0.567 (17/30), recall@5 0.700 (21/30), MRR 0.625; misses the 0.80 target. */
const SEARCH_UNSEEN_2_RECALL_1 = 0.55;
const SEARCH_UNSEEN_2_RECALL_5 = 0.7;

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

interface IManifestPhrases {
  readonly symbol: string;
  readonly situations: readonly string[];
  readonly aliases: readonly string[];
}

function findCopiedPhrases(
  rows: readonly IGoldRow[],
  entries: readonly IManifestPhrases[],
): string[] {
  const phrasesBySymbol = new Map<string, string[]>();
  for (const entry of entries) {
    const phrases = phrasesBySymbol.get(entry.symbol) ?? [];
    phrases.push(...entry.situations, ...entry.aliases);
    phrasesBySymbol.set(entry.symbol, phrases);
  }
  const copied: string[] = [];
  for (const row of rows) {
    const normalizedQuery = ` ${normalize(row.query)} `;
    for (const symbol of row.expect) {
      for (const phrase of phrasesBySymbol.get(symbol) ?? []) {
        const normalizedPhrase = normalize(phrase);
        if (
          normalizedPhrase.split(" ").length >= 2 &&
          normalizedQuery.includes(` ${normalizedPhrase} `)
        ) {
          copied.push(`${row.id}:${symbol}:${phrase}`);
        }
      }
    }
  }
  return copied;
}

describe("capability search unseen requests 2 (PRD-1022)", () => {
  it("holds 30 hand-labelled requests, six in each of five genres, with ids present in the manifest", async () => {
    const gold = await loadGoldSet(workspaceManifest, unseen2File);
    const raw = JSON.parse(await readFile(unseen2File, "utf8")) as {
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

    expect(gold.rows).toHaveLength(SEARCH_UNSEEN_2_COUNT);
    expect(raw.rows).toHaveLength(SEARCH_UNSEEN_2_COUNT);
    for (const genre of UNSEEN_GENRES) {
      expect(raw.rows.filter((row) => row.genre === genre)).toHaveLength(6);
    }
    expect(new Set(raw.rows.map((row) => row.genre))).toEqual(new Set(UNSEEN_GENRES));
    expect(unknown).toEqual([]);
  });

  it("keeps every query disjoint from PRD-865 gold, the recall corpus, PRD-1002 frozen and tuning sets, and manifest phrases", async () => {
    const gold = await loadGoldSet(workspaceManifest, unseen2File);
    const files = [goldFile, recallCorpusFile, unseen1File, tuningFile];
    const existingQueries = await Promise.all(
      files.map(
        async (file) =>
          (JSON.parse(await readFile(file, "utf8")) as { rows: readonly { query: string }[] }).rows,
      ),
    );
    const existing = new Set(existingQueries.flat().map((row) => normalize(row.query)));
    const overlaps = gold.rows
      .filter((row) => existing.has(normalize(row.query)))
      .map((row) => row.id);
    const manifest = JSON.parse(await readFile(workspaceManifest, "utf8")) as {
      entries: readonly IManifestPhrases[];
    };

    expect(overlaps).toEqual([]);
    expect(findCopiedPhrases(gold.rows, manifest.entries)).toEqual([]);
  });

  it("freezes all 30 rows by the sha256 recorded in the fixture and PRD-1022", async () => {
    const gold = await loadGoldSet(workspaceManifest, unseen2File);
    expect(gold.heldoutSha256).toBe(SEARCH_UNSEEN_2_SHA256);
    expect(await readFile(prdFile, "utf8")).toContain(gold.heldoutSha256);
  });

  it("measures top-1 and top-5 recall on the frozen set once and locks the honest floor", async () => {
    const gold = await loadGoldSet(workspaceManifest, unseen2File);
    const report = reportArm(kitAwareArm, gold, workspaceManifest, "heldout");

    expect(report.rows).toBe(SEARCH_UNSEEN_2_COUNT);
    expect(report.recall1).toBeGreaterThanOrEqual(SEARCH_UNSEEN_2_RECALL_1);
    expect(report.recall5).toBeGreaterThanOrEqual(SEARCH_UNSEEN_2_RECALL_5);
  });
});
