/**
 * The Three.js API parity sweep (PRD-960): every method and field a game can reach, called with
 * every argument shape `@types/three` allows, on the pinned upstream three and on the game-facing
 * web engine (`bindWebEngine` over the Wasm ABI), under node.
 *
 *   tsx tests/compatibility/sweep.ts <tn-native-engine-abi-module.js> [--out report.json]
 *   tsx tests/compatibility/sweep.ts <module.js> --check tests/compatibility/sweep-baseline.json
 *   tsx tests/compatibility/sweep.ts <module.js> --write-baseline tests/compatibility/sweep-baseline.json
 *                               (also rewrites src/unsupported-field-table.ts, the table of ignored renderer fields)
 *
 * A gap is a case upstream answers and the engine does not: the member is missing, it throws, or a
 * plain number, boolean or string answer differs. A case upstream itself throws on is not a gap.
 * The method list comes from upstream's prototype chain, the argument types from the catalog
 * overloads along the class's `extends` chain; a method with no typed overload is counted, not
 * guessed. `--check` fails on a gap the baseline does not list (a ratchet: the list only shrinks)
 * and names every listed gap that now passes, so the fix removes it from the baseline.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { TnAbiModule } from "../../src/browser-backend.js";
import { bindWebEngine } from "../../src/browser-entry.js";

type Obj = Record<string, unknown>;
type Ns = Record<string, unknown>;
type Ctor = new (...args: unknown[]) => Obj;
type Fn = (...args: unknown[]) => unknown;
/** Builds one argument in one namespace, so both sides get the same value as their own objects. */
type Make = (ns: Ns) => unknown;
interface IVariant {
  readonly label: string;
  readonly make: Make;
}
interface IParameter {
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
  /** `...objects: Object3D[]`: each argument is one element, so the shapes are the element type's. */
  readonly rest?: boolean;
}
interface ICatalogClass {
  readonly name: string;
  readonly kind: string;
  readonly extends?: string | null;
  readonly constructor?: readonly IParameter[];
  readonly fields?: readonly { readonly name: string; readonly type: string }[];
  readonly methods?: readonly {
    readonly name: string;
    readonly overloads: readonly { readonly parameters: readonly IParameter[] }[];
  }[];
}
export interface IGap {
  readonly id: string;
  readonly kind: "class" | "missing" | "throws" | "mismatch";
  readonly detail: string;
}

const PACKAGE_ROOT = path.join(import.meta.dirname, "..", "..");
const neu = (ns: Ns, name: string, ...args: unknown[]): Obj => new (ns[name] as Ctor)(...args);

// ---------------------------------------------------------------------------------------------
// Argument shapes, by the catalog's type text. The first variant is the base call; the rest are
// each tried alone, one parameter at a time.

const OBJECT3D_KINDS = [
  "Object3D",
  "Group",
  "Mesh",
  "InstancedMesh",
  "SkinnedMesh",
  "Points",
  "Line",
  "LineSegments",
  "Sprite",
  "LOD",
  "Bone",
  "PerspectiveCamera",
  "OrthographicCamera",
  "DirectionalLight",
  "PointLight",
  "SpotLight",
  "AmbientLight",
  "HemisphereLight",
  "Scene",
];

function variant(label: string, make: Make): IVariant {
  return { label, make };
}
const of = (name: string, ...args: unknown[]): IVariant =>
  variant(name, (ns) => neu(ns, name, ...args));

function receiver(ns: Ns, name: string): Obj {
  const recipe = RECIPES[name];
  return recipe === undefined ? neu(ns, name) : recipe(ns);
}

