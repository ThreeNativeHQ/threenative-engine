import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// @ts-expect-error The spike uses an ESM generator without declaration files.
import { runAudit } from "../spikes/scriptc/audit-api-surface.mjs";

const scriptwSrc = process.env.SCRIPTW_SRC ?? join(homedir(), ".cache/scriptw-spike/src");

describe("Scriptw native API parity audit", () => {
  it("matches C++ TSL surface and has zero ABI/null/downcast strict traps", async () => {
    const report = await runAudit({ noNativeDump: true, noLayer5: true });

    expect(report.layer2.invalidScriptwOps_2A).toEqual([]);
    expect(report.layer2.missingFromScriptw_2B.cppConstants).toEqual([]);
    expect(report.layer2.missingFromScriptw_2B.cppFunctionsAndEffects).toEqual([]);
    expect(report.layer2.missingFromScriptw_2B.cppMethods).toEqual([]);

    if (existsSync(join(scriptwSrc, "scripts/bindings/generate.mjs"))) {
      expect(report.summary.layer1_generatedOk).toBe(true);
      expect(report.strictFailures).toEqual([]);
      expect(report.summary.layer1A_crashTraps).toBe(0);
      expect(report.summary.layer1C_downcastAndNullTraps).toBe(0);
      expect(report.summary.layer2A_invalidTslOps).toBe(0);
    }
    // The audit walks the native TSL surface; a quiet tn-local run measured 28 s, so 30 s was a
    // schedule and one loaded runner timed it out. Keep headroom for the hang detector.
  }, 180_000);
});
