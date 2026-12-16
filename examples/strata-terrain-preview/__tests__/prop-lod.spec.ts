import "../../../test-support/project-init.js";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { IAssetLoader } from "@threenative/core";
import type { IPlacement } from "@threenative/terrain";
import {
  BoxGeometry,
  type BufferAttribute,
  DataTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Vector2,
  Vector3,
} from "three";
import { positionLocal } from "three/tsl";
import type { MeshPhysicalNodeMaterial } from "three/webgpu";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { defineGame } from "../../../packages/core/src/game.js";
import {
  DISCRETE_LOD_SCHEMA_VERSION,
  DiscreteLodPlugin,
  TN_DISCRETE_LOD,
} from "../../../packages/core/src/model-lod.js";
import { Scene, type SceneConstructor } from "../../../packages/core/src/scene.js";
import type { WorldName } from "../src/render/biomes.js";
import { type ICanopyComparison, loadPack } from "../src/render/props/pack.js";
import { WORLD_SELECT } from "../src/worlds.js";

describe("canopy comparison scene lifetime", () => {
  const source = ts.createSourceFile(
    "game.ts",
    readFileSync(new URL("../src/game.ts", import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  let update = "";
  // Every private field the production class declares, so the Probe declares the same set. A
  // hand-kept list drifts: it still named #player and #orbit after the class moved them to #rig.
  const declared = new Set<string>();
  function visit(node: ts.Node): void {
    if (ts.isClassExpression(node) && node.name?.getText(source) === "TerrainScene")
      for (const member of node.members)
        if (ts.isPropertyDeclaration(member)) {
          const name = member.name?.getText(source);
          if (name?.startsWith("#")) declared.add(name);
        }
    if (ts.isMethodDeclaration(node) && node.name.getText(source) === "update")
      update = node.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!update) throw new Error("Missing production Strata update method");
  it.each(["coastal", "coast"])(
    "retains comparison through actual ctx.goto: %s",
    async (action) => {
      const comparison = { normals: "authored", specular: "standard" } as const;
      const initialState = {
        canopyComparison: { normals: "radial", specular: "disabled" } as ICanopyComparison,
        worldReady: true,
        view: "player",
      };
      const exports: { Probe?: SceneConstructor<typeof initialState> } = {};
      const rig = {
        animate: () => undefined,
        body: { velocity: { x: 0, y: 0, z: 0 }, moveAndSlide: () => undefined, grounded: false },
        pace: () => 0,
        yaw: () => 0,
      };
      // The two members the case drives are set from the sandbox; every other one stays undefined.
      const fields = [...declared]
        .filter((name) => name !== "#rig" && name !== "#bundleTwin")
        .map((name) => (name === "#elapsed" ? "#elapsed = 0;" : `${name};`))
        .join(" ");
      // Execute the production controller; only player/water/rendering are replaced at their seams.
      runInNewContext(
        ts.transpileModule(
          `export class Probe extends Scene {
          static initialState = initialState;
          ${fields}
          #rig = rig;
          #bundleTwin = bundleTwin;
          ${update}
        }`,
          { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
        ).outputText,
        {
          exports,
          Scene,
          initialState,
          world: "forest",
          BIOMES: { forest: {}, coastal: {} },
          WORLD_SELECT,
          rig,
          bundleTwin: action === "coast" ? "coastal" : undefined,
        },
      );
      if (!exports.Probe) throw new Error("Production controller did not load");
      const canvas = new EventTarget() as HTMLCanvasElement;
      Object.defineProperties(canvas, {
        clientHeight: { value: 180 },
        clientWidth: { value: 320 },
        parentElement: { value: null },
      });
      const game = defineGame({
        renderer: {
          canvas,
          preferWebGPU: false,
          webgl2Factory: () => ({
            dispose: () => undefined,
            domElement: canvas,
            render: () => undefined,
            setSize: () => undefined,
          }),
        },
        scenes: { forest: exports.Probe, coastal: exports.Probe },
        start: "forest",
      });
      try {
        await game.start();
        game.state.setState({ canopyComparison: comparison });
        const ctx = game.ctx;
        if (!ctx || !game.scene) throw new Error("Comparison scene failed to start");
        vi.spyOn(ctx.startup, "phase", "get").mockReturnValue("ready");
        vi.spyOn(ctx.input, "justPressed").mockImplementation((name) => name === action);
        vi.spyOn(ctx.input, "vector").mockReturnValue(new Vector2());
        const goto = vi.spyOn(ctx, "goto");
        game.scene.update(ctx, 1 / 60);
        expect(goto).toHaveBeenCalledOnce();
        await goto.mock.results[0]?.value;
        expect(game.sceneName).toBe("coastal");
        expect(game.state.getState().canopyComparison).toEqual(comparison);
      } finally {
        game.stop();
        vi.restoreAllMocks();
      }
    },
  );
});

describe("canopy comparison startup", () => {
  const code = ts.transpileModule(
    readFileSync(new URL("../src/main.ts", import.meta.url), "utf8"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  ).outputText;
  async function boot(search: string) {
    let comparison: ICanopyComparison | undefined;
    let startedComparison: ICanopyComparison | undefined;
    const start = vi.fn(() => {
      startedComparison = comparison;
      return Promise.resolve();
    });
    const game = {
      state: {
        setState: (patch: { canopyComparison?: ICanopyComparison }) => {
          comparison = patch.canopyComparison ?? comparison;
        },
      },
      resumeScene: vi.fn(),
      start,
    };
    const pack = await import("../src/render/props/pack.js");
    const imports: Record<string, unknown> = {
      "./game.js": { __esModule: true, default: game },
      "./launchFailure.js": { showLaunchFailures: () => ({ ready: () => undefined }) },
      "@threenative/core": { exposeDebug: vi.fn() },
      "./render/biomes.js": { BIOMES: { forest: {}, coastal: {} } },
      "./render/props/pack.js": pack,
    };
    runInNewContext(code, {
      exports: {},
      location: { search },
      URLSearchParams,
      require: (name: string) => {
        if (!(name in imports)) throw new Error(`Unexpected startup dependency ${name}`);
        return imports[name];
      },
    });
    await Promise.resolve();
    return { comparison: startedComparison, game };
  }
  it.each([
    ["", { normals: "authored", specular: "disabled" }],
    ["?canopyNormals=radial", { normals: "radial", specular: "disabled" }],
    ["?canopyNormals=authored", { normals: "authored", specular: "disabled" }],
    ["?canopySpecular=standard", { normals: "authored", specular: "standard" }],
    [
      "?canopyNormals=authored&canopySpecular=standard&world=coastal&showcase=1",
      { normals: "authored", specular: "standard" },
    ],
  ] as const)("selects the same-tree comparison before loading %s", async (search, expected) => {
    const { comparison, game } = await boot(search);
    expect(comparison).toEqual(expected);
    expect(game.start).toHaveBeenCalledOnce();
    if (search.includes("world=coastal")) expect(game.resumeScene).toHaveBeenCalledWith("coastal");
  });
  it.each(["?canopyNormals=flat", "?canopySpecular=glossy", "?canopyNormals="])(
    "rejects unsupported comparison settings before startup %s",
    async (search) => {
      await expect(boot(search)).rejects.toThrow(/canopy/);
    },
  );
});

describe("licensed pack characterization", () => {
  function present<T>(value: T | null | undefined): T {
    if (value === null || value === undefined) throw new Error("Missing characterized prop value");
    return value;
  }
  const image = () => new DataTexture(new Uint8Array([80, 150, 50, 255]), 1, 1);
  function fixture(
    options: { mapped?: boolean; array?: boolean; zeroNormal?: boolean; opaque?: boolean } = {},
  ) {
    const root = new Group();
    const geometry = new BoxGeometry(1, 2, 1).translate(0, 1, 0);
    // A loader-made single-material mesh carries no material groups: three's GLTFLoader builds one
    // Mesh per primitive. `BoxGeometry` ships six, one per face, and a grouped geometry means a
    // section cut from a shared index, so clear them unless this fixture is the material-array case.
    geometry.clearGroups();
    if (options.zeroNormal) geometry.getAttribute("normal").setXYZ(1, 0, 0, 0);
    const material = new MeshStandardMaterial({
      map: options.mapped === false ? null : image(),
      normalMap: image(),
      alphaTest: options.opaque ? 0 : 0.33,
      color: 0x286a42,
    });
    if (options.array) {
      geometry.addGroup(0, 18, 0);
      geometry.addGroup(18, 18, 1);
    }
    const mesh = new Mesh(geometry, options.array ? [material, material.clone()] : material);
    mesh.position.set(2, 3, 4);
    root.add(mesh);
    return { root, mesh, geometry, material };
  }
  async function loaded(near?: Group, far?: Group, comparison?: ICanopyComparison) {
    const assets = {
      resolve: async () => [],
      model: async (path: string) => {
        if (near && /^tree_small_02\/broadleaf(-b)?-near\.glb$/.test(path)) return { scene: near };
        if (far && /^tree_small_02\/broadleaf(-b)?-mid\.glb$/.test(path)) return { scene: far };
        throw new Error(`Missing optional fixture ${path}`);
      },
    } as unknown as IAssetLoader;
    return loadPack(assets, "forest", undefined, comparison);
  }
  it.each([undefined, {}, { specular: "standard" }] as const)(
    "preserves authored near/far crown normals when normals are omitted: %j",
    async (comparison) => {
      const near = fixture();
      const far = fixture({ mapped: false });
      const pack = await loaded(near.root, far.root, comparison);
      try {
        const parts = present(pack.parts.get("spruce:0"));
        expect(parts).toHaveLength(2);
        for (const [index, part] of parts.entries()) {
          const source = index === 0 ? near : far;
          expect(Array.from(part.geometry.getAttribute("normal").array)).toEqual(
            Array.from(source.geometry.getAttribute("normal").array),
          );
          expect(part.geometry.getAttribute("inner").count).toBe(
            part.geometry.getAttribute("position").count,
          );
          const material = part.material as MeshPhysicalNodeMaterial;
          expect(material.normalMap).toBe(near.material.normalMap);
          expect(material.normalNode).toBeNull();
          expect(material.aoNode).not.toBeNull();
          expect(material.alphaTest).toBe(near.material.alphaTest);
          expect(material.alphaToCoverage).toBe(true);
          // 646ba9d1e: the colour pass sways and the shadow casts the rest pose, so a cached virtual
          // shadow page keeps one shadow. The two nodes differ by the wind offset by design.
          expect(material.castShadowPositionNode).toBe(positionLocal);
        }
      } finally {
        pack.dispose();
      }
    },
  );
  it.each([
    { normals: "radial", specular: "disabled" },
    { normals: "authored", specular: "disabled" },
    { normals: "radial", specular: "standard" },
    { normals: "authored", specular: "standard" },
  ] as const)(
    "isolates canopy comparison normals=$normals specular=$specular",
    async (comparison) => {
      const near = fixture();
      const far = fixture({ mapped: false });
      const authored = Array.from(near.geometry.getAttribute("normal").array);
      const baseline = await loaded(near.root, far.root, { normals: "radial" });
      const candidate = await loaded(near.root, far.root, comparison);
      try {
        expect([...candidate.parts.keys()]).toEqual([...baseline.parts.keys()]);
        const before = present(baseline.parts.get("spruce:0"));
        const after = present(candidate.parts.get("spruce:0"));
        expect(after.map((part) => [part.role, part.level, part.variant])).toEqual(
          before.map((part) => [part.role, part.level, part.variant]),
        );
        for (const [index, part] of after.entries()) {
          const original = present(before[index]);
          for (const key of ["position", "uv", "inner"]) {
            // The loader normalises the root to metres in place, so a second load of the same root
            // rescales a 13 m tree by 13/13 and lands within float noise of the first.
            const want = Array.from(original.geometry.getAttribute(key).array);
            const got = Array.from(part.geometry.getAttribute(key).array);
            expect(got).toHaveLength(want.length);
            for (const [i, value] of got.entries()) expect(value).toBeCloseTo(want[i] as number, 9);
          }
          expect(part.geometry.index?.array).toEqual(original.geometry.index?.array);
          expect(part.geometry.drawRange).toEqual(original.geometry.drawRange);
          const material = part.material as MeshPhysicalNodeMaterial;
          const current = original.material as MeshPhysicalNodeMaterial;
          expect(material.specularIntensity).toBe(comparison.specular === "standard" ? 1 : 0);
          expect(material.roughness).toBe(current.roughness);
          expect(material.normalMap).toBe(near.material.normalMap);
          expect(material.normalNode).toBeNull();
          for (const key of ["map", "alphaTest", "alphaToCoverage", "side", "shadowSide"] as const)
            expect(material[key]).toBe(current[key]);
          // 646ba9d1e: the shadow casts the rest pose while the colour pass sways, on every arm.
          expect(material.castShadowPositionNode).toBe(positionLocal);
          const footprint = new Set<string>();
          present(material.alphaTestNode).traverse((node) => {
            if ("method" in node && typeof node.method === "string") footprint.add(node.method);
          });
          expect(footprint).toContain("dFdx");
          expect(footprint).toContain("dFdy");
          const expectedNormals =
            comparison.normals === "authored"
              ? authored
              : Array.from(original.geometry.getAttribute("normal").array);
          expect(Array.from(part.geometry.getAttribute("normal").array)).toEqual(expectedNormals);
        }
        expect(present(after[0]).material).toBe(present(after[1]).material);
        expect(Array.from(near.geometry.getAttribute("normal").array)).toEqual(authored);
      } finally {
        candidate.dispose();
        baseline.dispose();
      }
    },
  );
  it("retains mapped near/far material identity and imported cutoff", async () => {
    const near = fixture();
    const pack = await loaded(near.root, fixture({ mapped: false }).root);
    try {
      const parts = present(pack.parts.get("spruce:0"));
      expect(parts).toHaveLength(2);
      expect(present(parts[0]).material).toBe(present(parts[1]).material);
      const material = present(parts[0]).material as MeshPhysicalNodeMaterial;
      expect(material.alphaTest).toBe(0.33);
      expect(material.map).toBe(near.material.map);
      expect(material.normalMap).toBe(near.material.normalMap);
    } finally {
      pack.dispose();
    }
  });
  it("keeps imported canopy alpha coverage responsive to texture minification", async () => {
    const near = fixture();
    const pack = await loaded(near.root);
    try {
      const part = present(present(pack.parts.get("spruce:0"))[0]);
      const material = part.material as MeshPhysicalNodeMaterial;
      const methods = new Set<string>();
      present(material.alphaTestNode).traverse((node) => {
        if ("method" in node && typeof node.method === "string") methods.add(node.method);
      });
      // Both screen axes must contribute to the pixel footprint; a constant source cutoff
      // rejects the averaged needle alpha at distance and erases the imported crown.
      expect(methods).toContain("dFdx");
      expect(methods).toContain("dFdy");
      expect(material.alphaTest).toBe(near.material.alphaTest);
    } finally {
      pack.dispose();
    }
  });
  it("shades imported forest crowns with coverage and interior depth", async () => {
    const near = fixture();
    const pack = await loaded(near.root);
    try {
      const material = present(present(pack.parts.get("spruce:0"))[0])
        .material as MeshPhysicalNodeMaterial;
      expect(material.alphaToCoverage).toBe(true);
      expect(material.aoNode).not.toBeNull();
      expect(material.specularIntensity).toBe(0);
    } finally {
      pack.dispose();
    }
  });
  it("keeps the imported normal map in the forest crown normal", async () => {
    const near = fixture();
    const pack = await loaded(near.root);
    try {
      const material = present(present(pack.parts.get("spruce:0"))[0])
        .material as MeshPhysicalNodeMaterial;
      // The bent crown normal is the geometry's own; the imported normal map perturbs it. A custom
      // `normalNode` replaces both, and the crown shades as one flat card.
      expect(material.normalNode).toBeNull();
      expect(material.normalMap).toBe(near.material.normalMap);
    } finally {
      pack.dispose();
    }
  });
  it("keeps radial crown normals as an explicit probe without changing cached imported normals", async () => {
    const near = fixture();
    const sourceNormals = Array.from(near.geometry.getAttribute("normal").array);
    const pack = await loaded(near.root, undefined, { normals: "radial" });
    try {
      const geometry = present(present(pack.parts.get("spruce:0"))[0]).geometry;
      const positions = geometry.getAttribute("position");
      const normals = geometry.getAttribute("normal");
      for (let i = 0; i < positions.count; i++) {
        const radial = new Vector3(positions.getX(i), 0, positions.getZ(i));
        const normal = new Vector3(normals.getX(i), normals.getY(i), normals.getZ(i));
        expect(normal.length()).toBeCloseTo(1, 5);
        expect(normal.y).toBeGreaterThan(0);
        expect(new Vector3(normal.x, 0, normal.z).normalize().dot(radial.normalize())).toBeCloseTo(
          1,
          5,
        );
      }
      expect(Array.from(near.geometry.getAttribute("normal").array)).toEqual(sourceNormals);
    } finally {
      pack.dispose();
    }
  });
  it("draws the cooked terminal rung of opaque far spruce parts past the far band", async () => {
    const near = fixture();
    near.root.add(fixture({ opaque: true }).mesh);
    const far = fixture({ mapped: false });
    const farBark = fixture({ mapped: false, opaque: true });
    far.root.add(farBark.mesh);
    // A cooked TN_discrete_lod chain on the far bark only: 12 triangles reduced to 2.
    const reduced = new Uint32Array([0, 1, 2, 3, 4, 5]);
    const plugin = new DiscreteLodPlugin();
    plugin.setParser({
      associations: new Map([[farBark.mesh, { meshes: 0, primitives: 0 }]]),
      getDependency: async () => ({ array: reduced }),
      json: {
        meshes: [
          {
            primitives: [
              {
                extensions: {
                  [TN_DISCRETE_LOD]: {
                    absoluteErrors: [0.1],
                    counts: [2],
                    errors: [0.1],
                    indices: [0],
                    lod0Triangles: 12,
                    schemaVersion: DISCRETE_LOD_SCHEMA_VERSION,
                  },
                },
              },
            ],
          },
        ],
      },
    });
    await plugin.afterRoot({});
    plugin.attach(far.root, { hysteresis: 0.15, maxPixelError: 1 });
    const pack = await loaded(near.root, far.root);
    try {
      const parts = present(pack.parts.get("spruce:0"));
      const at = (level: number, role: string) =>
        present(parts.find((part) => part.level === level && part.role === role));
      const bark = at(2, "bark").geometry;
      expect(Array.from(present(bark.index).array)).toEqual(Array.from(reduced));
      expect(Array.from(bark.getAttribute("position").array)).toEqual(
        Array.from(at(1, "bark").geometry.getAttribute("position").array),
      );
      expect(at(2, "bark").material).toBe(at(1, "bark").material);
      // Needle cards keep the far thinning: one geometry serves both levels.
      expect(at(2, "pine").geometry).toBe(at(1, "pine").geometry);
    } finally {
      pack.dispose();
    }
  });
  it("uses one whole-model base and scale for trunk and crown", async () => {
    const trunk = fixture();
    const crown = fixture();
    trunk.mesh.position.set(0, 3, 0);
    crown.mesh.position.set(0, 5, 0);
    trunk.root.add(crown.mesh);
    const pack = await loaded(trunk.root);
    try {
      const parts = present(pack.parts.get("spruce:0"));
      expect(parts).toHaveLength(2);
      for (const part of parts) part.geometry.computeBoundingBox();
      expect(
        parts.map((part) => [
          present(part.geometry.boundingBox).min.y,
          present(part.geometry.boundingBox).max.y,
        ]),
      ).toEqual([
        // Variant 0 is a 12 m broadleaf (BROADLEAF_METRES).
        [0, 6],
        [6, 12],
      ]);
    } finally {
      pack.dispose();
    }
  });
  it("preserves cached source geometry and leaves source ownership with the loader", async () => {
    const near = fixture();
    const before = ["position", "normal", "uv"].map((key) =>
      Array.from((near.geometry.getAttribute(key) as BufferAttribute).array),
    );
    const indices = Array.from(present(near.geometry.index).array);
    const geometryDisposal = vi.fn();
    const materialDisposal = vi.fn();
    near.geometry.addEventListener("dispose", geometryDisposal);
    near.material.addEventListener("dispose", materialDisposal);
    const pack = await loaded(near.root);
    const geometry = present(present(pack.parts.get("spruce:0"))[0]).geometry;
    geometry.computeBoundingBox();
    expect(present(geometry.boundingBox).min.y).toBe(0);
    expect(present(geometry.boundingBox).max.y).toBe(12);
    expect(present(geometry.boundingBox).min.x).toBeCloseTo(10.08, 5);
    expect(
      ["position", "normal", "uv"].map((key) =>
        Array.from((near.geometry.getAttribute(key) as BufferAttribute).array),
      ),
    ).toEqual(before);
    expect(Array.from(present(near.geometry.index).array)).toEqual(indices);
    pack.dispose();
    expect(geometryDisposal).not.toHaveBeenCalled();
    expect(materialDisposal).not.toHaveBeenCalled();
  });
  it("keeps missing optional art available to the procedural fallback", async () => {
    const pack = await loaded();
    expect(pack.parts.size).toBe(0);
    pack.dispose();
  });
  it("retains material-array mesh sections", async () => {
    const near = fixture({ array: true });
    const sourceIndices = Array.from(present(near.geometry.index).array);
    const sourceGroups = near.geometry.groups.map((group) => ({ ...group }));
    const pack = await loaded(near.root);
    try {
      const parts = present(pack.parts.get("spruce:0"));
      expect(parts).toHaveLength(2);
      expect(parts.map((part) => part.geometry.drawRange)).toEqual([
        { start: 0, count: 18 },
        { start: 18, count: 18 },
      ]);
      expect(Array.from(present(near.geometry.index).array)).toEqual(sourceIndices);
      expect(near.geometry.groups).toEqual(sourceGroups);
    } finally {
      pack.dispose();
    }
  });
  it("retains a valid untextured near mesh", async () => {
    const near = fixture({ mapped: false, opaque: true });
    const pack = await loaded(near.root);
    try {
      const material = present(present(pack.parts.get("spruce:0"))[0])
        .material as MeshPhysicalNodeMaterial;
      expect(material.color.getHex()).toBe(near.material.color.getHex());
    } finally {
      pack.dispose();
    }
  });
  it("repairs zero normals beyond the first vertex", async () => {
    const near = fixture({ zeroNormal: true, opaque: true });
    near.geometry.getAttribute("normal").setXYZ(2, Number.NaN, 0, 0);
    const sourceNormals = Array.from(near.geometry.getAttribute("normal").array);
    const pack = await loaded(near.root);
    try {
      const normal = present(present(pack.parts.get("spruce:0"))[0]).geometry.getAttribute(
        "normal",
      );
      for (let i = 0; i < normal.count; i++) {
        const length = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
        expect(Number.isFinite(length)).toBe(true);
        expect(length).toBeGreaterThan(0.01);
      }
      expect(Array.from(near.geometry.getAttribute("normal").array)).toEqual(sourceNormals);
    } finally {
      pack.dispose();
    }
  });
  async function loadedWorld(world: WorldName, near: Group) {
    const assets = {
      resolve: async () => [],
      // The forest grass rows draw the starter's `grass_medium` cards; the licensed rows elsewhere.
      model: async (path: string) =>
        path.startsWith("temperate/") || path.startsWith("grass_medium/")
          ? { scene: near }
          : undefined,
    } as unknown as IAssetLoader;
    return loadPack(assets, world);
  }
  it("applies each world's asset reshape on top of the shared whole-model scale", async () => {
    const forest = await loadedWorld("forest", fixture().root);
    const coastal = await loadedWorld("coastal", fixture().root);
    try {
      const box = (pack: Awaited<ReturnType<typeof loadedWorld>>) => {
        const part = present(present(pack.parts.get("grass:0"))[0]);
        part.geometry.computeBoundingBox();
        return present(part.geometry.boundingBox);
      };
      const plain = box(forest);
      const reshaped = box(coastal);
      // Coastal grass squashes in x/z and stretches in y; everything else is shared with forest.
      expect(reshaped.max.x - reshaped.min.x).toBeCloseTo((plain.max.x - plain.min.x) * 0.55, 5);
      expect(reshaped.max.y - reshaped.min.y).toBeCloseTo((plain.max.y - plain.min.y) * 1.35, 5);
      expect(reshaped.max.z - reshaped.min.z).toBeCloseTo((plain.max.z - plain.min.z) * 0.55, 5);
    } finally {
      forest.dispose();
      coastal.dispose();
    }
  });
  it("disposes shared near/far material once", async () => {
    const pack = await loaded(fixture().root, fixture({ mapped: false }).root);
    const unique = new Set([...pack.parts.values()].flat().map((part) => present(part.material)));
    const spies = [...unique].map((material) => {
      const spy = vi.fn();
      material.addEventListener("dispose", spy);
      return spy;
    });
    pack.dispose();
    for (const spy of spies) expect(spy).toHaveBeenCalledTimes(1);
  });
});
