import { BufferGeometry, DirectionalLight, Mesh, Scene } from "three";
import { describe, expect, it, vi } from "vitest";
import {
  type IBrowserRuntime,
  type IEngineRef,
  type IRegistryClass,
  defineBrowserClasses,
} from "../src/browser-backend.js";
import { bindUpstreamExports } from "../src/browser-entry.js";

import {
  ShadowBaseNode,
  detachVirtualShadow,
  reportVirtualShadowFrame,
  shadowFilterOptions,
  syncVirtualShadowLods,
  virtualShadowOptions,
} from "../src/shadow-node.js";

vi.mock("three/webgpu", async (original) => ({
  ...(await original<typeof import("three/webgpu")>()),
  ShadowBaseNode: (await import("../src/shadow-node.js")).ShadowBaseNode,
}));

describe("native virtual shadow binding", () => {
  it("binds the base used by core's subclass and translates resolved guards once", () => {
    const bound = bindUpstreamExports(["ShadowBaseNode"], { entries: [] }, { ShadowBaseNode });
    expect(bound.ShadowBaseNode).toBe(ShadowBaseNode);
    class VirtualShadowNode extends ShadowBaseNode {
      static override get type() {
        return "VirtualShadowNode";
      }
      options = {
        clipExtents: [8, 24],
        mapSize: 256,
        selectionGuard: [0.775, 0.65],
        refreshStep: [0.125, 0.25],
        lightDistance: 20,
        depthRange: 40,
      };
    }
    const light = { shadow: {} };
    const node = new VirtualShadowNode(light);
    expect(node.light).toBe(light);
    expect(node.updateBeforeType).toBe("render");
    expect(virtualShadowOptions(node)).toMatchObject({
      clipExtents: [8, 24],
      selectionGuard: [0.9, 0.9],
      refreshStep: [0.125, 0.25],
    });
    node.dispose();
    expect(() => virtualShadowOptions(node)).toThrow("TN_NATIVE_SHADOW_NODE_DISPOSED");
  });
  it("refuses unknown shadow subclasses instead of substituting a built-in map", () => {
    expect(() => virtualShadowOptions(new ShadowBaseNode({}))).toThrow(
      "TN_NATIVE_SHADOW_NODE_UNSUPPORTED",
    );
  });
});

