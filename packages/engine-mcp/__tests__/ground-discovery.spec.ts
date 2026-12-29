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
  ])("answers '%s' with bakeGround first", (query) => {
    expect(searchCapabilities(query, manifest).results[0]?.symbol).toBe("bakeGround");
  });
});
