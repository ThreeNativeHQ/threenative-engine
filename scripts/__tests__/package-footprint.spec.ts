import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDirSync } from "../../test-support/temp-dir.js";
import { packageFootprint } from "../package-footprint.js";

let root = "";
afterEach(() => rmSync(root, { force: true, recursive: true }));

function build(files: Record<string, number>): string {
  root = makeTempDirSync("tn-footprint-");
  for (const [name, size] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), Buffer.alloc(size, 1));
  }
  return root;
}

describe("package footprint (PRD-1001)", () => {
  it("splits player, game and assets and counts each regular file once", () => {
    const dir = build({
      "game.js": 20,
      "game.js.map": 30,
      "launch.cfg": 1,
      "native/assets.tnpk": 400,
      starter: 2,
      "tn-native-engine-player-v8": 1000,
      "ui/index.html": 5,
    });
    expect(packageFootprint(dir)).toMatchObject({
      assets: 400,
      files: 7,
      game: 56,
      player: 1002,
      total: 1458,
    });
  });

  it("leaves a symlink out, since it ships no bytes of its own", () => {
    const dir = build({ "native/a.bin": 10, "tn-native-engine-player-v8": 100 });
    symlinkSync(path.join(dir, "native/a.bin"), path.join(dir, "alias.bin"));
    expect(packageFootprint(dir).total).toBe(110);
  });

  it("refuses a package with no player executable, or no directory", () => {
    expect(() => packageFootprint(build({ "game.js": 5 }))).toThrow(/TN_FOOTPRINT_PLAYER/u);
    expect(() => packageFootprint(path.join(root, "missing"))).toThrow(/TN_FOOTPRINT_DIR/u);
  });
});