it("constructs core's automatic-depth node and installs through the facade setter", async () => {
  // Runtime import keeps core typed by its own upstream declarations, not this facade's narrower catalog.
  const source = "../../core/src/render/virtual-shadow.ts";
  const { VirtualShadowNode: CoreVirtualShadowNode } = await import(source);
  const writes: unknown[] = [];
  const runtime = {
    typeId: () => 1,
    set: (...args: unknown[]) => {
      writes.push(args);
    },
    setCallback: () => {},
    release: () => {},
  } as unknown as IBrowserRuntime;
  const { wrap } = defineBrowserClasses(
    {
      classes: {
        DirectionalLightShadow: {
          constructor: false,
          methods: [],
          getters: [],
          setters: ["shadowNode", "filterNode"],
          members: [],
          callbacks: [],
        },
      },
    },
    runtime,
  );
  const shadow = wrap({ key: "sun-shadow", type: 1 }) as {
    shadowNode: unknown;
    filterNode: unknown;
  };
  const sun = new DirectionalLight();
  const node = new CoreVirtualShadowNode(sun, {
    clipExtents: [8, 24],
    marker: false,
  });
  shadow.shadowNode = node;
  expect(shadow.shadowNode).toBe(node);
  const installedWrites = writes.length;
  shadow.shadowNode = node;
  expect(writes).toHaveLength(installedWrites);
  // Core normalizes the authored extents into its own ladder (a 2x step inserts a level between 8
  // and 24), and the facade forwards that ladder unchanged, so the assertion reads it from the node.
  expect(writes).toContainEqual([
    expect.any(Object),
    "shadowNode",
    expect.objectContaining({
      autoDepth: true,
      adaptiveRefresh: true,
      followViewFocus: true,
      clipExtents: node.options.clipExtents,
    }),
  ]);
  const caster = new Mesh(new BufferGeometry());
  const scene = new Scene();
  scene.add(sun, caster);
  node.trackCaster(caster);
  expect(writes.at(-1)).toEqual([
    expect.any(Object),
    "shadowNode",
    { command: "track", id: caster.id },
  ]);
  node.pinStatic(caster);
  expect(writes.at(-1)).toEqual([
    expect.any(Object),
    "shadowNode",
    { command: "pin", id: caster.id },
  ]);
  node.untrackCaster(caster);
  expect(writes.at(-1)).toEqual([
    expect.any(Object),
    "shadowNode",
    { command: "untrack", id: caster.id },
  ]);
  // The engine counts rendered levels and gives the startup gate the remaining level count.
  reportVirtualShadowFrame(2, 1);
  expect(node.stats).toMatchObject({
    frame: 1,
    held: 0,
    deferred: 2,
    rendered: 1,
    rendersTotal: 1,
  });
  expect(node.settled).toBe(false);
  reportVirtualShadowFrame(0, 2);
  expect(node.stats).toMatchObject({
    frame: 2,
    held: 0,
    deferred: 0,
    rendered: 2,
    rendersTotal: 3,
  });
  expect(node.settled).toBe(true);
  reportVirtualShadowFrame(0, 0);
  expect(node.stats).toMatchObject({ frame: 3, rendered: 0, rendersTotal: 3 });
  reportVirtualShadowFrame(-1, 1);
  expect(node.stats).toMatchObject({ frame: 3, rendered: 0, rendersTotal: 3 });
  node.invalidateAll();
  expect(writes.at(-1)).toEqual([expect.any(Object), "shadowNode", { command: "invalidateAll" }]);
  node.invalidateRegion({ min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 2, z: 1 } });
  expect(writes.at(-1)).toEqual([
    expect.any(Object),
    "shadowNode",
    { command: "invalidateRegion", bounds: [-1, 0, -1, 1, 2, 1] },
  ]);
  const filterSource = "../../core/src/render/soft-shadow.ts";
  const { sourceAngleShadowFilter } = await import(filterSource);
  const filter = sourceAngleShadowFilter({
    sourceAngleRad: 0.01,
    blockerSamples: 8,
    filterSamples: 12,
    minPenumbraPixels: 1.5,
  });
  shadow.filterNode = filter;
  expect(shadow.filterNode).toBe(filter);
  expect(writes.at(-1)).toEqual([
    expect.any(Object),
    "filterNode",
    {
      sourceAngleRad: 0.01,
      blockerSamples: 8,
      filterSamples: 12,
      minPenumbraPixels: 1.5,
      samplesPerRay: 4,
      rayLengthScale: 1.5,
    },
  ]);
  shadow.filterNode = null;
  expect(shadow.filterNode).toBeNull();
  expect(() => {
    shadow.filterNode = () => 0;
  }).toThrow("TN_VIRTUAL_SHADOW_UNSUPPORTED: filterNode");
  shadow.shadowNode = null;
  expect(writes.at(-1)).toEqual([expect.any(Object), "shadowNode", null]);
  node.dispose();
});

it("validates branded source-angle parameters before either engine ABI sees them", () => {
  expect(shadowFilterOptions(null)).toBeNull();
  for (const options of [
    { sourceAngleRad: Number.NaN, blockerSamples: 16, filterSamples: 16 },
    { sourceAngleRad: Math.PI / 2, blockerSamples: 16, filterSamples: 16 },
    { sourceAngleRad: 0, blockerSamples: 0, filterSamples: 16 },
    { sourceAngleRad: 0, blockerSamples: 16, filterSamples: 65 },
    { sourceAngleRad: 0, blockerSamples: 1.5, filterSamples: 16 },
    { sourceAngleRad: 0, blockerSamples: 16, filterSamples: 16, minPenumbraPixels: -1 },
    { sourceAngleRad: 0, blockerSamples: 16, filterSamples: 16, minPenumbraPixels: 17 },
    { sourceAngleRad: 0, blockerSamples: 16, filterSamples: 16, minPenumbraPixels: "1" },
    { sourceAngleRad: 0, blockerSamples: 16, filterSamples: 16, samplesPerRay: 1.5 },
    { sourceAngleRad: 0, blockerSamples: 16, filterSamples: 16, samplesPerRay: 65 },
    { sourceAngleRad: 0, blockerSamples: 16, filterSamples: 16, rayLengthScale: 0 },
  ]) {
    const callback = Object.assign(() => {}, {
      [Symbol.for("threenative.sourceAngleShadowFilter")]: options,
    });
    expect(() => shadowFilterOptions(callback)).toThrow("TN_VIRTUAL_SHADOW_INVALID");
  }
});

