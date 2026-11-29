import { execFile, execFileSync, spawnSync } from "node:child_process";
import { mkdir, readFile, readdir, rm, symlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { parsePng } from "@threenative/assets";
import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { auditAllTemplates } from "../../../scripts/instruction-budget.js";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { createProject, discoverTemplateNames } from "../src/index.js";
import { createSpringArm } from "../templates/starter/src/render/camera.js";

const templates = ["starter", "minimal"] as const;
/**
 * Every template that advertises a `typecheck` script, read from the shipped manifests rather
 * than listed here — a template added tomorrow is covered the day it ships, and one that stops
 * advertising the script is a manifest change, not a silent hole.
 */
async function typecheckTemplates(): Promise<string[]> {
  const names: string[] = [];
  for (const template of await templateNames()) {
    const packageJson = JSON.parse(
      await readFile(path.join(templateRoot, template, "package.json"), "utf8"),
    ) as { scripts?: Record<string, string> };
    if (packageJson.scripts?.typecheck !== undefined) names.push(template);
  }
  if (names.length === 0) throw new Error("No template advertises a typecheck script.");
  return names;
}
// Only `minimal` still ships a camera-attached geometry HUD, because it is the one template with
// no React and therefore no other way to draw one. Round 10 removed it from platformer, shooter,
// racing and defense, where it rendered *on top of* their React HUD: four templates drew the same
// numbers twice, and in shooter the overlap was unreadable.
const templateRoot = path.resolve("packages/create-threenative/templates");
// PRD-449: the engine guards a template without shipping them to a new game, so they live beside
// the templates rather than inside one. `pnpm test:templates` copies them into the scaffold.
const templatePlaytestRoot = path.resolve(templateRoot, "..", "template-playtests");
const authoringSkills = [
  ["prd-creator", ".agent/prd/PRD.md", "explicit approval"],
  ["threenative-capabilities", "engine_search_capabilities", "@threenative/physics/navigation"],
  ["threenative-playtest", "TN_PLAYTEST_SCENARIO_ASSERTS_NOTHING", "doctor"],
  ["threenative-assets", "asset_search", "sculpt_spec_gate"],
  ["threenative-visuals", "Budget real time for the look", "--browser-recipe webgpu"],
  ["threenative-performance", "TN_FRAME_BUDGET", "Unexecuted platforms stay unverified"],
  ["threenative-ui", "data-tn-interactive", "useUiState"],
  ["threenative-context", "ctx.pointer", "ctx.raycastAll"],
  ["ponytail", "engine_search_capabilities", "laziest"],
] as const;
// The frame-time ceiling stays mandatory; PRD-214 added an fps floor and per-phase ceilings
// beside it, so the pattern bounds the opening of the object rather than its whole shape.
const DERIVED_FRAME_BUDGET_KITS = new Set(["adventure", "collectathon", "kart"]);
const performanceBoundPattern = /"performance":\s*\{\s*"minFps":\s*60\s*[,}]/u;
const externalMcps = ["threenative-asset-mcp", "threenative-sculpt-mcp"] as const;
const execFileAsync = promisify(execFile);

async function templateNames(): Promise<string[]> {
  return (await readdir(templateRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await filesUnder(file)));
    else files.push(file);
  }
  return files;
}

async function sourceFiles(root: string): Promise<Array<[string, string]>> {
  const files = (await filesUnder(path.join(root, "src"))).filter((file) =>
    /\.(?:ts|tsx)$/u.test(file),
  );
  return Promise.all(files.map(async (file) => [file, await readFile(file, "utf8")] as const));
}

function runtimeExports(source: string): Array<{ callable: boolean; name: string }> {
  return [
    ...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)|export\s+const\s+(\w+)/gu),
  ].flatMap((match) => {
    const name = match[1] ?? match[2];
    return name === undefined ? [] : [{ callable: match[1] !== undefined, name }];
  });
}

function callPattern(name: string): RegExp {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`\\b${escaped}\\s*\\(`, "u");
}

