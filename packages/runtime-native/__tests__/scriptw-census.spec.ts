import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
// @ts-expect-error The spike runner is plain ESM JavaScript without declarations.
import {
  Census,
  bindingHoles,
  reachableGame,
  runHoles,
  runtimeHoles,
} from "../spikes/scriptc/census.mjs";

it("parses every bindings hole the generator prints, not only the first", () => {
  const stderr = [
    "TN_NATIVE_UNSUPPORTED_ANIMATION_CLIP three#Group.animations (/out/player/kit/src/render/units.ts:127): TN_NATIVE_UNSUPPORTED_ANIMATION_CLIP",
    "TN_NATIVE_TS_UNSUPPORTED_EXPORT three#DirectionalLight.dispose (/out/player/kit/src/render/lighting.ts:98): not in the catalog",
    "261 catalog names not bound (--list)",
  ].join("\n");
  expect(bindingHoles(stderr)).toEqual([
    {
      stage: "bindings",
      code: "TN_NATIVE_UNSUPPORTED_ANIMATION_CLIP",
      where: "kit/src/render/units.ts:127",
      detail: "three#Group.animations",
    },
    {
      stage: "bindings",
      code: "TN_NATIVE_TS_UNSUPPORTED_EXPORT",
      where: "kit/src/render/lighting.ts:98",
      detail: "three#DirectionalLight.dispose",
    },
  ]);
});

it("dedupes holes across stages and counts them", () => {
  const census = new Census();
  census.hole(
    "types",
    "SC0001",
    "kit/src/a.ts:1",
    "Property 'memo' does not exist on type 'Assets'.",
  );
  census.hole(
    "types",
    "SC0001",
    "kit/src/a.ts:1",
    "Property 'memo' does not exist on type 'Assets'.",
  );
  census.hole(
    "hud",
    "TN_HUD_UNSUPPORTED",
    "src/ui/Hud.tsx:1",
    'import { useEffect, useRef, useState } from "react";',
  );
  expect(census.count).toBe(2);
  const table = census.table();
  expect(table).toContain("TN_SCRIPTW_CENSUS 2 hole(s)");
  expect(table).toContain("types");
  expect(table).toContain("hud");
});

it("flags a runtime unsupported throw only when the game can reach it", () => {
  const shim = `export class AnimationComposer {
  constructor(options: { rootMotion?: unknown; layers?: unknown[] }) {
    if (options.rootMotion !== undefined) throw new Error("TN_NATIVE_ANIMATION_ROOT_MOTION_UNSUPPORTED");
    if (options.layers !== undefined) throw new Error("TN_NATIVE_ANIMATION_LAYERS_UNSUPPORTED");
    const o = options;
    const last = o.layers?.[0];
    if (last && last.name) throw new Error("TN_NATIVE_DERIVED_UNSUPPORTED");
  }
}
export function neverCalled() { throw new Error("TN_NATIVE_NEVER_UNSUPPORTED"); }
export function calledBare() { throw new Error("TN_NATIVE_BARE_UNSUPPORTED"); }
export function declaredOnly() { throw new Error("TN_NATIVE_DECLARED_UNSUPPORTED"); }`;
  // A game's own getter, method or function of the same name is not a call into the shim.
  const game = `const c = new AnimationComposer({ root, clips, samples, rootMotion: { bone: "hips" } }); calledBare(); const hero = { name: "x" };
class Player { get declaredOnly(): number { return 1; } declaredOnly(): void {} }
function declaredOnly() {}`;
  expect(
    runtimeHoles([{ file: "shim/composer.ts", text: shim }], game).map(
      (h: { code: string }) => h.code,
    ),
  ).toEqual(["TN_NATIVE_ANIMATION_ROOT_MOTION_UNSUPPORTED", "TN_NATIVE_BARE_UNSUPPORTED"]);
});

it("counts a player run's uncaught errors, unported faults and parity gaps once each, not shared notes", () => {
  const output = [
    "TN_POST_NORMAL_SKIPPED: transparent draws write no normal (depth-derived there)",
    "TN_NATIVE_POST_STAGE_SKIPPED godrays",
    "TN_NATIVE_POST_STAGE_SKIPPED godrays",
    "Unhandled promise rejection: TypeError: a '{ x: number }' value is not representable in the target union",
    "frame 600 pixels",
  ].join("\n");
  const codes = runHoles(output, { status: 0, expected: 600, reached: 600 }).map(
    (h: { code: string }) => h.code,
  );
  expect(codes).toEqual(["TN_NATIVE_POST_STAGE_SKIPPED", "TN_SCRIPTW_UNCAUGHT"]);
  expect(
    runHoles("", { status: 0, expected: 600, reached: 12 }).map((h: { code: string }) => h.code),
  ).toEqual(["TN_PLAYER_INCOMPLETE"]);
  expect(
    runHoles("", { status: 1, expected: 600, reached: 0 }).map((h: { code: string }) => h.code),
  ).toEqual(["TN_PLAYER_EXIT"]);
});

it("reads only the game files the entry reaches, not a staged file a rewrite left behind", () => {
  const dir = mkdtempSync(join(tmpdir(), "tn-census-reach-"));
  try {
    mkdirSync(join(dir, "render"));
    writeFileSync(
      join(dir, "game.ts"),
      'import { hud } from "./render/hud.js";\nimport type { T } from "./types.js";',
    );
    writeFileSync(join(dir, "render/hud.tsx"), "export const hud = live();");
    writeFileSync(join(dir, "types.ts"), "export type T = number;");
    writeFileSync(join(dir, "render/dead.ts"), "context();");
    const text = reachableGame(join(dir, "game.ts"));
    expect(text).toContain("live()");
    expect(text).toContain("export type T");
    expect(text).not.toContain("context()");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("leaves a throw whose guard checks values to the run stage, and keeps a presence guard definite", () => {
  const shim = `export class Chain {
  apply(o: { stages?: string[]; bloom?: boolean }) {
    if (o.bloom !== undefined) throw new Error("TN_NATIVE_BLOOM_UNSUPPORTED");
    if (o.stages !== undefined && o.stages.length > 1) throw new Error("TN_NATIVE_STAGES_UNSUPPORTED");
  }
}`;
  const game = `const chain = new Chain(); chain.apply({ stages: ["one"], bloom: true });`;
  expect(
    runtimeHoles([{ file: "shim/chain.ts", text: shim }], game).map(
      (h: { code: string; conditional?: boolean }) => [h.code, h.conditional === true],
    ),
  ).toEqual([
    ["TN_NATIVE_BLOOM_UNSUPPORTED", false],
    ["TN_NATIVE_STAGES_UNSUPPORTED", true],
  ]);
});
