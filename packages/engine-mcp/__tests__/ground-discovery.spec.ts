import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { searchCapabilities } from "../src/index.js";

const manifest = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../core/capabilities.json",
);

describe("ground discovery", () => {
  it.each([
    "floor texture",
    "paving stones",
    "asphalt road surface",
    "cobblestone street",
    "muddy ground",
    "wooden floor",
    "realistic floor for my level",
    "garden path",
    "village street",
    "brick floor",
    "beach sand",
    "cracked desert ground",
    "puddles on the road",
    "my floor looks flat and boring",
  ])("answers '%s' with bakeGround first", (query) => {
    expect(searchCapabilities(query, manifest).results[0]?.symbol).toBe("bakeGround");
  });

  it.each([
    "cover a full field with one ground",
    "seamless repeating ground texture",
    "large plaza of cobbles",
    "endless ground",
  ])("answers '%s' with bakeGroundTexture first", (query) => {
    expect(searchCapabilities(query, manifest).results[0]?.symbol).toBe("bakeGroundTexture");
  });
});
