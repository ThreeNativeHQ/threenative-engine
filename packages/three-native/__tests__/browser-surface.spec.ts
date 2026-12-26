/**
 * PRD-540: the language half of three's object surface on the browser back end. The catalog marks
 * these `native-not-bound` because they are JavaScript, not engine state: the class chain
 * (`mesh instanceof Object3D`), the `is*` flags, `userData`, and the `traverse` family over
 * `children`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";

import {
  type EngineValue,
  type IBrowserRuntime,
  type IEngineRef,
  type IRegistryDump,
  defineBrowserClasses,
} from "../src/browser-backend.js";
import { TSL_NODE, engineRef } from "../src/browser-backend.js";
import { type ITslRuntime, defineTsl } from "../src/browser-tsl.js";
import { loadCatalog } from "../src/catalog.js";
import { definePass } from "../src/pass-node.js";

const REPO = process.cwd();
const catalog = loadCatalog(REPO);
const registry = JSON.parse(
  readFileSync(path.join(REPO, "packages/three-native/api/native-registry.json"), "utf8"),
) as IRegistryDump;

/** A scene graph held by the fake engine: `children` answers each object's child refs. */
function sceneRuntime(children: Map<string, IEngineRef[]>, visible: Set<string>): IBrowserRuntime {
  const types = new Map<string, number>();
  const dispose = new Map<string, (args: readonly EngineValue[]) => void>();
  let next = 0;
  return {
    typeId(name) {
      if (!types.has(name)) types.set(name, types.size + 1);
      return types.get(name) as number;
    },
    construct(name) {
      return { key: `${name}:0:${++next}:1`, type: types.get(name) ?? 0 };
    },
    // `__walk`: the engine's preorder walk of this graph, only visible subtrees when asked.
    invoke(self, method, args): EngineValue {
      if (method === "dispose") {
        dispose.get(self.key)?.([{ type: "dispose" }]);
        return undefined;
      }
      if (method !== "__walk") return null;
      const walked: IEngineRef[] = [];
      const visit = (ref: IEngineRef) => {
        if (args[0] === true && !visible.has(ref.key)) return;
        walked.push(ref);
        for (const child of children.get(ref.key) ?? []) visit(child);
      };
      visit(self);
      return walked;
    },
    get(self, property): EngineValue {
      if (property === "children") return children.get(self.key) ?? [];
      if (property === "visible") return visible.has(self.key);
      if (property === "parent") return null;
      return 0;
    },
    set() {},
    release() {},
    setCallback(self, type, handler) {
      if (type !== "dispose") return;
      if (handler) dispose.set(self.key, handler);
      else dispose.delete(self.key);
    },
  };
}

/** The registry without `children` (and the walk over it), as it was before the engine bound it. */
function withoutChildren(dump: IRegistryDump): IRegistryDump {
  return {
    classes: Object.fromEntries(
      Object.entries(dump.classes).map(([name, binding]) => [
        name,
        {
          ...binding,
          members: binding.members.filter((member) => member !== "children"),
          methods: binding.methods.filter((method) => method !== "__walk"),
        },
      ]),
    ),
  };
}

type Constructor = new (...args: unknown[]) => Record<string, unknown>;

