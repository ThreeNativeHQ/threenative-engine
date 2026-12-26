/**
 * The JavaScript half of three's object surface that both engine back ends share (PRD-540; moved
 * from the V8 player's core-three.mjs): `geometry.attributes` and `groups`, `shape.holes`, and the
 * abstract `Material` base. The engine owns the data; these are views over its bindings.
 */

type Constructor = abstract new (...args: never[]) => object;
type Prototype = Record<string, unknown> & object;

/** The engine classes the views attach to; a missing one is skipped. */
export interface ISurfaceClasses {
  readonly bufferGeometry: Constructor;
  readonly indexClasses?: Readonly<Record<16 | 32, Constructor>>;
  readonly geometries: readonly Constructor[];
  readonly sprite?: Constructor;
  readonly meshes?: readonly Constructor[];
  readonly curves?: readonly Constructor[];
  readonly shape?: Constructor;
  readonly clippingGroup?: Constructor;
  readonly lod?: Constructor;
  readonly raycaster?: Constructor;
  readonly cameras?: readonly Constructor[];
  readonly skeleton?: Constructor;
  /** The base attribute prototype used when restoring typed index views. */
  readonly bufferAttribute?: new (
    array: Float32Array,
    itemSize: number,
  ) => unknown;
  readonly materials: readonly Constructor[];
}

// three's `geometry.attributes` map over the native named attributes: one live view per geometry,
// reading through getAttribute and writing through setAttribute/deleteAttribute.
interface IGeometry {
  /** The ABI sends a list for keys that cannot fit the one-name-per-line form. */
  readonly __attributeNames: string | string[];
  setAttribute(name: string, attribute: unknown): unknown;
  deleteAttribute(name: string): unknown;
  hasAttribute(name: string): boolean;
  getAttribute(name: string): unknown;
}

const undefinedOnMissing = new WeakSet<object>();

// A caller may change the same array between draws without touching the geometry again.
const offsetOwners = new Set<WeakRef<object>>();
const offsetLists = new WeakMap<
  object,
  {
    owner: WeakRef<object>;
    values: number[];
    sent: number[];
    write: (this: object, values: number[]) => void;
  }
>();

function syncOffsetsOf(geometry: object) {
  const entry = offsetLists.get(geometry);
  if (!entry) return false;
  const { values, sent } = entry;
  let changed = values.length !== sent.length;
  for (let i = 0; i < values.length; i++) {
    if (typeof values[i] !== "number")
      throw new TypeError("indirectOffset requires numeric entries");
    if (!Object.is(values[i], sent[i])) changed = true;
  }
  if (!changed) return true;
  entry.write.call(geometry, values);
  entry.sent = values.slice();
  return true;
}

export function syncIndirectOffsets(): void {
  for (const ref of offsetOwners) {
    const geometry = ref.deref();
    if (!geometry || !syncOffsetsOf(geometry)) offsetOwners.delete(ref);
  }
}

// The engine supplies the geometry in argument 4. Flush its retained list after the hook,
// before C++ records this draw, even if the next mesh uses the same geometry.
function syncAfterRenderHook(proto: object) {
  const hook = Object.getOwnPropertyDescriptor(proto, "onBeforeRender");
  if (!hook?.get || !hook.set || !hook.configurable) return;
  const { get, set } = hook;
  const originals = new WeakMap<object, unknown>();
  Object.defineProperty(proto, "onBeforeRender", {
    ...hook,
    get(this: object) {
      const bound = get.call(this);
      return originals.get(bound) ?? bound;
    },
    set(this: object, fn: unknown) {
      if (typeof fn !== "function") return set.call(this, fn);
      const wrapped = function (this: object, ...args: unknown[]) {
        const result = Reflect.apply(fn, this, args);
        const geometry = args[3];
        if (geometry && typeof geometry === "object") {
          syncOffsetsOf(geometry);
          syncGeometryViews(geometry);
        }
        return result;
      };
      originals.set(wrapped, fn);
      set.call(this, wrapped);
    },
  });
}

function retainIndirectOffsets(prototype: Prototype) {
  const field = Object.getOwnPropertyDescriptor(prototype, "indirectOffset");
  const method = Object.getOwnPropertyDescriptor(prototype, "setIndirect");
  if (!field?.get || !field.set || !method?.value) return;
  const { get, set } = field;
  function retain(geometry: object, offsets: unknown) {
    const previous = offsetLists.get(geometry);
    if (Array.isArray(offsets)) {
      const owner = previous?.owner ?? new WeakRef(geometry);
      offsetOwners.add(owner);
      offsetLists.set(geometry, { owner, values: offsets, sent: offsets.slice(), write: set });
    } else if (previous) {
      offsetOwners.delete(previous.owner);
      offsetLists.delete(geometry);
    }
  }
  Object.defineProperties(prototype, {
    indirectOffset: {
      ...field,
      get() {
        return offsetLists.get(this)?.values ?? get.call(this);
      },
      set(value: unknown) {
        set.call(this, value);
        retain(this, value);
      },
    },
    setIndirect: {
      ...method,
      value(...args: unknown[]) {
        const result = method.value.apply(this, args);
        retain(this, args[1]);
        return result;
      },
    },
  });
}

type DrawGroup = { start: number; count: number; materialIndex?: number };
type MorphLists = { position?: object[]; normal?: object[] };
type GeometryViews = {
  ref: WeakRef<object>;
  groups?: { view: DrawGroup[]; sent: number[]; write: (this: object, values: number[]) => void };
  morph?: { view: MorphLists; sent: Required<MorphLists>; native: MorphLists };
};
const geometryViews = new WeakMap<object, GeometryViews>();
const geometryOwners = new Set<WeakRef<object>>();
const morphKeys = ["position", "normal"] as const;

function viewsOf(geometry: object) {
  let entry = geometryViews.get(geometry);
  if (!entry) {
    entry = { ref: new WeakRef(geometry) };
    geometryViews.set(geometry, entry);
    geometryOwners.add(entry.ref);
  }
  return entry;
}

function packedGroups(groups: DrawGroup[]) {
  if (!Array.isArray(groups)) throw new TypeError("groups requires an array");
  const values: number[] = [];
  for (const group of groups) {
    const { start, count, materialIndex = 0 } = group;
    if (typeof start !== "number" || typeof count !== "number" || typeof materialIndex !== "number")
      throw new TypeError("groups require numeric start, count and materialIndex");
    values.push(start, count, materialIndex);
  }
  return values;
}

function checkMorphKey(key: PropertyKey): keyof MorphLists {
  if (key !== "position" && key !== "normal")
    throw new TypeError(`TN_NATIVE_UNSUPPORTED morphAttributes.${String(key)} is not ported`);
  return key;
}

function syncMorph(entry: NonNullable<GeometryViews["morph"]>) {
  const { view, sent, native } = entry;
  for (const key of Object.keys(view)) checkMorphKey(key);
  for (const key of morphKeys) {
    const list = view[key] ?? [];
    const previous = sent[key];
    if (!Array.isArray(list)) throw new TypeError(`morphAttributes.${key} requires an array`);
    let changed = list.length !== previous.length;
    for (let i = 0; i < list.length; i++) {
      if (!(i in list)) throw new TypeError(`morphAttributes.${key} requires dense arrays`);
      if (list[i] !== previous[i]) changed = true;
    }
    if (!changed) continue;
    native[key] = list;
    sent[key] = list.slice();
  }
}

// The caller can edit a group or an assigned array without another property write.
export function syncGeometryViews(geometry?: object): void {
  if (!geometry) {
    for (const ref of geometryOwners) {
      const owner = ref.deref();
      if (owner) syncGeometryViews(owner);
      else geometryOwners.delete(ref);
    }
    return;
  }
  const entry = geometryViews.get(geometry);
  if (entry?.morph) syncMorph(entry.morph);
  if (!entry?.groups) return;
  const { view, sent, write } = entry.groups;
  let changed = sent.length !== view.length * 3;
  for (let i = 0; i < view.length && !changed; i++) {
    const group = view[i];
    changed =
      !group ||
      !Object.is(group.start, sent[3 * i]) ||
      !Object.is(group.count, sent[3 * i + 1]) ||
      !Object.is(group.materialIndex === undefined ? 0 : group.materialIndex, sent[3 * i + 2]);
  }
  if (!changed) return;
  const values = packedGroups(view);
  write.call(geometry, values);
  entry.groups.sent = values;
}

