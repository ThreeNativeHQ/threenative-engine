import { createHash } from "node:crypto";
import { access, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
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
  it("retries a dropped connection instead of failing the scaffold", async () => {
    // A cold CI runner downloads the archive once per worker in parallel, and one connection
    // can drop (merge-queue runs at 00:22Z and 00:37Z, 2026-12-19). The first request here is
    // dropped; the second gets wrong bytes of the pinned size, so reaching SHA256 proves the retry.
    const dir = await root();
    const manifest = JSON.parse(
      await readFile("packages/create-threenative/template-character-assets.json", "utf8"),
    ) as { bytes: number };
    let requests = 0;
    const server = createServer((request, response) => {
      requests += 1;
      if (requests === 1) {
        request.socket.destroy();
        return;
      }
      response.writeHead(200, { "content-length": manifest.bytes });
      response.end(Buffer.alloc(manifest.bytes));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as { port: number };
      vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", `http://127.0.0.1:${port}/archive.tar.gz`);
      await expect(
        createProject({ target: "game", template: "action-rpg", install: false }, dir),
      ).rejects.toThrow("TN_TEMPLATE_ASSETS_SHA256");
      expect(requests).toBe(2);
    } finally {
      server.close();
    }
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
  it("copies the pinned combat mannequin into action-rpg", async () => {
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
      "d7f47bf7df061b25ff7230355a34fc572e6225f05793a6f9af03eb712af3fa15",
    );
    await expect(access(path.join(game.target, "assets/mannequin.glb"))).rejects.toThrow();
    await expect(
      access(path.join(game.target, "assets/mannequin-PROVENANCE.md")),
    ).resolves.toBeUndefined();
    vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", "http://127.0.0.1:1/missing");
    const cached = await createProject(
      { target: "cached", template: "action-rpg", install: false },
      dir,
    );
    expect(await readFile(path.join(cached.target, "assets/mannequin-combat.glb"))).toEqual(bytes);
  });
  it("scaffolds the starter mannequin from the package with no network", async () => {
    // Studio's server reads template-assets/assets/mannequin.glb from the installed package.
    const dir = await root();
    vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", "http://127.0.0.1:1/missing");
    const game = await createProject(
      { target: "starter", template: "starter", install: false },
      dir,
    );
    const generated = await readFile(path.join(game.target, "assets/mannequin.glb"));
    const packaged = await readFile(
      path.resolve("packages/create-threenative/template-assets/assets/mannequin.glb"),
    );
    expect(generated).toEqual(packaged);
  });
  it("still copies all adventure floor models", async () => {
    const dir = await root();
    const archive = process.env.TN_CHARACTER_TEST_ARCHIVE;
    if (archive) vi.stubEnv("THREENATIVE_TEMPLATE_ASSETS_URL", new URL(`file://${archive}`).href);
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