it("passes a sun's pixel floor to the engine only when the filter names one", () => {
  const tag = Symbol.for("threenative.sourceAngleShadowFilter");
  const sun = (options: object) => Object.assign(() => {}, { [tag]: options });
  expect(
    shadowFilterOptions(
      sun({ sourceAngleRad: 0.01, blockerSamples: 8, filterSamples: 12, minPenumbraPixels: 2 }),
    ),
  ).toEqual({ sourceAngleRad: 0.01, blockerSamples: 8, filterSamples: 12, minPenumbraPixels: 2 });
  expect(
    shadowFilterOptions(sun({ sourceAngleRad: 0.01, blockerSamples: 8, filterSamples: 12 })),
  ).toEqual({ sourceAngleRad: 0.01, blockerSamples: 8, filterSamples: 12 });
});

it("passes a lamp's source-radius filter and refuses a bad radius", () => {
  const tag = Symbol.for("threenative.sourceRadiusShadowFilter");
  const lamp = (options: object) => Object.assign(() => {}, { [tag]: options });
  expect(
    shadowFilterOptions(
      lamp({ sourceRadius: 0.05, blockerSamples: 16, filterSamples: 8, penumbraScale: 0.6 }),
    ),
  ).toEqual({
    sourceRadius: 0.05,
    blockerSamples: 16,
    filterSamples: 8,
    penumbraScale: 0.6,
  });
  for (const sourceRadius of [-0.1, Number.NaN, Number.POSITIVE_INFINITY])
    expect(() =>
      shadowFilterOptions(
        lamp({ sourceRadius, blockerSamples: 16, filterSamples: 16, penumbraScale: 1 }),
      ),
    ).toThrow("TN_VIRTUAL_SHADOW_INVALID: source-radius filter");
  // The share of the geometric penumbra is required and bounded; a missing one is not guessed.
  for (const penumbraScale of [undefined, 0, -1, Number.NaN, 4.5])
    expect(() =>
      shadowFilterOptions(
        lamp({ sourceRadius: 0.05, blockerSamples: 16, filterSamples: 16, penumbraScale }),
      ),
    ).toThrow("TN_VIRTUAL_SHADOW_INVALID: source-radius filter");
  expect(() => shadowFilterOptions(() => {})).toThrow("TN_VIRTUAL_SHADOW_UNSUPPORTED");
});

