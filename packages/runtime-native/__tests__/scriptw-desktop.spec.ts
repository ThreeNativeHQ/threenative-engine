import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { createProject, discoverTemplateNames } from "../../create-threenative/src/index.js";
// @ts-expect-error The spike generator has no declarations.
import { desktopCases } from "../spikes/scriptc/desktop.mjs";
// @ts-expect-error The spike generator has no declarations.
import { nativeKit } from "../spikes/scriptc/kit.mjs";

it("requires every original kit once, includes new kits and adds the lab", () => {
  const names = discoverTemplateNames();
  expect(desktopCases([...names, "extra"])).toEqual([...names, "extra", "stress-lab"].sort());
  expect(() => desktopCases([...names, names[0]])).toThrow(/duplicate/);
  expect(() => desktopCases([...names.slice(1), "extra"])).toThrow(/missing/);
});

it("specializes an explicit undefined physics context without installing physics", () => {
  const out = mkdtempSync(join(tmpdir(), "tn-kit-"));
  try {
    const kit = nativeKit(
      out,
      resolve("packages/create-threenative/templates/arena-fighter/src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    expect(readFileSync(kit.game, "utf8")).toContain("probe:playtest(");
    expect(readFileSync(kit.game, "utf8")).not.toContain("physics:");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

it("keeps synchronous scene loaders compatible with the awaited native lifecycle", async () => {
  const out = mkdtempSync(join(tmpdir(), "tn-kit-"));
  try {
    const target = join(out, "kart");
    await createProject({ target, template: "kart", install: false });
    nativeKit(
      out,
      join(target, "src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    const race = readFileSync(join(out, "kit/src/scenes/Race.ts"), "utf8");
    expect(race).toContain("override async load(ctx: GameCtx): Promise<void>");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

it("retains the native physics plugin when the context uses an imported alias", () => {
  const out = mkdtempSync(join(tmpdir(), "tn-kit-"));
  try {
    const kit = nativeKit(
      out,
      resolve("packages/create-threenative/templates/runner/src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    expect(readFileSync(kit.game, "utf8")).toContain("physics:");
    expect(readFileSync(kit.core, "utf8")).toContain("PLAYTEST_RUNNER_EXPECTED_GLOBAL");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

const player = resolve("packages/runtime-native/build/tn-engine-ui/tn-native-engine-player-v8");
it.runIf(process.platform === "linux" && existsSync(player))(
  "selects Stress Lab presets in the packaged V8 control without forwarding unrelated variables",
  () => {
    const out = mkdtempSync(join(tmpdir(), "tn-debug-"));
    try {
      for (const max of ["0", "1"]) {
        const file = join(out, "game.js");
        writeFileSync(
          file,
          `globalThis.__TN_BUILD_ID__ = "desktop";
if (globalThis.process.env?.TN_DEBUG_STRESS !== "1" ||
    globalThis.process.env?.TN_DEBUG_MAX !== "${max}" ||
    globalThis.process.env?.TN_UNRELATED_TEST !== undefined) throw new Error("TN_FLAGS_MISMATCH");
tn.scene = new Scene();
tn.camera = new PerspectiveCamera(50,1,0.1,10);
tn.onUpdate(() => {});`,
        );
        execFileSync(player, ["--check-game", file], {
          env: { ...process.env, TN_DEBUG_STRESS: "1", TN_DEBUG_MAX: max, TN_UNRELATED_TEST: "1" },
        });
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
);