/** Constructor arguments for the classes whose defaults upstream refuses or leaves unusable. */
const RECIPES: Record<string, (ns: Ns) => Obj> = {
  Mesh: (ns) => neu(ns, "Mesh", neu(ns, "BoxGeometry"), neu(ns, "MeshStandardMaterial")),
  InstancedMesh: (ns) =>
    neu(ns, "InstancedMesh", neu(ns, "BoxGeometry"), neu(ns, "MeshStandardMaterial"), 4),
  SkinnedMesh: (ns) =>
    neu(ns, "SkinnedMesh", neu(ns, "BoxGeometry"), neu(ns, "MeshStandardMaterial")),
  Points: (ns) => neu(ns, "Points", neu(ns, "BoxGeometry"), neu(ns, "PointsMaterial")),
  Line: (ns) => neu(ns, "Line", neu(ns, "BoxGeometry"), neu(ns, "LineBasicMaterial")),
  LineSegments: (ns) =>
    neu(ns, "LineSegments", neu(ns, "BoxGeometry"), neu(ns, "LineBasicMaterial")),
  Sprite: (ns) => neu(ns, "Sprite", neu(ns, "SpriteMaterial")),
  Fog: (ns) => neu(ns, "Fog", 0x808080, 1, 100),
  FogExp2: (ns) => neu(ns, "FogExp2", 0x808080, 0.01),
  BufferAttribute: (ns) => neu(ns, "BufferAttribute", new Float32Array(12), 3),
  Float32BufferAttribute: (ns) => neu(ns, "Float32BufferAttribute", new Float32Array(12), 3),
  InstancedBufferAttribute: (ns) => neu(ns, "InstancedBufferAttribute", new Float32Array(16), 4),
  DataTexture: (ns) => neu(ns, "DataTexture", new Uint8Array(16), 2, 2),
  // A game always hands these their subject: a mixer its root, a spline its points.
  AnimationMixer: (ns) => neu(ns, "AnimationMixer", neu(ns, "Object3D")),
  CatmullRomCurve3: (ns) =>
    neu(ns, "CatmullRomCurve3", [
      neu(ns, "Vector3", 0, 0, 0),
      neu(ns, "Vector3", 1, 2, 3),
      neu(ns, "Vector3", 4, 0, 1),
    ]),
  Int8BufferAttribute: (ns) => neu(ns, "Int8BufferAttribute", new Int8Array(12), 3),
  Int16BufferAttribute: (ns) => neu(ns, "Int16BufferAttribute", new Int16Array(12), 3),
  Int32BufferAttribute: (ns) => neu(ns, "Int32BufferAttribute", new Int32Array(12), 3),
  Uint8BufferAttribute: (ns) => neu(ns, "Uint8BufferAttribute", new Uint8Array(12), 3),
  Uint8ClampedBufferAttribute: (ns) =>
    neu(ns, "Uint8ClampedBufferAttribute", new Uint8ClampedArray(12), 3),
  Uint16BufferAttribute: (ns) => neu(ns, "Uint16BufferAttribute", new Uint16Array(12), 3),
  Uint32BufferAttribute: (ns) => neu(ns, "Uint32BufferAttribute", new Uint32Array(12), 3),
  Float16BufferAttribute: (ns) => neu(ns, "Float16BufferAttribute", new Uint16Array(12), 3),
};