function retainGeometryViews(prototype: object) {
  const field = Object.getOwnPropertyDescriptor(prototype, "groups");
  const flat = Object.getOwnPropertyDescriptor(prototype, "__tnGroups");
  const morph = Object.getOwnPropertyDescriptor(prototype, "morphAttributes");
  if (!field?.get && !morph?.get) return;
  if (field?.get && flat?.get && flat.set) {
    const { get, set } = flat;
    const unpack = (sent: number[]) => {
      const view: DrawGroup[] = [];
      for (let i = 0; i < sent.length; i += 3)
        view.push({
          start: sent[i] as number,
          count: sent[i + 1] as number,
          materialIndex: sent[i + 2] as number,
        });
      return view;
    };
    Object.defineProperty(prototype, "groups", {
      configurable: true,
      get(this: object) {
        const entry = viewsOf(this);
        if (!entry.groups) {
          const sent = get.call(this) as number[];
          entry.groups = { sent, view: unpack(sent), write: set };
        } else syncGeometryViews(this);
        return entry.groups.view;
      },
      set(this: object, view: DrawGroup[]) {
        const sent = packedGroups(view);
        set.call(this, sent);
        viewsOf(this).groups = { sent, view, write: set };
      },
    });
    for (const method of ["addGroup", "clearGroups"]) {
      const original = Object.getOwnPropertyDescriptor(prototype, method);
      if (!original?.value) continue;
      Object.defineProperty(prototype, method, {
        ...original,
        value(this: object, ...args: unknown[]) {
          const held = geometryViews.get(this)?.groups;
          if (held && method === "addGroup") syncGeometryViews(this);
          const result = original.value.apply(this, args);
          if (held) {
            const sent = get.call(this) as number[];
            if (method === "clearGroups") held.view = unpack(sent);
            else held.view.push(...unpack(sent.slice(held.sent.length)));
            held.sent = sent;
          }
          return result;
        },
      });
    }
  } else if (field?.get) {
    // Older fixture registries expose only the canonical JSON protocol.
    const read = field.get;
    Object.defineProperty(prototype, "groups", {
      configurable: true,
      get(this: object) {
        return (JSON.parse(read.call(this)) as DrawGroup[]).map(
          ({ start, count, materialIndex }) => ({ start, count, materialIndex }),
        );
      },
    });
  }
  if (morph?.get && !morph.set) {
    const read = morph.get;
    Object.defineProperty(prototype, "morphAttributes", {
      configurable: true,
      get(this: object) {
        const entry = viewsOf(this);
        if (entry.morph) {
          syncMorph(entry.morph);
          return entry.morph.view;
        }
        const native = read.call(this) as MorphLists;
        const sent = { position: native.position ?? [], normal: native.normal ?? [] };
        const initial: MorphLists = {};
        for (const key of morphKeys) if (sent[key].length) initial[key] = sent[key].slice();
        const view: MorphLists = new Proxy(initial, {
          set(target, property, value) {
            const key = checkMorphKey(property);
            const live = entry.morph;
            if (live?.view === view) {
              const list = value ?? [];
              if (!Array.isArray(list))
                throw new TypeError(`morphAttributes.${key} requires an array`);
              native[key] = list;
              sent[key] = list.slice();
            }
            return Reflect.set(target, key, value);
          },
          deleteProperty(target, property) {
            const key = checkMorphKey(property);
            if (entry.morph?.view === view) {
              native[key] = [];
              sent[key] = [];
            }
            return Reflect.deleteProperty(target, key);
          },
        });
        entry.morph = { view, sent, native };
        return view;
      },
      set(this: object, view: MorphLists) {
        for (const key of Object.keys(view)) checkMorphKey(key);
        const native = read.call(this) as MorphLists;
        const position = view.position ?? [];
        const normal = view.normal ?? [];
        if (!Array.isArray(position) || !Array.isArray(normal))
          throw new TypeError("morphAttributes requires arrays");
        native.position = position;
        native.normal = normal;
        viewsOf(this).morph = {
          view,
          native,
          sent: { position: position.slice(), normal: normal.slice() },
        };
      },
    });
  }
  for (const method of [
    "copy",
    "clone",
    "toNonIndexed",
    "computeBoundingBox",
    "computeBoundingSphere",
    "computeTangents",
  ]) {
    const original = Object.getOwnPropertyDescriptor(prototype, method);
    if (!original?.value) continue;
    Object.defineProperty(prototype, method, {
      ...original,
      value(this: object, ...args: object[]) {
        const source = method === "copy" ? args[0] : this;
        if (source) syncGeometryViews(source);
        const result = original.value.apply(this, args);
        if (method === "copy") {
          const entry = geometryViews.get(this);
          if (entry) {
            geometryOwners.delete(entry.ref);
            geometryViews.delete(this);
            Reflect.deleteProperty(entry, "morph");
          }
        }
        return result;
      },
    });
  }
}

function defineGeometrySurface(
  BufferGeometry: Constructor,
  geometries: readonly Constructor[],
  bufferAttribute?: ISurfaceClasses["bufferAttribute"],
  indexClasses?: ISurfaceClasses["indexClasses"],
): void {
  const parameters = new WeakMap<object, object>();
  const drawRanges = new WeakMap<object, object>();
  const attributeViews = new WeakMap<object, object>();
  // An index created from numbers has a typed subclass. Preserve the prototype of a supplied attribute.
  const viewed = new WeakSet<object>();
  function indexView(index: { readonly __indexClassBits?: number } | null) {
    if (
      index &&
      indexClasses &&
      !viewed.has(index) &&
      Object.getPrototypeOf(index) === bufferAttribute?.prototype
    ) {
      const bits = index.__indexClassBits;
      if (bits === 16 || bits === 32) Object.setPrototypeOf(index, indexClasses[bits].prototype);
      viewed.add(index);
    }
    return index;
  }
  for (const geometry of [BufferGeometry, ...geometries]) {
    const prototype = geometry.prototype as Prototype & IGeometry;
    retainIndirectOffsets(prototype);
    // The engine supplies constructor values. Three exposes one mutable record and
    // shallow-copies that record (including user edits) without rebuilding vertices.
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "parameters");
    const readParameters = descriptor?.get;
    if (geometry !== BufferGeometry && readParameters) {
      Object.defineProperty(prototype, "parameters", {
        ...descriptor,
        get(this: object) {
          const known = parameters.get(this);
          if (known) return known;
          const value = readParameters.call(this);
          if (value) parameters.set(this, value);
          return value;
        },
      });
      for (const method of ["copy", "clone"]) {
        const original = Object.getOwnPropertyDescriptor(prototype, method);
        if (typeof original?.value !== "function") continue;
        Object.defineProperty(prototype, method, {
          ...original,
          value(this: object, ...args: object[]) {
            const source = (method === "clone" ? this : args[0]) as
              | { parameters?: object; type?: string }
              | undefined;
            // Read before copying so nested objects are shared even on the first access.
            const params =
              source?.type === "InstancedBufferGeometry" ? undefined : source?.parameters;
            const result = original.value.apply(this, args);
            if (params) parameters.set(result, { ...params });
            else parameters.delete(result);
            return result;
          },
        });
      }
    }
    // Keep one live holder per geometry. Direct field writes use the same
    // C++ method as setDrawRange so revisions and dependent caches stay current.
    const readRange = Object.getOwnPropertyDescriptor(prototype, "drawRange")?.get;
    const writeRange = prototype.setDrawRange;
    if (readRange && typeof writeRange === "function")
      Object.defineProperty(prototype, "drawRange", {
        configurable: true,
        get(this: object) {
          const known = drawRanges.get(this);
          if (known) return known;
          const owner = this;
          const range = readRange.call(this) as { start: number; count: number };
          const view = {
            get start() {
              return range.start;
            },
            set start(start: number) {
              writeRange.call(owner, start, range.count);
            },
            get count() {
              return range.count;
            },
            set count(count: number) {
              writeRange.call(owner, range.start, count);
            },
          };
          drawRanges.set(this, view);
          return view;
        },
      });
    const index = Object.getOwnPropertyDescriptor(prototype, "index");
    const getIndex = Object.getOwnPropertyDescriptor(prototype, "getIndex");
    if (indexClasses && index?.get && getIndex?.value) {
      const read = index.get;
      Object.defineProperty(prototype, "index", {
        ...index,
        get() {
          return indexView(read.call(this));
        },
      });
      Object.defineProperty(prototype, "getIndex", {
        ...getIndex,
        value() {
          return indexView(getIndex.value.call(this));
        },
      });
    }
    retainGeometryViews(prototype);
    // three answers a missing attribute with undefined and the engine with null, so a game's
    // `getAttribute(name) === undefined` (a sway material picking its geometry) misread every
    // geometry as carrying it and the draw failed TN_NATIVE_ATTRIBUTE_MISSING. The engine may define
    // it on a shared base, so the method each class resolves is wrapped on that class.
    const read = (prototype as { getAttribute?: unknown }).getAttribute;
    if (typeof read === "function" && !undefinedOnMissing.has(read)) {
      const answer = function (this: unknown, name: string): unknown {
        return (read as (this: unknown, name: string) => unknown).call(this, name) ?? undefined;
      };
      undefinedOnMissing.add(answer);
      Object.defineProperty(prototype, "getAttribute", {
        configurable: true,
        enumerable: false,
        value: answer,
        writable: true,
      });
    }
    // The engine computes the tangents. Only the host can report three's missing-input diagnostic.
    const tangents = Object.getOwnPropertyDescriptor(prototype, "computeTangents");
    if (typeof tangents?.value === "function")
      Object.defineProperty(prototype, "computeTangents", {
        ...tangents,
        value() {
          if (tangents.value.call(this) === false)
            console.error(
              "THREE.BufferGeometry: .computeTangents() failed. Missing required attributes (index, position, normal or uv)",
            );
        },
      });
    // Each geometry class carries its own `attributes` accessor, so every one gets the view.
    Object.defineProperty(prototype, "attributes", {
      configurable: true,
      get(this: IGeometry) {
        const cached = attributeViews.get(this);
        if (cached !== undefined) return cached;
        const names = () => {
          const text = this.__attributeNames;
          const keys = Array.isArray(text) ? text : text === "" ? [] : text.split("\n");
          // A Proxy must supply JS own-key order, including integer indices before names.
          if (!keys.some((key) => /^\d/u.test(key))) return keys;
          return Object.keys(Object.fromEntries(keys.map((key) => [key, true])));
        };
        const view = new Proxy(
          {},
          {
            // getAttribute answers null for a missing name: one engine call, not two.
            get: (_, name) =>
              typeof name === "string" ? (this.getAttribute(name) ?? undefined) : undefined,
            has: (_, name) => typeof name === "string" && this.hasAttribute(name),
            set: (_, name, attribute) => {
              this.setAttribute(String(name), attribute);
              return true;
            },
            deleteProperty: (_, name) => {
              this.deleteAttribute(String(name));
              return true;
            },
            ownKeys: () => names(),
            // Object.keys asks for every name's descriptor: answer from the name list and read the
            // attribute only if the descriptor's getter runs.
            getOwnPropertyDescriptor: (_, name) =>
              typeof name === "string" && names().includes(name)
                ? {
                    get: () => this.getAttribute(name),
                    set: (attribute: unknown) => this.setAttribute(name, attribute),
                    enumerable: true,
                    configurable: true,
                  }
                : undefined,
          },
        );
        attributeViews.set(this, view);
        return view;
      },
    });
  }
}

