/**
 * The browser-JS back end (PRD-532): three's class names as JS classes over the engine's C ABI
 * compiled to Wasm.
 *
 * The classes are built from the binding registry snapshot (`api/native-registry.json`): every class
 * the registry binds becomes a constructor whose prototype carries exactly that class's methods,
 * top-level getters and setters, and member objects. That is the surface the catalog marks supported
 * (`catalog-registry.spec.ts`), and nothing else. Dotted registry paths (`position.x`) are protocol
 * paths and stay off the prototype: `mesh.position.x` goes through the member object.
 *
 * One wrapper per engine handle, so identity survives (`mesh.position === mesh.position`); a
 * collected wrapper releases its object.
 */

import { BRIDGE_CENSUS_MARKER, ENGINE_COST_KNOB, createBridgeMeter } from "./bridge-meter.js";
import {
  type EngineValue,
  type IBrowserRuntime,
  type IEngineRef,
  isRef,
  refId,
} from "./browser-abi-types.js";
import {
  ATTRIBUTE_CLASSES,
  HalfArray,
  defineAttributeSync,
  denormalize,
  geometryWrites,
} from "./browser-attribute-sync.js";
import { REF, type TypedArray, isPlainObject, setValues } from "./browser-marshal.js";
import {
  UpstreamFrustum,
  UpstreamQuaternion,
  UpstreamRay,
  UpstreamVector3,
  defineMath,
} from "./browser-math.js";
import {
  type IValueClass,
  defaultPlan,
  defineValueViews,
  valuePlans,
} from "./browser-value-views.js";
import { defineBulkWrites } from "./buffer-attributes.js";
import { debugTelemetry, debugWritesRequested } from "./debug-telemetry.js";
import { createGraphMetadata, disposeObject, syncGeometryViews } from "./object-surface.js";
import { isCustomMrtOutput } from "./pass-node.js";
import { detachVirtualShadow, shadowFilterOptions, virtualShadowOptions } from "./shadow-node.js";
import { forgetUploadRanges, noteUpload, uploadRanges, withUpdateRanges } from "./update-ranges.js";

// The surface this module has always exported, kept on its path (PRD-803): `browser-entry.ts`,
// `browser-renderer.ts`, `browser-tsl.ts`, `texture-sources.ts` and the specs import them here.
export type {
  EngineValue,
  IBrowserRuntime,
  IEngineRef,
  TnAbiModule,
} from "./browser-abi-types.js";
export { createWasmRuntime } from "./browser-wasm-runtime.js";
export { eulerFromQuaternion } from "./browser-value-views.js";

export interface IRegistryClass {
  readonly constructor: boolean;
  readonly methods: readonly string[];
  readonly getters: readonly string[];
  readonly setters: readonly string[];
  readonly members: readonly string[];
  /** Language callbacks the engine calls back (`onBeforeRender`). */
  readonly callbacks: readonly string[];
  /** Event types the engine dispatches (AnimationMixer's `finished`, `loop`). */
  readonly events?: readonly string[];
  /** Members the owner keeps for life (`position`, `matrixWorld`): the first answer may be kept. */
  readonly fixedMembers?: readonly string[];
  /** Doubles held in place: [byte offset from the object's `__address`, count] (JSON arrays). */
  readonly fields?: Readonly<Record<string, readonly number[]>>;
}

export interface IRegistryDump {
  readonly classes: Readonly<Record<string, IRegistryClass>>;
}

/** The engine node id a TSL wrapper (`browser-tsl.ts`) carries. */
export const TSL_NODE = Symbol("tn.tslNode");

/** The defined classes and the callback safe point the host runs between frames. */
export interface IBrowserEngine {
  readonly classes: Record<string, new (...args: unknown[]) => object>;
  /**
   * The safe point (the renderer runs one before every frame). A wrapper the engine references (a
   * parent, a material slot) is held, so its JS state (userData, expandos, a subclass, callbacks)
   * survives while JS keeps no reference; once nothing in the engine references it, it is let go,
   * so a detached subtree, its closures and its wrappers are collected. A wrapper whose object one
   * engine object alone holds is kept by the wrapper of that holder instead, so a ring that goes
   * through the engine (`child.userData.owner = parent`) is collected too (PRD-1036).
   */
  collect(): void;
  /** Sends the edits JS still keeps (attribute ranges, instance counts). The renderer calls it before each draw. */
  flush(): void;
  /** Engine crossings so far (construct, get, set, invoke, engineReferences): a bench rung's bridgeCalls. */
  crossings(): number;
  /** Running work totals by name (this back end's and the engine's), for TN_FRAME_BUDGET.counters.engine. */
  counters(): Record<string, number>;
  /** The wrapper for an engine object the engine handed over (a loaded model's scene). */
  wrap(ref: IEngineRef): object;
}

/** Safe points a pass over the settled wrappers spans. */
const SETTLED_PASS = 64;
/** Safe points between settled passes the ownership epoch did not ask for (adapter.cpp kFullEvery). */
const FULL_PASS_EVERY = 512;

/** An engine object's address, kept on it after the first ask: every lane read and write needs it. */
const ADDRESS = Symbol("tn.engineAddress");
// Debug only: an Object3D's position/scale/rotation/quaternion carries this own flag, so a lane
// write asks one property load instead of a WeakSet lookup (PRD-769 web L2: 24,576 writes a frame).
const SHARED_TRANSFORM = Symbol("tn.sharedTransform");
/** On a wrapper: the wrappers it keeps, because its object alone holds theirs in the engine (PRD-1036). */
const KEEPS = Symbol("tn.keeps");
/** On the wrapper of a part (`mesh.position`) or an action: the wrapper of its object or mixer, which it needs. */
const OWNER = Symbol("tn.owner");

export interface IWrapped {
  [REF]: IEngineRef;
  [KEEPS]?: Set<object>;
  [OWNER]?: object;
}

/** One own, enumerable field of a material: its descriptor is built once per class and shared by every instance. */
interface IOwnField {
  readonly key: string;
  readonly descriptor: PropertyDescriptor;
}

/**
 * Define a class's own fields on one instance. A loop of `Object.defineProperty` takes about 12 us for the
 * 40 fields of a standard material where one `Object.defineProperties` takes 17 us (node 20, 20000 builds).
 */
function defineOwn(target: object, own: readonly IOwnField[]): void {
  for (const field of own) Object.defineProperty(target, field.key, field.descriptor);
}

/** The engine object behind a back-end wrapper, for a host that talks to the ABI directly. */
export function engineRef(object: object): IEngineRef | undefined {
  return (object as Partial<IWrapped>)[REF];
}

/** What the back end reads from the catalog: each class's parent and three's `is*` flags. */
export interface ICatalogShape {
  readonly entries: readonly {
    readonly name: string;
    readonly kind: string;
    readonly extends?: string | null;
    readonly fields?: readonly {
      readonly name: string;
      readonly type: string;
      readonly mutable?: boolean;
    }[];
  }[];
}

/** Members every scene-graph class gets in JavaScript: game state, walks over `children` and `raycast`. */
export const LANGUAGE_MEMBERS = [
  "userData",
  "animations",
  "traverse",
  "traverseVisible",
  "traverseAncestors",
  "getObjectsByProperty",
  "getObjectByProperty",
  "getObjectByName",
  "getObjectById",
  "raycast",
  "dispose",
] as const;

type TraverseCallback = (object: object) => void;
type EngineMethod = (this: object, ...args: unknown[]) => unknown;

/** The engine classes with their own raycast (`Mesh::raycast`, `Line::raycast`, `Points::raycast`, `LOD::raycast`). */
const RAYCASTERS = new Set(["Mesh", "Line", "Points", "Sprite", "LOD"]);

/**
 * The `traverse` family, written over `children`, as three writes it. A class whose engine binding
 * has no `children` refuses by name instead of visiting only the root.
 */
function defineTraversal(
  prototype: Record<string, unknown>,
  className: string,
  hasChildren: boolean,
  walks: boolean,
  keep?: (object: object) => Record<string, unknown> | undefined,
  visited?: (count: number) => void,
  raycasts = true,
) {
  const childrenOf = (object: object): object[] => {
    if (!hasChildren) throw new TypeError(`TN_BROWSER_UNBOUND: ${className}.children`);
    return (object as { children: object[] }).children;
  };
  // The engine's walk: one crossing for the whole subtree, in three's order (`__walk`). The whole walk
  // depends on the hierarchy alone, so it is kept with `children` until the hierarchy counter moves;
  // a visible-only walk reads the visible flags too, so it is asked each time.
  const walk = (object: object, visibleOnly: boolean): object[] => {
    const entry = visibleOnly ? undefined : keep?.(object);
    if (entry !== undefined && entry.__walk !== undefined) return entry.__walk as object[];
    const found = (object as { __walk(visibleOnly: boolean): object[] }).__walk(visibleOnly);
    if (entry !== undefined) entry.__walk = found;
    visited?.(found.length);
    return found;
  };
  const methods: Record<string, (this: object, callback: TraverseCallback) => void> = {
    traverse(callback) {
      if (walks) {
        for (const object of walk(this, false)) callback(object);
        return;
      }
      visited?.(1);
      callback(this);
      for (const child of childrenOf(this))
        (child as { traverse(c: TraverseCallback): void }).traverse(callback);
    },
    traverseVisible(callback) {
      if (walks) {
        for (const object of walk(this, true)) callback(object);
        return;
      }
      if ((this as { visible: boolean }).visible === false) return;
      visited?.(1);
      callback(this);
      for (const child of childrenOf(this))
        (child as { traverseVisible(c: TraverseCallback): void }).traverseVisible(callback);
    },
    traverseAncestors(callback) {
      const parent = (this as { parent: object | null }).parent;
      if (parent === null) return;
      callback(parent);
      (parent as { traverseAncestors(c: TraverseCallback): void }).traverseAncestors(callback);
    },
  };
  for (const [name, value] of Object.entries(methods))
    Object.defineProperty(prototype, name, { configurable: true, writable: true, value });
  // three's lookups, written over `traverse` as three writes them: the first match in walk order.
  const lookups: Record<string, (this: object, ...args: never[]) => unknown> = {
    getObjectsByProperty(this: object, name: string, value: unknown, result: object[] = []) {
      (this as { traverse(c: TraverseCallback): void }).traverse((object) => {
        if ((object as Record<string, unknown>)[name] === value) result.push(object);
      });
      return result;
    },
    getObjectByProperty(this: object, name: string, value: unknown) {
      return (
        this as { getObjectsByProperty(n: string, v: unknown): object[] }
      ).getObjectsByProperty(name, value)[0];
    },
    getObjectByName(this: object, name: string) {
      return (this as { getObjectByProperty(n: string, v: unknown): object }).getObjectByProperty(
        "name",
        name,
      );
    },
    getObjectById(this: object, id: number) {
      return (this as { getObjectByProperty(n: string, v: unknown): object }).getObjectByProperty(
        "id",
        id,
      );
    },
  };
  for (const [name, value] of Object.entries(lookups)) {
    if (name === "getObjectById" && Object.hasOwn(prototype, name)) continue;
    Object.defineProperty(prototype, name, { configurable: true, writable: true, value });
  }
  // three's Object3D.raycast(raycaster, intersects): push this object's own hits, no recursion. The engine
  // answers them through Raycaster.intersectObject (the object's native raycast). A class the engine
  // raycasts nothing for (a Group, a Bone, a light) keeps three's empty raycast and crosses nothing.
  const raycast = function (
    this: object,
    raycaster: { intersectObject(object: object, recursive: boolean): unknown[] },
    intersects: unknown[],
  ) {
    intersects.push(...raycaster.intersectObject(this, false));
  };
  Object.defineProperty(prototype, "raycast", {
    configurable: true,
    writable: true,
    value: raycasts ? raycast : () => undefined,
  });
}

/**
 * Defines every registry class over `runtime`. With `catalog`, classes chain as three's do
 * (`mesh instanceof Object3D`) and carry three's `is*` flags.
 */
/** A catalog field that is one of three's `is<Class>` type flags, which the back end sets to true. */
export const isTypeFlagField = (field: { name: string; type: string; mutable?: boolean }) =>
  /^is[A-Z]/u.test(field.name) &&
  (field.type === "true" || (field.type === "boolean" && field.mutable === false));

