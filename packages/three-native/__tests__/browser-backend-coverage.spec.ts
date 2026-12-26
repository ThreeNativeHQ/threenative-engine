/**
 * PRD-532: the browser-JS back end covers every catalog entry marked supported, and nothing else.
 *
 * The back end builds its classes from the registry snapshot, and `catalog-registry.spec.ts` proves
 * that snapshot equals the catalog's supported set; this spec proves the classes the back end
 * defines carry exactly that surface. The surface runtime refuses every call; the attribute-sync
 * block below builds its own engine, and `native_engine_wasm_browser_backend` drives the same
 * classes over the Wasm ABI.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withTextureSources } from "../src/browser-entry.js";

import { LightShadow } from "three";
import { describe, expect, it } from "vitest";

import {
  type EngineValue,
  type IBrowserRuntime,
  type IEngineRef,
  type IRegistryDump,
  LANGUAGE_MEMBERS,
  defineBrowserClasses,
  engineRef,
} from "../src/browser-backend.js";
import { type ICatalogClassEntry, loadCatalog } from "../src/catalog.js";

// Resolved from this module, so the spec passes from the repository root or `packages/three-native`.
const REPO = fileURLToPath(new URL("../../../", import.meta.url));
/** The ten math classes the browser back end runs as three's own JS (PRD-742). */
const VALUE_CLASSES = new Set([
  "Vector2",
  "Vector3",
  "Vector4",
  "Quaternion",
  "Euler",
  "Matrix3",
  "Matrix4",
  "Color",
  "Box3",
  "Sphere",
]);
const registry = JSON.parse(
  readFileSync(path.join(REPO, "packages", "three-native", "api", "native-registry.json"), "utf8"),
) as IRegistryDump;

function surfaceOnly(): IBrowserRuntime {
  const types = new Map<string, number>();
  const refuse = (): never => {
    throw new Error("surface-only runtime");
  };
  return {
    typeId: (name) => types.get(name) ?? types.set(name, types.size + 1).get(name) ?? 0,
    construct: refuse,
    invoke: refuse,
    get: refuse,
    set: refuse,
    release: () => undefined,
    setCallback: refuse,
  };
}