const SHAPES: Record<string, readonly IVariant[]> = {
  number: [variant("1", () => 1), variant("0", () => 0), variant("2.5", () => 2.5)],
  /** A count, index or extent: three floors nothing, so a fraction there is a caller bug, not a shape. */
  integer: [variant("1", () => 1), variant("0", () => 0), variant("2", () => 2)],
  boolean: [variant("true", () => true), variant("false", () => false)],
  string: [variant("'a'", () => "a")],
  EulerOrder: [variant("'XYZ'", () => "XYZ"), variant("'ZYX'", () => "ZYX")],
  ColorRepresentation: [
    variant("Color", (ns) => neu(ns, "Color", 1, 0.5, 0)),
    variant("hex", () => 0xff8000),
    variant("'#ff8000'", () => "#ff8000"),
    variant("'skyblue'", () => "skyblue"),
    variant("'rgb()'", () => "rgb(255, 128, 0)"),
  ],
  Vector2: [of("Vector2", 1, 2)],
  Vector2Like: [of("Vector2", 1, 2), variant("{x,y}", () => ({ x: 1, y: 2 }))],
  Vector3: [of("Vector3", 1, 2, 3)],
  Vector3Like: [of("Vector3", 1, 2, 3), variant("{x,y,z}", () => ({ x: 1, y: 2, z: 3 }))],
  Vector4: [of("Vector4", 1, 2, 3, 4)],
  Vector4Like: [
    of("Vector4", 1, 2, 3, 4),
    variant("{x,y,z,w}", () => ({ x: 1, y: 2, z: 3, w: 4 })),
  ],
  Quaternion: [of("Quaternion", 0, 0, 0, 1)],
  QuaternionLike: [
    of("Quaternion", 0, 0, 0, 1),
    variant("{x,y,z,w}", () => ({ x: 0, y: 0, z: 0, w: 1 })),
  ],
  Euler: [of("Euler", 0.1, 0.2, 0.3)],
  Color: [of("Color", 1, 0.5, 0)],
  Matrix3: [of("Matrix3")],
  Matrix4: [of("Matrix4")],
  Box2: [
    variant("Box2", (ns) => neu(ns, "Box2", neu(ns, "Vector2", -1, -1), neu(ns, "Vector2", 1, 1))),
  ],
  Box3: [
    variant("Box3", (ns) =>
      neu(ns, "Box3", neu(ns, "Vector3", -1, -1, -1), neu(ns, "Vector3", 1, 1, 1)),
    ),
  ],
  Sphere: [variant("Sphere", (ns) => neu(ns, "Sphere", neu(ns, "Vector3"), 1))],
  Plane: [variant("Plane", (ns) => neu(ns, "Plane", neu(ns, "Vector3", 0, 1, 0), 0))],
  Frustum: [variant("Frustum", (ns) => neu(ns, "Frustum"))],
  Ray: [variant("Ray", (ns) => neu(ns, "Ray", neu(ns, "Vector3"), neu(ns, "Vector3", 0, 0, -1)))],
  Line3: [of("Line3")],
  Triangle: [of("Triangle")],
  Layers: [of("Layers")],
  Object3D: OBJECT3D_KINDS.map((name) => variant(name, (ns) => receiver(ns, name))),
  Camera: [
    variant("PerspectiveCamera", (ns) => neu(ns, "PerspectiveCamera")),
    variant("OrthographicCamera", (ns) => neu(ns, "OrthographicCamera")),
  ],
  Scene: [of("Scene")],
  Material: [of("MeshStandardMaterial"), of("MeshBasicMaterial"), of("MeshPhysicalMaterial")],
  BufferGeometry: [of("BoxGeometry"), of("BufferGeometry")],
  BufferAttribute: [variant("BufferAttribute", (ns) => receiver(ns, "BufferAttribute"))],
  Texture: [of("Texture"), variant("DataTexture", (ns) => receiver(ns, "DataTexture"))],
  EventListener: [variant("fn", () => () => {})],
  "ArrayLike<number>": [variant("number[16]", () => Array.from({ length: 16 }, (_, i) => i))],
  "number[]": [variant("number[16]", () => Array.from({ length: 16 }, (_, i) => i))],
  "number[] | ArrayLike<number>": [
    variant("number[16]", () => Array.from({ length: 16 }, (_, i) => i)),
    variant("Float32Array", () => new Float32Array(16)),
  ],
};
SHAPES["Object3D[]"] = (SHAPES.Object3D ?? []).map((one) =>
  variant(`[${one.label}]`, (ns) => [one.make(ns)]),
);

/** The shapes one catalog type text admits; a union is the union of its members' shapes. */
const INTEGER_NAME =
  /index|count|start|offset|id$|width|height|depth|segments|size|level|layer|divisions|length/iu;

function shapes(type: string): readonly IVariant[] | null {
  const members = type
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part !== "null" && part !== "undefined");
  const out: IVariant[] = [];
  for (const member of members) {
    const known = SHAPES[member];
    if (known === undefined) return null;
    out.push(...known);
  }
  return out.length === 0 ? null : out;
}

// ---------------------------------------------------------------------------------------------
// Cases.

interface ICase {
  readonly id: string;
  /** The class whose receiver the case builds: a class the engine refuses is one gap, not one per member. */
  readonly owner?: string;
  /** Runs the case in one namespace and returns its answer; a throw is the namespace's refusal. */
  readonly run: (ns: Ns) => unknown;
}

interface IArgumentList {
  readonly label: string;
  readonly make: (ns: Ns) => unknown[];
}

/** Argument lists: the base call, then each later variant of one parameter at a time. */
export function argumentLists(
  parameters: readonly IParameter[],
): { label: string; make: (ns: Ns) => unknown[] }[] | null {
  const per: (readonly IVariant[])[] = [];
  for (const parameter of parameters) {
    const type = parameter.rest === true ? parameter.type.replace(/\[\]$/u, "") : parameter.type;
    const found = shapes(type === "number" && INTEGER_NAME.test(parameter.name) ? "integer" : type);
    if (found === null) {
      if (parameter.optional) break; // stop at the first optional parameter we cannot build
      return null;
    }
    per.push(found);
  }
  const base = per.map((variants) => variants[0] as IVariant);
  const lists = [
    { label: base.map((v) => v.label).join(", "), make: (ns: Ns) => base.map((v) => v.make(ns)) },
  ];
  per.forEach((variants, index) => {
    for (const next of variants.slice(1)) {
      const args = base.map((v, at) => (at === index ? next : v));
      lists.push({
        label: args.map((v) => v.label).join(", "),
        make: (ns) => args.map((v) => v.make(ns)),
      });
    }
  });
  return lists;
}

