import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

it.runIf(process.platform === "linux")(
  "opens the V8 window at a fixed size, so a window manager cannot fit it to the work area",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "tn-cold-wm-"));
    try {
      // A resizable window on a panel-bearing desktop is shrunk to the work area: 1920x1046.
      const launcher = join(dir, "play");
      writeFileSync(
        launcher,
        `#!/bin/sh
h=1046; [ "$TN_PLAYER_RESIZABLE" = 0 ] && h=1080
echo "[WebGPU] Adapter: NVIDIA GeForce RTX 2080"
echo "ready: runtime v8, 1920x$h, mailbox off"
echo "TN_PLAYER_FIRST_PRESENT: runtime v8"
exec sleep 5
`,
        { mode: 0o755 },
      );
      const plan = { scenario: { viewport: { width: 1920, height: 1080 } }, env: {} };
      const cold = await coldLaunch({ arm: "v8", launcher, plan });
      expect(cold.marker).toBe("TN_PLAYER_FIRST_PRESENT: runtime v8");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