describe("the browser-JS back end", () => {
  const runtime = surfaceOnly();
  const { classes, wrap } = defineBrowserClasses(registry, runtime);

  it("defines exactly the catalog's supported classes", () => {
    const supported = loadCatalog(REPO)
      .entries.filter((entry): entry is ICatalogClassEntry => entry.kind === "class")
      .filter((entry) => entry.status.kind === "supported")
      .map((entry) => entry.name);
    expect(Object.keys(classes).sort()).toEqual(supported.sort());
  });

  it("passes omitted spot-light values and nullable maps through without coercion", () => {
    const args: (readonly EngineValue[])[] = [];
    const writes: [string, EngineValue][] = [];
    const engine: IBrowserRuntime = {
      ...surfaceOnly(),
      construct(name, values) {
        args.push(values);
        return { key: name, type: engine.typeId(name) };
      },
      set(_ref, name, value) {
        writes.push([name, value]);
      },
    };
    const { classes } = defineBrowserClasses(registry, engine);
    for (const name of ["SpotLight", "IESSpotLight", "ProjectorLight"]) {
      const Light = classes[name] as new (...args: unknown[]) => Record<string, unknown>;
      const light = new Light(undefined, 2, undefined, 0.4, undefined, 0);
      expect(args.at(-1)).toStrictEqual([undefined, 2, undefined, 0.4, undefined, 0]);
      const fields = ["map"];
      if (name === "IESSpotLight") fields.push("iesMap");
      if (name === "ProjectorLight") fields.push("aspect");
      for (const field of fields) {
        light[field] = undefined;
        light[field] = null;
        expect(writes.slice(-2)).toStrictEqual([
          [field, undefined],
          [field, null],
        ]);
      }
    }
  });

  it("gives each class exactly its registry members", () => {
    for (const [name, binding] of Object.entries(registry.classes)) {
      const prototype = classes[name]?.prototype as object;
      // A math value class (`Vector3`) keeps its engine accessors on the side its engine objects use.
      const engineSide = Object.getPrototypeOf(
        wrap({ key: `${name}:surface`, type: runtime.typeId(name) }),
      ) as object;
      const sides = engineSide === prototype ? [prototype] : [prototype, engineSide];
      const exposed = sides
        .flatMap((side) => Object.getOwnPropertyNames(side))
        .filter((key) => key !== "constructor");
      // PRD-540: scene-graph classes also carry the JavaScript-side members (browser-surface.spec.ts).
      // LightShadow has dispose() but carries no userData in pinned three.
      if (name === "LightShadow")
        expect("userData" in Reflect.construct(LightShadow, [])).toBe(false);
      const language: readonly string[] = binding.members.includes("parent")
        ? LANGUAGE_MEMBERS
        : (name !== "LightShadow" && binding.methods.includes("dispose")) ||
            name === "AnimationClip"
          ? ["userData"]
          : [];
      const expected = new Set([
        ...binding.methods,
        ...binding.getters.filter((key) => !key.includes(".")),
        ...binding.members.filter((key) => !key.includes(".")),
        ...binding.callbacks,
        ...language,
        // Standalone dispatchers have no native event types. All four callback methods are required.
        ...(name === "EventDispatcher"
          ? ["addEventListener", "removeEventListener", "hasEventListener", "dispatchEvent"]
          : []),
        // A write-only setter (`needsUpdate`) is a property of its own, or the write never lands.
        ...binding.setters.filter((key) => !key.includes(".")),
        // A dotted setter whose head is no member or getter (`morphAttributes.position`) exposes its
        // head as a holder object, as the V8 adapter does.
        ...binding.setters
          .filter((key) => key.includes("."))
          .map((key) => key.slice(0, key.indexOf(".")))
          .filter((head) => !binding.members.includes(head) && !binding.getters.includes(head)),
        // A getter-only head whose paths are all one level deep (`drawRange.count`) is a holder as well.
        ...binding.getters
          .filter(
            (key) =>
              key.indexOf(".") === key.lastIndexOf(".") &&
              key.includes(".") &&
              ![...binding.getters, ...binding.members].some(
                (other) =>
                  other.startsWith(`${key.slice(0, key.indexOf("."))}.`) &&
                  other.split(".").length > 2,
              ),
          )
          .map((key) => key.slice(0, key.indexOf(".")))
          .filter((head) => !binding.members.includes(head) && !binding.getters.includes(head)),
      ]);
      // PRD-742: a math value class is three's own module, so it carries three's full method set;
      // the registry surface must be present, and its own extra methods are three's.
      const valueClass = VALUE_CLASSES.has(name);
      if (valueClass) {
        expect(exposed, name).toEqual(expect.arrayContaining([...expected]));
        continue;
      }
      expect(exposed.sort(), name).toEqual([...expected].sort());
      for (const key of exposed) {
        const descriptor = sides
          .map((side) => Object.getOwnPropertyDescriptor(side, key))
          .find((found) => found !== undefined);
        if (
          descriptor?.get === undefined ||
          binding.callbacks.includes(key) ||
          language.includes(key)
        )
          continue;
        // A list getter with indexed setters (`morphTargetInfluences.0`) is a live array, assignable whole.
        const liveArray = binding.setters.some((path) =>
          new RegExp(`^${key}\\.\\d+$`, "u").test(path),
        );
        expect(descriptor.set !== undefined, `${name}.${key} settable`).toBe(
          binding.setters.includes(key) || liveArray,
        );
      }
    }
  });

  it("pushes an object's own hits from raycast, without recursing (core's picking calls it)", () => {
    const seen: unknown[][] = [];
    const raycaster = {
      intersectObject: (...args: unknown[]) => {
        seen.push(args);
        return [{ distance: 1 }, { distance: 2 }];
      },
    };
    const into: unknown[] = [{ distance: 0 }];
    const group = {};
    (classes.Group?.prototype as { raycast(r: unknown, into: unknown[]): void }).raycast.call(
      group,
      raycaster,
      into,
    );
    expect(into).toHaveLength(3);
    expect(seen).toEqual([[group, false]]);
  });

  it("makes each registry callback a settable accessor", () => {
    for (const [name, binding] of Object.entries(registry.classes)) {
      for (const callback of binding.callbacks) {
        const descriptor = Object.getOwnPropertyDescriptor(
          classes[name]?.prototype as object,
          callback,
        );
        expect(
          descriptor?.get !== undefined && descriptor.set !== undefined,
          `${name}.${callback}`,
        ).toBe(true);
      }
    }
  });

  it("writes geometry bounds and clears them through the native bridge while keeping id read-only", () => {
    const writes: unknown[][] = [];
    const runtime: IBrowserRuntime = {
      ...surfaceOnly(),
      construct: (name) => ({ key: name, type: runtime.typeId(name) }),
      set: (self, property, value) => void writes.push([self.key, property, value]),
    };
    const { classes: bound } = defineBrowserClasses(registry, runtime);
    const Geometry = bound.BufferGeometry as new () => Record<string, unknown>;
    const Sphere = bound.Sphere as new () => object;
    const Box3 = bound.Box3 as new () => object;
    const geometry = new Geometry();
    geometry.boundingSphere = new Sphere();
    geometry.boundingBox = new Box3();
    geometry.boundingSphere = null;
    geometry.boundingBox = null;
    expect(writes).toEqual([
      ["BufferGeometry", "boundingSphere", { key: "Sphere", type: runtime.typeId("Sphere") }],
      ["BufferGeometry", "boundingBox", { key: "Box3", type: runtime.typeId("Box3") }],
      ["BufferGeometry", "boundingSphere", null],
      ["BufferGeometry", "boundingBox", null],
    ]);
    expect(Reflect.set(geometry, "id", 42)).toBe(false);
    expect(Object.hasOwn(geometry, "boundingSphere")).toBe(false);
    expect(Object.hasOwn(geometry, "boundingBox")).toBe(false);
  });

  it("keeps a list getter live when the engine also takes the whole array", () => {
    // The registry holds both `morphTargetInfluences` (whole array) and its indexed setters, and
    // three hands the game a plain array: an index write has to reach the engine too.
    const writes: unknown[][] = [];
    const runtime: IBrowserRuntime = {
      ...surfaceOnly(),
      construct: (name) => ({ key: name, type: runtime.typeId(name) }),
      get: (_self, property) => (property === "morphTargetInfluences" ? [0.25, 0.5] : 0),
      set: (_self, property, value) => void writes.push([property, value]),
    };
    const { classes: bound } = defineBrowserClasses(registry, runtime);
    const Mesh = bound.Mesh as new () => { morphTargetInfluences: number[] };
    const mesh = new Mesh();
    mesh.morphTargetInfluences[0] = 0.75;
    mesh.morphTargetInfluences = [1, 0];
    expect(writes).toEqual([
      ["morphTargetInfluences.0", 0.75],
      ["morphTargetInfluences", [1, 0]],
    ]);
  });

  it.each(["Fog", "FogExp2"])(
    "caches %s color aliases while preserving live channels and read-only ownership",
    (name) => {
      let next = 0;
      const values = new Map<string, number>();
      const reads = new Map<string, number>();
      const runtime: IBrowserRuntime = {
        ...surfaceOnly(),
        construct: (type) => ({ key: `${type}:${++next}`, type: runtime.typeId(type) }),
        get: (self, property) => {
          if (property === "color") {
            reads.set(self.key, (reads.get(self.key) ?? 0) + 1);
            return { key: `${self.key}:color`, type: runtime.typeId("Color") };
          }
          return values.get(`${self.key}:${property}`) ?? 0;
        },
        set: (self, property, value) => {
          if (typeof value !== "number") throw new Error("expected numeric color channel");
          values.set(`${self.key}:${property}`, value);
        },
      };
      const { classes: bound } = defineBrowserClasses(registry, runtime);
      const Fog = bound[name] as new () => { readonly color: { r: number; g: number; b: number } };
      const first = new Fog();
      const second = new Fog();
      const color = first.color;
      expect(first.color).toBe(color);
      expect(first.color).toBe(color);
      expect(second.color).not.toBe(color);
      color.r = 0.25;
      expect(first.color.r).toBe(0.25);
      const firstRef = engineRef(first);
      if (firstRef === undefined) throw new Error("missing native Fog reference");
      values.set(`${firstRef.key}:color:g`, 0.75);
      expect(first.color.g).toBe(0.75);
      expect(second.color.g).toBe(0);
      expect(Reflect.set(first, "color", second.color)).toBe(false);
      expect(() => Object.assign(first, { color: second.color })).toThrow(TypeError);
      expect(first.color).toBe(color);
      expect(reads.get(firstRef.key)).toBe(1);
    },
  );

  it("keeps mixer stats and nested counts stable while reading live snapshots", () => {
    let total = 1;
    const runtime: IBrowserRuntime = {
      ...surfaceOnly(),
      construct: (name) => ({ key: name, type: runtime.typeId(name) }),
      get: (_self, property) => {
        if (property !== "stats") throw new Error(`unexpected getter ${property}`);
        return {
          actions: { total, inUse: 1 },
          bindings: { total: 1, inUse: 1 },
          controlInterpolants: { total: 0, inUse: 0 },
        };
      },
    };
    const { classes: bound } = defineBrowserClasses(registry, runtime);
    const mixer = new (bound.AnimationMixer as new (...args: unknown[]) => object)({});
    const first = (mixer as { stats: object }).stats;
    const actions = (first as { actions: object }).actions;
    total = 2;
    expect((mixer as { stats: object }).stats).toBe(first);
    expect((first as { actions: object }).actions).toBe(actions);
    expect((actions as { total: number }).total).toBe(2);
    expect(Object.keys(actions)).toEqual(["total", "inUse"]);
    expect(Object.getOwnPropertyDescriptor(actions, "total")?.configurable).toBe(true);
    expect(JSON.stringify(first)).toContain('"total":2');
  });

  it("keeps texture range records live and exposes a missed engine mutation", () => {
    type Range = { count: number; start: number };
    const entries: Range[] = [];
    const calls: string[] = [];
    let generation = 0;
    let ignore = false;
    const runtime: IBrowserRuntime = {
      ...surfaceOnly(),
      construct: (name) => ({ key: name, type: runtime.typeId(name) }),
      get: (_self, property) => {
        if (property === "__tnRangeGeneration") return generation;
        expect(property).toBe("updateRanges");
        return JSON.stringify(entries);
      },
      invoke: (_self, method, args) => {
        calls.push(method);
        if (ignore) return undefined;
        if (method === "addUpdateRange")
          entries.push({ count: Number(args[1]), start: Number(args[0]) });
        else if (method === "clearUpdateRanges") {
          generation++;
          entries.length = 0;
        } else throw new Error(method);
        return undefined;
      },
      set: (_self, property) => {
        expect(property).toBe("needsUpdate");
      },
    };
    const { classes } = defineBrowserClasses(registry, runtime);
    const textures = Object.keys(classes).filter((key) => key.endsWith("Texture"));
    expect(textures).toContain("Texture");
    for (const name of textures) {
      const Texture = classes[name] as new () => {
        updateRanges: Range[];
        addUpdateRange(start: number, count: number): void;
        clearUpdateRanges(): void;
        needsUpdate: boolean;
      };
      const texture = new Texture();
      const ranges = texture.updateRanges;
      expect(ranges).toEqual([]);
      expect(texture.addUpdateRange(5, 2)).toBeUndefined();
      const first = ranges[0] as Range;
      first.count = 9;
      texture.addUpdateRange(3, 7);
      expect(texture.updateRanges).toBe(ranges);
      expect(ranges[0]).toBe(first);
      expect(ranges[1]).toEqual({ start: 3, count: 7 });
      expect(calls.splice(0)).toEqual(["addUpdateRange", "addUpdateRange"]);
      const pushed = { start: 0, count: 2 };
      ranges.push(pushed);
      expect(ranges[2]).toBe(pushed);
      expect(ranges[0]).toBe(first);
      texture.needsUpdate = true;
      expect(entries[0]?.count).toBe(9);
      first.count = 11;
      texture.addUpdateRange(7, 1);
      texture.needsUpdate = true;
      expect(entries[0]?.count).toBe(11);
      expect(entries[3]).toEqual({ start: 7, count: 1 });
      expect(texture.clearUpdateRanges()).toBeUndefined();
      texture.addUpdateRange(5, 11);
      expect(ranges[0]).not.toBe(first);
      // A renderer upload consumed the old records and an identical range was added.
      const detached = ranges[0];
      generation++;
      expect(ranges[0]).not.toBe(detached);
      ignore = true;
      texture.addUpdateRange(6, 4);
      expect(ranges).toHaveLength(1);
      texture.clearUpdateRanges();
      expect(ranges).toEqual([{ start: 5, count: 11 }]);
      ignore = false;
      texture.clearUpdateRanges();
      expect(ranges).toEqual([]);
      calls.length = 0;
    }
  });

  it("sends a write-only setter to the engine instead of keeping a JS property", () => {
    const writes: unknown[][] = [];
    const runtime: IBrowserRuntime = {
      ...surfaceOnly(),
      construct: (name) => ({ key: name, type: 1 }),
      set: (self, property, value) => {
        writes.push([self.key, property, value]);
      },
    };
    const { classes: recorded } = defineBrowserClasses(registry, runtime);
    const DataTexture = recorded.DataTexture as new () => { needsUpdate: boolean };
    const texture = new DataTexture();
    texture.needsUpdate = true;
    expect(writes).toEqual([["DataTexture", "needsUpdate", true]]);
    expect(Object.hasOwn(texture, "needsUpdate")).toBe(false);
  });

  it("hands a numeric typed array to construct unchanged when the runtime accepts typed arrays", () => {
    const seen: (readonly EngineValue[])[] = [];
    const writes: [string, EngineValue][] = [];
    const runtime: IBrowserRuntime = {
      ...surfaceOnly(),
      typedArrays: true,
      set: (_ref, name, value) => {
        writes.push([name, value]);
      },
      construct: (name, args) => {
        seen.push(args);
        return { key: name, type: runtime.typeId(name) };
      },
    };
    const { classes: bound } = defineBrowserClasses(registry, runtime);
    const Attribute = bound.BufferAttribute as new (
      array: Float32Array,
      itemSize: number,
    ) => object;
    const backing = new Float32Array([0, 1, 2, 3, 4, 0]);
    const view = backing.subarray(1, 5);
    void new Attribute(view, 2);
    const handed = seen[0]?.[0];
    expect(handed).toBe(view);
    expect(Array.isArray(handed)).toBe(false);
    expect((handed as Float32Array).byteOffset).toBe(backing.BYTES_PER_ELEMENT);
    expect((handed as Float32Array).length).toBe(4);
    const textures = withTextureSources(bound, runtime);
    const DataTexture = textures.DataTexture as new (
      ...args: unknown[]
    ) => { needsUpdate: boolean };
    const texture = new DataTexture(view, 1, 1, 1023, 1015);
    texture.needsUpdate = true;
    expect(writes.find(([name]) => name === "image.data")?.[1]).toBe(view);
  });

  it("hands an image's Uint8ClampedArray pixels to construct unchanged, not as a boxed number list", () => {
    const seen: (readonly EngineValue[])[] = [];
    const runtime: IBrowserRuntime = {
      ...surfaceOnly(),
      typedArrays: true,
      set: () => undefined,
      construct: (name, args) => {
        seen.push(args);
        return { key: name, type: runtime.typeId(name) };
      },
    };
    const { classes: bound } = defineBrowserClasses(registry, runtime);
    const textures = withTextureSources(bound, runtime);
    const Texture = textures.Texture as new (image: unknown) => object;
    // What `getImageData` returns for a sky: 33 MB of clamped bytes that boxed into a list cost ~1.4 s.
    const data = new Uint8ClampedArray(4 * 4 * 4);
    void new Texture({ data, width: 4, height: 4 });
    const handed = seen.find((args) => args.length === 3)?.[0];
    expect(handed).toBe(data);
    expect(Array.isArray(handed)).toBe(false);
  });

  it("refuses to construct a class the registry gives no constructor", () => {
    for (const [name, binding] of Object.entries(registry.classes)) {
      if (binding.constructor) continue;
      const cls = classes[name];
      expect(() => (cls === undefined ? undefined : new cls()), name).toThrow(
        /TN_BROWSER_NOT_CONSTRUCTIBLE/,
      );
    }
  });
});

