import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import {
  Census,
  SHIM_HOLE_SCAN_RE,
  applyConditionalHoles,
  bindingHoles,
  bindingProcessHoles,
  census,
  crashHoles,
  llvmIrHoles,
  llvmIrHolesFromText,
  reachableGame,
  reachableGameFiles,
  runHoles,
  runtimeHoles,
  unmappedImportHoles,
  // @ts-expect-error The spike runner is plain ESM JavaScript without declarations.
} from "../spikes/scriptc/census.mjs";
// @ts-expect-error The spike runner is plain ESM JavaScript without declarations.
import { stageHud } from "../spikes/scriptc/hud.mjs";

it("parses every bindings hole the generator prints, not only the first", () => {
  const stderr = [
    "TN_NATIVE_UNSUPPORTED_ANIMATION_CLIP three#Group.animations (/out/player/kit/src/render/units.ts:127): TN_NATIVE_UNSUPPORTED_ANIMATION_CLIP",
    "TN_NATIVE_TS_UNSUPPORTED_EXPORT three#DirectionalLight.dispose (/out/player/kit/src/render/lighting.ts:98): not in the catalog",
    "261 catalog names not bound (--list)",
  ].join("\n");
  expect(bindingHoles(stderr)).toEqual([
    {
      stage: "bindings",
      code: "TN_NATIVE_UNSUPPORTED_ANIMATION_CLIP",
      where: "kit/src/render/units.ts:127",
      detail: "three#Group.animations",
    },
    {
      stage: "bindings",
      code: "TN_NATIVE_TS_UNSUPPORTED_EXPORT",
      where: "kit/src/render/lighting.ts:98",
      detail: "three#DirectionalLight.dispose",
    },
  ]);
});

it("dedupes holes across stages and counts them", () => {
  const census = new Census();
  census.hole(
    "types",
    "SC0001",
    "kit/src/a.ts:1",
    "Property 'memo' does not exist on type 'Assets'.",
  );
  census.hole(
    "types",
    "SC0001",
    "kit/src/a.ts:1",
    "Property 'memo' does not exist on type 'Assets'.",
  );
  census.hole(
    "hud",
    "TN_HUD_UNSUPPORTED",
    "src/ui/Hud.tsx:1",
    'import { useEffect, useRef, useState } from "react";',
  );
  expect(census.count).toBe(2);
  const table = census.table();
  expect(table).toContain("TN_SCRIPTW_CENSUS 2 hole(s)");
  expect(table).toContain("types");
  expect(table).toContain("hud");
});

it("flags a runtime unsupported throw only when the game can reach it", () => {
  const shim = `export class AnimationComposer {
  constructor(options: { rootMotion?: unknown; layers?: unknown[] }) {
    if (options.rootMotion !== undefined) throw new Error("TN_NATIVE_ANIMATION_ROOT_MOTION_UNSUPPORTED");
    if (options.layers !== undefined) throw new Error("TN_NATIVE_ANIMATION_LAYERS_UNSUPPORTED");
    const o = options;
    const last = o.layers?.[0];
    if (last && last.name) throw new Error("TN_NATIVE_DERIVED_UNSUPPORTED");
  }
}
export function neverCalled() { throw new Error("TN_NATIVE_NEVER_UNSUPPORTED"); }
export function calledBare() { throw new Error("TN_NATIVE_BARE_UNSUPPORTED"); }
export function declaredOnly() { throw new Error("TN_NATIVE_DECLARED_UNSUPPORTED"); }`;
  // A game's own getter, method or function of the same name is not a call into the shim.
  const game = `const c = new AnimationComposer({ root, clips, samples, rootMotion: { bone: "hips" } }); calledBare(); const hero = { name: "x" };
class Player { get declaredOnly(): number { return 1; } declaredOnly(): void {} }
function declaredOnly() {}`;
  expect(
    runtimeHoles([{ file: "shim/composer.ts", text: shim }], game).map(
      (h: { code: string }) => h.code,
    ),
  ).toEqual(["TN_NATIVE_ANIMATION_ROOT_MOTION_UNSUPPORTED", "TN_NATIVE_BARE_UNSUPPORTED"]);
});

it("counts a player run's uncaught errors, unported faults and parity gaps once each, not shared notes", () => {
  const output = [
    "TN_POST_NORMAL_SKIPPED: transparent draws write no normal (depth-derived there)",
    "TN_NATIVE_POST_STAGE_SKIPPED godrays",
    "TN_NATIVE_POST_STAGE_SKIPPED godrays",
    "Unhandled promise rejection: TypeError: a '{ x: number }' value is not representable in the target union",
    "frame 600 pixels",
  ].join("\n");
  const codes = runHoles(output, { status: 0, expected: 600, reached: 600 }).map(
    (h: { code: string }) => h.code,
  );
  expect(codes).toEqual(["TN_NATIVE_POST_STAGE_SKIPPED", "TN_SCRIPTW_UNCAUGHT"]);
  expect(
    runHoles("", { status: 0, expected: 600, reached: 12 }).map((h: { code: string }) => h.code),
  ).toEqual(["TN_PLAYER_INCOMPLETE"]);
  expect(
    runHoles("", { status: 1, expected: 600, reached: 0 }).map((h: { code: string }) => h.code),
  ).toEqual(["TN_PLAYER_EXIT"]);
});

it("notes an expired startup hold on a software adapter and fails it on every other one", () => {
  const run = (gpu: string, last = "") =>
    runHoles(`${gpu}\nTN_STARTUP_HOLD_EXPIRED midway-cockpit\n${last}`, {
      status: 0,
      expected: 5,
      reached: 5,
    }).map((h: { code: string; conditional?: boolean }) => [h.code, h.conditional === true]);
  const gpu = (name: string) => `TN_GPU_CLASS:{"class":"${name}","fields":{"vendor":""}}`;
  expect(run(gpu("software"))).toEqual([["TN_STARTUP_HOLD_EXPIRED", true]]);
  for (const line of [gpu("discrete"), gpu("integrated"), gpu("unknown"), ""])
    expect(run(line)).toEqual([["TN_STARTUP_HOLD_EXPIRED", false]]);
  expect(run(gpu("software"), "TN_NATIVE_POST_STAGE_SKIPPED godrays")).toEqual([
    ["TN_STARTUP_HOLD_EXPIRED", true],
    ["TN_NATIVE_POST_STAGE_SKIPPED", false],
  ]);
});

