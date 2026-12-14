import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * BUG-976-windmill: the Scriptw post pass ran `prepareEnvironments`, a full compile prepare of the
 * scene, before every frame. V8 bakes environments only when the game asks. The extra prepare
 * doubled the Scriptw arm's projection work and consumed the batch rows' moves, so the platformer's
 * windmill sails held one pose for seconds. `render()` already advances a pending bake and skips the
 * frame, so the post pass draws again only while a bake is pending.
 */
const source = readFileSync(
  path.resolve("packages/runtime-native/src/engine/player/scriptw_render.cpp"),
  "utf8",
);
const start = source.indexOf('extern "C" uint32_t playerDrawPost(');
const post = source.slice(start, source.indexOf("\n}\n", start));

describe("Scriptw post pass environments", () => {
  it("bakes environments on demand inside render, not with a prepare before every frame", () => {
    expect(start).toBeGreaterThan(-1);
    expect(post).not.toContain("prepareEnvironments(");
    expect(post).toContain("renderer.environmentPending()");
  });
});

it("includes native AA effect passes in world stats without counting the input quad twice", () => {
  const renderer = readFileSync(
    path.resolve("packages/runtime-native/src/engine/renderer/renderer.cpp"),
    "utf8",
  );
  expect(renderer).toContain("lastFrame_.postDraws = effectPasses;");
  expect(post).toContain("lastWorldPass[0] += renderer.lastFrame().postDraws;");
  expect(post).toContain("lastWorldPass[1] += renderer.lastFrame().postDraws;");
});