type Typed =
  | Float32Array
  | Float64Array
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array;

interface IAttribute {
  array: Typed;
  needsUpdate: boolean;
  getX(index: number): number;
  getY(index: number): number;
  getZ(index: number): number;
  getComponent(index: number, component: number): number;
  setComponent(index: number, component: number, value: number): unknown;
  setX(index: number, value: number): unknown;
  setY(index: number, value: number): unknown;
  setXYZ(index: number, x: number, y: number, z: number): unknown;
  set(values: ArrayLike<number>, offset?: number): unknown;
  copyArray(values: ArrayLike<number>): unknown;
  copyAt(index: number, attribute: unknown, source: number): unknown;
  addUpdateRange(start: number, count: number): unknown;
  clearUpdateRanges(): unknown;
}

interface IGeometry {
  setAttribute(name: string, attribute: unknown): unknown;
  getAttribute(name: string): IAttribute | null;
  applyMatrix4(matrix: unknown): unknown;
  translate(x: number, y: number, z: number): unknown;
}

interface IInstancedMesh {
  instanceMatrix: IAttribute;
  instanceColor: IAttribute | null;
  setMatrixAt(index: number, matrix: unknown): unknown;
  setColorAt(index: number, color: unknown): unknown;
  computeBoundingSphere(): void;
}

// The typed array a value crossed as, by the marker `toEngine` puts on it: the mock keeps the same
// scalar type the Wasm ABI would, so a normalized integer attribute stays a Uint8Array end to end.
function typedName(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  for (const symbol of Object.getOwnPropertySymbols(value))
    if (symbol.description === "tn.typedArray") return (value as Record<symbol, string>)[symbol];
  return undefined;
}

function makeStore(name: string | undefined, values: readonly number[]): Typed {
  switch (name) {
    case "Uint8Array":
      return Uint8Array.from(values);
    case "Uint16Array":
      return Uint16Array.from(values);
    case "Uint32Array":
      return Uint32Array.from(values);
    case "Int8Array":
      return Int8Array.from(values);
    case "Int16Array":
      return Int16Array.from(values);
    case "Int32Array":
      return Int32Array.from(values);
    case "Float64Array":
      return Float64Array.from(values);
    default:
      return Float32Array.from(values);
  }
}

/**
 * PRD-617: an engine-side attribute write (`setY`, `setXYZ`, `copyAt`, a geometry transform) and a
 * direct game edit of the JS array must reflect the same logical data. three's `BufferAttribute`
 * keeps the typed array it is handed, so the Wasm facade adopts it as the JS shadow while the
 * engine's `BufferStore` stays canonical. The engine here mirrors that copy semantics: a store of
 * the handed scalar type, `attributeArray` a copy of a range, `attributeWrite` a range write, and
 * the setters and geometry transforms mutate the store. No GPU and no Wasm module.
 */
