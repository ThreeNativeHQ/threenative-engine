import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import { createProject, discoverTemplateNames } from "../../create-threenative/src/index.js";
// @ts-expect-error The spike generator has no declarations.
import { deriveMeshSubclasses, stageMeshTraversal } from "../spikes/scriptc/catalog.mjs";
import {
  compileFailure,
  desktopCases,
  desktopMode,
  labRevision,
  // @ts-expect-error The spike generator has no declarations.
} from "../spikes/scriptc/desktop.mjs";
// @ts-expect-error The spike generator has no declarations.
import { nativeKit } from "../spikes/scriptc/kit.mjs";
// @ts-expect-error The spike generator has no declarations.
import { rigSource } from "../spikes/scriptc/rig.mjs";
// @ts-expect-error The spike generator has no declarations.
import { finishMeshBaseTraversal, stageSceneExtras } from "../spikes/scriptc/scene-extra.mjs";

it("separates diagnostic binaries from complete desktop package inspections", () => {
  const suite = ["desktop", "--suite", "all"];
  expect(desktopMode(["--build", ...suite])).toBe("desktop");
  expect(desktopMode(["--inspect", ...suite])).toBe("release");
  expect(desktopMode(["--replay", ...suite])).toBe("replay");
  for (const mode of ["baseline", "assess"])
    expect(desktopMode([`--${mode}`, "desktop", "--suite", "timed"])).toBe(mode);
  expect(() => desktopMode(["--inspect", "desktop", "--suite", "starter"])).toThrow();
  expect(() => desktopMode(["--inspect", ...suite, "--compile-only"])).toThrow();
  expect(() => desktopMode(["--inspect", "web", "--suite", "all"])).toThrow();
});

