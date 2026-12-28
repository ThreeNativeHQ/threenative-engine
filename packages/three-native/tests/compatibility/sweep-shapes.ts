// PRD-960 parity sweep: receivers and argument shapes. sweep-cases.ts builds and runs the cases.
import { spotLights } from "./sweep-effects.js";
import { generatedCamera } from "./sweep-objects.js";
// Shared by the Node/Wasm and standalone desktop V8 differential runners.
export type Obj = Record<string, unknown>;
export type Ns = Record<string, unknown>;
export type Ctor = new (...args: unknown[]) => Obj;
export type Fn = (...args: unknown[]) => unknown;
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
export interface ICatalogClass {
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

export const neu = (ns: Ns, name: string, ...args: unknown[]): Obj =>
  new (ns[name] as Ctor)(...args);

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

export function receiver(ns: Ns, name: string): Obj {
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

export const shortView = variant("Float32Array[3]", () =>
  new Float32Array([55, 1.5, -2, 260, 66]).subarray(1, 4),
);
// Between the near and far hits. Sorting must preserve the caller's entry and its point.
export const seededHits = variant("seeded target", (ns) => [
  { distance: 6, point: neu(ns, "Vector3", 0.125, 0.25, 1), object: neu(ns, "Object3D") },
]);
const SHAPES: Record<string, readonly IVariant[]> = {
  "Intersection[]": [seededHits, variant("[]", () => [])],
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
  Cylindrical: [of("Cylindrical", 3, -0.5, 7)],
  Spherical: [of("Spherical", 3, 0.5, -0.75)],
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
  ArrayBufferView: [shortView],
  "ArrayLike<number>": [variant("number[16]", () => Array.from({ length: 16 }, (_, i) => i))],
  "number[]": [variant("number[16]", () => Array.from({ length: 16 }, (_, i) => i))],
  "number[] | ArrayLike<number>": [
    variant("number[16]", () => Array.from({ length: 16 }, (_, i) => i)),
    variant("Float32Array", () => new Float32Array(16)),
  ],
};
export const litNodeClasses = new Set(["MeshLambertNodeMaterial", "MeshPhongNodeMaterial"]);
for (const name of litNodeClasses)
  SHAPES[`Partial<${name}>`] = [
    variant("{ opacity: 0.375, lights: false }", () => ({ opacity: 0.375, lights: false })),
  ];
SHAPES["Object3D[]"] = (SHAPES.Object3D ?? []).map((one) =>
  variant(`[${one.label}]`, (ns) => [one.make(ns)]),
);

/** The shapes one catalog type text admits; a union is the union of its members' shapes. */
const INTEGER_NAME =
  /index|count|start|offset|id$|width|height|depth|segments|size|level|layer|divisions|length/iu;

export function shapes(type: string): readonly IVariant[] | null {
  const members = type.split("|").map((part) => part.trim());
  const out: IVariant[] = [];
  for (const member of members) {
    if (member === "null" || member === "undefined") continue;
    const known = SHAPES[member];
    if (known === undefined) return null;
    out.push(...known);
  }
  // Preserve the original base argument when the declaration puts null first.
  if (members.includes("null")) out.push(variant("null", () => null));
  if (members.includes("undefined")) out.push(variant("undefined", () => undefined));
  return out.length === 0 ? null : out;
}

// ---------------------------------------------------------------------------------------------
// Cases.

export type Measure = (call: () => unknown, receiver?: Obj, identityField?: string) => unknown;
export type Trace = (start: boolean) => string;
export const direct: Measure = (call) => call();

export interface ICase {
  readonly id: string;
  /** The class whose receiver the case builds: a class the engine refuses is one gap, not one per member. */
  readonly owner?: string;
  /** Runs the case in one namespace and returns its answer; a throw is the namespace's refusal. */
  readonly run: (ns: Ns, measure: Measure) => unknown;
}

export interface IArgumentList {
  readonly label: string;
  readonly make: (ns: Ns) => unknown[];
}

/** Argument lists: the base call, then each later variant of one parameter at a time. */
export function argumentLists(
  parameters: readonly IParameter[],
  onUnsupported?: () => void,
): { label: string; make: (ns: Ns) => unknown[] }[] | null {
  const per: (readonly IVariant[])[] = [];
  for (const parameter of parameters) {
    const type = parameter.rest === true ? parameter.type.replace(/\[\]$/u, "") : parameter.type;
    const found = shapes(type === "number" && INTEGER_NAME.test(parameter.name) ? "integer" : type);
    if (found === null) {
      onUnsupported?.();
      if (parameter.optional) break; // stop at the first optional parameter we cannot build
      return null;
    }
    per.push(found);
  }
  const lists = new Map<string, IArgumentList>();
  function add(args: IVariant[]) {
    const label = args.map((v) => v.label).join(", ");
    if (!lists.has(label)) lists.set(label, { label, make: (ns) => args.map((v) => v.make(ns)) });
  }
  for (let length = per.length; ; length--) {
    const supplied = per.slice(0, length);
    const base = supplied.map((variants) => variants[0] as IVariant);
    add(base);
    supplied.forEach((variants, index) => {
      for (const next of variants.slice(1)) add(base.map((v, at) => (at === index ? next : v)));
    });
    if (!length || !parameters[length - 1]?.optional) break;
  }
  return [...lists.values()];
}

export function prototypeMethods(instance: object): string[] {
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
export const SKIP_METHOD =
  /^(load|loadAsync|parse|parseAsync|compileAsync|renderAsync|init|setPath|setResourcePath|setCrossOrigin|setRequestHeader|setWithCredentials|toJSON|fromJSON|customProgramCacheKey|onBeforeRender|onAfterRender|onBeforeShadow|onAfterShadow|raycast|updateMorphTargets|build|setup|setup[A-Z]\w*|setDefaultValues)$/u;
export const SKIP_CLASS =
  /(Loader|Renderer|Backend|Node|Pass|Helper|Controls|Audio|Exporter|Generator|Manager|Pipeline|Shader|Storage|Info|Bindings|Library|Utils|Builder)$|^(Material|Light|Curve|Clock|Timer|Cache|Source|Uniform|ImageBitmapLoader|PropertyBinding|Interpolant|WebGLRenderTarget|RenderTarget|CubeTexture|CubeCamera|VideoTexture|CanvasTexture|CompressedTexture|ArrayCamera|StereoCamera)$/u;

/** The first typed overload of `method` along the class's `extends` chain. */
/** The catalog type of `field` along the class's `extends` chain, or null when no class declares it. */
export function fieldType(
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
export function catalogAncestors(classes: Map<string, ICatalogClass>, C: Ctor): string[] {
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
export function firstOf<T>(names: readonly string[], read: (name: string) => T | null): T | null {
  for (const name of names) {
    const found = read(name);
    if (found !== null) return found;
  }
  return null;
}

export function overloadsOf(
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

export function typedLists(name: string, parameters: readonly IParameter[], ungenerated: string[]) {
  return (
    argumentLists(parameters, () => {
      const types = parameters.map(
        (p) => `${p.rest ? "..." : ""}${p.type}${p.optional ? "?" : ""}`,
      );
      ungenerated.push(`${name}(${types.join(", ")})`);
    }) ?? []
  );
}

export function geometryParameters(parameters: Obj): number[] {
  const keys = Object.keys(parameters).sort();
  const values = [keys.length];
  for (const key of keys) {
    values.push(key.length, ...Array.from(key, (c) => c.charCodeAt(0)));
    const value = parameters[key];
    if (typeof value === "number") values.push(1, value);
    else if (typeof value === "boolean") values.push(2, Number(value));
    else if (value === null) values.push(3);
    else if (Array.isArray(value)) {
      values.push(4, value.length);
      for (const item of value) {
        if (typeof item === "number") values.push(1, item);
        else values.push(2, Number(item.isVector2 === true), item.x, item.y);
      }
    } else if (key === "path" || key === "shapes") {
      const curve = value as import("three").Shape | import("three").QuadraticBezierCurve3;
      const points = curve.getPoints(4);
      values.push(
        5,
        curve.type.length,
        ...Array.from(curve.type, (c) => c.charCodeAt(0)),
        points.length,
      );
      for (const p of points) values.push(p.x, p.y, ...("z" in p ? [p.z] : []));
    } else if (key === "options" && value && typeof value === "object")
      values.push(6, ...geometryParameters(value as Obj));
    else throw Error(`unobserved geometry parameter ${key}`);
  }
  return values;
}

function generatedGeometry(
  ns: Ns,
  className: string,
  result: Obj,
  peer: import("three").BufferGeometry,
) {
  const geometry = result as unknown as import("three").BufferGeometry;
  const values = [
    Number(geometry.isBufferGeometry === true),
    Number(geometry.type === className),
    Number(geometry.constructor === ns[className]),
    ...geometryParameters(result.parameters as Obj),
    Object.keys(geometry.attributes).length,
  ];
  for (const name of ["position", "normal", "uv", "index"]) {
    const attribute = name === "index" ? geometry.getIndex() : geometry.getAttribute(name);
    if (!attribute) throw Error(`missing ${name}`);
    const other = name === "index" ? peer.getIndex() : peer.getAttribute(name);
    if (!other) throw Error(`missing peer ${name}`);
    const array = attribute.array;
    const b = other.array;
    // Wasm views may share a heap. Only overlapping byte ranges alias.
    values.push(
      Number(attribute === other),
      Number(
        array.buffer === b.buffer &&
          array.byteOffset < b.byteOffset + b.byteLength &&
          b.byteOffset < array.byteOffset + array.byteLength,
      ),
      Number(attribute === (name === "index" ? geometry.index : geometry.attributes[name])),
      Number(array instanceof Float32Array),
      Number(array instanceof Uint16Array),
      Number(array instanceof Uint32Array),
      attribute.count,
      attribute.itemSize,
      Number(attribute.normalized),
      array.length,
      ...array,
    );
  }
  const vertex = geometry.getAttribute("position");
  const sibling = peer.getAttribute("position");
  if (!vertex || !sibling) throw Error("missing vertex");
  vertex.setX(0, 37);
  values.push(vertex.getX(0), sibling.getX(0));
  values.push(geometry.groups.length);
  for (const group of result.groups as { start: number; count: number; materialIndex: number }[])
    values.push(group.start, group.count, Number(group.materialIndex));
  // Zero segment counts in Box and Plane produce NaNs in specific position and UV lanes.
  return new ObservedEffect(
    values.flatMap((v) =>
      Number.isNaN(v)
        ? [1, 0]
        : v === Number.POSITIVE_INFINITY
          ? [2, 0]
          : v === Number.NEGATIVE_INFINITY
            ? [-2, 0]
            : [0, v],
    ),
  );
}

// The no-argument class probes still gate the original member cases. Exercise the documented
// count and typed-array constructors independently, without substituting a different receiver.
export function storageAttributeCases(name: string): ICase[] {
  const indirect = name === "IndirectStorageBufferAttribute";
  const ArrayType = indirect ? Uint32Array : Float32Array;
  const view = () => new ArrayType([13, 2, 3, 5, 7, 17]).subarray(1, 5);
  const labelView = `${ArrayType.name}[4] offset 1`;
  const lists: IArgumentList[] = [
    { label: "", make: () => [] },
    { label: "undefined", make: () => [undefined] },
    { label: "2", make: () => [2] },
    { label: "2, undefined", make: () => [2, undefined] },
    { label: labelView, make: () => [view()] },
    { label: `${labelView}, undefined`, make: () => [view(), undefined] },
    { label: "2, 2", make: () => [2, 2] },
    { label: `${labelView}, 2`, make: () => [view(), 2] },
    { label: "2, 4", make: () => [2, 4] },
    {
      label: `${ArrayType.name}[8], 4`,
      make: () => [new ArrayType([2, 3, 5, 7, 11, 13, 17, 19]), 4],
    },
  ];
  if (!indirect) lists.push({ label: "2, 4, Int32Array", make: () => [2, 4, Int32Array] });
  const cases: ICase[] = lists.map(({ label, make }) => ({
    id: `new ${name}(${label})`,
    // A refused bare constructor is already a class gap under this ID. A successful
    // probe alone cannot clear it: compare the actual fields of a fresh receiver too.
    ...(label === "" ? { owner: name } : {}),
    run(ns, measure) {
      const args = make(ns);
      const omitted = args[1] === undefined;
      const raw = measure(() => neu(ns, name, ...args)) as Obj;
      const attr = raw as unknown as import("three").BufferAttribute;
      const peer = neu(ns, name, ...make(ns)) as unknown as import("three").BufferAttribute;
      const array = attr.array;
      const values = [
        Number(attr.constructor === ns[name]),
        Number(raw instanceof (ns.StorageBufferAttribute as Ctor)),
        Number(attr.isBufferAttribute === true),
        Number(raw.isStorageBufferAttribute === true),
        Number(raw.isIndirectStorageBufferAttribute === true),
        Number(raw.isStorageInstancedBufferAttribute === true),
        Number(raw.isInstancedBufferAttribute === true),
        ...(name === "StorageInstancedBufferAttribute" ? [raw.meshPerAttribute as number] : []),
        ...(omitted
          ? [Number(Number.isNaN(attr.count)), Number(attr.itemSize === undefined)]
          : [attr.count, attr.itemSize]),
        attr.version,
        attr.usage,
        attr.gpuType,
        Number(attr.normalized === false),
        Number(attr !== peer && attr.id !== peer.id),
        Number(array === attr.array),
        Number(array === args[0]),
        Number(array === peer.array),
        Number(array instanceof Float32Array),
        Number(array instanceof Uint32Array),
        Number(array instanceof Int32Array),
        array.byteOffset,
        array.length,
        ...array,
      ];
      if (ArrayBuffer.isView(args[0])) {
        const original = args[0] as Float32Array | Uint32Array;
        original[0] = 41;
        if (omitted) {
          values.push(Number(attr.getX(0) === undefined));
          const result = attr.setY(0, 43);
          values.push(Number(result === attr), ...original, ...array);
          attr.needsUpdate = true;
          values.push(
            attr.version,
            Number(attr.getY(0) === undefined),
            Number(array === attr.array),
            ...attr.array,
          );
          return new ObservedEffect(values);
        }
        values.push(attr.getX(0));
        attr.setY(0, 43);
        values.push(Number(original[1]), Number(array[1]));
        attr.needsUpdate = true;
        values.push(attr.version, attr.getX(0), attr.getY(0), Number(array === attr.array));
      }
      return new ObservedEffect(values);
    },
  }));
  for (const method of ["setX", "setY", "setZ", "setW", "setXY", "setXYZ", "setXYZW"] as const)
    for (const normalized of indirect ? [false] : [false, true]) {
      const args = [1, 0.25, 0.5, 0.75, 1].slice(0, method.length - 2);
      if (!normalized) for (let i = 1; i < args.length; i++) args[i] = 8 * i;
      cases.push({
        id: `${name}.${method}(${args.join(", ")}) [populated normalized=${normalized}]`,
        owner: name,
        run(ns, measure) {
          const held = new ArrayType([2, 3, 5, 7, 11, 13, 17, 19]);
          const raw = neu(ns, name, held, 4);
          const attr = raw as unknown as import("three").BufferAttribute;
          attr.normalized = normalized;
          const result = measure(() => Reflect.apply(attr[method], attr, args), raw, "version");
          return new ObservedEffect([
            Number(result === attr),
            Number(attr.array === held),
            ...held,
            attr.getX(1),
            attr.getY(1),
            attr.getZ(1),
            attr.getW(1),
            attr.version,
          ]);
        },
      });
    }
  cases.push({
    id: `${name}.clone() [populated storage]`,
    owner: name,
    run(ns, measure) {
      type Attribute = import("three").BufferAttribute;
      const held = view();
      const raw = neu(ns, name, held, 2);
      const source = raw as unknown as Attribute;
      held[0] = 23;
      const copy = measure(() => source.clone(), raw, "version") as Attribute;
      const array = copy.array;
      const values = [
        Number(copy !== source),
        Number(copy.constructor === source.constructor),
        Number(copy instanceof (ns[name] as Ctor)),
        Number(Reflect.get(copy, "isIndirectStorageBufferAttribute") === true),
        Number(Reflect.get(copy, "isStorageBufferAttribute") === true),
        Number(Reflect.get(copy, "isStorageInstancedBufferAttribute") === true),
        Number(held.buffer !== array.buffer),
        Number(copy.array === array),
        copy.count,
        copy.itemSize,
        ...array,
      ];
      copy.setY(0, 31);
      held[3] = 47;
      return new ObservedEffect([...values, ...array, ...held, copy.getY(0), source.getY(1)]);
    },
  });
  for (const missingSource of [true, false])
    cases.push({
      id: `${name}.copyAt(0, ${name}, 0) [omitted ${missingSource ? "source" : "destination"} width]`,
      owner: name,
      run(ns, measure) {
        const a = view();
        const b = view();
        b[0] = 37;
        type Attribute = import("three").BufferAttribute;
        const source = neu(ns, name, a, missingSource ? undefined : 2) as unknown as Attribute;
        const dest = neu(ns, name, b, missingSource ? 2 : undefined) as unknown as typeof source;
        const result = measure(() => dest.copyAt(0, source, 0), dest as unknown as Obj, "version");
        const encode = (v: number) => [Number(Number.isNaN(v)), Number.isNaN(v) ? 0 : v];
        return new ObservedEffect([
          Number(result === dest),
          Number(dest.array === b),
          Number(source.array === a),
          ...Array.from(b).flatMap(encode),
          ...a,
          dest.version,
          source.version,
        ]);
      },
    });
  if (!indirect)
    cases.push({
      id: `BufferGeometry.translate(5, 0, 0) [retained ${name}]`,
      run(ns, measure) {
        const held = new Float32Array([1, 2, 3, 1, 4, 5, 6, 1]);
        const attr = neu(ns, name, held, 4) as unknown as import("three").BufferAttribute;
        const raw = neu(ns, "BufferGeometry");
        const geometry = raw as unknown as import("three").BufferGeometry;
        geometry.setAttribute("position", attr);
        const version = attr.version;
        const answer = measure(() => geometry.translate(5, 0, 0), raw);
        const values = [
          ...held,
          Number(answer === geometry),
          Number(attr.array === held),
          Number(geometry.getAttribute("position") === attr),
          attr.getX(0),
          attr.getX(1),
          attr.version - version,
        ];
        // Restore an earlier value: a stale comparison baseline would drop the edit.
        held[0] = 1;
        attr.needsUpdate = true;
        geometry.translate(2, 0, 0);
        return new ObservedEffect([...values, ...held, attr.getX(0), attr.version - version]);
      },
    });
  if (!indirect)
    cases.push({
      id: `BufferGeometry.translate(5, 0, 0) [edited ${name}]`,
      run(ns, measure) {
        const held = new Float32Array([1, 2, 3, 1, 4, 5, 6, 1]);
        const attr = neu(ns, name, held, 4) as unknown as import("three").BufferAttribute;
        const raw = neu(ns, "BufferGeometry");
        const geometry = raw as unknown as import("three").BufferGeometry;
        geometry.setAttribute("position", attr);
        const version = attr.version;
        held[0] = 9;
        held[6] = -11;
        const answer = measure(() => geometry.translate(5, 0, 0), raw);
        const values = [
          ...held,
          attr.getX(0),
          attr.getZ(1),
          attr.version - version,
          Number(
            answer === geometry &&
              attr.array === held &&
              geometry.getAttribute("position") === attr,
          ),
        ];
        held[0] = 1;
        held[4] = 17;
        geometry.translate(2, 0, 0);
        return new ObservedEffect([...values, ...held, attr.getX(1), attr.version - version]);
      },
    });
  cases.push({
    id: `${name}.setXYZW(1, 23, 29, 31, 37) [new ${name}(2, 4)]`,
    run(ns, measure) {
      const raw = neu(ns, name, 2, 4);
      const attr = raw as unknown as import("three").BufferAttribute;
      const held = attr.array;
      const answer = measure(() => attr.setXYZW(1, 23, 29, 31, 37), raw);
      return new ObservedEffect([
        Number(answer === attr),
        Number(held === attr.array),
        ...held,
        attr.getX(1),
        attr.getY(1),
        attr.getZ(1),
        attr.getW(1),
      ]);
    },
  });
  for (const method of ["set", "copyArray", "copyAt"] as const) {
    cases.push({
      id: `${name}.${method}(typed source) [new ${name}(${ArrayType.name}[8], 4)]`,
      run(ns, measure) {
        const held = new ArrayType([2, 3, 5, 7, 11, 13, 17, 19]);
        const raw = neu(ns, name, held, 4);
        const attr = raw as unknown as import("three").BufferAttribute;
        const values = new ArrayType([23, 29, 31, 37]);
        const peer = neu(ns, name, values, 4) as unknown as import("three").BufferAttribute;
        peer.setX(0, 41);
        values[0] = 23;
        const answer = measure(() => {
          if (method === "set") return attr.set(values, 4);
          if (method === "copyArray") return attr.copyArray(values);
          return attr.copyAt(1, peer, 0);
        }, raw);
        const result = [Number(answer === attr), ...held, Number(attr.array === held)];
        attr.needsUpdate = true;
        return new ObservedEffect([...result, ...held, attr.getX(1), attr.version]);
      },
    });
  }
  if (!indirect) {
    for (const method of ["computeVertexNormals", "computeTangents"] as const) {
      for (const slot of method === "computeVertexNormals"
        ? ["position", "index"]
        : ["position", "normal", "uv", "index"]) {
        cases.push({
          id: `BufferGeometry.${method}() [edited ${name} ${slot}]`,
          run(ns, measure) {
            const raw = neu(ns, "BufferGeometry");
            const geometry = raw as unknown as import("three").BufferGeometry;
            const arrays = {
              position: new Float32Array([0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1]),
              normal: new Float32Array([0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0]),
              uv: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
              index: new Uint32Array([0, 1, 2]),
            };
            for (const [key, array] of Object.entries(arrays)) {
              const attr = neu(
                ns,
                name,
                array,
                key === "index" ? 1 : key === "uv" ? 2 : 4,
              ) as unknown as import("three").BufferAttribute;
              if (key === "index") geometry.setIndex(attr);
              else geometry.setAttribute(key, attr);
            }
            if (slot === "position") arrays.position[5] = arrays.position[6] = 0.5;
            if (slot === "normal") arrays.normal.set([1, 0, 0]);
            if (slot === "uv") arrays.uv[2] = -1;
            if (slot === "index") arrays.index[2] = 3;
            const answer = measure(() => geometry[method](), raw);
            const output = geometry.getAttribute(
              method === "computeTangents" ? "tangent" : "normal",
            );
            if (!output) throw Error("missing computed attribute");
            return new ObservedEffect([
              Number(answer === undefined),
              ...output.array,
              ...arrays.position,
              ...arrays.normal,
              ...arrays.uv,
              ...arrays.index,
            ]);
          },
        });
      }
    }
  }
  return cases;
}

export function litState(ns: Ns, name: string, value: Obj) {
  return [
    Number(value instanceof (ns[name] as Ctor)),
    Number(value instanceof (ns.NodeMaterial as Ctor)),
    Number(value.type === name),
    Number(value.isNodeMaterial === true && value[`is${name}`] === true),
    Number(value.lights),
    Number(value.opacity),
    Number(value.transparent),
    Number(value.colorNode === null),
    Number(value.emissiveNode === null),
    Number(value.shininess === undefined ? -1 : value.shininess),
  ];
}

export function constructorCases(
  className: string,
  entry: ICatalogClass | undefined,
  ungenerated: string[],
): ICase[] {
  const parameters = entry?.constructor;
  if (!Array.isArray(parameters) || parameters.length === 0) return [];
  const lists = typedLists(`new ${className}`, parameters, ungenerated);
  if (className === "Euler") {
    for (const order of ["YXZ", "ZXY", "YZX", "XZY"])
      lists.push({ label: `-1, 2, 3, '${order}'`, make: () => [-1, 2, 3, order] });
  }
  if (className === "RectAreaLight") {
    lists.push(
      { label: "undefined, 2, 3, undefined", make: () => [undefined, 2, 3, undefined] },
      {
        label: "0xff0000, undefined, undefined, 5",
        make: () => [0xff0000, undefined, undefined, 5],
      },
      {
        label: "undefined, undefined, undefined, undefined",
        make: () => [undefined, undefined, undefined, undefined],
      },
    );
  }
  if (spotLights.has(className)) {
    lists.push(
      {
        label: "undefined, 2, undefined, 0.4, undefined, 0",
        make: () => [undefined, 2, undefined, 0.4, undefined, 0],
      },
      {
        label: "0xff0000, undefined, 7, undefined, 0.25, undefined",
        make: () => [0xff0000, undefined, 7, undefined, 0.25, undefined],
      },
    );
  }
  if (className === "DepthTexture") {
    // Keep every numeric variant, and exercise the two supported depth attachment types as well.
    lists.push(
      { label: "7, 5, UnsignedIntType", make: () => [7, 5, 1014] },
      { label: "7, 5, FloatType", make: () => [7, 5, 1015] },
    );
  }
  return lists.map((list) => ({
    id: `new ${className}(${list.label})`,
    run: (ns: Ns, measure: Measure) => {
      const args = list.make(ns);
      const result = measure(() => neu(ns, className, ...args));
      if (litNodeClasses.has(className))
        return new ObservedEffect(litState(ns, className, result as Obj));
      if (className === "Vector2" || className === "Spherical" || className === "Cylindrical") {
        const Type = ns[className] as Ctor;
        const value = result as Obj;
        const peer = new Type(...args);
        const keys =
          className === "Vector2"
            ? ["x", "y", "width", "height"]
            : className === "Spherical"
              ? ["radius", "phi", "theta"]
              : ["radius", "theta", "y"];
        const components = (item: Obj) => keys.map((key) => item[key] as number);
        const values = [
          Number(value.constructor === Type),
          Number(Object.getPrototypeOf(value) === Type.prototype),
          Number(value !== peer),
          Number(className !== "Vector2" || value.isVector2 === true),
          ...components(value),
        ];
        if (className === "Vector2") value.x = -7;
        else value.radius = 7;
        return new ObservedEffect([...values, ...components(value), ...components(peer)]);
      }
      if (className === "Quaternion" || className === "Vector4" || className === "Euler") {
        const Type = ns[className] as Ctor;
        const value = result as Obj;
        const peer = new Type();
        const lanes = [value.x, value.y, value.z] as number[];
        if (className === "Euler") {
          const orders = ["XYZ", "YXZ", "ZXY", "ZYX", "YZX", "XZY"];
          lanes.push(orders.indexOf(value.order as string));
        } else {
          lanes.push(value.w as number);
          if (className === "Vector4") lanes.push(value.width as number, value.height as number);
        }
        return new ObservedEffect([
          Number(value !== peer),
          Number(value instanceof Type),
          Number(value.constructor === Type),
          Number(Object.getPrototypeOf(value) === Type.prototype),
          Number(value[`is${className}`] === true),
          ...lanes,
        ]);
      }
      if (className === "LightShadow") {
        const shadow = result as import("three").LightShadow;
        const peer = neu(ns, className) as unknown as typeof shadow;
        const size = shadow.mapSize;
        const matrix = shadow.matrix;
        const values = [
          Number(shadow.constructor === ns[className]),
          Number(shadow !== peer),
          Number(shadow.camera === args[0]),
          Number(shadow.getCamera() === args[0]),
          Number(shadow.camera === null),
          Number(shadow.camera === undefined),
          Number(shadow.map === null),
          Number(shadow.mapPass === null),
          Number(size !== peer.mapSize),
          Number(matrix !== peer.matrix),
          size.x,
          size.y,
          ...matrix.elements,
          shadow.intensity,
          shadow.bias,
          shadow.radius,
          shadow.normalBias,
          shadow.blurSamples,
          shadow.mapType,
          Number(shadow.autoUpdate),
          Number(shadow.needsUpdate),
        ];
        size.set(13, 17);
        matrix.makeTranslation(3, -2, 7);
        return new ObservedEffect([
          ...values,
          Number(size === shadow.mapSize),
          Number(matrix === shadow.matrix),
          shadow.mapSize.x,
          shadow.mapSize.y,
          ...shadow.matrix.elements,
          peer.mapSize.x,
          peer.mapSize.y,
          ...peer.matrix.elements,
        ]);
      }
      if (className === "RectAreaLight") {
        const light = result as import("three").RectAreaLight & {
          isLight: boolean;
          isRectAreaLight: boolean;
        };
        const color = light.color;
        const peer = neu(ns, className, ...args) as unknown as import("three").RectAreaLight;
        return new ObservedEffect([
          Number(light.constructor === ns[className] && light.type === className),
          Number(light.isLight && light.isRectAreaLight && light.isObject3D),
          Number(light instanceof (ns as typeof import("three")).Object3D),
          Number(light.color !== args[0] && light.color !== peer.color),
          Number(color === light.color),
          light.color.r,
          light.color.g,
          light.color.b,
          light.intensity,
          light.width,
          light.height,
          light.power,
          light.position.x,
          light.position.y,
          light.position.z,
          Number("shadow" in light),
        ]);
      }
      if (className === "Vector3") {
        const vector = result as import("three").Vector3;
        const peer = neu(ns, className, ...args) as unknown as import("three").Vector3;
        const values = [
          Number(vector.constructor === ns[className]),
          Number(vector.isVector3 === true),
          Number(vector !== peer),
          vector.x,
          vector.y,
          vector.z,
        ];
        vector.x = -7;
        return new ObservedEffect([...values, vector.x, peer.x, peer.y, peer.z]);
      }
      if (spotLights.has(className)) {
        const light = result as import("three").SpotLight;
        const { SpotLight } = ns as typeof import("three");
        const target = light.target;
        const peer = neu(ns, className, ...args) as unknown as import("three").SpotLight;
        return new ObservedEffect([
          Number(light.constructor === ns[className]),
          Number(light.type === "SpotLight"),
          Number(light instanceof SpotLight),
          Number(light instanceof (ns[className] as Ctor)),
          Number(Reflect.get(light, "isProjectorLight") === undefined),
          Number(
            Reflect.get(light, "aspect") === (className === "ProjectorLight" ? null : undefined),
          ),
          Number(Reflect.get(light, "isIESSpotLight") === undefined),
          Number(light.map === null),
          Number(
            Reflect.get(light, "iesMap") === (className === "IESSpotLight" ? null : undefined),
          ),
          Number(Reflect.get(light, "isSpotLight") === true),
          Number(Reflect.get(light, "isLight") === true),
          light.color.r,
          light.color.g,
          light.color.b,
          light.intensity,
          light.power,
          light.distance,
          light.angle,
          light.penumbra,
          light.decay,
          light.position.x,
          light.position.y,
          light.position.z,
          ...light.matrix.elements,
          Number(light.color === peer.color),
          Number(light.target === peer.target),
          Number(target === light.target),
          Number(light.target.parent === null),
          light.target.position.x,
          light.target.position.y,
          light.target.position.z,
          Number(light.shadow === peer.shadow),
          light.shadow.camera.near,
          light.shadow.camera.far,
        ]);
      }
      if (className === "PerspectiveCamera" || className === "OrthographicCamera")
        return generatedCamera(ns, className, result as Obj, neu(ns, className, ...args));
      if (/^(Box|Plane|Sphere)Geometry$/u.test(className))
        return generatedGeometry(
          ns,
          className,
          result as Obj,
          neu(ns, className, ...args) as unknown as import("three").BufferGeometry,
        );
      if (className === "DepthTexture") {
        const texture = result as import("three").DepthTexture &
          StorageProbe & {
            isTexture: boolean;
            isDepthTexture: boolean;
            compareFunction: unknown;
            image: { depth: number };
          };
        const { source, image } = texture;
        // An omitted dimension is present but undefined on the image. Texture's getters report 0.
        return new ObservedEffect([
          Number(texture.isTexture === true),
          Number(texture.isDepthTexture === true),
          Number(texture.isArrayTexture === false),
          Number(texture.source === source),
          Number(source.data === image),
          Number(texture.image === image),
          Number(Object.hasOwn(image, "width")),
          Number(Object.hasOwn(image, "height")),
          Number(image.width === undefined),
          Number(image.height === undefined),
          image.width === undefined ? 0 : image.width,
          image.height === undefined ? 0 : image.height,
          image.depth,
          texture.width,
          texture.height,
          texture.depth,
          texture.type,
          texture.format,
          texture.magFilter,
          texture.minFilter,
          Number(texture.flipY === false),
          Number(texture.generateMipmaps === false),
          Number(texture.compareFunction === null),
          texture.version,
          source.version,
        ]);
      }
      if (className !== "StorageTexture" && className !== "Storage3DTexture") return result;
      const target = result as Obj;
      const texture = result as StorageProbe;
      return new ObservedEffect([
        Number(target.isTexture === true),
        Number(target.isStorageTexture === true),
        Number(target.is3DTexture === true),
        Number(texture.isArrayTexture === false),
        Number(texture.mipmapsAutoUpdate),
        texture.minFilter,
        texture.magFilter,
        ...storageSize(texture, texture.image, texture.source),
      ]);
    },
  }));
}

export class ObservedEffect {
  constructor(readonly values: readonly number[]) {}
}

export type StorageProbe = {
  image: { width: number; height: number; depth?: number };
  source: { data: unknown; version: number };
  width: number;
  height: number;
  depth: number;
  version: number;
  needsUpdate: boolean;
  minFilter: number;
  magFilter: number;
  isArrayTexture: boolean;
  mipmapsAutoUpdate: boolean;
  addEventListener(
    type: string,
    listener: (event: { type: string; target: unknown }) => void,
  ): void;
  removeEventListener(
    type: string,
    listener: (event: { type: string; target: unknown }) => void,
  ): void;
};

// An earlier image reference must stay live. Texture.depth reads zero on 2D while image.depth is absent.
export function storageSize(
  texture: StorageProbe,
  image: StorageProbe["image"],
  source: StorageProbe["source"],
): number[] {
  return [
    Number(texture.image === image),
    Number(texture.source === source),
    Number(source.data === image),
    image.width,
    image.height,
    Number("depth" in image),
    image.depth ?? 0,
    texture.width,
    texture.height,
    texture.depth,
    texture.version,
    source.version,
  ];
}
