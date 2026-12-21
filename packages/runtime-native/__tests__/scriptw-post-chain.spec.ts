import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * PRD-976 parity: V8 draws the world pass with the renderer's MSAA and builds its chain from the
 * engine's own SSRNode and SMAANode (a roughness mip chain, then SMAA last). Scriptw drew the world
 * unsampled, marched a hand-written TSL reflection and ran no post AA, so its pass list lacked
 * `aux` and the `post` mip passes V8 reports. Both arms take the one native path.
 */
const read = (file: string) =>
  readFileSync(path.resolve("packages/runtime-native/spikes/scriptc", file), "utf8");
const runtime = read("kit-runtime.ts");
const tsl = read("tsl.mjs");
const contact = runtime.slice(
  runtime.indexOf("class ContactPass"),
  runtime.indexOf("class ExposurePass"),
);

describe("Scriptw post chain matches the V8 path", () => {
  it("draws the world with the renderer's 4x multisampling whatever the look's pass samples say", () => {
    expect(contact).toContain("this.samples = 4;");
    expect(contact).not.toContain("preset.samples");
    // Rain uses only an authored effect and AA. It still needs the multisampled world resolve.
    expect(runtime).toMatch(/stages\.length > 0\s*\? new ContactPass/);
  });
  it("builds reflections from the native SSRNode, not the TSL march", () => {
    expect(contact).toContain('ssr(base, postTexture("depth")');
    expect(contact).not.toContain("reflections(\n");
    expect(runtime).not.toContain('reflections,\n} from "./screen.js"');
    expect(tsl).toContain('tslCall("ssr"');
  });
  it("ends the chain with the native SMAANode, as the antialias stage does", () => {
    expect(runtime).toContain("smaa(convertToTexture(");
    expect(tsl).toContain('tslCall("smaa"');
    expect(runtime).toContain('stages.push("antialias")');
  });
  it("reports the chain stages as V8 does, with no exposure entry", () => {
    expect(runtime).toContain("      stages,\n      exposure: auto ? meter");
  });
});

it("feeds the finished quad including authored effects to the native AA graph", () => {
  expect(contact).not.toContain("this.smooth(lit)");
  const update = runtime.slice(runtime.indexOf("this.contact?.draw()"));
  expect(update).toMatch(
    /finalMaterial = this\.authored\.material;[\s\S]*this\.quad\.material = finalMaterial;[\s\S]*playerSetPostGraph\(this\.aaGraph\.nodeId\)/,
  );
});

it("keeps one world graph and shadow cache when the exposure history changes", () => {
  expect(runtime).toContain("this.historyIndex.value = this.index");
  expect(runtime).toContain("this.historyIndex.equal(0).select(");
  expect(runtime).not.toContain("this.contact?.draw(this.index)");
  expect(runtime).not.toContain("this.resolve[this.index]");
});

it("meters the previous HDR world without projecting the scene twice per frame", () => {
  expect(runtime).toContain('this.material(postTexture("scene"))');
  expect(runtime).toContain("if (!meter.reuseWorld())");
  expect(runtime).toContain("if (!this.history.length && !this.local) return true;");
});
