import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const shapes = path.resolve("packages/create-threenative/templates/racing/src/render/shapes.ts");

// PRD-943: 17 traced bake scripts wrote their own cross-section sweep, and a bake script cannot
// import a kit's `src/`. The racing kit is the copy the engine now ships, so this is where the
// kit stops holding one: its stations stay, its math is the bake kit's.
describe("racing kit lofts through the bake kit (PRD-943)", () => {
  it("imports loftSections from @threenative/core/bake and keeps no copy of the sweep", async () => {
    const source = await readFile(shapes, "utf8");

    expect(source).toContain('from "@threenative/core/bake"');
    expect(source).toContain("loftSections(CAR_STATIONS)");
    expect(source).toContain("loftSections(CABIN_STATIONS)");
    // The stations are the kit's: every dimension still lives in this file.
    expect(source).toContain("const CAR_STATIONS: readonly ILoftSection[]");
    // The math is not: a copy would be a second loft to keep in step with the bake kit's.
    expect(source).not.toMatch(/function loftHull/u);
    expect(source).not.toContain("RING_SEGMENTS");
    expect(source).not.toContain("RING_SHARPNESS");
  });
});