function prototypeMethods(instance: object): string[] {
  const names = new Set<string>();
  for (
    let proto = Object.getPrototypeOf(instance);
    proto !== null && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  )
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === "constructor" || name.startsWith("_")) continue;
      const descriptor = Object.getOwnPropertyDescriptor(proto, name);
      if (typeof descriptor?.value === "function") names.add(name);
    }
  return [...names].sort();
}

/** Methods a sweep must not call: they need a GPU, a network, a DOM or an async settle. */
const SKIP_METHOD =
  /^(load|loadAsync|parse|parseAsync|compileAsync|renderAsync|init|setPath|setResourcePath|setCrossOrigin|setRequestHeader|setWithCredentials|toJSON|fromJSON|customProgramCacheKey|dispatchEvent|onBeforeRender|onAfterRender|onBeforeShadow|onAfterShadow|raycast|updateMorphTargets|build|setup|setup[A-Z]\w*|setDefaultValues)$/u;
const SKIP_CLASS =
  /(Loader|Renderer|Backend|Node|Pass|Helper|Controls|Audio|Exporter|Generator|Manager|Pipeline|Shader|Storage|Info|Bindings|Library|Utils|Builder)$|^(Material|Light|Curve|Clock|Timer|Cache|Source|Uniform|ImageBitmapLoader|PropertyBinding|Interpolant|WebGLRenderTarget|RenderTarget|CubeTexture|CubeCamera|VideoTexture|CanvasTexture|CompressedTexture|ArrayCamera|StereoCamera)$/u;

function catalogClasses(): Map<string, ICatalogClass> {
  const catalog = JSON.parse(
    readFileSync(path.join(PACKAGE_ROOT, "api", "catalog.json"), "utf8"),
  ) as {
    entries: ICatalogClass[];
  };
  return new Map(
    catalog.entries.filter((entry) => entry.kind === "class").map((entry) => [entry.name, entry]),
  );
}

/** The first typed overload of `method` along the class's `extends` chain. */
/** The catalog type of `field` along the class's `extends` chain, or null when no class declares it. */
function fieldType(
  classes: Map<string, ICatalogClass>,
  className: string,
  field: string,
): string | null {
  for (
    let at = classes.get(className);
    at !== undefined;
    at = at.extends ? classes.get(at.extends) : undefined
  ) {
    const found = at.fields?.find((f) => f.name === field);
    if (found !== undefined) return found.type;
  }
  return null;
}

/**
 * Every class on upstream's own prototype chain that the catalog lists, nearest first:
 * `Uint16BufferAttribute` is listed with no members, and its methods are `BufferAttribute`'s.
 */
function catalogAncestors(classes: Map<string, ICatalogClass>, C: Ctor): string[] {
  const names: string[] = [];
  for (
    let at: unknown = C;
    typeof at === "function" && at.name !== "";
    at = Object.getPrototypeOf(at)
  )
    if (classes.has(at.name)) names.push(at.name);
  return names;
}

/** The first non-null answer over `names`, nearest class first. */
function firstOf<T>(names: readonly string[], read: (name: string) => T | null): T | null {
  for (const name of names) {
    const found = read(name);
    if (found !== null) return found;
  }
  return null;
}

function overloadsOf(
  classes: Map<string, ICatalogClass>,
  className: string,
  method: string,
): readonly (readonly IParameter[])[] | null {
  for (
    let at = classes.get(className);
    at !== undefined;
    at = at.extends ? classes.get(at.extends) : undefined
  ) {
    const found = at.methods?.find((m) => m.name === method);
    if (found !== undefined && found.overloads.length > 0)
      return found.overloads.map((o) => o.parameters);
  }
  return null;
}

/** `new C(...)` with each constructor shape: `new Fog('#fff')` is as much API as `fog.color.set('#fff')`. */
function constructorCases(className: string, entry: ICatalogClass | undefined): ICase[] {
  const parameters = entry?.constructor;
  if (!Array.isArray(parameters) || parameters.length === 0) return [];
  return (argumentLists(parameters) ?? []).map((list) => ({
    id: `new ${className}(${list.label})`,
    run: (ns: Ns) => neu(ns, className, ...list.make(ns)),
  }));
}

