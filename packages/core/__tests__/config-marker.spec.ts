import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { withBootGlobals } from "../../create-threenative/src/web-brand.js";
import { assertThreeNativeInit } from "../src/config-marker.js";
import { defineGame } from "../src/game.js";
import { Scene } from "../src/scene.js";

// No `test-support/project-init.js` here: every case starts from a realm with no record, as a page
// that only installed `@threenative/core` would.

class Idle extends Scene {
  static override readonly initialState = {};
}

afterEach(() => vi.unstubAllGlobals());

/** The inline boot script the `threenative()` plugin writes into a page, run in a fresh realm. */
function pageRealmFromPlugin(name: string): Record<string, unknown> {
  const html = withBootGlobals('<html><head><script type="module" src="/src/main.ts"></script>', {
    app: { name } as never,
    engine: "threenative",
  });
  const inline = /<script>([\s\S]*?)<\/script>/u.exec(html)?.[1];
  expect(inline).toBeDefined();
  const realm: Record<string, unknown> = {};
  realm.globalThis = realm;
  runInNewContext(inline ?? "", realm);
  return realm;
}

describe("a game starts only when a supported route initialized it", () => {
  it("accepts the project record the threenative() plugin writes into a real page", () => {
    const realm = pageRealmFromPlugin('fox </script> "game"');
    vi.stubGlobal("__TN_INIT__", realm.__TN_INIT__);
    expect(assertThreeNativeInit()).toEqual({ game: 'fox </script> "game"', route: "project" });
  });

  it("accepts the declared standalone route", () => {
    vi.stubGlobal("__TN_INIT__", { game: "one-file", route: "standalone" });
    expect(assertThreeNativeInit().route).toBe("standalone");
  });

  it("refuses a core-only page, naming the create-threenative command and the one-file guides", () => {
    vi.stubGlobal("__TN_INIT__", undefined);
    let message = "";
    try {
      assertThreeNativeInit();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(
      /^TN_CONFIG_MISSING[\s\S]*npm create threenative@latest[\s\S]*threenative\(\)[\s\S]*no-build\.md/u,
    );
    // No line an agent on a core-only install could paste to skip the setup.
    expect(message).not.toContain('route: "standalone"');
  });

  it("warns on each standalone start, past the quiet markers that hide TN_ info lines", async () => {
    vi.stubGlobal("__TN_INIT__", { game: "one-file", route: "standalone" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const game = defineGame({ initialState: {}, scenes: { idle: Idle }, start: "idle" });
    // No renderer in node: the start fails after the gate, which is all this case needs.
    await game.start().catch(() => undefined);
    expect(warn.mock.calls.some(([line]) => String(line).startsWith("TN_CONFIG_STANDALONE"))).toBe(
      true,
    );
    warn.mockRestore();
  });

  it("refuses the one-file route while Vite serves a project, and names the scaffold", () => {
    vi.stubGlobal("__TN_INIT__", { game: "one-file", route: "standalone" });
    // Vitest sets `import.meta.env.MODE`, as Vite does in dev and in a build. Only the page is missing.
    vi.stubGlobal("document", {});
    expect(() => assertThreeNativeInit()).toThrow(
      /^TN_SCAFFOLD_REQUIRED[\s\S]*npm create threenative@latest[\s\S]*zero-build\.md/u,
    );
    // A project record is what threenative() writes, and it starts.
    vi.stubGlobal("__TN_INIT__", { game: "fox", route: "project" });
    expect(assertThreeNativeInit().route).toBe("project");
  });

  it("does not take a game name alone as initialization", () => {
    vi.stubGlobal("__TN_INIT__", undefined);
    vi.stubGlobal("__TN_GAME__", "my-game");
    expect(() => assertThreeNativeInit()).toThrow(/^TN_CONFIG_MISSING[\s\S]*__TN_GAME__/u);
  });

  it.each([
    "my-game",
    true,
    {},
    { route: "project" },
    { route: "project", game: "" },
    { route: "project", game: "   " },
    { route: "zero", game: "x" },
    { route: "standalone", game: 3 },
  ])("refuses a malformed or incomplete record %j with TN_CONFIG_INIT_INVALID", (record) => {
    vi.stubGlobal("__TN_INIT__", record);
    expect(() => assertThreeNativeInit()).toThrow(/^TN_CONFIG_INIT_INVALID/u);
  });

  it("refuses game.start() before it builds a renderer, and reports the launch failure", async () => {
    vi.stubGlobal("__TN_INIT__", undefined);
    const game = defineGame({ initialState: {}, scenes: { idle: Idle }, start: "idle" });
    await expect(game.start()).rejects.toThrow("TN_CONFIG_MISSING");
    expect(game.ctx).toBeUndefined();
  });

  it("refuses game.start() on a malformed record the same way", async () => {
    vi.stubGlobal("__TN_INIT__", { route: "project" });
    const game = defineGame({ initialState: {}, scenes: { idle: Idle }, start: "idle" });
    await expect(game.start()).rejects.toThrow("TN_CONFIG_INIT_INVALID");
    expect(game.ctx).toBeUndefined();
  });

  it("does not stop a page that only imports core's utilities", async () => {
    vi.stubGlobal("__TN_INIT__", undefined);
    const core = await import("../src/index.js");
    expect(typeof core.defineGame).toBe("function");
    expect(() =>
      defineGame({ initialState: {}, scenes: { idle: Idle }, start: "idle" }),
    ).not.toThrow();
  });
});
