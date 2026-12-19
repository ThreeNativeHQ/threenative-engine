// PRD-1021: an agent asking for a river that parts around rocks finds WaterBodies' obstacle current,
// not a hand-written flow field. Before PRD-1021 these searches returned no system that did it.
import path from "node:path";
import { describe, expect, it } from "vitest";
import { searchCapabilities } from "../src/index.js";

const manifest = path.resolve("packages/core/capabilities.json");

describe("river current around rocks discovery", () => {
  it.each([
    "river current bends around a rock",
    "foam trails behind rocks in a stream",
    "river rapids where foam is carried by the current around rocks and eddies shed behind a stone",
  ])("answers %j with WaterBodies first", (situation) => {
    const [top] = searchCapabilities(situation, manifest, "mechanic").results;
    expect(top?.symbol).toBe("WaterBodies");
    expect(top?.importPath).toBe("@threenative/core/world");
  });
});