it("reads only the game files the entry reaches, not a staged file a rewrite left behind", () => {
  const dir = makeTempDirSync("tn-census-reach-");
  try {
    mkdirSync(join(dir, "render"));
    writeFileSync(
      join(dir, "game.ts"),
      'import { hud } from "./render/hud.js";\nimport type { T } from "./types.js";',
    );
    writeFileSync(join(dir, "render/hud.tsx"), "export const hud = live();");
    writeFileSync(join(dir, "types.ts"), "export type T = number;");
    writeFileSync(join(dir, "render/dead.ts"), "context();");
    const text = reachableGame(join(dir, "game.ts"));
    expect(text).toContain("live()");
    expect(text).toContain("export type T");
    expect(text).not.toContain("context()");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("leaves a throw whose guard checks values to the run stage, and keeps a presence guard definite", () => {
  const shim = `export class Chain {
  apply(o: { stages?: string[]; bloom?: boolean }) {
    if (o.bloom !== undefined) throw new Error("TN_NATIVE_BLOOM_UNSUPPORTED");
    if (o.stages !== undefined && o.stages.length > 1) throw new Error("TN_NATIVE_STAGES_UNSUPPORTED");
  }
}`;
  const dynGame =
    "declare const stages: string[]; const chain = new Chain(); chain.apply({ stages, bloom: true });";
  expect(
    runtimeHoles([{ file: "shim/chain.ts", text: shim }], dynGame).map(
      (h: { code: string; conditional?: boolean }) => [h.code, h.conditional === true],
    ),
  ).toEqual([
    ["TN_NATIVE_BLOOM_UNSUPPORTED", false],
    ["TN_NATIVE_STAGES_UNSUPPORTED", true],
  ]);

  const staticGame = `const chain = new Chain(); chain.apply({ stages: ["one"], bloom: true });`;
  expect(
    runtimeHoles([{ file: "shim/chain.ts", text: shim }], staticGame).map(
      (h: { code: string; conditional?: boolean }) => [h.code, h.conditional === true],
    ),
  ).toEqual([["TN_NATIVE_BLOOM_UNSUPPORTED", false]]);
});

it("captures uncatalogued top-level exports without a trailing reason and binding process crashes", () => {
  const stderr = [
    "TN_NATIVE_TS_UNSUPPORTED_EXPORT three#Raycaster (/out/player/kit/src/game.ts:14)",
    "TN_NATIVE_TS_UNSUPPORTED_EXPORT three#Box3.intersectBox (/out/player/kit/src/game.ts:22): reason",
  ].join("\n");
  expect(bindingHoles(stderr)).toEqual([
    {
      stage: "bindings",
      code: "TN_NATIVE_TS_UNSUPPORTED_EXPORT",
      where: "kit/src/game.ts:14",
      detail: "three#Raycaster",
    },
    {
      stage: "bindings",
      code: "TN_NATIVE_TS_UNSUPPORTED_EXPORT",
      where: "kit/src/game.ts:22",
      detail: "three#Box3.intersectBox",
    },
  ]);
  expect(
    bindingProcessHoles({ status: 1, stderr: "TypeError: exploded in generator\nstack" }),
  ).toEqual([
    {
      stage: "bindings",
      code: "TN_SCRIPTW_BINDINGS_FAILED",
      where: "bindings",
      detail: "TypeError: exploded in generator",
    },
  ]);
});

it("flags unmapped value imports in reachable game files and renders all stages in table()", () => {
  const files = [
    {
      file: "/out/player/kit/src/game.ts",
      text: [
        'import type { GameUi } from "@threenative/ui";',
        'import { Vector3, type SomeType } from "three";',
        'import { foo } from "@threenative/missing";',
        'import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";',
        'import { MeshBVH } from "three-mesh-bvh";',
        'export * from "three/examples/jsm/postprocessing/Pass.js";',
        'import { loadConfig } from "three/addons/loaders/MappedLoader.js";',
        'const x = import("node:fs");',
      ].join("\n"),
    },
  ];
  expect(
    unmappedImportHoles(files, {
      "three/addons/loaders/MappedLoader.js": ["/out/player/loader.ts"],
    }),
  ).toEqual([
    {
      stage: "bindings",
      code: "TN_SCRIPTW_SHIM_GAP",
      where: "kit/src/game.ts:3",
      detail: "@threenative/missing",
    },
    {
      stage: "bindings",
      code: "TN_SCRIPTW_SHIM_GAP",
      where: "kit/src/game.ts:4",
      detail: "three/addons/postprocessing/EffectComposer.js",
    },
    {
      stage: "bindings",
      code: "TN_SCRIPTW_SHIM_GAP",
      where: "kit/src/game.ts:5",
      detail: "three-mesh-bvh",
    },
    {
      stage: "bindings",
      code: "TN_SCRIPTW_SHIM_GAP",
      where: "kit/src/game.ts:6",
      detail: "three/examples/jsm/postprocessing/Pass.js",
    },
    {
      stage: "bindings",
      code: "TN_SCRIPTW_SHIM_GAP",
      where: "kit/src/game.ts:8",
      detail: "node:fs",
    },
  ]);

  const c = new Census();
  c.hole("stage", "TN_SCRIPTW_STAGE_FAILED", "playerEntry", "stage boom");
  c.hole("crash", "TN_SCRIPTW_UNSAFE_DOWNCAST", "kit/src/a.ts:9", "p as Mesh");
  c.hole("package", "TN_SCRIPTW_PACKAGE_FAILED", "package", "pack boom");
  const table = c.table();
  expect(table).toContain("## stage (1)");
  expect(table).toContain("## crash (1)");
  expect(table).toContain("## package (1)");
});

it("detects template literals, distinct tags, non-throw faults, IIFEs, setters, object methods, aliases, intra-shim calls and guard edge cases in runtimeHoles", () => {
  const shim = [
    {
      file: "/out/player/loaders.ts",
      text: `
export class ImageBitmapLoader {
  loadAsync(url: string) {
    return Promise.reject(new Error(\`TN_NATIVE_UNSUPPORTED ImageBitmapLoader: \${url}\`));
  }
}
export class Material {
  set onBeforeCompile(_fn: unknown) {
    console.warn("TN_SCRIPTW_UNSUPPORTED Material.onBeforeCompile");
  }
}
export class BadBase {
  constructor(made?: number) {
    const _x = made ?? ((() => { throw new Error("TN_NATIVE_UNSUPPORTED BadBase"); })());
  }
}
export const MeshoptDecoder = {
  async decodeGltfBuffer() {
    throw new Error("TN_NATIVE_UNSUPPORTED MeshoptDecoder.decodeGltfBuffer");
  },
};`,
    },
    {
      file: "/out/player/env.ts",
      text: `
export class WorldEnvironment {
  apply(opts: { renderChain?: unknown; authoredStages?: string[]; aa?: string; data?: unknown }) {
    if (opts.renderChain !== undefined) throw new Error("TN_NATIVE_UNSUPPORTED renderChain");
    if (opts.authoredStages !== undefined) throw new Error("TN_NATIVE_UNSUPPORTED authoredStages");
    const aaMode = opts.aa ?? "smaa";
    if (aaMode === "fxaa") console.warn("TN_NATIVE_POST_STAGE_SKIPPED fxaa");
    const skipped: string[] = [];
    if (opts.renderChain !== undefined) skipped.push("chain");
    if (skipped.length > 0) console.warn("TN_NATIVE_POST_STAGE_SKIPPED skipped");
    if (opts.data === undefined) throw new Error("TN_NATIVE_DATA_UNSUPPORTED");
  }
}
export function attachInstancedLod(opts: { lods?: unknown[]; rootMotion?: boolean }) {
  if (opts.lods !== undefined) throw new Error("TN_NATIVE_UNSUPPORTED InstancedLod");
  if (opts.rootMotion) throw new Error("TN_NATIVE_UNSUPPORTED ShorthandRootMotion");
}
export class InstancedBatch {
  constructor(opts: { lods?: unknown[]; rootMotion?: boolean }) {
    attachInstancedLod(opts);
  }
}
export class InstancedModel {
  constructor(opts: { lods?: unknown[]; rootMotion?: boolean }) {
    new InstancedBatch(opts);
  }
}
export function connect(url?: string) {
  if (!url) throw new Error("TN_NET_UNAVAILABLE missing url");
}
export function elseBranch(opts: { ok?: boolean }) {
  if (opts.ok) return 1;
  else throw new Error("TN_NATIVE_ELSE_UNSUPPORTED");
}`,
    },
  ];
  const game = `
import { connect as openNet } from "@threenative/core/net";
const loader = new ImageBitmapLoader();
loader.loadAsync("a.png");
const m = new Material();
m.onBeforeCompile = () => {};
new BadBase();
MeshoptDecoder.decodeGltfBuffer();
const env = new WorldEnvironment();
env.apply({ renderChain: [], authoredStages: ["a"], aa: "fxaa" });
const rootMotion = true;
new InstancedModel({ lods: [1], rootMotion });
declare const netTarget: string | undefined;
openNet(netTarget);
elseBranch({ ok: true });
`;
  const holes = runtimeHoles(shim, game);
  const codes = holes.map((h: { code: string; detail: string; conditional?: boolean }) => [
    h.code,
    h.detail,
    h.conditional === true,
  ]);
  expect(codes).toEqual([
    ["TN_NATIVE_UNSUPPORTED", "ImageBitmapLoader.loadAsync: ImageBitmapLoader", false],
    ["TN_SCRIPTW_UNSUPPORTED", "Material.set onBeforeCompile: Material.onBeforeCompile", false],
    ["TN_NATIVE_UNSUPPORTED", "BadBase.constructor: BadBase", false],
    ["TN_NATIVE_UNSUPPORTED", "MeshoptDecoder.decodeGltfBuffer", false],
    ["TN_NATIVE_UNSUPPORTED", "WorldEnvironment.apply: renderChain", false],
    ["TN_NATIVE_UNSUPPORTED", "WorldEnvironment.apply: authoredStages", false],
    ["TN_NATIVE_POST_STAGE_SKIPPED", "WorldEnvironment.apply: fxaa", false],
    ["TN_NATIVE_POST_STAGE_SKIPPED", "WorldEnvironment.apply: skipped", true],
    ["TN_NATIVE_DATA_UNSUPPORTED", "WorldEnvironment.apply", false],
    ["TN_NATIVE_UNSUPPORTED", "attachInstancedLod: InstancedLod", false],
    ["TN_NATIVE_UNSUPPORTED", "attachInstancedLod: ShorthandRootMotion", false],
    ["TN_NET_UNAVAILABLE", "connect: missing url", true],
  ]);
});

it("detects unsafe static downcasts in crashHoles and ignores instanceof-guarded casts", () => {
  const holes = crashHoles([
    {
      file: "/out/player/kit/src/bad.ts",
      text: `
function inspect(object: Object3D, root: Object3D, mat: Material | null) {
  if (!(object as Mesh).isMesh) return;
  if ((mat as MeshStandardMaterial | null)?.type === "MeshStandardMaterial") {}
  root.traverse((p) => {
    const skinned = p as SkinnedMesh;
    if (skinned.isSkinnedMesh === true) skinned.castShadow = true;
  });
  root.traverse((ok) => {
    if (!(ok instanceof Mesh)) return;
    (ok as Mesh).castShadow = false;
  });
  if (object instanceof Mesh) {
    const safe = object as Mesh;
    if (safe.isMesh) return;
  }
}`,
    },
  ]);
  expect(holes.map((h: { where: string; detail: string }) => [h.where, h.detail])).toEqual([
    ["kit/src/bad.ts:3", "object as Mesh (checked via .isMesh without instanceof Mesh)"],
    [
      "kit/src/bad.ts:4",
      "mat as MeshStandardMaterial (checked via .type without instanceof MeshStandardMaterial)",
    ],
    [
      "kit/src/bad.ts:6",
      "p as SkinnedMesh (checked via .isSkinnedMesh without instanceof SkinnedMesh)",
    ],
  ]);
});

it("fails closed on player faults, sanitizers, panics, WebGPU errors, signals and duplicate differentiation", () => {
  const output = [
    "TN_FRAME_BUDGET 16.6ms ok",
    "TN_SCRIPTW_CAPTURE /tmp/shot.png 20480 bytes",
    "TN_SCRIPTW_CAPTURE failed: permission denied",
    "TN_NATIVE_GLTF failed a.glb",
    "TN_NATIVE_GLTF failed b.glb",
    "[frame 1] Error: mesh broken at 0x1234",
    "[frame 2] Error: mesh broken at 0x5678",
    "scriptc: runtime trap: invalid cast",
    "thread 'main' panicked at crates/ui/src/lib.rs:42",
    "ERROR: AddressSanitizer: heap-use-after-free",
    "Validation Error: BindGroup mismatch",
    "TN_SCENE_WARNING missing shadow target",
    "frame 10 pixels 100",
  ].join("\n");
  const holes = runHoles(output, {
    status: null,
    signal: "SIGSEGV",
    expected: 60,
    reached: 10,
  });
  expect(holes.map((h: { code: string }) => h.code)).toEqual([
    "TN_SCRIPTW_CAPTURE",
    "TN_NATIVE_GLTF",
    "TN_NATIVE_GLTF",
    "TN_SCRIPTW_UNCAUGHT",
    "TN_SCRIPTW_TRAP",
    "TN_NATIVE_PANIC",
    "TN_NATIVE_CRASH",
    "TN_WEBGPU_ERROR",
    "TN_SCENE_WARNING",
    "TN_PLAYER_SIGNAL",
  ]);

  expect(
    runHoles("", {
      status: null,
      signal: "SIGTERM",
      error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }),
      expected: 100,
      reached: 0,
    }).map((h: { code: string }) => h.code),
  ).toEqual(["TN_PLAYER_TIMEOUT"]);
});

it("resolves index.tsx and jsx files in reachableGameFiles", () => {
  const dir = makeTempDirSync("tn-census-files-");
  try {
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "game.ts"), 'import { view } from "./sub";');
    writeFileSync(join(dir, "sub/index.tsx"), "export const view = 1;");
    const files = reachableGameFiles(join(dir, "game.ts"));
    expect(files.map((f: { file: string }) => f.file)).toEqual([
      join(dir, "game.ts"),
      join(dir, "sub/index.tsx"),
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("scopes out threenative.config manifests and unrelated option literals via call-site scoping", () => {
  const shim = [
    {
      file: "/out/player/gate.ts",
      text: `export function sampleEnvironment(_r: unknown, _s: unknown, environment: { web?: boolean }) {
  if (environment.web) throw new Error("TN_NATIVE_WEB_RENDERER");
}`,
    },
  ];
  const manifest = {
    file: "/out/player/kit/threenative.config.ts",
    text: 'export default { icons: { web: { favicon: "public/favicon.svg" } } };',
  };
  const safeGame = [
    manifest,
    {
      file: "/out/player/kit/src/game.ts",
      text: `const unrelated = { web: { title: "x" } }; sampleEnvironment(r, s, { web: getPlatform().runtime === "web" }); void unrelated;`,
    },
  ];
  expect(runtimeHoles(shim, safeGame)).toEqual([]);

  const badGame = [
    manifest,
    {
      file: "/out/player/kit/src/game.ts",
      text: "sampleEnvironment(r, s, { web: true });",
    },
  ];
  expect(runtimeHoles(shim, badGame).map((h: { code: string }) => h.code)).toEqual([
    "TN_NATIVE_WEB_RENDERER",
  ]);
});

it("ignores non-imported identifier arguments like .assign(velocity) while flagging imported velocity", () => {
  const shim = [
    {
      file: "/out/player/tsl.ts",
      text: `export const velocity = (): unknown => { throw new Error("TN_NATIVE_UNSUPPORTED_VELOCITY"); };`,
    },
  ];
  const localVarGame = [
    {
      file: "/out/player/kit/src/game.ts",
      text: `export function step(velocity: number, velocities: { element: (i: number) => { assign: (v: number) => void } }) {
  velocities.element(0).assign(velocity);
}`,
    },
  ];
  expect(runtimeHoles(shim, localVarGame)).toEqual([]);

  const importedCallGame = [
    {
      file: "/out/player/kit/src/game.ts",
      text: `import { velocity } from "three/tsl"; export function f() { return velocity(); }`,
    },
  ];
  expect(runtimeHoles(shim, importedCallGame).map((h: { code: string }) => h.code)).toEqual([
    "TN_NATIVE_UNSUPPORTED_VELOCITY",
  ]);

  const importedCallbackGame = [
    {
      file: "/out/player/kit/src/game.ts",
      text: `import { velocity as vel } from "three/tsl"; declare function use(fn: unknown): void; use(vel);`,
    },
  ];
  expect(runtimeHoles(shim, importedCallbackGame).map((h: { code: string }) => h.code)).toEqual([
    "TN_NATIVE_UNSUPPORTED_VELOCITY",
  ]);
});

it("tracks non-nullish ?? guards across adoptAnimationAction while catching direct new AnimationAction", () => {
  const shim = [
    {
      file: "/out/player/gen/runtime.ts",
      text: `export class Handle {}
export function handleOf(id: number): Handle { return new Handle(); }
export class EngineObject { constructor(public handle: Handle) {} }`,
    },
    {
      file: "/out/player/gen/bindings.ts",
      text: `import { EngineObject, Handle, handleOf } from "./runtime.js";
function makeAnimationAction(_m: unknown, _c: unknown): Handle {
  throw new Error("TN_NATIVE_UNSUPPORTED AnimationAction: use AnimationMixer.clipAction");
}
export class AnimationAction extends EngineObject {
  constructor(mixer?: unknown, clip?: unknown, made?: Handle) {
    super(made ?? makeAnimationAction(mixer, clip));
  }
}
function adoptAnimationAction(id: number): AnimationAction | null {
  if (id === 0) return null;
  return new AnimationAction(undefined, undefined, handleOf(id));
}
export class AnimationMixer {
  clipAction(): AnimationAction | null { return adoptAnimationAction(1); }
}`,
    },
  ];
  const safeMixerGame = [
    {
      file: "/out/player/kit/src/game.ts",
      text: `import { AnimationMixer } from "three"; const mixer = new AnimationMixer(); mixer.clipAction();`,
    },
  ];
  expect(runtimeHoles(shim, safeMixerGame)).toEqual([]);

  const badDirectGame = [
    {
      file: "/out/player/kit/src/game.ts",
      text: `import { AnimationAction } from "three"; new AnimationAction({}, {});`,
    },
  ];
  expect(runtimeHoles(shim, badDirectGame).map((h: { code: string }) => h.code)).toEqual([
    "TN_NATIVE_UNSUPPORTED",
  ]);
});

it("tracks early-exit siblings, PassNode static constants, subclass ctors, default params, and conditional args", () => {
  const shim = [
    {
      file: "/out/player/tsl.ts",
      text: `export class PassNode {
  static readonly COLOR = "color";
  constructor(scope: string, _scene: unknown, _camera: unknown, options?: { depthBuffer?: boolean; samples?: number }) {
    if (scope === "frame") return;
    if (scope !== PassNode.COLOR || options?.samples) throw new Error("TN_NATIVE_PASS_UNSUPPORTED");
  }
  getTextureNode(name: string = "output") {
    if (name !== "output" && name !== "depth") throw new Error("TN_NATIVE_PASS_TEXTURE_UNSUPPORTED");
    return postTexture(name === "output" ? "scene" : name);
  }
}
export function postTexture(name: string) {
  if (name !== "scene" && name !== "depth") throw new Error("TN_NATIVE_PASS_TEXTURE_UNSUPPORTED");
  return name;
}
export function pass(scene: unknown, camera: unknown) {
  return new PassNode("frame", scene, camera);
}`,
    },
  ];
  const safeGame = [
    {
      file: "/out/player/kit/src/game.ts",
      text: `import { PassNode, pass } from "three/tsl";
class TablePass extends PassNode {}
const frame = pass({}, {});
const bloom = new PassNode(PassNode.COLOR, {}, {});
const table = new TablePass(PassNode.COLOR, {}, {}, { depthBuffer: false, samples: 0 });
frame.getTextureNode();
bloom.getTextureNode();
table.getTextureNode();`,
    },
  ];
  expect(runtimeHoles(shim, safeGame)).toEqual([]);

  const badScopeGame = [
    {
      file: "/out/player/kit/src/game.ts",
      text: `import { PassNode } from "three/tsl";
const p = new PassNode("bad", {}, {});
p.getTextureNode("bogus");`,
    },
  ];
  expect(runtimeHoles(shim, badScopeGame).map((h: { code: string }) => h.code)).toEqual([
    "TN_NATIVE_PASS_UNSUPPORTED",
    "TN_NATIVE_PASS_TEXTURE_UNSUPPORTED",
    "TN_NATIVE_PASS_TEXTURE_UNSUPPORTED",
  ]);

  const badSamplesGame = [
    {
      file: "/out/player/kit/src/game.ts",
      text: `import { PassNode } from "three/tsl"; new PassNode(PassNode.COLOR, {}, {}, { samples: 4 });`,
    },
  ];
  expect(runtimeHoles(shim, badSamplesGame).map((h: { code: string }) => h.code)).toEqual([
    "TN_NATIVE_PASS_UNSUPPORTED",
  ]);
});

it("records TN_HUD_UNSUPPORTED in stageHud censusMode when encountering useEffect without throwing", () => {
  const dir = makeTempDirSync("tn-hud-census-");
  const prevCensus = process.env.TN_SCRIPTW_CENSUS;
  try {
    const src = join(dir, "src");
    const ui = join(src, "ui");
    const out = join(dir, "out");
    mkdirSync(ui, { recursive: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(src, "game.ts"), "export const game = {};");
    writeFileSync(
      join(ui, "Hud.tsx"),
      `import { useEffect } from "react";
export function Hud() {
  useEffect(() => {}, []);
  return <div><span>ok</span></div>;
}`,
    );
    process.env.TN_SCRIPTW_CENSUS = "1";
    census.drop("hud");
    const result = stageHud(out, join(src, "game.ts"), false);
    expect(result).toBeTruthy();
    const table = census.table();
    expect(table).toContain("## hud");
    expect(table).toContain("TN_HUD_UNSUPPORTED");
  } finally {
    census.drop("hud");
    if (prevCensus === undefined) Reflect.deleteProperty(process.env, "TN_SCRIPTW_CENSUS");
    else process.env.TN_SCRIPTW_CENSUS = prevCensus;
    rmSync(dir, { recursive: true, force: true });
  }
});

it("accepts healthy player telemetry lines while still rejecting TN_UI_OVERLAY attach failures", () => {
  const healthy = [
    '[WebGPU] TN_WEBGPU_FEATURES:{"timestamp-query":true}',
    'TN_COLD_START:{"segment":"ui_overlay_attached","atMs":0.000}',
    'TN_UI_OVERLAY:{"attached":true,"renderer":"native-css"}',
    'TN_GPU_CLASS:{"class":"discrete","fields":{"vendor":"nvidia"}}',
    'TN_CLOUD_TEXTURES:{"generation":1,"seed":631}',
    'TN_UI_SNAPSHOT:{"requests":13,"counter":2}',
    'TN_RENDER_CHAIN_COST_OVERRIDE {"tier":"high"}',
    'TN_RENDER_CHAIN:{"applied":{"stages":["antialias"],"dropped":[]}}',
    'TN_AUTO_BATCH:{"enabled":true,"meshes":4,"draws":2}',
    "TN_SCRIPTW_BACKDROP 1280x720",
    'TN_STATIC_COLLIDERS:{"count":33}',
    'TN_STAGE_COLLAPSE:{"merged":24,"from":1302}',
    'TN_REPLAY {"input":[]}',
    "TN_AUDIO_BUS 1 live",
    'TN_LOAD_STEP:{"label":"ready","ms":100.0}',
  ].join("\n");
  expect(runHoles(healthy, { status: 0, expected: 60, reached: 60 })).toEqual([]);

  const faults = [
    'TN_UI_OVERLAY:{"attached":false,"reason":"missing webkit"}',
    'TN_STARTUP_SETTLEMENT:{"failedAtMs":12}',
    "TN_VIRTUAL_GEOMETRY_SKIPPED hero.glb: no cluster plugin",
  ].join("\n");
  expect(
    runHoles(faults, { status: 0, expected: 60, reached: 60 }).map((h: { code: string }) => h.code),
  ).toEqual(["TN_UI_OVERLAY", "TN_STARTUP_SETTLEMENT", "TN_VIRTUAL_GEOMETRY_SKIPPED"]);
});

it("flags prototype-less class property bags and publish refusals in emitted LLVM IR", async () => {
  const ir = [
    "declare void @scr_publish_refuse(ptr)",
    "declare ptr @scr_dyn_new_obj()",
    "declare ptr @scr_dyn_obj_create(ptr)",
    "declare ptr @scr_dyn_set_prototype(ptr, ptr)",
    "define internal ptr @sc_bf__x25_class_properties_x3a_GoodNode(ptr %p) { ; %class.properties:GoodNode",
    "  %proto = call ptr @sc_f__x25_prototype_data_GoodNode()",
    "  %bag = call ptr @scr_dyn_obj_create(ptr %proto)",
    "  ret ptr %bag",
    "}",
    "define internal ptr @sc_f__x25_class_properties_x3a_GoodNode(ptr %p0) {",
    "  %result = invoke ptr @sc_bf__x25_class_properties_x3a_GoodNode(ptr %p0) to label %ok unwind label %lp",
    "ok:",
    "  ret ptr %result",
    "lp:",
    "  ret ptr null",
    "}",
    "define internal ptr @sc_f__x25_class_properties_x3a_GoodSetProtoNode(ptr %p) { ; %class.properties:GoodSetProtoNode",
    "  %bag = call ptr @scr_dyn_new_obj()",
    "  %proto = call ptr @scr_dyn_set_prototype(ptr %bag, ptr %p)",
    "  ret ptr %bag",
    "}",
    "define internal ptr @sc_bf__x25_class_properties_x3a_GpuSkyNode(ptr %p) { ; %class.properties:GpuSkyNode",
    "  %bag = call ptr @scr_dyn_new_obj()",
    "  ret ptr %bag",
    "}",
    "define internal void @publishBad(ptr %v) {",
    "  call void @scr_publish_refuse(ptr @bad_msg)",
    "  ret void",
    "}",
  ].join("\n");

  const expected = [
    {
      stage: "crash",
      code: "TN_SCRIPTW_MISSING_PROTOTYPE",
      where: "entry.ll",
      detail:
        "GpuSkyNode: dynamic property bag has no prototype (inherited methods will throw TypeError)",
    },
    {
      stage: "crash",
      code: "TN_SCRIPTW_PUBLISH_REFUSED",
      where: "entry.ll",
      detail: "publishBad: emits @scr_publish_refuse runtime trap",
    },
  ];
  expect(llvmIrHolesFromText(ir)).toEqual(expected);

  const dir = makeTempDirSync("tn-census-llvm-");
  try {
    const llPath = join(dir, "entry.ll");
    writeFileSync(llPath, ir);
    expect(await llvmIrHoles(llPath)).toEqual(expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("prints conditional holes as notes, never as static holes, since their guards read runtime data", () => {
  // A guard on loaded geometry (morph attributes) or a game-set renderer value cannot be decided
  // statically; counting it failed all 38 census targets. A live run (--census-frames N) settles it.
  const logs: string[] = [];
  const cond = [
    {
      stage: "runtime",
      code: "TN_NATIVE_MERGE_ATTRIBUTES",
      where: "instances.ts:733",
      detail: "mergeGeometries",
      conditional: true,
    },
  ];

  const cStatic = new Census();
  applyConditionalHoles(cond, (m: string) => logs.push(m));
  expect(cStatic.count).toBe(0);
  expect(logs).toEqual([
    "TN_SCRIPTW_CENSUS_CONDITIONAL TN_NATIVE_MERGE_ATTRIBUTES instances.ts:733 mergeGeometries",
  ]);

  cStatic.hole("runtime", "TN_NATIVE_FOO", "shim.ts:1", "foo");
  cStatic.hole("hud", "TN_HUD_UNSUPPORTED", "hud.ts:1", "useEffect");
  expect(cStatic.count).toBe(2);
  expect(cStatic.dropSince("hud", 0)).toBe(1);
  expect(cStatic.count).toBe(1);
  expect(cStatic.table()).toContain("TN_NATIVE_FOO");
  expect(cStatic.table()).not.toContain("TN_HUD_UNSUPPORTED");
});

it("recognizes all newly added unported shim hole codes across SHIM_HOLE_SCAN_RE and runtimeHoles", () => {
  const codes = [
    "TN_SCRIPTW_SHAPE",
    "TN_NATIVE_READ_TARGET_UNSUPPORTED",
    "TN_NATIVE_TEXTURE_UNSUPPORTED",
    "TN_NATIVE_MERGE_ATTRIBUTES",
    "TN_PLAYER_FIXED_PIXEL_RATIO",
    "TN_PLAYER_COLOR_SPACE",
    "TN_PLAYER_SHADOW_TYPE",
    "TN_NATIVE_FRACTAL_OCTAVES",
  ];
  for (const code of codes) {
    expect(SHIM_HOLE_SCAN_RE.test(`throw new Error("${code} bad");`)).toBe(true);
    const holes = runtimeHoles(
      [{ file: "shim.ts", text: `export function f() { throw new Error("${code}"); }` }],
      "f();",
    );
    expect(holes.map((h: { code: string }) => h.code)).toEqual([code]);
  }
});

it("tracks factory returns, inherited methods, shim-local receivers, private/computed members, scoped non-nullish types, and wrappers/aliases", () => {
  const holesOf = (shimText: string, gameText: string) =>
    runtimeHoles([{ file: "shim.ts", text: shimText }], gameText).map(
      (h: { code: string; conditional?: boolean }) => `${h.code}${h.conditional ? "(cond)" : ""}`,
    );

  // (a) Factory return class
  expect(
    holesOf(
      `export class Thing { boom() { throw new Error("TN_NATIVE_FACTORY_UNSUPPORTED"); } }
       export function createThing(): Thing { return new Thing(); }`,
      "createThing().boom();",
    ),
  ).toEqual(["TN_NATIVE_FACTORY_UNSUPPORTED"]);

  // (b) Subclass inherited method
  expect(
    holesOf(
      `export class Base { boom() { throw new Error("TN_NATIVE_SUB_UNSUPPORTED"); } }
       export class Sub extends Base {}`,
      "new Sub().boom();",
    ),
  ).toEqual(["TN_NATIVE_SUB_UNSUPPORTED"]);

  // (c) Local shim receiver
  expect(
    holesOf(
      `class Helper { fail() { throw new Error("TN_NATIVE_LOCAL_RECV_UNSUPPORTED"); } }
       export function run() { const h = new Helper(); h.fail(); }`,
      "run();",
    ),
  ).toEqual(["TN_NATIVE_LOCAL_RECV_UNSUPPORTED"]);

  // (d) Private / computed methods + module-init IIFE
  expect(
    holesOf(
      `(() => { throw new Error("TN_NATIVE_MOD_IIFE_UNSUPPORTED"); })();
       export class Box {
         #secret() { throw new Error("TN_NATIVE_PRIV_UNSUPPORTED"); }
         ["dyn"]() { throw new Error("TN_NATIVE_COMP_UNSUPPORTED"); }
         go() { this.#secret(); this["dyn"](); }
       }`,
      `import "./shim"; new Box().go();`,
    ).sort(),
  ).toEqual([
    "TN_NATIVE_COMP_UNSUPPORTED",
    "TN_NATIVE_MOD_IIFE_UNSUPPORTED",
    "TN_NATIVE_PRIV_UNSUPPORTED",
  ]);

  // (e) Scoped nonNullishFns + recursive type alias expansion
  expect(
    holesOf(
      `type Maybe<T> = T | undefined;
       class B { get(): string { return "ok"; } }
       class C { get(): Maybe<string> { return undefined; } }
       export function runSafe() {
         const v = new B().get();
         if (v == null) throw new Error("TN_NATIVE_SCOPED_SAFE_UNSUPPORTED");
       }
       export function runNullable() {
         const v = new C().get();
         if (v == null) throw new Error("TN_NATIVE_SCOPED_NULLABLE_UNSUPPORTED");
       }`,
      "runSafe(); runNullable();",
    ),
  ).toEqual(["TN_NATIVE_SCOPED_NULLABLE_UNSUPPORTED(cond)"]);

  // (f) Variable message indirection, throw wrapper helper, local aliases, and shadowing exclusion
  expect(
    holesOf(
      `function fail(message: string): never { throw new Error(message); }
       export function merge() { const m = "TN_NATIVE_VAR_MSG_UNSUPPORTED"; throw new Error(m); }
       export function mergeWrap() { fail("TN_NATIVE_WRAPPER_UNSUPPORTED"); }
       export function connect() { throw new Error("TN_NET_UNAVAILABLE offline"); }`,
      `function run() {
         function connect() {}
         connect();
         merge();
         mergeWrap();
       }
       const go = connect;
       run();`,
    ).sort(),
  ).toEqual(["TN_NATIVE_VAR_MSG_UNSUPPORTED", "TN_NATIVE_WRAPPER_UNSUPPORTED"]);
  expect(
    holesOf(
      `export function connect() { throw new Error("TN_NET_UNAVAILABLE offline"); }`,
      "const go = connect; go();",
    ),
  ).toEqual(["TN_NET_UNAVAILABLE"]);
});

it("catches native crashes, promises, assertions, wasm traps, sanitizers, and TN_NATIVE_ENGINE_UNBOUND in runHoles", () => {
  const markers = [
    ["Segmentation fault (core dumped)", "TN_NATIVE_CRASH"],
    ["UnhandledPromiseRejection: boom", "TN_SCRIPTW_UNCAUGHT"],
    ["AssertionError: bad invariant", "TN_SCRIPTW_UNCAUGHT"],
    ["WebAssembly.RuntimeError: unreachable", "TN_SCRIPTW_UNCAUGHT"],
    ["InternalError: too much recursion", "TN_SCRIPTW_UNCAUGHT"],
    ["DOMException: InvalidStateError", "TN_SCRIPTW_UNCAUGHT"],
    ["terminate called after throwing an instance of std::runtime_error", "TN_NATIVE_CRASH"],
    ["Bus error (core dumped)", "TN_NATIVE_CRASH"],
    ["double free or corruption (fasttop)", "TN_NATIVE_CRASH"],
    ["WARNING: ThreadSanitizer: data race", "TN_NATIVE_CRASH"],
    ["TN_NATIVE_ENGINE_UNBOUND: missing symbol", "TN_NATIVE_ENGINE_UNBOUND"],
  ] as const;
  for (const [line, expectedCode] of markers) {
    const holes = runHoles(line, { status: 0, signal: null, expected: 5, reached: 5 });
    expect(holes.map((h: { code: string }) => h.code)).toContain(expectedCode);
  }
});

it("handles mutated options, exact primitives, early-return guards, class-scoped methods, and block-scoped constants accurately", () => {
  const holesOf = (shimText: string, gameText: string) =>
    runtimeHoles([{ file: "shim.ts", text: shimText }], gameText).map(
      (h: { code: string; conditional?: boolean }) => `${h.code}${h.conditional ? "(cond)" : ""}`,
    );

  // (a) Mutated object literal (unconditional vs conditional)
  const playShim = `export function play(o: any = {}) { if (o.rootMotion) throw new Error("TN_NATIVE_UNSUPPORTED_A"); }`;
  expect(holesOf(playShim, "const o: any = {}; o.rootMotion = true; play(o);")).toEqual([
    "TN_NATIVE_UNSUPPORTED_A",
  ]);
  expect(
    holesOf(playShim, "const o: any = {}; if (Math.random() > 0.5) o.rootMotion = true; play(o);"),
  ).toEqual(["TN_NATIVE_UNSUPPORTED_A(cond)"]);

  // (b) Distinct nonzero numeric defaults
  const numShim = `export function run(o: any = {}) { const m = o.m ?? 2; if (m === 4) throw new Error("TN_NATIVE_UNSUPPORTED_B"); }`;
  expect(holesOf(numShim, "run({});")).toEqual([]);
  expect(holesOf(numShim, "run({ m: 4 });")).toEqual(["TN_NATIVE_UNSUPPORTED_B"]);

  // (c) Early-return !== and guard-chain contradictions
  const aaShim = `export function run(opts: any = {}) { if (opts.aa !== "fxaa") return; throw new Error("TN_NATIVE_UNSUPPORTED_C"); }`;
  expect(holesOf(aaShim, `run({ aa: "smaa" });`)).toEqual([]);
  expect(holesOf(aaShim, "run({});")).toEqual([]);
  expect(holesOf(aaShim, `run({ aa: "fxaa" });`)).toEqual(["TN_NATIVE_UNSUPPORTED_C"]);
  expect(
    holesOf(
      `export function run(opts: any = {}) { if (opts.aa !== "fxaa") return; if (opts.aa !== "fxaa") throw new Error("TN_NATIVE_UNSUPPORTED_C"); }`,
      "declare const aa: string; run({ aa });",
    ),
  ).toEqual([]);

  // (d) Class-scoped method call isolation
  const clsShim = `export class A { add(o: any = {}) {} }
export class B { add(o: any = {}) { if (o.bad) throw new Error("TN_NATIVE_UNSUPPORTED_D"); } }`;
  expect(holesOf(clsShim, "const a = new A(); a.add({ bad: true }); new B().add({});")).toEqual([]);
  expect(holesOf(clsShim, "new A().add({ bad: true }); new B().add({});")).toEqual([]);
  expect(holesOf(clsShim, "new A().add({}); new B().add({ bad: true });")).toEqual([
    "TN_NATIVE_UNSUPPORTED_D",
  ]);

  // (e) Block-scoped const & inner let shadowing
  const scopeShim = `export function run(x: boolean) { if (x) throw new Error("TN_NATIVE_UNSUPPORTED_E"); }`;
  expect(
    holesOf(
      scopeShim,
      "const x = true; function go() { if (Math.random() > 0.5) { const x = false; } run(x); } go();",
    ),
  ).toEqual(["TN_NATIVE_UNSUPPORTED_E"]);
  expect(holesOf(scopeShim, "{ const x = false; } const x = true; run(x);")).toEqual([
    "TN_NATIVE_UNSUPPORTED_E",
  ]);
  expect(
    holesOf(scopeShim, "const x = true; function go() { let x = false; run(x); } go();"),
  ).toEqual(["TN_NATIVE_UNSUPPORTED_E(cond)"]);

  // Real-pattern precision: Data3DTexture.unpackAlignment & WorldEnvironment.apply authoredStages
  const texShim = `export class Data3DTexture {
  private _unpackAlignment = 1;
  get unpackAlignment(): number { return this._unpackAlignment; }
  set unpackAlignment(v: number) { this._unpackAlignment = v; }
  set needsUpdate(v: boolean) {
    if (v && this.unpackAlignment === 8) throw new Error("TN_NATIVE_TEXTURE_UNSUPPORTED");
  }
}`;
  expect(
    holesOf(texShim, "const t = new Data3DTexture(); t.unpackAlignment = 1; t.needsUpdate = true;"),
  ).toEqual([]);
  expect(
    holesOf(texShim, "const t = new Data3DTexture(); t.unpackAlignment = 8; t.needsUpdate = true;"),
  ).toEqual(["TN_NATIVE_TEXTURE_UNSUPPORTED"]);

  const envShim = `export class WorldEnvironment {
  constructor(private readonly options: any = {}) {}
  apply() {
    const o = this.options;
    const authored = o.authoredStages?.() ?? [];
    const last = authored[0];
    if (
      authored.length > 1 ||
      (last && (last.after !== "gradualBackground" || last.before || last.afterOutputTransform || !last.build)) ||
      (o.authoredStageNames?.length && (o.authoredStageNames.length !== 1 || o.authoredStageNames[0] !== last?.name))
    ) throw new Error("TN_NATIVE_POST_UNSUPPORTED authoredStages");
  }
}`;
  expect(
    holesOf(
      envShim,
      `function setup() {
        const w = new WorldEnvironment({ authoredStageNames: ["stormPost"], authoredStages: () => [storm()] });
        w.apply();
        function storm() { return { name: "stormPost", after: "gradualBackground", build: (x: unknown) => x }; }
      }
      setup();`,
    ),
  ).toEqual([]);
  expect(
    holesOf(
      envShim,
      `const w = new WorldEnvironment({
        authoredStageNames: ["a", "b"],
        authoredStages: () => [{ name: "a", after: "wrong", build: () => null }, { name: "b", after: "gradualBackground", build: () => null }],
      });
      w.apply();`,
    ),
  ).toEqual(["TN_NATIVE_POST_UNSUPPORTED"]);
});

it("flags dynamic template imports, require(), angle-bracket casts, and chained downcast property access", () => {
  const imp = unmappedImportHoles(
    [
      {
        file: "/out/player/kit/src/game.ts",
        text: 'const a = import(`three/a`); const b = require("three/b");',
      },
    ],
    new Set(["three"]),
  );
  expect(imp.map((h: { detail: string }) => h.detail)).toEqual(["three/a", "three/b"]);

  const crash = crashHoles([
    {
      file: "/out/player/kit/src/cast.ts",
      text: `declare const h: any;
if ((<Mesh>h).isMesh) {}
if ((h.object as Mesh).isMesh) {}`,
    },
  ]);
  expect(crash.length).toBe(2);
});