// three's `shape.holes` is the plain array a game pushes paths into: each change writes the whole
// array through the native setter, so the geometry built from the shape sees it.
function defineShapeHoles(Shape: Constructor): void {
  const holeViews = new WeakMap<object, unknown[]>();
  const holes = Object.getOwnPropertyDescriptor(Shape.prototype, "holes");
  if (holes?.get === undefined || holes.set === undefined)
    throw new TypeError("TN_BROWSER_UNBOUND: Shape.holes needs the engine's getter and setter");
  Object.defineProperty(Shape.prototype, "holes", {
    configurable: true,
    get(this: object) {
      if (!holeViews.has(this)) {
        const shape = this;
        holeViews.set(
          this,
          new Proxy(holes.get?.call(this) as unknown[], {
            set(target, key, value) {
              // quality-allow: target is unknown[] accessed by PropertyKey inside Proxy handler.
              (target as unknown as Record<PropertyKey, unknown>)[key] = value;
              holes.set?.call(shape, [...target]);
              return true;
            },
          }),
        );
      }
      return holeViews.get(this);
    },
    set(this: object, value: unknown[]) {
      holes.set?.call(this, [...value]);
      holeViews.delete(this);
    },
  });
}

/**
 * three's abstract Material: the base the native material classes share for `instanceof` and its
 * default hooks. The engine compiles no WebGL program, so the hooks stay three's no-op defaults; a
 * bare Material has no native class and refuses construction.
 */
export class Material {
  constructor() {
    throw new Error("TN_NATIVE_MATERIAL_ABSTRACT: construct a concrete material class");
  }

  onBeforeCompile(): void {}

  // No program reads this key, and a strict build keeps no function source to stringify.
  customProgramCacheKey(): string {
    return "";
  }
}
// quality-allow: Material.prototype does not declare dynamic isMaterial property from Three.js class contract.
(Material.prototype as unknown as Prototype).isMaterial = true;

interface IRaycasterEngine {
  __lineThreshold: number;
  __pointsThreshold: number;
}

function bindThresholdGroup(
  owner: IRaycasterEngine,
  field: "__lineThreshold" | "__pointsThreshold",
  source?: Record<string, unknown>,
): Record<string, unknown> {
  const hasSource = source !== null && typeof source === "object";
  const group: Record<string, unknown> = hasSource ? { ...source } : {};
  if (hasSource && typeof source.threshold === "number") owner[field] = source.threshold;
  Object.defineProperty(group, "threshold", {
    configurable: true,
    enumerable: true,
    get: () => owner[field],
    set: (value: number) => {
      owner[field] = value;
    },
  });
  return group;
}

function makeRaycasterParams(
  owner: IRaycasterEngine,
  initial?: Record<string, unknown>,
): Record<string, unknown> {
  const src = initial !== null && typeof initial === "object" ? initial : undefined;
  let line = bindThresholdGroup(
    owner,
    "__lineThreshold",
    src?.Line as Record<string, unknown> | undefined,
  );
  let points = bindThresholdGroup(
    owner,
    "__pointsThreshold",
    src?.Points as Record<string, unknown> | undefined,
  );
  const params: Record<string, unknown> = {
    ...Object.fromEntries([
      ["Mesh", src?.Mesh ?? {}],
      ["Line", line],
      ["LOD", src?.LOD ?? {}],
      ["Points", points],
      ["Sprite", src?.Sprite ?? {}],
    ]),
    ...(src ?? {}),
  };
  Object.defineProperty(params, "Line", {
    configurable: true,
    enumerable: true,
    get: () => line,
    set: (next: Record<string, unknown>) => {
      line = bindThresholdGroup(owner, "__lineThreshold", next);
    },
  });
  Object.defineProperty(params, "Points", {
    configurable: true,
    enumerable: true,
    get: () => points,
    set: (next: Record<string, unknown>) => {
      points = bindThresholdGroup(owner, "__pointsThreshold", next);
    },
  });
  return params;
}

// three's `raycaster.params` (`{ Mesh, Line: { threshold }, LOD, Points: { threshold }, Sprite }`),
// live-bound to the engine's line and points thresholds on both Wasm and V8.
function defineRaycasterParams(Raycaster: Constructor): void {
  // A ray can visit any descendant, including meshes linked entirely in C++.
  for (const method of ["intersectObject", "intersectObjects"]) {
    const original = Object.getOwnPropertyDescriptor(Raycaster.prototype, method);
    if (!original?.value) continue;
    Object.defineProperty(Raycaster.prototype, method, {
      ...original,
      value(this: object, ...args: unknown[]) {
        if (geometryOwners.size || materialOwners.size) {
          const selected = args[0] as { geometry?: object; isLOD?: boolean } | undefined;
          if (method === "intersectObject" && args[1] === false && !selected?.isLOD) {
            if (selected) syncSlots(selected);
            const geometry = geometryOwners.size ? selected?.geometry : undefined;
            if (geometry) syncGeometryViews(geometry);
          } else {
            syncMaterialLists();
            syncGeometryViews();
          }
        }
        return original.value.apply(this, args);
      },
    });
  }
  const views = new WeakMap<object, Record<string, unknown>>();
  Object.defineProperty(Raycaster.prototype, "params", {
    configurable: true,
    get(this: IRaycasterEngine) {
      let view = views.get(this);
      if (view === undefined) {
        view = makeRaycasterParams(this);
        views.set(this, view);
      }
      return view;
    },
    set(this: IRaycasterEngine, value: Record<string, unknown>) {
      views.set(this, makeRaycasterParams(this, value));
    },
  });
}

// Three mutates the same view on subsequent setViewOffset and clearViewOffset calls.
function defineCameraView(camera: Constructor): void {
  const proto = camera.prototype as Prototype;
  if (!("__hasView" in proto)) return;
  const fields = ["enabled", "fullWidth", "fullHeight", "offsetX", "offsetY", "width", "height"];
  const views = new WeakMap<object, Prototype>();
  const assigned = new WeakSet<object>();
  // A copy or assignment replaces the view. Previously returned objects keep their old values.
  function detach(owner: Prototype) {
    const view = views.get(owner);
    if (view && !assigned.has(owner)) {
      for (const field of fields)
        Object.defineProperty(view, field, { value: view[field], writable: true });
    }
    assigned.delete(owner);
    views.delete(owner);
  }
  function publish(owner: Prototype) {
    if (!assigned.has(owner)) return;
    const view = views.get(owner);
    if (view) for (const field of fields) owner[`__view_${field}`] = view[field];
  }
  Object.defineProperty(proto, "view", {
    configurable: true,
    get(this: Prototype) {
      if (!this.__hasView) return null;
      let view = views.get(this);
      if (!view) {
        view = {};
        for (const field of fields) {
          const key = `__view_${field}`;
          Object.defineProperty(view, field, {
            configurable: true,
            enumerable: true,
            get: () => this[key],
            set: (value) => {
              this[key] = value;
            },
          });
        }
        views.set(this, view);
      }
      return view;
    },
    set(this: Prototype, view: Prototype | null) {
      detach(this);
      this.__hasView = view !== null;
      if (view) {
        views.set(this, view);
        assigned.add(this);
        publish(this);
      }
    },
  });
  // An assigned object stays the caller's own mutable object. Marshal it only at camera calls.
  for (const name of [
    "copy",
    "clone",
    "updateProjectionMatrix",
    "setFocalLength",
    "setViewOffset",
    "clearViewOffset",
  ]) {
    const call = proto[name];
    if (typeof call !== "function") continue;
    Object.defineProperty(proto, name, {
      configurable: true,
      writable: true,
      value(this: Prototype, ...args: unknown[]) {
        if (name === "copy") {
          publish(args[0] as Prototype);
          detach(this);
        } else publish(this);
        const result = Reflect.apply(call, this, args);
        if (assigned.has(this) && (name === "setViewOffset" || name === "clearViewOffset")) {
          const view = views.get(this);
          if (view) for (const field of fields) view[field] = this[`__view_${field}`];
        }
        return result;
      },
    });
  }
}

// The ABI transfers a numeric snapshot. Three keeps a Float32Array alive until Skeleton.init.
function defineSkeletonPalette(skeleton: Constructor): void {
  const proto = skeleton.prototype as Prototype;
  const read = Object.getOwnPropertyDescriptor(proto, "boneMatrices")?.get;
  if (!read) return;
  const palettes = new WeakMap<object, { version: number; array: Float32Array }>();
  const palette = function (this: object) {
    const version = (this as { __paletteVersion: number }).__paletteVersion;
    const held = palettes.get(this);
    if (held && held.version === version) return held.array;
    const values = read.call(this) as ArrayLike<number>;
    if (held && held.array.length === values.length) {
      held.array.set(values);
      held.version = version;
      return held.array;
    }
    const array = new Float32Array(values);
    palettes.set(this, { version, array });
    return array;
  };
  Object.defineProperty(proto, "boneMatrices", { configurable: true, get: palette });
  for (const name of ["update", "init"]) {
    const call = proto[name];
    if (typeof call !== "function") continue;
    Object.defineProperty(proto, name, {
      configurable: true,
      writable: true,
      value(this: object, ...args: unknown[]) {
        const result = Reflect.apply(call, this, args);
        if (name === "init") palettes.delete(this);
        else if (palettes.has(this)) palette.call(this);
        return result;
      },
    });
  }
}