it("walks the light root only when the hierarchy or a registered chain moved", () => {
  class VirtualShadowNode extends ShadowBaseNode {
    static override get type() {
      return "VirtualShadowNode";
    }
    options = { selectionGuard: [0.775], refreshStep: [0.125] };
  }
  const chainsKey = Symbol.for("threenative.discreteLodChains");
  const versionKey = Symbol.for("threenative.discreteLodChainsVersion");
  const host = globalThis as Record<symbol, unknown>;
  const previousChains = host[chainsKey];
  const previousVersion = host[versionKey];
  const assignmentsKey = Symbol.for("threenative.geometryAssignments");
  const previousAssignments = host[assignmentsKey];
  const geometry = {};
  const coarse = {};
  const chain = { levels: [geometry, coarse], errors: [0, 0.25] };
  const finer = {};
  const nextChain = { levels: [geometry, finer], errors: [0, 0.5] };
  host[chainsKey] = new WeakMap([[geometry, { chain }]]);
  // Core bumps the version with every registration (`bumpChains`), so a registered chain always has one.
  host[versionKey] = ((previousVersion as number | undefined) ?? 0) + 1;
  let revision = 12;
  const casters = [{ id: 7, geometry }];
  const root = {
    id: 1,
    parent: undefined as object | undefined,
    get __hierarchyRevision(): number {
      return revision;
    },
    traverse: vi.fn((callback: (child: { id: number; geometry?: object }) => void) => {
      for (const child of casters) callback(child);
    }),
  };
  const node = new VirtualShadowNode(root);
  const dispatch = vi.fn();
  virtualShadowOptions(node, dispatch);
  try {
    // (a) the first call has nothing to compare against, so it walks and dispatches the chain.
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenLastCalledWith({
      command: "lod",
      id: 7,
      geometries: [coarse],
      errors: [0.25],
    });
    // (b) neither number moved: the walk is skipped and nothing is re-sent.
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
    // (c) the hierarchy moved: exactly one walk, and the same answer is not re-sent.
    revision += 1;
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenCalledTimes(1);
    // (d) a chain registered on a geometry already in the scene: one walk, and the new rung reaches native.
    host[chainsKey] = new WeakMap([[geometry, { chain: nextChain }]]);
    host[versionKey] = ((host[versionKey] as number | undefined) ?? 0) + 1;
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(3);
    expect(dispatch).toHaveBeenLastCalledWith({
      command: "lod",
      id: 7,
      geometries: [finer],
      errors: [0.5],
    });
    // (f) a mesh's geometry swapped with no hierarchy change: the facade's geometry setter bumps its
    // counter, and the walk drops the chain the caster no longer draws.
    casters[0] = { id: 7, geometry: {} };
    host[assignmentsKey] = ((host[assignmentsKey] as number | undefined) ?? 0) + 1;
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(4);
    expect(dispatch).toHaveBeenLastCalledWith({ command: "unlod", id: 7 });
    const walk = vi.fn(() => [{ id: 7, geometry }]);
    Object.assign(root, { __walk: walk });
    revision += 1;
    syncVirtualShadowLods();
    expect(walk).toHaveBeenCalledWith(false, false, true);
    expect(root.traverse).toHaveBeenCalledTimes(4);
    expect(dispatch).toHaveBeenLastCalledWith({
      command: "lod",
      id: 7,
      geometries: [finer],
      errors: [0.5],
    });
  } finally {
    node.dispose();
    host[chainsKey] = previousChains;
    host[versionKey] = previousVersion;
    host[assignmentsKey] = previousAssignments;
  }
  // (e) a backend with no hierarchy counter (JSDOM, another engine) never skips the walk.
  const plainRoot = { id: 3, parent: undefined as object | undefined, traverse: vi.fn() };
  const fallbackNode = new VirtualShadowNode(plainRoot);
  host[versionKey] = ((previousVersion as number | undefined) ?? 0) + 1;
  try {
    virtualShadowOptions(fallbackNode, vi.fn());
    syncVirtualShadowLods();
    syncVirtualShadowLods();
    expect(plainRoot.traverse).toHaveBeenCalledTimes(2);
  } finally {
    fallbackNode.dispose();
    host[versionKey] = previousVersion;
  }
});