class ObservedEffect {
  constructor(readonly values: readonly number[]) {}
}

function observedEffect(method: string, target: Obj): ObservedEffect | undefined {
  if (method === "addGroup" || method === "clearGroups") {
    const groups = target.groups as { start: number; count: number; materialIndex: number }[];
    return new ObservedEffect([
      groups.length,
      ...groups.flatMap((g) => [g.start, g.count, g.materialIndex]),
    ]);
  }
  if (method === "setDrawRange") {
    const range = target.drawRange as { start: number; count: number };
    return new ObservedEffect([range.start, range.count]);
  }
  if (method === "lookAt") {
    const { x, y, z, w } = target.quaternion as Record<"x" | "y" | "z" | "w", number>;
    return new ObservedEffect([x, y, z, w]);
  }
  if (method === "updateMatrixWorld") {
    const matrix = target.matrixWorld as { elements: ArrayLike<number> };
    return new ObservedEffect(Array.from(matrix.elements));
  }
  return undefined;
}

function methodCase(className: string, method: string, list: IArgumentList): ICase {
  return {
    id: `${className}.${method}(${list.label})`,
    owner: className,
    run: (ns) => {
      const target = receiver(ns, className);
      const fn = target[method];
      if (typeof fn !== "function")
        throw new Error(`TN_SWEEP_MISSING: ${className}.${method} is not a function`);
      if (method === "updateMatrixWorld") (target.position as Obj).x = 3;
      if (method === "clearGroups") (target.addGroup as Fn).call(target, 1, 2, 3);
      const answer = (fn as Fn).apply(target, list.make(ns));
      return answer === undefined ? observedEffect(method, target) : answer;
    },
  };
}

function methodCases(
  classes: Map<string, ICatalogClass>,
  className: string,
  typedAs: readonly string[],
  sample: Obj,
  untyped: string[],
): ICase[] {
  const cases = new Map<string, ICase>();
  for (const method of prototypeMethods(sample)) {
    if (SKIP_METHOD.test(method)) continue;
    // No typed overload: a method upstream declares with no parameters is still called bare.
    const overloads =
      firstOf(typedAs, (name) => overloadsOf(classes, name, method)) ??
      ((sample[method] as Fn).length === 0 ? [[]] : null);
    if (overloads === null) {
      untyped.push(`${className}.${method}`);
      continue;
    }
    for (const parameters of overloads)
      for (const list of argumentLists(parameters) ?? []) {
        const one = methodCase(className, method, list);
        if (!cases.has(one.id)) cases.set(one.id, one);
      }
  }
  return [...cases.values()];
}

/** Every own field upstream exposes must read back; one typed plain number or boolean must take a write. */
function fieldCases(
  classes: Map<string, ICatalogClass>,
  className: string,
  typedAs: readonly string[],
  sample: Obj,
): ICase[] {
  const cases: ICase[] = [];
  for (const [field, value] of Object.entries(sample)) {
    if (field.startsWith("_") || field === "uuid" || field === "id") continue;
    cases.push({
      id: `${className}.${field} (read)`,
      owner: className,
      run: (ns) => receiver(ns, className)[field],
    });
    // An enum field takes its constants, not any number: only a plain-typed field is written.
    const kind = typeof value;
    if (
      (kind !== "number" && kind !== "boolean") ||
      firstOf(typedAs, (name) => fieldType(classes, name, field)) !== kind
    )
      continue;
    cases.push({
      id: `${className}.${field} = ${kind}`,
      owner: className,
      run: (ns) => {
        const target = receiver(ns, className);
        target[field] = kind === "number" ? (value === 1 ? 2 : 1) : !value;
        return target[field];
      },
    });
  }
  return cases;
}

/** An instance upstream builds with no modelled arguments, or null. */
function upstreamSample(upstream: Ns, className: string): Obj | null {
  if (typeof upstream[className] !== "function" || !/^[A-Z]/u.test(className)) return null;
  if (SKIP_CLASS.test(className)) return null;
  try {
    const sample = receiver(upstream, className);
    return typeof sample === "object" && sample !== null ? sample : null;
  } catch {
    return null;
  }
}

export function buildCases(
  upstream: Ns,
  classes: Map<string, ICatalogClass>,
): { cases: ICase[]; untyped: string[] } {
  const cases: ICase[] = [];
  const untyped: string[] = [];
  for (const className of Object.keys(upstream).sort()) {
    const sample = upstreamSample(upstream, className);
    if (sample === null) continue;
    const typedAs = catalogAncestors(classes, upstream[className] as Ctor);
    cases.push(
      ...constructorCases(className, classes.get(className)),
      ...methodCases(classes, className, typedAs, sample, untyped),
      ...fieldCases(classes, className, typedAs, sample),
    );
  }
  return { cases, untyped };
}