/** The engine copies the graph. Each facade keeps its game-owned JS values on the wrappers. */
export function createGraphMetadata() {
  const userData = new WeakMap<object, unknown>();
  // `animations` is the game's too: three gives every Object3D an empty clip list it may fill.
  const animations = new WeakMap<object, unknown>();
  // Fast-path flag: skip subtree walks on clone/copy when no graph node has touched userData/animations.
  let graphMetaTouched = false;
  const copyUserData = (from: object, to: object, deep: boolean): void => {
    if (from === to) return;
    if (!userData.has(from)) {
      userData.delete(to);
      return;
    }
    const raw = userData.get(from);
    userData.set(to, deep ? JSON.parse(JSON.stringify(raw)) : raw);
  };
  const copyAnimations = (from: object, to: object): void => {
    if (from === to) return;
    if (!animations.has(from)) {
      animations.delete(to);
      return;
    }
    const raw = animations.get(from);
    animations.set(to, Array.isArray(raw) ? raw.slice() : raw);
  };
  type Graph = {
    isLOD?: boolean;
    children?: object[];
    levels?: { object: object }[];
    isSpotLight?: boolean;
    target?: Graph;
    shadow?: { camera?: Graph };
  };
  const copiedChildren = (from: Graph, to: Graph, recursive: boolean) => {
    // LOD.addLevel sorts levels, but adds children in the order they were cloned.
    if (to.isLOD && from.isLOD) return (from.levels ?? []).map((level) => level.object);
    return recursive ? (from.children ?? []) : [];
  };
  // SpotLight.copy clones both of these graphs even when the light's children are omitted.
  const syncSpotMetadata = (from: Graph, to: Graph, deep: boolean): void => {
    if (!from.isSpotLight || !to.isSpotLight) return;
    if (from.target && to.target) syncGraphMeta(from.target, to.target, true, deep);
    const camera = from.shadow?.camera;
    const copy = to.shadow?.camera;
    if (camera && copy) syncGraphMeta(camera, copy, true, deep);
  };
  const syncGraphMeta = (from: Graph, to: Graph, recursive: boolean, deep = true): void => {
    if (from === to || !graphMetaTouched) return;
    copyUserData(from, to, deep);
    copyAnimations(from, to);
    syncSpotMetadata(from, to, deep);
    const src = copiedChildren(from, to, recursive);
    if (!src.length) return;
    const dst = to.children ?? [];
    const offset = dst.length - src.length;
    if (offset < 0) return;
    for (const [index, child] of src.entries()) {
      const copy = dst[offset + index];
      if (copy) syncGraphMeta(child, copy, true, deep);
    }
  };

  // Only engine-created copies get metadata. A childadded listener may insert other children.
  type Receiver = Graph & {
    addEventListener(type: string, fn: (event: { child: Graph }) => void): void;
    removeEventListener(type: string, fn: (event: { child: Graph }) => void): void;
  };
  let active: ((event: { child: Graph }) => void) | undefined;
  const wrapCopy = (prototype: object) => {
    const original = Object.getOwnPropertyDescriptor(prototype, "copy")?.value;
    if (typeof original !== "function") return;
    Object.defineProperty(prototype, "copy", {
      value(this: Receiver, ...args: unknown[]) {
        const source = args[0] as Graph;
        if (!graphMetaTouched || !source || (source === this && !source.isSpotLight))
          return original.apply(this, args);
        const snapshot = {};
        copyUserData(source, snapshot, true);
        copyAnimations(source, snapshot);
        const children = [...copiedChildren(source, this, Boolean(args[1] ?? true))];
        // SpotLight.copy clones these after Object3D.copy, including for shallow self-copy.
        if (source.isSpotLight && this.isSpotLight && source.target && source.shadow?.camera) {
          children.push(source.target, source.shadow.camera);
        }
        let index = 0;
        const publish = () => {
          copyUserData(snapshot, this, false);
          copyAnimations(snapshot, this);
        };
        const onChild = ({ child }: { child: Graph }) => {
          if (active !== onChild) return;
          if (!index) publish();
          const from = children[index++];
          if (from) syncGraphMeta(from, child, true);
        };
        const previous = active;
        if (children.length) this.addEventListener("__tnCopyChild", onChild);
        active = onChild;
        try {
          const result = original.apply(this, args);
          if (!index) publish();
          return result;
        } finally {
          active = previous;
          if (children.length) this.removeEventListener("__tnCopyChild", onChild);
        }
      },
    });
  };
  // The engine clones a LightShadow's camera recursively. Mirror just the camera
  // graph's game metadata using the same rules as a direct Object3D.clone().
  // Three finishes camera.clone() before assigning any destination shadow properties.
  // Stage the JSON copies in clone order. An invalid descendant aborts before the ABI call.
  const snapshotCamera = (source: Graph): Graph => {
    const snapshot: Graph = {};
    copyAnimations(source, snapshot);
    copyUserData(source, snapshot, true);
    snapshot.children = copiedChildren(source, source, true).map(snapshotCamera);
    return snapshot;
  };
  const wrapShadowCopies = (prototype: object) => {
    type Shadow = { camera?: Graph | null };
    // C++ selects the retained node IDs. Each wrapper keeps only the corresponding
    // JS values alive, including callbacks that capture their own shadow.
    let next = 0;
    const nodes = new WeakMap<object, Map<number, unknown>>();
    const readers: (() => number | null)[] = [];
    for (const key of ["biasNode", "filterNode", "shadowNode"]) {
      const slot = Object.getOwnPropertyDescriptor(prototype, key);
      if (!slot?.get || !slot.set) continue;
      const { get, set } = slot;
      readers.push(get);
      Object.defineProperty(prototype, key, {
        get(this: object) {
          const id = get.call(this);
          return id === null ? null : nodes.get(this)?.get(id);
        },
        set(this: object, value: unknown) {
          const old = get.call(this);
          const id = value === null ? null : ++next;
          set.call(this, id);
          const held = nodes.get(this) ?? new Map<number, unknown>();
          held.delete(old);
          if (id !== null) held.set(id, value);
          nodes.set(this, held);
        },
      });
    }
    for (const method of ["copy", "clone"]) {
      const original = Object.getOwnPropertyDescriptor(prototype, method)?.value;
      if (typeof original !== "function") continue;
      Object.defineProperty(prototype, method, {
        value(this: Shadow, ...args: unknown[]) {
          const source = method === "copy" ? (args[0] as Shadow | undefined) : this;
          const camera = graphMetaTouched && source?.camera;
          const before = camera && snapshotCamera(camera);
          const result = original.apply(this, args) as Shadow;
          if (source && (nodes.has(source) || nodes.has(result))) {
            const pool = new Map([...(nodes.get(source) ?? []), ...(nodes.get(result) ?? [])]);
            const held = new Map<number, unknown>();
            for (const read of readers) {
              const id = read.call(result);
              if (id !== null) held.set(id, pool.get(id));
            }
            nodes.set(result, held);
          }
          if (before && result.camera) syncGraphMeta(before, result.camera, true, false);
          return result;
        },
      });
    }
  };
  // Apply built-in mutations to a private copy. A splice can transiently duplicate
  // an element or leave holes: only its final order may reach the engine.
  type ChildEdit = (apply: (next: object[]) => unknown) => unknown;
  const edits = new WeakMap<object[], ChildEdit>();
  const mutators = new Map<PropertyKey, (...args: unknown[]) => unknown>();
  for (const name of [
    "copyWithin",
    "fill",
    "pop",
    "push",
    "reverse",
    "shift",
    "sort",
    "splice",
    "unshift",
  ]) {
    const method = Reflect.get(Array.prototype, name);
    mutators.set(name, function (this: object[], ...args: unknown[]) {
      const edit = edits.get(this);
      if (!edit) return Reflect.apply(method, this, args);
      return edit((next) => Reflect.apply(method, next, args));
    });
  }
  // The child receives added/removed before parent listeners run. Even inside those
  // callbacks an old array reference must see the order C++ has already published.
  const wrapChildren = (prototype: object, cached?: (owner: object) => unknown) => {
    const slot = Object.getOwnPropertyDescriptor(prototype, "children");
    const read = slot?.get;
    if (!read) return;
    const views = new WeakMap<object, object[]>();
    Object.defineProperty(prototype, "children", {
      ...slot,
      get(this: { __hierarchyRevision?: number; __tnSetChildren(items: object[]): void }) {
        const prior = views.get(this);
        if (prior && !cached) return prior;
        // Keep the original getter and its browser cache, counters and diagnostic bypass.
        const initial = read.call(this) as object[];
        if (!Array.isArray(initial)) return initial;
        if (prior) return prior;
        // Wasm checks the hierarchy word in place. Native can reuse a snapshot within
        // a revision, but the view must not pin a removed subtree between reads.
        let revision = cached ? undefined : this.__hierarchyRevision;
        let snapshot = revision === undefined ? undefined : new WeakRef(initial);
        const current = (): object[] => {
          if (cached) return (cached(this) ?? read.call(this)) as object[];
          const now = this.__hierarchyRevision;
          const known = now === revision ? snapshot?.deref() : undefined;
          if (known) return known;
          const items = read.call(this) as object[];
          revision = now;
          if (now !== undefined) snapshot = new WeakRef(items);
          return items;
        };
        const edit: ChildEdit = (apply) => {
          const next = current().slice();
          const result = apply(next);
          this.__tnSetChildren(next);
          snapshot = undefined;
          return result === next ? view : result;
        };
        const view: object[] = new Proxy<object[]>([], {
          get: (_, key, receiver) => mutators.get(key) ?? Reflect.get(current(), key, receiver),
          has: (_, key) => Reflect.has(current(), key),
          ownKeys: () => Reflect.ownKeys(current()),
          getOwnPropertyDescriptor: (_, key) => Reflect.getOwnPropertyDescriptor(current(), key),
          set: (_, key, value) => {
            if (typeof key !== "string" || (key !== "length" && !/^(0|[1-9]\d*)$/u.test(key)))
              return false;
            edit((next) => {
              if (Number(key === "length" ? value : key) > next.length)
                throw new RangeError("Object3D.children requires a dense list");
              return Reflect.set(next, key, value);
            });
            return true;
          },
          defineProperty: () => false,
          deleteProperty: () => false,
          preventExtensions: () => false,
        });
        edits.set(view, edit);
        views.set(this, view);
        return view;
      },
    });
  };
  return {
    wrapChildren,
    wrapShadowCopies,
    wrapCopy,
    copyUserData,
    syncGraphMeta,
    userData: (graphNode: boolean): PropertyDescriptor => ({
      configurable: true,
      get(this: object) {
        if (graphNode) graphMetaTouched = true;
        if (!userData.has(this)) userData.set(this, {});
        return userData.get(this);
      },
      set(this: object, value: unknown) {
        if (graphNode) graphMetaTouched = true;
        userData.set(this, value);
      },
    }),
    animations: {
      configurable: true,
      get(this: object) {
        graphMetaTouched = true;
        if (!animations.has(this)) animations.set(this, []);
        return animations.get(this);
      },
      set(this: object, value: unknown) {
        graphMetaTouched = true;
        animations.set(this, value);
      },
    },
  };
}