it("bumps the geometry counter only for a swap the shadow walk must see", () => {
  // Core's `ModelLod` swaps a mesh between rungs of one registered chain as the camera orbits. The
  // walk the facade's geometry counter forces already registered that chain for the mesh, so a
  // same-chain rung swap must not re-walk a 10,000-node light root. Anything else must.
  class VirtualShadowNode extends ShadowBaseNode {
    static override get type() {
      return "VirtualShadowNode";
    }
    options = { selectionGuard: [0.775], refreshStep: [0.125] };
  }
  const assignmentsKey = Symbol.for("threenative.geometryAssignments");
  const chainsKey = Symbol.for("threenative.discreteLodChains");
  const versionKey = Symbol.for("threenative.discreteLodChainsVersion");
  const host = globalThis as Record<symbol, unknown>;
  const previous = {
    chains: host[chainsKey],
    version: host[versionKey],
    assignments: host[assignmentsKey],
  };
  // A scene-graph engine over refs: a mesh holds the ref of the geometry it draws, as the engine does.
  const types = new Map([
    ["Mesh", 1],
    ["BufferGeometry", 2],
  ]);
  const ids = new Map<string, number>();
  const heldGeometry = new Map<string, IEngineRef>();
  let built = 0;
  const runtime = {
    typeId: (name: string) => types.get(name) ?? 0,
    construct: (name: string) => {
      built += 1;
      const ref = { key: `${name}:${built}`, type: types.get(name) ?? 0 };
      ids.set(ref.key, built);
      return ref;
    },
    get: (self: IEngineRef, property: string) => {
      if (property === "id") return ids.get(self.key) ?? 0;
      if (property === "geometry") return heldGeometry.get(self.key) ?? null;
      return null;
    },
    set: (self: IEngineRef, property: string, value: unknown) => {
      if (property !== "geometry") return;
      if (value === null || typeof value !== "object") heldGeometry.delete(self.key);
      else heldGeometry.set(self.key, value as IEngineRef);
    },
    invoke: () => null,
    setCallback: () => {},
    release: () => {},
  } as unknown as IBrowserRuntime;
  const plain: IRegistryClass = {
    constructor: true,
    methods: [],
    getters: [],
    setters: [],
    members: [],
    callbacks: [],
  };
  const { classes } = defineBrowserClasses(
    {
      classes: {
        Mesh: { ...plain, methods: ["copy"], getters: ["id", "geometry"], setters: ["geometry"] },
        BufferGeometry: plain,
      },
    },
    runtime,
  );
  const NewMesh = classes.Mesh as new () => {
    geometry: object;
    id: number;
    copy(from: object): void;
  };
  const NewGeometry = classes.BufferGeometry as new () => object;
  const mesh = new NewMesh();
  const source = new NewMesh();
  const geometry = () => new NewGeometry();
  const geo0 = geometry();
  const geo1 = geometry();
  const otherRung = geometry();
  const otherCoarse = geometry();
  // A rung swap inside one chain leaves the shadow's registration alone; another chain, or a geometry
  // no chain holds, does not.
  const chainA = { levels: [geo0, geo1], errors: [0, 0.25] };
  const chainB = { levels: [otherRung, otherCoarse], errors: [0, 0.5] };
  host[chainsKey] = new WeakMap([
    [geo0, { chain: chainA }],
    [geo1, { chain: chainA }],
    [otherRung, { chain: chainB }],
    [otherCoarse, { chain: chainB }],
  ]);
  host[versionKey] = ((previous.version as number | undefined) ?? 0) + 1;
  host[assignmentsKey] = 0;
  // The caster draws rung 0, and no read has mirrored it yet: only the write below knows it.
  mesh.geometry = geo0;
  const root = {
    id: 1,
    parent: undefined as object | undefined,
    __hierarchyRevision: 3,
    traverse: vi.fn((callback: (child: object) => void) => callback(mesh)),
  };
  const node = new VirtualShadowNode(root);
  const dispatch = vi.fn();
  virtualShadowOptions(node, dispatch);
  const assignments = () => host[assignmentsKey] as number;
  try {
    // (a) the first walk registers chain A for the caster, and its `geometry` read fills the mirror.
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      command: "lod",
      id: mesh.id,
      geometries: [geo1],
      errors: [0.25],
    });
    // (b) a rung swap inside chain A (the mirror's answer, then the last write's): no bump, no walk.
    const beforeSwap = assignments();
    mesh.geometry = geo1;
    mesh.geometry = geo0;
    expect(assignments()).toBe(beforeSwap);
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledTimes(1);
    // (c) another chain: the counter moves, the walk re-registers the caster's new rungs.
    mesh.geometry = otherRung;
    expect(assignments()).toBe(beforeSwap + 1);
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenLastCalledWith({
      command: "lod",
      id: mesh.id,
      geometries: [otherCoarse],
      errors: [0.5],
    });
    // (d) a geometry no chain holds: nothing to compare, so the walk also drops the registration.
    mesh.geometry = geometry();
    expect(assignments()).toBe(beforeSwap + 2);
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(3);
    expect(dispatch).toHaveBeenLastCalledWith({ command: "unlod", id: mesh.id });
    // (e) back to chain A, then a copy: `copy` may replace the engine's geometry behind JS's back, so
    // the record is dropped and the next same-chain write bumps (the walk re-runs, resending nothing).
    mesh.geometry = geo0;
    expect(assignments()).toBe(beforeSwap + 3);
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(4);
    const sent = dispatch.mock.calls.length;
    const beforeCopy = assignments();
    mesh.copy(source);
    mesh.geometry = geo1;
    expect(assignments()).toBe(beforeCopy + 1);
    syncVirtualShadowLods();
    expect(root.traverse).toHaveBeenCalledTimes(5);
    expect(dispatch).toHaveBeenCalledTimes(sent);
  } finally {
    node.dispose();
    host[chainsKey] = previous.chains;
    host[versionKey] = previous.version;
    host[assignmentsKey] = previous.assignments;
  }
});