/** The comparable part of an answer: scalars as they are, an object as its kind, nothing else. */
function scalar(value: unknown): unknown {
  if (value === null || value === undefined) return value === null ? "null" : "undefined";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "string")
    return value;
  if (typeof value === "function") return "function";
  return "object";
}

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number")
    return (
      Object.is(a, b) ||
      (Number.isFinite(a) &&
        Number.isFinite(b) &&
        !(a === 0 && b === 0) &&
        Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a)))
    );
  return a === b;
}

/** The engine-side message with the per-call noise cut, so one root cause is one group. */
export function groupKey(detail: string): string {
  return detail
    .replace(/^Error: /u, "")
    .replace(/\b\d+(\.\d+)?\b/gu, "#")
    .slice(0, 160);
}

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0] ?? text;
}

/** The engine's refusal of a class upstream builds, as one gap; null when the engine builds it too. */
function classGap(upstream: Ns, ns: Ns, owner: string): IGap | "upstream-refused" | null {
  try {
    receiver(upstream, owner);
  } catch {
    return "upstream-refused";
  }
  try {
    receiver(ns, owner);
    return null;
  } catch (error) {
    return { id: `new ${owner}()`, kind: "class", detail: firstLine(error) };
  }
}

const MISSING = /TN_SWEEP_MISSING|is not a function|TN_NATIVE_UNBOUND|TN_NATIVE_UNCATALOGUED/u;

/** One case on the engine against upstream's answer: a gap, or null when they agree. */
function compareCase(one: ICase, expected: unknown, ns: Ns): IGap | null {
  try {
    const actual = one.run(ns);
    if (expected instanceof ObservedEffect || actual instanceof ObservedEffect) {
      if (
        expected instanceof ObservedEffect &&
        actual instanceof ObservedEffect &&
        expected.values.length > 0 &&
        expected.values.length === actual.values.length &&
        expected.values.every((v, i) => Number.isFinite(v) && same(v, actual.values[i]))
      )
        return null;
      return { id: one.id, kind: "mismatch", detail: "void return or receiver state differs" };
    }
    if (
      same(scalar(expected), scalar(actual)) &&
      typeof expected === typeof actual &&
      (expected === null) === (actual === null)
    )
      return null;
    return {
      id: one.id,
      kind: "mismatch",
      detail: `three ${String(scalar(expected))}, engine ${String(scalar(actual))}`,
    };
  } catch (error) {
    const detail = firstLine(error);
    return { id: one.id, kind: MISSING.test(detail) ? "missing" : "throws", detail };
  }
}

type Verdict = IGap["kind"] | "pass" | "class-blocked" | "upstream-refused" | "unsupported";
type Outcomes = Record<string, Verdict>;

export function runCases(cases: readonly ICase[], upstream: Ns, engine: () => Ns) {
  const gaps: IGap[] = [];
  const probes: Outcomes = Object.create(null);
  const outcomes: Outcomes = {};
  let compared = 0;
  let refused = 0;
  let ns = engine();
  for (const one of cases) {
    if (Object.hasOwn(outcomes, one.id)) throw Error(`Duplicate sweep case ${one.id}`);
    if (one.owner !== undefined) {
      const probe = one.owner;
      if (!Object.hasOwn(probes, probe)) {
        const gap = classGap(upstream, ns, one.owner);
        probes[probe] = gap === "upstream-refused" ? gap : (gap?.kind ?? "pass");
        if (gap && gap !== "upstream-refused") gaps.push(gap);
      }
      if (probes[probe] !== "pass") {
        outcomes[one.id] = "class-blocked";
        continue;
      }
    }
    let expected: unknown;
    try {
      expected = one.run(upstream);
    } catch {
      outcomes[one.id] = "upstream-refused";
      refused += 1;
      continue;
    }
    const gap = compareCase(one, expected, ns);
    // Matching object kinds cannot establish state or identity.
    const opaque =
      expected === undefined ||
      (!(expected instanceof ObservedEffect) &&
        expected !== null &&
        (typeof expected === "object" || typeof expected === "function"));
    outcomes[one.id] = gap?.kind ?? (opaque ? "unsupported" : "pass");
    if (outcomes[one.id] !== "unsupported") compared += 1;
    if (gap === null) continue;
    gaps.push(gap);
    // A trap leaves the Wasm instance unusable: start the next case on a fresh one.
    if (
      gap.detail.includes("RuntimeError") ||
      /memory access out of bounds|unreachable/u.test(gap.detail)
    )
      ns = engine();
  }
  return { gaps, compared, refused, outcomes, probes };
}