// LOD owns the order in C++. Keep the array and surviving records live for game listeners.
function defineLevelView(lod: Constructor) {
  const proto = lod.prototype;
  const read = Object.getOwnPropertyDescriptor(proto, "levels")?.get;
  if (!read) return;
  type Level = { object: object; distance: number; hysteresis: number };
  const views = new WeakMap<object, { array: Level[]; refresh(): void }>();
  const changing = new WeakSet<object>();
  Object.defineProperty(proto, "levels", {
    configurable: true,
    get(this: object) {
      const prior = views.get(this);
      if (prior) return prior.array;
      const records: Level[] = [];
      const wrap = (entry: Level): Level => {
        const view = new Proxy(entry, {
          set: (target, key, value) => {
            if (key === "distance" || key === "hysteresis" || key === "object") {
              if (changing.has(this)) refresh();
              const index = records.indexOf(view);
              if (index >= 0) {
                const next = { ...target, [key]: value };
                proto.__tnSetLevel.call(this, index, next.object, next.distance, next.hysteresis);
              }
            }
            return Reflect.set(target, key, value);
          },
        });
        return view;
      };
      const refresh = () => {
        const next = read.call(this) as Level[];
        // Equal entries insert after their peers and are removed from the front.
        const shrinking = next.length < records.length;
        const step = shrinking ? -1 : 1;
        let j = shrinking ? records.length - 1 : 0;
        for (let i = shrinking ? next.length - 1 : 0; i >= 0 && i < next.length; i += step) {
          const level = next[i];
          while (level && records[j]) {
            const prior = records[j];
            if (
              prior &&
              prior.object === level.object &&
              prior.distance === level.distance &&
              prior.hysteresis === level.hysteresis
            ) {
              next[i] = prior;
              j += step;
              break;
            }
            if (!shrinking) break;
            j += step;
          }
        }
        records.splice(
          0,
          records.length,
          ...next.map((item) => (records.includes(item) ? item : wrap(item))),
        );
      };
      refresh();
      const array = new Proxy(records, {
        get: (items, key, receiver) => {
          if (changing.has(this)) refresh();
          return Reflect.get(items, key, receiver);
        },
      });
      views.set(this, { array, refresh });
      return array;
    },
  });
  for (const name of ["addLevel", "removeLevel", "copy"]) {
    const method = Object.getOwnPropertyDescriptor(proto, name)?.value;
    if (!method) continue;
    Object.defineProperty(proto, name, {
      value(this: object, ...args: unknown[]) {
        const nested = changing.has(this);
        changing.add(this);
        try {
          return method.apply(this, args);
        } finally {
          if (!nested) changing.delete(this);
          views.get(this)?.refresh();
        }
      },
    });
  }
}

// A caller can replace a slot through its original array, bypassing the mesh setter.
const materialOwners = new Set<WeakRef<object>>();
const suppliedMaterials = new WeakMap<
  object,
  {
    ref: WeakRef<object>;
    list: unknown[];
    sent: unknown[];
    write: (this: object, value: unknown[]) => void;
  }
>();

function syncSlots(owner: object) {
  const entry = suppliedMaterials.get(owner);
  if (!entry) return;
  const { list, sent, write } = entry;
  if (list.length === sent.length && sent.every((item, i) => list[i] === item)) return;
  write.call(owner, list);
  entry.sent = list.slice();
}

export function syncMaterialLists() {
  for (const ref of materialOwners) {
    const owner = ref.deref();
    if (owner) syncSlots(owner);
    else materialOwners.delete(ref);
  }
}

function forgetSlots(owner: object) {
  const entry = suppliedMaterials.get(owner);
  if (entry) {
    materialOwners.delete(entry.ref);
    suppliedMaterials.delete(owner);
  }
}

// The ABI returns material slots by value. A Sprite shares the source array on copy,
// while a Mesh gets an independent array referencing the same material objects.
function defineRenderableViews(meshes: readonly Constructor[], sprite?: Constructor) {
  type Slots = { view: unknown[]; owners: Map<WeakRef<object>, (value: unknown[]) => void> };
  const materials = new WeakMap<object, Slots>();
  const generations = new WeakMap<object, object>();
  for (const ctor of sprite ? [...meshes, sprite] : meshes) {
    const proto = ctor.prototype;
    syncAfterRenderHook(proto);
    const slots = Object.getOwnPropertyDescriptor(proto, "material");
    const copy = Object.getOwnPropertyDescriptor(proto, "copy");
    if (!slots?.get || !slots.set || !copy?.value) continue;
    const { get, set } = slots;
    function retain(this: object, list: unknown[]) {
      forgetSlots(this);
      materials.delete(this);
      const ref = new WeakRef(this);
      suppliedMaterials.set(this, {
        ref,
        list,
        sent: list.slice(),
        write: set as (value: unknown[]) => void,
      });
      materialOwners.add(ref);
    }
    Object.defineProperty(proto, "__tnRetainMaterials", { value: retain, configurable: true });
    function attach(owner: object, group: Slots) {
      materials.set(owner, group);
      group.owners.set(new WeakRef(owner), set);
    }
    Object.defineProperty(proto, "material", {
      ...slots,
      get(this: object) {
        const supplied = suppliedMaterials.get(this);
        if (supplied) return supplied.list;
        const prior = materials.get(this);
        if (prior) return prior.view;
        const array = get.call(this);
        if (!Array.isArray(array)) return array;
        const owners: Slots["owners"] = new Map();
        const view = new Proxy(array, {
          set(target, key, value) {
            if (!Reflect.set(target, key, value)) return false;
            for (const [ref, write] of owners) {
              const owner = ref.deref();
              if (!owner || materials.get(owner)?.view !== view) owners.delete(ref);
              else write.call(owner, target);
            }
            return true;
          },
        });
        attach(this, { view, owners });
        return view;
      },
      set(this: object, value: unknown) {
        set.call(this, value);
        if (Array.isArray(value)) retain.call(this, value);
        else {
          forgetSlots(this);
          materials.delete(this);
        }
      },
    });
    const clone = Object.getOwnPropertyDescriptor(proto, "clone");
    if (clone?.value)
      Object.defineProperty(proto, "clone", {
        ...clone,
        value(this: object, ...args: unknown[]) {
          syncSlots(this);
          return clone.value.apply(this, args);
        },
      });
    const vertex = Object.getOwnPropertyDescriptor(proto, "getVertexPosition");
    if (vertex?.value) {
      Object.defineProperty(proto, "getVertexPosition", {
        ...vertex,
        value(this: { geometry?: object }, ...args: unknown[]) {
          if (geometryOwners.size && this.geometry) syncGeometryViews(this.geometry);
          return vertex.value.apply(this, args);
        },
      });
    }
    const update = Object.getOwnPropertyDescriptor(proto, "updateMorphTargets");
    if (update?.value && ctor !== sprite) {
      Object.defineProperty(proto, "updateMorphTargets", {
        ...update,
        value(this: { __dictionaryRevision: number; geometry?: object }) {
          if (this.geometry) syncGeometryViews(this.geometry);
          const prior = this.__dictionaryRevision;
          const result = update.value.call(this);
          if (prior !== this.__dictionaryRevision) generations.set(this, {});
          return result;
        },
      });
    }
    const weights = Object.getOwnPropertyDescriptor(proto, "morphTargetInfluences");
    if (weights?.get && weights.set) {
      const read = weights.get;
      Object.defineProperty(proto, "morphTargetInfluences", {
        ...weights,
        get(this: object) {
          const live = read.call(this);
          if (!Array.isArray(live)) return live;
          const generation = generations.get(this);
          return new Proxy(live.slice(), {
            set: (target, key, value) => {
              if (generations.get(this) === generation && !Reflect.set(live, key, value))
                return false;
              return Reflect.set(target, key, value);
            },
          });
        },
        set(this: object, value: unknown) {
          weights.set?.call(this, value);
          generations.set(this, {});
        },
      });
    }
    Object.defineProperty(proto, "copy", {
      ...copy,
      value(this: object, source: object, ...args: unknown[]) {
        syncSlots(source);
        const result = copy.value.call(this, source, ...args);
        forgetSlots(this);
        generations.set(this, {});
        if (ctor === sprite) {
          const value = (source as { material?: unknown }).material;
          if (Array.isArray(value) && suppliedMaterials.has(source)) {
            retain.call(this, value);
            return result;
          }
          const group = Array.isArray(value) && materials.get(source);
          if (group) {
            if (group !== materials.get(this)) attach(this, group);
            return result;
          }
        }
        materials.delete(this);
        return result;
      },
    });
  }
}

// A copied dictionary is a new record. Retained views from before a copy no longer write through.
function defineMorphDictionary(ctor: Constructor) {
  const prototype = ctor.prototype;
  const field = Object.getOwnPropertyDescriptor(prototype, "morphTargetDictionary");
  if (!field?.get || !field.set) return;
  const { get, set } = field;
  type Mesh = { readonly __dictionaryRevision: number };
  const held = new WeakMap<Mesh, { revision: number; view: object }>();
  Object.defineProperty(prototype, "morphTargetDictionary", {
    ...field,
    get(this: Mesh) {
      let revision = this.__dictionaryRevision;
      const cached = held.get(this);
      if (cached && cached.revision === revision) return cached.view;
      const names = get.call(this);
      if (names === undefined) return undefined;
      const sync = () => {
        if (this.__dictionaryRevision !== revision) return;
        set.call(this, names);
        revision = this.__dictionaryRevision;
        held.set(this, { revision, view });
      };
      const view: object = new Proxy(names, {
        defineProperty(target, key, descriptor) {
          const changed = Reflect.defineProperty(target, key, descriptor);
          if (changed) sync();
          return changed;
        },
        deleteProperty(target, key) {
          const changed = Reflect.deleteProperty(target, key);
          if (changed) sync();
          return changed;
        },
      });
      held.set(this, { revision, view });
      return view;
    },
  });
}

