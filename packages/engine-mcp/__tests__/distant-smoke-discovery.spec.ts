import path from "node:path";
import { describe, expect, it } from "vitest";
import { searchCapabilities } from "../src/index.js";

const manifest = path.resolve("packages/core/capabilities.json");

describe("distant smoke discovery", () => {
  it.each([
    "smoke column rising on the horizon",
    "distant smoke",
    "smoke from a burning village far away",
    "smoke over a battlefield in the background",
    "smoke from a factory chimney on the skyline",
  ])("puts createDistantSmoke first for %j", (situation) => {
    const [first] = searchCapabilities(situation, manifest, "mechanic").results;
    expect(first?.symbol).toBe("createDistantSmoke");
  });

  it("leaves smoke that the player walks through to createSmoke", () => {
    const [first] = searchCapabilities("createSmoke", manifest, "mechanic").results;
    expect(first?.symbol).toBe("createSmoke");
  });
});
