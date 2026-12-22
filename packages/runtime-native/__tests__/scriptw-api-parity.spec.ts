import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// @ts-expect-error The spike uses an ESM generator without declaration files.
import * as auditApiSurface from "../spikes/scriptc/audit-api-surface.mjs";

const {
  parseCanvasCpp,
  parseCppTslSurface,
  parseGeneratedBindings,
  readStagedBridgeText,
  runAudit,
} = auditApiSurface;

const scriptwSrc = process.env.SCRIPTW_SRC ?? join(homedir(), ".cache/scriptw-spike/src");

describe("Scriptw native API parity audit", () => {
  it("matches C++ TSL surface and has zero ABI/null/downcast strict traps", async () => {
    const report = await runAudit({ noNativeDump: true, noLayer5: true });

    expect(report.layer2.invalidScriptwOps_2A).toEqual([]);
    expect(report.layer2.missingFromScriptw_2B.cppConstants).toEqual([]);
    expect(report.layer2.missingFromScriptw_2B.cppFunctionsAndEffects).toEqual([]);
    expect(report.layer2.missingFromScriptw_2B.cppMethods).toEqual([]);

    expect(report.strictFailures).toEqual([]);
    expect(report.summary.layer1A_crashTraps).toBe(0);
    expect(report.summary.layer1C_downcastAndNullTraps).toBe(0);
    expect(report.summary.layer2A_invalidTslOps).toBe(0);
    expect(report.summary.layer3_skiaCanvasMissing).toBe(0);
    expect(parseCppTslSurface().methods.has("renderOutput")).toBe(true);
    expect(report.layer2.stubbedScriptwExports.refused).toEqual(
      expect.arrayContaining(["ssgi", "context", "velocity"]),
    );
    expect(report.layer2.stubbedScriptwExports.noop).toEqual(
      expect.arrayContaining(["godrays", "setPBO", "sharpen"]),
    );
    expect(
      report.layer4["@threenative/backend"]["@threenative/backend"].totalExports,
    ).toBeGreaterThan(0);

    const hasScriptw = existsSync(join(scriptwSrc, "scripts/bindings/generate.mjs"));
    if (hasScriptw) expect(report.summary.layer1_generatedOk).toBe(true);
    expect(report.summary.layer1C_skippedChecks).toEqual(
      hasScriptw ? [] : ["catalog_patch_subclass_gap", "adoptMaterial_missing_subclass"],
    );
    // The audit walks the native TSL surface; a quiet tn-local run measured 28 s, so 30 s was a
    // schedule and one loaded runner timed it out. Keep headroom for the hang detector.
  }, 180_000);

  it("parses generated memberNumbers, Euler order, and arrayNumbers bindings", () => {
    const names = [
      "alpha",
      "beta",
      "gamma",
      "rotation.x",
      "rotation.y",
      "rotation.z",
      "rotation.order",
      "elements",
    ].join("\u0000");
    const parsed = parseGeneratedBindings(`
names(${JSON.stringify(names)});
class Probe {
  constructor() {
    memberNumbers(this.handle, 0, 3);
    memberNumbers(this.handle, 3, 3);
    arrayNumbers(this.handle, 7, 16);
    arrayNumbers(this.handle, "directArray", 4);
  }
}
`);
    const probe = parsed.classes.Probe;
    expect(probe).toBeDefined();
    const expectedKeys = [
      "alpha",
      "beta",
      "gamma",
      "rotation.x",
      "rotation.y",
      "rotation.z",
      "rotation.order",
      "elements",
      "directArray",
    ];
    expect(probe.gets.map((entry: { key: string }) => entry.key)).toEqual(expectedKeys);
    expect(probe.sets.map((entry: { key: string }) => entry.key)).toEqual(expectedKeys);
    for (const key of [
      "alpha",
      "beta",
      "gamma",
      "rotation.x",
      "rotation.y",
      "rotation.z",
      "elements",
      "directArray",
    ]) {
      expect(probe.gets.find((entry: { key: string }) => entry.key === key)?.numeric).toBe(true);
    }
    expect(
      probe.gets.find((entry: { key: string }) => entry.key === "rotation.order")?.numeric,
    ).toBe(false);
  });

  it("attributes canvas.cpp bindings to the correct classes", () => {
    const classes = parseCanvasCpp();
    const ctx = classes.CanvasRenderingContext2D;
    expect(ctx.constructor).toBe(false);
    expect(ctx.getters.has("image.data")).toBe(false);
    expect(ctx.setters.has("__canvas")).toBe(false);
    for (const name of ["Texture", "CanvasTexture"]) {
      const cls = classes[name];
      expect(cls.constructor).toBe(true);
      expect(cls.getters.has("image.data")).toBe(true);
      expect(cls.setters.has("__canvas")).toBe(true);
    }
    expect(classes.Data3DTexture.getters.has("image.data")).toBe(true);
  });

  it("stages only runtime bridge text without comments or replaced literals", () => {
    const text = readStagedBridgeText();
    expect(text).not.toMatch(/\bMatrixWorldPass\b/);
    expect(text).not.toMatch(/\bFlightModel\b/);
    expect(text).not.toMatch(/\bISoftBodyCollision\b/);
  });
});
