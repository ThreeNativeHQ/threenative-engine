import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { paintGround } from "../templates/rts/src/render/ground.js";

it("paints the same battlefield, and visits only the texels near a road", () => {
  // The painter runs on the main thread behind the loading screen. Its first version measured every
  // texel in the box around each road segment: about 3 million distances for 4 short roads.
  const { hypot } = Math;
  let distances = 0;
  Math.hypot = (...values) => {
    distances++;
    return hypot(...values);
  };
  try {
    const { data } = paintGround().image;
    const digest = createHash("sha256")
      .update(data as Uint8Array)
      .digest("hex");
    // A new colour, width or road changes this on purpose: look at the map, then record the new value.
    expect(digest).toBe("c364c01a7e7960844fb04e5fa7d030d72b1f024c554000f43c5eaa5b8836bfe2");
  } finally {
    Math.hypot = hypot;
  }
  expect(distances).toBeLessThan(1_000_000);
});