// The ABI copies numeric arrays. Both reads must expose one JS array until C++ rebuilds the cache.
function defineCurveCache(ctor: Constructor) {
  const prototype = ctor.prototype;
  const field = Object.getOwnPropertyDescriptor(prototype, "cacheArcLengths");
  const method = Object.getOwnPropertyDescriptor(prototype, "getLengths");
  if (!field?.get || !method?.value) return;
  const read = field.get;
  const held = new WeakMap<object, { revision: number; array: number[] }>();
  type Curve = { readonly __arcRevision: number; __editArcLengths(values: number[]): void };
  function expose(curve: Curve, array: number[] | null) {
    if (array === null) return null;
    const revision = curve.__arcRevision;
    const cached = held.get(curve);
    if (cached && cached.revision === revision) return cached.array;
    // A retained array from an earlier revision must not overwrite a recomputed cache.
    function sync() {
      if (curve.__arcRevision !== revision) return;
      const snapshot = Array.from(values, Number);
      if (curve.__arcRevision === revision) curve.__editArcLengths(snapshot);
    }
    const values = array;
    const view = new Proxy(values, {
      defineProperty(target, key, descriptor) {
        const changed = Reflect.defineProperty(target, key, descriptor);
        if (changed) sync();
        return changed;
      },
      deleteProperty(target, key) {
        const changed = Reflect.deleteProperty(target, key);
        if (changed) sync();
        return changed;
      },
    });
    held.set(curve, { revision, array: view });
    return view;
  }
  Object.defineProperty(prototype, "cacheArcLengths", {
    ...field,
    get(this: Curve) {
      return expose(this, read.call(this));
    },
  });
  Object.defineProperty(prototype, "getLengths", {
    ...method,
    value(this: Curve, ...args: unknown[]) {
      return expose(this, method.value.apply(this, args));
    },
  });
}

// Only plain dimension records cross as Texture options. Pixel buffers, canvases
// and image hosts keep their existing upload paths.
export function dimensionImage(image: unknown): image is object {
  if (!image || typeof image !== "object" || Object.getPrototypeOf(image) !== Object.prototype)
    return false;
  const keys = Reflect.ownKeys(image);
  return (
    keys.includes("width") &&
    keys.includes("height") &&
    keys.every(
      (key) =>
        (key === "width" || key === "height" || key === "depth") &&
        typeof Object.getOwnPropertyDescriptor(image, key)?.value === "number",
    )
  );
}

// Texture.copy changes the C++ Source handle. Only image payloads that cannot
// cross the ABI (typed arrays, host images and their original identity) live here.
export function createTextureImages() {
  const cells = new WeakMap<object, { data: unknown }>();
  function set(texture: object, image: unknown) {
    const cell = cells.get(texture);
    if (cell) cell.data = image;
    else cells.set(texture, { data: image });
  }
  function install(
    prototype: object,
    transferred: (from: object, to: object) => void,
    publish: (from: object) => void,
  ) {
    const field = Object.getOwnPropertyDescriptor(prototype, "source");
    const image = Object.getOwnPropertyDescriptor(prototype, "image");
    const clone = Object.getOwnPropertyDescriptor(prototype, "clone");
    const copy = Object.getOwnPropertyDescriptor(prototype, "copy");
    const read = field?.get;
    function share(from: object, to: object) {
      const cell = cells.get(from);
      if (cell) cells.set(to, cell);
      else cells.delete(to);
      transferred(from, to);
    }
    if (read && field?.configurable)
      Object.defineProperty(prototype, "source", {
        ...field,
        get(this: object) {
          const source = read.call(this);
          const cell = cells.get(this);
          if (cell && !Object.hasOwn(source, "data"))
            Object.defineProperty(source, "data", {
              configurable: true,
              enumerable: true,
              get: () => cell.data,
              set: (value) => {
                cell.data = value;
              },
            });
          return source;
        },
      });
    Object.defineProperty(prototype, "image", {
      configurable: true,
      get(this: object) {
        const cell = cells.get(this);
        return cell ? cell.data : image?.get?.call(this);
      },
      set(this: object, value: unknown) {
        set(this, value);
      },
    });
    // A held typed array can change without a setter. Send its current pixels
    // before the C++ clone dirties the shared Source. Copy uses needsUpdate.
    if (clone?.value)
      Object.defineProperty(prototype, "clone", {
        ...clone,
        value(this: object) {
          publish(this);
          const result = clone.value.call(this);
          share(this, result);
          return result;
        },
      });
    if (copy?.value)
      Object.defineProperty(prototype, "copy", {
        ...copy,
        value(this: object, from: object) {
          // Three switches Source before it serializes userData. Only a successful
          // serialization publishes the pixels and increments the two versions.
          const result = copy.value.call(this, from, true);
          share(from, this);
          if ("userData" in from)
            Reflect.set(this, "userData", JSON.parse(JSON.stringify(from.userData)));
          Reflect.set(this, "needsUpdate", true);
          return result;
        },
      });
  }
  return {
    install,
    set,
    get: (texture: object) => cells.get(texture)?.data,
    has: (texture: object) => cells.has(texture),
  };
}

// The engine copies the ordered image references. Keep canvas and typed-array
// wrappers alive only through the texture's public array, including repeated levels.
function retainFrameMipmaps(prototype: object) {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "mipmaps");
  if (!descriptor?.get || !descriptor.set) return;
  const { get, set } = descriptor;
  const views = new WeakMap<object, object[]>();
  const ids = new WeakMap<object, number>();
  let sequence = 0;
  function id(image: object) {
    if (!ids.has(image)) ids.set(image, ++sequence);
    return ids.get(image) as number;
  }
  function publish(texture: object, images: object[]) {
    set.call(texture, images.map(id));
    views.set(texture, images);
  }
  function read(texture: object, images: object[]) {
    const entries = new Map(images.map((image) => [id(image), image] as const));
    const result = Array.from(get.call(texture) as number[], (key) => {
      const image = entries.get(key);
      if (!image) throw new Error("TN_FRAMEBUFFER_MIPMAP: missing image reference");
      return image;
    });
    views.set(texture, result);
    return result;
  }
  Object.defineProperty(prototype, "mipmaps", {
    ...descriptor,
    get(this: object) {
      const held = views.get(this);
      if (!held) return read(this, []);
      publish(this, held);
      return held;
    },
    set(this: object, images: object[]) {
      publish(this, images);
    },
  });
  for (const method of ["copy", "clone"]) {
    const field = Object.getOwnPropertyDescriptor(prototype, method);
    if (!field?.value) continue;
    Object.defineProperty(prototype, method, {
      ...field,
      value(this: object, ...args: object[]) {
        const source = method === "clone" ? this : args[0];
        const images = source && views.get(source);
        if (source && images) publish(source, images);
        const result = field.value.apply(this, args);
        read(result, images ?? []);
        return result;
      },
    });
  }
}

// Clones share the Source and its live dimensions, even when a caller first reads source.data.
export function defineStorageImages(classes: Readonly<Record<string, unknown>>) {
  type Source = { readonly __storageSize?: (number | undefined)[] };
  type Storage = { readonly source: Source };
  const ctor = classes.Source as Constructor | undefined;
  if (!ctor || !Object.hasOwn(ctor.prototype, "__storageSize")) return;
  const images = new WeakMap<Source, object>();
  function image(source: Source, framebuffer: boolean) {
    const prior = images.get(source);
    if (prior) return prior;
    const size = source.__storageSize;
    if (!size) return undefined;
    const view = {};
    for (const [index, key] of ["width", "height", "depth"].slice(0, size.length).entries())
      Object.defineProperty(view, key, {
        enumerable: true,
        get: () => source.__storageSize?.[index],
        ...(framebuffer
          ? {
              set: (value: number) =>
                Reflect.set(source, index === 0 ? "__tnFrameWidth" : "__tnFrameHeight", value),
            }
          : {}),
      });
    images.set(source, view);
    return view;
  }
  for (const name of ["StorageTexture", "Storage3DTexture", "DepthTexture", "FramebufferTexture"]) {
    const framebuffer = name === "FramebufferTexture";
    const cls = classes[name] as Constructor | undefined;
    if (!cls) continue;
    if (framebuffer) retainFrameMipmaps(cls.prototype);
    const field = Object.getOwnPropertyDescriptor(cls.prototype, "source");
    if (!field?.get) continue;
    const read = field.get;
    Object.defineProperties(cls.prototype, {
      source: {
        ...field,
        get(this: Storage) {
          const source = read.call(this) as Source;
          if (!Object.hasOwn(source, "data"))
            Object.defineProperty(source, "data", {
              configurable: true,
              enumerable: true,
              get: () => image(source, framebuffer),
            });
          return source;
        },
      },
      image: {
        configurable: true,
        get(this: Storage) {
          return image(this.source, framebuffer);
        },
      },
      width: {
        configurable: true,
        get(this: Storage) {
          return this.source.__storageSize?.[0] ?? 0;
        },
      },
      height: {
        configurable: true,
        get(this: Storage) {
          return this.source.__storageSize?.[1] ?? 0;
        },
      },
      depth: {
        configurable: true,
        get(this: Storage) {
          return this.source.__storageSize?.[2] ?? 0;
        },
      },
      isTexture: { configurable: true, value: true },
    });
  }
}

