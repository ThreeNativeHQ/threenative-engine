// PRD-943 phase 1: an agent asking for pool caustics finds the Clearwater module that already
// ships them. Before this spec the search answered "none" with no guidance, so an agent would
// hand-write a caustic pass the template already carries.
import path from "node:path";
import { describe, expect, it } from "vitest";
import { searchCapabilities } from "../src/index.js";

const manifest = path.resolve("packages/core/capabilities.json");

describe("pool caustics discovery", () => {
  it("points 'caustics on a pool floor' at the Clearwater installer", () => {
    const response = searchCapabilities("caustics on a pool floor", manifest, "mechanic");
    expect(response.guidance).toContain("template-assets/clearwater/install.mjs");
    expect(response.guidance).toContain("createClearwater");
  });
});
