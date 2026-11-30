// PRD-947 phase 1: an agent asking for pool caustics finds the Clearwater module that already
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

  it("finds closed pool walls and a ball's volume displacement from a gameplay request", () => {
    const response = searchCapabilities(
      "drop a ball into a pool and the water rises",
      manifest,
      "mechanic",
    );
    const pool = response.results.find(({ symbol }) => symbol === "RippleField");
    expect(pool?.importPath).toBe("@threenative/core");
    expect(pool?.overrides?.join(" ")).toContain('boundary: "reflect"');
    expect(pool?.example).toContain(".displace(");
    const walls = searchCapabilities(
      "reflect water rings off the walls of a closed pool",
      manifest,
      "mechanic",
    );
    expect(walls.results[0]?.symbol).toBe("RippleField");
  });
});