// ---------------------------------------------------------------------------------------------

/**
 * The fields the renderer ignores (PRD-961), as `{ Class: { field: upstream default } }`: every
 * `Class.field (read)` gap on a material, texture or render target that three/webgpu reads (a field
 * its renderer never mentions is ignored there too). The engine warns once when a game writes one
 * (`src/unsupported-fields.ts`); `--check` fails when the committed file drifts from the live gaps.
 */
export function unsupportedFieldTable(
  gaps: readonly { id: string; detail: string }[],
  reads: (field: string) => boolean,
): Record<string, Record<string, boolean | number | string | null>> {
  const table: Record<string, Record<string, boolean | number | string | null>> = {};
  for (const gap of [...gaps].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const match = /^(\w+)\.(\w+) \(read\)$/.exec(gap.id);
    const [, name, field] = match ?? [];
    if (name === undefined || field === undefined || !/Material|Texture|RenderTarget/.test(name))
      continue;
    if (/^is[A-Z]/.test(field) || !reads(field)) continue;
    const fields = table[name] ?? {};
    fields[field] = upstreamDefault(gap.detail);
    table[name] = fields;
  }
  return table;
}

/** The value in "three <value>, engine undefined": a boolean, number or string; else null. */
function upstreamDefault(detail: string): boolean | number | string | null {
  const value = /^three (.*), engine undefined$/.exec(detail)?.[1];
  if (value === undefined || value === "null" || value === "object") return null;
  if (value === "true" || value === "false") return value === "true";
  const number = Number(value);
  return value !== "" && Number.isFinite(number) ? number : value === "Infinity" ? null : value;
}

/** Whether three/webgpu's renderer or node system mentions the field at all. */
function upstreamReads(): (field: string) => boolean {
  // three/webgpu resolves to <three>/build/three.webgpu.js.
  const entry = createRequire(path.join(PACKAGE_ROOT, "..", "core", "package.json")).resolve(
    "three/webgpu",
  );
  const root = path.join(path.dirname(path.dirname(entry)), "src");
  let text = "";
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".js")) text += readFileSync(full, "utf8");
    }
  };
  for (const dir of ["renderers/common", "renderers/webgpu", "nodes"]) walk(path.join(root, dir));
  return (field) => new RegExp(`\\b${field}\\b`).test(text);
}

const FIELD_TABLE = path.join(PACKAGE_ROOT, "src", "unsupported-field-table.ts");
const BASELINE = path.join(import.meta.dirname, "sweep-baseline.json");
/** The table as a TypeScript module, so the published package and the native bundler carry it as source. */
const tableText = (gaps: readonly { id: string; detail: string }[]) =>
  `// Generated by tests/compatibility/sweep.ts --write-baseline from the sweep gaps: do not edit.
// The renderer fields three/webgpu reads and the engine does not port, with upstream's default.
// quality-allow: the sweep writes this table as JSON; formatting it splits every default across lines and hides the diff.
// biome-ignore format: generated
export const UNSUPPORTED_FIELDS = ${JSON.stringify(Object.entries(unsupportedFieldTable(gaps, upstreamReads())), null, 2)} as const;
`;

/**
 * The ratchet: a gap the baseline does not list is new; a listed gap whose case ran and passed is
 * fixed. A listed gap whose case no longer runs (a catalog type the generator cannot build) is
 * neither: it is reported as unrun, so a case that vanished cannot pass as a fix.
 */