// The engine retains Plane objects. Keep the public array identity across reads, including
// arrays assigned by the caller, whose in-place edits are published on the next read.
const planeSync = new WeakMap<object, () => void>();
const planeSurfaces = new WeakSet<object>();
function defineClippingPlanes(group: Constructor, material = false): void {
  const proto = group.prototype as Prototype;
  if (planeSurfaces.has(proto)) return;
  const key = Object.hasOwn(proto, "__tnMaterialPlanes") ? "__tnMaterialPlanes" : "clippingPlanes";
  const field = Object.getOwnPropertyDescriptor(proto, key);
  const read = field?.get;
  const write = field?.set;
  if (!read || !write) return;
  planeSurfaces.add(proto);
  const views = new WeakMap<object, { array: object[]; sent: object[] }>();
  const same = (a: object[], b: object[]) => a.length === b.length && b.every((p, i) => p === a[i]);
  // Array splice/shift and callers resizing before filling can leave temporary holes.
  const complete = (array: object[]) => {
    for (let i = 0; i < array.length; ++i) if (!Object.hasOwn(array, i)) return false;
    return true;
  };
  let warned = false;
  const publish = (owner: object, array: object[]) => {
    // An assigned array can already contain holes. Retain its present planes in order,
    // keeping explicit undefined entries for the binding to reject. The view keeps the holes.
    const sent: object[] = [];
    for (let i = 0; i < array.length; ++i)
      if (Object.hasOwn(array, i)) sent.push(array[i] as object);
    write.call(owner, sent);
    views.set(owner, { array, sent });
    if (material) {
      // The raw assigned array is not a proxy. Publish edits before an engine copy,
      // including one to a different material class, without reading an unchanged list.
      planeSync.set(owner, () => {
        if (!complete(array)) throw new TypeError("Cannot copy sparse material clipping planes");
        if (!same(array, sent)) publish(owner, array);
      });
    } else if (!warned && sent.length) {
      warned = true;
      console.warn(
        'TN_NATIVE_FIELD_UNSUPPORTED: ClippingGroup.clippingPlanes are retained but do not clip rendered geometry or shadows. Set engine: "threejs" for clipping.',
      );
    }
  };
  const view: PropertyDescriptor = {
    configurable: true,
    get(this: object) {
      const held = views.get(this);
      if (held && !same(held.array, held.sent)) {
        if (!complete(held.array)) return held.array;
        publish(this, held.array);
      }
      const current = read.call(this) as object[] | null;
      if (current === null) {
        views.delete(this);
        planeSync.delete(this);
        return null;
      }
      if (held && same(current, held.array)) return held.array;
      const ref = new WeakRef(this);
      const array: object[] = new Proxy(current, {
        set(target, key, value) {
          const owner = ref.deref();
          if (!owner || views.get(owner)?.array !== array) return Reflect.set(target, key, value);
          const length = target.length;
          const previous = Object.getOwnPropertyDescriptor(target, key);
          if (!Reflect.set(target, key, value)) return false;
          if (complete(target)) {
            try {
              publish(owner, array);
            } catch (error) {
              if (previous) Reflect.defineProperty(target, key, previous);
              else Reflect.deleteProperty(target, key);
              target.length = length;
              throw error;
            }
          }
          return true;
        },
      });
      views.set(this, { array, sent: current.slice() });
      return array;
    },
    set(this: object, value: object[] | null) {
      if (material && value === null) {
        write.call(this, null);
        views.delete(this);
        planeSync.delete(this);
        return;
      }
      if (!Array.isArray(value)) throw new TypeError("clippingPlanes needs an array");
      publish(this, value);
    },
  };
  Object.defineProperty(proto, key, view);
  if (!material) return;
  if (key !== "clippingPlanes") Object.defineProperty(proto, "clippingPlanes", view);
  for (const method of ["clone", "copy"]) {
    const invoke = proto[method];
    if (typeof invoke !== "function") continue;
    proto[method] = function (this: object, ...args: unknown[]) {
      const source = method === "clone" ? this : args[0];
      if (source && typeof source === "object") planeSync.get(source)?.();
      const result = Reflect.apply(invoke, this, args);
      if (method === "copy") {
        views.delete(this);
        planeSync.delete(this);
      }
      return result;
    };
  }
}

/** Attaches the shared views to a back end's engine classes. */
export function defineObjectSurface(classes: ISurfaceClasses): void {
  defineGeometrySurface(
    classes.bufferGeometry,
    classes.geometries,
    classes.bufferAttribute,
    classes.indexClasses,
  );
  defineRenderableViews(classes.meshes ?? [], classes.sprite);
  for (const mesh of classes.meshes ?? []) defineMorphDictionary(mesh);
  for (const curve of classes.curves ?? []) defineCurveCache(curve);
  if (classes.clippingGroup !== undefined) defineClippingPlanes(classes.clippingGroup);
  if (classes.lod !== undefined) defineLevelView(classes.lod);
  if (classes.shape !== undefined) defineShapeHoles(classes.shape);
  if (classes.skeleton !== undefined) defineSkeletonPalette(classes.skeleton);
  for (const camera of classes.cameras ?? []) defineCameraView(camera);
  if (classes.raycaster !== undefined) defineRaycasterParams(classes.raycaster);
  for (const material of classes.materials) {
    Object.setPrototypeOf(material.prototype, Material.prototype);
    // The browser back end already defines the flag (read-only) from the catalog.
    const flag = `is${material.name}`;
    if (!Object.hasOwn(material.prototype, flag)) (material.prototype as Prototype)[flag] = true;
  }
}

// three's scene classes and the `is<Class>` flag each one defines; every light is also `isLight`.
// type-flags.spec.ts fails when a bound class lacks a flag three's own instance reads true.
const FLAGGED_CLASSES = [
  "NodeMaterial",
  "LineBasicNodeMaterial",
  "MeshBasicNodeMaterial",
  "MeshLambertNodeMaterial",
  "MeshPhongNodeMaterial",
  "MeshStandardNodeMaterial",
  "MeshPhysicalNodeMaterial",
  "SpriteNodeMaterial",
  // Its parent is MeshStandardMaterial, so the material base (Material's direct children) misses it.
  "MeshPhysicalMaterial",
  "Texture",
  "DataTexture",
  "CanvasTexture",
  "CubeTexture",
  "Data3DTexture",
  "DepthTexture",
  "Source",
  "RenderTarget",
  "Matrix4",
  "CatmullRomCurve3",
  // A particle batch re-sends only the attributes it finds by this flag, as three's idiom has it.
  "InstancedBufferAttribute",
  "InstancedBufferGeometry",
  "InterleavedBufferAttribute",
  "CompressedTexture",
  "Object3D",
  "Scene",
  "Group",
  "BundleGroup",
  "Mesh",
  "SkinnedMesh",
  "InstancedMesh",
  "BatchedMesh",
  "Bone",
  "LOD",
  "Sprite",
  "Line",
  "LineSegments",
  "LineLoop",
  "Points",
  "Camera",
  "PerspectiveCamera",
  "OrthographicCamera",
  "AmbientLight",
  "LightProbe",
  "DirectionalLight",
  "HemisphereLight",
  "PointLight",
  "RectAreaLight",
  "SpotLight",
] as const;

/**
 * three r187's `Object3D.dispose()`: it fires `dispose`, the event a renderer frees the object's
 * render objects on, so a game's `Group` subclass can end its own `dispose()` with
 * `super.dispose()`. An engine binding with a `dispose` of its own keeps that one.
 */
export function disposeObject(this: { dispatchEvent?(event: { type: string }): void }): void {
  this.dispatchEvent?.({ type: "dispose" });
}

/**
 * Gives scene classes three's `dispose()`. The engine frees a light's shadow map and an instanced mesh's
 * buffers with the object, so the call only fires the event, which core and games release their own
 * resources on. A back end's own `dispose` stays.
 */
export function defineObjectDispose(classes: Readonly<Record<string, unknown>>): void {
  for (const name of [
    "Object3D",
    "BatchedMesh",
    "InstancedMesh",
    ...FLAGGED_CLASSES.filter((n) => n.endsWith("Light")),
  ]) {
    const cls = classes[name] as (new () => { dispose?: () => void }) | undefined;
    if (typeof cls === "function") cls.prototype.dispose ??= disposeObject;
  }
}

/** The flags three's own instance of a listed class reads true. */
function flagsOf(name: string): string[] {
  if (name.endsWith("Light") || name === "LightProbe") return [`is${name}`, "isLight"];
  // three renamed Source to TextureSource and keeps both flags.
  if (name === "Source") return ["isSource", "isTextureSource"];
  if (!name.endsWith("NodeMaterial")) return [`is${name}`];
  // three's node material copies its classic material's defaults, flag included: a
  // MeshStandardNodeMaterial reads isMeshStandardMaterial, as a physical one reads both.
  const flags = [`is${name}`, "isNodeMaterial", `is${name.replace("Node", "")}`];
  if (name === "MeshPhysicalNodeMaterial") flags.push("isMeshStandardMaterial");
  return flags;
}

/**
 * Puts three's type flags (`isMesh`, `isCamera`, `isLight`, ...) on a back end's scene classes. A
 * subclass inherits its parent's through the prototype chain, as in three; a missing class is skipped.
 */
export function defineTypeFlags(classes: Readonly<Record<string, unknown>>): void {
  for (const name of FLAGGED_CLASSES) {
    const cls = classes[name] as Constructor | undefined;
    if (typeof cls !== "function") continue;
    for (const flag of flagsOf(name))
      Object.defineProperty(cls.prototype, flag, {
        configurable: true,
        writable: true,
        value: true,
      });
  }
}

interface IVec3Like {
  x: number;
  y: number;
  z: number;
  set(x: number, y: number, z: number): unknown;
  subVectors(a: IVec3Like, b: IVec3Like): IVec3Like;
  cross(v: IVec3Like): IVec3Like;
  dot(v: IVec3Like): number;
  lengthSq(): number;
  multiplyScalar(s: number): IVec3Like;
}
interface IInterpTarget {
  x: number;
  y: number;
  z?: number;
  w?: number;
  setScalar(s: number): unknown;
  addScaledVector(v: unknown, s: number): unknown;
}
interface IVec4Scratch {
  setScalar(s: number): unknown;
  fromBufferAttribute(attr: unknown, index: number): unknown;
}