export function defineBrowserClasses(
  registry: IRegistryDump,
  source: IBrowserRuntime,
  catalog?: ICatalogShape,
): IBrowserEngine {
  // Every call into the engine counts, one increment each: the bench's crossing budget reads it per frame.
  // A census frame (bridge-meter.ts) also records each one by name, so a redundant read is named.
  let crossings = 0;
  const debug = source.debugTelemetry ?? debugTelemetry(source);
  let debugActivated = false;
  let crossingMicros: number | undefined;
  const typeNames = new Map<number, string>();
  if (debug !== undefined) debug.typeName = (type) => typeNames.get(type);
  const calibratedCrossingMicros = (): number => {
    if (crossingMicros === undefined) {
      const ref = source.construct("Group", []);
      const start = performance.now();
      for (let i = 0; i < 1000; i++) source.get(ref, "name");
      crossingMicros = performance.now() - start;
      source.release(ref);
      if (!Number.isFinite(crossingMicros) || crossingMicros < 0)
        throw new Error("TN_DEBUG: invalid crossing calibration.");
    }
    return crossingMicros;
  };
  const meter = createBridgeMeter({
    now: () => performance.now(),
    // Getter-equivalent microseconds: a thousand crossings measured in milliseconds.
    crossingMicros: calibratedCrossingMicros,
    typeName: (type) => typeNames.get(type) ?? String(type),
    stack: () => new Error().stack,
    report: (line) => {
      if (line.startsWith(`${BRIDGE_CENSUS_MARKER}:`)) console.log(line);
      else console.warn(line);
    },
  });
  const runtime: IBrowserRuntime = {
    ...source,
    construct: (className, args) => {
      crossings++;
      const ref = source.construct(className, args);
      if (meter.counting) meter.record("construct", ref, className);
      debug?.crossing("construct", ref, className, className);
      return ref;
    },
    get: (self, path) => {
      crossings++;
      if (meter.counting) meter.record("get", self, path);
      debug?.crossing("get", self, path);
      return source.get(self, path);
    },
    set: (self, path, value) => {
      crossings++;
      if (meter.counting) meter.record("set", self, path);
      debug?.crossing("set", self, path);
      source.set(self, path, value);
    },
    invoke: (self, method, args) => {
      crossings++;
      if (meter.counting) meter.record("call", self, method);
      debug?.crossing("call", self, method);
      return source.invoke(self, method, args);
    },
    ...(source.ownershipEpoch === undefined ? {} : { ownershipEpoch: source.ownershipEpoch }),
    ...(source.engineReferences === undefined
      ? {}
      : {
          engineReferences: (refs: readonly IEngineRef[]) => {
            crossings++;
            const first = refs[0];
            if (meter.counting && first !== undefined)
              meter.record("engineReferences", first, "engineReferences");
            if (debug !== undefined)
              debug.crossing(
                "engineReferences",
                first ?? { key: "batch", type: 0 },
                "engineReferences",
                "Object3D",
              );
            return source.engineReferences?.(refs) ?? [];
          },
        }),
    ...(source.soleHolders === undefined
      ? {}
      : {
          soleHolders: (
            refs: readonly IEngineRef[],
            candidates: readonly (IEngineRef | undefined)[],
          ) => {
            crossings++;
            const first = refs[0];
            if (meter.counting && first !== undefined)
              meter.record("engineReferences", first, "soleHolders");
            return source.soleHolders?.(refs, candidates) ?? [];
          },
        }),
    ...(source.drawnUnder === undefined
      ? {}
      : {
          drawnUnder: (root: IEngineRef) => {
            crossings++;
            if (meter.counting) meter.record("engineReferences", root, "drawnUnder");
            return source.drawnUnder?.(root) ?? [];
          },
        }),
  };
  if (debug !== undefined) {
    runtime.release = (self) => {
      debug.crossing("release", self, "release");
      source.release(self);
    };
    runtime.setCallback = (self, name, callback) => {
      debug.crossing("callback", self, name);
      source.setCallback(self, name, callback);
    };
    const attributeArray = source.attributeArray;
    if (attributeArray !== undefined)
      runtime.attributeArray = (self, offset, count) => {
        debug.crossing("attributeRead", self, "array");
        return attributeArray(self, offset, count);
      };
    const attributeReadInto = source.attributeReadInto;
    if (attributeReadInto !== undefined)
      runtime.attributeReadInto = (self, dest, offset, count, destOffset) => {
        debug.crossing("attributeRead", self, "array");
        return attributeReadInto(self, dest, offset, count, destOffset);
      };
    const attributeWrite = source.attributeWrite;
    if (attributeWrite !== undefined)
      runtime.attributeWrite = (self, value, offset) => {
        debug.crossing("attributeWrite", self, "array");
        attributeWrite(self, value, offset);
      };
  }
  const classes: Record<string, new (...args: unknown[]) => object> = {};
  const byType = new Map<
    number,
    { prototype: object; node: boolean; own?: readonly IOwnField[] }
  >();
  (globalThis as { __tnEngineTypes?: Map<number, string> }).__tnEngineTypes = typeNames;
  // Reads that need no engine call: a field the engine holds in place is read from its memory (Wasm,
  // `readDoubles`), and a fixed member (`position`, `matrixWorld`) is kept after its first answer.
  // Writes still go through the engine's setters, which it reacts to.
  // Each object's kept `rotation` Euler (or `quaternion`) -> the object, whose other form a write syncs.
  const rotations = new WeakMap<object, object>();
  const quaternions = new WeakMap<object, object>();
  // Every moving transform is written each frame (12 288 writes at 4 096 cubes): a write bumps an
  // integer, and `counters()` folds both into the debug totals once. Two `add` calls a write cost
  // the PRD-769 web L2 bench 1.3 ms a frame.
  let sharedWrites = 0;
  let unchangedSharedWrites = 0;
  const countWrites = debug !== undefined && debugWritesRequested();
  const sharedTransformWrite = !countWrites
    ? undefined
    : (self: object, address: number, value: number): void => {
        if ((self as { [SHARED_TRANSFORM]?: true })[SHARED_TRANSFORM] !== true) return;
        sharedWrites++;
        if (source.readDoubles !== undefined && Object.is(source.readDoubles(address, 1), value))
          unchangedSharedWrites++;
      };
  // Properties only the object's own setter or methods change: `name` and `type` (read per track and
  // per bone while a game binds animations), an attribute's shape (read per merge), a mesh's
  // geometry and material. The answer is kept until JS sets it or calls a method on that object.
  // ponytail: an engine call on another object that changes one of these is missed; none does today.
  const legacyLabelled = new Set([
    "name",
    "type",
    "itemSize",
    "normalized",
    "gpuType",
    "geometry",
    "material",
  ]);
  // The bridge-read mirror (PRD-748): more properties whose only writers are their own setter and the
  // object's own methods, read from the bindings and every engine-side write (rg over src/engine), so
  // a game that reads them per callback pays one crossing, not one a read. Object3D's flags
  // (static_transform.cpp writes the two auto-update flags but nothing calls it), a light's shape and
  // target, fog density, the scene's slots, and the material state no animation track drives.
  // A fixed member with a setter (a light's or material's `color`) is a value the setter copies into,
  // so its handle is kept too, and so is a material's texture slot (`map`, `normalMap`, ...).
  const labelled = new Set([
    ...legacyLabelled,
    "id",
    "uuid",
    "renderOrder",
    "frustumCulled",
    "matrixAutoUpdate",
    "matrixWorldAutoUpdate",
    "static",
    "__alwaysRender",
    "distance",
    "decay",
    "angle",
    "penumbra",
    "sourceRadius",
    "target",
    "density",
    "fog",
    "background",
    "environment",
    "backgroundIntensity",
    "backgroundBlurriness",
    "environmentIntensity",
    "side",
    "shadowSide",
    "transparent",
    "depthTest",
    "depthWrite",
    "blending",
    "toneMapped",
    "vertexColors",
    "flatShading",
    "colorWrite",
    "alphaHash",
    "forceSinglePass",
    "polygonOffset",
    "polygonOffsetFactor",
    "polygonOffsetUnits",
    "envMapIntensity",
    "aoMapIntensity",
    "bumpScale",
    // AnimationClip only: no setter, and no engine call rewrites a clip's length.
    "duration",
  ]);
  // The numbers an animation track can also drive (animation/property_binding.cpp: a light's intensity,
  // a perspective camera's lens, a material's numbers): kept like the rest, and dropped by any mixer or
  // action call, since the mixer writes them in the engine. Colours are written in place, so they stay.
  const animatedNames = new Set([
    "intensity",
    "fov",
    "zoom",
    "near",
    "far",
    "aspect",
    "focus",
    "opacity",
    "alphaTest",
    "emissiveIntensity",
    "roughness",
    "metalness",
    "shininess",
    "ior",
    "specularIntensity",
    // An action's and a mixer's own state (only these two classes carry the names): the mixer's update
    // advances time, ends fades and warps, and finishes a clip, so the same rule holds.
    "time",
    "timeScale",
    "weight",
    "paused",
    "enabled",
    "loop",
    "repetitions",
    "clampWhenFinished",
  ]);
  const mirrored = (binding: IRegistryClass, property: string, setters: Set<string>): boolean =>
    labelled.has(property) ||
    animatedNames.has(property) ||
    (setters.has(property) &&
      (binding.fixedMembers?.includes(property) === true || /^(map|[a-z]+Map)$/u.test(property)));
  const labels = new WeakMap<object, Map<string, unknown>>();
  let animated = new WeakMap<object, Map<string, unknown>>();
  // The geometry JS last wrote on an object, which the shadow LOD sync compares with the next write to
  // tell a LOD rung swap (same registered chain, no walk owed) from any other geometry change.
  const assignedGeometries = new WeakMap<object, unknown>();
  // An action's `isScheduled()`: the mixer's list of active actions, which only the action's own
  // play/stop and the mixer's stopAllAction/uncache calls change (animation/mixer.cpp), never update,
  // setTime or clipAction (a rifle asks clipAction each frame).
  // core's AnimationPlayer asks it of every clip of every rig each step: 171 crossings a frame.
  let scheduling = new WeakMap<object, unknown>();
  // Object3D methods that move only the transform: the mirrored labels and numbers stay.
  const transformOnly =
    /^(updateMatrix|updateMatrixWorld|updateWorldMatrix|lookAt|rotate(X|Y|Z|OnAxis|OnWorldAxis)|translate(X|Y|Z|OnAxis)|apply(Matrix4|Quaternion)|setRotationFrom\w+|localToWorld|worldToLocal|updateProjectionMatrix|__tnGroundSnapApply(All)?|__tnBillboardFace)$/u;
  // A frustum the game sets from a matrix is computed in JS too, and answers for spheres, boxes and points there: a
  // game asks once per object per frame. Whatever else can move its planes hands the question back to the engine.
  const keepPlanes = (prototype: Record<string, unknown>) => {
    const kept = new WeakMap<object, UpstreamFrustum>();
    const define = (method: string, value: (this: object, ...args: never[]) => unknown) =>
      Object.defineProperty(prototype, method, { configurable: true, writable: true, value });
    const setFromMatrix = prototype.setFromProjectionMatrix as EngineMethod;
    define("setFromProjectionMatrix", function (...args: unknown[]) {
      const planes = kept.get(this) ?? new UpstreamFrustum();
      planes.setFromProjectionMatrix(
        ...(args as Parameters<typeof planes.setFromProjectionMatrix>),
      );
      if (!planesRead.has(this)) kept.set(this, planes);
      return setFromMatrix.call(this, ...args);
    });
    for (const query of ["intersectsSphere", "intersectsBox", "containsPoint"] as const) {
      const ask = prototype[query] as EngineMethod;
      define(query, function (value: never) {
        const planes = caching ? kept.get(this) : undefined;
        return planes === undefined ? ask.call(this, value) : planes[query](value);
      });
    }
    for (const change of ["copy", "set"]) {
      const generic = prototype[change] as EngineMethod;
      define(change, function (...args: unknown[]) {
        kept.delete(this);
        return generic.call(this, ...args);
      });
    }
    // The planes themselves are the engine's memory: once a game holds them, it can write them at any time.
    const planesRead = new WeakSet<object>();
    const member = Object.getOwnPropertyDescriptor(prototype, "planes");
    if (member?.get === undefined) throw new Error("TN_BROWSER_FRUSTUM_PLANES: no planes accessor");
    const read = member.get;
    Object.defineProperty(prototype, "planes", {
      ...member,
      get(this: object) {
        planesRead.add(this);
        kept.delete(this);
        return read.call(this);
      },
    });
  };
  // Value classes and Layers: their calls read numbers, apart from the few that take an object or an attribute.
  const plainMath = new Set([
    "Box3",
    "Color",
    "Euler",
    "Frustum",
    "Layers",
    "Matrix3",
    "Matrix4",
    "Plane",
    "Quaternion",
    "Ray",
    "Sphere",
    "Vector2",
    "Vector3",
    "Vector4",
  ]);
  // `__THREENATIVE_BRIDGE_CACHE__ = false` (a page global the worker host forwards) turns the mirror, the
  // hierarchy cache and the JS Layers test off at the next safe point: the paired A/B knob.
  const knob = "__THREENATIVE_BRIDGE_CACHE__";
  const cacheWanted = () => (globalThis as Record<string, unknown>)[knob] !== false;
  let caching = cacheWanted();
  // Running totals a playtest bounds per frame (TN_FRAME_BUDGET.counters.engine): JS reads of
  // `children` (core's auto batch read the scene's each still frame) and the objects a `traverse`
  // visits (the projection window line walked 8,900 nodes every five seconds). One add each.
  let childrenReads = 0;
  let walkVisits = 0;
  const walked = (count: number) => {
    walkVisits += count;
  };
  // The glue's own entries, which the crossing count cannot see: a method wrapper and a property getter
  // run whether the cache answers or the engine does, and the cache answers most of them. Counted only
  // while a playtest bounds engine counters, so a shipped frame pays one branch and no store;
  // `collect()` is the safe point that reads the flag.
  let methodCalls = 0;
  let propertyReads = 0;
  let glueCounting = false;
  // The hierarchy cache: `children`, `parent` and a whole-subtree walk are kept until the engine's
  // process-wide hierarchy counter (Object3D::hierarchyVersion, read in place) moves. Every add,
  // remove, attach, list edit, clear and destructor moves it, and nothing else in the engine writes a children
  // list, so a kept answer is never stale. The table is replaced when the counter moves, so a kept
  // array never holds a removed subtree alive past the next read or safe point.
  let hierarchyAt: number | undefined;
  // Output name, address and divisor, resolved once so a frame builds no strings.
  let engineCountersAt: readonly (readonly [string, number, number])[] = [];
  let keptVersion = -1;
  let kept = new WeakMap<object, Record<string, unknown>>();
  const readWord = source.readWord;
  const hierarchyKept = (self: object): Record<string, unknown> | undefined => {
    if (!caching || readWord === undefined) return undefined;
    hierarchyAt ??= runtime.get(refOf(self), "__hierarchy") as number;
    const version = readWord(hierarchyAt);
    if (version !== keptVersion) {
      keptVersion = version;
      kept = new WeakMap();
    }
    let entry = kept.get(self);
    if (entry === undefined) {
      entry = {};
      kept.set(self, entry);
    }
    return entry;
  };
  // An object's parent is kept while its own parent pointer, read in place, stands: a sound or a bullet that
  // joins the scene moves the process-wide counter, and every bone's parent was asked again for it. A living
  // wrapper keeps its engine object, so the address of a parent that is still referenced names no other object.
  // Detail levels the engine fills: its LOD sort writes their count, so JS keeps no copy of it.
  const engineCounted = new WeakSet<object>();
  const parents = new WeakMap<object, { at: number; word: number; known?: WeakRef<object> }>();
  const parentKept = (self: object): object | null => {
    let entry = parents.get(self);
    if (entry === undefined) {
      entry = { at: runtime.get(refOf(self), "__parentAt") as number, word: 0 };
      parents.set(self, entry);
    }
    const word = (readWord as (address: number) => number)(entry.at);
    if (word === 0) return null;
    const known = word === entry.word ? entry.known?.deref() : undefined;
    if (known !== undefined) return known;
    const parent = fromEngine(runtime.get(refOf(self), "parent")) as object;
    entry.word = word;
    entry.known = new WeakRef(parent);
    return parent;
  };
  const mixerStats = new WeakMap<object, object>();
  const turn = new UpstreamQuaternion();
  const fastGetter = (binding: IRegistryClass, property: string) => {
    const field = binding.fields?.[property];
    const read = runtime.readDoubles;
    const readByte = runtime.readByte;
    if (field !== undefined && read !== undefined) {
      const [offset = 0, count = 1] = field;
      // `[offset, 0]` is a byte flag (visible, castShadow, receiveShadow), `[offset, n]` n doubles.
      if (count === 0)
        return readByte === undefined
          ? undefined
          : function (this: object) {
              if (glueCounting) propertyReads += 1;
              return readByte(addressOf(this) + offset) !== 0;
            };
      return function (this: object) {
        if (glueCounting) propertyReads += 1;
        return read(addressOf(this) + offset, count);
      };
    }
    if (binding.fixedMembers?.includes(property) && !binding.setters.includes(property)) {
      // Whether the member lives inside the object (`position`), or is an object of its own that another one can hold
      // too (`shadow.camera`, `target.texture`, `texture.source`). The same for the class, so the engine is asked once.
      let part: boolean | undefined;
      // The first read defines the member as the object's own read-only property, as three's
      // Object3D has it: every later read is a plain property load, never this getter (R5 reads
      // position and rotation three times per cube per frame).
      return function (this: object) {
        if (glueCounting) propertyReads += 1;
        const member = fromEngine(runtime.get(refOf(this), property));
        Object.defineProperty(this, property, { value: member, writable: false });
        const memberRef = (member as Partial<IWrapped> | null)?.[REF];
        if (memberRef !== undefined) {
          part ??= !!runtime.soleHolders?.([memberRef], [refOf(this)])[0];
          // Each keeps the other, so a root here would keep any ring the owner is in. A frozen member stays a root.
          if (part && Reflect.set(member as object, OWNER, this)) {
            memberRef.holder = null;
            held.delete(member as object);
            settled.delete(member as object);
          }
        }
        if (
          property === "position" ||
          property === "scale" ||
          property === "rotation" ||
          property === "quaternion"
        )
          if (countWrites)
            Object.defineProperty(member as object, SHARED_TRANSFORM, { value: true });
        if (property === "rotation") rotations.set(member as object, this);
        if (property === "quaternion") quaternions.set(member as object, this);
        return member;
      };
    }
    return undefined;
  };
  // An own property, not a WeakMap: `position.x` and every other lane access reads it (PRD-748).
  const addressOf = (self: object): number => {
    const known = (self as { [ADDRESS]?: number })[ADDRESS];
    if (known !== undefined) return known;
    const address = runtime.get(refOf(self), "__address") as number;
    Object.defineProperty(self, ADDRESS, { value: address });
    return address;
  };

  const math = defineMath() as Record<string, new (...args: unknown[]) => object>;
  const wrappers = new Map<number | string, WeakRef<object>>(); // by refId
  // Callbacks: the function lives on its wrapper (a WeakMap entry), so wrapper -> closure is an edge
  // the collector sees; `held` roots a wrapper while the engine may still call it.
  const callbackFunctions = new WeakMap<object, Map<string, (...args: unknown[]) => unknown>>();
  const callbackNames = new Map<string, Set<string>>(); // by handle key, to clear on collection
  const held = new Set<object>(); // handed out since the last safe point: asked at the next one
  const settled = new Set<object>(); // the engine referenced it when asked: asked again a pass at a time
  const hold = (wrapper: object): void => {
    if (!settled.has(wrapper) && refOf(wrapper).holder !== null) held.add(wrapper);
  };
  // PRD-1036: a wrapper whose object one engine object alone holds is no root. The wrapper of that holder keeps it, so
  // the collector sees a ring that goes through the engine. An object that moves to another holder is an argument of
  // the call that moves it, so `hold` has it until the next safe point; a copy shares some it does not name: `recheckShared`.
  const edged = new Set<IEngineRef>(); // the refs of all kept wrappers, for the pass
  const weakOf = (wrapper: object) => wrappers.get(refId(refOf(wrapper)));
  // A geometry, a material and a mixer's root do not know who holds them, so the last one that took them is kept here.
  // ponytail: one name. When the last of two goes, the object is a root again until the first takes or reads it.
  const take = (value: unknown, taker: object): void => {
    const ref = (value as Partial<IWrapped> | null | undefined)?.[REF];
    if (ref !== undefined) ref.taker = weakOf(taker);
  };
  const unkeep = (wrapper: object): void => {
    const ref = refOf(wrapper);
    const holder = ref.holder?.deref();
    if (holder !== undefined) (holder as IWrapped)[KEEPS]?.delete(wrapper);
    ref.holder = undefined;
    edged.delete(ref);
  };
  const keep = (holder: object, wrapper: object): void => {
    const ref = refOf(wrapper);
    if (ref.holder !== undefined) {
      if (ref.holder?.deref() === holder) return;
      unkeep(wrapper);
    }
    const owner = holder as IWrapped;
    owner[KEEPS] ??= new Set();
    owner[KEEPS].add(wrapper);
    ref.holder = weakOf(holder);
    edged.add(ref);
  };
  // Asks again for each geometry and material under `source`: a clone or a copy holds them too.
  const recheckShared = (source: unknown): void => {
    const root = (source as Partial<IWrapped> | null | undefined)?.[REF];
    if (root === undefined || edged.size === 0) return;
    for (const ref of runtime.drawnUnder?.(root) ?? []) {
      const wrapper = wrappers.get(refId(ref))?.deref();
      if (!wrapper || !refOf(wrapper).holder) continue;
      unkeep(wrapper);
      held.add(wrapper);
    }
  };
  // What one safe point found: `count` references, all of them `holder`'s when there is one.
  const decide = (wrapper: object, count: number, holder?: object): void => {
    if (holder !== undefined) keep(holder, wrapper);
    else if (refOf(wrapper).holder !== undefined) unkeep(wrapper);
    if (holder === undefined && count > 0) settled.add(wrapper);
    else settled.delete(wrapper);
  };
  let cursor = settled.values(); // collect()'s place in `settled`, then in `edged`
  let edgeCursor = edged.values();
  let peak = 0; // the most wrappers settled or kept since this pass of `cursor` began
  // PRD-898 J5: a settled wrapper can only lose its engine references when the ownership epoch moves.
  // While it stands still and no pass is due, a safe point asks nothing about the settled set.
  let epochSeen: number | undefined;
  let epochAtPass: number | undefined;
  let passDue = true;
  let sinceFullPass = 0;
  const {
    userData,
    animations,
    copyUserData,
    syncGraphMeta,
    wrapCopy,
    wrapChildren,
    wrapShadowCopies,
  } = createGraphMetadata();
  const shaderNodes = new Map<string, Map<string, unknown>>(); // material key -> slot -> TSL node

  const released = new FinalizationRegistry<IEngineRef>((ref) => {
    edged.delete(ref);
    if (wrappers.get(refId(ref))?.deref() === undefined) {
      debug?.add("bridgeWrappersReleased");
      wrappers.delete(refId(ref));
      shaderNodes.delete(ref.key); // the engine material keeps its graph; the JS nodes may go
      for (const name of callbackNames.get(ref.key) ?? []) runtime.setCallback(ref, name, null);
      callbackNames.delete(ref.key);
      runtime.release(ref);
    }
  });

  const adopt = (target: object, ref: IEngineRef): object => {
    debug?.add("bridgeWrappersCreated");
    (target as IWrapped)[REF] = ref;
    wrappers.set(refId(ref), new WeakRef(target));
    released.register(target, ref);
    return target;
  };
  const wrap = (ref: IEngineRef): object => {
    debug?.add("bridgeWrapRequests");
    const live = wrappers.get(refId(ref))?.deref();
    if (live !== undefined) return live;
    const cls = byType.get(ref.type);
    if (cls === undefined)
      throw new TypeError(`TN_BROWSER_TYPE_UNKNOWN: no class for engine type ${ref.type}`);
    // Held until the next safe point decides: the engine may reference what it just handed out.
    const wrapper = adopt(Object.create(cls.prototype) as object, ref);
    if (cls.own !== undefined) defineOwn(wrapper, cls.own);
    hold(wrapper);
    return wrapper;
  };
  const refOf = (self: unknown): IEngineRef => {
    const ref = (self as Partial<IWrapped> | null)?.[REF];
    if (ref === undefined)
      throw new TypeError(
        "TN_BROWSER_NOT_ENGINE_OBJECT: called on an object the engine does not own",
      );
    return ref;
  };

  const { toEngine, valueClasses, loans, repay, toEngineArgs, defineValueView } = defineValueViews({
    runtime,
    registry,
    refOf,
    adopt,
    wrap,
    hold,
    addressOf,
    rotations,
    quaternions,
    sharedTransformWrite,
  });
  const {
    attributeArray,
    attributeWrite,
    arrays,
    itemSizes,
    shapes,
    pending,
    dirty,
    counts,
    flush,
    writeLanesAt,
    itemSizeOf,
    rangeOf,
    syncRange,
    syncFull,
    syncRecords,
    instanceItem,
    writeItemAt,
  } = defineAttributeSync({ runtime, refOf });

  const fromEngine = (value: EngineValue): unknown => {
    if (isRef(value)) return wrap(value);
    if (Array.isArray(value)) {
      const out = new Array<unknown>(value.length);
      for (let i = 0; i < value.length; i += 1) out[i] = fromEngine(value[i] as EngineValue);
      return out;
    }
    if (typeof value === "object" && value !== null) {
      const out: Record<string, unknown> = {};
      for (const key in value) {
        if (Object.hasOwn(value, key)) {
          out[key] = fromEngine((value as Record<string, EngineValue>)[key] as EngineValue);
        }
      }
      return out;
    }
    return value;
  };
  // The engine's flat ray hits (`__tnIntersectObject`): each vector is a number list, decoded here
  // into a JS value, so a hit makes no engine vector. A wrapped vector still decodes as before.
  const hitVectors = new Map([
    ["point", 3],
    ["barycoord", 3],
    ["normal", 3],
    ["uv", 2],
    ["uv1", 2],
  ]);
  const { Vector2, Vector3 } = math as Record<
    "Vector2" | "Vector3",
    new (
      ...lanes: unknown[]
    ) => object
  >;
  const hitField = (key: string, field: EngineValue): unknown => {
    const size = hitVectors.get(key);
    if (size === undefined) return key === "face" ? hitRecord(field) : fromEngine(field);
    if (!Array.isArray(field)) return fromEngine(field);
    return size === 3 ? new Vector3(field[0], field[1], field[2]) : new Vector2(field[0], field[1]);
  };
  const hitRecord = (value: EngineValue): unknown => {
    if (typeof value !== "object" || value === null || Array.isArray(value) || isRef(value))
      return fromEngine(value);
    const out: Record<string, unknown> = {};
    for (const key in value)
      if (Object.hasOwn(value, key))
        out[key] = hitField(key, (value as Record<string, EngineValue>)[key] as EngineValue);
    return out;
  };
  // The rest array belongs to this call. Reuse it instead of mapping a second array per object.
  const scalarArgs = (args: unknown[], target: IEngineRef): args is EngineValue[] => {
    for (let i = 1; i < args.length; i++) {
      const kind = typeof args[i];
      if (kind === "undefined") args[i] = null;
      else if (kind !== "number" && kind !== "boolean" && kind !== "string") return false;
    }
    args[0] = target;
    return true;
  };
  // GroundSnap and Billboard3D call these once per object per frame with one engine object and
  // scalars. Both are transform-only (the kept labels stay) and lend no value, so the call skips
  // the generic wrapper's bookkeeping. Any other argument shape takes the generic path.
  const scalarHook = (method: string, generic: EngineMethod): EngineMethod =>
    function (this: object, ...args: unknown[]) {
      const owner = args[0] as Partial<IWrapped> | null | undefined;
      const target = owner?.[REF];
      if (!caching || target === undefined || !scalarArgs(args, target))
        return generic.apply(this, args);
      if (glueCounting) methodCalls += 1;
      flush();
      if (target.holder === undefined) hold(owner as object);
      const self = refOf(this);
      const result = runtime.invoke(self, method, args);
      return result === self ? this : fromEngine(result);
    };
  // three's instancing idiom recomposes a helper Object3D once an instance a frame (`dummy.updateMatrix()`
  // before `setMatrixAt`). It is transform-only (the kept labels stay), takes nothing and lends nothing,
  // so it skips the generic wrapper and the engine's named lookup: one direct export a call.
  const directUpdateMatrix = (generic: EngineMethod, keepsLabels: boolean): EngineMethod =>
    function (this: object, ...args: unknown[]) {
      if (args.length > 0 || runtime.updateMatrix === undefined) return generic.apply(this, args);
      if (glueCounting) methodCalls += 1;
      // No flush: the compose reads the object's own transform lanes and no attribute, so the
      // instance items `setMatrixAt` left pending go out as one range at the next engine call that
      // can read them. Flushing here sent one 16-float write per instance.
      // As the generic wrapper: a transform keeps the mirrored labels only on a cached hierarchy class.
      if (!(keepsLabels && caching)) {
        labels.delete(this);
        animated.delete(this);
        assignedGeometries.delete(this);
      }
      runtime.updateMatrix(refOf(this));
      return undefined;
    };
  // A geometry bulk mutator (`translate`, `applyMatrix4`, `computeVertexNormals`, ...) writes the
  // bytes of its attributes. The engine already keeps the geometry's current attribute list, so the
  // wrapper reads all current handles in one `__attributes` call instead of tracking
  // links that an engine-side attribute replacement would leave stale. A game's edit reaches the
  // engine before the call, and a kept array follows the transform after it.
  const geometryAttributes = (geometry: object, method: string): object[] => {
    const listed = runtime.get(refOf(geometry), "__attributes");
    if (!listed || typeof listed !== "object" || Array.isArray(listed))
      throw new TypeError("Missing geometry attribute record");
    const found: object[] = [];
    for (const [name, entry] of Object.entries(listed)) {
      if (!Array.isArray(entry) || !isRef(entry[0]))
        throw new TypeError(`Missing geometry attribute handle for ${name}`);
      const attribute = wrap(entry[0]);
      if (method === "computeLineDistances") {
        if (name !== "position") continue;
      } else if (
        method !== "batch" &&
        storageAttribute(attribute) &&
        !geometryWrites.get(method)?.includes(name)
      )
        continue;
      found.push(attribute);
    }
    return found;
  };
  const storageAttribute = (attribute: object): boolean => {
    const flags = attribute as {
      isStorageBufferAttribute?: boolean;
      isStorageInstancedBufferAttribute?: boolean;
    };
    return (
      flags.isStorageBufferAttribute === true || flags.isStorageInstancedBufferAttribute === true
    );
  };
  const uploadGeometry = (geometry: object, method: string): void => {
    const attributes = geometryAttributes(geometry, method);
    if (
      method === "toNonIndexed" ||
      method === "computeTangents" ||
      method === "computeVertexNormals"
    ) {
      // A retained view can change again after the pending write was flushed.
      const source = geometry as {
        index: object | null;
        morphAttributes: { position?: object[]; normal?: object[] };
      };
      const index = source.index;
      if (!index && method !== "computeVertexNormals") return;
      if (index && (method !== "toNonIndexed" || !storageAttribute(index))) attributes.push(index);
      if (method === "toNonIndexed") {
        const morph = source.morphAttributes;
        for (const attribute of [...(morph.position ?? []), ...(morph.normal ?? [])])
          if (!storageAttribute(attribute)) attributes.push(attribute);
      }
    }
    for (const attribute of attributes) {
      const entry = arrays.get(attribute);
      if (entry !== undefined) attributeWrite?.call(runtime, refOf(attribute), entry.array);
    }
  };
  // A packed write can move any vertex channel and the index. Re-send old views even after
  // flush(): a caller can edit its retained array without reading the property a second time.
  const batchAttributes = (geometry: object): object[] => {
    const attributes = geometryAttributes(geometry, "batch");
    const index = (geometry as { index: object | null }).index;
    if (index) attributes.push(index);
    for (const attribute of attributes) {
      const entry = arrays.get(attribute);
      if (entry) attributeWrite?.call(runtime, refOf(attribute), entry.array);
    }
    return attributes;
  };
  const refreshGeometry = (geometry: object, method: string): void => {
    for (const attribute of geometryAttributes(geometry, method)) {
      const entry = arrays.get(attribute);
      if (entry !== undefined) syncFull(attribute, entry);
    }
  };
  // Attribute methods that write only their own range, and the full-array transforms that read their
  // own data. A per-vertex setter must not flush a whole shadow (O(N) per call); a full transform
  // uploads its own shadow once before the call (O(N), bulk, as three reads its array).
  const halfLane = HalfArray && new HalfArray(1);
  const rangeMethods = new Set([
    "setX",
    "setY",
    "setZ",
    "setW",
    "setXY",
    "setXYZ",
    "setXYZW",
    "setComponent",
    "copyAt",
    "set",
    "copyArray",
  ]);
  const transformMethods = new Set([
    "applyMatrix3",
    "applyMatrix4",
    "applyNormalMatrix",
    "transformDirection",
  ]);
  const entries = new Map((catalog?.entries ?? []).map((entry) => [entry.name, entry]));
  // The engine raycasts a Mesh, a Line, a Sprite (each a Mesh in C++) and a LOD, and every kind of
  // them; any other node answers no hits. Without a catalog the chain is unknown, so every node asks.
  const raycasts = (name: string): boolean => {
    if (catalog === undefined) return true;
    for (
      let link = entries.get(name);
      link !== undefined;
      link = link.extends ? entries.get(link.extends) : undefined
    )
      if (RAYCASTERS.has(link.name)) return true;
    return false;
  };
  for (const [name, binding] of Object.entries(registry.classes)) {
    const adopts =
      attributeWrite !== undefined &&
      (name === "BufferAttribute" || name === "InstancedBufferAttribute");
    const attributeClass = ATTRIBUTE_CLASSES.has(name);
    const geometryClass = name.endsWith("Geometry");
    // three keeps a material's slots as own, enumerable fields, and the desktop host gives each
    // material instance its accessors as own ones. `for...in`, `Object.keys` and `Object.values` find
    // them on the web too: core's node-twin copy loops and "dispose every texture" rely on that.
    const materialClass = name.endsWith("Material");
    const graphNode = binding.members.includes("parent") || binding.getters.includes("parent");
    const hasUserData =
      graphNode ||
      (name !== "LightShadow" && binding.methods.includes("dispose")) ||
      name === "AnimationClip";
    const hierarchyClass = readWord !== undefined && binding.getters.includes("__hierarchy");
    const takes = name === "AnimationMixer" || binding.setters.includes("geometry");
    const own: IOwnField[] = [];
    // These constructors distinguish defaulted arguments from explicit null.
    const preserveUndefined = (value: unknown) =>
      value === undefined ? undefined : toEngine(value);
    const spotLight = name === "SpotLight" || name === "IESSpotLight" || name === "ProjectorLight";
    const constructorArgument =
      spotLight ||
      name === "LightProbe" ||
      name === "BufferAttribute" ||
      name === "InstancedBufferAttribute" ||
      name === "LightShadow" ||
      name === "DepthTexture" ||
      name === "RectAreaLight" ||
      name === "Data3DTexture" ||
      name === "Mesh" ||
      name === "BatchedMesh"
        ? preserveUndefined
        : toEngine;
    const engineClass = class {
      constructor(...args: unknown[]) {
        if (!binding.constructor) throw new TypeError(`TN_BROWSER_NOT_CONSTRUCTIBLE: ${name}`);
        // three's parameters object (`new MeshStandardMaterial({ color })`) is construct, then
        // setValues, which the wrapper applies key by key. Other classes take an options object as
        // a record argument (ExtrudeGeometry).
        const parameters =
          name.endsWith("Material") && isPlainObject(args.at(-1))
            ? (args.at(-1) as object)
            : undefined;
        const engineArgs = parameters === undefined ? args : args.slice(0, -1);
        if (takes && args[0] && typeof args[0] === "object") syncGeometryViews(args[0]);
        adopt(this, runtime.construct(name, engineArgs.map(constructorArgument)));
        if (takes && Array.isArray(args[1]))
          (this as { __tnRetainMaterials?(list: unknown[]): void }).__tnRetainMaterials?.(args[1]);
        if (takes) for (const arg of engineArgs) take(arg, this);
        if (
          debug !== undefined &&
          !debugActivated &&
          binding.setters.includes("__debugTelemetry")
        ) {
          runtime.set(refOf(this), "__debugTelemetry", true);
          debugActivated = true;
        }
        // The hierarchy counter's address, asked once a process at the first scene node made, and the
        // engine's work counts ("name@address,..."), each read in place per frame by counters().
        if (hierarchyAt === undefined && hierarchyClass) {
          hierarchyAt = runtime.get(refOf(this), "__hierarchy") as number;
          if (binding.getters.includes("__engineCounters"))
            engineCountersAt = String(runtime.get(refOf(this), "__engineCounters"))
              .split(",")
              .map((entry) => entry.split("@"))
              .map(([counter, address]) => {
                const name = String(counter);
                return name.endsWith("Micros")
                  ? ([`${name.slice(0, -6)}Ms`, Number(address), 1000] as const)
                  : ([name, Number(address), 1] as const);
              });
        }
        if (materialClass) defineOwn(this, own);
        if (parameters !== undefined) setValues(this, name, parameters);
        // three's BufferAttribute keeps the typed array it is handed; the typed subclasses copy.
        const handed = args[0];
        if (adopts && ArrayBuffer.isView(handed) && !(handed instanceof DataView)) {
          arrays.set(this, { array: handed as TypedArray });
          itemSizes.set(this, Number(args[1]));
          // Initialize storage before a kernel can run. A pending write could overwrite its output,
          // and a public needsUpdate would count the initial contents as a user edit.
          if (storageAttribute(this))
            attributeWrite?.call(runtime, refOf(this), handed as TypedArray);
          else pending.add(this);
        }
      }
    };
    const valueClass = math[name];
    const cls = (valueClass ?? engineClass) as typeof engineClass;
    Object.defineProperty(cls, "name", { value: name });
    const prototype = cls.prototype as Record<string, unknown>;
    // A value class's engine accessors (its lanes, `__address`) live on the engine side only.
    const accessors = (valueClass === undefined ? prototype : Object.create(prototype)) as Record<
      string,
      unknown
    >;
    // Engine properties a class's own view already names: the generic accessors stay off them.
    const skip = new Set<string>();
    if (valueClass !== undefined) {
      const info: IValueClass = {
        name,
        engine: accessors,
        pool: [],
        top: 0,
        plan: valuePlans[name] ?? defaultPlan(Object.keys(binding.fields ?? {})),
      };
      valueClasses.set(prototype, info);
      // Box3 and Sphere build their default members from three's own Vector3 module, not the
      // hand-written class; both are the same value and cross the same way.
      if (name === "Vector3") valueClasses.set(UpstreamVector3.prototype, info);
      defineValueView(name, accessors, binding, skip);
    }
    for (const method of binding.methods) {
      if (valueClass !== undefined && method in prototype) continue;
      // A geometry's attribute lookups are kept with its labels, until anything else runs on it.
      const query = method === "getAttribute" || method === "hasAttribute";
      // A read-only method keeps them too: core's projection asks each mesh __tnVisibleInWorld a frame,
      // and dropping the labels there re-crossed and re-kept every mesh's geometry and material each frame.
      const keeps = query || /^(get|has|clone|equals|toJSON|__tnVisibleInWorld$)/u.test(method);
      // PRD-617 shadows. Apart from an attribute's own range, an engine mutator touches the game's
      // kept arrays: a geometry transform sends and refreshes its attributes' shadows. The three
      // kinds are exclusive, so an attribute setter never enumerates a geometry and vice versa.
      const rangeMethod = attributeClass && rangeMethods.has(method);
      const bulk = attributeClass && (method === "set" || method === "copyArray");
      const transformMethod = attributeClass && transformMethods.has(method);
      // Update-range bookkeeping reads no attribute bytes, so it flushes no shadow: a streamed batch
      // that clears and re-adds its range each write sent every pending array, whole, twice.
      const bookkeeping =
        attributeClass &&
        (method === "clearUpdateRanges" ||
          method === "addUpdateRange" ||
          method === "__tnMergeUpdateRange");
      const geometryWrite = geometryClass && (method === "copy" || geometryWrites.has(method));
      const batchWrite =
        name === "BatchedMesh" && (method === "addGeometry" || method === "optimize");
      const batchCopy = name === "BatchedMesh" && (method === "copy" || method === "clone");
      // A mesh-level write into an attribute a game can hold a shadow of (see `instanceItem`).
      const instanceWrite =
        name !== "InstancedMesh"
          ? undefined
          : method === "setMatrixAt"
            ? "instanceMatrix"
            : method === "setColorAt"
              ? "instanceColor"
              : undefined;
      // A mixer or action call may write the tracks' targets (update, stop restoring originals).
      const drives =
        /^Animation(Mixer|Action|ObjectGroup)$/u.test(name) && !keeps && !/^is[A-Z]/u.test(method);
      const itemLanes = attributeClass ? { setXY: 2, setXYZ: 3, setXYZW: 4 }[method] : undefined;
      const pathArc =
        (name === "Path" || name === "Shape") && /^(abs)?(arc|ellipse)$/u.test(method);
      const transforms = hierarchyClass && transformOnly.test(method);
      // A call that can reach no attribute's bytes leaves the arrays a game read pending. Reading `array` is
      // enough to make one pending, so a game that asks its terrain for a height and then moves an object or
      // casts a ray at a box sent the whole terrain to the engine each time, hundreds of times a frame.
      const attributeFree =
        rangeMethod ||
        bookkeeping ||
        query ||
        (graphNode && transformOnly.test(method)) ||
        (graphNode &&
          /^(getWorld(Position|Quaternion|Scale|Direction)|__tnVisibleInWorld)$/u.test(method)) ||
        name.startsWith("Animation") ||
        (plainMath.has(name) && !/Object|Sprite|Attribute/u.test(method));
      const schedule =
        name === "AnimationAction" && method === "isScheduled"
          ? "read"
          : name === "AnimationAction" && drives
            ? "own"
            : drives && !/^(update|setTime|clipAction|existingAction)$/u.test(method)
              ? "all"
              : undefined;
      // An action's clip and root are fixed at construction. Weight changes invalidate other labels.
      const lifelong =
        name === "AnimationAction" && (method === "getClip" || method === "getRoot")
          ? new WeakMap<object, unknown>()
          : undefined;
      const flatName =
        method === "intersectObject"
          ? "__tnIntersectObject"
          : method === "intersectObjects"
            ? "__tnIntersectObjects"
            : undefined;
      const flatHits =
        flatName !== undefined && binding.methods.includes(flatName) ? flatName : undefined;
      Object.defineProperty(prototype, method, {
        configurable: true,
        writable: true,
        value(this: object, ...args: unknown[]) {
          if (glueCounting) methodCalls += 1;
          // An instance's matrix or colour is an array write, as in three, sent before the next engine call.
          if (instanceWrite !== undefined && writeItemAt(this, instanceWrite, args[0], args[1])) {
            labels.delete(this);
            animated.delete(this);
            return this;
          }
          if (itemLanes !== undefined && writeLanesAt(this, itemLanes, args)) return this;
          // Convert once at the public precision. A float32 intermediate can round a half twice.
          if (
            rangeMethod &&
            method !== "copyAt" &&
            HalfArray &&
            halfLane &&
            arrays.get(this)?.array instanceof HalfArray
          ) {
            if (bulk) args[0] = new HalfArray(args[0] as ArrayLike<number>);
            else
              for (let i = method === "setComponent" ? 2 : 1; i < args.length; i++) {
                if (typeof args[i] !== "number") continue;
                halfLane[0] = Number(args[i]);
                args[i] = halfLane[0];
              }
          }
          // three's toArray(array, offset) writes the lanes into the array it is given and answers that array; the
          // engine answers a new one, since a plain array crosses by value.
          if (method === "toArray" && args[0] !== undefined) {
            const target = args[0] as number[];
            const start = (args[1] as number | undefined) ?? 0;
            const lanes = (prototype.toArray as () => unknown[]).call(this);
            for (let i = 0; i < lanes.length; i++) target[start + i] = lanes[i] as number;
            return target;
          }
          const intersections = method === "intersectObject" || method === "intersectObjects";
          if (lifelong && caching && lifelong.has(this)) return lifelong.get(this);
          const key = query ? `${method} ${String(args[0])}` : "";
          if (query && labels.get(this)?.has(key)) return labels.get(this)?.get(key);
          if (schedule === "read" && caching && scheduling.has(this)) return scheduling.get(this);
          if (schedule === "own") {
            scheduling.delete(this);
            for (const arg of args)
              if (typeof arg === "object" && arg !== null) scheduling.delete(arg);
          } else if (schedule === "all") scheduling = new WeakMap();
          // A per-vertex setter writes its own range and reads no kept array, so a whole-shadow flush
          // would cost O(N) a call; it syncs just its range back below. Anything else flushes edits.
          if (!attributeFree) flush();
          // A full-array attribute transform reads its own array: send the game's shadow first.
          if (transformMethod) {
            const entry = arrays.get(this);
            if (entry !== undefined) attributeWrite?.call(runtime, refOf(this), entry.array);
          }
          if (geometryWrite || method === "toNonIndexed") uploadGeometry(this, method);
          const packed = batchWrite ? (this as { geometry?: object }).geometry : undefined;
          const written = packed ? batchAttributes(packed) : undefined;
          if (batchCopy || (batchWrite && method === "addGeometry")) {
            const source = method === "clone" ? this : args[0];
            if (source && typeof source === "object" && (source as Partial<IWrapped>)[REF]) {
              const geometry = batchCopy ? (source as { geometry?: object }).geometry : source;
              if (geometry) batchAttributes(geometry);
            }
          }
          if (method === "computeLineDistances") {
            // The line reads its geometry's retained positions and replaces its distance attribute.
            const { geometry } = this as { geometry: object };
            uploadGeometry(geometry, method);
            labels.delete(geometry);
          }
          // copyAt starts at the source stride but copies the destination width.
          if (
            rangeMethod &&
            method === "copyAt" &&
            typeof args[1] === "object" &&
            args[1] !== null
          ) {
            const source = args[1] as object;
            const entry = arrays.get(source);
            if (
              entry !== undefined &&
              !Number.isNaN(itemSizeOf(source)) &&
              !Number.isNaN(itemSizeOf(this))
            ) {
              const item = itemSizeOf(source) * Number(args[2]);
              attributeWrite?.call(
                runtime,
                refOf(source),
                entry.array.subarray(item, item + itemSizeOf(this)),
                item,
              );
            }
          }
          if (!keeps && !(transforms && caching)) {
            labels.delete(this);
            animated.delete(this);
            assignedGeometries.delete(this);
          }
          // The item a mesh-level attribute write makes: read before the arguments cross, since a
          // Matrix4 is promoted in place, and written into the game's array once the call lands.
          const item =
            instanceWrite === undefined
              ? undefined
              : instanceItem(this, instanceWrite, args[0], args[1]);
          const mark = loans.length;
          let result: unknown;
          try {
            const raw = runtime.invoke(
              refOf(this),
              flatHits ?? method,
              pathArc || method === "setIndirect"
                ? args.map(preserveUndefined)
                : toEngineArgs(intersections ? args.slice(0, 2) : args, intersections),
            );
            result =
              flatHits !== undefined && Array.isArray(raw) ? raw.map(hitRecord) : fromEngine(raw);
          } finally {
            if (loans.length > mark) result = repay(mark, result);
            if (drives) animated = new WeakMap();
            // r188 can initialize the layout even when a subsequent reservation fails.
            if (packed && written) {
              labels.delete(packed);
              for (const attribute of written) {
                forgetUploadRanges(attribute);
                const entry = arrays.get(attribute);
                if (entry) syncFull(attribute, entry);
              }
            }
            // A native record batch writes other attributes through the receiver's method.
            // Sync only the scalar subranges the op stream wrote instead of reading whole buffers back.
            if (method === "__tnRecords" && Array.isArray(args[0])) {
              syncRecords(args[0] as object[], args[1]);
              for (const attribute of args[0] as object[]) forgetUploadRanges(attribute);
            }
            // The sprite batch fills its instanceMatrix and sprite attributes in the engine. Any JS
            // shadow of them is stale; drop it so a later needsUpdate cannot send the old bytes back.
            if (method === "__tnFillSprites") {
              const attributes: object[] = [];
              const known = shapes.get(this);
              const matrix = known?.get("instanceMatrix");
              if (typeof matrix === "object" && matrix !== null) attributes.push(matrix);
              known?.delete("count");
              counts.delete(this);
              labels.get(this)?.delete("visible");
              animated.get(this)?.delete("visible");
              for (const argument of [args[7], args[8]]) {
                if (typeof argument === "object" && argument !== null) attributes.push(argument);
              }
              for (const attribute of attributes) {
                arrays.delete(attribute);
                pending.delete(attribute);
                dirty.delete(attribute);
                forgetUploadRanges(attribute);
                firstSends.delete(attribute);
              }
            }
          }
          // The engine's clone and copy carry the material's graphs; the TSL nodes a slot reads back
          // follow them, or `clone().maskNode` answers null and a composed mask drops the source's.
          if (materialClass && (method === "clone" || method === "copy")) {
            const [from, to] = method === "clone" ? [this, result] : [args[0], this];
            const source = refOf(from);
            const target = refOf(to);
            // Mirror Material::copy. A classic source leaves these lit graphs intact,
            // while a node source with null slots must still clear the receiver's nodes.
            const retainNodes =
              method === "copy" &&
              (name === "MeshLambertNodeMaterial" || name === "MeshPhongNodeMaterial") &&
              !typeNames.get(source.type)?.endsWith("NodeMaterial");
            if (!retainNodes) {
              const slots = shaderNodes.get(source.key);
              const previous = shaderNodes.get(target.key);
              if (previous && name === "MeshPhongNodeMaterial" && source.type !== target.type) {
                // A Lambert source has no Phong overrides, so C++ keeps the receiver's.
                const merged = new Map(slots);
                for (const key of ["shininessNode", "specularNode"])
                  if (previous.has(key)) merged.set(key, previous.get(key));
                shaderNodes.set(target.key, merged);
              } else if (slots === undefined) shaderNodes.delete(target.key);
              else shaderNodes.set(target.key, new Map(slots));
            }
            if (method === "copy") {
              const host = globalThis as Record<symbol, unknown>;
              const key = Symbol.for("threenative.materialGraphVersion");
              host[key] = ((host[key] as number | undefined) ?? 0) + 1;
            }
          }
          // JS-owned `userData` and `animations` live on wrappers, so clone/copy and SkeletonUtils.clone
          // carry them over per three@0.187 (deep JSON clone except BufferGeometry, which shares userData).
          if (
            (method === "clone" || method === "copy") &&
            (graphNode || name === "SkeletonUtils")
          ) {
            const source = args[0];
            recheckShared(typeof source === "object" && source !== null ? source : this);
          }
          if (method === "clone" || (method === "copy" && !graphNode)) {
            if (
              name === "SkeletonUtils" &&
              method === "clone" &&
              typeof args[0] === "object" &&
              args[0] !== null &&
              typeof result === "object" &&
              result !== null
            ) {
              syncGraphMeta(args[0], result, true);
            } else if (hasUserData) {
              const [from, to] = method === "clone" ? [this, result] : [args[0], this];
              if (
                typeof from === "object" &&
                from !== null &&
                typeof to === "object" &&
                to !== null
              ) {
                if (graphNode) {
                  const recursiveArg = method === "clone" ? args[0] : args[1];
                  const recursive =
                    recursiveArg === undefined || recursiveArg === null
                      ? true
                      : Boolean(recursiveArg);
                  syncGraphMeta(from, to, recursive);
                } else {
                  // The texture wrapper serializes metadata between adopting the Source and upload.
                  if (!(method === "copy" && name.endsWith("Texture") && args[1] === true))
                    copyUserData(from, to, !geometryClass);
                }
              }
            }
          }
          // An action reaches the root through its mixer.
          if (name === "AnimationMixer" && (method === "clipAction" || method === "existingAction"))
            if (typeof result === "object" && result !== null) Reflect.set(result, OWNER, this);
          if (method === "__tnInstancedLodAttach")
            for (const level of args[0] as object[]) engineCounted.add(level);
          const origin = method === "clone" ? this : args[0];
          // Storage arrays can have unpublished edits. Copy them to the clone only, leaving
          // any compute results on the source intact.
          if (
            attributeClass &&
            method === "clone" &&
            storageAttribute(this) &&
            attributeArray &&
            attributeWrite &&
            typeof result === "object" &&
            result !== null
          ) {
            const held = arrays.get(this)?.array;
            if (held) {
              const ref = refOf(result);
              const cloned = attributeArray.call(runtime, ref);
              if (held.some((value, index) => !Object.is(value, cloned[index]))) {
                cloned.set(held as never);
                attributeWrite.call(runtime, ref, cloned);
              }
              arrays.set(result, { array: cloned });
            }
          }
          const halfCopy =
            attributeClass &&
            (method === "clone" || method === "copy") &&
            HalfArray &&
            typeof origin === "object" &&
            origin !== null &&
            arrays.get(origin)?.array instanceof HalfArray;
          if (method === "copy") {
            // A childadded listener can read the destination before its resources are copied.
            labels.delete(this);
            assignedGeometries.delete(this);
            shapes.delete(this);
            itemSizes.delete(this);
            // An attribute copy replaces the engine's array: the game's shadow of the old one is stale.
            if (attributeClass) {
              arrays.delete(this);
              pending.delete(this);
              dirty.delete(this);
              forgetUploadRanges(this);
              firstSends.delete(this);
            }
          }
          if (
            halfCopy &&
            HalfArray &&
            attributeArray &&
            typeof result === "object" &&
            result !== null
          ) {
            // A Wasm float32 store backs three's public half-precision array.
            arrays.set(result, {
              array: new HalfArray(attributeArray.call(runtime, refOf(result))) as TypedArray,
            });
          } else if (instanceWrite !== undefined) {
            const known = shapes.get(this);
            // The engine creates `instanceColor` on the first setColorAt: a cached null is stale.
            if (instanceWrite === "instanceColor" && known?.get("instanceColor") === null)
              known.delete("instanceColor");
            if (item !== undefined) item.array.set(item.values, item.at);
          }
          // The engine wrote only this range: copy it back, so a later game edit to the shadow wins.
          if (rangeMethod) {
            const entry = arrays.get(this);
            if (entry !== undefined) {
              const width = itemSizeOf(this);
              const [offset, count] = rangeOf(method, args, width);
              // A fractional component on a valid item names no typed-array element.
              // C++ ignored that write, so there is no range to read back.
              const absent =
                method === "setComponent" &&
                Number.isSafeInteger(args[0]) &&
                Number(args[0]) >= 0 &&
                Number.isFinite(offset) &&
                !Number.isInteger(offset);
              if (bulk ? count !== 0 : !absent && !Number.isNaN(width))
                syncRange(this, entry, offset, count);
            }
          } else if (transformMethod) {
            const entry = arrays.get(this);
            if (entry !== undefined) syncFull(this, entry);
          } else if (geometryWrite && !(method === "computeTangents" && result === false)) {
            refreshGeometry(this, method);
          }
          if (intersections && args[2] !== undefined) {
            if (!Array.isArray(args[2]) || !Array.isArray(result))
              throw new TypeError("intersection target must be an array");
            args[2].push(...result);
            args[2].sort((a, b) => a.distance - b.distance);
            return args[2];
          }
          if (lifelong && caching) lifelong.set(this, result);
          if (query)
            labels.get(this)?.set(key, result) ?? labels.set(this, new Map([[key, result]]));
          if (schedule === "read" && caching) scheduling.set(this, result);
          return result;
        },
      });
      // `updateMatrix()` with no argument: the engine's direct export, see `directUpdateMatrix`.
      if (method === "updateMatrix" && runtime.updateMatrix !== undefined) {
        Object.defineProperty(prototype, method, {
          configurable: true,
          writable: true,
          value: directUpdateMatrix(prototype[method] as EngineMethod, transforms),
        });
      }
      // three's own body (Object3D.rotateOnAxis): the quaternion's lanes are written in place, and its
      // change callback turns the rotation with it, so a turn crosses nothing.
      const axis = { rotateX: [1, 0, 0], rotateY: [0, 1, 0], rotateZ: [0, 0, 1] }[method];
      if (graphNode && axis !== undefined && runtime.writeDouble !== undefined) {
        const unit = new UpstreamVector3(...axis);
        const generic = prototype[method] as EngineMethod;
        Object.defineProperty(prototype, method, {
          configurable: true,
          writable: true,
          value(this: { quaternion: UpstreamQuaternion }, angle: number) {
            if (!caching) return generic.call(this, angle);
            this.quaternion.multiply(turn.setFromAxisAngle(unit, angle));
            return this;
          },
        });
      }
      // Transform-only hooks with scalar arguments: see `scalarHook`.
      if (transforms && (method === "__tnGroundSnapApply" || method === "__tnBillboardFace")) {
        Object.defineProperty(prototype, method, {
          configurable: true,
          writable: true,
          value: scalarHook(method, prototype[method] as EngineMethod),
        });
      }
    }
    // Scene queries stay native: borrowing a live matrix view would permanently escape tracked
    // transforms (mirrors V8's adapters/v8/math/entry.js).
    if (name === "Box3") {
      type BoxLike = {
        min: { x: number; y: number; z: number; set(x: number, y: number, z: number): unknown };
        max: { x: number; y: number; z: number; set(x: number, y: number, z: number): unknown };
      };
      let boxScratch: (object & BoxLike) | undefined;
      for (const queryMethod of ["setFromObject", "expandByObject"] as const) {
        if (!binding.methods.includes(queryMethod)) continue;
        const fallback = prototype[queryMethod] as (
          this: object,
          object: unknown,
          precise?: boolean,
        ) => unknown;
        Object.defineProperty(prototype, queryMethod, {
          configurable: true,
          writable: true,
          value(this: object & BoxLike, object: unknown, precise = false) {
            const objectRef = (object as Partial<IWrapped> | null)?.[REF];
            if (objectRef === undefined) return fallback.call(this, object, precise);
            flush();
            const ownRef = (this as Partial<IWrapped>)[REF];
            if (ownRef !== undefined) {
              runtime.invoke(ownRef, queryMethod, [objectRef, Boolean(precise)]);
              return this;
            }
            boxScratch ??= wrap(runtime.construct("Box3", [])) as object & BoxLike;
            if (queryMethod === "expandByObject") {
              boxScratch.min.set(this.min.x, this.min.y, this.min.z);
              boxScratch.max.set(this.max.x, this.max.y, this.max.z);
            }
            runtime.invoke(refOf(boxScratch), queryMethod, [objectRef, Boolean(precise)]);
            this.min.set(boxScratch.min.x, boxScratch.min.y, boxScratch.min.z);
            this.max.set(boxScratch.max.x, boxScratch.max.y, boxScratch.max.z);
            return this;
          },
        });
      }
    }
    // three's `layers.test(other)` is one AND of two masks the engine holds in place (field `mask`): a
    // game tests each light's layers against the camera's per callback, so it stays in JS.
    if (
      name === "Layers" &&
      binding.fields?.mask !== undefined &&
      Object.hasOwn(prototype, "test")
    ) {
      const engineTest = prototype.test as (this: object, other: unknown) => boolean;
      Object.defineProperty(prototype, "test", {
        configurable: true,
        writable: true,
        value(this: { mask: number }, other: unknown) {
          if (!caching || other === null || typeof other !== "object")
            return engineTest.call(this, other);
          if (Object.getPrototypeOf(other) !== prototype) return engineTest.call(this, other);
          return (this.mask & (other as { mask: number }).mask) !== 0;
        },
      });
    }
    // A transform matrix (`mesh.matrixWorld`, a projection's kept copy) is 16 doubles at an engine address:
    // copy and equals between two engine matrices run over that memory, not as engine calls (PRD-573 web
    // cut 2, the web side of the desktop's TransformPage views). Anything else takes the engine method.
    const elements = binding.fields?.elements;
    const heapF64 = runtime.heapF64;
    if (
      valueClass === undefined &&
      elements !== undefined &&
      heapF64 !== undefined &&
      binding.methods.includes("copy")
    ) {
      const [offset = 0, count = 0] = elements;
      const engineCopy = prototype.copy as (this: object, other: unknown) => object;
      const engineEquals = prototype.equals as (this: object, other: unknown) => boolean;
      Object.defineProperties(prototype, {
        copy: {
          configurable: true,
          writable: true,
          value(this: object, other: unknown) {
            if (
              other === null ||
              typeof other !== "object" ||
              Object.getPrototypeOf(other) !== prototype
            )
              return engineCopy.call(this, other);
            const to = addressOf(this) + offset;
            const from = addressOf(other) + offset;
            heapF64(Math.max(to, from) + count * 8).copyWithin(to / 8, from / 8, from / 8 + count);
            return this;
          },
        },
        equals: {
          configurable: true,
          writable: true,
          value(this: object, other: unknown) {
            if (
              other === null ||
              typeof other !== "object" ||
              Object.getPrototypeOf(other) !== prototype
            )
              return engineEquals.call(this, other);
            const a = (addressOf(this) + offset) / 8;
            const b = (addressOf(other) + offset) / 8;
            const heap = heapF64((Math.max(a, b) + count) * 8);
            for (let i = 0; i < count; i++) if (heap[a + i] !== heap[b + i]) return false;
            return true;
          },
        },
      });
    }
    const setters = new Set(binding.setters);
    // A node material's TSL slots (`colorNode`) take an engine graph node, which no ABI value
    // carries: the graph goes in through the TSL runtime, and reading the slot answers the node set.
    for (const property of binding.setters.filter(
      (key) => name !== "LightShadow" && /^[a-z][A-Za-z]*Node$/u.test(key),
    )) {
      Object.defineProperty(prototype, property, {
        configurable: true,
        get(this: object) {
          return shaderNodes.get(refOf(this).key)?.get(property) ?? null;
        },
        set(this: object, value: unknown) {
          const ref = refOf(this);
          if (property === "filterNode") {
            runtime.set(ref, property, shadowFilterOptions(value));
            const slots = shaderNodes.get(ref.key) ?? new Map<string, unknown>();
            shaderNodes.set(ref.key, slots.set(property, value));
            return;
          }
          if (property === "shadowNode") {
            if (shaderNodes.get(ref.key)?.get(property) === value) return;
            const options = virtualShadowOptions(value, (command) =>
              runtime.set(
                ref,
                property,
                Object.fromEntries(
                  Object.entries(command).map(([key, item]) => [key, toEngine(item)]),
                ),
              ),
            );
            runtime.set(
              ref,
              property,
              options === null
                ? null
                : Object.fromEntries(
                    Object.entries(options).map(([key, item]) => [key, toEngine(item)]),
                  ),
            );
            const slots = shaderNodes.get(ref.key) ?? new Map<string, unknown>();
            if (slots.get(property) !== value) detachVirtualShadow(slots.get(property));
            shaderNodes.set(ref.key, slots.set(property, value));
            return;
          }
          // three's MRTNode: one engine graph node per output name, each at its own slot path, so a
          // material writes every colour target its mrt() names (pass-node.ts accepts any name).
          if (property === "mrtNode") {
            const slots = shaderNodes.get(ref.key) ?? new Map<string, unknown>();
            const previous =
              (slots.get(property) as { outputs?: Record<string, unknown> } | undefined)?.outputs ??
              {};
            if (value === null) {
              for (const [slot, node] of Object.entries(previous))
                if (isCustomMrtOutput(slot, node)) runtime.tsl?.set(ref, `mrtNode.${slot}`, 0);
              slots.delete(property);
              shaderNodes.set(ref.key, slots);
              return;
            }
            const outputs = (value as { isMRTNode?: boolean; outputs?: unknown }).outputs;
            if (
              (value as { isMRTNode?: boolean }).isMRTNode !== true ||
              outputs === null ||
              typeof outputs !== "object"
            )
              throw new TypeError(`TN_BROWSER_SHADER_NODE: ${name}.mrtNode takes mrt()`);
            for (const [slot, node] of Object.entries(outputs as Record<string, unknown>)) {
              // The scene pass draws the reserved targets itself; a material writes the custom ones.
              if (!isCustomMrtOutput(slot, node)) continue;
              if (node === null || typeof node !== "object" || !(TSL_NODE in node))
                throw new TypeError(
                  `TN_BROWSER_SHADER_NODE: ${name}.mrtNode '${slot}' is not a TSL node`,
                );
              runtime.tsl?.set(
                ref,
                `mrtNode.${slot}`,
                (node as Record<symbol, number>)[TSL_NODE] as number,
              );
            }
            for (const [slot, node] of Object.entries(previous))
              if (isCustomMrtOutput(slot, node) && !Object.hasOwn(outputs as object, slot))
                runtime.tsl?.set(ref, `mrtNode.${slot}`, 0);
            slots.set(property, value);
            shaderNodes.set(ref.key, slots);
            return;
          }
          if (value === null) {
            runtime.set(ref, property, null);
            shaderNodes.get(ref.key)?.delete(property);
            const host = globalThis as Record<symbol, unknown>;
            const key = Symbol.for("threenative.materialGraphVersion");
            host[key] = ((host[key] as number | undefined) ?? 0) + 1;
            return;
          }
          if (typeof value !== "object" || !(TSL_NODE in value) || !runtime.tsl)
            throw new TypeError(`TN_BROWSER_SHADER_NODE: ${name}.${property} takes a TSL node`);
          runtime.tsl.set(ref, property, (value as Record<symbol, number>)[TSL_NODE] as number);
          const slots = shaderNodes.get(ref.key) ?? new Map<string, unknown>();
          shaderNodes.set(ref.key, slots.set(property, value));
        },
      });
    }
    // A list getter with indexed setters (`morphTargetInfluences.0`) is a live array, as on the V8 adapter:
    // an index write and a whole-array assignment (core's projection shares the source's) reach the engine.
    // The whole-array setter the engine may also hold does not replace the getter: three hands back the
    // plain array and a game writes into it by index.
    const indexed = (head: string) =>
      binding.setters.some(
        (path) => path.startsWith(`${head}.`) && /^\d+$/u.test(path.slice(head.length + 1)),
      );
    for (const property of binding.getters) {
      if (property.includes(".") || skip.has(property) || !indexed(property)) continue;
      const wholeList = setters.has(property);
      Object.defineProperty(prototype, property, {
        configurable: true,
        get(this: object) {
          const ref = refOf(this);
          const list = fromEngine(runtime.get(ref, property));
          if (!Array.isArray(list)) return list;
          return new Proxy(list, {
            set(target, key, value) {
              target[key as never] = value as never;
              if (typeof key === "string" && /^\d+$/u.test(key))
                runtime.set(ref, `${property}.${key}`, toEngine(value));
              return true;
            },
          });
        },
        set(this: object, value: ArrayLike<number>) {
          const ref = refOf(this);
          if (wholeList) {
            runtime.set(ref, property, toEngine(value));
            return;
          }
          for (let index = 0; index < value.length; index++)
            runtime.set(ref, `${property}.${index}`, value[index] as number);
        },
      });
    }
    const write = runtime.writeDouble;
    for (const property of [...binding.getters, ...binding.members]) {
      if (
        property.includes(".") ||
        binding.methods.includes(property) ||
        Object.hasOwn(accessors, property) ||
        skip.has(property)
      )
        continue;
      // A value class's lane is written in place: its engine setter is a plain store.
      const lane = valueClass !== undefined ? binding.fields?.[property] : undefined;
      const flagField = binding.fields?.[property];
      const peek = runtime.readByte;
      const flag =
        flagField !== undefined && flagField[1] === 0 && peek !== undefined
          ? (self: object): boolean => peek(addressOf(self) + (flagField[0] ?? 0)) !== 0
          : undefined;
      // One flag is a plain store in the engine: `matrixWorldNeedsUpdate` has no revision and no deferred
      // transform behind its setter, and core's physics interpolation arms it on every body after the draw
      // (stress lab: 300 crossings a frame). It is written in place, as the engine's own walks write it. The
      // render flags keep their call: `visible`, `castShadow` and `receiveShadow` bump render revisions.
      const store = runtime.writeByte;
      const inPlace =
        property === "matrixWorldNeedsUpdate" && store !== undefined ? flagField : undefined;
      // A geometry's bounds, once present, are one engine object the engine recomputes in place
      // (BufferGeometry::computeBoundingSphere); only its setter, copy() or another method replaces it.
      const bounds = geometryClass && (property === "boundingSphere" || property === "boundingBox");
      const shape =
        (attributeClass && ["itemSize", "count", "normalized", "gpuType"].includes(property)) ||
        // three's plain `parameters` object, set once by the constructor (and by copy).
        (geometryClass && property === "parameters") ||
        (name === "InstancedMesh" &&
          ["count", "instanceMatrix", "instanceColor"].includes(property));
      const instanceCount = name === "InstancedMesh" && property === "count";
      const keepsParent =
        property === "parent" && readWord !== undefined && binding.getters.includes("__parentAt");
      const accessor: PropertyDescriptor = {
        configurable: true,
        get:
          (shape
            ? function (this: object) {
                if (property === "itemSize") {
                  // Keep NaN for index arithmetic but expose the omitted width as undefined.
                  const width = itemSizeOf(this);
                  return Number.isNaN(width) ? undefined : width;
                }
                if (instanceCount && engineCounted.has(this))
                  return runtime.get(refOf(this), property);
                let known = shapes.get(this);
                if (known === undefined) {
                  known = new Map();
                  shapes.set(this, known);
                }
                if (!known.has(property))
                  known.set(property, fromEngine(runtime.get(refOf(this), property)));
                return known.get(property);
              }
            : undefined) ??
          fastGetter(binding, property) ??
          (name === "AnimationMixer" && property === "stats"
            ? function (this: object) {
                let stats = mixerStats.get(this);
                if (stats !== undefined) return stats;
                const count = (name: string) => {
                  const read = (field: "total" | "inUse") => {
                    const counts = (
                      runtime.get(refOf(this), "stats") as Record<
                        string,
                        Record<string, number> | undefined
                      >
                    )[name];
                    if (counts === undefined)
                      throw new TypeError(`TN_BROWSER_STATS_MISSING: ${name}`);
                    return counts[field];
                  };
                  return Object.defineProperties(
                    {},
                    {
                      total: { get: () => read("total"), enumerable: true, configurable: true },
                      inUse: { get: () => read("inUse"), enumerable: true, configurable: true },
                    },
                  );
                };
                stats = {
                  actions: count("actions"),
                  bindings: count("bindings"),
                  controlInterpolants: count("controlInterpolants"),
                };
                mixerStats.set(this, stats);
                return stats;
              }
            : undefined) ??
          // `children`, `parent` and an object's hierarchy revision are the kept hierarchy answers: every
          // add, remove and attach moves the engine's counter, and nothing else changes who is under whom or
          // when a subtree last did (`Object3D::subtreeVersion`, stamped from that same counter). Core's camera
          // pass reads each rate root's revision every frame to keep its rig index (stress lab: 120 a frame).
          ((property === "children" ||
            property === "parent" ||
            property === "__hierarchyRevision") &&
          binding.getters.includes("__hierarchy")
            ? function (this: object) {
                if (glueCounting) propertyReads += 1;
                if (keepsParent && caching) return parentKept(this);
                if (property === "children") {
                  childrenReads += 1;
                  // The census names who reads it, though the cache answers without a crossing.
                  if (meter.counting) meter.record("read", refOf(this), "children");
                }
                const entry = hierarchyKept(this);
                if (entry === undefined) return fromEngine(runtime.get(refOf(this), property));
                if (!(property in entry))
                  entry[property] = fromEngine(runtime.get(refOf(this), property));
                return entry[property];
              }
            : mirrored(binding, property, setters) || bounds
              ? function (this: object) {
                  if (glueCounting) propertyReads += 1;
                  const legacy = legacyLabelled.has(property);
                  if (!caching && !legacy) return fromEngine(runtime.get(refOf(this), property));
                  const table = !legacy && animatedNames.has(property) ? animated : labels;
                  let known = table.get(this);
                  if (known === undefined) {
                    known = new Map();
                    table.set(this, known);
                  }
                  if (!known.has(property)) {
                    const value = fromEngine(runtime.get(refOf(this), property));
                    if (property === "geometry" || property === "material") take(value, this);
                    // The renderer computes a missing bound itself, so only a present one is kept.
                    if (bounds && value === null) return value;
                    known.set(property, value);
                  }
                  return known.get(property);
                }
              : function (this: object) {
                  if (glueCounting) propertyReads += 1;
                  return fromEngine(runtime.get(refOf(this), property));
                }),
        ...(lane !== undefined && write !== undefined
          ? {
              set(this: object, value: number) {
                const address = addressOf(this) + (lane[0] ?? 0);
                sharedTransformWrite?.(this, address, value);
                write(address, value);
              },
            }
          : setters.has(property)
            ? {
                set(this: object, value: unknown) {
                  // A pool counts its live instances one at a time: JS keeps the count (see `shape`) and the
                  // engine gets the last one before anything can read it. A bad one takes the engine's refusal.
                  if (
                    instanceCount &&
                    caching &&
                    !engineCounted.has(this) &&
                    Number.isInteger(value) &&
                    (value as number) >= 0 &&
                    (value as number) <= 0xffffffff
                  ) {
                    let known = shapes.get(this);
                    if (known === undefined) {
                      known = new Map();
                      shapes.set(this, known);
                    }
                    known.set(property, value);
                    counts.set(this, value as number);
                    return;
                  }
                  // A flag write of the value the flag holds changes nothing in the engine: a game
                  // writes `visible` on hundreds of nodes a frame, so those stay out of the bridge.
                  if (flag !== undefined && typeof value === "boolean" && flag(this) === value)
                    return;
                  if (inPlace !== undefined && typeof value === "boolean") {
                    (store as (address: number, byte: number) => void)(
                      addressOf(this) + (inPlace[0] ?? 0),
                      value ? 1 : 0,
                    );
                    return;
                  }
                  // The geometry the object held until this write: the mirror's answer, or the one JS
                  // last wrote (a mesh nothing has read since).
                  const prevGeometry =
                    property === "geometry"
                      ? (labels.get(this)?.get("geometry") ?? assignedGeometries.get(this))
                      : undefined;
                  if (caching && (mirrored(binding, property, setters) || bounds)) {
                    // A mirrored property's setter writes only that property: the others stay kept,
                    // and a write of the primitive the mirror holds changes nothing in the engine.
                    const legacy = legacyLabelled.has(property);
                    const known = (!legacy && animatedNames.has(property) ? animated : labels).get(
                      this,
                    );
                    if (
                      (value === null || typeof value !== "object") &&
                      known?.has(property) &&
                      known.get(property) === value
                    )
                      return;
                    labels.get(this)?.delete(property);
                    animated.get(this)?.delete(property);
                  } else {
                    labels.delete(this);
                    animated.delete(this);
                  }
                  // The shadow LOD sync re-walks the light root when this or the hierarchy moves. The walk
                  // already registered a chain for the caster, so a swap between two rungs of that same
                  // chain owes no walk: core's ModelLod does it as the camera orbits.
                  if (property === "geometry") {
                    const host = globalThis as Record<symbol, unknown>;
                    const chains = host[Symbol.for("threenative.discreteLodChains")] as
                      | WeakMap<object, { chain?: object }>
                      | undefined;
                    const chainOf = (candidate: unknown): object | undefined =>
                      candidate !== null && typeof candidate === "object"
                        ? chains?.get(candidate)?.chain
                        : undefined;
                    const prevChain = chainOf(prevGeometry);
                    if (!caching || prevChain === undefined || prevChain !== chainOf(value)) {
                      const key = Symbol.for("threenative.geometryAssignments");
                      host[key] = ((host[key] as number | undefined) ?? 0) + 1;
                    }
                    if (caching) assignedGeometries.set(this, value);
                    else assignedGeometries.delete(this);
                  }
                  runtime.set(
                    refOf(this),
                    property,
                    (name === "LightShadow" && property === "camera") ||
                      (name === "InstancedBufferAttribute" && property === "meshPerAttribute") ||
                      property === "customDepthMaterial" ||
                      property === "customDistanceMaterial" ||
                      (spotLight &&
                        (property === "map" || property === "iesMap" || property === "aspect"))
                      ? preserveUndefined(value)
                      : toEngine(value),
                  );
                  if (property === "geometry" || property === "material") take(value, this);
                  if (shape) {
                    let known = shapes.get(this);
                    if (known === undefined) {
                      known = new Map();
                      shapes.set(this, known);
                    }
                    known.set(property, value);
                    // The engine reads the same elements in the new grouping: `count` follows them.
                    if (property === "itemSize") {
                      itemSizes.set(this, Number(value));
                      known.delete("count");
                    }
                  }
                },
              }
            : {}),
      };
      Object.defineProperty(accessors, property, accessor);
      // three hides `id` (`Object.defineProperty(this, "id", { value })`), so a copy loop never
      // writes the getter-only field.
      if (materialClass && property === "clippingPlanes") {
        // Follow the shared retained-array accessor even on the instance's own field.
        own.push({
          key: property,
          descriptor: {
            configurable: true,
            enumerable: true,
            get(this: object) {
              return Reflect.get(accessors, property, this);
            },
            set(this: object, value: unknown) {
              Reflect.set(accessors, property, value, this);
            },
          },
        });
        continue;
      }
      if (materialClass)
        own.push({ key: property, descriptor: { ...accessor, enumerable: property !== "id" } });
    }
    // A dotted path whose head is no member of its own (three's plain `morphAttributes` object) is
    // a holder made per read, as the V8 adapter makes it: each tail reads and writes the full path.
    const holders = new Map<string, string[]>();
    // A getter-only head (three's `drawRange`) is a holder too, when every path under it is one level deep.
    const flatGetters = binding.getters.filter(
      (path) =>
        path.indexOf(".") === path.lastIndexOf(".") &&
        !binding.getters
          .concat(binding.members)
          .some(
            (other) =>
              other.startsWith(`${path.slice(0, path.indexOf("."))}.`) &&
              other.split(".").length > 2,
          ),
    );
    for (const path of new Set([...binding.setters, ...flatGetters])) {
      const dot = path.indexOf(".");
      if (dot < 0) continue;
      const head = path.slice(0, dot);
      if (binding.members.includes(head) || binding.getters.includes(head)) continue;
      const tails = holders.get(head) ?? [];
      if (!tails.includes(path)) tails.push(path);
      holders.set(head, tails);
    }
    for (const [head, paths] of holders) {
      Object.defineProperty(prototype, head, {
        configurable: true,
        get(this: object) {
          const ref = refOf(this);
          const holder = {};
          for (const path of paths) {
            const readable = binding.members.includes(path) || binding.getters.includes(path);
            Object.defineProperty(holder, path.slice(head.length + 1), {
              enumerable: true,
              ...(readable ? { get: () => fromEngine(runtime.get(ref, path)) } : {}),
              ...(setters.has(path)
                ? { set: (value: unknown) => runtime.set(ref, path, toEngine(value)) }
                : {}),
            });
          }
          return holder;
        },
      });
    }
    // A write-only setter (three's `texture.needsUpdate`) is a property too: without an accessor
    // the write lands on a plain JS property and never reaches the engine.
    for (const property of binding.setters) {
      if (property.includes(".") || Object.hasOwn(accessors, property) || skip.has(property))
        continue;
      Object.defineProperty(accessors, property, {
        configurable: true,
        set(this: object, value: unknown) {
          runtime.set(refOf(this), property, toEngine(value));
        },
      });
    }
    for (const callback of binding.callbacks) {
      Object.defineProperty(prototype, callback, {
        configurable: true,
        get(this: object) {
          return callbackFunctions.get(this)?.get(callback) ?? null;
        },
        set(this: object, fn: unknown) {
          const ref = refOf(this);
          const functions = callbackFunctions.get(this) ?? new Map();
          if (fn === null || fn === undefined) {
            runtime.setCallback(ref, callback, null);
            functions.delete(callback);
            callbackNames.get(ref.key)?.delete(callback);
            return;
          }
          if (typeof fn !== "function")
            throw new TypeError(`${callback} must be a function or null`);
          const self = new WeakRef(this);
          runtime.setCallback(ref, callback, (args) => {
            const target = self.deref();
            const current =
              target === undefined ? undefined : callbackFunctions.get(target)?.get(callback);
            current?.apply(target, args.map(fromEngine));
          });
          functions.set(callback, fn as (...args: unknown[]) => unknown);
          callbackFunctions.set(this, functions);
          callbackNames.set(ref.key, (callbackNames.get(ref.key) ?? new Set()).add(callback));
          hold(this);
        },
      });
    }
    // three's EventDispatcher, as the V8 adapter keeps it: listeners live in JS, and the engine
    // calls back once per native event type something listens to; `target` is set while they run.
    if (name === "EventDispatcher" || binding.methods.includes("addEventListener")) {
      const native = new Set(binding.events ?? []);
      type Listener = (this: object, event: Record<string, unknown>) => void;
      const listeners = new WeakMap<object, Map<string, Listener[]>>();
      const dispatch = (target: object, event: Record<string, unknown>): void => {
        const list = listeners.get(target)?.get(String(event.type));
        if (list === undefined) return;
        event.target = target;
        for (const listener of [...list]) listener.call(target, event);
        event.target = null;
      };
      const listenerArgs = (name: string, type: unknown, listener: unknown): Listener => {
        if (typeof type !== "string" || typeof listener !== "function")
          throw new TypeError(`${name} needs a type and a function`);
        return listener as Listener;
      };
      Object.defineProperties(prototype, {
        addEventListener: {
          configurable: true,
          writable: true,
          value(this: object, type: unknown, fn: unknown): void {
            const listener = listenerArgs("addEventListener", type, fn);
            const table = listeners.get(this) ?? new Map<string, Listener[]>();
            listeners.set(this, table);
            let list = table.get(type as string);
            if (!list?.length) {
              list = [];
              table.set(type as string, list);
              if (native.has(type as string)) {
                const ref = refOf(this);
                const self = new WeakRef(this);
                runtime.setCallback(ref, type as string, (args) => {
                  const target = self.deref();
                  if (target === undefined) return;
                  const event = fromEngine(args[0] as EngineValue) as Record<string, unknown>;
                  if (name === "AnimationMixer" && typeof event.action === "object" && event.action)
                    Reflect.set(event.action, OWNER, target);
                  dispatch(target, event);
                });
                callbackNames.set(
                  ref.key,
                  (callbackNames.get(ref.key) ?? new Set()).add(type as string),
                );
                hold(this);
              }
            }
            if (!list.includes(listener)) list.push(listener);
          },
        },
        hasEventListener: {
          configurable: true,
          writable: true,
          value(this: object, type: unknown, fn: unknown): boolean {
            const listener = listenerArgs("hasEventListener", type, fn);
            return (
              listeners
                .get(this)
                ?.get(type as string)
                ?.includes(listener) ?? false
            );
          },
        },
        removeEventListener: {
          configurable: true,
          writable: true,
          value(this: object, type: unknown, fn: unknown): void {
            const listener = listenerArgs("removeEventListener", type, fn);
            const table = listeners.get(this);
            const list = table?.get(type as string);
            if (table === undefined || list === undefined || !list.includes(listener)) return;
            list.splice(list.indexOf(listener), 1);
            if (list.length > 0) return;
            // Keep the empty list so dispatch still clears event.target, as in three.
            if (native.has(type as string)) {
              const ref = refOf(this);
              runtime.setCallback(ref, type as string, null);
              callbackNames.get(ref.key)?.delete(type as string);
            }
          },
        },
        dispatchEvent: {
          configurable: true,
          writable: true,
          value(this: object, event: unknown): void {
            if (typeof event !== "object" || event === null)
              throw new TypeError("dispatchEvent needs an event object");
            dispatch(this, event as Record<string, unknown>);
          },
        },
      });
    }
    // three gives Object3D, Material, Texture and BufferGeometry a `userData`; the engine classes
    // with a parent or a `dispose` are those.
    if (name === "LightShadow") wrapShadowCopies(prototype);
    if (hasUserData) Object.defineProperty(prototype, "userData", userData(graphNode));
    if (graphNode) {
      Object.defineProperty(prototype, "animations", animations);
      wrapChildren(
        prototype,
        binding.getters.includes("__hierarchy")
          ? (owner) => hierarchyKept(owner)?.children
          : () => undefined,
      );
      wrapCopy(prototype);
    }
    if (graphNode) {
      defineTraversal(
        prototype,
        name,
        binding.members.includes("children") || binding.getters.includes("children"),
        binding.methods.includes("__walk"),
        binding.getters.includes("__hierarchy") ? hierarchyKept : undefined,
        walked,
        raycasts(name),
      );
      if (!binding.methods.includes("dispose"))
        Object.defineProperty(prototype, "dispose", {
          configurable: true,
          writable: true,
          value: disposeObject,
        });
    }
    if (name === "Ray") {
      // three's own bodies: they read the origin and direction in place in the engine's memory.
      for (const query of [
        "at",
        "distanceSqToPoint",
        "distanceToPoint",
        "intersectBox",
        "intersectsBox",
        "intersectSphere",
        "intersectsSphere",
      ])
        Object.defineProperty(prototype, query, {
          configurable: true,
          writable: true,
          value: UpstreamRay.prototype[query as "at"],
        });
    }
    if (name === "Frustum") keepPlanes(prototype);
    if (name.endsWith("Texture") && binding.getters.includes("updateRanges"))
      withUpdateRanges(prototype, "texture");
    classes[name] = cls;
    byType.set(runtime.typeId(name), {
      prototype: accessors,
      node: graphNode,
      ...(materialClass ? { own } : {}),
    });
    typeNames.set(runtime.typeId(name), name);
  }
  /** Draws so far, and the draw count at each attribute's first `needsUpdate`. */
  let draws = 0;
  for (const name of ATTRIBUTE_CLASSES) {
    const cls = classes[name];
    if (cls !== undefined) {
      withUpdateRanges(cls.prototype);
      defineBulkWrites(
        cls.prototype,
        (target) =>
          arrays.get(target)?.array.length ?? Number(runtime.get(refOf(target), "array.length")),
      );
    }
  }
  const firstSends = new WeakMap<object, number>();
  if (attributeArray !== undefined && attributeWrite !== undefined) {
    for (const name of ATTRIBUTE_CLASSES) {
      const cls = classes[name];
      if (cls === undefined) continue;
      Object.defineProperty(cls.prototype, "array", {
        configurable: true,
        get(this: object) {
          let entry = arrays.get(this);
          if (entry === undefined) {
            entry = { array: attributeArray.call(runtime, refOf(this)) };
            arrays.set(this, entry);
          }
          // A storage attribute's array is its initial contents: a kernel writes the GPU copy, never this array,
          // so reading it is not an edit, and writing it back would overwrite the kernel's result.
          if (!storageAttribute(this) && !pending.has(this)) {
            // This read makes the next engine call send the whole array, so the census counts it as a crossing.
            // ponytail: one crossing whatever the array's size; weigh it by bytes if a large array read a few
            // times a frame ever goes unnamed.
            if (meter.counting) meter.record("get", refOf(this), "array");
            pending.add(this);
          }
          return entry.array;
        },
      });
      // three's per-element getters read the attribute's own array; one engine call each made a vertex
      // walk (core's pose measurement over a licensed forest) cost 15 s of load. They read the shadow,
      // which the engine's own mutators keep in step, fetched once without marking it pending: the game
      // never holds this array, so there is no edit to write back.
      const shadow = (attribute: object): TypedArray => {
        let entry = arrays.get(attribute);
        if (entry === undefined) {
          entry = { array: attributeArray.call(runtime, refOf(attribute)) };
          arrays.set(attribute, entry);
        }
        return entry.array;
      };
      const component = (attribute: object, index: number, lane: number): number | undefined => {
        const array = shadow(attribute);
        const value = array[index * itemSizeOf(attribute) + lane];
        return (attribute as { normalized?: boolean }).normalized === true
          ? denormalize(value, array)
          : value;
      };
      Object.defineProperties(cls.prototype, {
        getX: {
          configurable: true,
          value(this: object, i: number) {
            return component(this, i, 0);
          },
        },
        getY: {
          configurable: true,
          value(this: object, i: number) {
            return component(this, i, 1);
          },
        },
        getZ: {
          configurable: true,
          value(this: object, i: number) {
            return component(this, i, 2);
          },
        },
        getW: {
          configurable: true,
          value(this: object, i: number) {
            return component(this, i, 3);
          },
        },
        getComponent: {
          configurable: true,
          value(this: object, i: number, lane: number) {
            return component(this, i, lane);
          },
        },
      });
      // needsUpdate is a property write, not a call: it hands the shadow to the engine as it stands.
      // Declared update ranges send only themselves, as three's own upload does
      // (WebGPUAttributeUtils.updateAttribute): a 10,000-instance batch that rewrote 40 records sent
      // all 10,000 each time. An edit outside the declared ranges stays unsent, as on three's GPU.
      // three makes the GPU buffer from the whole array and reads no range then, so until a draw has
      // followed the first send the whole array goes: a grown table declares only the rows it copied.
      // ponytail: any draw counts as this attribute's first; ask the engine per store if one hidden
      // through that draw ever needs undeclared edits.
      const needsUpdate = Object.getOwnPropertyDescriptor(cls.prototype, "needsUpdate");
      if (needsUpdate?.set !== undefined)
        Object.defineProperty(cls.prototype, "needsUpdate", {
          ...needsUpdate,
          set(this: object, value: unknown) {
            const entry = arrays.get(this);
            if (value === true && entry !== undefined) {
              const firstSent = firstSends.get(this);
              if (firstSent === undefined) firstSends.set(this, draws);
              const ranges =
                firstSent === undefined || firstSent === draws ? [] : uploadRanges(this);
              if (ranges.length === 0) attributeWrite.call(runtime, refOf(this), entry.array);
              for (const { start, count } of ranges) {
                const end = Math.min(start + count, entry.array.length);
                if (end > start)
                  attributeWrite.call(
                    runtime,
                    refOf(this),
                    entry.array.subarray(start, end),
                    start,
                  );
              }
              pending.delete(this);
              dirty.delete(this);
            }
            needsUpdate.set?.call(this, value);
          },
        });
    }
  }
  for (const [name, cls] of Object.entries(classes)) {
    const entry = entries.get(name);
    const parent = entry?.extends ? classes[entry.extends] : undefined;
    if (parent !== undefined) Object.setPrototypeOf(cls.prototype, parent.prototype);
    // Flags come from the whole chain: `Material` is unbound, yet a material is `isMaterial`.
    for (
      let link = entry;
      link !== undefined;
      link = link.extends ? entries.get(link.extends) : undefined
    )
      // Writable: three's own value classes assign `this.isColor = true` in their constructors.
      for (const field of (link.fields ?? []).filter(isTypeFlagField)) {
        // A registered getter takes precedence over a fallback type marker.
        if (Object.getOwnPropertyDescriptor(cls.prototype, field.name)?.get) continue;
        Object.defineProperty(cls.prototype, field.name, {
          configurable: true,
          writable: true,
          value: true,
        });
      }
  }
  // PRD-828: the engine advances a whole frame's animation rigs in one crossing. Core finds it by this
  // name and keeps its own per-rig loop when a backend installs nothing, so this cannot change a game
  // that runs on a backend without it.
  if (source.animTick !== undefined) {
    (globalThis as { __tnAnimationTick?: unknown }).__tnAnimationTick = (
      rigs: readonly {
        readonly mixer: object;
        readonly action: object | null;
        readonly strideRoot: object | null;
        readonly dt: number;
        readonly elapsed: number;
        readonly step: boolean;
        readonly reset: boolean;
        readonly lastRate: number;
        readonly clipGroundSpeed: number;
        readonly strideSync: boolean;
      }[],
      status: Float64Array,
    ): void => {
      const count = rigs.length;
      if (count === 0) return;
      const mixers: ReturnType<typeof refOf>[] = [];
      const actions: (ReturnType<typeof refOf> | null)[] = [];
      const roots: (ReturnType<typeof refOf> | null)[] = [];
      const values = new Float64Array(count * 5);
      for (let i = 0; i < count; i += 1) {
        const rig = rigs[i];
        if (rig === undefined) continue;
        mixers.push(refOf(rig.mixer));
        actions.push(rig.action === null ? null : refOf(rig.action));
        roots.push(rig.strideRoot === null ? null : refOf(rig.strideRoot));
        values[i * 5] = rig.dt;
        values[i * 5 + 1] = rig.elapsed;
        values[i * 5 + 2] = rig.clipGroundSpeed;
        values[i * 5 + 3] = rig.lastRate;
        // bit 0: the stride convention applies; bit 1: the action is real; bit 2: the body is real;
        // bit 3: this tick poses the rig; bit 4: the player spent ticks this batch did not.
        values[i * 5 + 4] =
          (rig.strideSync ? 1 : 0) |
          (rig.action === null ? 0 : 2) |
          (rig.strideRoot === null ? 0 : 4) |
          (rig.step ? 8 : 0) |
          (rig.reset ? 16 : 0);
      }
      crossings += 1;
      const first = mixers[0];
      if (meter.counting && first !== undefined) meter.record("call", first, "tn_anim_tick");
      source.animTick?.({ mixers, actions, roots, values, status });
      // Nothing to invalidate: every field this call writes — the mixer's `time`, the action's `time`,
      // `timeScale` and `weight` — is an engine-memory field on this back end (`fastGetter` over
      // `readDoubles` in the registry's `fields`), not a JS mirror, so a read after it is the engine's
      // answer. `bridge-mirror.spec.ts` pins exactly that.
    };
  }
  // A crowd whose clip times the game owns: core's `poseMixers` finds this by name, as above.
  if (source.animPose !== undefined) {
    (globalThis as { __tnAnimationPose?: unknown }).__tnAnimationPose = (
      mixers: readonly object[],
      delta: number,
    ): boolean => {
      // Another three in this realm has its own mixers: core poses those with their own methods.
      if (mixers.some((mixer) => (mixer as Partial<IWrapped>)[REF] === undefined)) return false;
      const refs = mixers.map((mixer) => refOf(mixer));
      const first = refs[0];
      if (first === undefined) return true;
      crossings += 1;
      if (meter.counting) meter.record("call", first, "tn_anim_pose");
      source.animPose?.(refs, delta);
      // A clip can write any property of its rig: what JS kept of animated ones is stale, as after `mixer.update`.
      animated = new WeakMap();
      return true;
    };
  }

  return {
    classes,
    wrap,
    flush: () => {
      draws += 1;
      noteUpload();
      flush();
    },
    crossings: () => crossings,
    // The back end's running totals, for TN_FRAME_BUDGET.counters.engine. `hierarchyMoves` is the
    // engine's hierarchy counter itself: each move drops every cache keyed on it, here and in C++.
    counters: () => {
      // Crossings ride their own series, TN_FRAME_BUDGET.counters.bridgeCrossings (__tnCrossingCount).
      // `methodCalls` and `propertyReads` are the glue entries that series cannot see: every wrapper
      // entry, crossed or answered by the cache.
      const totals: Record<string, number> = {
        childrenReads,
        methodCalls,
        propertyReads,
        walkVisits,
      };
      if (debug !== undefined) {
        // Getter-equivalent estimate, calibrated on this host; no per-crossing timer.
        const estimated = ((debug.totals.bridgeCrossings ?? 0) * calibratedCrossingMicros()) / 1000;
        debug.add(
          "bridgeCrossingMs",
          Math.max(0, estimated - (debug.totals.bridgeCrossingMs ?? 0)),
          "bridge",
          "browser-backend.ts",
          "estimated-ms",
        );
        debug.add("bridgeLiveWrappers", 0, "bridge", "browser-backend.ts", "gauge");
        const setter = "browser-backend.ts:shared transform setter";
        if (sharedWrites > 0) debug.add("sharedTransformWrites", sharedWrites, "scene", setter);
        if (unchangedSharedWrites > 0)
          debug.add("unchangedSharedTransformWrites", unchangedSharedWrites, "scene", setter);
        sharedWrites = 0;
        unchangedSharedWrites = 0;
        Object.assign(totals, debug.totals);
        totals.bridgeLiveWrappers = wrappers.size;
        totals.bridgeDroppedObservations = debug.dropped;
      }
      if (readWord === undefined) return totals;
      if (hierarchyAt !== undefined) totals.hierarchyMoves = readWord(hierarchyAt);
      // Debug uses coherent 64-bit totals; off retains the original single-word census.
      for (const [counter, address, divisor] of engineCountersAt) {
        let value: number;
        if (debug === undefined) value = readWord(address) >>> 0;
        else {
          let before: number;
          let high: number;
          let low: number;
          do {
            before = readWord(address + 4) >>> 0;
            low = readWord(address) >>> 0;
            high = readWord(address + 4) >>> 0;
          } while (before !== high);
          value = high * 0x100000000 + low;
        }
        totals[counter] = value / divisor;
      }
      return totals;
    },
    collect() {
      meter.frame();
      debug?.frame();
      glueCounting =
        debug !== undefined || (globalThis as Record<string, unknown>)[ENGINE_COST_KNOB] === true;
      const wanted = cacheWanted();
      // A setter or method drops an object's kept answers whether or not the cache is on, so turning it
      // back on keeps nothing stale; the two tables that other calls drop are emptied anyway.
      if (wanted !== caching) {
        caching = wanted;
        animated = new WeakMap();
        scheduling = new WeakMap();
        kept = new WeakMap();
      }
      if (
        hierarchyAt !== undefined &&
        readWord !== undefined &&
        readWord(hierarchyAt) !== keptVersion
      )
        kept = new WeakMap();
      // A wrapper handed out since the last safe point is asked now: the engine either references it (it
      // settles) or does not (JS alone keeps it). A settled wrapper is asked again a sixty-fourth of the
      // settled set per safe point, round robin (a live Set iterator): Midway settles about 50,000
      // scene-attached wrappers, and asking an eighth of them every frame cost 2.5 ms of a 21 ms frame.
      // The sixty-fourth is of the pass's peak, so releases during a pass do not shrink it: a wrapper the
      // engine lets go is asked within two passes (tests/browser-backend-gc.ts). Holding a wrapper a
      // little longer only delays its release.
      // A kept wrapper is asked in the same pass: one the engine let go, or holds twice by now, is no longer kept.
      const epoch = runtime.ownershipEpoch?.();
      const moved = epoch === undefined || epoch !== epochSeen;
      // The native adapter's rule (adapter.cpp `collect`): a change the epoch cannot see is caught by a
      // pass every FULL_PASS_EVERY safe points.
      if (moved || ++sinceFullPass >= FULL_PASS_EVERY) {
        epochSeen = epoch;
        sinceFullPass = 0;
        passDue = true;
      }
      if (held.size === 0 && !passDue) return;
      const candidates: object[] = [];
      // A kept wrapper that a call was given stays where it is while no ownership moved.
      for (const wrapper of held)
        if (moved || refOf(wrapper).holder === undefined) candidates.push(wrapper);
      held.clear();
      const edges: IEngineRef[] = [];
      const total = () => settled.size + edged.size;
      peak = Math.max(peak, total());
      const budget = passDue ? Math.ceil(peak / SETTLED_PASS) : 0;
      const fresh = candidates.length;
      while (candidates.length + edges.length < fresh + budget) {
        const next = cursor.next();
        if (!next.done) {
          candidates.push(next.value);
          continue;
        }
        const edge = edgeCursor.next();
        if (!edge.done) {
          edges.push(edge.value);
          continue;
        }
        cursor = settled.values();
        edgeCursor = edged.values();
        peak = total();
        // A whole pass ran with the epoch unmoved: nothing it already asked can have changed since.
        if (epoch !== undefined && epochAtPass === epoch) passDue = false;
        epochAtPass = epoch;
        // An emptied set would restart forever: a safe point that let the last wrapper go hung here.
        if (candidates.length + edges.length > fresh || peak === 0) break;
      }
      if (candidates.length + edges.length === 0) return;
      const refs = candidates.map(refOf);
      const counts = runtime.engineReferences?.(refs.concat(edges));
      // The candidates that one engine object holds, where its wrapper can be found.
      const alone: number[] = [];
      const holders: (object | undefined)[] = [];
      for (let i = 0; i < refs.length; i++) {
        const ref = refs[i] as IEngineRef;
        if (counts?.[i] === 1 && (ref.taker !== undefined || byType.get(ref.type)?.node))
          alone.push(i);
      }
      if (alone.length > 0 && runtime.soleHolders !== undefined) {
        const answers = runtime.soleHolders(
          alone.map((i) => refs[i] as IEngineRef),
          alone.map((i) => {
            const taker = refs[i]?.taker?.deref() as IWrapped | undefined;
            return taker?.[REF];
          }),
        );
        let last: IEngineRef | null = null;
        let holder: object | undefined;
        for (let at = 0; at < answers.length; at++) {
          const answer = answers[at] as IEngineRef | null;
          if (answer !== last) {
            last = answer;
            holder = answer === null ? undefined : wrappers.get(refId(answer))?.deref();
            // A frozen holder takes no list of what it keeps: the object stays a root.
            if (holder !== undefined && !Object.isExtensible(holder)) holder = undefined;
          }
          holders[alone[at] as number] = holder;
        }
      }
      for (let i = 0; i < refs.length; i++) {
        const wrapper = candidates[i] as object;
        const count =
          counts !== undefined
            ? (counts[i] as number)
            : Number(
                callbackNames.has((refs[i] as IEngineRef).key) &&
                  runtime.get(refs[i] as IEngineRef, "parent") !== null,
              );
        decide(wrapper, count, holders[i]);
      }
      for (let i = 0; i < edges.length; i++) {
        const count = counts?.[refs.length + i] ?? 0;
        if (count === 1) continue;
        const ref = edges[i] as IEngineRef;
        const wrapper = wrappers.get(refId(ref))?.deref();
        if (wrapper === undefined) edged.delete(ref);
        else if (ref.holder !== undefined) decide(wrapper, count);
      }
    },
  };
}
