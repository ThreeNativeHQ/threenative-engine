import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { singlePageHtml } from "../../packages/threenative/scripts/single-page.mjs";
import { parityProblems, scenarioResults } from "../engine-page-gate.js";

// PRD-967: the page passes only if every scenario passes on the project and on the page.
const summary = (scenario: string, pass: boolean) =>
  `{"scenarioSummary":{"diagnostics":[],"failed":[],"frames":10,"pass":${pass},"scenario":"${scenario}","totalMs":1}}`;

describe("engine page gate", () => {
  it("reads each scenario's result from the playtest summary", () => {
    const output = [summary("jump", true), "noise", summary("sky", false)].join("\n");
    expect([...scenarioResults(output)]).toEqual([
      ["jump", true],
      ["sky", false],
    ]);
  });

  it("passes only when both sides pass the same scenarios", () => {
    const both = new Map([
      ["jump", true],
      ["sky", true],
    ]);
    expect(parityProblems(both, new Map(both))).toEqual([]);
    expect(parityProblems(both, new Map([["jump", true]]))).toEqual([
      "sky did not run on the page",
    ]);
    expect(
      parityProblems(
        both,
        new Map([
          ["jump", true],
          ["sky", false],
        ]),
      ),
    ).toEqual(["sky passes on the project but fails on the page"]);
    expect(parityProblems(new Map(), new Map())).toEqual(["the project ran no scenario"]);
    expect(parityProblems(new Map([["jump", false]]), new Map([["jump", false]]))).toEqual([
      "jump fails on the project",
    ]);
  });

  it("writes one page: absolute import map, game assets base, inline game", () => {
    const html = singlePageHtml({
      folderUrl: "https://cdn.example/npm/threenative@1.0.0/dist/engine/",
      importMap: { imports: { three: "./three.mjs" } },
      css: "body{margin:0}",
      js: 'import * as THREE from "three"; const s = "</script>";',
    });
    expect(html).toContain(
      '"three": "https://cdn.example/npm/threenative@1.0.0/dist/engine/three.mjs"',
    );
    expect(html).toContain(
      '<base href="https://cdn.example/npm/threenative@1.0.0/dist/engine/game/">',
    );
    expect(html).toContain('const s = "<\\/script>";');
    expect(html.match(/<\/script>/gu)).toHaveLength(3);
    // A load failure says which stage failed instead of a blank page (done-when 3).
    expect(html).toContain('<p id="tn-status" role="status">Starting ThreeNative.');
    expect(html).toContain("ThreeNative did not load from https://cdn.example/");
    expect(html).toContain('"The game did not start: " + event.message');
    expect(html.indexOf('document.getElementById("tn-status")?.remove();')).toBeLessThan(
      html.indexOf("import * as THREE"),
    );
  });

  it("declares the standalone init record in the engine-folder core entry", () => {
    const entry = readFileSync(
      path.resolve(import.meta.dirname, "../../packages/threenative/engine-src/core.js"),
      "utf8",
    );
    expect(entry).toMatch(/from "@threenative\/core"/u);
    const statement = entry.match(/globalThis\.__TN_INIT__\s*\?\?=\s*\{[\s\S]*?\};/u)?.[0] ?? "";
    expect(statement).toMatch(/route:\s*"standalone"/u);
    const fresh: Record<string, unknown> = {};
    new Function("globalThis", statement)(fresh);
    expect(fresh.__TN_INIT__).toEqual({ route: "standalone", game: "engine-folder" });
    const named: Record<string, unknown> = { __TN_GAME__: "ocean" };
    new Function("globalThis", statement)(named);
    expect(named.__TN_INIT__).toEqual({ route: "standalone", game: "ocean" });
    const project = { route: "project", game: "fox" };
    const kept: Record<string, unknown> = { __TN_INIT__: project };
    new Function("globalThis", statement)(kept);
    expect(kept.__TN_INIT__).toBe(project);
  });
});