export function compareBaseline(
  known: readonly string[],
  gaps: readonly { id: string; detail: string }[],
  outcomes: Outcomes,
): { fresh: { id: string; detail: string }[]; fixed: string[]; unrun: string[] } {
  const listed = new Set(known);
  const found = new Set(gaps.map((gap) => gap.id));
  const passed = (id: string) => outcomes[id] === "pass";
  const cleared = known.filter((id) => !found.has(id));
  return {
    fresh: gaps.filter((gap) => !listed.has(gap.id)),
    fixed: cleared.filter((id) => passed(id)),
    unrun: cleared.filter((id) => !passed(id)),
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const modulePath = argv[0];
  if (modulePath === undefined || modulePath.startsWith("--"))
    throw new Error(
      "usage: sweep.ts <tn-native-engine-abi-module.js> [--out f] [--check f | --write-baseline f]",
    );
  const flag = (name: string): string | null => {
    const at = argv.indexOf(name);
    return at === -1 ? null : (argv[at + 1] ?? null);
  };
  const write = flag("--write-baseline");
  const check = flag("--check");
  const out = flag("--out");
  if (write !== null && check !== null) throw Error("Cannot check and rewrite a baseline together");
  const baseline = check ?? (write && existsSync(write) ? write : BASELINE);
  if (out && path.resolve(out) === path.resolve(baseline))
    throw Error("Report would overwrite baseline");
  const known = JSON.parse(readFileSync(baseline, "utf8")) as string[];
  if (!Array.isArray(known) || !known.length || known.some((id) => typeof id !== "string" || !id))
    throw Error("Invalid or empty sweep baseline");
  const upstream = (await import(
    pathToFileURL(
      createRequire(path.join(PACKAGE_ROOT, "..", "core", "package.json")).resolve("three/webgpu"),
    ).href
  )) as Ns;
  const createTnAbi = createRequire(import.meta.url)(
    path.resolve(modulePath),
  ) as () => Promise<TnAbiModule>;
  const names = Object.keys(upstream);
  // One engine per run, rebuilt only after a trap; `bindWebEngine` is async, so prebuild a spare.
  let spare = await bindWebEngine(createTnAbi, names);
  const first = await bindWebEngine(createTnAbi, names);
  const engine = (() => {
    let used = false;
    return (): Ns => {
      if (!used) {
        used = true;
        return first;
      }
      const next = spare;
      void bindWebEngine(createTnAbi, names).then((made) => {
        spare = made;
      });
      return next;
    };
  })();

  const { cases, untyped } = buildCases(upstream, catalogClasses());
  const { gaps, compared, refused, outcomes, probes } = runCases(cases, upstream, engine);

  const groups = new Map<string, string[]>();
  for (const gap of gaps) {
    const key = `${gap.kind}: ${groupKey(gap.detail)}`;
    groups.set(key, [...(groups.get(key) ?? []), gap.id]);
  }
  const ranked = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const summary = {
    cases: cases.length,
    compared,
    refusedByThree: refused,
    gaps: gaps.length,
    groups: ranked.length,
    untypedMethods: untyped.length,
  };
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  for (const [key, ids] of ranked.slice(0, 40))
    process.stdout.write(
      `${String(ids.length).padStart(5)}  ${key}\n         e.g. ${ids.slice(0, 3).join(" | ")}\n`,
    );

  const { fresh, fixed, unrun } = compareBaseline(known, gaps, outcomes);
  if (out !== null)
    writeFileSync(
      out,
      `${JSON.stringify({ target: "wasm", summary, outcomes, probes, unrun, fixed, groups: ranked.map(([key, ids]) => ({ key, count: ids.length, ids })), gaps, untyped }, null, 2)}\n`,
    );

  if (write !== null) {
    if (unrun.length || fresh.length) throw Error("Refusing to refresh unrun or new gaps");
    writeFileSync(write, `${JSON.stringify(gaps.map((gap) => gap.id).sort(), null, 2)}\n`);
    // The committed table follows the committed baseline only.
    if (path.resolve(write) === BASELINE) writeFileSync(FIELD_TABLE, tableText(gaps));
  }

  if (check !== null) {
    for (const gap of fresh) process.stderr.write(`TN_SWEEP_NEW_GAP ${gap.id}: ${gap.detail}\n`);
    for (const id of fixed)
      process.stderr.write(`TN_SWEEP_FIXED ${id}: remove it from the baseline\n`);
    for (const id of unrun)
      process.stderr.write(`TN_SWEEP_UNRUN ${id}: no successful comparison\n`);
    const stale = readFileSync(FIELD_TABLE, "utf8") !== tableText(gaps);
    if (stale)
      process.stderr.write(
        "TN_SWEEP_FIELD_TABLE_STALE src/unsupported-field-table.ts differs from the baseline: rerun with --write-baseline\n",
      );
    if (fresh.length > 0 || fixed.length > 0 || unrun.length > 0 || stale) return 1;
    process.stdout.write("TN_SWEEP_OK\n");
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  process.exitCode = await main(process.argv.slice(2));
