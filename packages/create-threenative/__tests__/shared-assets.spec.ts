import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "../src/index.js";

const temp: string[] = [];
const originalCache = process.env.XDG_CACHE_HOME;
const originalUrl = process.env.THREENATIVE_TEMPLATE_ASSETS_URL;
afterEach(async () => {
  if (originalCache === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = originalCache;
  if (originalUrl === undefined) delete process.env.THREENATIVE_TEMPLATE_ASSETS_URL;
  else process.env.THREENATIVE_TEMPLATE_ASSETS_URL = originalUrl;
  await Promise.all(temp.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function root() {
  const dir = await mkdtemp(path.join(tmpdir(), "tn-character-assets-"));
  temp.push(dir);
  process.env.XDG_CACHE_HOME = path.join(dir, "cache");
  return dir;
}
describe("shared character assets", () => {
  it("fails by name and removes the scaffold when the archive is unreachable", async () => {
    const dir = await root();
    process.env.THREENATIVE_TEMPLATE_ASSETS_URL = "http://127.0.0.1:1/missing";
    await expect(
      createProject({ target: "game", template: "action-rpg", install: false }, dir),
    ).rejects.toThrow(/TN_TEMPLATE_ASSETS_/u);
  });
  it("rejects a corrupt archive before copying a model", async () => {
    const dir = await root();
    const manifest = JSON.parse(
      await readFile("packages/create-threenative/template-character-assets.json", "utf8"),
    );
    const localArchive = process.env.TN_CHARACTER_TEST_ARCHIVE;
    const bytes = localArchive
      ? await readFile(localArchive)
      : Buffer.from(await (await fetch(manifest.url)).arrayBuffer());
    bytes[bytes.length - 1] ^= 1;
    const corrupt = path.join(dir, "corrupt.tar.gz");
    await writeFile(corrupt, bytes);
    process.env.THREENATIVE_TEMPLATE_ASSETS_URL = new URL(`file://${corrupt}`).href;
    await expect(
      createProject({ target: "game", template: "action-rpg", install: false }, dir),
    ).rejects.toThrow("TN_TEMPLATE_ASSETS_SHA256");
    await expect(access(path.join(dir, "game"))).rejects.toThrow();
  });
  it("copies the pinned combat mannequin into action-rpg", async () => {
    const dir = await root();
    const archive = process.env.TN_CHARACTER_TEST_ARCHIVE;
    if (archive) process.env.THREENATIVE_TEMPLATE_ASSETS_URL = new URL(`file://${archive}`).href;
    const game = await createProject(
      { target: "game", template: "action-rpg", install: false },
      dir,
    );
    const bytes = await readFile(path.join(game.target, "assets/mannequin-combat.glb"));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      "1b94f75c7d3b2339e0ab2d366527be54fcbb0d69a3280b21c90b95adea193110",
    );
    await expect(access(path.join(game.target, "assets/mannequin.glb"))).rejects.toThrow();
    await expect(
      access(path.join(game.target, "assets/mannequin-PROVENANCE.md")),
    ).resolves.toBeUndefined();
    process.env.THREENATIVE_TEMPLATE_ASSETS_URL = "http://127.0.0.1:1/missing";
    const cached = await createProject(
      { target: "cached", template: "action-rpg", install: false },
      dir,
    );
    expect(await readFile(path.join(cached.target, "assets/mannequin-combat.glb"))).toEqual(bytes);
  });
  it("still copies all adventure floor models", async () => {
    const dir = await root();
    const archive = process.env.TN_CHARACTER_TEST_ARCHIVE;
    if (archive) process.env.THREENATIVE_TEMPLATE_ASSETS_URL = new URL(`file://${archive}`).href;
    const game = await createProject(
      { target: "adventure", template: "adventure", install: false },
      dir,
    );
    for (const name of [
      "floor-fern-0",
      "floor-litter-0",
      "floor-log-0",
      "floor-log-1",
      "floor-stump-0",
      "floor-twig-0",
    ]) {
      const generated = await readFile(path.join(game.target, "assets", `${name}.glb`));
      const packaged = await readFile(
        path.resolve("packages/create-threenative/template-assets/assets", `${name}.glb`),
      );
      expect(generated).toEqual(packaged);
    }
  });
});