it("pins the lab by its own tree, so commits to other sandbox games do not stale it", () => {
  const repo = mkdtempSync(join(tmpdir(), "tn-lab-pin-"));
  try {
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: repo,
        encoding: "utf8",
      }).trim();
    git("init", "-q");
    for (const dir of ["lab", "other"]) execFileSync("mkdir", [join(repo, dir)]);
    writeFileSync(join(repo, "lab/game.ts"), "lab");
    git("add", ".");
    git("commit", "-qm", "lab");
    const pin = git("rev-parse", "HEAD");
    writeFileSync(join(repo, "other/game.ts"), "other");
    git("add", ".");
    git("commit", "-qm", "another game");
    const lab = join(repo, "lab");
    expect(labRevision(lab, pin)).toBe(pin);
    writeFileSync(join(repo, "lab/game.ts"), "edited");
    expect(() => labRevision(lab, pin)).toThrow("expected clean Stress Lab");
    git("commit", "-qam", "lab edit");
    expect(() => labRevision(lab, pin)).toThrow("expected clean Stress Lab");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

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

it("snapshots an Object3D entity with the transform fields V8's engine autoFields reports", async () => {
  // Puzzle's `seal` Group: V8 reported position, quaternion and scale. A record of plain arrays
  // passed through autoFields came out empty, so the transform goes through the reader map.
  const { autoFields } = await import("../../core/src/entity-snapshot.js");
  expect(autoFields({ position: [4, 0, -2.4] })).toEqual({});
  const runtime = readFileSync(
    resolve(import.meta.dirname, "../spikes/scriptc/kit-runtime.ts"),
    "utf8",
  );
  expect(runtime).toContain("return snapshotEntities(this.named, this.readers);");
  const add = runtime.slice(runtime.indexOf("add<T extends object>(name: string, entity: T): T {"));
  const branch = add.slice(0, add.indexOf("this.cleanup.set(entity"));
  // Rain's camera `player`: V8 also reported the camera's matrixWorld.
  expect(branch).toContain(
    "node instanceof PerspectiveCamera || node instanceof OrthographicCamera",
  );
  expect([...branch.matchAll(/^\s+(\w+): node\.\w+\.toArray\(\)/gm)].map((m) => m[1])).toEqual([
    "position",
    "quaternion",
    "matrixWorld",
    "scale",
    "position",
    "quaternion",
    "scale",
  ]);
});

it("settles a redirecting start scene on the destination's loaded world before its enter, as V8 does", () => {
  // V8 Racing: 60 physics steps had settled the cars and the race clock still read 0, so no scene
  // frame ran. Snow's props settled the same way. A direct start scene keeps its frame in the settle.
  const lifecycle = readFileSync(
    resolve(import.meta.dirname, "../spikes/scriptc/lifecycle.ts"),
    "utf8",
  );
  expect(lifecycle).toMatch(
    /if \(settling && transitions > 1\) \{\s+held\.scene = active;\s+return active;/,
  );
  expect(lifecycle).toMatch(
    /const entered = active !== held\.scene && !holdWarming;\s+if \(entered\) \{\s+if \(active\.frame !== undefined\) active\.frame\(ctx, dt\);/,
  );
  expect(lifecycle).toContain("stepSimulation(steps, active, settle > 0 && held.warming);");
  expect(lifecycle).toMatch(
    /if \(active !== null && active === held\.scene\) \{\s+held\.scene = null;\s+active\.frame = active\.enter\(ctx\);/,
  );
});

it("anchors the starter frame-budget clock on a line the lifecycle still has", () => {
  // The settle change renamed the scene-entry line; the silent replace left `startTime` unbound.
  const dir = resolve(import.meta.dirname, "../spikes/scriptc");
  const lifecycle = readFileSync(resolve(dir, "lifecycle.ts"), "utf8");
  const starter = readFileSync(resolve(dir, "starter.mjs"), "utf8");
  expect(starter).toContain(
    `.replace('    if (!playerBeginFrame(frame)) throw new Error("TN_PLAYER_METRICS");\\n', '$&    const startTime=playerClock();\\n')`,
  );
  expect(lifecycle).toContain(
    '    if (!playerBeginFrame(frame)) throw new Error("TN_PLAYER_METRICS");\n',
  );
});

it("runs ctx.beforeRender on render-only warmup draws, as core's frame loop does", () => {
  // Adventure's grass and scatter fields stream in beforeRender: V8 had 25488 blades at the
  // warmup checkpoint, Scriptw 0, because only finishFrame (after warmup) ran the callbacks.
  const dir = resolve(import.meta.dirname, "../spikes/scriptc");
  const lifecycle = readFileSync(resolve(dir, "lifecycle.ts"), "utf8");
  const runtime = readFileSync(resolve(dir, "kit-runtime.ts"), "utf8");
  expect(lifecycle).toMatch(
    /if \(frame > warmup\) game\.finishFrame\?\.\(\);\s+\/\/[^\n]*\n\s+game\.beforeRender\?\.\(\);/,
  );
  const finish = runtime.slice(
    runtime.indexOf("finishFrame(): void {"),
    runtime.indexOf("beforeRender(): void {"),
  );
  expect(finish).not.toContain("renderCallbacks");
});

it("clears an Object3D through the mirrored remove", () => {
  // Car-combat clears its arena root before adding the merged meshes: V8 saw 82 nodes, Scriptw 112.
  const parts = readFileSync(resolve(import.meta.dirname, "../spikes/scriptc/parts.ts"), "utf8");
  const object3d = parts.slice(
    parts.indexOf("class Object3D {"),
    parts.indexOf("class EventDispatcher"),
  );
  expect(object3d).toMatch(/clear\(\): this \{\s+return this\.remove\(\.\.\.this\.children\);/);
});

it("mirrors the children of a natively cloned Object3D", () => {
  // Collectathon clones each walker model: without the mirror a traversal saw 236 of V8's 440 nodes.
  const parts = readFileSync(resolve(import.meta.dirname, "../spikes/scriptc/parts.ts"), "utf8");
  const object3d = parts.slice(parts.indexOf("class Object3D {"));
  const clone = object3d.slice(object3d.indexOf("clone(recursive?: boolean): this {"));
  expect(clone.slice(0, clone.indexOf("\n  }\n"))).toMatch(
    /invoke\(this\.handle, "clone", 1\)[\s\S]*if \(recursive !== false\) copy\.readModelChildren\(\);/,
  );
});

it("finds the native start in a kit whose plugin hooks run before it", async () => {
  // @ts-expect-error The spike generator has no declarations.
  const { nativeStart } = await import("../spikes/scriptc/player.mjs");
  const out = mkdtempSync(join(tmpdir(), "tn-kit-"));
  try {
    const kit = nativeKit(
      out,
      resolve("packages/create-threenative/templates/shooter/src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    const core = readFileSync(kit.core, "utf8");
    expect(core).toContain("game.config.hooks");
    expect(core.split(nativeStart)).toHaveLength(2);
    // Every enter path merges the static town, the held redirect as well as the plain enter.
    const enters = core.split("active.frame = active.enter(ctx);").length - 1;
    expect(enters).toBeGreaterThan(0);
    expect(core.split("ctx.settleBatches(game.config.autoBatch);").length - 1).toBe(enters);
    expect(core).toContain("ctx.autoBatch?.update(ticks);");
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
    const detail = readFileSync(join(out, "kit/src/render/temporalDetailStage.ts"), "utf8");
    expect(detail).toContain("temporalDetailStages(): IDetailStage[]");
    expect(detail).toContain("colour.sample(screenUV)");
    expect(detail).toContain('settings.authoredStageNames?.includes("traa")');
    expect(race).toContain('drift:fired["drift"]');
    stageMeshTraversal(join(out, "gen"));
    const course = readFileSync(join(out, "kit/src/render/course.ts"), "utf8");
    // A traversal narrows to the shared MeshBase under the TnMeshBase alias.
    expect(course).toMatch(/object instanceof (Tn)?MeshBase/);
    expect(course).toContain("object.meshGeometry");
    expect(course).toContain("object instanceof InstancedMesh");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

it("keeps the launch pad mesh and station input on the original gameplay objects", () => {
  const out = mkdtempSync(join(tmpdir(), "tn-kit-"));
  try {
    nativeKit(
      out,
      resolve("packages/create-threenative/templates/planet-platformer/src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    const src = join(out, "kit/src");
    expect(readFileSync(join(src, "entities/HeroRig.ts"), "utf8")).toContain(
      "if (!(object instanceof SkinnedMesh)) return;",
    );
    expect(readFileSync(join(src, "world.ts"), "utf8")).toContain(
      "pad.mesh = mesh; return ctx.entities.add(spec.id, pad);",
    );
    expect(readFileSync(join(src, "scenes/Play.ts"), "utf8")).toContain(
      "if (UNDER_PLAYTEST) for (const name of STATION_NAMES)",
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 30_000);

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

it("keeps the start marker the HUD package stages around in a kit with plugin hooks", () => {
  const out = mkdtempSync(join(tmpdir(), "tn-kit-"));
  try {
    const kit = nativeKit(
      out,
      resolve("packages/create-threenative/templates/shooter/src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    const core = readFileSync(kit.core, "utf8");
    expect(core).toContain("for(const plugin of game.config.hooks)");
    // player.mjs inserts the web HUD's ready intent before exactly this line.
    expect(core).toContain("\n  ctx.goto(game.startScene);");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

it("narrows a traversal to MeshBase only while the mesh stays inside it", () => {
  const stage = (text: string) => {
    const file = ts.createSourceFile("/kit/src/scenes/Play.ts", text, ts.ScriptTarget.ESNext, true);
    const edits: [number, number, string][] = [];
    stageSceneExtras(file, edits);
    return edits
      .sort((a, b) => b[0] - a[0])
      .reduce((s, [a, b, v]) => s.slice(0, a) + v + s.slice(b), text);
  };
  const local = stage(
    'import { Mesh } from "three";\nroot.traverse((object) => {\n  if (!(object instanceof Mesh)) return;\n  object.geometry.dispose();\n});\n',
  );
  expect(local).toContain("if (!(object instanceof TnMeshBase)) return;");
  expect(local).toContain("object.geometry/*tn-mesh-slot*/.dispose();");
  // clone() hands back the narrowed class, which a Mesh variable cannot hold.
  const cloned = stage(
    'import { Mesh } from "three";\nlet banner: Mesh | undefined;\nroot.traverse((object) => {\n  if (!(object instanceof Mesh)) return;\n  banner = object.clone();\n});\n',
  );
  expect(cloned).toContain("if (!(object instanceof Mesh)) return;");
  expect(cloned).not.toContain("TnMeshBase");
});

it("derives rigged, instanced and batched meshes from the default Mesh class a Mesh slot holds", () => {
  const generated = ["BatchedMesh", "InstancedMesh", "SkinnedMesh"]
    .map((name) => `export class ${name} extends Mesh<BufferGeometry, Material> {}`)
    .join("\n");
  expect(deriveMeshSubclasses(generated)).toBe(
    "export class BatchedMesh extends Mesh {}\nexport class InstancedMesh extends Mesh {}\nexport class SkinnedMesh extends Mesh {}",
  );
  // A generator change that drops or adds one fails the build instead of trapping at runtime.
  expect(() => deriveMeshSubclasses(generated.split("\n")[0])).toThrow(
    "TN_PLAYER_MESH_SUBCLASSES 1",
  );
});

it("stages a partial record built by Object.fromEntries as a keyed table, so an absent key reads undefined", () => {
  const out = mkdtempSync(join(tmpdir(), "tn-kit-"));
  try {
    nativeKit(
      out,
      resolve("packages/create-threenative/templates/shooter/src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    const surface = readFileSync(join(out, "kit/src/render/surface.ts"), "utf8");
    // Scriptw gives Partial<Record<Surface, Texture>> a slot per key and aborts converting a map with fewer keys.
    expect(surface).toContain("let normals: { [key: string]: Texture | undefined } = {};");
    expect(surface).toContain("const NORMALS: Partial<Record<Surface, string>> = {");
    // Scriptw asserts a downcast to one Mesh specialization, so a cast traps on a Group and
    // instanceof Mesh traps on a SkinnedMesh. A traversal tests the shared MeshBase instead.
    for (const name of ["Breakables", "Target", "Enemy", "Rifle"]) {
      const entity = readFileSync(join(out, `kit/src/entities/${name}.ts`), "utf8");
      expect(entity).not.toMatch(/= \w+ as Mesh;|instanceof Mesh\)/);
      expect(entity).toContain("instanceof TnMeshBase");
    }
    const target = readFileSync(join(out, "kit/src/entities/Target.ts"), "utf8");
    expect(target).toContain(
      "const mesh = object;\n      if (mesh instanceof TnMeshBase) mesh.castShadow = false;",
    );
    const enemy = readFileSync(join(out, "kit/src/entities/Enemy.ts"), "utf8");
    expect(enemy).toContain("#bodyMeshes: TnMeshBase[] = [];");
    // The public Three check sees Mesh; the generated MeshBase and its slots replace it after.
    finishMeshBaseTraversal(join(out, "kit/src"));
    const rifle = readFileSync(join(out, "kit/src/entities/Rifle.ts"), "utf8");
    expect(rifle).toContain('import { MeshBase as TnMeshBase } from "three";');
    expect(rifle).toContain(
      "const material = (mesh instanceof TnMeshBase ? (mesh.meshMaterial as Material) : undefined);",
    );
    expect(rifle).not.toContain("tn-mesh-slot");
    const play = readFileSync(join(out, "kit/src/scenes/Play.ts"), "utf8");
    expect(play).toContain("if (!(mesh instanceof TnMeshBase)) return;");
    expect(play).toContain("const surfaces = Array.isArray(mesh.meshMaterial)");
    expect(play).not.toContain("surface as { opacity?: number");
    // A structural read of a placeholder Object3D fails Scriptw's field check on its transform.
    expect(play).not.toContain("readonly isObject3D?: boolean;");
    // The group can remain visible when only the hull is culled.
    const vehicles = readFileSync(join(out, "kit/src/render/vehicles.ts"), "utf8");
    expect(vehicles).not.toContain(".updateMatrixWorld = ");
    expect(vehicles).not.toContain("hull.onBeforeRender");
    expect(play).toContain("ctx.beforeRender(town.updateSwell)");
    // The player's typed RendererInfo cannot enter a structural union.
    expect(play).toContain("const lastInfo = ctx.renderer.info;");
    expect(play).toContain('(ctx.entities.get("player") instanceof TnPlaceholder ?');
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
    globalThis.process.env?.TN_DEBUG_SYSTEMS !== "1" ||
    globalThis.process.env?.TN_DEBUG_EXTENDED !== "1" ||
    globalThis.process.env?.TN_DEBUG_MAX !== "${max}" ||
    globalThis.process.env?.TN_UNRELATED_TEST !== undefined) throw new Error("TN_FLAGS_MISMATCH");
tn.scene = new Scene();
tn.camera = new PerspectiveCamera(50,1,0.1,10);
tn.onUpdate(() => {});`,
        );
        execFileSync(player, ["--check-game", file], {
          env: {
            ...process.env,
            TN_DEBUG_STRESS: "1",
            TN_DEBUG_SYSTEMS: "1",
            TN_DEBUG_EXTENDED: "1",
            TN_DEBUG_MAX: max,
            TN_UNRELATED_TEST: "1",
          },
        });
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
);

it("packages an in-scene HUD without dropping a separate native UI", async () => {
  // @ts-expect-error The spike generator has no declarations.
  const { packageHud } = await import("../spikes/scriptc/package.mjs");
  const out = mkdtempSync(join(tmpdir(), "tn-native-hud-"));
  try {
    for (const template of ["minimal", "roguelike", "rts"]) {
      const target = join(out, template);
      await createProject({ target, template, install: false });
      const hud = packageHud(join(target, "src/game.ts"));
      if (template === "minimal") expect(await hud).toBeUndefined();
      // Only a web UI announces ready to the game, as V8's web view does while loading.
      else {
        const staged = mkdtempSync(join(out, "hud-"));
        expect((await hud)(staged, join(target, "src/game.ts")).web).toBe(template !== "rts");
      }
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 30000);

it("opens a display-sized capture window fullscreen so the work area cannot shrink it", () => {
  // KWin fitted the 1920x1080 capture window to 1920x1016; `import -window` then saved that size.
  const host = readFileSync(
    resolve(import.meta.dirname, "../src/engine/player/scriptw_render.cpp"),
    "utf8",
  );
  const open = host.slice(
    host.indexOf("void open() {"),
    host.indexOf("presenter = std::make_unique"),
  );
  expect(open).toMatch(
    /flags::read<flags::ScriptwCaptureFrame>\(\)[\s\S]*mode->w == [\s\S]*flags \|= SDL_WINDOW_FULLSCREEN;[\s\S]*SDL_CreateWindow\("ThreeNative Scriptw", size, playerSurfaceHeight\(\), flags\)/,
  );
});

it("passes each model path to the native decoder so cooked shared images resolve", () => {
  // The cook moves embedded images to `shared/images/`; without the path the model has no images.
  const spike = resolve(import.meta.dirname, "../spikes/scriptc");
  expect(readFileSync(join(spike, "render.mjs"), "utf8")).toContain(
    'symbol:"playerDecodeModel",params:["bytes","bytes"]',
  );
  expect(readFileSync(join(spike, "kit.mjs"), "utf8")).toContain(
    "decodeModel(await this.load(path),path)",
  );
  const host = readFileSync(resolve(spike, "../../src/engine/player/scriptw_render.cpp"), "utf8");
  const decode = host.slice(host.indexOf('extern "C" double playerDecodeModel('));
  expect(decode.slice(0, decode.indexOf("pendingClips = std::move"))).toMatch(
    /options\.readUri = [\s\S]*gltf::load\(\{bytes, size\}, options\)/,
  );
});

it("stages the cooked assets the V8 desktop package reads, under their source names", async () => {
  // @ts-expect-error The spike generator has no declarations.
  const { stageCookedAssets } = await import("../spikes/scriptc/package.mjs");
  const out = mkdtempSync(join(tmpdir(), "tn-native-cook-"));
  try {
    const target = join(out, "sailing");
    await createProject({ target, template: "sailing", install: false });
    const model = readFileSync(join(target, "assets/ship.glb"));
    const staged = join(out, "staged");
    await stageCookedAssets(target, join(out, "cook"), staged);
    const cooked = join(out, "cook/public");
    const { entries } = JSON.parse(readFileSync(join(cooked, "assets.manifest.json"), "utf8"));
    const ship = entries["ship.glb"];
    expect(ship.sharedImages.length).toBeGreaterThan(0);
    for (const [name, entry] of Object.entries(entries as Record<string, { output: string }>))
      expect(
        readFileSync(join(staged, name)).equals(readFileSync(join(cooked, entry.output))),
      ).toBe(true);
    expect(readFileSync(join(staged, "ship.glb")).equals(model)).toBe(false);
    // The cooked model names its images by uri; each one resolves beside the staged model.
    const glb = readFileSync(join(staged, "ship.glb"));
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"));
    const uris = json.images.map((image: { uri?: string }) => image.uri).filter(Boolean);
    expect(uris.length).toBeGreaterThan(0);
    for (const uri of uris) expect(existsSync(join(staged, uri))).toBe(true);
    expect(existsSync(join(target, "public/assets.manifest.json"))).toBe(false);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 120000);

it.runIf(process.platform === "linux")(
  "packages native CSS from a fresh scaffold without installing or writing to the game",
  async () => {
    // @ts-expect-error The spike generator has no declarations.
    const { packageHud, packagePlayer } = await import("../spikes/scriptc/package.mjs");
    const out = mkdtempSync(join(tmpdir(), "tn-native-package-"));
    try {
      const target = join(out, "portal-puzzle");
      await createProject({ target, template: "portal-puzzle", install: false });
      writeFileSync(join(target, "src/ui/Hud.tsx"), "// A table of scores\n", { flag: "a" });
      const stylesheet = join(target, "src/style.css");
      writeFileSync(stylesheet, readFileSync(stylesheet, "utf8").replace('@source "./";', ""));
      const entry = join(target, "src/game.ts");
      const basis = join(target, "public/basis");
      mkdirSync(basis, { recursive: true });
      writeFileSync(join(basis, "basis_transcoder.js"), "export default {};");
      writeFileSync(join(basis, "basis_transcoder.wasm"), "web");
      writeFileSync(join(basis, "notice.txt"), "keep");
      const modified = statSync(target).mtimeMs;
      const style = readFileSync(join(target, "src/style.css"), "utf8");
      // The package inspector requires a native binary with a symbol table.
      const binary = join(out, "player");
      execFileSync("cc", ["-x", "c", "-", "-o", binary], { input: "int main(void) { return 0; }" });
      await packagePlayer(out, entry, binary, await packageHud(entry));
      expect(readdirSync(join(out, "linux/assets/public/basis"))).toEqual(["notice.txt"]);
      const ui = join(out, "linux/ui");
      const { stylesheets } = JSON.parse(readFileSync(join(ui, "stylesheets.json"), "utf8"));
      expect(stylesheets).toHaveLength(1);
      expect(readFileSync(join(ui, stylesheets[0]), "utf8")).toContain(".text-amber");
      expect(readdirSync(ui).filter((file) => /\.(?:html|[cm]?js)(?:\.map)?$/u.test(file))).toEqual(
        [],
      );
      expect(existsSync(join(target, "node_modules"))).toBe(false);
      expect(statSync(target).mtimeMs).toBe(modified);
      expect(readFileSync(join(target, "src/style.css"), "utf8")).toBe(style);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  30000,
);

it("reports the compiler error even when the host logged startup first", () => {
  expect(compileFailure(["TN_ENGINE_CATALOG: off", "Error: TN_CSS_UI_UNSUPPORTED_CSS"], 1)).toBe(
    "Error: TN_CSS_UI_UNSUPPORTED_CSS",
  );
  expect(compileFailure(["TN_HUD_UNSUPPORTED input"], 1)).toBe("TN_HUD_UNSUPPORTED input");
  expect(compileFailure([], 2)).toBe("compiler exit 2");
});

it("keeps fixed postprocessing tiers as data when specializing scenes", () => {
  const out = mkdtempSync(join(tmpdir(), "tn-tier-"));
  try {
    const kit = nativeKit(
      out,
      resolve("packages/create-threenative/templates/car-combat/src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    expect(
      readFileSync(join(kit.game, "../scenes/Play.ts"), "utf8").includes("this.#post.tier,"),
    ).toBe(true);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 30000);

it("specializes empty placement arrays once and traverses every native mesh", async () => {
  const out = mkdtempSync(join(tmpdir(), "tn-placements-"));
  try {
    const target = join(out, "collectathon");
    await createProject({ target, template: "collectathon", install: false });
    const collector = nativeKit(
      out,
      join(target, "src/game.ts"),
      resolve("packages"),
      resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"),
    );
    stageMeshTraversal(join(out, "gen"));
    expect(readFileSync(join(collector.game, "../level/Course.ts"), "utf8")).toMatch(
      /object instanceof (Tn)?MeshBase/,
    );
    expect(readFileSync(join(collector.game, "../render/foliage.ts"), "utf8")).toMatch(
      /PETALS\.map\(\(\)\s*:\s*Placement\[\] => \[\]\);/u,
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 30000);

it("requires the complete inspected package set at the same source and compiler pins", async () => {
  // @ts-expect-error The spike has no declarations.
  const { packageRecords } = await import("../spikes/scriptc/replay-desktop.mjs");
  const pin = { names: ["a", "b"], compiler: "fixed", spike: "1" };
  const records = [{ name: "b" }, { name: "a" }];
  expect(packageRecords({ pin, records }, pin).size).toBe(2);
  expect(() => packageRecords({ pin, records }, { ...pin, spike: "2" })).toThrow();
  expect(() => packageRecords({ pin, records: [records[0], records[0]] }, pin)).toThrow();
  expect(() => packageRecords({ pin, records: records.slice(1) }, pin)).toThrow();
});

it("uses core's composed double-precision contact points to measure a rig's stride", () => {
  const rig = rigSource((name: string) => {
    const path = resolve("packages/core/src", `${name}.ts`);
    return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true)
      .statements;
  });
  expect(rig).toContain("composeLocal(object, local)");
  expect(rig).toContain("multiplyInto(");
  // On the first steady gait after a fade, V8 re-enters tn_anim_tick with a fresh root.
  // A continuous JS-only stride sample advanced Portal's jog at 0.707 instead of 0.15.
  expect(rig).toContain("playerAnimationTick(");
  expect(rig).toContain("if (this.#batchQueued) flushAnimationTicks();");
  expect(rig).toContain("pendingPlayers[idx]=this;");
  expect(rig).toContain("playerAnimationTickBatch(");
  expect(rig).toContain("scene.__bandAnimation(");
  // core render-camera-cull.ts refreshes the camera before it bands; FpsPlayer moves it without one.
  expect(rig).toMatch(
    /if\(camera\.matrixWorldAutoUpdate===true\)camera\.updateMatrixWorld\(\);\s*const pairs=scene\.__bandAnimation\(/,
  );
  expect(rig).toContain("this.#updateFrame + this.#staggerOffset");
  expect(rig).toContain("this.#handBackToEngine();");
  const stage = readFileSync(resolve("packages/runtime-native/spikes/scriptc/kit.mjs"), "utf8");
  expect(stage).toContain('else active.update(ctx, dt);", "$& flushAnimationTicks();');
  // As core's AutoExposureNode: adaptation spends the drawn frame's wall time, up to maxDelta.
  // A fixed-step replay draws 1/60 per frame, as V8's fixed clock does.
  const runtime = readFileSync(
    resolve("packages/runtime-native/spikes/scriptc/kit-runtime.ts"),
    "utf8",
  );
  expect(runtime).not.toContain("float(Math.min(1 / 60, policy.maxDelta))");
  expect(runtime).toContain("this.delta.value = Math.min(renderer.frameSeconds, this.maxDelta);");
  expect(stage).toContain("ctx.renderer.drawClock(clock ? 0 : ctx.time);");
  // three's renderer walks a root only when the root asks; the game scene's walk is the frame's own.
  expect(runtime).toContain("if (root.matrixWorldAutoUpdate) root.updateMatrixWorld();");
  expect(runtime).not.toMatch(/^\s+(scene|root)\.updateMatrixWorld\(\);/m);
  expect(stage).toContain("ctx.autoBatch?.update(ticks);");
  expect(stage).toMatch(
    /ctx\.interpolation\.render\(ctx\.alpha,\s*\(\)\s*=>\s*\{\s*ctx\.scene\.__tnUpdateMatrixWorld\(false, true\);/,
  );
  // As core's frame loop: rigs a beforeRender callback queued advance before this draw, not the next.
  expect(
    readFileSync(resolve("packages/runtime-native/spikes/scriptc/kit-runtime.ts"), "utf8"),
  ).toMatch(
    /for \(const render of \[\.\.\.this\.ctx\.renderCallbacks\]\) render\(\);\s*flushAnimationTicks\(\);/,
  );
  expect(rig).toContain("this.#fadeOut.length === 0");
  expect(rig).toContain("this.#batchReset = true;");
  expect(rig).toContain("this.#batchReset = false;");
  expect(rig).toContain("dt += this.#jsGapDt;");
  expect(rig).toMatch(
    /this\.mixer\.update\(dt\);[\s\S]*this\.#advanceBlend\(dt\);\s*this\.#syncStride\(dt\);/,
  );
});

it("settles queued rig ticks before a ground snap or pose probe reads the skeleton, as core does", async () => {
  // @ts-expect-error The spike generator has no declarations.
  const { stagePose } = await import("../spikes/scriptc/pose.mjs");
  const out = mkdtempSync(join(tmpdir(), "scriptw-pose-"));
  try {
    stagePose(out, (name: string) => {
      const path = resolve("packages/core/src", `${name}.ts`);
      return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true)
        .statements;
    });
    const pose = readFileSync(join(out, "pose.ts"), "utf8");
    // Shooter enemies snapped to the previous tick's feet: every joint sat 1.09e-5 m off V8.
    expect(pose).toMatch(/private minimum\(\):number \{\s*flushAnimationTicks\(\);/);
    expect(pose).toMatch(/function measureThreePose\([\s\S]*?flushAnimationTicks\(\);/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

it("draws one seeded rank per eligible traffic lane, independent of the native sort algorithm", () => {
  const world = readFileSync(
    resolve("packages/create-threenative/templates/open-world/src/systems/World.ts"),
    "utf8",
  );
  const start = world.indexOf("const lanes = LANES.filter");
  const rank = world
    .slice(start, world.indexOf(";", start) + 1)
    .replaceAll("this.#random", "random");
  const pick = new Function(
    "LANES",
    "PLACES",
    "POPULATION_RANGE",
    "random",
    `${rank}return lanes;`,
  );
  const lanes = [0, 1, 2, 3].map((i) => ({ i, start: { distanceTo: () => i } }));
  const values = [0.6, 0.9, 0.1];
  expect(pick(lanes, {}, { spawn: 3 }, () => values.shift())).toEqual([
    lanes[2],
    lanes[0],
    lanes[1],
  ]);
  expect(values).toHaveLength(0);
});

it("keeps every tree while splitting the circuit into independently culled arcs", () => {
  const track = readFileSync(
    resolve("packages/create-threenative/templates/racing/src/track/Track.ts"),
    "utf8",
  );
  const source = track.slice(
    track.indexOf("const pine = treeGeometry()"),
    track.indexOf("// **Distant hills"),
  );
  const batches: number[] = [];
  class Batch {
    count = 0;
    place() {
      this.count++;
    }
    build() {
      batches.push(this.count);
    }
  }
  const js = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  new Function(
    "treeGeometry",
    "InstancedBatch",
    "materials",
    "midX",
    "midZ",
    "terrainHeight",
    "all",
    js,
  )(
    () => ({}),
    Batch,
    {},
    0,
    0,
    () => 0,
    [],
  );
  expect(batches.reduce((n, c) => n + c, 0)).toBe(380);
  expect(Math.max(...batches)).toBeLessThanOrEqual(32);
});

it("keeps the mounted survival HUD ready through level entry and restart", () => {
  const play = readFileSync(
    resolve("packages/create-threenative/templates/survival-horror/src/scenes/Play.ts"),
    "utf8",
  );
  const publish = play.match(/ctx\.state\.set\(\{\s*\.\.\.stats,[\s\S]*?\}\);/)?.[0];
  expect(publish).toBeDefined();
  for (const uiReady of [true, false]) {
    let ready: boolean | undefined;
    const state = {
      getState: () => ({ uiReady }),
      set: (next: { uiReady: boolean }) => {
        ready = next.uiReady;
      },
    };
    new Function("ctx", "stats", publish ?? "")({ state }, { uiReady: false });
    expect(ready).toBe(uiReady);
  }
});

it("retains the mounted open-world HUD when Play resets the world", () => {
  const source = readFileSync(
    resolve("packages/create-threenative/templates/open-world/src/scenes/Play.ts"),
    "utf8",
  );
  const reset = source.match(/ctx\.state\.set\(\{ \.\.\.INITIAL_STATE[^;]*;/)?.[0];
  for (const uiReady of [true, false]) {
    const state = {
      getState: () => ({ uiReady }),
      set: (next: { uiReady: boolean }) => expect(next.uiReady).toBe(uiReady),
    };
    expect(reset).toBeDefined();
    new Function("ctx", "INITIAL_STATE", reset ?? "")({ state }, { uiReady: false });
  }
});

it("measures snow's remaining rows after the render error probe flushes them", () => {
  const source = readFileSync(
    resolve("packages/create-threenative/templates/snow/src/scenes/Snow.ts"),
    "utf8",
  );
  const reads = source.match(/(?:pendingRows|renderError): surface\.[^,]*,/g);
  expect(reads).toHaveLength(2);
  let pendingRows = 126;
  const surface = {
    get pendingRows() {
      return pendingRows;
    },
    renderError() {
      pendingRows = 0;
      return 0.25;
    },
  };
  const observe = new Function("surface", `return {${reads?.join("")}}`);
  expect(observe(surface)).toEqual({ pendingRows: 0, renderError: 0.25 });
});

it("keeps compute births and late-created post draws on the same shader clock", () => {
  const renderer = readFileSync(
    resolve(import.meta.dirname, "../src/engine/renderer/renderer.h"),
    "utf8",
  );
  const sibling = renderer.slice(renderer.indexOf("std::unique_ptr<Renderer> sibling("));
  expect(sibling.slice(0, sibling.indexOf("return child;"))).toContain("child->start_ = start_;");
});

it("blocks web-overlay fallback and keeps HUD census holes when ui.renderer is native", async () => {
  // @ts-expect-error The spike generator has no declarations.
  const { packageHud } = await import("../spikes/scriptc/package.mjs");
  // @ts-expect-error The spike generator has no declarations.
  const { playerEntry } = await import("../spikes/scriptc/player.mjs");
  // @ts-expect-error The spike generator has no declarations.
  const { census } = await import("../spikes/scriptc/census.mjs");
  const out = mkdtempSync(join(tmpdir(), "tn-native-hud-guard-"));
  const prevCensus = process.env.TN_SCRIPTW_CENSUS;
  try {
    const target = join(out, "game");
    await createProject({ target, template: "minimal", install: false });
    const uiDir = join(target, "src/ui");
    mkdirSync(uiDir, { recursive: true });
    writeFileSync(
      join(uiDir, "main.tsx"),
      `import { GameUi } from "./GameUi.js";
declare const root: { render(node: unknown): void };
root.render(<GameUi />);\n`,
    );
    writeFileSync(
      join(uiDir, "GameUi.tsx"),
      `import { useEffect } from "react";
export function GameUi() {
  useEffect(() => {}, []);
  return <div><span>ok</span></div>;
}\n`,
    );
    writeFileSync(
      join(uiDir, "Hud.tsx"),
      "export function Hud() { return <div><span>ok</span></div>; }\n",
    );
    const entry = join(target, "src/game.ts");
    const work = join(out, "work");
    mkdirSync(work, { recursive: true });
    writeFileSync(
      join(work, "support.ts"),
      "setPosition(x: number | Vector3, y: number, z: number): this {\n  te[ 12 ] = x;\n  return this;\n}\n",
    );

    const hud = await packageHud(entry);
    expect(hud?.web).toBe(false);

    const makeFfi = () => ({
      functions: [] as unknown[],
      libraries: [] as unknown[],
      system_libraries: [] as string[],
    });

    Reflect.deleteProperty(process.env, "TN_SCRIPTW_CENSUS");
    expect(() => playerEntry(work, entry, makeFfi(), 10, hud, { staticOnly: true })).toThrow(
      /TN_HUD_UNSUPPORTED/u,
    );
    expect(hud.overlay).toBeUndefined();

    process.env.TN_SCRIPTW_CENSUS = "1";
    census.drop("hud");
    playerEntry(work, entry, makeFfi(), 10, hud, { staticOnly: true });
    expect(hud.overlay).toBeUndefined();
    const table = census.table();
    expect(table).toContain("## hud");
    expect(table).toContain("TN_HUD_UNSUPPORTED");
  } finally {
    census.drop("hud");
    if (prevCensus === undefined) Reflect.deleteProperty(process.env, "TN_SCRIPTW_CENSUS");
    else process.env.TN_SCRIPTW_CENSUS = prevCensus;
    rmSync(out, { recursive: true, force: true });
  }
}, 30000);

it("emits intermediate presented frame markers in windowed mode when frames < 100000", async () => {
  const src = readFileSync(resolve("packages/runtime-native/spikes/scriptc/lifecycle.ts"), "utf8");
  const stripped = src
    .split("\n")
    .filter((line) => !/^(?:import\b|export\s+(?:type\s+)?\{|declare\s+function\b)/u.test(line))
    .join("\n");
  const js = ts.transpileModule(stripped, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const logs: string[] = [];
  const mod = { exports: {} as Record<string, unknown> };
  class World {
    matrixWorldAutoUpdate = false;
    __tnUpdateMatrixWorld() {}
  }
  class ICtx {
    next = "";
    scene = new World();
    camera = {};
    sceneLoad = { progress: 0 };
    simulatedTime = 0;
    frameTime = 0;
    deltaTime = 0;
    alpha = 1;
    input = {
      waitingForState: false,
      driverLine: "",
      raw: { keys: new Set(), pressed: new Set() },
    };
    canvasLayer = { opaque: false, scene: { children: [], updateMatrixWorld() {} }, camera: {} };
    viewport = { size: { width: 1280, height: 720 } };
    startup = {
      phase: "ready",
      presented() {},
      whenFrameworkReady: async () => {},
      whenReady: async () => {},
    };
    goto(name: string) {
      this.next = name;
    }
    beginDraw() {}
    tick() {}
  }
  const fn = new Function(
    "exports",
    "module",
    "FROZEN_SETTLE_STEPS",
    "createAfterPhysicsPhase",
    "World",
    "tslRelease",
    "tslUpdateReferences",
    "ICtx",
    "sceneLoading",
    "flushAnimationFrames",
    "playerBeginFrame",
    "playerPresent",
    "playerRenderOverlay",
    "playerClock",
    "playerLaunchOption",
    "playerDriverLine",
    "playerReplayPointer",
    "playerDrain",
    "hostPendingWork",
    "console",
    js,
  );
  fn(
    mod.exports,
    mod,
    0,
    () => ({ register() {}, clear() {}, run() {} }),
    World,
    () => {},
    () => {},
    ICtx,
    () => {},
    () => {},
    () => 1,
    () => 2,
    () => 1,
    () => 0,
    () => 0,
    () => -1,
    () => 0,
    () => 1,
    () => false,
    { log: (line: string) => logs.push(line) },
  );
  const runGame = mod.exports.runGame as (
    game: unknown,
    defaultFrames: number,
    render: () => number,
  ) => Promise<void>;
  let draws = 0;
  const game = {
    startScene: "play",
    // The player runs one initial step on the first live frame, so the scene needs an update.
    scenes: [
      { name: "play", load: async () => {}, enter() {}, exit() {}, update() {}, render() {} },
    ],
    physics: { exit() {}, update() {} },
  };
  await expect(
    runGame(game, 5, () => {
      if (++draws === 4) throw new Error("boom");
      return 1;
    }),
  ).rejects.toThrow("boom");
  expect(logs).toEqual(["frame 1 presented", "frame 2 presented", "frame 3 presented"]);
});
