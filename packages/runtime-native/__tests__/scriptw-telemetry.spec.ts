import { expect, it } from "vitest";
// @ts-expect-error The spike runner is plain ESM JavaScript without declarations.
import { holeEvent, scrub } from "../spikes/scriptc/telemetry.mjs";

it("reports a Scriptw player fault and skips the informational TN_ lines", () => {
  expect(
    holeEvent(
      "Unhandled promise rejection: TypeError: null is not representable in the target union",
      "run",
    ),
  ).toEqual({
    code: "TN_SCRIPTW_UNCAUGHT",
    message: "TypeError: null is not representable in the target union",
  });
  expect(holeEvent("Unhandled promise rejection: Error: TN_PLAYER_CHECKPOINTS", "run")?.code).toBe(
    "TN_PLAYER_CHECKPOINTS",
  );
  expect(
    holeEvent("TN_NATIVE_GLTF_IMAGE_UNSUPPORTED /home/me/game/public/x.glb: map on Roof", "run"),
  ).toEqual({
    code: "TN_NATIVE_GLTF_IMAGE_UNSUPPORTED",
    message: "TN_NATIVE_GLTF_IMAGE_UNSUPPORTED <path>: map on Roof",
  });
  expect(holeEvent("TN_AUDIO_CUE vo-intro-ramp 69613.42", "run")).toBeUndefined();
  expect(holeEvent("TN_FRAME_BUDGET {}", "run")).toBeUndefined();
  expect(holeEvent("frame 60 pixels 1234", "run")).toBeUndefined();
});

it("scrubs paths, URLs, emails and long numbers, capped at 200 characters", () => {
  expect(scrub("at https://x.dev/a b@c.io /tmp/a/b 123456")).toBe("at <url> <email> <path> <n>");
  expect(scrub("x".repeat(300))).toHaveLength(200);
});