function referencePattern(name: string): RegExp {
  return new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\b`, "u");
}

async function linkDependency(target: string, name: string, source: string): Promise<void> {
  const link = path.join(target, "node_modules", name);
  await mkdir(path.dirname(link), { recursive: true });
  await symlink(source, link, "dir");
}

async function findPnpmPackage(name: string): Promise<string> {
  const encoded = name.replaceAll("/", "+");
  const virtualStore = path.resolve("node_modules/.pnpm");
  const entry = (await readdir(virtualStore)).find((file) => file.startsWith(`${encoded}@`));
  if (entry === undefined) throw new Error(`Cannot find installed ${name} in the pnpm store.`);
  return path.join(virtualStore, entry, "node_modules", name);
}

async function linkScaffoldDependencies(target: string): Promise<void> {
  const packageJson = JSON.parse(await readFile(path.join(target, "package.json"), "utf8")) as {
    devDependencies?: Record<string, string>;
  };
  await linkDependency(target, "@threenative/core", path.resolve("packages/core"));
  await linkDependency(target, "@threenative/physics", path.resolve("packages/physics"));
  // The action-rpg kit saves through the backend, so its client must resolve like the engine does.
  await linkDependency(target, "@threenative/backend", path.resolve("packages/backend"));
  // `threenative()` in every template's vite.config.ts imports watchAssets from here (a peer).
  await linkDependency(target, "@threenative/assets", path.resolve("packages/assets"));
  await linkDependency(target, "@threenative/playtest", path.resolve("packages/playtest"));
  // The web build loads the Wasm engine from here. Left unlinked, resolution falls through to the
  // hoisted store, which CI filled with a published 0.2.0 that has no build/web (TN_WASM_ENGINE_MISSING).
  await linkDependency(
    target,
    "@threenative/runtime-native",
    path.resolve("packages/runtime-native"),
  );
  await linkDependency(target, "@threenative/ui", path.resolve("packages/ui"));
  await linkDependency(target, "create-threenative", path.resolve("packages/create-threenative"));
  await linkDependency(target, "three", path.resolve("packages/core/node_modules/three"));
  if (packageJson.devDependencies?.["@types/three"] !== undefined)
    await linkDependency(
      target,
      "@types/three",
      path.resolve("packages/core/node_modules/@types/three"),
    );
  await linkDependency(
    target,
    "@dimforge/rapier3d-compat",
    path.resolve("packages/physics/node_modules/@dimforge/rapier3d-compat"),
  );
  await linkDependency(target, "zustand", path.resolve("packages/core/node_modules/zustand"));
  await linkDependency(
    target,
    "typescript",
    path.resolve("packages/core/node_modules/@typescript/native"),
  );
  if (packageJson.devDependencies?.["@typescript/typescript6"] !== undefined) {
    await linkDependency(
      target,
      "@typescript/typescript6",
      path.resolve("packages/core/node_modules/typescript"),
    );
  }
  await linkDependency(target, "vite", await findPnpmPackage("vite"));
  await linkDependency(target, "@types/node", await findPnpmPackage("@types/node"));
  await mkdir(path.join(target, "node_modules/.bin"), { recursive: true });
  await symlink(
    path.resolve("packages/core/node_modules/@typescript/native/bin/tsc"),
    path.join(target, "node_modules/.bin/tsc"),
  );
}

async function linkScaffoldBuildDependencies(target: string): Promise<void> {
  await linkScaffoldDependencies(target);
  for (const name of [
    "@tailwindcss/vite",
    "@types/react",
    "@types/react-dom",
    "@vitejs/plugin-react",
    "react",
    "react-dom",
    "react-reconciler",
    "tailwindcss",
  ]) {
    await linkDependency(target, name, await findPnpmPackage(name));
  }
}

// The independent required verdict verifies every actual hosted compiler step before merge.
const { canDelegateTemplateTypechecks } = await import(
  new URL("../../../scripts/ci-template-typecheck.mjs", import.meta.url).href
);
let delegatePristineTypechecks = false;
if (process.env.TN_CI_TEMPLATE_TYPECHECK_OWNER === "hosted-matrix") {
  try {
    delegatePristineTypechecks = canDelegateTemplateTypechecks({
      plan: JSON.parse(process.env.TN_CI_PLAN ?? "null"),
      candidateSha: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      eventName: process.env.TN_CI_EVENT,
      target: process.env.TN_CI_BASE_REF,
      templates: await typecheckTemplates(),
      workflow: await readFile(path.resolve(".github/workflows/ci.yml"), "utf8"),
    });
  } catch {
    /* Missing or unsupported ownership leaves the local compiler proof enabled. */
  }
}
if (delegatePristineTypechecks)
  console.log(
    "Pristine scaffold compiler proof is delegated to the complete required hosted matrix; ci-required verifies actual current-attempt compiler steps.",
  );

const scaffoldTemplates = await templateNames();

describe("template contracts", () => {
  it("requires every discovered template to ship a bounded performance scenario", async () => {
    const names = await templateNames();
    // A floor, not a pin: a kit that ships tomorrow must be covered without editing this number,
    // and a discovery that silently returned nothing must still fail.
    expect(names.length).toBeGreaterThanOrEqual(8);

    const performanceAssertions: string[] = [];
    const emptyPerformanceAssertions: string[] = [];
    for (const template of names) {
      const playtestRoot = path.join(templateRoot, template, "playtests");
      const playtests = (await filesUnder(playtestRoot)).filter((file) =>
        file.endsWith(".playtest.json"),
      );
      for (const playtest of playtests) {
        const scenario = JSON.parse(await readFile(playtest, "utf8")) as {
          assert?: { performance?: Record<string, unknown> };
        };
        const performance = scenario.assert?.performance;
        if (performance === undefined) continue;
        const relative = path.relative(templateRoot, playtest);
        if (Object.keys(performance).length === 0) emptyPerformanceAssertions.push(relative);
        else performanceAssertions.push(relative);
      }
    }
    // One per kit, derived rather than pinned: a kit that ships two performance scenarios or none
    // is the defect this catches, and a kit added tomorrow is covered without a number to edit.
    expect(performanceAssertions, "non-empty performance assertions").toHaveLength(names.length);
    expect(emptyPerformanceAssertions, "empty performance assertions").toEqual([]);

    for (const template of names) {
      const scenarioFile = "playtests/performance.playtest.json";
      const scenarioPath = path.join(templateRoot, template, scenarioFile);
      const source = await readFile(scenarioPath, "utf8").catch(() => undefined);
      expect(source, `${template}/${scenarioFile}`).toBeDefined();
      if (source === undefined) continue;

      const scenario = JSON.parse(source) as {
        assert?: {
          performance?: Record<string, unknown>;
        };
        steps?: Array<{ holdTicks?: number; waitTicks?: number }>;
        viewport?: { height?: number; width?: number };
        warmupFrames?: number;
      };
      const performance = scenario.assert?.performance;
      expect(performance, `${template} performance assertion`).toBeDefined();
      if (performance === undefined) continue;

      // PRD-735: a 30 fps run passed the pinned 33 ms. No template pins a frame time: the harness
      // holds every tier to 16.7 ms p95, and a looser number needs a written maxFrameMsReason.
      expect(performance.maxFrameMsP95, template).toBeUndefined();
      if (DERIVED_FRAME_BUDGET_KITS.has(template)) {
        expect(Object.keys(performance).sort(), template).toEqual(["maxDrawCalls", "maxTriangles"]);
      } else {
        expect(Object.keys(performance).sort(), template).toEqual([
          "maxDrawCalls",
          "maxTriangles",
          // PRD-222 Phase 1: the Tier 3 fps floor ships beside the ceilings.
          "minFps",
        ]);
        expect(performance.minFps, template).toBe(30);
      }
      expect(typeof performance.maxDrawCalls, template).toBe("number");
      expect(typeof performance.maxTriangles, template).toBe("number");
      expect(performance.maxDrawCalls, template).toBeGreaterThan(0);
      expect(performance.maxTriangles, template).toBeGreaterThan(0);
      // Starter's production arena is qualified at 720p with the unchanged 16.7 ms frame budget.
      const viewport =
        template === "starter" ? { height: 720, width: 1280 } : { height: 1080, width: 1920 };
      expect(scenario.viewport, template).toEqual(viewport);
      expect(scenario.warmupFrames, template).toBe(60);
      expect(
        scenario.steps?.reduce(
          (ticks, step) => ticks + (step.holdTicks ?? 0) + (step.waitTicks ?? 0),
          0,
        ),
        template,
      ).toBeGreaterThanOrEqual(600);
    }
  });

  it("wires the brand adapter, launch handoff, and generated loading source in every template", async () => {
    for (const template of await templateNames()) {
      const root = path.join(templateRoot, template);
      const [config, index, main, vite] = await Promise.all([
        readFile(path.join(root, "threenative.config.ts"), "utf8"),
        readFile(path.join(root, "index.html"), "utf8"),
        readFile(path.join(root, "src/main.ts"), "utf8"),
        readFile(path.join(root, "vite.config.ts"), "utf8"),
      ]);
      expect(vite, template).toContain("threenative()");
      // No launch/name card in the DOM. A scaffolded game shows its own in-canvas loading
      // screen and then the game — never a branded splash with the project's name on it.
      // The owner asked for this repeatedly; the assertion is inverted so it stays gone.
      expect(index, template).not.toContain("data-threenative-launch");
      expect(index, template).not.toContain("threenative-launch-card");
      expect(main, template).not.toContain("data-threenative-launch");
      expect(config, template).toContain("bootSplash");
      expect(config, template).toContain("icons");
      expect(config, template).not.toMatch(/loading\s*:/u);

      const sources = await sourceFiles(root);
      const loadingSource = sources.find(([file]) => file.endsWith("src/render/loading.ts"))?.[1];
      expect(loadingSource, template).toContain("createLoadingScreen");
      expect(loadingSource, template).toContain("safeArea");
      expect(loadingSource, template).toContain("fillImage");
      expect(
        sources.some(
          ([file, source]) =>
            file.endsWith(".ts") &&
            !file.endsWith("src/render/loading.ts") &&
            source.includes("createLoadingScreen("),
        ),
        template,
      ).toBe(true);
    }
  });

  it("ships a generated, restyleable boot-failure surface in every template", async () => {
    for (const template of await templateNames()) {
      const root = path.join(templateRoot, template);
      const [style, main] = await Promise.all([
        readFile(path.join(root, "src/style.css"), "utf8"),
        readFile(path.join(root, "src/main.ts"), "utf8"),
      ]);
      expect(style, template).toContain('[data-threenative-canvas-error="true"]');
      expect(style, template).toMatch(/position:\s*fixed/u);
      expect(style, template).toMatch(/z-index:\s*1000/u);
      expect(style, template).toContain("overflow-wrap: anywhere");
      if (template === "minimal") {
        expect(main, template).toContain("threenative-canvas-error");
        expect(main.replace(/\s+/gu, ""), template).toContain("game.start().then");
      }
    }
  });

  it("requires the starter boot-failure screenshot to keep its error text readable", async () => {
    const scenario = JSON.parse(
      await readFile(path.join(templatePlaytestRoot, "starter/boot-failure.playtest.json"), "utf8"),
    ) as {
      assert?: {
        visual?: Array<{
          region?: { maxDarkPixelRatio?: number };
        }>;
      };
    };
    const maxDarkPixelRatio = scenario.assert?.visual?.[0]?.region?.maxDarkPixelRatio;

    expect(maxDarkPixelRatio).toBeDefined();
    expect(maxDarkPixelRatio).toBeGreaterThanOrEqual(0);
    expect(maxDarkPixelRatio).toBeLessThan(1);
  });

  it("declares a packaged native icon in every template config", async () => {
    const canonical = await readFile(
      path.resolve(templateRoot, "..", "template-assets", "icon.png"),
    );
    for (const template of await templateNames()) {
      const root = path.join(templateRoot, template);
      const config = await readFile(path.join(root, "threenative.config.ts"), "utf8");
      expect(config, template).toMatch(/\bicon:\s*["']public\/icon\.png["']/u);
      const icon = parsePng(canonical);
      expect(icon, template).toBeDefined();
      expect(icon?.width, template).toBe(1024);
      expect(icon?.height, template).toBe(1024);
      expect(await readdir(path.join(root, "public")), template).not.toContain("icon.png");
    }
  });

  it("should import every module under each template render directory", async () => {
    for (const template of templates) {
      const root = path.join(templateRoot, template);
      const renderFiles = (await readdir(path.join(root, "src/render"))).filter((file) =>
        file.endsWith(".ts"),
      );
      const sources = await sourceFiles(root);
      for (const renderFile of renderFiles) {
        const stem = renderFile.slice(0, -3);
        const importers = sources.filter(
          ([file, source]) =>
            (file !== path.join(root, "src/render", renderFile) &&
              source.includes(`/render/${stem}.js`)) ||
            source.includes(`./${stem}.js`),
        );
        expect(
          importers.map(([file]) => path.relative(root, file)),
          `${template}/${renderFile}`,
        ).not.toEqual([]);
      }
    }
  });

  it("should never draw two HUDs at once", async () => {
    // Round 10's blind baseline caught this: four templates mounted a camera-attached geometry HUD
    // from the portable scene *and* a React <Hud /> from src/ui/App.tsx, so both drew the same
    // numbers over each other on web. In shooter the overlap made the upper-left quarter of the
    // frame unreadable and scored its UX 1 of 5. Nothing reported it — a doubled HUD typechecks,
    // lints, and passes every playtest, because the assertions read game state rather than pixels.
    const roots = (await readdir(templateRoot, { withFileTypes: true })).filter((entry) =>
      entry.isDirectory(),
    );
    expect(roots.length).toBeGreaterThanOrEqual(4);
    for (const entry of roots) {
      const root = path.join(templateRoot, entry.name);
      const sources = await sourceFiles(root);
      const mountsReactHud = sources.some(
        ([file, source]) => file.endsWith("App.tsx") && /<Hud\b/u.test(source),
      );
      // Call sites only. The definition in src/render/hud.ts also matches `createHud(`, and a
      // template that ships the file without calling it draws nothing twice.
      const mountsGeometryHud = sources.some(
        ([file, source]) =>
          !file.endsWith(path.join("src", "render", "hud.ts")) && /\bcreateHud\s*\(/u.test(source),
      );
      // A DOM readout counts too. `minimal` ships no React and slipped through the first version of
      // this check while drawing a #score chip from main.ts *and* a geometry HUD showing SCORE —
      // the same doubling, one layer down. A blind score read the chip overlapping the glyphs.
      const mountsDomHud = sources.some(([, source]) =>
        /querySelector<[^>]*>\("#(?:score|hud)"\)/u.test(source),
      );
      const layers = [mountsReactHud, mountsGeometryHud, mountsDomHud].filter(Boolean).length;
      expect(
        layers,
        `${entry.name} mounts ${layers} HUD layers; they render on top of each other`,
      ).toBeLessThanOrEqual(1);
    }
  });

  it("should ship exactly one starter HUD", async () => {
    const hud = await readFile(path.join(templateRoot, "starter/src/ui/Hud.tsx"), "utf8");
    // `useUiState`, not `useGameState`: the HUD reads the game's PUBLISHED state, because on every
    // native target it renders in another process and cannot hold the game object at all.
    expect(hud).toContain("useUiState");
    expect(hud).not.toContain("useGameState");
    await expect(
      readFile(path.join(templateRoot, "starter/src/render/hud.ts"), "utf8"),
    ).rejects.toThrow();
  });

  it("should call every exported render integration symbol", async () => {
    for (const template of templates) {
      const root = path.join(templateRoot, template);
      const sources = await sourceFiles(root);
      for (const [file, source] of sources.filter(
        ([file]) =>
          file.includes(`${path.sep}render${path.sep}`) &&
          !file.includes(`${path.sep}render${path.sep}effects${path.sep}`),
      )) {
        for (const { callable, name } of runtimeExports(source)) {
          // tonemap.ts exports the same curve on plain numbers (`filmicToneMap` and its steps) for unit
          // tests and capture scripts, which are not template sources. Only the install call is integration.
          if (path.basename(file) === "tonemap.ts" && name !== "installFilmicToneMapping") continue;
          // The atmosphere-only skies use the node. The numeric integral is verified by height-fog.spec.ts.
          if (path.basename(file) === "heightFog.ts" && name === "heightFogDepth") continue;
          // The atmosphere's named overrides are consumed by setupSky in the same file.
          if (path.basename(file) === "sky.ts" && name === "SKY_OPTIONS") {
            expect(callable).toBe(false);
            expect(source).toContain("clouds = SKY_OPTIONS.clouds");
            expect(source).toContain("SKY_OPTIONS.ground,");
            continue;
          }
          // The authored strength override is consumed by its factory; the callable factory below
          // must still be called from another render module.
          if (path.basename(file) === "temporalDetailStage.ts" && name === "temporalDetail") {
            expect(callable).toBe(false);
            expect(source).toMatch(/\bconst\s+\w+\s*=\s*temporalDetail\.strength\b/u);
            continue;
          }
          const caller = sources.some(
            ([candidate, candidateSource]) =>
              candidate !== file &&
              (callable ? callPattern(name) : referencePattern(name)).test(
                candidateSource.replace(/^\s*import .*$/gmu, ""),
              ),
          );
          expect(caller, `${template}/${path.basename(file)}:${name}`).toBe(true);
        }
      }
    }
  });

  it("should build the starter's test arena from two materials and one grid", async () => {
    const [arena, materials, palette, play, goal] = await Promise.all([
      readFile(path.join(templateRoot, "starter/src/render/arena.ts"), "utf8"),
      readFile(path.join(templateRoot, "starter/src/render/materials.ts"), "utf8"),
      readFile(path.join(templateRoot, "starter/src/render/palette.ts"), "utf8"),
      readFile(path.join(templateRoot, "starter/src/scenes/Play.ts"), "utf8"),
      readFile(path.join(templateRoot, "starter/src/entities/Goal.ts"), "utf8"),
    ]);
    // Three roles, one saturated colour. The look is legible because nothing else is blue.
    expect(arena).toContain("structureMaterial");
    expect(arena).toContain("floorMaterial");
    expect(materials).toMatch(/propMaterial[\s\S]*palette\.accent/);
    expect(palette.match(/accent:/gu)).toHaveLength(1);
    // UVs are world metres, so one grid tile is one metre on every face of every prop.
    expect(arena).toContain("worldGridUVs");
    expect(materials).toContain("export function worldGridUVs");
    // The ground the player does not stand on: that is what makes the gap a pit.
    expect(arena).toContain("GROUND_Y = -6");
    expect(arena).not.toContain("new RigidBody3D");
    // Both platforms come from the one builder, and both collide with the triangles they show.
    expect(play).toContain("platform(");
    expect(goal).toContain("platform(");
    expect(play).toContain("createArena()");
    // The kind is named, not inferred: `fromMesh` alone reads a cylinder as a box, and a
    // geometry whose offset is baked in would then collide at the world origin.
    expect(play).toContain('CollisionShape3D.fromMesh(mesh, "trimesh")');
    expect(goal).toContain('CollisionShape3D.fromMesh(mesh, "trimesh")');
    expect(play).not.toContain("Math.random(");
  });

  it("should use roundedBox for starter meshes and never teach the old vertical path", async () => {
    const sources = await sourceFiles(path.join(templateRoot, "starter"));
    for (const [file, source] of sources) {
      if (file.endsWith(`${path.sep}render${path.sep}shapes.ts`)) continue;
      expect(source, path.relative(templateRoot, file)).not.toContain("new BoxGeometry(");
      expect(source, path.relative(templateRoot, file)).not.toContain("#verticalVelocity");
    }
    const allTemplateFiles = await filesUnder(templateRoot);
    for (const file of allTemplateFiles) {
      if (/\.(?:ts|tsx|md|json)$/u.test(file))
        expect(await readFile(file, "utf8"), path.relative(templateRoot, file)).not.toContain(
          "#verticalVelocity",
        );
    }
  });

  it("should wire the spring arm, sky, and movement API", async () => {
    const play = await readFile(path.join(templateRoot, "starter/src/scenes/Play.ts"), "utf8");
    const camera = await readFile(path.join(templateRoot, "starter/src/render/camera.ts"), "utf8");
    const starterPlayer = await readFile(
      path.join(templateRoot, "starter/src/entities/Player.ts"),
      "utf8",
    );
    const minimalPlayer = await readFile(
      path.join(templateRoot, "minimal/src/entities/Player.ts"),
      "utf8",
    );
    expect(play).toContain("createSpringArm");
    expect(play).toContain("createSpringArm(ctx.camera");
    expect(play).toContain("springArm");
    expect(play).toContain("block(");
    expect(play).toContain("setupSky");
    expect(play).toContain("setupSky(ctx.scene");
    expect(play).toContain("KILL_PLANE");
    expect(play).toContain("player.respawn()");
    expect(play).toContain("if (respawned) frameCtx.state.flush()");
    expect(play).toContain("const pickupAudio = makePickupTone(audio.listener.context)");
    expect(play).toContain('audio.play(pickupAudio, { cue: "pickup" })');
    expect(play).toContain('frameCtx.input.axis("zoom")');
    expect(play).toContain("springArm.dolly");
    expect(camera).toContain("dolly");
    for (const player of [starterPlayer, minimalPlayer]) {
      expect(player).toContain("moveAndSlide");
      expect(player).toContain("body.velocity");
      expect(player).toContain("const COYOTE_TIME = 0.12");
      expect(player).toContain("const JUMP_BUFFER = 0.14");
      expect(player).not.toContain(".move({");
    }
    // Pause and resume moved out of the menu and into `src/game.ts`, because on every native
    // target the UI is in another process and cannot call the game. It sends a named intent and
    // the game decides what the name means; both halves are asserted rather than just the button.
    const menu = await readFile(path.join(templateRoot, "starter/src/ui/Menu.tsx"), "utf8");
    expect(menu).toContain('send(paused ? "resume" : "pause")');
    const gameEntry = await readFile(path.join(templateRoot, "starter/src/game.ts"), "utf8");
    expect(gameEntry).toContain("game.pause()");
    expect(gameEntry).toContain("game.resume()");
  });

  it("should dolly the starter spring arm toward its target for positive zoom intent", () => {
    const camera = new PerspectiveCamera();
    const arm = createSpringArm(camera);
    const target = new Vector3();

    arm.snap(target);
    const startingDistance = camera.position.distanceTo(target);
    arm.dolly(1, 1 / 60);
    arm.follow(target, 1 / 60);

    expect(camera.position.distanceTo(target)).toBeLessThan(startingDistance);
  });

  it("should demonstrate the complete ctx lifecycle surface", async () => {
    const play = await readFile(path.join(templateRoot, "starter/src/scenes/Play.ts"), "utf8");
    const menu = await readFile(path.join(templateRoot, "starter/src/ui/Menu.tsx"), "utf8");
    const gameEntry = await readFile(path.join(templateRoot, "starter/src/game.ts"), "utf8");
    expect(play).toContain('frameCtx.goto("play")');
    expect(play).toContain("frameCtx.state.set(Play.initialState)");
    expect(play).toContain("frameCtx.state.flush()");
    expect(play).toContain("ctx.tween(");
    expect(play).toContain("ctx.after(");
    expect(play).toContain("pickup.monitoring = false");
    // The restart button sends an intent; `src/game.ts` is what calls goto.
    expect(menu).toContain('send("restart")');
    expect(gameEntry).toContain('game.goto("play")');

    const restart = JSON.parse(
      await readFile(path.join(templatePlaytestRoot, "starter/restart.playtest.json"), "utf8"),
    ) as {
      assert: {
        resources: Array<{
          atSteps?: Array<{ equals: number; label: string }>;
          changed?: boolean;
          equals?: number;
          path: string;
        }>;
      };
    };
    const score = restart.assert.resources.find(
      ({ path: resourcePath }) => resourcePath === "score",
    );
    expect(score).toMatchObject({
      atSteps: [
        { equals: 1, label: "collected" },
        { equals: 0, label: "restarted" },
      ],
    });
    expect(score?.changed).toBeUndefined();
    // audio, player and goal survive the collect; the pickup is the fourth and is removed
    // when it is taken, so the restart puts the count back up rather than down.
    expect(restart.assert.resources).toContainEqual({
      atSteps: [
        { equals: 3, label: "collected" },
        { equals: 4, label: "restarted" },
      ],
      id: "state",
      path: "entityCount",
    });

    const contextSkill = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-context/SKILL.md",
      ),
      "utf8",
    );
    expect(contextSkill).toContain("# ThreeNative context surface");
    expect(contextSkill).toContain('| `ctx.goto("<scene-name>")` |');
    expect(contextSkill).toContain("`ctx.goto(name)` rebuilds the scene without resetting state");
    expect(contextSkill).toContain("ctx.state.set({ /* copy this game's initial-state shape */ })");
    expect(contextSkill).toContain(
      '`game.goto("<scene-name>")` from React resets declared initial state first',
    );
    expect(contextSkill).toContain("deterministic only when `defineGame({ seed })` is configured");
    expect(contextSkill).toContain("goto` and then `return`");
    expect(contextSkill).not.toContain("That is your entire restart button");
    expect(contextSkill).not.toContain("probably does not exist");
    for (const template of await templateNames()) {
      const agents = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(agents).toContain("`threenative-context`");
    }
  });

  it("should decay the platformer coyote timer every update", async () => {
    const runner = await readFile(
      path.join(templateRoot, "platformer/src/entities/Runner.ts"),
      "utf8",
    );
    expect(runner).toContain("this.#coyote = Math.max(0, this.#coyote - dt);");
  });

  it("should make one atmosphere the background, the environment and the fog", async () => {
    const sky = await readFile(path.join(templateRoot, "starter/src/render/sky.ts"), "utf8");
    expect(sky).toContain("scene.background = environment");
    expect(sky).toContain("scene.environment = environment");
    expect(sky).toContain("scene.environmentIntensity");
    expect(sky).toContain(
      "scene.fogNode = heightFogNode(fog, { ...ATMOSPHERE_FOG }, SUN_DIRECTION)",
    );
    expect(sky).toMatch(/new FogExp2\(\s*palette\.\w+, 0\)/u);
    // Keep the playable 20 m course visible using the atmosphere's actual height fog recipe.
    const { HEIGHT_FOG, heightFogDepth } = await import(
      "../templates/starter/src/render/heightFog.js"
    );
    const density = 0.00436 * Math.LN2;
    expect(sky).toContain("density: 0.00436 * Math.LN2");
    expect(sky).toContain("heightFalloff: 0.02");
    expect(sky).toContain("fogHeight: -68.5");
    expect(sky).toContain("startDistance: 0");
    const depth = heightFogDepth(
      { ...HEIGHT_FOG, density, heightFalloff: 0.02, fogHeight: -68.5, startDistance: 0 },
      0,
      0,
      20,
    );
    expect(1 - 2 ** -depth).toBeGreaterThan(0);
    expect(1 - 2 ** -depth).toBeLessThan(0.02);
  });

  it("should never let fog swallow a template's sky dome", async () => {
    // A sky dome is the horizon, so fog must never apply to it. Where it does and the dome sits
    // at or past the fog far plane, the dome renders as one flat fog-coloured wash and the
    // authored gradient never reaches the screen. Round 9 found this shipping in four templates
    // at once — starter, minimal, platformer and shooter — with nothing reporting it: typecheck,
    // lint and every playtest pass on a flat sky.
    const skies = (await readdir(templateRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(templateRoot, entry.name, "src/render/sky.ts"));
    const checked: string[] = [];
    for (const file of skies) {
      const source = await readFile(file, "utf8").catch(() => undefined);
      if (source === undefined) continue;
      checked.push(file);
      // Not every kit has a dome. Four put the captured sky photograph straight on
      // `scene.background` instead — `minimal`, `puzzle`, `rts`, `starter` — and `puzzle`'s walls
      // are 1.9 m tall, so what a dome-less kit sees above its own room is the photograph rather
      // than a hard-edged gradient triangle: a hole in the room. So the rule is conditional on
      // there being a dome, and the else branch is not an escape hatch: a `sky.ts` that draws no
      // dome must still say what the horizon *is*, by setting `scene.background`. A file that
      // does neither is the defect this test was written for, and still fails.
      const drawsDome = /BackSide/u.test(source);
      if (!drawsDome) {
        expect(source, `${file}: a sky with no dome must still set scene.background`).toMatch(
          /scene\.background\s*=/u,
        );
        continue;
      }
      // A dome whose colour comes from an atmosphere node builds `MeshBasicNodeMaterial`; the
      // contract is the `fog: false` flag on whichever of the two the template chose, never the
      // class name, so matching only the non-node class would let a fogged node dome through.
      const material = /new MeshBasic(?:Node)?Material\(\{[^}]*\}\)/u.exec(source)?.[0];
      expect(material, `${file}: sky dome must build a MeshBasic(Node)Material`).toBeDefined();
      expect(material, `${file}: sky dome material must set fog: false`).toContain("fog: false");
    }
    // Fail closed: a glob that matched nothing would otherwise pass this test silently.
    expect(checked.length).toBeGreaterThanOrEqual(4);
  });

  it("should document the rigged-asset path and AnimationPlayer", async () => {
    for (const template of templates) {
      const agents = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(agents).toContain("AnimationPlayer");
      expect(agents).toContain(".glb` in `assets/");
      expect(agents).toContain("ctx.assets.model");
    }
  });

  // A generated project's agent cannot fix a framework bug: the packages arrive as bundled JS
  // with no sourcemaps. Left without an instruction it either stalls on the gap or contorts the
  // game around it, and both outcomes are worse than a plain Three.js patch plus a report of what
  // blocked it. Every template says so, because the agent reads only the one it was scaffolded
  // with.
  it("should tell the agent to drop to plain Three.js when the framework blocks it", async () => {
    const names = (await readdir(templateRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(names.length).toBeGreaterThan(3);
    for (const template of names) {
      const agents = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(agents, template).toContain("## When the framework blocks you, write plain Three.js");
      expect(agents, template).toMatch(/broken, missing, or does not do what you need/);
      expect(agents, template).toMatch(/Report what blocked you/);
    }
  });

  it("should make core the single automatic owner of external MCP dependencies", async () => {
    const packagesRoot = path.resolve("packages");
    for (const entry of await readdir(packagesRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifestPath = path.join(packagesRoot, entry.name, "package.json");
      const manifest = await readFile(manifestPath, "utf8").catch(() => undefined);
      for (const packageName of externalMcps) {
        if (entry.name === "core") expect(manifest ?? "", packageName).toContain(packageName);
        else expect(manifest ?? "", `${entry.name}/${packageName}`).not.toContain(packageName);
      }
    }
  });

  it("should keep the package instructions under 100 lines and each kit router at most 120", async () => {
    const packageAgents = await readFile(
      path.resolve("packages/create-threenative/AGENTS.md"),
      "utf8",
    );
    expect(
      packageAgents.split(/\r?\n/u).length,
      "packages/create-threenative/AGENTS.md",
    ).toBeLessThan(100);
    for (const template of await templateNames()) {
      const agents = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(agents.split(/\r?\n/u).length, `${template}/AGENTS.md`).toBeLessThanOrEqual(120);
    }

    // One stored copy per skill: the scaffolder links `.claude/skills` into it, so a drifted
    // second adapter is no longer expressible and only the stored body needs its markers.
    for (const [skill, ...markers] of authoringSkills) {
      const body = await readFile(
        path.resolve("packages/create-threenative/agent-files/.agents/skills", skill, "SKILL.md"),
        "utf8",
      );
      for (const marker of markers) expect(body, `${skill}/${marker}`).toContain(marker);
    }
  });

  it("names the engine flow in order, with only tools its MCP servers serve (PRD-825)", async () => {
    // The router is the one place a cold agent learns the tool calls: capability search before
    // reference search before assets, each tool named and each served by its pinned surface.
    const served = new Set<string>();
    for (const surface of ["engine", "asset", "sculpt", "animation", "devtools", "terrain"]) {
      const json = JSON.parse(
        await readFile(
          path.resolve(`packages/create-threenative/${surface}-mcp-tools.json`),
          "utf8",
        ),
      ) as { tools: string[] };
      for (const tool of json.tools) served.add(tool);
    }
    const flow = [
      'engine_search_capabilities {situation: "<the whole request>", scope: "request"}',
      "engine_search_references",
      "engine_reference_detail",
      "engine_watch_reference",
      'engine_search_capabilities {situation, scope: "mechanic"}',
      "engine_capability_detail",
      "`prd-creator`",
      "`asset_search`",
      "`asset_get`",
      "`asset_download`",
      "sculpt_plan",
      "animation_inspect",
    ];
    for (const template of await templateNames()) {
      for (const file of ["AGENTS.md", "CLAUDE.md"]) {
        const instructions = await readFile(path.join(templateRoot, template, file), "utf8");
        let previous = -1;
        for (const step of flow) {
          const offset = instructions.indexOf(step, previous + 1);
          expect(offset, `${template}/${file} names '${step}' in flow order`).toBeGreaterThan(
            previous,
          );
          previous = offset;
        }
        const mcp = instructions.split("## MCP servers")[1]?.split("\n## ")[0] ?? "";
        expect(mcp, `${template}/${file} names a devtools tool`).toContain(
          "performance_start_trace",
        );
        const named = [
          ...instructions.matchAll(
            /`((?:engine|asset|audio|mesh|sculpt|animation|terrain|performance)_[a-z_]+)`/gu,
          ),
        ];
        expect(named.length, `${template}/${file} names tools`).toBeGreaterThan(10);
        for (const [, tool] of named) {
          expect(served.has(tool ?? ""), `${template}/${file}: '${tool}' is served`).toBe(true);
        }
        expect(instructions, `${template}/${file}/explicit approval`).toMatch(
          /explicit approval/iu,
        );
        expect(instructions, `${template}/${file}/adaptation rule`).toContain(
          "Build similar mechanics tuned to this game",
        );
        expect(instructions, `${template}/${file}/source rules`).toContain(
          "Cite `file:line` per `threenative-capabilities`",
        );
        expect(instructions, `${template}/${file}/no-user route`).toContain("With no user");
      }
    }
  });

  it("routes a new game through the requested eight stages in order", async () => {
    const gate = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-capabilities/SKILL.md",
      ),
      "utf8",
    );
    const fresh = gate.split("## New game")[1]?.split("## Existing game")[0] ?? "";
    let previous = -1;
    for (const stage of [
      "Kit",
      "Mechanics",
      "Built-ins",
      "Plan",
      "Assets",
      "Build",
      "Prove",
      "Report",
    ]) {
      const offset = fresh.indexOf(`**${stage}**`);
      expect(offset, stage).toBeGreaterThan(previous);
      previous = offset;
    }
    expect(fresh).toContain("no kit matches, use `minimal`");
    const mechanics = fresh.split("**Mechanics**")[1]?.split("**Built-ins**")[0] ?? "";
    for (const tool of ["engine_search_references", "engine_reference_detail"])
      expect(mechanics, tool).toContain(tool);
    const builtIns = fresh.split("**Built-ins**")[1]?.split("**Plan**")[0] ?? "";
    for (const tool of ["engine_search_capabilities", "engine_capability_detail"])
      expect(builtIns, tool).toContain(tool);
    // A card states the numbers, never the arc: the route has to say how to watch the mechanic.
    expect(mechanics).toContain("engine_watch_reference");
    expect(mechanics).toContain("watch.mjs");
    expect(mechanics).toContain("--frames");
    expect(mechanics).toContain("gameplay frames unavailable");
    expect(fresh).toContain("threenative-reverse-engineer");
    expect(fresh).toContain("engine_capabilities");
  });

  it("reaches every MCP server from a session started outside the game folder", async () => {
    // PRD-750 cold build 8: the agent scaffolded mid-session, read CLAUDE.md and this skill, had
    // no mcp__threenative-* tool and called none. Both files it reads name the bridge.
    const bridge = "node node_modules/@threenative/core/mcp/call.mjs <server> <tool> '<json>'";
    const gate = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-capabilities/SKILL.md",
      ),
      "utf8",
    );
    expect(gate.replace(/\s+/gu, " ")).toContain(bridge);
    expect(gate, "skill ToolSearch line").toContain("`ToolSearch` `select:` plus the exact names");
    for (const name of discoverTemplateNames()) {
      const agents = await readFile(path.join(templateRoot, name, "AGENTS.md"), "utf8");
      expect(agents, name).toContain(bridge);
      // PRD-825: a session started in the folder has the tools, deferred; the bridge is the fallback.
      expect(agents, `${name}/ToolSearch`).toMatch(
        /`ToolSearch` `select:` plus the exact names, for example `select:mcp__threenative-engine__engine_search_capabilities,/u,
      );
      expect(agents.indexOf("ToolSearch"), `${name}/ToolSearch before bridge`).toBeLessThan(
        agents.indexOf("call.mjs"),
      );
    }
  });

  it("opens the router with the two mandatory searches, ahead of every step", async () => {
    // Owner, 2026-11-26: searching the engine and the asset catalog is a must-have. The rule leads
    // the router so a cold agent reads it before step 1, and it names the tools the servers serve.
    for (const template of await templateNames()) {
      for (const file of ["AGENTS.md", "CLAUDE.md"]) {
        const instructions = await readFile(path.join(templateRoot, template, file), "utf8");
        const rule = instructions.indexOf("Two searches are mandatory. Skipping one is a defect.");
        expect(rule, `${template}/${file} carries the rule`).toBeGreaterThan(-1);
        expect(rule, `${template}/${file} leads step 1`).toBeLessThan(
          instructions.indexOf("1. **Kit**"),
        );
        const sentence = instructions.slice(rule, instructions.indexOf("1. **Kit**"));
        for (const tool of [
          "engine_search_capabilities",
          "engine_capability_detail",
          "asset_search",
        ])
          expect(sentence, `${template}/${file} rule names ${tool}`).toContain(`\`${tool}\``);
      }
    }
  });

  it("selects required textures from mechanics and reference context before execution", async () => {
    const gate = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-capabilities/SKILL.md",
      ),
      "utf8",
    );
    const textures = gate.split("**Assets**")[1]?.split("**Build**")[0] ?? "";
    for (const item of [
      "mechanics matches",
      "reference image",
      "threenative-asset-mcp",
      "asset_search",
      "asset_get",
      "asset_download",
      "licen",
    ])
      expect(textures, item).toContain(item);
  });

  it("requires observable mechanics assertions before a reference-image visual verdict", async () => {
    const gate = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-capabilities/SKILL.md",
      ),
      "utf8",
    );
    const proof = gate.split("**Prove**")[1]?.split("## Existing game")[0] ?? "";
    for (const item of [
      "observable state",
      "actions",
      "assertions",
      "empty",
      "screenshot",
      "Reference-image visual judge",
      "dream-loop.md",
      "supplied",
      "authorized",
      "missing",
    ])
      expect(proof, item).toContain(item);
  });

  it("searches capabilities for every change and references for every mechanic in an existing game", async () => {
    const gate = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-capabilities/SKILL.md",
      ),
      "utf8",
    );
    const existing = gate.split("## Existing game")[1] ?? "";
    expect(existing).toContain("skips step 1 and whole-game planning");
    expect(existing).toContain("Step 3 for every change");
    expect(existing).toContain("engine_search_capabilities");
    expect(existing).toContain("Step 2 for each gameplay mechanic");
    expect(existing).toContain("engine_search_references");
    expect(existing).toContain("Steps 5-8 for the change");
    expect(gate).toContain("A session with no user");
    const plan = await readFile(
      path.resolve("packages/create-threenative/agent-files/.agents/skills/prd-creator/SKILL.md"),
      "utf8",
    );
    expect(plan).toContain("new games only");
    expect(plan).not.toContain("six-section discovery record");
  });

  it("delegates bounded areas in step 6 before coordinator integration and playtest", async () => {
    const gate = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-capabilities/SKILL.md",
      ),
      "utf8",
    );
    const build = gate.split("6. **Build**")[1]?.split("7. **Prove**")[0] ?? "";
    for (const requirement of [
      "subagents",
      "specific areas",
      "bounded",
      "file ownership",
      "coordinator",
      "integrat",
      "before step 7",
      "acceptance",
      "catch-all",
    ])
      expect(build, `New game/${requirement}`).toContain(requirement);
    const existing = gate.split("## Existing game")[1] ?? "";
    for (const requirement of ["ownership", "coordinator", "catch-all"])
      expect(existing, `Existing game/${requirement}`).toContain(requirement);
    const plan = await readFile(
      path.resolve("packages/create-threenative/agent-files/.agents/skills/prd-creator/SKILL.md"),
      "utf8",
    );
    expect(plan).toContain("subagents");
    expect(plan).toContain("file ownership");
    expect(plan).toContain("coordinator");
    for (const requirement of ["Asset slots", "placeholder", "procedural", "pre-made", "custom"])
      expect(plan, `asset plan/${requirement}`).toContain(requirement);
    const goal = plan.split("## Execution goal")[1] ?? "";
    for (const requirement of ["/goal", '"passes": true', "Stop", "no score gain", "cost cap"])
      expect(goal, `execution goal/${requirement}`).toContain(requirement);
  });

  it("keeps all kit entry points and the injected hook on the same new/existing routes", async () => {
    for (const template of await templateNames()) {
      const instructions = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(instructions, template).toContain("## Authoring flow");
      expect(instructions, template).toContain("A change to an existing game repeats steps 2-3");
      expect(instructions, template).toContain("(new game only)");
    }
    const hook = path.resolve(
      "packages/create-threenative/agent-files/.claude/hooks/ponytail-context.mjs",
    );
    const run = spawnSync(process.execPath, [hook], {
      encoding: "utf8",
      input: '{"hook_event_name":"UserPromptSubmit"}',
    });
    expect(run.status, run.stderr).toBe(0);
    const context = JSON.parse(run.stdout).hookSpecificOutput.additionalContext as string;
    expect(context).toContain("Authoring flow in `AGENTS.md`");
    expect(context).toContain("before the first new `src/` file");
    expect(context).not.toMatch(/steps? \d/u);
  });

  // The project hook is the force: it re-injects the ruleset every session, prompt and subagent
  // so the inline AGENTS.md rule cannot drift out of the model's context. Proves the shipped
  // script emits the capability-first rung in the JSON envelope both hosts read, and honours the
  // off switch.
  it("should inject the capability-first ponytail rule from the shipped project hook", () => {
    const hook = path.resolve(
      "packages/create-threenative/agent-files/.claude/hooks/ponytail-context.mjs",
    );
    const payload = JSON.stringify({ hook_event_name: "UserPromptSubmit" });
    const run = spawnSync(process.execPath, [hook], { encoding: "utf8", input: payload });
    expect(run.status, run.stderr).toBe(0);
    const output = JSON.parse(run.stdout) as {
      hookSpecificOutput?: { additionalContext?: string; hookEventName?: string };
    };
    expect(output.hookSpecificOutput?.hookEventName).toBe("UserPromptSubmit");
    const context = output.hookSpecificOutput?.additionalContext ?? "";
    expect(context).toContain("threenative-capabilities");
    expect(context).not.toContain("engine_search_capabilities");
    expect(context).toContain("no code, level layouts, character names or art");
    expect(context).toContain("stop ponytail");
    const off = spawnSync(process.execPath, [hook], {
      encoding: "utf8",
      input: payload,
      env: { ...process.env, PONYTAIL: "off" },
    });
    expect(off.stdout).toBe("");
  });

  it("should proactively reuse the active browser session for Fab CLI authentication", async () => {
    const skill = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-assets/SKILL.md",
      ),
      "utf8",
    );
    expect(skill).toContain("fabcli auth login");
    expect(skill).toContain("Claude browser");
    expect(skill).toContain("chrome:control-chrome");
    expect(skill).toMatch(/active.*session/iu);
    expect(skill).toMatch(/never.*(?:cookie|token)|(?:cookie|token).*never/iu);
    expect(skill).toMatch(/Unreal-only/iu);
    expect(skill).toContain("`fab_import_asset`");
    expect(skill).toContain("`asset_import_unreal`");
    expect(skill).toContain("UNREAL_SOURCE_UNCOOKED");
  });

  it("should document a bounded performance assertion in every template", async () => {
    const skill = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-performance/SKILL.md",
      ),
      "utf8",
    );
    // 285 (was 260): the slow-game order — playtest trace, then the `threenative-devtools` MCP.
    expect(skill.split(/\s+/u).filter(Boolean).length).toBeLessThan(285);
    expect(skill).toContain(
      "node_modules/create-threenative/agent-docs/references/assertion-reference.md#performance",
    );
    expect(skill).toMatch(performanceBoundPattern);
    for (const template of await templateNames()) {
      const agents = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(agents, `${template}/threenative-performance`).toContain("`threenative-performance`");
    }
  });

  it("should render every platform performance target into every template", async () => {
    const expectedTargets = [
      "|1|Starter/browser-desktop|60fps|display-refresh|",
      "|1|Starter/browser-Android|30fps|58fps|",
      "|1|Starter/native-desktop|60fps|display-refresh|",
      "|1|Starter/native-Android|55fps|58fps|",
      "|1|Starter/native-iOS|unverified|no-number|",
      "|1|All-platform/hostGap-p95|—|≤4ms|",
      "|1|All-platform/update-p95|—|≤2ms|",
      "|1|All-platform/residual-p95|—|≤0.5ms|",
      "|1|All-platform/overlay-p95|—|≤1ms|",
      "|2|Same-device-fps-parity|.85|.95|",
      "|2|Inverted-render-p95-parity|.80|.95|",
      "|3|Light|55fps|58fps|",
      "|3|Medium|30fps|58fps|",
      "|3|Heavy|30fps|58fps|",
      "|4|Sustained-duration|10min|10min|",
      "|4|Final/opening-fps|.75|.90|",
      "|4|Last-minute-heavy|25fps|50fps|",
      "|4|Peak-battery-temperature|≤45C|≤40C|",
      "|4|Thermal-status|≤2|≤1|",
      "|4|Whole-device-current|—|report;not-gated|",
    ] as const;
    const skill = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-performance/SKILL.md",
      ),
      "utf8",
    );
    expect(skill).toContain("Unexecuted platforms stay unverified");
    expect(skill).toContain(
      "Withdraw thermally-confounded Tiers 1–3 comparisons; always report Tier 4",
    );
    for (const target of expectedTargets) expect(skill).toContain(target);

    for (const template of await templateNames()) {
      const agents = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(agents, `${template}/unexecuted`).toContain("`threenative-performance`");
    }
  });

  // P2-2: the same checker the scripts-side spec exercises on fixtures, run over the real
  // template tree. A template that grows past its measured word budget, drops a mandatory
  // inline section, names a reference page the bundle does not ship, or whose CLAUDE.md
  // mirror drifted, fails here with a diagnostic naming the defect.
  it("should keep every generated instruction pair bounded", async () => {
    const audits = await auditAllTemplates(path.resolve("."));
    // A floor, not a pin, for the same reason as the performance-scenario contract above.
    expect(audits.length).toBeGreaterThanOrEqual(8);
    for (const audit of audits) {
      expect(
        audit.violations,
        `${audit.template}: ${audit.violations.map(({ message }) => message).join("; ")}`,
      ).toEqual([]);
    }
    for (const audit of audits) {
      // The bundle pages a template's instructions name must be exactly the ones the
      // scaffolder ships, so discovery cannot silently rot.
      expect(audit.references.length, `${audit.template} references nothing`).toBeGreaterThan(0);
    }
  });

  it.each(scaffoldTemplates)(
    "%s should scaffold flat agent docs without shared marker comments",
    async (template) => {
      const root = await makeTempDir("threenative-shared-agent-scaffold-");
      const skillPaths = authoringSkills.flatMap(([skill]) => [
        `.agents/skills/${skill}/SKILL.md`,
        `.claude/skills/${skill}/SKILL.md`,
      ]);
      try {
        const result = await createProject(
          { install: false, target: `generated-${template}`, template },
          root,
        );
        for (const file of ["AGENTS.md", "CLAUDE.md"]) {
          const docs = await readFile(path.join(result.target, file), "utf8");
          expect(docs, `${template}/${file}`).not.toMatch(/<!--\s*(?:shared:|\/shared)/u);
          expect(docs.split(/\r?\n/u).length, `${template}/${file}`).toBeLessThanOrEqual(122);
          expect(docs, `${template}/${file}/authoring flow`).toContain("## Authoring flow");
          expect(
            docs.indexOf("`threenative-capabilities`"),
            `${template}/${file}/capabilities before PRD`,
          ).toBeLessThan(docs.indexOf("`prd-creator`"));
        }
        for (const relativePath of skillPaths) {
          const skill = await readFile(path.join(result.target, relativePath), "utf8");
          expect(skill, `${template}/${relativePath}`).toContain("name:");
          if (relativePath.includes("threenative-capabilities")) {
            expect(skill, `${template}/${relativePath}/planning prerequisite`).toContain(
              "critical planning prerequisite",
            );
            expect(skill, `${template}/${relativePath}/PRD handoff`).toContain("`prd-creator`");
          }
        }
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    },
    30_000,
  );

  it("should document only tools the pinned sculpt MCP serves", async () => {
    const surface = JSON.parse(
      await readFile(path.resolve("packages/create-threenative/sculpt-mcp-tools.json"), "utf8"),
    ) as { recommended: string[]; tools: string[]; version: string };
    const served = new Set(surface.tools);
    const skill = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-assets/SKILL.md",
      ),
      "utf8",
    );
    const mentioned = [...skill.matchAll(/`(sculpt_[a-z0-9_]+)`/gu)].map(
      (match) => match[1] as string,
    );
    expect(mentioned.filter((name) => !served.has(name))).toEqual([]);
    for (const name of surface.recommended) expect(skill, name).toContain(name);
    const coreManifest = JSON.parse(
      await readFile(path.resolve("packages/core/package.json"), "utf8"),
    ) as { dependencies?: Record<string, string> };
    expect(coreManifest.dependencies?.["threenative-sculpt-mcp"]).toBe(surface.version);
  });

  it("should list @types/three in every template that runs tsc", async () => {
    for (const template of await typecheckTemplates()) {
      const packageJson = JSON.parse(
        await readFile(path.join(templateRoot, template, "package.json"), "utf8"),
      ) as { devDependencies?: Record<string, string> };
      expect(packageJson.devDependencies?.["@types/three"], template).toBeDefined();
    }
  });

  it("should build the platformer's collision from the level the player can see", async () => {
    // The platformer's world is authored geometry, so the collider is the same mesh the camera
    // draws — never a stand-in. `buildStaticColliders` reads the scene root, and the game's own
    // predicate is what keeps several thousand decorative meshes out of collision.
    const play = await readFile(path.join(templateRoot, "platformer/src/scenes/Play.ts"), "utf8");
    const stage = await readFile(path.join(templateRoot, "platformer/src/level/Stage.ts"), "utf8");
    expect(play).toContain("buildStaticColliders(ctx, stage.group");
    expect(play).toContain("object.userData.solid === true");
    expect(stage).toContain("mesh.userData.solid = true");
    expect(stage).not.toContain("visible: false");
  });

  // `vite build` does not typecheck, so a template can ship a red `npm run typecheck` and still
  // pass every other gate here — which is exactly what happened: the starter's render chain
  // shipped 16 errors on a scaffold nobody had edited. This runs the script the template itself
  // advertises, on a scaffold nobody has edited, against the same `three` and `@types/three` a
  // user installs. Full qualification delegates this same compiler proof to the required hosted
  // pristine matrix; the protected verdict verifies every actual successful compiler step.
  it.skipIf(delegatePristineTypechecks)(
    "should typecheck a pristine scaffold of every template that advertises the script",
    async () => {
      // Every template is checked before anything is reported: stopping at the first red would
      // leave the templates after it untested, which is how a hole this size stays open.
      const failures: string[] = [];
      for (const template of await typecheckTemplates()) {
        const root = await makeTempDir(`threenative-${template}-typecheck-`);
        try {
          const result = await createProject({ install: false, target: template, template }, root);
          await linkScaffoldBuildDependencies(result.target);
          await execFileAsync("pnpm", ["typecheck"], { cwd: result.target });
        } catch (error) {
          // `tsc` names the file and line on stdout; without it the failure says only that a
          // command exited non-zero, which is not a report anyone can act on.
          const details = error as { stdout?: string; stderr?: string };
          const output = `${details.stdout ?? ""}${details.stderr ?? ""}`.trim();
          failures.push(`${template}:\n${output === "" ? String(error) : output}`);
        } finally {
          await rm(root, { force: true, recursive: true });
        }
      }
      expect(failures.join("\n\n")).toBe("");
    },
    180_000,
  );

  it("should build a starter scaffold after pruning its optional effect sources", async () => {
    // `effects/` ships three standalone TSL effect sources the starter's own look never imports:
    // real, typechecked algorithm code that sits beside the default look instead of inside it (the
    // pristine-scaffold typecheck above is what proves those sources compile). Deleting the folder
    // is a supported edit, and the gate is that the scaffold still builds without it — which is
    // what proves the default look is genuinely independent of these optional sources.
    const root = await makeTempDir("threenative-optional-effects-");
    try {
      const result = await createProject(
        { install: false, target: "optional-effects", template: "starter" },
        root,
      );
      for (const file of ["lensDistortion.ts", "sparkle.ts", "gradualBackground.ts"]) {
        await expect(
          readFile(path.join(result.target, "src/render/effects", file), "utf8"),
        ).resolves.toBeTruthy();
      }
      await rm(path.join(result.target, "src/render/effects"), { force: true, recursive: true });
      await linkScaffoldBuildDependencies(result.target);
      const vite = await findPnpmPackage("vite");
      await execFileAsync(process.execPath, [path.join(vite, "bin/vite.js"), "build"], {
        cwd: result.target,
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
    // A Vite build of the scaffold took 34 s on a loaded CI runner (main run 39226537203).
  }, 120_000);

  it("should document and apply the forward axis conversion once per template", async () => {
    const movementFiles = [
      ["starter", "src/entities/Player.ts"],
      ["minimal", "src/entities/Player.ts"],
      ["platformer", "src/entities/Runner.ts"],
    ] as const;
    for (const [template, relativePath] of movementFiles) {
      const source = await readFile(path.join(templateRoot, template, relativePath), "utf8");
      const agents = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(
        source.split("\n").filter((line) => line.includes("-move.y")),
        template,
      ).toHaveLength(1);
      expect(agents).toContain('input.vector("move").y` is +up');
      expect(agents).toContain("`-move.y` conversion");
    }
    const forward = JSON.parse(
      await readFile(path.join(templatePlaytestRoot, "starter/forward.playtest.json"), "utf8"),
    ) as { assert?: { movement?: { minAxisDelta?: { axis?: string; min?: number } } } };
    expect(forward.assert?.movement?.minAxisDelta).toEqual({ axis: "-z", min: 0.5 });
  });

  // Every template reads `input.vector("move")` and six of the seven used to inherit that
  // binding invisibly from a default, so nothing in the generated project showed an agent what
  // an axis binding looks like. The same templates bound their buttons with `down`, teaching
  // the reading of that field the type does not mean. Round 9 friction ledger.
  it("should declare the move axis and bind buttons with keys", async () => {
    const names = (await readdir(templateRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(names.length).toBeGreaterThan(3);
    for (const template of names) {
      const source = await readFile(path.join(templateRoot, template, "src/game.ts"), "utf8");
      expect(source, template).toMatch(/move: \{[\s\S]*?up: \[/);
      // A *button* bound with `down` reads the field as "is this key held", so the action only
      // ever fires on a press and never releases. A two-way axis is the opposite case: `up` and
      // `down` are its two ends, which is what `vector()` reads, so a single-line binding that has
      // an `up` is an axis and not a button. Sailing binds its sheets that way on purpose — a helm
      // and a set of sheets are two independent controls, and `vector("move")` clamps their
      // diagonal to unit length, which is wrong for a ship.
      const buttonBindings = source
        .split("\n")
        .filter((line) => /^\s+\w+: \{[^\n]*\bdown: \[/.test(line))
        .filter((line) => !/\bup: \[/.test(line));
      expect(buttonBindings, `${template} binds a button with down instead of keys`).toEqual([]);
    }
  });

  // The generated instructions told an agent to use xvfb-run, which replaces a successful
  // command's exit status with a failing one, and listed Chromium flags without
  // --enable-features=Vulkan — documenting the SwiftShader configuration the same file calls
  // invalid evidence.
  it("should never instruct xvfb-run or a flag list missing Vulkan", async () => {
    const names = (await readdir(templateRoot, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    for (const template of names) {
      const agentsPath = path.join(templateRoot, template, "AGENTS.md");
      const agents = await readFile(agentsPath, "utf8").catch(() => undefined);
      if (agents === undefined) continue;
      const lines = agents.split("\n");
      lines.forEach((line, index) => {
        // A mention is fine when it carries the warning; an instruction to run it is not.
        // The warning wraps, so read the sentence around the mention rather than the line.
        if (/xvfb-run/.test(line)) {
          const sentence = lines.slice(Math.max(0, index - 3), index + 4).join(" ");
          expect(sentence, `${template} AGENTS.md line ${index + 1}`).toMatch(
            /\bnot\b|\bnever\b|rather than|replaces a successful/i,
          );
        }
      });
      // Positive requirement rather than a guard against the old flag list: a file that tells
      // an agent how to capture WebGPU must name the configuration that actually reaches the
      // GPU driver, not one that leaves Chromium on its CPU rasteriser.
      if (/headed/i.test(agents) && /WebGPU/.test(agents)) {
        expect(agents, `${template} AGENTS.md`).toMatch(
          /--browser-recipe webgpu|--enable-features=Vulkan/,
        );
      }
    }
  });

  it("should document the asset MCP lean default and detailed AI projection modes", async () => {
    const assetsSkill = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-assets/SKILL.md",
      ),
      "utf8",
    );
    const capabilitiesSkill = await readFile(
      path.resolve(
        "packages/create-threenative/agent-files/.agents/skills/threenative-capabilities/SKILL.md",
      ),
      "utf8",
    );
    const projectionRef = await readFile(
      path.resolve("packages/create-threenative/agent-docs/references/texture-projection.md"),
      "utf8",
    );
    for (const [label, doc] of [
      ["threenative-assets/SKILL.md", assetsSkill],
      ["threenative-capabilities/SKILL.md", capabilitiesSkill],
      ["texture-projection.md", projectionRef],
    ] as const) {
      expect(doc, `${label} lean default`).toMatch(/default.*\blean\b|\blean\b.*default/iu);
      expect(doc, `${label} detailed mode`).toMatch(/\bdetailed\b/u);
    }
    for (const [label, doc] of [
      ["threenative-assets/SKILL.md", assetsSkill],
      ["texture-projection.md", projectionRef],
    ] as const) {
      expect(doc, `${label} CLI flag`).toContain("--mode lean");
      expect(doc, `${label} env var`).toContain("THREENATIVE_TEXTURE_MODE");
    }
    for (const template of await templateNames()) {
      const agents = await readFile(path.join(templateRoot, template, "AGENTS.md"), "utf8");
      expect(agents, `${template} AGENTS.md lean default`).toMatch(
        /default to `threenative-assets` `lean` mode/u,
      );
      expect(agents, `${template} AGENTS.md dual modes`).toMatch(
        /`lean` default vs `detailed` AI mode/u,
      );
    }
  });
});
