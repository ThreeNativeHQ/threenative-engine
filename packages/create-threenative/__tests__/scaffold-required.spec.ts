import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveConfig } from "vite";
import { describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import {
  assertScaffoldedGame,
  authoringLayerStatus,
  createProject,
  fixAuthoringLayer,
  templateRoot,
} from "../src/index.js";
import { threenative } from "../src/kit-plugins.js";

const game = async (files: Record<string, string> = {}): Promise<string> => {
  const root = await makeTempDir("tn-hand-wired-");
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  return root;
};

/** The config and plugin alone, which is all `game.start()` asks for. */
const handWired = {
  "package.json": '{"name":"fox","devDependencies":{"create-threenative":"0.2.0"}}',
  "threenative.config.ts": "export default {};\n",
};

describe("a game that create-threenative did not make", () => {
  it("is refused, naming the command that gives it the whole setup", async () => {
    await expect(assertScaffoldedGame(await game(handWired), { installed: true })).rejects.toThrow(
      /^TN_SCAFFOLD_REQUIRED[\s\S]*src\/ui\/main\.tsx[\s\S]*npx -y create-threenative@latest[\s\S]*zero-build/u,
    );
  });

  it.each(["# My game", "# Crystal platformer", "# My first rpg"])(
    "is refused with its own AGENTS.md titled '%s'",
    async (title) => {
      const root = await game({ ...handWired, "AGENTS.md": `${title}\n` });
      await expect(assertScaffoldedGame(root, { installed: true })).rejects.toThrow(
        /^TN_SCAFFOLD_REQUIRED/u,
      );
    },
  );

  it("accepts an older scaffold, whose AGENTS.md title names its kit", async () => {
    const title = "# AGENTS.md — fox (Fox Dash, the platformer kit)\n";
    const root = await game({ ...handWired, "AGENTS.md": title });
    await expect(assertScaffoldedGame(root, { installed: true })).resolves.toBeUndefined();
  });

  it("accepts a fresh scaffold, and one that lost its stamp", async () => {
    const parent = await game();
    const { target } = await createProject(
      { install: false, target: "fox", template: "minimal" },
      parent,
    );
    await expect(assertScaffoldedGame(target, { installed: true })).resolves.toBeUndefined();
    // A scaffold from before the stamp existed.
    await rm(path.join(target, ".threenative"), { force: true, recursive: true });
    await expect(assertScaffoldedGame(target, { installed: true })).resolves.toBeUndefined();
  });

  it("accepts a kit of its own, which declares itself in kit.json", async () => {
    const root = await game({ ...handWired, "kit.json": '{"name":"mmorpg"}' });
    await expect(assertScaffoldedGame(root, { installed: true })).resolves.toBeUndefined();
  });

  it("leaves the engine checkout's own examples alone", async () => {
    expect(templateRoot()).not.toContain("node_modules");
    await expect(assertScaffoldedGame(await game(handWired))).resolves.toBeUndefined();
  });

  it("accepts a project derived from a kit, which has the kit's two portable entries", async () => {
    const entries = { "src/game.ts": "", "src/ui/main.tsx": "" };
    const root = await game({ ...handWired, ...entries });
    await expect(assertScaffoldedGame(root, { installed: true })).resolves.toBeUndefined();
    // Either one alone is what an agent writes by hand.
    for (const [file, text] of Object.entries(entries))
      await expect(
        assertScaffoldedGame(await game({ ...handWired, [file]: text }), { installed: true }),
      ).rejects.toThrow(/^TN_SCAFFOLD_REQUIRED/u);
  });

  it("names a HUD that native cannot show on every vite run, and lets the web game run", async () => {
    const root = await game({ ...handWired, "index.html": "<p id=hud>0</p>" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // `resolveConfig` is the step both `vite` and `vite build` start with.
    const start = () =>
      resolveConfig({ configFile: false, plugins: [threenative()[0]], root }, "serve");
    await start();
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/^TN_UI_ENTRY_MISSING[\s\S]*src\/ui\/main\.tsx/u),
    );
    warn.mockClear();
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { ui: { renderer: "native" } };\n',
    );
    await start();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("is not turned into a kit by doctor --fix, and doctor does not say how to pose as one", async () => {
    const root = await game({ ...handWired, "AGENTS.md": "# Crystal platformer\n" });
    const templates = path.join(root, "node_modules/create-threenative/templates");
    await expect(fixAuthoringLayer(root, { force: true }, templates)).rejects.toThrow(
      /^TN_SCAFFOLD_REQUIRED/u,
    );
    expect(existsSync(path.join(root, ".agents"))).toBe(false);
    const { problem } = await authoringLayerStatus(await game(handWired));
    expect(problem).toContain("npx -y create-threenative@latest");
    expect(problem).not.toContain('{"kit"');
  });
});
