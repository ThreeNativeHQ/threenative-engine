import { expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { coldLaunch, coldMarker } from "../spikes/scriptc/cold.mjs";

it("requires the selected player's first surface presentation, not attachment or compilation", () => {
  const viewport = { width: 1920, height: 1080 };
  expect(coldMarker("v8", viewport)).toBe("TN_PLAYER_FIRST_PRESENT: runtime v8");
  expect(coldMarker("scriptw", viewport)).toBe("TN_SCRIPTW_PRESENT 1920x1080");
  expect(() => coldMarker("other", viewport)).toThrow(/TN_COLD_ARM/);
});

it.runIf(process.platform === "linux")(
  "rejects a clean exit that never presented a frame",
  async () => {
    const plan = { scenario: { viewport: { width: 1280, height: 720 } }, env: {} };
    await expect(coldLaunch({ arm: "v8", launcher: "/bin/true", plan })).rejects.toThrow(
      /TN_COLD_MISSING_PRESENT/,
    );
  },
);
