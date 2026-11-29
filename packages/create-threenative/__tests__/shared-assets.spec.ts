import { createHash } from "node:crypto";
import { access, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { createProject } from "../src/index.js";

afterEach(() => {
  vi.unstubAllEnvs();
});
async function root() {
  const dir = await makeTempDir("tn-character-assets-");
  vi.stubEnv("XDG_CACHE_HOME", path.join(dir, "cache"));
  return dir;
}
describe("shared character assets", () => {
  it("fails by name and removes the scaffold when the archive is unreachable", async () => {
    const dir = await root();
    vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", "http://127.0.0.1:1/missing");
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
    bytes.writeUInt8(bytes.readUInt8(bytes.length - 1) ^ 1, bytes.length - 1);
    const corrupt = path.join(dir, "corrupt.tar.gz");
    await writeFile(corrupt, bytes);
    vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", new URL(`file://${corrupt}`).href);
    await expect(
      createProject({ target: "game", template: "action-rpg", install: false }, dir),
    ).rejects.toThrow("TN_TEMPLATE_ASSETS_SHA256");
    await expect(access(path.join(dir, "game"))).rejects.toThrow();
  });
  it("copies the pinned combat mannequin into action-rpg and into starter from cache", async () => {
    const dir = await root();
    const archive = process.env.TN_CHARACTER_TEST_ARCHIVE;
    if (archive) vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", new URL(`file://${archive}`).href);
    const game = await createProject(
      { target: "game", template: "action-rpg", install: false },
      dir,
    );
    const bytes = await readFile(path.join(game.target, "assets/mannequin-combat.glb"));
    // The archive and the repository fixture are the same file, so neither can drift alone.
    expect(bytes).toEqual(
      await readFile("packages/create-threenative/template-assets/assets/mannequin-combat.glb"),
    );
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      "1b94f75c7d3b2339e0ab2d366527be54fcbb0d69a3280b21c90b95adea193110",
    );
    await expect(access(path.join(game.target, "assets/mannequin.glb"))).rejects.toThrow();
    await expect(
      access(path.join(game.target, "assets/mannequin-PROVENANCE.md")),
    ).resolves.toBeUndefined();
    vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", "http://127.0.0.1:1/missing");
    const cached = await createProject(
      { target: "cached", template: "starter", install: false },
      dir,
    );
    expect(await readFile(path.join(cached.target, "assets/mannequin-combat.glb"))).toEqual(bytes);
  });
  it("keeps the packaged mannequin that Studio reads directly", async () => {
    const packaged = await readFile(
      "packages/create-threenative/template-assets/assets/mannequin.glb",
    );
    expect(packaged.toString("ascii", 0, 4)).toBe("glTF");
  });
  it("scaffolds adventure's combat mannequin without retired floor models", async () => {
    const dir = await root();
    const archive = process.env.TN_CHARACTER_TEST_ARCHIVE;
    if (archive) vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", new URL(`file://${archive}`).href);
    const game = await createProject(
      { target: "adventure", template: "adventure", install: false },
      dir,
    );
    const assets = await readdir(path.join(game.target, "assets"));
    expect(assets).toContain("mannequin-combat.glb");
    expect(assets.filter((name) => name.startsWith("floor-") && name.endsWith(".glb"))).toEqual([]);
  });
});