describe("BufferAttribute sync between the JS array and the engine, on the browser back end", () => {
  function engine() {
    const types = new Map<string, number>();
    const typeId = (name: string): number => {
      let id = types.get(name);
      if (id === undefined) {
        id = types.size + 1;
        types.set(name, id);
      }
      return id;
    };
    const stores = new Map<string, Typed>();
    const itemSizes = new Map<string, number>();
    const geometries = new Map<string, Map<string, IEngineRef>>();
    const matrices = new Map<string, readonly number[]>();
    const instances = new Map<string, { matrices: IEngineRef; color: IEngineRef | null }>();
    // Every whole-array write the engine received, as the bytes three's own array would hold.
    const writes: { key: string; values: number[]; offset: number }[] = [];
    // Each attribute's declared update ranges, as the engine keeps them for its next upload.
    const updateRanges = new Map<string, { start: number; count: number }[]>();
    const counts = { reads: 0, writes: 0 };
    let next = 0;
    /** An engine-side attribute: its store, its item size, and the ref the game's `array` reads. */
    const attribute = (name: string, values: Typed, itemSize: number): IEngineRef => {
      const ref: IEngineRef = { key: `${name}:0:${++next}:1`, type: typeId(name) };
      stores.set(ref.key, values);
      itemSizes.set(ref.key, itemSize);
      return ref;
    };
    const store = (self: IEngineRef): Typed => stores.get(self.key) ?? new Float32Array(0);
    const size = (self: IEngineRef): number => itemSizes.get(self.key) ?? 1;
    const at = (self: IEngineRef, index: number, component: number): number =>
      index * size(self) + component;
    const read = (self: IEngineRef, index: number, component: number): number =>
      store(self)[at(self, index, component)] as number;
    const write = (self: IEngineRef, index: number, component: number, value: number): void => {
      store(self)[at(self, index, component)] = value;
    };
    const shift = (geometry: IEngineRef, translation: readonly number[]): void => {
      const positions = geometries.get(geometry.key)?.get("position");
      if (positions === undefined) return;
      const data = store(positions);
      const stride = size(positions);
      for (let item = 0; item * stride + stride <= data.length; item++)
        for (let c = 0; c < 3 && c < stride; c++)
          data[item * stride + c] = (data[item * stride + c] as number) + (translation[c] ?? 0);
    };
    let attributeQueries = 0;
    const geometryInvoke = (self: IEngineRef, method: string, args: EngineValue[]): EngineValue => {
      const attributes = geometries.get(self.key) as Map<string, IEngineRef>;
      const name = String(args[0]);
      switch (method) {
        case "setAttribute":
          attributes.set(name, args[1] as IEngineRef);
          return null;
        case "getAttribute":
          attributeQueries++;
          return attributes.get(name) ?? null;
        case "hasAttribute":
          return attributes.has(name);
        case "deleteAttribute":
          return attributes.delete(name);
        case "translate":
          shift(self, [Number(args[0]), Number(args[1]), Number(args[2])]);
          return null;
        case "applyMatrix4":
          shift(self, (matrices.get((args[0] as IEngineRef).key) ?? []).slice(12, 15));
          return null;
        default:
          return null;
      }
    };
    const attributeInvoke = (
      self: IEngineRef,
      method: string,
      args: EngineValue[],
    ): EngineValue => {
      const index = Number(args[0]);
      switch (method) {
        case "getX":
          return read(self, index, 0);
        case "getY":
          return read(self, index, 1);
        case "getZ":
          return read(self, index, 2);
        case "getW":
          return read(self, index, 3);
        case "getComponent":
          return read(self, index, Number(args[1]));
        case "setX":
          write(self, index, 0, Number(args[1]));
          return null;
        case "setY":
          write(self, index, 1, Number(args[1]));
          return null;
        case "setZ":
          write(self, index, 2, Number(args[1]));
          return null;
        case "setW":
          write(self, index, 3, Number(args[1]));
          return null;
        case "setComponent":
          write(self, index, Number(args[1]), Number(args[2]));
          return null;
        case "setXY":
        case "setXYZ":
        case "setXYZW": {
          const lanes = method === "setXY" ? 2 : method === "setXYZ" ? 3 : 4;
          for (let c = 0; c < lanes; c++) write(self, index, c, Number(args[1 + c]));
          return null;
        }
        case "addUpdateRange":
          updateRanges.set(self.key, [
            ...(updateRanges.get(self.key) ?? []),
            { start: Number(args[0]), count: Number(args[1]) },
          ]);
          return null;
        case "clearUpdateRanges":
          updateRanges.delete(self.key);
          return null;
        case "__tnRecords": {
          const [attributes, ops, payload] = args as [IEngineRef[], number[], number[]];
          const [, slot, offset, count, from] = ops as [number, number, number, number, number];
          const target = attributes[slot] as IEngineRef;
          // Op 6 declares an upload range and carries no data.
          if (ops[0] === 6) updateRanges.set(target.key, [{ start: offset, count }]);
          else store(target).set(payload.slice(from, from + count), offset);
          return [];
        }
        case "copy":
          store(self).set(store(args[0] as IEngineRef) as never);
          updateRanges.delete(self.key);
          return null;
        case "copyArray":
        case "set":
          store(self).set(args[0] as number[], method === "set" ? Number(args[1]) : 0);
          return null;
        case "copyAt": {
          const source = args[1] as IEngineRef;
          for (let c = 0; c < size(self); c++)
            write(self, index, c, read(source, Number(args[2]), c));
          return null;
        }
        default:
          return null;
      }
    };
    /** An InstancedMesh's engine members; undefined for any other node. */
    const instanceProperty = (self: IEngineRef, property: string): EngineValue | undefined => {
      const instance = instances.get(self.key);
      if (instance === undefined) return undefined;
      if (property === "instanceColor") return instance.color;
      if (property === "count") return store(instance.matrices).length / 16;
      return property === "instanceMatrix" ? instance.matrices : undefined;
    };
    /** three's per-item write: the source's lanes into the store at `at`. */
    const copyItem = (
      target: Typed,
      at: number,
      source: ArrayLike<number>,
      lanes: number,
    ): void => {
      for (let c = 0; c < lanes; c++) target[at + c] = source[c] as number;
    };
    const instanceInvoke = (self: IEngineRef, method: string, args: EngineValue[]): EngineValue => {
      const instance = instances.get(self.key) as {
        matrices: IEngineRef;
        color: IEngineRef | null;
      };
      const index = Number(args[0]);
      const argument = args[1] as IEngineRef;
      if (method === "computeBoundingSphere") return null;
      if (method === "setColorAt") {
        // three makes the colour attribute on the first call, every colour white.
        if (instance.color === null) {
          const count = store(instance.matrices).length / 16;
          instance.color = attribute(
            "InstancedBufferAttribute",
            new Float32Array(count * 3).fill(1),
            3,
          );
        }
        copyItem(store(instance.color), index * 3, store(argument), 3);
        return null;
      }
      // three's setMatrixAt: the matrix's sixteen elements, column-major, into the item.
      copyItem(store(instance.matrices), index * 16, matrices.get(argument.key) ?? [], 16);
      return null;
    };
    const runtime: IBrowserRuntime = {
      typeId,
      construct(name, args) {
        const key = `${name}:0:${++next}:1`;
        const ref: IEngineRef = { key, type: typeId(name) };
        if (name.endsWith("Geometry")) {
          geometries.set(key, new Map());
          return ref;
        }
        if (name === "InstancedMesh") {
          const count = Number(args[2] ?? 0);
          instances.set(key, {
            matrices: attribute("InstancedBufferAttribute", new Float32Array(count * 16), 16),
            color: null,
          });
          stores.set(key, new Float32Array(0));
          itemSizes.set(key, 1);
          return ref;
        }
        if (name === "Matrix4") {
          // A JS Matrix4 that a call takes is promoted with its sixteen row-major numbers (PRD-742),
          // in the engine's column-major store: the translation is elements 12, 13 and 14.
          const order = [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15];
          matrices.set(
            key,
            order.map((i) => Number(args[i] ?? 0)),
          );
          return ref;
        }
        if (name === "Color") {
          stores.set(key, Float32Array.from(args.map(Number)));
          itemSizes.set(key, 3);
          return ref;
        }
        const handed = args[0];
        stores.set(
          key,
          makeStore(typedName(handed), Array.isArray(handed) ? (handed as number[]) : []),
        );
        itemSizes.set(key, Number(args[1]));
        return ref;
      },
      invoke(self, method, args): EngineValue {
        if (instances.has(self.key)) return instanceInvoke(self, method, args as EngineValue[]);
        return geometries.has(self.key)
          ? geometryInvoke(self, method, args as EngineValue[])
          : attributeInvoke(self, method, args as EngineValue[]);
      },
      get(self, property): EngineValue {
        const instance = instanceProperty(self, property);
        if (instance !== undefined) return instance;
        if (property === "__attributes") {
          const pairs = geometries.get(self.key) ?? new Map<string, IEngineRef>();
          return Object.fromEntries(Array.from(pairs, ([name, ref]) => [name, [ref, []]]));
        }
        if (property === "__attributeNames") {
          const attributes = geometries.get(self.key);
          return attributes === undefined ? "" : [...attributes.keys()].join("\n");
        }
        if (property === "itemSize") return itemSizes.get(self.key) ?? 0;
        if (property === "updateRanges") return JSON.stringify(updateRanges.get(self.key) ?? []);
        if (property === "count") {
          const stride = size(self);
          return stride === 0 ? 0 : store(self).length / stride;
        }
        return 0;
      },
      set() {},
      release() {},
      setCallback() {},
      // A copy of the attribute's data, or of a scalar subrange of it: the shadow is never a view.
      attributeArray: (self, offset, count) => {
        const from = offset ?? 0;
        const data = store(self);
        const copy = data.slice(from, count === undefined ? data.length : from + count) as Typed;
        counts.reads += copy.length;
        return copy;
      },
      // A range write into the store, as the engine copies a whole array or one item.
      attributeWrite: (self, array, offset = 0) => {
        store(self).set(array as never, offset);
        counts.writes += array.length;
        writes.push({ key: self.key, values: Array.from(array as ArrayLike<number>), offset });
      },
    };
    /** What a draw does to the declared ranges: the engine sends them and clears its list. */
    const upload = () => updateRanges.clear();
    return {
      runtime,
      matrices,
      instances,
      counts,
      writes,
      upload,
      queries: () => attributeQueries,
    };
  }

  function facade() {
    const { runtime, matrices, instances, counts, writes, upload, queries } = engine();
    const { classes, flush } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    return {
      classes,
      matrices,
      instances,
      counts,
      writes,
      flush,
      upload,
      queries,
    };
  }

  function attributeClass(classes: Record<string, new (...args: never[]) => object>) {
    return classes.BufferAttribute as unknown as new (
      array: Typed,
      itemSize: number,
    ) => IAttribute;
  }

  it("keeps an engine setY that a later needsUpdate would clobber", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const handed = new Float32Array([0, 0, 0, 0, 0, 0]);
    const p = new Attribute(handed, 3);
    expect(p.array).toBe(handed);
    p.setY(1, 42);
    p.needsUpdate = true;
    expect(p.getY(1)).toBe(42);
    expect(p.array[4]).toBe(42);
  });

  it("keeps an engine setXYZ that a later needsUpdate would clobber", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const p = new Attribute(new Float32Array(9), 3);
    p.setXYZ(0, 1, 2, 3);
    p.needsUpdate = true;
    expect([p.getX(0), p.getY(0), p.getZ(0)]).toEqual([1, 2, 3]);
  });

  it("sends only the declared update ranges on needsUpdate, as three's upload does", () => {
    const { classes, counts, writes, flush } = facade();
    const Attribute = attributeClass(classes);
    const a = new Attribute(new Float32Array(64), 4);
    a.needsUpdate = true; // the adopted array's first send, whole
    flush(); // drawn once: its GPU copy exists
    const sent = counts.writes;
    const array = a.array;
    array.fill(3, 16, 32);
    a.clearUpdateRanges();
    a.addUpdateRange(16, 16);
    a.needsUpdate = true;
    // Bookkeeping flushed nothing, and the send was the one declared range, not the 64 elements.
    expect(counts.writes - sent).toBe(16);
    expect(writes.at(-1)).toMatchObject({ offset: 16, values: new Array(16).fill(3) });
    expect(a.getX(4)).toBe(3);
    // No range declared: the whole array, as before.
    a.clearUpdateRanges();
    array[0] = 9;
    a.needsUpdate = true;
    expect(counts.writes - sent).toBe(16 + 64);
    expect(a.getX(0)).toBe(9);
  });

  it("sends what the engine's own list says after a record stream, a copy or a draw", () => {
    const { classes, writes, flush, upload } = facade();
    const Attribute = classes.InstancedBufferAttribute as unknown as new (
      array: Typed,
      itemSize: number,
    ) => IAttribute & {
      copy(source: object): unknown;
      __tnRecords(attributes: IAttribute[], ops: Float64Array, payload: Float32Array): number[];
    };
    const drawn = () => {
      const a = new Attribute(new Float32Array(16), 4);
      a.needsUpdate = true;
      flush();
      a.clearUpdateRanges();
      a.addUpdateRange(0, 1);
      return a;
    };
    const recorded = drawn();
    recorded.__tnRecords([recorded], new Float64Array([6, 0, 8, 1, 0]), new Float32Array());
    recorded.array[8] = 42;
    recorded.needsUpdate = true;
    expect(writes.at(-1)).toMatchObject({ offset: 8, values: [42] });

    const sent = drawn();
    flush();
    upload();
    sent.array[8] = 42;
    sent.needsUpdate = true;
    expect(writes.at(-1)).toMatchObject({ offset: 0, values: { length: 16, 8: 42 } });

    const copied = drawn();
    copied.copy(new Attribute(new Float32Array(16).fill(7), 4));
    copied.array[8] = 42;
    copied.needsUpdate = true;
    expect(writes.at(-1)).toMatchObject({ offset: 0, values: { length: 16, 8: 42 } });
  });

  it("sends the whole array until a draw, because a buffer's first upload ignores its ranges", () => {
    const { classes, writes, flush } = facade();
    const Attribute = attributeClass(classes);
    const engineRow = (row: number) => {
      const data = new Float32Array(16);
      for (const { values, offset } of writes) data.set(values, offset);
      return Array.from(data.slice(row * 4, row * 4 + 4));
    };
    // A table that grew: the owner declares the part it copied, then writes the new rows.
    const grown = new Attribute(new Float32Array(16), 4);
    grown.array.fill(1, 0, 4);
    grown.addUpdateRange(0, 4);
    grown.array.fill(2, 4, 8);
    grown.needsUpdate = true;
    expect([engineRow(0), engineRow(1)]).toEqual([new Array(4).fill(1), new Array(4).fill(2)]);
    // Another row before the first draw, with the old range still declared.
    grown.array.fill(3, 8, 12);
    grown.needsUpdate = true;
    expect(engineRow(2)).toEqual([3, 3, 3, 3]);
    flush(); // the renderer's call before a draw: the GPU copy exists from here on
    grown.array.fill(4, 12, 16);
    grown.needsUpdate = true;
    expect(engineRow(3)).toEqual([0, 0, 0, 0]);
  });

  it("still sends a direct array edit to the engine on needsUpdate", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const p = new Attribute(new Float32Array([0, 0, 0]), 3);
    p.array[1] = 7;
    p.needsUpdate = true;
    expect(p.getY(0)).toBe(7);
  });

  it("keeps a handed-array edit when an unrelated attribute is written first", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const handedA = new Float32Array(3);
    const a = new Attribute(handedA, 3);
    const b = new Attribute(new Float32Array(3), 3);
    b.setY(0, 5);
    handedA[1] = 7;
    a.needsUpdate = true;
    expect(a.getY(0)).toBe(7);
  });

  it("keeps a retained array edit across an unrelated attribute write", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const a = new Attribute(new Float32Array(3), 3);
    const b = new Attribute(new Float32Array(3), 3);
    const arr = a.array;
    b.setY(0, 5);
    b.setY(1, 6);
    arr[1] = 9;
    a.needsUpdate = true;
    expect(a.getY(0)).toBe(9);
  });

  it("keeps an own-attribute setter write mixed with a later direct edit", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const a = new Attribute(new Float32Array(3), 3);
    a.setY(0, 5);
    a.array[1] = 9;
    a.needsUpdate = true;
    expect(a.getY(0)).toBe(9);
  });

  it("lets a game edit after an engine setY on the same component win", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const handed = new Float32Array([0, 0, 0, 0, 0, 0]);
    const p = new Attribute(handed, 3);
    p.setY(1, 42);
    handed[4] = 7;
    p.needsUpdate = true;
    expect(p.getY(1)).toBe(7);
    expect(p.array[4]).toBe(7);
  });

  it("lets an engine setter win over a game edit before it on the same component", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const handed = new Float32Array([0, 0, 0, 0, 0, 0]);
    const p = new Attribute(handed, 3);
    handed[4] = 7;
    p.setY(1, 42);
    p.needsUpdate = true;
    expect(p.getY(1)).toBe(42);
    expect(p.array[4]).toBe(42);
  });

  it("preserves an unrelated component when a setter meets a later game edit", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const handed = new Float32Array([0, 0, 0, 0, 0, 0]);
    const p = new Attribute(handed, 3);
    p.setY(1, 42);
    handed[3] = 7;
    p.needsUpdate = true;
    expect(p.getX(1)).toBe(7);
    expect(p.getY(1)).toBe(42);
  });

  it("copies only the range a setter wrote, so many setters stay linear", () => {
    const { classes, counts } = facade();
    const Attribute = attributeClass(classes);
    const p = new Attribute(new Float32Array(3000), 3);
    for (let i = 0; i < 300; i++) p.setY(i, i);
    p.needsUpdate = true;
    // One element read back per setter and one whole-array write, never a whole array per setter.
    expect(counts.reads).toBeLessThan(600);
    expect(counts.writes).toBeLessThan(6000);
    expect(counts.reads).toBeLessThan(300 * 3000);
  });

  it("does not enqueue a full array upload for a short or rejected write", () => {
    const { classes, flush, counts } = facade();
    const Attribute = attributeClass(classes);
    const dest = new Attribute(new Float32Array(3000), 3);
    flush();
    const before = counts.writes;
    dest.set([1, 2], 3);
    expect(() => dest.set([1, 2], 2999)).toThrow(RangeError);
    flush();
    expect(counts.writes).toBe(before);
  });

  it("keeps bulk writes at their element offset without losing adjacent caller edits", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const attribute = new Attribute(new Float32Array(6), 3);
    const held = attribute.array;
    held[5] = 99;
    attribute.set(new Float32Array([4, 5, 6, 7]).subarray(1, 3), 2.75);
    attribute.copyArray([8, 9]);
    attribute.set([], 6);
    expect(Array.from(held)).toEqual([8, 9, 5, 6, 0, 99]);
    expect(attribute.array).toBe(held);
  });

  it("uploads the destination width when copyAt reads across source items", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const source = new Attribute(new Float32Array(9), 3);
    const destination = new Attribute(new Float32Array(8), 4);
    const held = destination.array;
    source.array.set([7, 8, 9, 10], 3);
    destination.copyAt(1, source, 1);
    expect(Array.from(held)).toEqual([0, 0, 0, 0, 7, 8, 9, 10]);
  });

  it("sends copyAt's source item before the engine copies it", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const source = new Attribute(new Float32Array([1, 2, 3, 4, 5, 6]), 3);
    const destination = new Attribute(new Float32Array(6), 3);
    const s = source.array;
    s[1] = 9;
    destination.copyAt(1, source, 0);
    destination.needsUpdate = true;
    expect(destination.getY(1)).toBe(9);
  });

  // core's pose measurement walks every vertex with getX/getY/getZ: one engine crossing each cost a
  // licensed forest 15 s of load. The getters read the coherent shadow instead, fetched once.
  it("reads per-vertex getters from the shadow without an engine call each", () => {
    const { runtime, counts } = engine();
    let invokes = 0;
    const invoke = runtime.invoke.bind(runtime);
    runtime.invoke = (self, method, args) => {
      if (/^get[XYZW]$|^getComponent$/u.test(method)) invokes += 1;
      return invoke(self, method, args);
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const Attribute = attributeClass(classes);
    const p = new Attribute(
      new Float32Array(3000 * 3).map((_, i) => i),
      3,
    );
    let sum = 0;
    for (let i = 0; i < 3000; i++) sum += p.getX(i) + p.getY(i) + p.getZ(i);
    expect(sum).toBe(((9000 - 1) * 9000) / 2);
    expect(invokes).toBe(0);
    expect(counts.reads).toBeLessThanOrEqual(9000);
    p.setY(5, -1);
    expect(p.getY(5)).toBe(-1);
    expect(p.getComponent(5, 1)).toBe(-1);
  });

  it("preserves a normalized integer attribute's raw bytes and type", () => {
    const { classes } = facade();
    const Attribute = attributeClass(classes);
    const handed = new Uint8Array([0, 128, 255, 10, 20, 30]);
    const p = new Attribute(handed, 3);
    p.setY(0, 200);
    const array = p.array;
    expect(array).toBe(handed);
    expect(array).toBeInstanceOf(Uint8Array);
    expect(array[1]).toBe(200);
    array[1] = 7;
    p.needsUpdate = true;
    expect(p.getY(0)).toBe(7);
  });

  it("keeps storage shadows out of geometry uploads", () => {
    const { classes, writes } = facade();
    const Geometry = classes.BufferGeometry as unknown as new () => IGeometry;
    const Attribute = attributeClass(classes);
    const geometry = new Geometry();
    for (const flag of ["isStorageBufferAttribute", "isStorageInstancedBufferAttribute"]) {
      const item = Object.assign(new Attribute(new Float32Array([1, 2, 3]), 3), { [flag]: true });
      geometry.setAttribute(flag, item);
      expect(item.array[0]).toBe(1);
    }
    writes.length = 0;
    geometry.translate(1, 0, 0);
    expect(writes).toEqual([]);
  });

  it("uses raw storage edits only in the CPU transform's slots without queuing GPU uploads", () => {
    const { classes, writes, flush } = facade();
    const Geometry = classes.BufferGeometry as unknown as new () => IGeometry;
    const Attribute = attributeClass(classes);
    for (const flag of ["isStorageBufferAttribute", "isStorageInstancedBufferAttribute"]) {
      const geometry = new Geometry();
      const position = new Float32Array([1, 2, 3, 1]);
      const unrelated = new Float32Array([7, 8, 9, 1]);
      geometry.setAttribute(
        "position",
        Object.assign(new Attribute(position, 4), { [flag]: true }),
      );
      geometry.setAttribute(
        "kernelOutput",
        Object.assign(new Attribute(unrelated, 4), { [flag]: true }),
      );
      flush();
      writes.length = 0;
      position[0] = 9;
      unrelated[0] = 41;
      flush();
      expect(writes).toEqual([]);
      geometry.translate(5, 0, 0);
      expect(Array.from(position)).toEqual([14, 2, 3, 1]);
      expect(unrelated[0]).toBe(41);
      expect(writes.map(({ values }) => values)).toEqual([[9, 2, 3, 1]]);
      writes.length = 0;
      flush();
      expect(writes).toEqual([]);
    }
  });

  it("follows a geometry translate in a retained position array, both edits included", () => {
    const { classes, queries } = facade();
    const Geometry = classes.BufferGeometry as unknown as new () => IGeometry;
    const Attribute = attributeClass(classes);
    const geometry = new Geometry();
    const position = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    geometry.setAttribute("position", new Attribute(position, 3));
    position[3] = 5;
    const before = queries();
    geometry.translate(1, 0, 0);
    expect(queries()).toBe(before);
    expect(Array.from(position)).toEqual([1, 0, 0, 6, 0, 0, 1, 1, 0]);
    position[4] = 7;
    geometry.translate(0, 1, 0);
    expect(Array.from(position)).toEqual([1, 1, 0, 6, 8, 0, 1, 2, 0]);
  });

  it("follows a geometry applyMatrix4 in a retained position array", () => {
    const { classes } = facade();
    const Geometry = classes.BufferGeometry as unknown as new () => IGeometry;
    const Attribute = attributeClass(classes);
    const Matrix = classes.Matrix4 as unknown as {
      new (): { makeTranslation(x: number, y: number, z: number): object };
    };
    const geometry = new Geometry();
    const position = new Float32Array([0, 0, 0, 1, 0, 0]);
    geometry.setAttribute("position", new Attribute(position, 3));
    const matrix = new Matrix().makeTranslation(2, 3, 0);
    geometry.applyMatrix4(matrix);
    expect(engineRef(matrix)).toBeDefined();
    expect(Array.from(position)).toEqual([2, 3, 0, 3, 3, 0]);
  });

  it("does not touch an unrelated attribute's shadow in a geometry transform", () => {
    const { classes } = facade();
    const Geometry = classes.BufferGeometry as unknown as new () => IGeometry;
    const Attribute = attributeClass(classes);
    const geometry = new Geometry();
    const position = new Float32Array([0, 0, 0]);
    geometry.setAttribute("position", new Attribute(position, 3));
    const uv = new Attribute(new Float32Array([0, 0]), 2);
    uv.needsUpdate = true;
    const before = uv.array[0];
    geometry.translate(1, 0, 0);
    expect(uv.array[0]).toBe(before);
  });

  it("moves no vertex data when a geometry gets another index", () => {
    const { classes, counts } = facade();
    const Geometry = classes.BufferGeometry as unknown as new () => IGeometry & {
      setIndex(index: unknown): unknown;
    };
    const Attribute = attributeClass(classes);
    const geometry = new Geometry();
    const position = new Attribute(new Float32Array(300), 3);
    geometry.setAttribute("position", position);
    position.needsUpdate = true;
    const { reads, writes } = counts;
    geometry.setIndex(new Attribute(new Uint32Array(6), 1));
    // Only the new index's own six numbers cross, not the 300 of the positions.
    expect([counts.reads - reads, counts.writes - writes]).toEqual([0, 6]);
  });

  // PRD-617: syncRange fails closed. A mutator's range comes from its own arguments, so a malformed
  // index is an error (not a silent read of element 0), and a provider that answers a required range
  // read short or not at all is a fault, never a silently stale shadow. A merely out-of-range index
  // is the engine's bounds no-op, so it syncs nothing.
  it("converts a half input before the float32 ABI can round it to a midpoint", () => {
    const { classes } = facade();
    const Half = (Reflect.get(globalThis, "Float16Array") ?? Float32Array) as typeof Float32Array;
    const p = new (attributeClass(classes))(new Half([0, 0, 0]), 3);
    const value = 1 + 2 ** -11 + 2 ** -25;
    p.setX(0, value);
    expect(p.getX(0)).toBe(new Half([value])[0]);
    p.setComponent(0, 1, -value);
    expect(p.getY(0)).toBe(new Half([-value])[0]);
    const values = [value];
    p.set(values, 2);
    p.copyArray([-value]);
    expect(p.getZ(0)).toBe(new Half([value])[0]);
    expect(p.getX(0)).toBe(new Half([-value])[0]);
    expect(values).toEqual([value]);
  });

  it("leaves a fractional component absent without refreshing a nonexistent lane", () => {
    const { classes } = facade();
    const p = new (attributeClass(classes))(new Float32Array([1, 2, 3, 4, 5, 6]), 3);
    expect(p.getComponent(1, 2.5)).toBeUndefined();
    p.setComponent(1, 2.5, 8);
    expect(Array.from(p.array)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(p.getX(2)).toBeUndefined();
    const integer = new (attributeClass(classes))(new Uint16Array([1, 2, 3]), 3);
    Object.defineProperty(integer, "normalized", { value: true });
    expect(integer.getX(1)).toBeNaN();
    Object.defineProperty(p, "normalized", { value: true });
    expect(p.getX(2)).toBeUndefined();
  });

  it("throws when a setter's index is malformed", () => {
    const { classes } = facade();
    const p = new (attributeClass(classes))(new Float32Array(6), 3);
    expect(() => p.setX(Number.NaN, 1)).toThrow(/TN_NATIVE_ATTRIBUTE_RANGE/);
    expect(() => p.setX(1.5, 1)).toThrow(/TN_NATIVE_ATTRIBUTE_RANGE/);
    expect(() => p.setX(-1, 1)).toThrow(/TN_NATIVE_ATTRIBUTE_RANGE/);
  });

  it("does not throw for an out-of-range index, which the engine ignores", () => {
    const { classes } = facade();
    const p = new (attributeClass(classes))(new Float32Array(3), 3);
    expect(() => p.setY(5, 1)).not.toThrow();
  });

  it("throws when the required range read comes back the wrong length", () => {
    const { runtime } = engine();
    runtime.attributeArray = () => new Float32Array(2);
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const p = new (attributeClass(classes))(new Float32Array(6), 3);
    expect(() => p.setY(0, 1)).toThrow(/TN_NATIVE_ATTRIBUTE_SYNC/);
  });

  it("throws when the required range read is missing", () => {
    const { runtime } = engine();
    runtime.attributeArray = undefined;
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const p = new (attributeClass(classes))(new Float32Array(6), 3);
    expect(() => p.setY(0, 1)).toThrow(/TN_NATIVE_ATTRIBUTE_SYNC/);
  });

  // An InstancedMesh's `setMatrixAt`/`setColorAt` write the same data from a mesh-level engine call,
  // which reaches the engine's store but not a JS shadow the game already holds (core's velocity
  // capture reads `instanceMatrix.array` once per mesh a frame). three writes the shadow itself, so
  // a later `needsUpdate` must send what the call wrote, never the snapshot the read froze.
  function instanced(classes: Record<string, new (...args: never[]) => object>) {
    const InstancedMesh = classes.InstancedMesh as unknown as new (
      geometry: unknown,
      material: unknown,
      count: number,
    ) => IInstancedMesh;
    const Geometry = classes.BufferGeometry as unknown as new () => object;
    const Material = classes.MeshBasicMaterial as unknown as new () => object;
    const Matrix = classes.Matrix4 as unknown as {
      new (): { makeTranslation(x: number, y: number, z: number): object };
    };
    const Color = classes.Color as unknown as { new (r: number, g: number, b: number): object };
    return {
      mesh: new InstancedMesh(new Geometry(), new Material(), 2),
      translation: (x: number, y: number, z: number) => new Matrix().makeTranslation(x, y, z),
      color: (r: number, g: number, b: number) => new Color(r, g, b),
    };
  }

  it("keeps a setMatrixAt the instanceMatrix.array a game reads would clobber", () => {
    const { classes, writes } = facade();
    const { mesh, translation } = instanced(classes);
    mesh.setMatrixAt(0, translation(1, 2, 3));
    const array = mesh.instanceMatrix.array;
    expect(Array.from(array.subarray(12, 15))).toEqual([1, 2, 3]);
    mesh.setMatrixAt(0, translation(999, 9, 999));
    mesh.instanceMatrix.needsUpdate = true;
    expect(Array.from(array.subarray(12, 15))).toEqual([999, 9, 999]);
    expect(writes.at(-1)?.values.slice(12, 15)).toEqual([999, 9, 999]);
  });

  it("keeps native record writes visible through a held instance attribute array", () => {
    const { classes, writes } = facade();
    const InstancedAttribute = classes.InstancedBufferAttribute as unknown as new (
      array: Float32Array,
      itemSize: number,
    ) => IAttribute & {
      __tnRecords(attributes: IAttribute[], ops: Float64Array, payload: Float32Array): number[];
    };
    const matrices = new InstancedAttribute(new Float32Array(16), 16);
    const ranges = new InstancedAttribute(new Float32Array([0, 0, -1, 0]), 4);
    const kept = ranges.array;
    matrices.__tnRecords(
      [matrices, ranges],
      new Float64Array([1, 1, 0, 4, 0]),
      new Float32Array([1, 2, 1, 5]),
    );
    void ranges.array;
    ranges.needsUpdate = true;
    expect(Array.from(kept)).toEqual([1, 2, 1, 5]);
    expect(writes.at(-1)?.values).toEqual([1, 2, 1, 5]);
  });

  it("keeps a setColorAt the instanceColor.array a game reads would clobber", () => {
    const { classes, writes } = facade();
    const { mesh, color } = instanced(classes);
    mesh.setColorAt(0, color(1, 0, 0));
    const colors = mesh.instanceColor as IAttribute;
    const array = colors.array;
    expect(Array.from(array.subarray(0, 3))).toEqual([1, 0, 0]);
    mesh.setColorAt(0, color(0, 0.5, 0.25));
    colors.needsUpdate = true;
    expect(Array.from(array.subarray(0, 3))).toEqual([0, 0.5, 0.25]);
    expect(writes.at(-1)?.values.slice(0, 3)).toEqual([0, 0.5, 0.25]);
  });

  it("writes setMatrixAt into the instance array and sends the items once, before the next engine call (PRD-860)", () => {
    const { runtime, counts, writes } = engine();
    const calls: string[] = [];
    const invoke = runtime.invoke.bind(runtime);
    runtime.invoke = (self, method, args) => {
      calls.push(method);
      return invoke(self, method, args);
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const { mesh, translation } = instanced(classes);
    mesh.setMatrixAt(0, translation(4, 5, 6));
    mesh.setMatrixAt(1, translation(7, 8, 9));
    // One array read for the mesh, no engine call an instance, and nothing sent yet.
    expect(calls).not.toContain("setMatrixAt");
    expect(counts.reads).toBe(32);
    expect(writes).toEqual([]);
    mesh.computeBoundingSphere();
    // The written items reach the engine before the call that reads them, as one range.
    expect(writes).toHaveLength(1);
    expect(writes[0]?.offset).toBe(0);
    expect(writes[0]?.values.slice(12, 15)).toEqual([4, 5, 6]);
    expect(writes[0]?.values.slice(28, 31)).toEqual([7, 8, 9]);
    expect(Array.from(mesh.instanceMatrix.array.subarray(28, 31))).toEqual([7, 8, 9]);
    // An index three would not write keeps the engine's call, and its refusal.
    mesh.setMatrixAt(5, translation(1, 1, 1));
    expect(calls).toContain("setMatrixAt");
  });

  it("keeps setMatrixAt items pending across the instancing idiom's direct updateMatrix", () => {
    const { runtime, writes } = engine();
    let composed = 0;
    runtime.updateMatrix = () => {
      composed += 1;
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const { mesh, translation } = instanced(classes);
    const dummy = new (classes.Object3D as new () => { updateMatrix(): void })();
    // three's loop: compose the helper, then write the instance. The compose reads no attribute, so
    // the items stay pending: one range write before the next engine call, not one per instance.
    for (let index = 0; index < 2; index++) {
      dummy.updateMatrix();
      mesh.setMatrixAt(index, translation(index, 0, 0));
    }
    dummy.updateMatrix();
    expect(composed).toBe(3);
    expect(writes).toEqual([]);
    mesh.computeBoundingSphere();
    expect(writes).toHaveLength(1);
    expect(writes[0]?.values.slice(28, 31)).toEqual([1, 0, 0]);
  });

  it("sends a read attribute array only to a call that can reach an attribute", () => {
    const { classes, writes } = facade();
    const { mesh } = instanced(classes);
    const Attribute = attributeClass(classes) as unknown as new (
      array: Float32Array,
      itemSize: number,
    ) => IAttribute;
    const terrain = new Attribute(new Float32Array(9), 3);
    const make = (name: string) =>
      new (classes[name] as unknown as new () => Record<string, (...args: unknown[]) => unknown>)();
    const [node, ray, box, camera, layers] = [
      "Object3D",
      "Ray",
      "Box3",
      "PerspectiveCamera",
      "Layers",
    ].map(make);
    // A game reads the ground height, then moves an object or casts a bullet, hundreds of times a frame:
    // each such call copied the whole terrain into the engine.
    for (let query = 0; query < 3; query++) {
      terrain.array[0] = query;
      node?.updateWorldMatrix?.(true, false);
      node?.__tnVisibleInWorld?.();
      node?.getWorldPosition?.(make("Vector3"));
      node?.getWorldQuaternion?.(make("Quaternion"));
      node?.getWorldScale?.(make("Vector3"));
      camera?.getWorldDirection?.(make("Vector3"));
      node?.rotateZ?.(1);
      camera?.updateProjectionMatrix?.();
      ray?.intersectsBox?.(box);
      layers?.set?.(1);
    }
    expect(writes).toEqual([]);
    // The edit still reaches the engine before a call that can read it, once.
    mesh.computeBoundingSphere();
    expect(writes).toHaveLength(1);
    expect(writes[0]?.values[0]).toBe(2);
  });

  it("keeps an instance count in JS and sends it once, before the next engine call", () => {
    const { runtime } = engine();
    const counts: EngineValue[] = [];
    const set = runtime.set.bind(runtime);
    runtime.set = (self, name, value) => {
      if (name === "count") counts.push(value);
      set(self, name, value);
    };
    const { classes, flush } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const { mesh, translation } = instanced(classes);
    const batch = mesh as typeof mesh & { count: number };
    // A particle pool: `mesh.setMatrixAt(mesh.count++, matrix)`, thousands of times a frame.
    batch.count = 0;
    batch.setMatrixAt(batch.count++, translation(1, 0, 0));
    batch.setMatrixAt(batch.count++, translation(2, 0, 0));
    expect(batch.count).toBe(2);
    expect(counts).toEqual([]);
    batch.computeBoundingSphere();
    expect(counts).toEqual([2]);
    // The renderer draws through no wrapper method, so it flushes by name.
    batch.count = 1;
    flush();
    flush();
    expect(counts).toEqual([2, 1]);
    // A count the engine refuses still reaches the engine.
    batch.count = -1;
    expect(counts).toEqual([2, 1, -1]);
  });

  it("writes whole items into the attribute's array and sends one range, not one call an item", () => {
    const { runtime, writes } = engine();
    const calls: string[] = [];
    const invoke = runtime.invoke.bind(runtime);
    runtime.invoke = (self, method, args) => {
      calls.push(method);
      return invoke(self, method, args);
    };
    const { classes, flush } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const Instanced = classes.InstancedBufferAttribute as unknown as new (
      array: Float32Array,
      itemSize: number,
    ) => IAttribute & { setXYZW(i: number, x: number, y: number, z: number, w: number): unknown };
    const frames = new Instanced(new Float32Array(16), 4);
    flush(); // the adopted array's first send
    writes.length = 0;
    expect(frames.setXYZW(1, 1, 2, 3, 4)).toBe(frames);
    frames.setXYZW(2, 5, 6, 7, 8);
    expect(calls).not.toContain("setXYZW");
    expect(writes).toEqual([]);
    expect(frames.getX(2)).toBe(5);
    flush();
    expect(writes.map(({ offset, values }) => ({ offset, values }))).toEqual([
      { offset: 4, values: [1, 2, 3, 4, 5, 6, 7, 8] },
    ]);
    // Past the end, and a fraction: the engine's own no-op and refusal.
    frames.setXYZW(4, 1, 1, 1, 1);
    expect(calls).toContain("setXYZW");
  });

  it("reads a geometry's construction parameters from the engine once", () => {
    const { runtime } = engine();
    let reads = 0;
    const get = runtime.get.bind(runtime);
    runtime.get = (self, name) => {
      if (name !== "parameters") return get(self, name);
      reads += 1;
      return { widthSegments: 4 };
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const plane = new (
      classes.PlaneGeometry as unknown as new () => {
        parameters: { widthSegments: number };
        copy(source: object): object;
      }
    )();
    expect(plane.parameters.widthSegments).toBe(4);
    expect(plane.parameters).toBe(plane.parameters);
    expect(reads).toBe(1);
    plane.copy(plane);
    void plane.parameters;
    expect(reads).toBe(2);
  });

  it("writes setColorAt into the instance colours once the engine made them (PRD-860)", () => {
    const { runtime, writes } = engine();
    const calls: string[] = [];
    const invoke = runtime.invoke.bind(runtime);
    runtime.invoke = (self, method, args) => {
      calls.push(method);
      return invoke(self, method, args);
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const { mesh, color } = instanced(classes);
    // The first colour makes the attribute in the engine, as three makes it on first use.
    mesh.setColorAt(0, color(1, 0, 0));
    expect(calls.filter((method) => method === "setColorAt")).toHaveLength(1);
    mesh.setColorAt(1, color(0, 0.5, 0.25));
    expect(calls.filter((method) => method === "setColorAt")).toHaveLength(1);
    mesh.computeBoundingSphere();
    expect(writes.at(-1)).toMatchObject({ offset: 3, values: [0, 0.5, 0.25] });
    expect(Array.from((mesh.instanceColor as IAttribute).array)).toEqual([1, 0, 0, 0, 0.5, 0.25]);
  });

  it("reads attribute subranges in place via attributeReadInto without allocating copies", () => {
    const { runtime, counts } = engine();
    let allocReads = 0;
    const origArray = runtime.attributeArray;
    runtime.attributeArray = (self, offset, count) => {
      allocReads += 1;
      return origArray?.(self, offset, count) as Typed;
    };
    const inPlaceReads: Array<{ offset: number; count: number; destOffset: number }> = [];
    runtime.attributeReadInto = (self, dest, offset, count, destOffset) => {
      const from = offset ?? 0;
      const into = destOffset ?? 0;
      const src = origArray?.(self, from, count) as Typed;
      dest.set(src as never, into);
      inPlaceReads.push({ offset: from, count: src.length, destOffset: into });
      return src.length;
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const Attribute = attributeClass(classes);
    const a = new Attribute(new Float32Array([10, 20, 30, 40, 50, 60]), 3);
    void a.array; // caches held shadow without calling attributeArray (adopted typed array)
    a.setY(1, 99);
    expect(a.getY(1)).toBe(99);
    expect(a.array[4]).toBe(99);
    expect(allocReads).toBe(0);
    expect(counts.reads).toBe(1);
    expect(inPlaceReads).toEqual([{ offset: 4, count: 1, destOffset: 4 }]);
  });

  it("performs zero shadow readbacks when __tnRecords contains only upload and box ops", () => {
    const { runtime, counts } = engine();
    let readIntoCalls = 0;
    runtime.attributeReadInto = () => {
      readIntoCalls += 1;
      return 0;
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const InstancedAttribute = classes.InstancedBufferAttribute as unknown as new (
      array: Float32Array,
      itemSize: number,
    ) => IAttribute & {
      __tnRecords(attributes: IAttribute[], ops: Float64Array, payload: Float32Array): number[];
    };
    const matrices = new InstancedAttribute(new Float32Array(32), 16);
    const ranges = new InstancedAttribute(new Float32Array(8), 4);
    void matrices.array;
    void ranges.array;
    const baselineReads = counts.reads;
    matrices.__tnRecords(
      [matrices, ranges],
      new Float64Array([6, 0, 0, 16, 7, 0, 0, 1, 0]),
      new Float32Array([0, 0, 0, 1, 1, 1]),
    );
    expect(counts.reads).toBe(baselineReads);
    expect(readIntoCalls).toBe(0);
  });

  it("syncs only affected subranges for write, fill, move, copy, and gather ops", () => {
    const { runtime, counts } = engine();
    const rangesRead: Array<{ offset: number; count: number; destOffset: number }> = [];
    const origInvoke = runtime.invoke.bind(runtime);
    const origArray = runtime.attributeArray;
    runtime.invoke = (self, method, args) => {
      if (method === "__tnRecords") return [];
      return origInvoke(self, method, args);
    };
    runtime.attributeReadInto = (self, dest, offset, count, destOffset) => {
      const from = offset ?? 0;
      const into = destOffset ?? 0;
      const fresh = origArray?.(self, from, count) as Typed;
      dest.set(fresh as never, into);
      rangesRead.push({ offset: from, count: fresh.length, destOffset: into });
      return fresh.length;
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const InstancedAttribute = classes.InstancedBufferAttribute as unknown as new (
      array: Float32Array,
      itemSize: number,
    ) => IAttribute & {
      __tnRecords(attributes: IAttribute[], ops: Float64Array, payload: Float32Array): number[];
    };
    const a = new InstancedAttribute(new Float32Array(64), 4);
    const b = new InstancedAttribute(new Float32Array(64), 4);
    const c = new InstancedAttribute(new Float32Array(64), 4);
    void a.array;
    void b.array;
    void c.array;
    const readsBefore = counts.reads;
    // ops: WRITE attr0 [4, 4), FILL attr0 [8, 4), MOVE attr0 from=0 to=20 count=4, GATHER attr1 stride=4 blocks=1 [from=2 count=3] -> [0, 12), COPY attr2 from attr1 count=8 -> [0, 8)
    a.__tnRecords(
      [a, b, c],
      new Float64Array([1, 0, 4, 4, 0, 2, 0, 8, 4, 3, 0, 0, 20, 4, 5, 1, 4, 1, 2, 3, 4, 2, 1, 8]),
      new Float32Array([1, 2, 3, 4]),
    );
    // attr0 merged [4, 24) => count 20 (< 64); attr1 gathered [0, 12) => count 12 (< 64); attr2 copied [0, 8) => count 8 (< 64)
    expect(rangesRead).toEqual([
      { offset: 4, count: 20, destOffset: 4 },
      { offset: 0, count: 12, destOffset: 0 },
      { offset: 0, count: 8, destOffset: 0 },
    ]);
    expect(counts.reads - readsBefore).toBe(40);
  });

  it("falls back to full shadow sync on lanes ops or malformed op streams", () => {
    const { runtime, counts } = engine();
    const readIntoLens: number[] = [];
    const origInvoke = runtime.invoke.bind(runtime);
    const origArray = runtime.attributeArray;
    runtime.invoke = (self, method, args) => {
      if (method === "__tnRecords") return [];
      return origInvoke(self, method, args);
    };
    runtime.attributeReadInto = (self, dest, offset, count, destOffset) => {
      const from = offset ?? 0;
      const into = destOffset ?? 0;
      const fresh = origArray?.(self, from, count) as Typed;
      dest.set(fresh as never, into);
      readIntoLens.push(fresh.length);
      return fresh.length;
    };
    const { classes } = defineBrowserClasses(registry, runtime, loadCatalog(REPO));
    const InstancedAttribute = classes.InstancedBufferAttribute as unknown as new (
      array: Float32Array,
      itemSize: number,
    ) => IAttribute & {
      __tnRecords(attributes: IAttribute[], ops: Float64Array, payload: Float32Array): number[];
    };
    const a = new InstancedAttribute(new Float32Array(32), 4);
    const b = new InstancedAttribute(new Float32Array(16), 4);
    void a.array;
    void b.array;
    const baseline = counts.reads;
    // LANES op (code 8) on slot 1 only syncs slot 1 fully (16 elements), leaving slot 0 untouched.
    a.__tnRecords([a, b], new Float64Array([8, 1, 4, 2, 1, 1]), new Float32Array(0));
    expect(readIntoLens).toEqual([16]);
    expect(counts.reads - baseline).toBe(16);
    // Malformed op stream (truncated) safely falls back to syncing both attributes fully.
    a.__tnRecords([a, b], new Float64Array([99, 0]), new Float32Array(0));
    expect(readIntoLens).toEqual([16, 32, 16]);
  });
});