it("transfers registered LOD chain data once and clears its dispatch on disposal", () => {
  class VirtualShadowNode extends ShadowBaseNode {
    static override get type() {
      return "VirtualShadowNode";
    }
    options = { selectionGuard: [0.775], refreshStep: [0.125] };
  }
  const sun = new DirectionalLight();
  const scene = new Scene();
  const mesh = new Mesh(new BufferGeometry());
  scene.add(sun, mesh);
  const node = new VirtualShadowNode(sun);
  const dispatch = vi.fn();
  virtualShadowOptions(node, dispatch);
  const key = Symbol.for("threenative.discreteLodChains");
  const previous = (globalThis as Record<symbol, unknown>)[key];
  const coarse = new BufferGeometry();
  (globalThis as Record<symbol, unknown>)[key] = new WeakMap([
    [mesh.geometry, { chain: { levels: [mesh.geometry, coarse], errors: [0, 0.25] } }],
  ]);
  const versionKey = Symbol.for("threenative.discreteLodChainsVersion");
  const previousVersion = (globalThis as Record<symbol, unknown>)[versionKey];
  (globalThis as Record<symbol, unknown>)[versionKey] =
    ((previousVersion as number | undefined) ?? 0) + 1;
  try {
    syncVirtualShadowLods();
    syncVirtualShadowLods();
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      command: "lod",
      id: mesh.id,
      geometries: [coarse],
      errors: [0.25],
    });
    detachVirtualShadow(node);
    expect(node.lods.size).toBe(0);
    virtualShadowOptions(node, dispatch);
    syncVirtualShadowLods();
    expect(dispatch).toHaveBeenCalledTimes(2);
    node.dispose();
    expect(node.dispatch).toBeUndefined();
  } finally {
    (globalThis as Record<symbol, unknown>)[key] = previous;
    (globalThis as Record<symbol, unknown>)[versionKey] = previousVersion;
    node.dispose();
  }
});

it("never walks the scene while no LOD chain was ever registered (PRD-871)", () => {
  class VirtualShadowNode extends ShadowBaseNode {
    static override get type() {
      return "VirtualShadowNode";
    }
    options = { selectionGuard: [0.775], refreshStep: [0.125] };
  }
  const host = globalThis as Record<symbol, unknown>;
  const chainsKey = Symbol.for("threenative.discreteLodChains");
  const versionKey = Symbol.for("threenative.discreteLodChainsVersion");
  const previousChains = host[chainsKey];
  const previousVersion = host[versionKey];
  // Importing core installs the map; only a registration sets the version.
  host[chainsKey] = new WeakMap();
  delete host[versionKey];
  let revision = 0;
  const root = {
    id: 1,
    parent: undefined as object | undefined,
    get __hierarchyRevision(): number {
      return revision;
    },
    traverse: vi.fn(),
  };
  const node = new VirtualShadowNode(root);
  virtualShadowOptions(node, vi.fn());
  try {
    // The stress lab's `play` preset adds and removes objects every frame: each frame walked ~10k proxies for nothing.
    for (let frame = 0; frame < 3; frame += 1) {
      revision += 1;
      syncVirtualShadowLods();
    }
    expect(root.traverse).not.toHaveBeenCalled();
  } finally {
    node.dispose();
    host[chainsKey] = previousChains;
    host[versionKey] = previousVersion;
  }
});
