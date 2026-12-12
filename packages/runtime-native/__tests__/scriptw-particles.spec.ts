import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
// @ts-expect-error The spike has no declarations.
import { stageParticles } from "../spikes/scriptc/particles.mjs";

const core = resolve(import.meta.dirname, "../../core/src");
const source = (name: string) => {
  const path = join(core, `${name}.ts`);
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true)
    .statements;
};

// V8 culls an emitter that stays outside the view: it measures bounds on the GPU, pauses after
// graceSeconds, and a paused emitter never resets its per-frame spawn count, so later bursts
// clamp (Kart's sparkWhite stopped at 512 on V8 and reached 1074 on Scriptw before the port).
it("ports GPUParticles3D view culling instead of refusing its options", () => {
  const out = makeTempDirSync("scriptw-particles-");
  stageParticles(out, source);
  const code = readFileSync(join(out, "particles.ts"), "utf8");
  expect(code).not.toContain("TN_PARTICLES_UNSUPPORTED");
  expect(code).toContain("__boundsInView(camera, bounds");
  expect(code).toContain("foldBounds");
  expect(code).toMatch(/get cull\(\)/);
  expect(code).toContain("process(camera?: Camera, simulatedSeconds?: number)");
  // Scriptw's Loop has no stride: the reduction walks the lanes in guarded steps.
  expect(code).toContain("Math.ceil(amount / LANES)");
  expect(code).not.toContain("update: LANES");
  const parts = readFileSync(join(import.meta.dirname, "../spikes/scriptc/parts.ts"), "utf8");
  expect(parts).toContain('invoke(this.handle, "__boundsInView", 3)');
});

it("keeps authored visibility separate from temporary culling and uses simulated seconds", () => {
  const out = makeTempDirSync("scriptw-particle-hide-");
  stageParticles(out, source);
  const code = readFileSync(join(out, "particles.ts"), "utf8");
  expect(code).toContain("this.#authoredVisible = value");
  expect(code).toContain("this.#authoredVisible && !this.#hiddenByCull");
  const runtime = readFileSync(
    join(import.meta.dirname, "../spikes/scriptc/kit-runtime.ts"),
    "utf8",
  );
  expect(runtime).toContain("emitter.process(this.ctx.camera, this.ctx.simulatedTime)");
});