function defineTriangleStatics(
  triangle: Record<string, unknown>,
  Vec3: new (x?: number, y?: number, z?: number) => IVec3Like,
  Vec4?: new () => IVec4Scratch,
): void {
  const v0 = new Vec3();
  const v1 = new Vec3();
  const v2 = new Vec3();
  const v3 = new Vec3();
  const v40 = Vec4 !== undefined ? new Vec4() : undefined;
  const v41 = Vec4 !== undefined ? new Vec4() : undefined;
  const v42 = Vec4 !== undefined ? new Vec4() : undefined;

  const getBarycoord = (
    point: IVec3Like,
    a: IVec3Like,
    b: IVec3Like,
    c: IVec3Like,
    target: IVec3Like,
  ): IVec3Like | null => {
    v0.subVectors(c, a);
    v1.subVectors(b, a);
    v2.subVectors(point, a);
    const dot00 = v0.dot(v0);
    const dot01 = v0.dot(v1);
    const dot02 = v0.dot(v2);
    const dot11 = v1.dot(v1);
    const dot12 = v1.dot(v2);
    const denom = dot00 * dot11 - dot01 * dot01;
    if (denom === 0) {
      target.set(0, 0, 0);
      return null;
    }
    const invDenom = 1 / denom;
    const u = (dot11 * dot02 - dot01 * dot12) * invDenom;
    const v = (dot00 * dot12 - dot01 * dot02) * invDenom;
    target.set(1 - u - v, v, u);
    return target;
  };

  triangle.getNormal ??= (a: IVec3Like, b: IVec3Like, c: IVec3Like, target: IVec3Like) => {
    target.subVectors(c, b);
    v0.subVectors(a, b);
    target.cross(v0);
    const lenSq = target.lengthSq();
    return lenSq > 0 ? target.multiplyScalar(1 / Math.sqrt(lenSq)) : target.set(0, 0, 0);
  };
  triangle.getBarycoord ??= getBarycoord;
  triangle.containsPoint ??= (point: IVec3Like, a: IVec3Like, b: IVec3Like, c: IVec3Like) => {
    if (getBarycoord(point, a, b, c, v3) === null) return false;
    return v3.x >= 0 && v3.y >= 0 && v3.x + v3.y <= 1;
  };
  triangle.getInterpolation ??= (
    point: IVec3Like,
    p1: IVec3Like,
    p2: IVec3Like,
    p3: IVec3Like,
    a1: unknown,
    a2: unknown,
    a3: unknown,
    target: IInterpTarget,
  ) => {
    if (getBarycoord(point, p1, p2, p3, v3) === null) {
      target.x = 0;
      target.y = 0;
      if ("z" in target) target.z = 0;
      if ("w" in target) target.w = 0;
      return null;
    }
    target.setScalar(0);
    target.addScaledVector(a1, v3.x);
    target.addScaledVector(a2, v3.y);
    target.addScaledVector(a3, v3.z);
    return target;
  };
  if (v40 !== undefined && v41 !== undefined && v42 !== undefined) {
    triangle.getInterpolatedAttribute ??= (
      attr: unknown,
      i1: number,
      i2: number,
      i3: number,
      barycoord: IVec3Like,
      target: IInterpTarget,
    ) => {
      v40.setScalar(0);
      v41.setScalar(0);
      v42.setScalar(0);
      v40.fromBufferAttribute(attr, i1);
      v41.fromBufferAttribute(attr, i2);
      v42.fromBufferAttribute(attr, i3);
      target.setScalar(0);
      target.addScaledVector(v40, barycoord.x);
      target.addScaledVector(v41, barycoord.y);
      target.addScaledVector(v42, barycoord.z);
      return target;
    };
  }
  triangle.isFrontFacing ??= (a: IVec3Like, b: IVec3Like, c: IVec3Like, direction: IVec3Like) => {
    v0.subVectors(c, b);
    v1.subVectors(a, b);
    return v0.cross(v1).dot(direction) < 0;
  };
}

const layerPrototypes = new WeakSet<object>();

// The ABI passes ordered indices by value. Keep the public Set live, including one
// supplied by the caller, and publish external edits before the next layer operation.
function retainLayerUpdates(prototype: object) {
  if (layerPrototypes.has(prototype)) return;
  const field = Object.getOwnPropertyDescriptor(prototype, "layerUpdates");
  const add = Object.getOwnPropertyDescriptor(prototype, "addLayerUpdate");
  const clear = Object.getOwnPropertyDescriptor(prototype, "clearLayerUpdates");
  if (!field?.get || !field.set || !add?.value || !clear?.value) return;
  const { get, set } = field;
  const retained = new WeakMap<object, { view: Set<number>; sent: number[] }>();
  function publish(texture: object) {
    const entry = retained.get(texture);
    if (!entry) return;
    const current = [...entry.view];
    if (
      current.length === entry.sent.length &&
      current.every((value, i) => Object.is(value, entry.sent[i]))
    )
      return;
    set.call(texture, current);
    entry.sent = current;
  }
  function read(texture: object) {
    const next = get.call(texture) as number[];
    const entry = retained.get(texture);
    if (!entry) {
      const view = new Set(next);
      retained.set(texture, { view, sent: next });
      return view;
    }
    // Avoid invalidating active Set iterators on reads and duplicate additions.
    const append = entry.sent.every((value, i) => Object.is(value, next[i]));
    if (!append) entry.view.clear();
    for (let i = append ? entry.sent.length : 0; i < next.length; i++)
      entry.view.add(next[i] as number);
    entry.sent = next;
    return entry.view;
  }
  function method(descriptor: PropertyDescriptor) {
    return {
      ...descriptor,
      value(this: object, ...args: unknown[]) {
        publish(this);
        const result = descriptor.value.apply(this, args);
        if (retained.has(this)) read(this);
        return result;
      },
    };
  }
  Object.defineProperties(prototype, {
    layerUpdates: {
      ...field,
      get(this: object) {
        publish(this);
        return read(this);
      },
      set(this: object, view: Set<number>) {
        const sent = [...view];
        set.call(this, sent);
        retained.set(this, { view, sent });
      },
    },
    addLayerUpdate: method(add),
    clearLayerUpdates: method(clear),
  });
  layerPrototypes.add(prototype);
}

/**
 * Attaches three@0.187 class statics (`Triangle.*`, `Object3D.DEFAULT_*`, `AnimationClip.findByName`,
 * `Texture.DEFAULT_*`) to bound engine constructors.
 */
export function defineClassStatics(classes: Readonly<Record<string, unknown>>): void {
  const Vec3 = classes.Vector3 as
    | (new (
        x?: number,
        y?: number,
        z?: number,
      ) => IVec3Like)
    | undefined;
  const Vec4 = classes.Vector4 as (new () => IVec4Scratch) | undefined;

  // Static defaults live on the constructor, which three types without an index signature.
  const statics = (type: unknown) => type as Record<string, unknown>;
  if (typeof classes.Object3D === "function" && Vec3 !== undefined) {
    const object3D = statics(classes.Object3D);
    object3D.DEFAULT_UP ??= new Vec3(0, 1, 0);
    object3D.DEFAULT_MATRIX_AUTO_UPDATE ??= true;
    object3D.DEFAULT_MATRIX_WORLD_AUTO_UPDATE ??= true;
  }

  for (const name of Object.getOwnPropertyNames(classes)) {
    if (!name.endsWith("Material")) continue;
    const type = Object.getOwnPropertyDescriptor(classes, name)?.value;
    if (typeof type === "function" && type.prototype)
      defineClippingPlanes(type as Constructor, true);
  }

  if (typeof classes.DataArrayTexture === "function")
    retainLayerUpdates(classes.DataArrayTexture.prototype);

  if (typeof classes.SphericalHarmonics3 === "function") {
    const Harmonics = classes.SphericalHarmonics3 as new () => {
      readonly __missingLanes: number;
      set(vectors: IVec3Like[], missing?: number): unknown;
      __getBasisAt(normal: unknown): number[];
      toArray(): number[];
    };
    const prototype = Harmonics.prototype;
    const coefficients = Object.getOwnPropertyDescriptor(prototype, "coefficients");
    if (coefficients?.get) {
      const read = coefficients.get;
      const retained = new WeakMap<object, unknown>();
      Object.defineProperty(prototype, "coefficients", {
        ...coefficients,
        get() {
          if (!retained.has(this)) {
            const vectors = read.call(this) as object[];
            // A short fromArray has undefined lanes in JS and NaN in numeric storage.
            vectors.forEach((vector, i) => {
              ["x", "y", "z"].forEach((key, axis) => {
                const field = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(vector), key);
                if (!field?.get) return;
                const lane = field.get;
                Object.defineProperty(vector, key, {
                  ...field,
                  get: () => {
                    const n = lane.call(vector);
                    return Number.isNaN(n) && this.__missingLanes & (1 << (i * 3 + axis))
                      ? undefined
                      : n;
                  },
                });
              });
            });
            retained.set(this, vectors);
          }
          return retained.get(this);
        },
      });
    }
    // Aliased vectors cross as numeric handles. Carry the undefined bits separately from NaN.
    const set = prototype.set;
    prototype.set = function (vectors: IVec3Like[]) {
      let missing = 0;
      for (let i = 0; i < Math.min(vectors.length, 9); i++) {
        const v = vectors[i];
        if (!v) break;
        if (v.x === undefined) missing |= 1 << (3 * i);
        if (v.y === undefined) missing |= 2 << (3 * i);
        if (v.z === undefined) missing |= 4 << (3 * i);
      }
      return set.call(this, vectors, missing);
    };
    // Arrays cross the ABI by value. Keep the caller's output and any untouched lanes.
    const pack = prototype.toArray;
    prototype.toArray = function (array: number[] = [], offset = 0) {
      const values = pack.call(this);
      for (let i = 0; i < values.length; i++) {
        const n = values[i];
        array[offset + i] = (
          Number.isNaN(n) && this.__missingLanes & (1 << i) ? undefined : n
        ) as number;
      }
      return array;
    };
    statics(Harmonics).getBasisAt = (normal: unknown, basis: number[]) => {
      const values = new Harmonics().__getBasisAt(normal);
      for (let i = 0; i < values.length; i++) basis[i] = values[i] as number;
    };
  }

  if (typeof classes.AnimationClip === "function") {
    const clip = statics(classes.AnimationClip);
    clip.findByName ??= (
      objectOrClipArray:
        | readonly { name?: string }[]
        | {
            animations?: readonly { name?: string }[];
            geometry?: { animations?: readonly { name?: string }[] };
          },
      name: string,
    ) => {
      const list = Array.isArray(objectOrClipArray)
        ? objectOrClipArray
        : (() => {
            const holder = objectOrClipArray as {
              animations?: readonly { name?: string }[];
              geometry?: { animations?: readonly { name?: string }[] };
            };
            return holder.geometry?.animations ?? holder.animations ?? [];
          })();
      for (const item of list) if (item.name === name) return item;
      return null;
    };
  }

  if (typeof classes.Texture === "function") {
    const texture = statics(classes.Texture);
    if (!("DEFAULT_IMAGE" in texture)) texture.DEFAULT_IMAGE = null;
    texture.DEFAULT_MAPPING ??= 300; // UVMapping
    texture.DEFAULT_ANISOTROPY ??= 1;
  }

  if (typeof classes.Triangle === "function" && Vec3 !== undefined)
    defineTriangleStatics(statics(classes.Triangle), Vec3, Vec4);
}