describe("browser back end object surface", () => {
  it("chains classes as three does and carries three's is* flags", () => {
    const { classes } = defineBrowserClasses(registry, sceneRuntime(new Map(), new Set()), catalog);
    const mesh = new (classes.Mesh as Constructor)();
    expect(mesh instanceof (classes.Object3D as Constructor)).toBe(true);
    expect(mesh.isMesh).toBe(true);
    expect(mesh.isObject3D).toBe(true);
    expect(mesh.isMaterial).toBeUndefined();
    const material = new (classes.MeshStandardMaterial as Constructor)();
    expect(material.isMeshStandardMaterial && material.isMaterial).toBe(true);
  });

  // PRD-871: `THREE.Points` and `THREE.PointsMaterial` are bound, not refused. Before the fix the catalog
  // marked both unsupported, so browser-entry built a refused proxy and a game that created a star field
  // threw `TN_NATIVE_UNSUPPORTED_POINTSMATERIAL` at its first frame. The registry is what the engine binds
  // and the catalog is what it publishes; either one dropping these classes fails here, before a game runs.
  it("binds Points and PointsMaterial instead of refusing them", () => {
    const { classes } = defineBrowserClasses(registry, sceneRuntime(new Map(), new Set()), catalog);
    for (const name of ["Points", "PointsMaterial"])
      expect(typeof classes[name], `${name} is bound by the engine`).toBe("function");
    for (const name of ["Points", "PointsMaterial"])
      expect(catalog.entries.find((entry) => entry.name === name)?.status.kind, name).toBe(
        "supported",
      );
  });

  it("re-arms native graph events once and leaves unknown event payloads untouched", () => {
    const runtime = sceneRuntime(new Map(), new Set());
    const callback = vi.spyOn(runtime, "setCallback");
    const { classes } = defineBrowserClasses(registry, runtime, catalog);
    const node = new (classes.Group as Constructor)() as unknown as import("three").Group;
    const listener = vi.fn();
    const event = { type: "added" } as const;
    node.dispatchEvent(event);
    expect(event).not.toHaveProperty("target");
    node.addEventListener("added", listener);
    node.removeEventListener("added", listener);
    node.dispatchEvent(event);
    expect(event).toHaveProperty("target", null);
    node.addEventListener("added", listener);
    node.addEventListener("added", listener);
    expect(callback.mock.calls.map(([, name, fn]) => [name, fn !== null])).toEqual([
      ["added", true],
      ["added", false],
      ["added", true],
    ]);
    expect(listener).not.toHaveBeenCalled();
  });

  it("fires three's dispose event from Object3D.dispose(), so a subclass's super.dispose() works", () => {
    const { classes } = defineBrowserClasses(registry, sceneRuntime(new Map(), new Set()), catalog);
    // WorldCells extends Group and ends its dispose() with super.dispose(), as three r187 allows.
    const Group = classes.Group as Constructor;
    class Cells extends Group {
      dispose(): void {
        (Group.prototype.dispose as (this: object) => void).call(this);
      }
    }
    const cells = new Cells();
    const disposed = vi.fn();
    (cells.addEventListener as (type: string, fn: () => void) => void).call(
      cells,
      "dispose",
      disposed,
    );
    (cells.dispose as () => void)();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(typeof (classes.Object3D as Constructor).prototype.dispose).toBe("function");
  });

  it("keeps one userData object per engine object", () => {
    const { classes } = defineBrowserClasses(registry, sceneRuntime(new Map(), new Set()), catalog);
    const group = new (classes.Group as Constructor)();
    expect(group.userData).toEqual({});
    (group.userData as Record<string, unknown>).hp = 3;
    expect(group.userData).toEqual({ hp: 3 });
    group.userData = { team: "red" };
    expect(group.userData).toEqual({ team: "red" });
    // three gives textures, materials and geometries a userData too.
    for (const name of ["Texture", "MeshStandardMaterial", "BufferGeometry"]) {
      const object = new (classes[name] as Constructor)();
      expect(object.userData).toEqual({});
      (object.userData as Record<string, unknown>).tag = name;
      expect(object.userData).toEqual({ tag: name });
    }
  });

  it("walks children depth first, and only visible subtrees for traverseVisible", () => {
    const children = new Map<string, IEngineRef[]>();
    const visible = new Set<string>();
    const runtime = sceneRuntime(children, visible);
    const { classes } = defineBrowserClasses(registry, runtime, catalog);
    const make = (name: string) => {
      const object = new (classes.Group as Constructor)();
      object.label = name;
      return object;
    };
    const [root, a, a1, b] = ["root", "a", "a1", "b"].map(make) as [
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    const refOf = (object: Record<string, unknown>) =>
      Object.getOwnPropertySymbols(object).map(
        (s) => (object as Record<symbol, unknown>)[s],
      )[0] as IEngineRef;
    children.set(refOf(root).key, [refOf(a), refOf(b)]);
    children.set(refOf(a).key, [refOf(a1)]);
    for (const object of [root, a, b]) visible.add(refOf(object).key);

    const all: unknown[] = [];
    (root.traverse as (fn: (o: Record<string, unknown>) => void) => void)((o) => all.push(o.label));
    expect(all).toEqual(["root", "a", "a1", "b"]);
    visible.delete(refOf(a).key);
    const shown: unknown[] = [];
    (root.traverseVisible as (fn: (o: Record<string, unknown>) => void) => void)((o) =>
      shown.push(o.label),
    );
    expect(shown).toEqual(["root", "b"]);
  });

  it("refuses traverse on a class whose binding has no children", () => {
    const { classes } = defineBrowserClasses(
      withoutChildren(registry),
      sceneRuntime(new Map(), new Set()),
      catalog,
    );
    const group = new (classes.Group as Constructor)();
    expect(() => (group.traverse as (fn: () => void) => void)(() => {})).toThrow(
      "TN_BROWSER_UNBOUND: Group.children",
    );
  });
});

it("bridges Scene.backgroundNode and live uniforms through the shared TSL runtime", () => {
  let serial = 0;
  const tslRuntime: ITslRuntime = {
    call: vi.fn(() => ++serial),
    release: vi.fn(),
    set: vi.fn(),
    setUniform: vi.fn(),
    effectParameter: vi.fn(() => 0),
    setPost: vi.fn(),
    compute: vi.fn(),
    readStorage: vi.fn(),
    deleteStorage: vi.fn(),
  };
  const runtime = sceneRuntime(new Map(), new Set());
  const { classes } = defineBrowserClasses(registry, { ...runtime, tsl: tslRuntime }, catalog);
  const authoring = defineTsl(tslRuntime);
  const tsl = authoring.exports as unknown as {
    uniform(value: number): { value: number; [TSL_NODE]: number };
    uniform(value: { x: number; y: number; z: number }): {
      value: { x: number; y: number; z: number };
      [TSL_NODE]: number;
    };
    positionWorldDirection: { [TSL_NODE]: number; mul(value: unknown): unknown };
  };
  const scene = new (classes.Scene as new () => { backgroundNode: unknown })();
  const sun = tsl.uniform(0.5);
  const graph = tsl.positionWorldDirection.mul(sun) as { [TSL_NODE]: number };
  scene.backgroundNode = graph;
  expect(scene.backgroundNode).toBe(graph);
  expect(tslRuntime.set).toHaveBeenCalledWith(engineRef(scene), "backgroundNode", graph[TSL_NODE]);
  sun.value = 0.75;
  expect(tslRuntime.setUniform).toHaveBeenCalledWith(sun[TSL_NODE], [0.75]);
  const direction = tsl.uniform(new Vector3(0, 1, 0));
  scene.backgroundNode = tsl.positionWorldDirection.mul(direction);
  direction.value.y = 0.5;
  authoring.sync();
  expect(tslRuntime.setUniform).toHaveBeenCalledWith(direction[TSL_NODE], [0, 0.5, 0]);
  expect(() => {
    scene.backgroundNode = {};
  }).toThrow("TN_BROWSER_SHADER_NODE");
  scene.backgroundNode = null;
  expect(scene.backgroundNode).toBe(null);
  // A camelCase slot (`castShadowPositionNode`) is a TSL slot too, not a plain ABI value.
  const material = new (
    classes.MeshStandardNodeMaterial as new () => { castShadowPositionNode: unknown }
  )();
  material.castShadowPositionNode = graph;
  expect(material.castShadowPositionNode).toBe(graph);
  expect(tslRuntime.set).toHaveBeenCalledWith(
    engineRef(material),
    "castShadowPositionNode",
    graph[TSL_NODE],
  );
});

it("carries a material's TSL slots through clone and copy, as the engine carries its graphs", () => {
  const tslRuntime: ITslRuntime = {
    call: vi.fn(() => 1),
    release: vi.fn(),
    set: vi.fn(),
    setUniform: vi.fn(),
    effectParameter: vi.fn(() => 0),
    setPost: vi.fn(),
    compute: vi.fn(),
    readStorage: vi.fn(),
    deleteStorage: vi.fn(),
  };
  const base = sceneRuntime(new Map(), new Set());
  let clones = 0;
  const runtime: IBrowserRuntime = {
    ...base,
    invoke(self, method, args) {
      if (method === "clone")
        return { key: `MeshPhysicalNodeMaterial:0:${100 + ++clones}:1`, type: self.type };
      return base.invoke(self, method, args);
    },
  };
  const { classes } = defineBrowserClasses(registry, { ...runtime, tsl: tslRuntime }, catalog);
  const tsl = defineTsl(tslRuntime).exports as unknown as {
    uniform(value: number): { [TSL_NODE]: number };
  };
  interface ISlots {
    maskNode: unknown;
    alphaTestNode: unknown;
    colorNode: unknown;
    clone(): ISlots;
    copy(source: ISlots): ISlots;
  }
  const Material = classes.MeshPhysicalNodeMaterial as new () => ISlots;
  const source = new Material();
  const mask = tsl.uniform(1);
  const color = tsl.uniform(0.5);
  const cutoff = tsl.uniform(0.2);
  source.maskNode = mask;
  source.alphaTestNode = cutoff; // the engine's alphaTestNode slot: a registry member, so the clone carries it
  source.colorNode = color;
  // A composed mask (core's LOD crossfade) reads the clone's slot: null there drops the source's.
  const twin = source.clone();
  expect(twin.maskNode).toBe(mask);
  expect(twin.alphaTestNode).toBe(cutoff);
  expect(twin.colorNode).toBe(color);
  const target = new Material();
  target.colorNode = tsl.uniform(2);
  target.copy(source);
  expect(target.maskNode).toBe(mask);
  expect(target.alphaTestNode).toBe(cutoff);
  expect(target.colorNode).toBe(color);
  target.copy(new Material());
  expect(target.maskNode).toBe(null);
  expect(target.alphaTestNode).toBe(null);
});

it("writes a material's own output and normal nodes, for a render target's textures of those names (PRD-858)", () => {
  let serial = 0;
  const tslRuntime: ITslRuntime = {
    call: vi.fn(() => ++serial),
    release: vi.fn(),
    set: vi.fn(),
    setUniform: vi.fn(),
    effectParameter: vi.fn(() => 0),
    setPost: vi.fn(),
    compute: vi.fn(),
    readStorage: vi.fn(),
    deleteStorage: vi.fn(),
  };
  const runtime = sceneRuntime(new Map(), new Set());
  const { classes } = defineBrowserClasses(registry, { ...runtime, tsl: tslRuntime }, catalog);
  const authoring = defineTsl(tslRuntime);
  const tsl = authoring.exports as unknown as {
    uniform(value: number): { readonly [TSL_NODE]: number };
  };
  const { mrt } = definePass(authoring.exports as never);
  const color = tsl.uniform(0.25);
  const normal = tsl.uniform(0.5);
  const material = new (classes.MeshStandardNodeMaterial as new () => { mrtNode: unknown })();
  material.mrtNode = mrt({ output: color, normal });
  expect(tslRuntime.set).toHaveBeenCalledWith(
    engineRef(material),
    "mrtNode.output",
    color[TSL_NODE],
  );
  expect(tslRuntime.set).toHaveBeenCalledWith(
    engineRef(material),
    "mrtNode.normal",
    normal[TSL_NODE],
  );
});

it("writes only a material's custom MRT slots, since the scene pass draws the reserved targets", () => {
  let serial = 0;
  const tslRuntime: ITslRuntime = {
    call: vi.fn(() => ++serial),
    release: vi.fn(),
    set: vi.fn(),
    setUniform: vi.fn(),
    effectParameter: vi.fn(() => 0),
    setPost: vi.fn(),
    compute: vi.fn(),
    readStorage: vi.fn(),
    deleteStorage: vi.fn(),
  };
  const runtime = sceneRuntime(new Map(), new Set());
  const { classes } = defineBrowserClasses(registry, { ...runtime, tsl: tslRuntime }, catalog);
  const authoring = defineTsl(tslRuntime);
  const tsl = authoring.exports as unknown as {
    uniform(value: number): { readonly [TSL_NODE]: number };
  };
  const { mrt, output, normalView } = definePass(authoring.exports as never);
  const value = tsl.uniform(0.5);
  const material = new (classes.MeshStandardNodeMaterial as new () => { mrtNode: unknown })();
  material.mrtNode = mrt({ output, normal: normalView, diagnostic: value });
  expect(tslRuntime.set).toHaveBeenCalledWith(
    engineRef(material),
    "mrtNode.diagnostic",
    value[TSL_NODE],
  );
  for (const reserved of ["mrtNode.output", "mrtNode.normal"])
    expect(tslRuntime.set).not.toHaveBeenCalledWith(
      engineRef(material),
      reserved,
      expect.anything(),
    );
  material.mrtNode = null;
  expect(tslRuntime.set).toHaveBeenCalledWith(engineRef(material), "mrtNode.diagnostic", 0);
  expect(tslRuntime.set).not.toHaveBeenCalledWith(engineRef(material), "mrtNode.output", 0);
  expect(tslRuntime.set).not.toHaveBeenCalledWith(engineRef(material), "mrtNode.normal", 0);
});
