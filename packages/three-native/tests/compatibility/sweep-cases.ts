// Shared by the Node/Wasm and standalone desktop V8 differential runners.
type Obj = Record<string, unknown>;
export type Ns = Record<string, unknown>;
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

const shortView = variant("Float32Array[3]", () =>
  new Float32Array([55, 1.5, -2, 260, 66]).subarray(1, 4),
);
// Between the near and far hits. Sorting must preserve the caller's entry and its point.
const seededHits = variant("seeded target", (ns) => [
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
  FramebufferTexture: [of("FramebufferTexture")],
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
SHAPES["Partial<LineBasicNodeMaterial>"] = [
  variant("{ linewidth: 2.5, linecap: butt, linejoin: bevel, fog: false }", () => ({
    linewidth: 2.5,
    linecap: "butt",
    linejoin: "bevel",
    fog: false,
  })),
];
const litNodeClasses = new Set(["MeshLambertNodeMaterial", "MeshPhongNodeMaterial"]);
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

function shapes(type: string): readonly IVariant[] | null {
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

type Measure = (call: () => unknown, receiver?: Obj, identityField?: string) => unknown;
type Trace = (start: boolean) => string;
const direct: Measure = (call) => call();

interface ICase {
  readonly id: string;
  /** The class whose receiver the case builds: a class the engine refuses is one gap, not one per member. */
  readonly owner?: string;
  /** Runs the case in one namespace and returns its answer; a throw is the namespace's refusal. */
  readonly run: (ns: Ns, measure: Measure) => unknown;
}

interface IArgumentList {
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
  /^(load|loadAsync|parse|parseAsync|compileAsync|renderAsync|init|setPath|setResourcePath|setCrossOrigin|setRequestHeader|setWithCredentials|toJSON|fromJSON|customProgramCacheKey|onBeforeRender|onAfterRender|onBeforeShadow|onAfterShadow|raycast|updateMorphTargets|build|setup|setup[A-Z]\w*|setDefaultValues)$/u;
const SKIP_CLASS =
  /(Loader|Renderer|Backend|Node|Pass|Helper|Controls|Audio|Exporter|Generator|Manager|Pipeline|Shader|Storage|Info|Bindings|Library|Utils|Builder)$|^(Material|Light|Curve|Clock|Timer|Cache|Source|Uniform|ImageBitmapLoader|PropertyBinding|Interpolant|WebGLRenderTarget|RenderTarget|CubeTexture|CubeCamera|VideoTexture|CanvasTexture|CompressedTexture|ArrayCamera|StereoCamera)$/u;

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

function typedLists(name: string, parameters: readonly IParameter[], ungenerated: string[]) {
  return (
    argumentLists(parameters, () => {
      const types = parameters.map(
        (p) => `${p.rest ? "..." : ""}${p.type}${p.optional ? "?" : ""}`,
      );
      ungenerated.push(`${name}(${types.join(", ")})`);
    }) ?? []
  );
}

function geometryParameters(parameters: Obj): number[] {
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
function storageAttributeCases(name: string): ICase[] {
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

function lineNodeState(ns: Ns, value: Obj) {
  const color = value.color as import("three").Color;
  return [
    Number(value instanceof (ns.LineBasicNodeMaterial as Ctor)),
    Number(value instanceof (ns.NodeMaterial as Ctor)),
    Number(value instanceof (ns.LineBasicMaterial as Ctor)),
    Number(value.type === "LineBasicNodeMaterial"),
    Number(value.isNodeMaterial === true),
    Number(value.isLineBasicNodeMaterial === true),
    Number(value.isLineBasicMaterial === true),
    Number(value.lights === false),
    Number(value.fog === true),
    Number(value.map === null),
    Number(value.positionNode === null),
    Number(value.colorNode === null),
    Number(value.linewidth),
    Number(value.linecap === "round"),
    Number(value.linecap === "butt"),
    Number(value.linejoin === "round"),
    Number(value.linejoin === "bevel"),
    color.r,
    color.g,
    color.b,
    Number(value.opacity),
    Number(value.version),
  ];
}

function litState(ns: Ns, name: string, value: Obj) {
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

function constructorCases(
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
  if (className === "FramebufferTexture")
    lists.push({ label: "undefined, 5", make: () => [undefined, 5] });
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
      if (className === "LineBasicNodeMaterial")
        return new ObservedEffect(lineNodeState(ns, result as Obj));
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
      if (className === "FramebufferTexture")
        return new ObservedEffect(framebufferState(result as FrameProbe));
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

class ObservedEffect {
  constructor(readonly values: readonly number[]) {}
}

type StorageProbe = {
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

type FrameProbe = StorageProbe & import("three").FramebufferTexture & { isTexture: boolean };

function framebufferState(texture: FrameProbe) {
  const { source, image } = texture;
  return [
    Number(texture.isTexture === true),
    Number(texture.isFramebufferTexture === true),
    Number(texture.isArrayTexture === false),
    Number(texture.image === image),
    Number(texture.source === source),
    Number(source.data === image),
    Number(Object.hasOwn(image, "width")),
    Number(Object.hasOwn(image, "height")),
    Number(image.width === undefined),
    Number(image.height === undefined),
    image.width ?? 0,
    image.height ?? 0,
    Number("depth" in image),
    texture.width,
    texture.height,
    texture.depth,
    texture.minFilter,
    texture.magFilter,
    Number(texture.generateMipmaps === false),
    Number(texture.flipY === true),
    texture.version,
    source.version,
    Number(source.dataReady === true),
  ];
}

// An earlier image reference must stay live. Texture.depth reads zero on 2D while image.depth is absent.
function storageSize(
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

function observedEffect(
  method: string,
  target: Obj,
  object3D: boolean,
): ObservedEffect | undefined {
  if (method === "addGroup" || method === "clearGroups") {
    const groups = target.groups as { start: number; count: number; materialIndex: number }[];
    return new ObservedEffect([
      groups.length,
      ...groups.flatMap((g) => [g.start, g.count, g.materialIndex]),
    ]);
  }
  if (method === "lookAt" || method.startsWith("setRotationFrom")) {
    const { x, y, z, w } = target.quaternion as Record<"x" | "y" | "z" | "w", number>;
    const euler = target.rotation as Record<"x" | "y" | "z", number>;
    return new ObservedEffect([x, y, z, w, euler.x, euler.y, euler.z]);
  }
  if (method === "applyMatrix4" && object3D) {
    const { x, y, z } = target.position as Record<"x" | "y" | "z", number>;
    const scale = target.scale as Record<"x" | "y" | "z", number>;
    const q = target.quaternion as Record<"x" | "y" | "z" | "w", number>;
    return new ObservedEffect([
      x,
      y,
      z,
      q.x,
      q.y,
      q.z,
      q.w,
      scale.x,
      scale.y,
      scale.z,
      ...Array.from((target.matrix as { elements: ArrayLike<number> }).elements),
    ]);
  }
  if (method === "updateMatrixWorld" || (method === "updateMatrix" && object3D)) {
    const matrix = target[method === "updateMatrix" ? "matrix" : "matrixWorld"] as {
      elements: ArrayLike<number>;
    };
    const values = Array.from(matrix.elements);
    if (method === "updateMatrix") values.push(target.matrixWorldNeedsUpdate === true ? 1 : 0);
    return new ObservedEffect(values);
  }
  return undefined;
}

function tangentCase(owner: string, shape: "default" | "grouped" | "resize" | "unindexed"): ICase {
  return {
    owner,
    id: `${owner}.computeTangents()${shape === "default" ? "" : ` [${shape}]`}`,
    run(ns, measure) {
      const target = receiver(ns, owner);
      const buffer = target as unknown as import("three").BufferGeometry;
      if (shape !== "default") {
        const { Float32BufferAttribute } = ns as typeof import("three");
        const attr = (values: number[], width: number) =>
          new Float32BufferAttribute(new Float32Array(values), width);
        // Four disjoint triangles: ordinary, excluded by groups, mirrored and collapsed UVs.
        const triangle = [0, 0, 0, 2, 0, 0, 0, 3, 0];
        const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1];
        const uv = [0, 0, 1, 0, 0, 1];
        buffer.clearGroups();
        buffer.setAttribute(
          "position",
          attr([...triangle, ...triangle, ...triangle, ...triangle], 3),
        );
        // Include both fallback axes among the last three normals.
        buffer.setAttribute(
          "normal",
          attr([...normals, ...normals, ...normals, 1, 0, 0, 0, 0, 1, 0, 1, 0], 3),
        );
        const coords = attr([...uv, ...uv, ...uv, 0, 0, 0, 0, 0, 0], 2);
        buffer.setAttribute("uv", coords);
        buffer.setIndex(shape === "unindexed" ? null : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        if (shape === "grouped") {
          buffer.addGroup(0, 3, 0);
          buffer.addGroup(6, 6, 1);
        }
        const prior = new Float32BufferAttribute(
          new Float32Array(shape === "resize" ? 4 : 48).fill(17),
          4,
        );
        buffer.setAttribute("tangent", prior);
        coords.array[14] = -1; // A kept array edit must reach the indexed computation.
      }
      const index = buffer.getIndex();
      const held = buffer.getAttribute("tangent");
      const array = held?.array;
      const result = measure(() => buffer.computeTangents(), target);
      // Observe the held view before another engine call can refresh it.
      const immediate = array ? Array.from(array) : [];
      const tangent = buffer.getAttribute("tangent");
      const state = [
        Number(result === undefined),
        Number(index === buffer.getIndex()),
        Number(tangent === undefined),
        Number(tangent === held),
        Number(tangent?.array === array),
        ...immediate,
      ];
      if (tangent)
        state.push(
          Number(tangent.array instanceof Float32Array),
          Number(tangent.normalized),
          tangent.count,
          tangent.itemSize,
          (tangent as import("three").BufferAttribute).version,
          ...Array.from(tangent.array),
        );
      return new ObservedEffect(state);
    },
  };
}

function skeletonDisposal(textured: boolean): ICase {
  return {
    id: `Skeleton.dispose()${textured ? " [current and previous textures]" : ""}`,
    owner: "Skeleton",
    run(ns, measure) {
      const bone = neu(ns, "Bone") as unknown as import("three").Bone;
      const bones = textured ? [bone] : [];
      const rig = neu(ns, "Skeleton", bones) as unknown as import("three").Skeleton;
      rig.update();
      const palette = rig.boneMatrices;
      if (!palette) throw Error("missing skeleton palette");
      const values = [
        Number(rig.boneTexture === null),
        Number(rig.previousBoneTexture === null),
        ...palette,
      ];
      const events: number[] = [];
      if (textured) {
        const current = receiver(ns, "DataTexture") as unknown as import("three").DataTexture;
        const previous = receiver(ns, "DataTexture") as unknown as import("three").DataTexture;
        rig.boneTexture = current;
        rig.previousBoneTexture = previous;
        for (const texture of [current, previous]) {
          texture.addEventListener("dispose", (event) => {
            events.push(
              Number(texture === current),
              Number(event.target === texture),
              Number(rig.boneTexture === current),
              Number(rig.boneTexture === null),
              Number(rig.previousBoneTexture === previous),
            );
          });
        }
      }
      const result = measure(() => rig.dispose(), rig as unknown as Obj, "bones");
      values.push(
        Number(result === undefined),
        Number(rig.boneTexture === null),
        Number(rig.previousBoneTexture === null),
        events.length,
        Number(rig.dispose() === undefined),
        events.length,
        ...events,
        Number(rig.boneMatrices === palette),
        rig.bones.length,
        rig.boneInverses.length,
        ...palette,
      );
      if (textured) {
        bone.position.x = 5;
        bone.updateMatrixWorld();
        rig.update();
        values.push(Number(rig.bones[0] === bone), ...palette);
      }
      return new ObservedEffect(values);
    },
  };
}

function lineCase(owner: string, shape: "default" | "strip" | "empty" | "odd"): ICase {
  return {
    owner,
    id: `${owner}.computeLineDistances()${shape === "default" ? "" : ` [${shape}]`}`,
    run(ns, measure) {
      const { BufferGeometry, Float32BufferAttribute } = ns as typeof import("three");
      const geometry = new BufferGeometry();
      if (shape !== "default") {
        const points = new Float32Array([0, 0, 0, 3, 4, 0, 3, 4, 12, 3, 9, 12]);
        geometry.setAttribute(
          "position",
          new Float32BufferAttribute(
            points.slice(0, shape === "empty" ? 0 : shape === "odd" ? 9 : 12),
            3,
          ),
        );
      }
      const line = (shape === "default"
        ? receiver(ns, owner)
        : neu(ns, owner, geometry)) as unknown as import("three").Line;
      const buffer = line.geometry;
      const prior = new Float32BufferAttribute(new Float32Array([23]), 1);
      if (shape !== "empty") buffer.setAttribute("lineDistance", prior);
      const existed = buffer.hasAttribute("lineDistance");
      const held = shape === "strip" ? buffer.getAttribute("position")?.array : undefined;
      if (shape === "strip" && !held) throw new Error("Missing line positions");
      const before = buffer.getAttribute("lineDistance");
      const result = measure(() => line.computeLineDistances(), line as unknown as Obj);
      const distance = buffer.getAttribute("lineDistance");
      if (!distance) throw new Error("Missing line distance attribute");
      const state = [
        Number(existed),
        Number(buffer.hasAttribute("lineDistance")),
        Number(result === line),
        Number(line.geometry === buffer),
        Number(before === prior),
        Number(distance === prior),
        prior.getX(0),
        Number(distance.array instanceof Float32Array),
        distance.itemSize,
        distance.count,
        ...Array.from(distance.array).flatMap((v) => [
          Number(Number.isNaN(v)),
          Number.isNaN(v) ? 0 : v,
        ]),
      ];
      if (held) {
        held[3] = 9;
        const next = line.computeLineDistances();
        const updated = buffer.getAttribute("lineDistance");
        if (!updated) throw new Error("Missing updated line distances");
        state.push(
          Number(next === line),
          Number(updated === distance),
          ...updated.array,
          ...distance.array,
        );
      }
      return new ObservedEffect(state);
    },
  };
}

function skeletonCase(method: string, populated: boolean): ICase {
  return {
    id: `Skeleton.${method === "boneMatrices" ? "boneMatrices (read)" : `${method}()`}${populated ? " [two bones]" : ""}`,
    owner: "Skeleton",
    run(ns, measure) {
      const { Bone, Skeleton } = ns as typeof import("three");
      const bones = populated ? ([new Bone(), new Bone()] as const) : ([] as const);
      if (bones.length) {
        const [root, child] = bones;
        root.add(child);
        root.position.set(1, 2, 3);
        child.position.set(0, 1, 0);
        root.updateMatrixWorld(true);
      }
      const rig = neu(ns, "Skeleton", [...bones]) as unknown as InstanceType<typeof Skeleton>;
      if (bones.length) {
        const [root, child] = bones;
        root.position.x = 7;
        child.position.y = 4;
        if (method === "pose") {
          child.quaternion.set(0, 0, 0.6, 0.8);
          child.scale.set(2, 3, 4);
        }
        root.updateMatrixWorld(true);
      }
      if (method === "init") rig.update();
      const held = rig.boneMatrices;
      if (!held) throw Error("missing initial palette");
      const initial = Array.from(held);
      const answer = measure(
        () =>
          method === "boneMatrices"
            ? rig.boneMatrices
            : ((rig as unknown as Obj)[method] as Fn).call(rig),
        rig as unknown as Obj,
        "bones",
      );
      if (method !== "boneMatrices" && answer !== undefined) return answer;
      const heldAfterCall = Array.from(held);
      const palette = method === "boneMatrices" ? (answer as ArrayLike<number>) : rig.boneMatrices;
      if (!palette) throw Error("missing bone matrices");
      return new ObservedEffect([
        rig.bones.length,
        rig.boneInverses.length,
        Number(palette instanceof Float32Array),
        Number(held === palette),
        ...initial,
        ...heldAfterCall,
        ...Array.from(held),
        palette.length,
        ...Array.from(palette),
        ...rig.boneInverses.flatMap((matrix) => Array.from(matrix.elements)),
        ...bones.flatMap((bone, i) => [
          Number(rig.bones[i] === bone),
          bone.position.x,
          bone.position.y,
          bone.position.z,
          bone.quaternion.x,
          bone.quaternion.y,
          bone.quaternion.z,
          bone.quaternion.w,
          bone.scale.x,
          bone.scale.y,
          bone.scale.z,
          ...bone.matrix.elements,
          ...bone.matrixWorld.elements,
        ]),
      ]);
    },
  };
}

function generatedCamera(ns: Ns, className: string, target: Obj, peer: Obj) {
  const camera = target as unknown as
    | import("three").PerspectiveCamera
    | import("three").OrthographicCamera;
  const keys = [
    "matrix",
    "matrixWorld",
    "matrixWorldInverse",
    "projectionMatrix",
    "projectionMatrixInverse",
  ] as const;
  const matrices = keys.map((key) => ({
    key,
    matrix: camera[key],
    elements: camera[key].elements,
  }));
  const all = keys.flatMap((key) => [camera[key], peer[key] as import("three").Matrix4]);
  // Observe constructor output before any projection refresh. cameraEffect distinguishes NaN and both infinities.
  return new ObservedEffect([
    Number(camera.constructor === ns[className]),
    Number(camera.type === className),
    Number(camera.isObject3D === true),
    Number(target.isCamera === true),
    Number(target.isPerspectiveCamera === true),
    Number(target.isOrthographicCamera === true),
    Number(target === peer),
    Number(Number.isInteger(camera.id) && camera.id !== peer.id),
    Number(camera.reversedDepth === false),
    camera.coordinateSystem,
    camera.zoom,
    camera.near,
    camera.far,
    ...("fov" in camera
      ? [camera.focus, camera.filmGauge, camera.filmOffset]
      : [camera.left, camera.right, camera.top, camera.bottom]),
    new Set(all).size,
    new Set(all.map((m) => m.elements)).size,
    ...matrices.flatMap(({ key, matrix, elements }) => [
      Number(Reflect.get(matrix, "isMatrix4") === true),
      Number(matrix === camera[key]),
      Number(elements === matrix.elements),
      elements.length,
    ]),
    ...camera.matrix.elements,
    ...camera.matrixWorld.elements,
    ...camera.matrixWorldInverse.elements,
    ...cameraEffect(target, null).values,
  ]);
}

function cameraReplacement(owner: string, copy: boolean, clear: boolean): ICase {
  return {
    id: `${owner}.${copy ? "copy" : "view = "}${clear ? " [null view]" : " [new view]"}`,
    owner,
    run(ns, measure) {
      const camera = receiver(ns, owner);
      const source = receiver(ns, owner);
      (camera.setViewOffset as Fn).call(camera, 800, 600, 37, 29, 410, 325);
      const held = camera.view as Obj;
      if (!clear) (source.setViewOffset as Fn).call(source, 600, 400, 11, 7, 210, 125);
      const replacement = clear ? null : { ...(source.view as Obj) };
      const answer = measure(() => {
        if (copy) return (camera.copy as Fn).call(camera, source);
        camera.view = replacement;
        return camera.view;
      });
      const view = camera.view as Obj | null;
      const before = held.offsetX as number;
      held.offsetX = 101;
      const copiedOffset = view?.offsetX;
      if (view) view.offsetX = 41;
      (camera.updateProjectionMatrix as Fn).call(camera);
      return new ObservedEffect([
        Number(answer === (copy ? camera : replacement)),
        Number(view === held),
        Number(view === replacement),
        Number(view === source.view),
        before,
        held.offsetX as number,
        ...(view === null
          ? []
          : [
              copiedOffset as number,
              view.offsetX as number,
              view.width as number,
              (source.view as Obj).offsetX as number,
            ]),
        ...cameraEffect(camera, held).values,
      ]);
    },
  };
}

function cameraEffect(target: Obj, held: unknown): ObservedEffect {
  const camera = target as unknown as import("three").PerspectiveCamera;
  const view = target.view as null | {
    enabled: boolean;
    fullWidth: number;
    fullHeight: number;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
  };
  const values = [
    ...(target.isPerspectiveCamera ? [camera.fov, camera.aspect] : []),
    ...camera.projectionMatrix.elements,
    ...camera.projectionMatrixInverse.elements,
    Number(view === held),
    ...(view === null
      ? []
      : [
          Number(view.enabled),
          view.fullWidth,
          view.fullHeight,
          view.offsetX,
          view.offsetY,
          view.width,
          view.height,
        ]),
  ];
  // Zero dimensions produce non-finite projection elements. Compare each kind explicitly.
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

// Preserve the generated call on its original receiver, including absent-name reads and
// deletes. Then exercise the same slot while populated and after replacing its value.
function attributeSlotEffect(
  ns: Ns,
  target: Obj,
  method: string,
  args: unknown[],
  invoke: () => unknown,
) {
  const { BufferAttribute, BufferGeometry } = ns as typeof import("three");
  const geometry = target as unknown as import("three").BufferGeometry;
  const read = method === "attributes";
  const name = read ? "a" : (args[0] as string);
  const held = read ? (invoke() as typeof geometry.attributes) : geometry.attributes;
  const originals = Object.entries(held);
  const values = [Number(held === geometry.attributes)];
  if (read) {
    values.push(originals.length);
    for (const [key, attribute] of originals)
      values.push(
        key.length,
        ...Array.from(key, (c) => c.charCodeAt(0)),
        Number(attribute === geometry.getAttribute(key)),
        attribute.itemSize,
        attribute.count,
        Number(attribute.normalized),
      );
  } else {
    const answer = invoke();
    values.push(Number(method === "getAttribute" ? answer === undefined : answer === geometry));
  }
  const first =
    method === "setAttribute"
      ? (args[1] as import("three").BufferAttribute)
      : new BufferAttribute(new Float32Array([1, 2, 3, 4, 5, 6]), 3);
  const second = new BufferAttribute(new Float32Array([7, 8, 9, 10]), 2);
  const check = (expected?: typeof first) => {
    const current = geometry.getAttribute(name);
    values.push(
      Number(held === geometry.attributes),
      Number(held[name] === expected),
      Number(current === expected),
      Number(geometry.hasAttribute(name)),
      Number(name in held),
      Number(Object.hasOwn(held, name)),
      Number(Object.keys(held).includes(name)),
      Number(originals.every(([key, entry]) => held[key] === entry)),
    );
  };
  if (method !== "setAttribute") {
    check();
    values.push(Number(geometry.setAttribute(name, first) === geometry));
  }
  check(first);
  first.setX(0, -13);
  values.push(held[name]?.getX(0) ?? Number.NaN);
  held[name] = second;
  check(second);
  geometry.getAttribute(name)?.setY(0, 17);
  values.push(first.getX(0), second.getY(0), first.version, second.version);
  values.push(Number(geometry.deleteAttribute(name) === geometry));
  check();
  values.push(Number(geometry.setAttribute(name, second) === geometry));
  check(second);
  values.push(Number(delete held[name]));
  check();
  if (read) {
    const odd = new BufferGeometry();
    for (const key of ["", "a\nb", "a", "10", "2"]) {
      odd.setAttribute(key, first);
      const keys = Object.keys(odd.attributes);
      values.push(keys.length, Number(odd.getAttribute(key) === first));
      for (const entry of keys)
        values.push(entry.length, ...Array.from(entry, (c) => c.charCodeAt(0)));
    }
  }
  return new ObservedEffect([...values, first.getX(0), second.getY(0)]);
}

function divisorState(attribute: Obj) {
  const divisor = attribute.meshPerAttribute;
  return [
    Number(attribute.isInstancedBufferAttribute === true),
    Number(attribute.isStorageInstancedBufferAttribute === true),
    Number(divisor === undefined),
    Number(typeof divisor === "number"),
    typeof divisor === "number" ? divisor : 0,
  ];
}

function indirectCases(owner: string): ICase[] {
  type Geometry = import("three").BufferGeometry;
  // Two indexed draw records, five uint32 words each. Offsets are byte addresses.
  function records(ns: Ns) {
    return neu(
      ns,
      "IndirectStorageBufferAttribute",
      new Uint32Array([3, 1, 0, 0, 0, 6, 2, 3, 0, 0]),
      5,
    ) as unknown as import("three").BufferAttribute;
  }
  function state(geo: Geometry, input: Geometry["indirect"], expected: number | number[]) {
    const offset = geo.indirectOffset;
    return [
      Number(geo.indirect === input),
      Number(geo.getIndirect() === input),
      Number(offset === expected),
      Number(Array.isArray(offset)),
      ...(Array.isArray(offset) ? [offset.length, ...offset] : [offset]),
    ];
  }
  const cases: ICase[] = [
    {
      owner,
      id: `${owner}.getIndirect() [indirect]`,
      run(ns, measure) {
        const raw = receiver(ns, owner);
        const geo = raw as unknown as Geometry;
        const input = records(ns);
        const offsets = [20, 0];
        geo.indirect = input;
        geo.indirectOffset = offsets;
        const result = measure(() => geo.getIndirect(), raw);
        return new ObservedEffect([Number(result === input), ...state(geo, input, offsets)]);
      },
    },
  ];
  for (const shape of owner === "BufferGeometry"
    ? ["[20, 0, 20]", "[]", "20", "default", "undefined"]
    : ["[20, 0, 20]"]) {
    const args = shape === "default" ? "" : `, ${shape}`;
    cases.push({
      owner,
      id: `${owner}.setIndirect(IndirectStorageBufferAttribute${args}) [indirect]`,
      run(ns, measure) {
        const raw = receiver(ns, owner);
        const geo = raw as unknown as Geometry;
        const prior = records(ns);
        const old = [0, 20];
        geo.indirect = prior;
        geo.indirectOffset = old;
        const input = records(ns);
        const held = input.array;
        const offset =
          shape === "default" || shape === "undefined"
            ? 0
            : shape === "20"
              ? 20
              : shape === "[]"
                ? []
                : [20, 0, 20];
        const result = measure(
          () =>
            shape === "default"
              ? geo.setIndirect(input)
              : geo.setIndirect(input, shape === "undefined" ? undefined : offset),
          raw,
        );
        const values = [
          Number(result === geo),
          ...state(geo, input, offset),
          Number(input.array === held),
          input.version,
          ...Array.from(held),
        ];
        if (Array.isArray(offset)) {
          offset.push(0);
          values.push(...state(geo, input, offset));
          const live = geo.indirectOffset;
          if (Array.isArray(live)) live[0] = 0;
          values.push(offset.length, ...offset);
        }
        geo.setIndirect(null);
        values.push(...state(geo, null, 0), old.length, ...old);
        if (Array.isArray(offset)) values.push(offset.length, ...offset);
        return new ObservedEffect(values);
      },
    });
  }
  if (owner === "BufferGeometry")
    for (const operation of ["copy(BufferGeometry)", "clone()"])
      cases.push({
        owner,
        id: `${owner}.${operation} [indirect]`,
        run(ns, measure) {
          const raw = receiver(ns, owner);
          const geo = raw as unknown as Geometry;
          const input = records(ns);
          const offsets = [20, 0];
          geo.indirect = input;
          geo.indirectOffset = offsets;
          if (operation === "clone()") {
            const clone = measure(() => geo.clone(), raw) as Geometry;
            return new ObservedEffect([
              Number(clone !== geo),
              ...state(clone, null, 0),
              ...state(geo, input, offsets),
            ]);
          }
          const source = receiver(ns, owner) as unknown as Geometry;
          const other = records(ns);
          source.indirect = other;
          source.indirectOffset = 20;
          const result = measure(() => geo.copy(source), raw);
          return new ObservedEffect([
            Number(result === geo),
            ...state(geo, input, offsets),
            ...state(source, other, 20),
          ]);
        },
      });
  return cases;
}

function divisorCases(name: string): ICase[] {
  const cases: ICase[] = [];
  const values = () => new Float32Array([2, 3, 5, 7, 11, 13]);
  if (name === "InstancedBufferAttribute")
    cases.push({
      id: `new ${name}(Float32Array[6], 2, undefined, 3)`,
      run(ns, measure) {
        const held = values();
        const raw = measure(() => neu(ns, name, held, 2, undefined, 3)) as Obj;
        const attr = raw as unknown as import("three").InstancedBufferAttribute;
        return new ObservedEffect([
          ...divisorState(raw),
          Number(attr.normalized === false),
          Number(attr.array === held),
          attr.count,
          attr.itemSize,
          ...attr.array,
        ]);
      },
    });
  for (const plain of [false, true])
    for (const clone of [false, true]) {
      const sourceName = plain ? "BufferAttribute" : name;
      const method = clone ? "clone()" : `copy(${sourceName})`;
      const shape = plain ? "plain source" : "divisor 3";
      cases.push({
        id: `${name}.${method} [populated ${shape}]`,
        owner: name,
        run(ns, measure) {
          const target = neu(ns, name, values(), 2);
          target.meshPerAttribute = 7;
          const input = neu(ns, sourceName, values(), 2);
          if (!plain) input.meshPerAttribute = 3;
          if (clone) (target.copy as Fn).call(target, input);
          const result = bufferCopyEffect(ns, false, target, clone ? target : input, () =>
            measure(
              () =>
                clone ? (target.clone as Fn).call(target) : (target.copy as Fn).call(target, input),
              target,
              "version",
            ),
          );
          const state = [...result.values, ...divisorState(input), ...divisorState(target)];
          if (!plain) input.meshPerAttribute = 11;
          return new ObservedEffect([...state, ...divisorState(target)]);
        },
      });
    }
  return cases;
}

function bufferCopyEffect(
  ns: Ns,
  geometry: boolean,
  target: Obj,
  source: Obj,
  invoke: () => unknown,
) {
  const { Float32BufferAttribute } = ns as typeof import("three");
  type Attribute = import("three").BufferAttribute;
  const attribute = (owner: Obj) =>
    (geometry ? (owner.getAttribute as Fn).call(owner, "limited") : owner) as Attribute;
  if (geometry)
    (source.setAttribute as Fn).call(
      source,
      "limited",
      new Float32BufferAttribute(new Float32Array(9), 3),
    );
  const original = source as unknown as import("three").BufferGeometry;
  if (geometry && !original.getAttribute("position"))
    original.setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), 3),
    );
  if (geometry && !original.getIndex()) original.setIndex([0, 1, 2]);
  const input = attribute(source);
  // A reduced draw count must survive without truncating the underlying typed array.
  input.set(Array.from({ length: input.array.length }, (_, i) => i + 3));
  input.name = "limited";
  Object.assign(input, { count: 2 });
  const held = input.array;
  const result = invoke() as Obj;
  const output = attribute(result);
  const array = output.array;
  const values = [
    Number(result === target),
    Number(result === source),
    Number(Object.getPrototypeOf(result) === Object.getPrototypeOf(target)),
    Number(input === output),
    Number(attribute(source) === input),
    Number(attribute(result) === output),
    Number(input.array === held),
    Number(held === array),
    Number(held.buffer === array.buffer),
    Number(array.constructor === held.constructor),
    Number(output.name === "limited"),
    input.count,
    output.count,
    Number(output.itemSize === undefined),
    output.itemSize === undefined ? 0 : output.itemSize,
    Number(output.normalized),
    held.length,
    ...held,
    array.length,
    ...array,
  ];
  if (geometry) {
    if (target.type === "EdgesGeometry") {
      const parameters = result.parameters as Obj;
      values.push(
        Number(parameters !== source.parameters),
        Number(parameters.width ?? 0),
        Number(parameters.height ?? 0),
        Number(parameters.depth ?? 0),
        Number(parameters.thresholdAngle ?? 0),
        Object.keys(parameters).length,
      );
    }
    const copy = result as unknown as import("three").BufferGeometry;
    for (const key of ["position", "normal", "uv", "index"]) {
      const get = (g: typeof original) => (key === "index" ? g.getIndex() : g.getAttribute(key));
      const a = get(original);
      const b = get(copy);
      const data = b?.array;
      values.push(
        Number(!!a === !!b),
        Number(
          !a ||
            (!!b &&
              a !== b &&
              a.array.buffer !== data?.buffer &&
              a.itemSize === b.itemSize &&
              a.count === b.count &&
              a.array.length === data?.length &&
              Array.from(a.array).every((v, i) => Object.is(v, data[i]))),
        ),
      );
    }
  } else {
    values.push(Number(result.isFloat16BufferAttribute === true));
    if (target.isInstancedBufferAttribute || result.isInstancedBufferAttribute)
      values.push(...divisorState(source), ...divisorState(result));
  }
  array[0] = 77;
  held[held.length - 1] = 81;
  values.push(...attribute(source).array, ...attribute(result).array);
  return new ObservedEffect(values);
}

function expandGeometry(ns: Ns, target: Obj, mode: string, invoke: () => unknown) {
  const { BufferGeometry, BufferAttribute } = ns as typeof import("three");
  const source = target as unknown as import("three").BufferGeometry;
  const vector = (start: number) =>
    new BufferAttribute(
      Float32Array.from({ length: 9 }, (_, i) => start + i),
      3,
    );
  const position = vector(-4);
  const color = new BufferAttribute(new Uint8Array([0, 255, 128, 64, 3, 9]), 2, true);
  source.setAttribute("position", position);
  source.setAttribute("color", color);
  source.setIndex(mode === "flat" ? null : [2, 0, 1, 1, 0, 2]);
  source.clearGroups();
  source.addGroup(0, 3, 2);
  source.addGroup(3, 3, 1);
  source.morphAttributes.position = [vector(3), vector(11)];
  source.morphAttributes.normal = [vector(-9)];
  source.morphTargetsRelative = mode === "relative";
  const original = source.index;
  if (original && mode === "relative") {
    const indices = original.array;
    const positions = position.array;
    const normal = source.morphAttributes.normal[0]?.array;
    // Cross the bridge before editing retained arrays, so a one-shot upload cannot hide stale data.
    source.setDrawRange(0, 6);
    indices[0] = 1;
    positions[3] = 29;
    if (!normal) throw Error("missing morph normal");
    normal[3] = -37;
  }
  const output = invoke() as import("three").BufferGeometry;
  const values = [
    Number(output === source),
    Number(output.constructor === BufferGeometry),
    Number(output.index === null),
    Number(source.index === original),
    ...(original?.array ?? []),
    Number(output.morphTargetsRelative),
    ...(
      output.groups as unknown as { start: number; count: number; materialIndex: number }[]
    ).flatMap((g) => [g.start, g.count, g.materialIndex ?? -1]),
  ];
  const attributes = (g: import("three").BufferGeometry) => [
    g.getAttribute("position"),
    g.getAttribute("color"),
    ...(g.morphAttributes.position ?? []),
    ...(g.morphAttributes.normal ?? []),
  ];
  const inputs = attributes(source);
  const outputs = attributes(output);
  values.push(
    output.morphAttributes.position?.length ?? 0,
    output.morphAttributes.normal?.length ?? 0,
  );
  for (const [i, attr] of outputs.entries()) {
    const input = inputs[i];
    values.push(
      Number(attr === input),
      Number(attr.array === input?.array),
      Number(attr.array instanceof Uint8Array),
      Number(attr.array instanceof Float32Array),
      Number(attr.normalized),
      attr.itemSize,
      attr.count,
      ...attr.array,
    );
  }
  for (const attr of inputs) values.push(...attr.array);
  return new ObservedEffect(values);
}

function geometryTransform(ns: Ns, target: Obj, invoke: () => unknown) {
  const { Float32BufferAttribute } = ns as typeof import("three");
  const buffer = target as unknown as import("three").BufferGeometry;
  const attributes = [
    ["position", new Float32BufferAttribute(new Float32Array([1, 2, 3, 4, 1, 2, 1, 5, 4]), 3)],
    [
      "normal",
      new Float32BufferAttribute(new Float32Array([0.6, 0.8, 0, 0, 0.6, 0.8, 0.8, 0, 0.6]), 3),
    ],
    [
      "tangent",
      new Float32BufferAttribute(
        new Float32Array([0.8, -0.6, 0, 1, 0, 0.8, -0.6, -1, 0.6, 0, -0.8, 1]),
        4,
      ),
    ],
  ] as const;
  for (const [name, attribute] of attributes) buffer.setAttribute(name, attribute);
  buffer.computeBoundingBox();
  buffer.computeBoundingSphere();
  const box = buffer.boundingBox;
  const sphere = buffer.boundingSphere;
  const held = attributes.map(([name, attribute]) => ({
    name,
    attribute,
    array: attribute.array,
    version: attribute.version,
  }));
  const result = invoke();
  const immediate = held.flatMap(({ array }) => Array.from(array));
  return new ObservedEffect([
    Number(result === target),
    ...immediate,
    ...held.flatMap(({ name, attribute, version, array }) => [
      Number(buffer.getAttribute(name) === attribute),
      Number(array === attribute.array),
      attribute.version - version,
      ...Array.from(attribute.array),
    ]),
    Number(box === buffer.boundingBox),
    Number(sphere === buffer.boundingSphere),
    ...geometryEffect("computeBoundingBox", buffer).values,
    ...geometryEffect("computeBoundingSphere", buffer).values,
  ]);
}

function geometryEffect(
  method: string,
  geometry: import("three").BufferGeometry,
  before?: unknown,
  version = 0,
): ObservedEffect {
  if (method === "computeBoundingBox") {
    const box = geometry.boundingBox;
    if (!box) throw Error("missing geometry boundingBox");
    const { min, max } = box;
    // Empty boxes use signed infinities. Preserve signs without accepting NaN.
    return new ObservedEffect(
      [min.x, min.y, min.z, max.x, max.y, max.z].flatMap((value) =>
        value === Number.POSITIVE_INFINITY
          ? [1, 0]
          : value === Number.NEGATIVE_INFINITY
            ? [-1, 0]
            : [0, value],
      ),
    );
  }
  if (method === "computeBoundingSphere") {
    const sphere = geometry.boundingSphere;
    if (!sphere) throw Error("missing geometry boundingSphere");
    const { center, radius } = sphere;
    return new ObservedEffect([center.x, center.y, center.z, radius]);
  }
  const normal = geometry.getAttribute("normal");
  if (!normal) return new ObservedEffect([Number(normal === undefined)]);
  return new ObservedEffect([
    Number(before === normal),
    (normal as import("three").BufferAttribute).version - version,
    normal.count,
    normal.itemSize,
    ...Array.from(normal.array),
  ]);
}

function batchBounds(method: string, populated: boolean): ICase {
  return {
    id: `BatchedMesh.${method}()${populated ? " [transformed instances]" : ""}`,
    owner: "BatchedMesh",
    run: (ns, measure) => {
      const { BoxGeometry, Matrix4 } = ns as typeof import("three");
      const batch = populated
        ? (neu(ns, "BatchedMesh", 3, 24, 36) as unknown as import("three").BatchedMesh)
        : (receiver(ns, "BatchedMesh") as unknown as import("three").BatchedMesh);
      if (populated) {
        const box = batch.addGeometry(new BoxGeometry(2, 4, 6));
        const hidden = batch.addInstance(box);
        batch.setVisibleAt(hidden, false);
        const moved = batch.addInstance(box);
        batch.setMatrixAt(moved, new Matrix4().makeTranslation(6, 0, 0));
        const removed = batch.addInstance(box);
        batch.setMatrixAt(removed, new Matrix4().makeTranslation(99, 0, 0));
        batch.deleteInstance(removed);
      }
      const answer = measure(() =>
        batch[method as "computeBoundingBox" | "computeBoundingSphere"](),
      );
      if (answer !== undefined) return answer;
      if (method === "computeBoundingBox") {
        const box = batch.boundingBox;
        if (!box) throw Error("missing boundingBox");
        const { min, max } = box;
        const values = [min.x, min.y, min.z, max.x, max.y, max.z];
        return new ObservedEffect(
          populated
            ? values
            : values.map((v, i) =>
                Number(v === (i < 3 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY)),
              ),
        );
      }
      const sphere = batch.boundingSphere;
      if (!sphere) throw Error("missing boundingSphere");
      const { center, radius } = sphere;
      return new ObservedEffect([center.x, center.y, center.z, radius]);
    },
  };
}

function retainedMaterialCase(owner: "Mesh" | "InstancedMesh" | "SkinnedMesh"): ICase {
  const instanced = owner === "InstancedMesh";
  return {
    id: `new ${owner}(BufferGeometry, Material[]${instanced ? ", 1" : ""}) [retained groups]`,
    run(ns, measure) {
      const {
        BufferGeometry,
        BufferAttribute,
        MeshBasicMaterial,
        Raycaster,
        Vector3,
        Bone,
        Skeleton,
      } = ns as typeof import("three");
      const geometry = new BufferGeometry();
      geometry.setAttribute(
        "position",
        new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]), 3),
      );
      geometry.addGroup(0, 3, 0);
      if (owner === "SkinnedMesh") {
        geometry.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(12), 4));
        const weights = new Float32Array(12);
        for (let i = 0; i < 3; i++) weights[4 * i] = 1;
        geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
      }
      const first = new MeshBasicMaterial();
      const second = new MeshBasicMaterial();
      second.side = 1; // BackSide
      const input = [first, second];
      const args = [geometry, input, ...(instanced ? [1] : [])];
      const mesh = measure(() => neu(ns, owner, ...args)) as Obj;
      const slots = mesh.material;
      const values = [
        Number(mesh instanceof (ns[owner] as Ctor)),
        Number(mesh.geometry === geometry),
        Number(mesh.material === slots),
        Number(slots === input),
        Number(Array.isArray(slots)),
        Array.isArray(slots) ? slots.length : -1,
        Number(Array.isArray(slots) && slots[0] === first),
        Number(Array.isArray(slots) && slots[1] === second),
        ...(instanced ? [mesh.count as number] : []),
      ];
      if (owner === "SkinnedMesh") {
        const skinned = mesh as unknown as import("three").SkinnedMesh;
        skinned.bind(
          new (Skeleton as new (bones: import("three").Bone[]) => import("three").Skeleton)([
            new Bone(),
          ]),
        );
      }
      const above = new Raycaster(new Vector3(0, 0, 2), new Vector3(0, 0, -1));
      const below = new Raycaster(new Vector3(0, 0, -3), new Vector3(0, 0, 1));
      const object = mesh as unknown as import("three").Mesh;
      const observe = () => {
        // Keep the input live without a mesh.material getter to trigger synchronization.
        for (const ray of [above, below]) {
          const hits = ray.intersectObject(object, false);
          values.push(hits.length);
          for (const hit of hits) {
            values.push(
              Number(hit.object === object),
              hit.distance,
              hit.faceIndex ?? -1,
              hit.face?.materialIndex ?? -1,
              hit.instanceId ?? -1,
            );
          }
        }
        values.push(
          Number(mesh.material === input),
          Number(Array.isArray(slots) && slots[0] === input[0] && slots[1] === second),
        );
      };
      observe();
      input[0] = second;
      observe();
      input[0] = first;
      observe();
      geometry.clearGroups();
      geometry.addGroup(0, 3, 9);
      try {
        above.intersectObject(object, false);
        values.push(0);
      } catch (error) {
        values.push(error instanceof TypeError ? 1 : -1);
      }
      return new ObservedEffect(values);
    },
  };
}

function retainedGeometryCases(owner: "Mesh" | "Raycaster"): ICase[] {
  const shapes =
    owner === "Mesh"
      ? ["morph push before construction", "morph replacement"]
      : ["morph replacement", "indexed groups", "nonindexed groups"];
  return shapes.map((shape) => ({
    owner,
    id: `${owner === "Mesh" ? "Mesh.getVertexPosition(0, Vector3)" : "Raycaster.intersectObject(Mesh, false)"} [retained ${shape}]`,
    run(ns, measure) {
      const { BufferGeometry, BufferAttribute, MeshBasicMaterial, Raycaster, Vector3 } =
        ns as typeof import("three");
      const geometry = new BufferGeometry();
      const triangle = (z: number) => [-1, -1, z, 1, -1, z, 0, 1, z];
      const attribute = (...depths: number[]) =>
        new BufferAttribute(new Float32Array(depths.flatMap(triangle)), 3);
      const grouped = shape.endsWith("groups");
      geometry.setAttribute("position", grouped ? attribute(1, 0) : attribute(0));
      const morphs = [attribute(0.5)];
      if (grouped) {
        if (shape === "indexed groups") geometry.setIndex([0, 1, 2, 3, 4, 5]);
        geometry.addGroup(0, 3, 0);
        geometry.addGroup(3, 3, 1);
      } else {
        geometry.morphAttributes.position = morphs;
        if (shape === "morph push before construction") morphs.push(attribute(2));
      }
      // No geometry getter between editing the caller's list and the constructor.
      const mesh = neu(
        ns,
        "Mesh",
        geometry,
        grouped ? [new MeshBasicMaterial(), new MeshBasicMaterial()] : new MeshBasicMaterial(),
      ) as unknown as import("three").Mesh;
      const values: number[] = [];
      if (grouped) {
        const [first, second] = geometry.groups;
        if (!first || !second) throw Error("Missing draw groups");
        first.materialIndex = 1;
        second.materialIndex = 0;
      } else {
        const weights = mesh.morphTargetInfluences;
        values.push(weights?.length ?? -1, ...(weights ?? []));
        if (shape === "morph push before construction") mesh.morphTargetInfluences = [0.25, 0.5];
        else {
          mesh.morphTargetInfluences = [1];
          morphs[0] = attribute(2);
        }
      }
      if (owner === "Mesh") {
        const out = new Vector3(7, 8, 9);
        const result = measure(
          () => mesh.getVertexPosition(0, out),
          mesh as unknown as Obj,
          "type",
        );
        return new ObservedEffect([...values, Number(result === out), out.x, out.y, out.z]);
      }
      // The origin projects strictly inside both front-facing triangles.
      const ray = new Raycaster(new Vector3(0, 0, 4), new Vector3(0, 0, -1));
      const hits = measure(
        () => ray.intersectObject(mesh, false),
        ray as unknown as Obj,
        "near",
      ) as import("three").Intersection[];
      values.push(hits.length);
      for (const hit of hits) {
        values.push(
          Number(hit.object === mesh),
          hit.distance,
          hit.point.x,
          hit.point.y,
          hit.point.z,
          hit.faceIndex ?? -1,
          hit.face?.materialIndex ?? -1,
          hit.face?.a ?? -1,
          hit.face?.b ?? -1,
          hit.face?.c ?? -1,
        );
      }
      return new ObservedEffect(values);
    },
  }));
}

// A nearer grandchild is visited after its parent. Correct hits must be distance-sorted
// and point back to the original objects, including a renderable root when it is hit.
function rayHits(ns: Ns, target: Obj, args: unknown[], label: string, invoke: () => unknown) {
  const { Vector3, Vector2, Mesh, BoxGeometry, MeshBasicMaterial } = ns as typeof import("three");
  const ray = target as unknown as import("three").Raycaster;
  const root = (Array.isArray(args[0]) ? args[0][0] : args[0]) as import("three").Object3D;
  const supplied = args[2] as import("three").Intersection[] | undefined;
  const sentinel = supplied?.[0];
  const pointBefore = sentinel?.point;
  const objectBefore = sentinel?.object;
  const second = Array.isArray(args[0])
    ? (args[0][1] as import("three").Object3D | undefined)
    : undefined;
  if (second) {
    second.position.z = 4;
    second.updateMatrixWorld(true);
  }
  // Existing bare calls retain their original inputs. The new target overload also exercises
  // valid sprite camera and single-bone skinning setups.
  if (supplied && (label.startsWith("Sprite,") || label.startsWith("[Sprite],"))) {
    const { PerspectiveCamera } = ns as typeof import("three");
    ray.camera = new PerspectiveCamera();
    ray.camera.position.z = 7;
    ray.camera.updateMatrixWorld(true);
  }
  if (supplied && (label.startsWith("SkinnedMesh,") || label.startsWith("[SkinnedMesh],"))) {
    const { Bone, Skeleton, BufferAttribute } = ns as typeof import("three");
    const mesh = root as import("three").SkinnedMesh;
    const position = mesh.geometry.getAttribute("position");
    if (!position) throw Error("missing skin positions");
    const count = position.count;
    const weights = new Float32Array(count * 4);
    for (let i = 0; i < count; ++i) weights[i * 4] = 1;
    mesh.geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
    mesh.geometry.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(count * 4), 4));
    const bone = new Bone();
    mesh.add(bone);
    const Skin = Skeleton as new (bones: import("three").Bone[]) => import("three").Skeleton;
    mesh.bind(new Skin([bone]));
  }
  const far = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  const near = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  far.position.z = -2;
  near.position.z = 4;
  far.add(near);
  root.add(far);
  root.updateMatrixWorld(true);
  // Off the diagonal so a box face has just one front-facing triangle hit.
  ray.set(new Vector3(0.125, 0.25 + root.position.y, 7), new Vector3(0, 0, -1));
  const result = invoke();
  if (!Array.isArray(result)) return result;
  const hits = result as (import("three").Intersection & {
    index?: number;
    distanceToRay?: number;
  })[];
  const values = [root.position.y, hits.length];
  if (supplied) values.push(Number(result === supplied), supplied.length);
  if (sentinel)
    values.push(
      hits.indexOf(sentinel),
      Number(sentinel.point === pointBefore),
      Number(sentinel.object === objectBefore),
    );
  if (second)
    values.push(
      Number(hits.some((hit) => hit.object === second)),
      Number(
        Array.isArray(args[0]) &&
          args[0].length === 2 &&
          args[0][0] === root &&
          args[0][1] === second,
      ),
    );
  const vector = (v: import("three").Vector3) => [Number(v instanceof Vector3), v.x, v.y, v.z];
  for (const hit of hits) {
    const { object, point, face, barycoord, normal, uv } = hit;
    values.push(
      object === root
        ? 1
        : object === far
          ? 2
          : object === near
            ? 3
            : second && object === second
              ? 4
              : sentinel && object === objectBefore
                ? 5
                : Number.NaN,
      hit.distance,
      ...vector(point),
      Number(hit.index !== undefined),
      hit.index ?? -1,
      Number(hit.instanceId !== undefined),
      hit.instanceId ?? -1,
      Number(hit.distanceToRay !== undefined),
      hit.distanceToRay ?? -1,
      Number(hit.faceIndex === undefined),
      hit.faceIndex === null ? -2 : (hit.faceIndex ?? -1),
      face === null ? -2 : face === undefined ? -1 : 1,
      barycoord === null ? -2 : barycoord === undefined ? -1 : 1,
      Number(normal !== undefined),
      Number(uv !== undefined),
    );
    if (face) values.push(face.a, face.b, face.c, face.materialIndex, ...vector(face.normal));
    if (barycoord) values.push(...vector(barycoord));
    if (normal) values.push(...vector(normal));
    if (uv) values.push(Number(uv instanceof Vector2), uv.x, uv.y);
  }
  if (
    args[1] !== false &&
    (!hits.some((h) => h.object === near) || !hits.some((h) => h.object === far))
  )
    values.push(Number.NaN);
  return new ObservedEffect(values);
}

function objectBoundsEffect(
  ns: Ns,
  target: Obj,
  args: unknown[],
  label: string,
  invoke: () => unknown,
) {
  const three = ns as typeof import("three");
  const { Mesh, BufferGeometry, Float32BufferAttribute, MeshBasicMaterial } = three;
  const root = args[0] as import("three").Object3D;
  const box = target as unknown as import("three").Box3;
  const { min, max } = box;
  min.set(-40, -3, -2);
  max.set(-35, 1, 1);
  root.position.set(5, 2, 3);
  root.rotation.z = 0.4;
  const triangle = () =>
    new BufferGeometry().setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array([0, 0, 0, 3, 0, 1, 0, 2, -1]), 3),
    );
  const child = new Mesh(triangle(), new MeshBasicMaterial());
  child.position.set(-12, 4, 2);
  root.add(child);
  // Precise Mesh queries include morphs. Lines and Points use raw positions.
  // The conservative path instead includes the entire morph envelope.
  const shaped = /^(Mesh|Points|Line|LineSegments)(,|$)/u.test(label);
  const model = root as import("three").Mesh;
  if (shaped) {
    model.geometry = triangle();
    model.geometry.morphAttributes.position = [
      new Float32BufferAttribute(new Float32Array([8, 0, 3, 11, 0, 4, 8, 2, 2]), 3),
    ];
    model.morphTargetInfluences = [0.5];
  }
  const answer = invoke();
  return new ObservedEffect([
    Number(answer === box),
    Number(box.min === min),
    Number(box.max === max),
    box.min.x,
    box.min.y,
    box.min.z,
    box.max.x,
    box.max.y,
    box.max.z,
    Number(child.geometry.boundingBox === null),
    Number(shaped && model.geometry.boundingBox === null),
    ...root.matrixWorld.elements,
    ...child.matrixWorld.elements,
  ]);
}

function batchPicks(): ICase {
  return {
    owner: "Raycaster",
    id: "Raycaster.intersectObject(BatchedMesh) [packed instances]",
    run(ns, measure) {
      const { BoxGeometry, Matrix4, Vector3, Raycaster } = ns as typeof import("three");
      const batch = neu(ns, "BatchedMesh", 3, 48, 72) as unknown as import("three").BatchedMesh;
      const spare = batch.addGeometry(new BoxGeometry());
      const live = batch.addGeometry(new BoxGeometry());
      batch.deleteInstance(batch.addInstance(spare));
      const hidden = batch.addInstance(live);
      batch.setVisibleAt(hidden, false);
      const id = batch.addInstance(live);
      batch.setMatrixAt(id, new Matrix4().makeTranslation(4, 0, 0));
      batch.position.x = 3;
      batch.updateMatrixWorld(true);
      const ray = new Raycaster(new Vector3(7.1, 0.2, 5), new Vector3(0, 0, -1));
      const hits = measure(
        () => ray.intersectObject(batch, false),
        ray as unknown as Obj,
        "near",
      ) as import("three").Intersection[];
      const hit = hits[0];
      if (!hit) throw Error("missing translated batch hit");
      const before = [
        hits.length,
        hit.distance,
        hit.faceIndex,
        hit.face.a,
        Number(hit.object === batch),
        Number(hit.batchId === id),
        Number("instanceId" in hit),
      ];
      batch.deleteGeometry(spare).optimize();
      const compact = ray.intersectObject(batch, false)[0];
      if (!compact) throw Error("missing compacted batch hit");
      ray.set(new Vector3(3.1, 0.2, 5), new Vector3(0, 0, -1));
      return new ObservedEffect([
        ...before,
        compact.faceIndex,
        compact.face.a,
        Number(compact.batchId === id),
        ray.intersectObject(batch, false).length,
      ]);
    },
  };
}

function batchViews(): ICase {
  return {
    owner: "BatchedMesh",
    id: "BatchedMesh.optimize() [retained packed arrays]",
    run(ns, measure) {
      const { BoxGeometry } = ns as typeof import("three");
      const batch = neu(ns, "BatchedMesh", 2, 48, 72) as unknown as import("three").BatchedMesh;
      const g = batch.geometry;
      const empty = Number(g.getAttribute("position") == null && g.getIndex() == null);
      const first = batch.addGeometry(new BoxGeometry());
      const p = g.getAttribute("position");
      const i = g.getIndex();
      if (!p || !i) throw Error("missing combined batch attributes");
      const xyz = p.array;
      const index = i.array;
      const box = new BoxGeometry();
      box.translate(10, 0, 0);
      const second = batch.addGeometry(box);
      if (xyz[72] === undefined || index[36] === undefined) throw Error("missing packed write");
      const written = [xyz[72], index[36]];
      batch.addInstance(second);
      batch.deleteGeometry(first);
      xyz[72] = 13;
      p.needsUpdate = true;
      const result = measure(() => batch.optimize(), batch as unknown as Obj, "type");
      if (xyz[0] === undefined || index[0] === undefined) throw Error("missing compacted range");
      const moved = [xyz[0], index[0]];
      batch.computeBoundingBox();
      if (!batch.boundingBox) throw Error("missing packed bounds");
      return new ObservedEffect([
        empty,
        first,
        second,
        ...written,
        ...moved,
        Number(result === batch),
        Number(batch.geometry === g),
        Number(p === g.getAttribute("position")),
        Number(i === g.getIndex()),
        Number(xyz === p.array),
        Number(index === i.array),
        p.version,
        i.version,
        p.getX(0),
        i.getX(0),
        batch.boundingBox.min.x,
        batch.boundingBox.max.x,
      ]);
    },
  };
}

function batchCompaction(): ICase {
  return {
    owner: "BatchedMesh",
    id: "BatchedMesh.optimize() [deleted reservations]",
    run(ns, measure) {
      const { BoxGeometry, Matrix4 } = ns as typeof import("three");
      const batch = neu(ns, "BatchedMesh", 2, 54, 80) as unknown as import("three").BatchedMesh;
      const early = batch.addInstance(1);
      const box = new BoxGeometry(2, 4, 6);
      const removed = batch.addGeometry(box, 30, 44);
      const kept = batch.addGeometry(box);
      const late = batch.addInstance(removed);
      batch.setMatrixAt(early, new Matrix4().makeTranslation(6, 0, 0));
      const deleted = batch.deleteGeometry(removed);
      const count = batch.instanceCount;
      const reserve = () => {
        try {
          return batch.addGeometry(box, 30, 44);
        } catch (error) {
          if (!String(error).includes("Reserved space request exceeds the maximum buffer size"))
            throw error;
          return -1;
        }
      };
      const before = reserve();
      const result = measure(() => batch.optimize(), batch as unknown as Obj, "type");
      const packed = reserve();
      const reused = packed === -1 ? -1 : batch.addInstance(packed);
      batch.computeBoundingBox();
      const bounds = batch.boundingBox;
      if (!bounds) throw Error("missing packed bounds");
      return new ObservedEffect([
        early,
        late,
        removed,
        kept,
        Number(deleted === batch),
        count,
        before,
        Number(result === batch),
        packed,
        reused,
        batch.instanceCount,
        batch.getGeometryIdAt(early),
        Number(batch.getVisibleAt(early)),
        bounds.min.x,
        bounds.max.x,
        bounds.min.y,
        bounds.max.y,
      ]);
    },
  };
}

function batchQueries(): ICase[] {
  return ["world box", "frustum near", "frustum far", "matrix precision"].map((query) => ({
    id:
      query === "world box"
        ? "Box3.setFromObject(BatchedMesh)"
        : query === "matrix precision"
          ? "BatchedMesh.computeBoundingBox() [matrix precision]"
          : `BatchedMesh.intersectsFrustum(Frustum) [${query}]`,
    owner: "BatchedMesh",
    run: (ns, measure) => {
      const { BoxGeometry, Box3, Matrix4, Frustum } = ns as typeof import("three");
      const batch = neu(ns, "BatchedMesh", 1, 24, 36) as unknown as import("three").BatchedMesh;
      const geometry = new BoxGeometry(4, 4, 4);
      const precision = query === "matrix precision";
      if (precision) geometry.translate(-16777216, 0, 0);
      const id = batch.addInstance(batch.addGeometry(geometry));
      batch.setMatrixAt(id, new Matrix4().makeTranslation(precision ? 16777217 : 6, 0, 0));
      batch.position.x = query === "frustum near" ? -6 : 10;
      batch.updateMatrixWorld();
      if (precision) {
        const answer = measure(() => batch.computeBoundingBox(), batch as unknown as Obj, "type");
        if (answer !== undefined) return answer;
        const box = batch.boundingBox;
        if (!box) throw Error("missing boundingBox");
        return new ObservedEffect([box.min.x, box.max.x]);
      }
      if (query === "world box") {
        const box = new Box3();
        const answer = measure(() => box.setFromObject(batch));
        return new ObservedEffect([
          Number(answer === box),
          box.min.x,
          box.min.y,
          box.min.z,
          box.max.x,
          box.max.y,
          box.max.z,
        ]);
      }
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4());
      return measure(() => batch.intersectsFrustum(frustum));
    },
  }));
}

// Read the retained lanes before another getter can refresh a stale matrix view.
function objectMatrixEffect(
  ns: Ns,
  target: Obj,
  field: "matrix" | "matrixWorld",
  measure: Measure,
) {
  const { Object3D, Matrix4 } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const held = measure(() => node[field], target) as typeof node.matrix;
  const lanes = held.elements;
  const parent = new Object3D();
  const child = new Object3D();
  const values = [
    Number(held instanceof Matrix4),
    Number("isMatrix4" in held && held.isMatrix4 === true),
    Number(held === node.matrix),
    Number(held === node.matrixWorld),
    Number(held !== parent[field]),
    Number(lanes !== parent[field].elements),
    ...lanes,
  ];
  const snapshot = () => {
    values.push(
      ...lanes,
      Number(held === node[field]),
      Number(lanes === held.elements),
      ...node.matrix.elements,
      ...node.matrixWorld.elements,
      ...child.matrixWorld.elements,
    );
  };
  parent.add(node);
  node.add(child);
  parent.position.set(-3, 4, 7);
  parent.rotation.set(0.25, -0.35, 0.5);
  node.position.set(5, 2, -1);
  node.scale.set(2, 3, 4);
  node.rotation.set(-0.25, 0.5, 0.75);
  child.position.set(1, -2, 3);
  parent.updateMatrixWorld(true);
  snapshot();
  parent.position.z = 12;
  node.position.x = -7;
  parent.updateMatrixWorld(true);
  snapshot();
  // Manual matrices must also drive the descendant's world transform.
  if (field === "matrix") node.matrixAutoUpdate = false;
  else node.matrixWorldAutoUpdate = false;
  values.push(Number(held.makeTranslation(11, -13, 17) === held));
  lanes[12] = 19;
  node[field].elements[13] = -23;
  parent.updateMatrixWorld(true);
  snapshot();
  return new ObservedEffect(values);
}

// Trace only the inherited field read. Edits through both references, composition and
// cloning then distinguish the live Vector3 from a snapshot with the same initial values.
function objectVectorEffect(
  ns: Ns,
  className: string,
  target: Obj,
  field: "position" | "scale" | "up",
  measure: Measure,
) {
  const { Vector3 } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const held = measure(() => node[field], target) as typeof node.position;
  const peer = receiver(ns, className) as unknown as typeof node;
  const lanes = (v: typeof held) => [v.x, v.y, v.z];
  const values = [
    Number(held instanceof Vector3),
    Number(held.isVector3 === true),
    Number(held === node[field]),
    Number(held !== peer[field]),
    Number(held === node.position),
    Number(held === node.scale),
    Number(held === node.up),
    ...lanes(held),
  ];
  node.updateMatrixWorld(true);
  const set = field === "up" ? held.set(0, 0, -1) : held.set(2, 3, -5);
  values.push(Number(set === held), ...lanes(node[field]));
  node[field].z = field === "up" ? 1 : 7;
  values.push(...lanes(held), ...lanes(peer[field]));
  if (field === "up") node.lookAt(4, -3, 2);
  node.updateMatrix();
  values.push(Number(node.matrixWorldNeedsUpdate), ...node.matrix.elements);
  node.updateMatrixWorld(true);
  values.push(Number(node.matrixWorldNeedsUpdate), ...node.matrixWorld.elements);
  const detached = held.clone();
  const clone = node.clone();
  const copied = clone[field];
  values.push(
    Number(detached instanceof Vector3 && detached !== held),
    Number(clone !== node && copied !== held && copied !== detached),
    Number(copied === clone[field]),
    ...lanes(detached),
    ...lanes(copied),
  );
  detached.x = 13;
  copied.y = -11;
  held.z = 17;
  return new ObservedEffect([
    ...values,
    Number(held === node[field]),
    ...lanes(node[field]),
    ...lanes(clone[field]),
    ...lanes(detached),
    ...lanes(peer[field]),
  ]);
}

// These receivers inherit Object3D.copy. Mesh, lights, cameras and other overrides also
// copy class-specific state and need their own observers.
function objectCopyEffect(ns: Ns, target: Obj, args: unknown[], invoke: () => unknown) {
  const { Object3D, Vector3 } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const source = args[0] as import("three").Object3D;
  const parent = new Object3D();
  const existing = new Object3D();
  const branch = new Object3D();
  const leaf = new Object3D();
  parent.add(node);
  node.add(existing);
  source.add(branch);
  branch.add(leaf);
  existing.position.x = 13;
  branch.position.x = -7;
  leaf.position.y = 9;
  source.name = "copy source";
  source.up.set(1, 0, 0);
  source.position.set(3, -5, 7);
  source.rotation.order = "ZYX";
  source.quaternion.set(0.2, 0.4, 0.4, 0.8);
  source.scale.set(2, 3, 4);
  source.pivot = new Vector3(8, 6, 4);
  source.matrixAutoUpdate = false;
  source.matrixWorldAutoUpdate = false;
  source.matrix.makeTranslation(12, 14, 16);
  source.matrixWorld.makeTranslation(-2, -4, -6);
  source.matrixWorldNeedsUpdate = true;
  source.layers.mask = 5;
  source.visible = false;
  source.castShadow = true;
  source.receiveShadow = true;
  source.frustumCulled = false;
  source.renderOrder = 41;
  source.static = true;
  const members = [
    "up",
    "position",
    "rotation",
    "quaternion",
    "scale",
    "matrix",
    "matrixWorld",
    "layers",
  ] as const;
  const held = members.map((key) => node[key]);
  const id = node.id;
  const added: import("three").Object3D[] = [];
  const onAdded = (event: unknown) =>
    added.push((event as { child: import("three").Object3D }).child);
  node.addEventListener("childadded", onAdded);
  let result: unknown;
  try {
    result = invoke();
  } finally {
    node.removeEventListener("childadded", onAdded);
  }
  const copy = node.children[1];
  const grandchild = copy?.children[0];
  const values = [
    Number(result === node),
    Number(node.id === id && node.id !== source.id),
    Number(node.parent === parent),
    Number(parent.children[0] === node),
    ...members.map((key, i) => Number(node[key] === held[i] && node[key] !== source[key])),
    Number(node.pivot !== source.pivot),
    node.children.length,
    Number(node.children[0] === existing),
    Number(existing.parent === node),
    existing.position.x,
    added.length,
    Number(added[0] === copy),
    Number(copy !== branch),
    Number(copy?.parent === node),
    copy?.position.x ?? 0,
    copy?.children.length ?? 0,
    Number(grandchild !== leaf),
    Number(grandchild !== undefined && grandchild.parent === copy),
    grandchild?.position.y ?? 0,
    source.children.length,
    Number(source.children[0] === branch && branch.parent === source),
    Number(branch.children[0] === leaf && leaf.parent === branch),
  ];
  for (const item of [node, source]) {
    values.push(
      Number(item.name === "copy source"),
      item.up.x,
      item.up.y,
      item.up.z,
      item.position.x,
      item.position.y,
      item.position.z,
      Number(item.rotation.order === "ZYX"),
      item.rotation.x,
      item.rotation.y,
      item.rotation.z,
      item.quaternion.x,
      item.quaternion.y,
      item.quaternion.z,
      item.quaternion.w,
      item.scale.x,
      item.scale.y,
      item.scale.z,
      item.pivot?.x ?? 0,
      item.pivot?.y ?? 0,
      item.pivot?.z ?? 0,
      ...Array.from(item.matrix.elements),
      ...Array.from(item.matrixWorld.elements),
      Number(item.matrixAutoUpdate),
      Number(item.matrixWorldAutoUpdate),
      Number(item.matrixWorldNeedsUpdate),
      item.layers.mask,
      Number(item.visible),
      Number(item.castShadow),
      Number(item.receiveShadow),
      Number(item.frustumCulled),
      item.renderOrder,
      Number(item.static),
    );
  }
  node.position.x = -19;
  if (node.pivot) node.pivot.y = -21;
  if (copy) copy.position.x = 23;
  if (grandchild) grandchild.position.y = -29;
  return new ObservedEffect([
    ...values,
    source.position.x,
    source.pivot?.y ?? 0,
    branch.position.x,
    leaf.position.y,
  ]);
}

function materialCopyEffect(ns: Ns, sample: Obj, target: Obj, source: Obj, invoke: () => unknown) {
  type Surface = import("three").Material & {
    alphaTest: number;
    readonly id: number;
    color?: import("three").Color;
    map?: import("three").Texture | null;
  };
  const input = source as unknown as Surface;
  const receiver = target as unknown as Surface;
  const held = receiver.color;
  const switches = [
    "clearcoat",
    "sheen",
    "transmission",
    "iridescence",
    "anisotropy",
    "dispersion",
    "diffuseRoughness",
    "retroreflectivity",
  ];
  if (String(input.type).startsWith("MeshPhysical")) {
    for (const key of switches) source[key] = 0.25;
  }
  if (source !== target && String(receiver.type).startsWith("MeshPhysical"))
    target.clearcoat = 0.75;
  input.name = "copied material";
  input.opacity = 0.375;
  input.transparent = !sample.transparent;
  input.visible = false;
  input.vertexColors = true;
  input.depthWrite = false;
  if (sample.color) input.color?.setRGB(0.125, 0.25, 0.5);
  const texture =
    sample.map === undefined ? undefined : new (ns as typeof import("three")).Texture();
  if (texture) input.map = texture;
  // Source and destination have separate update histories before copy.
  input.needsUpdate = true;
  input.needsUpdate = true;
  if (source !== target) receiver.needsUpdate = true;
  const { id, uuid, type } = receiver;
  const { id: sourceId, uuid: sourceUuid, version: sourceVersion } = input;
  const result = invoke() as Surface;
  const values = [
    Number(result === receiver),
    Number(result === input),
    Number(Object.getPrototypeOf(result) === Object.getPrototypeOf(receiver)),
    Number(result.type === type),
    Number(Number.isInteger(result.id)),
    Number(typeof result.uuid === "string" && result.uuid.length > 0),
    Number(result.id === id),
    Number(result.uuid === uuid),
    Number(result.id === sourceId),
    Number(result.uuid === sourceUuid),
    Number(input.id === sourceId),
    Number(input.uuid === sourceUuid),
    Number(input.name === "copied material"),
    input.opacity,
    result.version,
    Number(result.name === "copied material"),
    result.opacity,
    Number(result.transparent),
    Number(result.visible),
    Number(result.vertexColors),
    Number(result.depthWrite),
  ];
  result.needsUpdate = true;
  values.push(sourceVersion, result.version, input.version - sourceVersion);
  if (String(type).startsWith("MeshPhysical")) {
    const physical = result as unknown as Obj;
    for (const key of switches) {
      values.push(Number(physical[key] === 0.25), Number(physical[key] === 0.75));
      physical[key] = 0.5;
      values.push(result.version);
      physical[key] = 0;
      values.push(result.version);
    }
  }
  for (const threshold of [0.25, 0.5, 0]) {
    result.alphaTest = threshold;
    values.push(result.alphaTest, result.version);
  }
  if (sample.color) {
    const color = result.color;
    if (!color || !input.color) throw Error("missing material color");
    values.push(Number(color === held), Number(color === input.color), color.r, color.g, color.b);
    color.r = 0.875;
    values.push(result.color?.r ?? -1, input.color.r);
  }
  if (texture) {
    values.push(Number(result.map === texture), Number(input.map === texture));
    result.map = null;
    values.push(Number(result.map === null), Number(input.map === texture));
  }
  return new ObservedEffect(values);
}

function renderableCopyEffect(
  ns: Ns,
  name: string,
  target: Obj,
  label: string,
  args: unknown[],
  invoke: () => unknown,
) {
  const source = args[0] as Obj;
  const sprite = name === "Sprite";
  const counted = sprite || name === "Mesh" || name === "QuadMesh";
  const heldGeometry = target.geometry;
  const heldCamera = target.camera;
  const center = target.center as import("three").Vector2 | undefined;
  if (sprite) center?.set(0.1, 0.9);
  if (counted) target.count = 6;
  if (/^(Mesh|InstancedMesh|SkinnedMesh|Sprite)(,|$)/u.test(label)) source.count = 3;
  if (/^Sprite(,|$)/u.test(label)) {
    // Sprites normally share a geometry, which hides an accidental geometry assignment.
    source.geometry = neu(ns, "BoxGeometry");
    (source.center as import("three").Vector2).set(0.25, 0.75);
  }
  if (!sprite) {
    target.morphTargetInfluences = [0.875];
    target.morphTargetDictionary = { stale: 0 };
    if (/^(Mesh|SkinnedMesh|Line|LineSegments|Points)(,|$)/u.test(label)) {
      source.morphTargetInfluences = [0.25, 0.5];
      source.morphTargetDictionary = { left: 0, right: 1 };
    }
  }
  // Keep the omitted Mesh overload single-material and exercise a material array on the explicit call.
  if (label === "Mesh, true") source.material = [source.material, neu(ns, "MeshBasicMaterial")];
  const geometry = source.geometry;
  const material = source.material;
  const count = source.count;
  const oldWeights = target.morphTargetInfluences as number[] | undefined;
  const oldNames = target.morphTargetDictionary as Record<string, number> | undefined;
  const heldMaterial = target.material;
  const during: number[] = [];
  const observe = () => {
    during.push(Number(heldGeometry === target.geometry), Number(heldMaterial === target.material));
  };
  const node = target as unknown as import("three").Object3D;
  node.addEventListener("childadded", observe);
  const base = objectCopyEffect(ns, target, args, invoke);
  node.removeEventListener("childadded", observe);
  if (oldWeights) oldWeights[0] = -7;
  if (oldNames) oldNames.left = 9;
  const copied = target.material;
  const values = [
    ...base.values,
    ...during,
    Number(target.geometry === heldGeometry),
    Number(target.geometry === geometry),
    Number(target.geometry === undefined),
    Number(source.geometry === geometry),
    Number(copied === material),
    Number(copied === undefined),
  ];
  if (Array.isArray(material)) {
    const slots = Array.isArray(copied) ? copied : [];
    values.push(slots.length, Number(slots[0] === material[0]), Number(slots[1] === material[1]));
    slots.reverse();
    values.push(
      Number((source.material as unknown[])[0] === slots[0]),
      Number(target.material === slots),
      Number((target.material as unknown[])?.[0] === slots[0]),
    );
    slots.length = 0;
    const cloned = neu(ns, "Mesh");
    (cloned.copy as Fn).call(cloned, target, false);
    values.push(
      Number(Array.isArray(cloned.material)),
      (cloned.material as unknown[])?.length ?? -1,
    );
  } else values.push(Number(source.material === material));
  if (counted)
    values.push(
      Number(target.count === count),
      Number(source.count === count),
      Number(count === undefined),
    );
  if (name === "QuadMesh") values.push(Number(target.camera === heldCamera && !!heldCamera));
  if (sprite) {
    const current = target.center as import("three").Vector2;
    const from = source.center as import("three").Vector2 | undefined;
    values.push(Number(current === center), Number(current !== from), current.x, current.y);
    current.x = 0.875;
    values.push(from?.x ?? -1);
  } else {
    const mesh = target as unknown as import("three").Mesh;
    const from = source as unknown as Partial<import("three").Mesh>;
    const weights = mesh.morphTargetInfluences;
    const names = mesh.morphTargetDictionary;
    values.push(
      Number(weights === undefined),
      Number(names === undefined),
      Number(weights === from.morphTargetInfluences),
      Number(names === from.morphTargetDictionary),
      weights?.length ?? -1,
      ...(weights ?? []),
      Object.keys(names ?? {}).length,
      names?.left ?? -1,
      names?.right ?? -1,
    );
    if (weights?.length) weights[0] = 0.625;
    if (names) names.left = 1;
    values.push(
      mesh.morphTargetInfluences?.[0] ?? -1,
      mesh.morphTargetDictionary?.left ?? -1,
      from.morphTargetInfluences?.[0] ?? -1,
      from.morphTargetDictionary?.left ?? -1,
    );
  }
  return new ObservedEffect(values);
}

// Only classes that inherit Object3D.copy. Other clones also have class-specific resources.
function graphCloneEffect(ns: Ns, target: Obj, invoke: () => unknown) {
  const { Object3D, AnimationClip } = ns as typeof import("three");
  type Node = import("three").Object3D & { animations: import("three").AnimationClip[] };
  const source = target as unknown as Node;
  const parent = new Object3D();
  const child = new Object3D() as Node;
  const leaf = new Object3D();
  parent.add(source);
  source.add(child);
  child.add(leaf);
  child.position.x = -13;
  leaf.position.y = 17;
  const clip = new AnimationClip("idle", 1, []);
  child.animations = [clip];
  const nested = { amount: 7 };
  source.userData = { nested };
  source.name = "source";
  source.position.set(3, -5, 7);
  source.quaternion.set(0.2, 0.4, 0.4, 0.8);
  source.scale.set(2, 3, 4);
  source.visible = false;
  source.static = !source.static;
  source.updateMatrixWorld();
  const copy = invoke() as Node;
  const branch = copy.children[0] as Node | undefined;
  const descendant = branch?.children[0];
  const data = copy.userData.nested as { amount: number };
  const values = [
    Number(copy !== source && copy.constructor === source.constructor && copy.type === source.type),
    Number(copy.id !== source.id && copy.uuid !== source.uuid),
    Number(copy.parent === null && source.parent === parent && parent.children[0] === source),
    Number(copy.name === "source"),
    Number(copy.visible),
    Number(copy.static),
    Number(
      copy.position !== source.position &&
        copy.quaternion !== source.quaternion &&
        copy.scale !== source.scale,
    ),
    copy.position.x,
    copy.position.y,
    copy.position.z,
    copy.quaternion.x,
    copy.quaternion.y,
    copy.quaternion.z,
    copy.quaternion.w,
    copy.scale.x,
    copy.scale.y,
    copy.scale.z,
    Number(copy.matrix !== source.matrix && copy.matrixWorld !== source.matrixWorld),
    ...copy.matrix.elements,
    ...copy.matrixWorld.elements,
    Number(copy.userData !== source.userData && data !== nested),
    data.amount,
    copy.children.length,
    Number(branch !== child && branch?.parent === copy),
    branch?.position.x ?? 0,
    branch?.children.length ?? 0,
    Number(descendant !== leaf && descendant !== undefined && descendant.parent === branch),
    descendant?.position.y ?? 0,
    Number(branch?.animations !== child.animations && branch?.animations[0] === clip),
  ];
  copy.position.x = 23;
  data.amount = 29;
  if (branch) branch.animations.length = 0;
  if (descendant) descendant.position.y = 31;
  return new ObservedEffect([
    ...values,
    source.position.x,
    nested.amount,
    child.animations.length,
    leaf.position.y,
    Number(source.children[0] === child && child.parent === source && leaf.parent === child),
  ]);
}

function lookupEffect(
  ns: Ns,
  target: Obj,
  label: string,
  args: unknown[],
  invoke: () => unknown,
  byName = false,
) {
  const { Object3D } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const parent = new Object3D();
  const child = new Object3D();
  const hidden = new Object3D();
  const leaf = new Object3D();
  parent.add(node);
  node.add(child);
  node.add(hidden);
  hidden.visible = false;
  hidden.add(leaf);
  if (byName) {
    const name = args[0] as string;
    const missing = node.getObjectByName(name);
    parent.name = name;
    leaf.name = name;
    const later = new Object3D();
    later.name = name;
    node.add(later);
    const found = invoke();
    leaf.name = "renamed";
    const after = node.getObjectByName(name);
    node.name = name;
    return new ObservedEffect([
      Number(missing === undefined),
      Number(found === leaf),
      Number(after === later),
      Number(node.getObjectByName(name) === node),
      Number(node.parent === parent && hidden.parent === node && leaf.parent === hidden),
      Number(hidden.visible),
      node.children.length,
      Number(
        node.children[0] === child && node.children[1] === hidden && node.children[2] === later,
      ),
    ]);
  }
  if (label === "detached.id") {
    node.getObjectById(leaf.id); // Warm any lookup cache before the hierarchy changes.
    hidden.remove(leaf);
  }
  const ids: Record<string, number> = {
    "self.id": node.id,
    "child.id": child.id,
    "hiddenLeaf.id": leaf.id,
    "parent.id": parent.id,
    "detached.id": leaf.id,
  };
  if (Object.hasOwn(ids, label)) args[0] = ids[label];
  const found = invoke();
  const nodes = [node, child, hidden, leaf, parent];
  return new ObservedEffect([
    Number(found === undefined),
    ...nodes.map((item) => Number(found === item)),
    Number(node.parent === parent),
    Number(leaf.parent === hidden),
    node.children.length,
    Number(node.children[0] === child),
    Number(node.children[1] === hidden),
    Number(hidden.visible),
  ]);
}

function transitionEffect(
  ns: Ns,
  target: Obj,
  method: string,
  args: unknown[],
  invoke: () => unknown,
) {
  const { Object3D, PerspectiveCamera } = ns as typeof import("three");
  type Levels = import("three").LOD;
  const lod = target as unknown as Levels;
  const source = method === "copy" ? (args[0] as Levels) : lod;
  const camera =
    method === "update" ? (args[0] as import("three").PerspectiveCamera) : new PerspectiveCamera();
  const near = new Object3D();
  const mid = new Object3D();
  const far = new Object3D();
  source.addLevel(near, 0);
  source.addLevel(mid, 10, 0.2);
  source.addLevel(far, 20, 0.1);
  source.autoUpdate = false;
  source.transition = true;
  camera.zoom = 2;
  const place = (z: number) => {
    camera.position.z = z;
    camera.updateMatrixWorld(true);
  };
  place(18);
  if (method !== "update") source.update(camera);
  const flags: number[] = [];
  if (method === "copy") {
    lod.addEventListener("childadded", () => {
      flags.push(Number(lod.autoUpdate === true), Number(lod.transition === false));
    });
  }
  const result = invoke();
  const values = [Number(source.transition === true), flags.length, ...flags];
  if (method === "clone" || method === "copy") {
    const copy = result as Levels;
    values.push(
      Number(copy === lod),
      Number(copy !== source),
      Number(copy.transition === true),
      Number(copy.autoUpdate === false),
      copy.getCurrentLevel(),
      copy.getTransitionProgress(),
      copy.levels.length,
      copy.children.length,
    );
    for (const [i, level] of copy.levels.entries()) {
      values.push(
        Number(level.object !== source.levels[i]?.object),
        Number(level.object.parent === copy),
        Number(level.object.visible),
        level.distance,
        level.hysteresis,
      );
    }
  } else {
    values.push(method === "update" ? Number(result === undefined) : Number(result));
  }
  const observe = () =>
    values.push(
      source.getCurrentLevel(),
      source.getTransitionProgress(),
      Number(near.visible),
      Number(mid.visible),
      Number(far.visible),
      Number(source.getObjectForDistance(9) === near),
    );
  observe();
  for (const z of [16, 20, 38, 42, 18]) {
    place(z);
    source.update(camera);
    observe();
  }
  const level = source.levels[1];
  if (!level) throw Error("missing middle level");
  level.hysteresis = 2;
  source.update(camera);
  observe();
  source.transition = false;
  source.update(camera);
  observe();
  return new ObservedEffect(values);
}

function levelEffect(
  ns: Ns,
  target: Obj,
  args: unknown[],
  invoke: () => unknown,
  scenario: string,
) {
  const { Object3D } = ns as typeof import("three");
  const lod = target as unknown as import("three").LOD;
  const object = args[0] as import("three").Object3D;
  const old = new Object3D();
  const near = new Object3D();
  const far = new Object3D();
  lod.addLevel(far, 4, 0.15);
  if (scenario === "repeated object") lod.addLevel(object, 1, 0.35);
  else old.add(object);
  lod.addLevel(near, 1, 0.2);
  const held = scenario === "retained levels" ? lod.levels : undefined;
  const previous = held?.[0];
  const events: number[] = [];
  const nodes = [lod, object, old, near, far];
  const cleanup: (() => void)[] = [];
  let result: unknown;
  try {
    for (const item of [lod, object, old]) {
      for (const type of ["removed", "childremoved", "added", "childadded"] as const) {
        function listener(
          this: unknown,
          event: { type: string; target: unknown; child?: import("three").Object3D },
        ) {
          events.push(
            nodes.indexOf(item),
            held?.length ?? -1,
            Number(this === item),
            Number(event.target === item),
            ["removed", "childremoved", "added", "childadded"].indexOf(event.type),
            event.child === undefined ? -2 : nodes.indexOf(event.child),
          );
        }
        item.addEventListener(type, listener);
        cleanup.push(() => item.removeEventListener(type, listener));
      }
    }
    result = invoke();
  } finally {
    for (const remove of cleanup) remove();
  }
  const levels = (list: typeof lod.levels) => [
    list.length,
    ...list.flatMap((level) => [nodes.indexOf(level.object), level.distance, level.hysteresis]),
  ];
  // Read the retained array before a second getter could refresh it.
  const immediate = held ? levels(held) : [];
  const current = lod.levels;
  return new ObservedEffect([
    Number(result === lod),
    ...immediate,
    ...levels(current),
    Number(held === current),
    Number(previous !== undefined && current.includes(previous)),
    lod.children.length,
    ...lod.children.map((child) => nodes.indexOf(child)),
    old.children.length,
    Number(object.parent === lod),
    Number(near.parent === lod),
    Number(far.parent === lod),
    events.length,
    ...events,
  ]);
}

function childrenEffect(ns: Ns, className: string, target: Obj, measure: Measure) {
  type Node = import("three").Object3D;
  const { Object3D } = ns as typeof import("three");
  const node = target as unknown as Node;
  const peer = receiver(ns, className) as unknown as Node;
  const first = new Object3D();
  const middle = new Object3D();
  const last = new Object3D();
  const children = [first, middle, last];
  const held = measure(() => node.children, target) as Node[];
  const other = peer.children;
  const values = [Number(held !== other)];
  const record = (list: Node[]) => {
    values.push(Number(Array.isArray(list)), list.length, ...list.map((c) => children.indexOf(c)));
  };
  const owners = [
    [node, held],
    [peer, other],
  ] as const;
  const snapshot = () => {
    // Observe retained references before a fresh getter could repair a stale array.
    record(held);
    record(other);
    for (const [owner, list] of owners) {
      const current = owner.children;
      values.push(Number(current === list), Number(current === owner.children));
      record(current);
    }
    for (const { parent } of children) {
      values.push(parent === null ? -1 : parent === node ? 0 : parent === peer ? 1 : -2);
    }
  };
  const onChild = () => record(held);
  first.addEventListener("added", onChild);
  middle.addEventListener("removed", onChild);
  snapshot();
  node.add(first);
  node.add(middle);
  node.add(last);
  snapshot();
  first.removeEventListener("added", onChild);

  // WorldCellRenderGpuDress.seat moves an already attached replacement with two
  // splices. Direct edits change traversal order without firing graph events.
  let graphEvents = 0;
  const count = () => {
    graphEvents++;
  };
  node.addEventListener("childadded", count);
  node.addEventListener("childremoved", count);
  const traversal = () => {
    const order: Node[] = [];
    node.traverse((object) => order.push(object));
    record(order);
  };
  traversal();
  record(held.splice(2, 1));
  snapshot();
  traversal();
  record(node.children.splice(1, 0, last));
  snapshot();
  traversal();
  values.push(Number(held.reverse() === held));
  snapshot();
  traversal();
  values.push(Number(held.pop() === first), held.unshift(first));
  snapshot();
  traversal();
  values.push(graphEvents);
  node.removeEventListener("childadded", count);
  node.removeEventListener("childremoved", count);

  node.remove(middle);
  middle.removeEventListener("removed", onChild);
  snapshot();
  peer.add(middle);
  peer.add(first);
  snapshot();
  node.add(first);
  snapshot();
  node.remove(last);
  node.remove(first);
  snapshot();
  return new ObservedEffect(values);
}

function hierarchyEffect(
  ns: Ns,
  method: string,
  target: Obj,
  args: unknown[],
  invoke: () => unknown,
) {
  const { Object3D } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const source = new Object3D();
  const sibling = new Object3D();
  const child =
    method === "removeFromParent"
      ? node
      : ((args[0] as import("three").Object3D | undefined) ?? new Object3D());
  const destination = method === "removeFromParent" ? source : node;
  source.position.x = 2;
  destination.position.y = 3;
  child.position.z = 4;
  destination.add(sibling);
  const moves = method === "add" || method === "attach";
  (moves ? source : destination).add(child);
  source.updateMatrixWorld(true);
  if (source !== destination) destination.updateMatrixWorld(true);
  if (method === "attach") child.position.z = 7; // The old world matrix must become stale.
  const events: number[] = [];
  const nodes = [source, node, child, sibling];
  const types = ["added", "removed", "childadded", "childremoved"];
  const cleanup: (() => void)[] = [];
  let result: unknown;
  try {
    for (const item of new Set(nodes)) {
      function listener(this: unknown, event: unknown) {
        const observed = event as {
          target: unknown;
          type: string;
          child?: import("three").Object3D;
        };
        events.push(
          nodes.indexOf(item),
          Number(this === item),
          Number(observed.target === item),
          types.indexOf(observed.type),
          observed.child === undefined ? -2 : nodes.indexOf(observed.child),
        );
      }
      for (const type of types) {
        item.addEventListener(type, listener);
        cleanup.push(() => item.removeEventListener(type, listener));
      }
    }
    result = invoke();
  } finally {
    for (const remove of cleanup) remove();
  }
  const values = [Number(result === node), events.length, ...events];
  for (const entry of nodes) {
    values.push(
      entry.parent === null ? -2 : nodes.indexOf(entry.parent),
      entry.children.length,
      ...entry.children.map((o) => nodes.indexOf(o)),
    );
  }
  return new ObservedEffect([
    ...values,
    child.position.x,
    child.position.y,
    child.position.z,
    ...Array.from(child.matrix.elements),
    ...Array.from(child.matrixWorld.elements),
  ]);
}

function mathResult(name: string, method: string) {
  if (name === "Spherical" || name === "Cylindrical")
    return /^(clone|copy|makeSafe|set|setFromCartesianCoords|setFromVector3)$/u.test(method);
  if (name === "Vector2" || name === "Vector4")
    return /^(applyMatrix[34]|clone|divideScalar|from(Array|BufferAttribute)|rotateAround|setAxisAngleFrom(Quaternion|RotationMatrix)|setComponent|setFromMatrixPosition|toArray)$/u.test(
      method,
    );
  if (name === "Matrix3" || name === "Matrix4")
    return /^(clone|compose|copy(Position)?|decompose|extract(Basis|Rotation)|fromArray|getNormalMatrix|identity|invert|lookAt|make(Basis|Orthographic|Perspective|Rotation(Axis|FromEuler|FromQuaternion|[XYZ])?|Scale|Shear|Translation)|multiply(Matrices|Scalar)?|premultiply|rotate|scale|set(FromMatrix[34]|Position|UvTransform)?|toArray|translate|transpose(IntoArray)?)$/u.test(
      method,
    );
  return (
    name === "Vector3" &&
    /^(apply(AxisAngle|Euler|Matrix[34]|NormalMatrix|Quaternion)|clone|divideScalar|from(Array|BufferAttribute)|project|setComponent|setFrom(Cylindrical(Coords)?|Euler|Matrix(3?Column|Position|Scale)|Spherical(Coords)?)|toArray|transformDirection|unproject)$/u.test(
      method,
    )
  );
}

// Separate populated cases keep the original receiver and argument shapes. Noncommuting matrices
// and distinct axes reveal no-ops, swapped operands and incomplete output writes.
function seedMath(value: Obj, index: number) {
  if (value.isCamera) {
    const camera = value as unknown as import("three").Camera;
    camera.position.set(1.25, -1.5, 8);
    camera.rotation.set(0.2, -0.35, 0.4);
    camera.updateMatrixWorld(true);
  } else if (value.isMatrix4 || value.isMatrix3) {
    const lanes = value.elements as number[];
    const a = index + 3;
    const basis = index === 0 ? [2, 0, 0, 0, 0, 3, 0, -4, 0] : [0, a, 0, -3, 0, 0, 0, 0, 4];
    const data = value.isMatrix3
      ? basis
      : [...basis.slice(0, 3), 0, ...basis.slice(3, 6), 0, ...basis.slice(6), 0, a, -7, 11, 1];
    for (const [i, n] of data.entries()) lanes[i] = n;
  } else if ("radius" in value && "theta" in value) {
    if (index < 0)
      Object.assign(
        value,
        "phi" in value ? { radius: 5, phi: 4, theta: -2 } : { radius: 5, theta: -2, y: 4 },
      );
  } else if ("w" in value) {
    Object.assign(value, index < 0 ? { x: 2, y: -3, z: 5, w: -7 } : { x: 0, y: 0.6, z: 0, w: 0.8 });
  } else if ("z" in value && !value.isEuler) {
    const axis = index === 0 ? [0.6, 0.8, 0] : index === 1 ? [0, 0, 1] : [2, -3, 4];
    Object.assign(value, { x: axis[0], y: axis[1], z: axis[2] });
  } else if ("x" in value && "y" in value) {
    Object.assign(value, index < 0 ? { x: 2, y: -3 } : { x: -4, y: 5 });
  }
}

function mathEffect(
  target: Obj,
  method: string,
  args: unknown[],
  populated: boolean,
  invoke: () => unknown,
) {
  const objects = args.filter((arg): arg is Obj => arg !== null && typeof arg === "object");
  if (populated) {
    seedMath(target, -1);
    objects.forEach(seedMath);
    // Axis-angle extraction requires a pure rotation, without the usual scale and translation.
    if (method === "setAxisAngleFromRotationMatrix") {
      const rotation = args[0] as import("three").Matrix4;
      rotation.makeRotationZ(0.75);
    }
  }
  const attribute =
    method === "fromBufferAttribute" ? (args[0] as import("three").BufferAttribute) : undefined;
  const array = attribute?.array;
  if (array && populated) array.set([2, -3, 5, 7, 11, -13, -17, 19, 23, 29, -31, 37]);
  const version = attribute?.version;
  const held = [target, ...objects].map((value) => value.elements);
  // r188 rejects index 2 for Vector2. Compare the exception and receiver after the call.
  if (target.isVector2 && method === "setComponent" && args[0] === 2) {
    const state = () => [target.x as number, target.y as number];
    const before = state();
    try {
      invoke();
      return new ObservedEffect([0, ...before, ...state()]);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      return new ObservedEffect([
        1,
        Number(error.constructor === Error),
        ...before,
        ...state(),
        ...Array.from(error.name + "\0" + error.message, (char) => char.charCodeAt(0)),
      ]);
    }
  }
  const result = invoke();
  const values = [
    Number(result === target),
    Number(result === undefined),
    Number(result === null),
    Number(typeof result === "object"),
  ];
  const lanes = (data: ArrayLike<number>) => {
    values.push(data.length);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      // A short fromArray reads undefined. Singular projections and divideScalar can also
      // produce NaN and signed infinities. Preserve every position and distinguish holes.
      if (!(i in data)) values.push(4, 0);
      else if (v === undefined) values.push(3, 0);
      else if (Number.isNaN(v)) values.push(1, 0);
      else if (v === Number.POSITIVE_INFINITY || v === Number.NEGATIVE_INFINITY)
        values.push(v > 0 ? 2 : -2, 0);
      else values.push(0, v);
    }
  };
  const snapshot = (value: Obj) => {
    if (Array.isArray(value)) lanes(value);
    else if (value.elements) lanes(value.elements as number[]);
    else if (value.isCamera) {
      const camera = value as unknown as import("three").Camera;
      for (const matrix of [
        camera.projectionMatrix,
        camera.projectionMatrixInverse,
        camera.matrixWorld,
        camera.matrixWorldInverse,
      ])
        lanes(matrix.elements);
    } else if (value.isBufferAttribute) lanes(value.array as ArrayLike<number>);
    else if ("radius" in value && "theta" in value) {
      lanes([value.radius, value.theta, "phi" in value ? value.phi : value.y] as number[]);
      // The pole epsilon is smaller than the sweep's numeric tolerance.
      if ("phi" in value) {
        const phi = value.phi as number;
        values.push(Number(phi > 0 && phi < Math.PI));
        if (method === "makeSafe") values.push(Math.min(phi, Math.PI - phi) * 1e6);
      }
    } else {
      const axes = ["x", "y", "z", "w"].filter((key) => key in value);
      lanes(axes.map((key) => value[key] as number));
      if (value.isEuler) values.push(Number(value.order === "XYZ"));
    }
  };
  for (const [i, value] of [target, ...objects].entries()) {
    values.push(Number(held[i] === value.elements));
    snapshot(value);
  }
  if (attribute && array) {
    values.push(
      Number(array === attribute.array),
      Number(array instanceof Float32Array),
      Number(attribute.version === version),
      attribute.version,
      attribute.count,
      attribute.itemSize,
    );
    lanes(array);
  }
  // The first call alone cannot distinguish a fresh result from a recycled one.
  // Keep the second call and both mutation probes outside the measured interval.
  if (method === "clone") {
    const clone = result as Obj;
    values.push(Number(clone.constructor === target.constructor));
    snapshot(clone);
    const change = (copy: Obj, value: number) => {
      if (copy.elements) (copy.elements as number[])[0] = value;
      else if ("radius" in copy) copy.radius = value;
      else copy.x = value;
    };
    change(clone, -31);
    snapshot(target);
    const next = (target.clone as Fn).call(target) as Obj;
    values.push(
      Number(next !== clone && next !== target),
      Number(next.constructor === target.constructor),
    );
    if (clone.elements)
      values.push(
        Number(
          clone.elements !== target.elements &&
            next.elements !== clone.elements &&
            next.elements !== target.elements,
        ),
      );
    snapshot(next);
    change(next, 41);
    snapshot(clone);
    snapshot(next);
    snapshot(target);
  } else if (method === "toArray") {
    if (!Array.isArray(result)) return result;
    values.push(Number(result === args[0]), Number(result === target.elements));
    lanes(result);
    result[0] = -31;
    snapshot(target);
    const next = (target.toArray as Fn).call(target);
    if (!Array.isArray(next)) return next;
    values.push(Number(next !== result && next !== target.elements));
    lanes(next);
    next[0] = 41;
    lanes(result);
    lanes(next);
    snapshot(target);
  }
  return new ObservedEffect(values);
}

function vectorMutation(name: string, method: string) {
  return (
    /^Vector[234]$/u.test(name) &&
    /^(add|sub|multiply|divide|min|max|clamp|lerp|copy|cross|reflect|projectOnVector|projectOnPlane|addScaledVector|addVectors|subVectors|multiplyVectors|crossVectors|lerpVectors|addScalar|subScalar|multiplyScalar|clampScalar|clampLength|setLength|negate|normalize|floor|ceil|round|roundToZero|set|setScalar|set[XYZW])$/u.test(
      method,
    )
  );
}

type DisposeEvent = { type: string; target: unknown };
type Disposable = {
  dispose(): void;
  addEventListener(type: string, listener: (event: DisposeEvent) => void): void;
  removeEventListener(type: string, listener: (event: DisposeEvent) => void): void;
  hasEventListener(type: string, listener: (event: DisposeEvent) => void): boolean;
};

const spotLights = new Set(["SpotLight", "IESSpotLight", "ProjectorLight"]);
const shadowLights = new Set(["DirectionalLight", "PointLight", ...spotLights]);

function disposalEffect(
  ns: Ns,
  className: string,
  sample: Obj,
  target: Obj,
  invoke: () => unknown,
) {
  const resource = target as unknown as Disposable;
  const events: DisposeEvent[] = [];
  const log: number[] = [];
  const record = (id: number, self: unknown, event: DisposeEvent) =>
    log.push(
      id,
      Number(self === target),
      Number(event.target === target),
      Number(event.type === "dispose"),
    );
  function late(this: unknown, event: DisposeEvent) {
    record(3, this, event);
    log.push(Number(event === events.at(-1)));
  }
  function second(this: unknown, event: DisposeEvent) {
    record(2, this, event);
    log.push(Number(event === events.at(-1)));
  }
  function first(this: unknown, event: DisposeEvent) {
    record(1, this, event);
    events.push(event);
    resource.removeEventListener("dispose", second);
    resource.addEventListener("dispose", late);
  }
  const watch = (value: unknown, id: number) => {
    const nested = value as Disposable;
    nested.addEventListener("dispose", function (this: unknown, event) {
      log.push(id, Number(this === nested && event.target === nested));
    });
  };
  let reuse: () => void;
  let checkRetained: (() => void) | undefined;
  if (sample.isBufferGeometry) {
    const geometry = target as unknown as import("three").BufferGeometry;
    type Attribute = import("three").BufferAttribute;
    const attr = neu(ns, "BufferAttribute", new Float32Array([4, 5, 6]), 3) as unknown as Attribute;
    geometry.setAttribute("retained", attr);
    watch(attr, 4);
    reuse = () => {
      log.push(Number(geometry.getAttribute("retained") === attr));
      attr.setX(0, 9);
      log.push((geometry.getAttribute("retained") as Attribute).getX(0));
    };
  } else if (sample.isBufferAttribute) {
    const attribute = target as unknown as import("three").BufferAttribute;
    const held = attribute.array;
    attribute.setX(0, 4);
    reuse = () => {
      const read = () => {
        const value = attribute.getX(0);
        log.push(
          Number(attribute.array === held),
          Number(value === undefined),
          value === undefined ? 0 : value,
        );
      };
      read();
      attribute.setX(0, 9);
      read();
    };
  } else if (sample.isObject3D) {
    const position = target.position as import("three").Vector3;
    position.x = 4;
    reuse = () => {
      log.push(Number(target.position === position), position.x);
      position.x = 9;
      log.push((target.position as import("three").Vector3).x);
    };
    if (className === "BatchedMesh") watch(target.geometry, 5);
    if (className === "InstancedMesh") {
      const matrix = target.instanceMatrix;
      const color = target.instanceColor as import("three").BufferAttribute | null;
      watch(matrix, 6);
      if (color) watch(color, 9);
      checkRetained = () => {
        log.push(
          Number(target.instanceMatrix === matrix),
          Number(target.instanceColor === color),
          Number(color === null),
        );
        if (color) log.push(color.getX(0), color.getY(0), color.getZ(0));
      };
    }
    if (shadowLights.has(className)) {
      const shadow = target.shadow as Obj;
      const map = neu(ns, "RenderTarget", 2, 3);
      const previous = neu(ns, "RenderTarget", 4, 5);
      const next = neu(ns, "RenderTarget", 6, 7);
      shadow.map = map;
      shadow.mapPass = previous;
      watch(map, 7);
      watch(previous, 10);
      watch(next, 11);
      for (const rt of [map, previous, next]) watch(rt.texture, 12);
      (map as unknown as Disposable).addEventListener("dispose", () => {
        log.push(
          Number(shadow.map === map),
          Number(shadow.mapPass === previous),
          Number(shadow.mapPass === next),
        );
        if (events.length === 1) shadow.mapPass = next;
      });
      checkRetained = () => {
        log.push(
          Number(target.shadow === shadow),
          Number(shadow.map === map),
          Number(shadow.mapPass === next),
        );
      };
    }
  } else if (className === "ReadbackBuffer") {
    const buffer = new ArrayBuffer(8);
    const bytes = new Uint8Array(buffer);
    bytes[3] = 37;
    target.buffer = buffer;
    reuse = () => {
      log.push(
        Number(target.buffer === buffer),
        Number(target.maxByteLength === 8),
        bytes[3] as number,
      );
    };
  } else {
    const texture = target.texture;
    watch(texture, 8);
    reuse = () => {
      log.push(Number(target.texture === texture));
    };
  }
  resource.addEventListener("dispose", first);
  resource.addEventListener("dispose", first);
  resource.addEventListener("dispose", second);
  log.push(Number(invoke() === undefined), Number(resource.hasEventListener("dispose", second)));
  reuse();
  checkRetained?.();
  // r188 BatchedMesh releases its internal textures once. A second call still
  // emits both events before attempting to dispose the now-null texture.
  try {
    log.push(Number(resource.dispose() === undefined));
  } catch (error) {
    if (
      className !== "BatchedMesh" ||
      !(error instanceof TypeError) ||
      !error.message.includes("null") ||
      !error.message.includes("dispose")
    )
      throw error;
    log.push(-1);
  }
  checkRetained?.();
  resource.removeEventListener("dispose", first);
  resource.removeEventListener("dispose", late);
  log.push(
    Number(resource.hasEventListener("dispose", first)),
    events.length,
    new Set(events).size,
  );
  for (const event of events) log.push(Number(event.target === null));
  return new ObservedEffect(log);
}

function eventEffect(target: Obj, type: string, method: string, measure: Measure) {
  type Payload = { type: string; target?: unknown };
  const emitter = target as unknown as {
    addEventListener(name: string, fn: Fn): void;
    removeEventListener(name: string, fn: Fn): void;
    hasEventListener(name: string, fn: Fn): boolean;
    dispatchEvent(event: Payload): void;
  };
  const calls: number[] = [];
  const event: Payload = { type };
  function late() {
    calls.push(3);
  }
  function second() {
    calls.push(2);
  }
  function first(this: unknown, value: unknown) {
    calls.push(
      1,
      Number(this === target),
      Number(value === event),
      Number(event.target === target),
    );
    emitter.removeEventListener(type, second);
    emitter.addEventListener(type, late);
  }
  const has = (name = type) => {
    const value = emitter.hasEventListener(name, first);
    return value === true ? 1 : value === false ? 0 : -1;
  };
  const before = has();
  if (method !== "addEventListener") emitter.addEventListener(type, first);
  let result: unknown;
  if (method === "dispatchEvent") {
    emitter.addEventListener(type, second);
    result = measure(() => emitter.dispatchEvent(event));
  } else {
    result = measure(() => (target[method] as Fn).call(target, type, first));
    emitter.dispatchEvent(event);
  }
  const after = has();
  const scope = has(`${type}-other`);
  const initial = [calls.length, ...calls, Number(event.target === null)];
  calls.length = 0;
  emitter.removeEventListener(type, first);
  emitter.removeEventListener(type, late);
  emitter.removeEventListener(type, second);
  const empty: Payload = { type };
  emitter.dispatchEvent(empty);
  const removed = [has(), calls.length, Number(empty.target === null)];
  emitter.addEventListener(type, first);
  emitter.addEventListener(type, first);
  emitter.addEventListener(type, second);
  emitter.dispatchEvent(event);
  emitter.dispatchEvent(event);
  return new ObservedEffect([
    before,
    after,
    scope,
    Number(result === undefined),
    ...initial,
    ...removed,
    ...calls,
  ]);
}

function pathDrawingEffect(target: Obj, missingCenter: boolean, invoke: () => unknown) {
  const path = target as unknown as import("three").Path;
  path.moveTo(-3, 5);
  path.lineTo(4, -2);
  const held = path.currentPoint;
  const first = path.curves[0];
  path.getCurveLengths(); // A new segment must extend the cached cumulative lengths.
  const result = invoke();
  const values = [Number(result === path), held.x, held.y, Number(held === path.currentPoint)];
  const curves = path.curves as Pick<import("three").EllipseCurve, "type" | "getPoint">[];
  values.push(curves.length, Number(curves[0] === first));
  const kinds = ["LineCurve", "QuadraticBezierCurve", "CubicBezierCurve", "EllipseCurve"];
  for (const curve of curves) {
    values.push(kinds.indexOf(curve.type));
    if (curve.type === "EllipseCurve") {
      const e = curve as import("three").EllipseCurve;
      values.push(
        e.aX,
        e.aY,
        e.xRadius,
        e.yRadius,
        e.aStartAngle,
        e.aEndAngle,
        Number(e.aClockwise === true),
        Number(e.aClockwise === false),
        e.aRotation,
      );
    }
    for (const t of [0, 0.375, 1]) {
      const point = curve.getPoint(t);
      values.push(point.x, point.y);
    }
  }
  const points = path.getPoints(4);
  const lengths = path.getCurveLengths();
  values.push(
    points.length,
    ...points.flatMap((point) => [point.x, point.y]),
    lengths.length,
    ...lengths,
  );
  // Compare the exact NaN positions as well as every finite value for missing relative centers.
  return new ObservedEffect(
    missingCenter ? values.flatMap((n) => (Number.isNaN(n) ? [1, 0] : [0, n])) : values,
  );
}

const CURVE_SAMPLE = /^(getPoint(At|s)?|getTangent(At)?|getSpacedPoints|getLengths)$/u;

// The bare lines and Beziers have all controls at zero. Exercise the interior separately,
// without replacing empty paths, zero divisions or any reference refusal.
function seedCurve(ns: Ns, curve: Obj) {
  if (typeof curve.add === "function") {
    const { Vector2 } = ns as typeof import("three");
    const path = curve as unknown as import("three").CurvePath;
    path.add(neu(ns, "LineCurve", new Vector2(), new Vector2(3, 4)));
    path.add(neu(ns, "LineCurve", new Vector2(3, 4), new Vector2(3, 7)));
    path.autoClose = true;
  } else if (curve.xRadius !== undefined) {
    curve.xRadius = 3;
    curve.yRadius = curve.isArcCurve ? 3 : 2;
  } else {
    for (const [i, key] of ["v0", "v1", "v2", "v3"].entries()) {
      const control = curve[key] as Obj | undefined;
      if (!control) continue;
      control.x = 2 * i - 1;
      control.y = i % 2 ? -i : i + 1;
      if (control.z !== undefined) control.z = 3 - i;
    }
  }
}

function curveSampleEffect(target: Obj, method: string, args: unknown[], measure: Measure) {
  const read = () => (target[method] as Fn).apply(target, args);
  const result = measure(read, target, "type");
  const values: number[] = [];
  const point = (value: unknown) => {
    if (value === null) {
      values.push(0);
      return;
    }
    const v = value as Obj;
    values.push(
      1,
      Number(v.isVector2 === true),
      Number(v.isVector3 === true),
      v.x as number,
      v.y as number,
    );
    values.push(Number(v.z !== undefined));
    if (v.z !== undefined) values.push(v.z as number);
  };
  if (method === "getLengths") {
    if (!Array.isArray(result)) return result;
    values.push(
      result.length,
      ...result,
      Number(result === target.cacheArcLengths),
      Number(result === read()),
    );
    const control = target.v1 as { x: number } | undefined;
    if (control) control.x += 7;
    if (typeof target.xRadius === "number") target.xRadius += 2;
    target.needsUpdate = true;
    const refreshed = read();
    if (!Array.isArray(refreshed)) return refreshed;
    values.push(
      Number(refreshed === result),
      Number(refreshed === target.cacheArcLengths),
      Number(Object.is(target.needsUpdate, false)),
      refreshed.length,
      ...refreshed,
    );
    result[0] = 99;
    values.push((read() as [number, ...number[]])[0]);
    refreshed.pop();
    const restored = read();
    if (!Array.isArray(restored)) return restored;
    values.push(Number(restored === refreshed), restored.length, ...restored);
    if (!args.length && !target.curves) {
      restored[restored.length - 1] = 73;
      values.push((target.getLength as Fn).call(target) as number);
    }
  } else if (method === "getPoints" || method === "getSpacedPoints") {
    if (!Array.isArray(result)) return result;
    values.push(result.length);
    for (const entry of result) {
      values.push(result.indexOf(entry));
      point(entry);
    }
    const again = read();
    if (!Array.isArray(again)) return again;
    values.push(Number(again === result), again.length);
    for (const entry of again) {
      values.push(result.indexOf(entry), again.indexOf(entry));
      point(entry);
    }
  } else {
    point(result);
    if (args.length > 1) {
      values.push(Number(result === args[1]));
      point(args[1]);
    } else {
      const next = read();
      values.push(Number(next === result));
      point(next);
    }
  }
  // Zero divisions and out-of-range mappings can produce NaN. Compare its exact slots.
  return new ObservedEffect(values.flatMap((n) => (Number.isNaN(n) ? [1, 0] : [0, n])));
}

// These primitives have no id. Read one member on the fresh receiver before isolating the call.
// Frustum.planes also invalidates cached JS planes, so use it only on the unconfigured default query.
const primitiveMember = new Map([
  ["Spherical", "radius"],
  ["Cylindrical", "radius"],
  ["Vector2", "x"],
  ["Vector4", "x"],
  ["Line3", "start"],
  ["Triangle", "a"],
  ["Ray", "origin"],
  ["Plane", "constant"],
]);

function layerState(target: Obj, held: Set<number>) {
  const layers = target.layerUpdates as Set<number>;
  return [Number(layers instanceof Set), Number(layers === held), layers.size, ...layers];
}

type ObservedTexture = import("three").Texture & {
  image: unknown;
  source: { data: unknown };
  userData: Record<string, unknown>;
};

function textureCopyEffect(ns: Ns, name: string, self: boolean, measure: Measure) {
  const create = (width: number) => {
    if (name === "Texture") return neu(ns, name, { width, height: 1 });
    if (name === "DataTexture") return neu(ns, name, new Uint8Array(4 * width), width, 1);
    return neu(ns, name, new Uint8Array(12 * width), width, 1, 3);
  };
  const raw = create(1);
  const peer = self ? raw : create(2);
  const target = raw as unknown as ObservedTexture;
  const source = peer as unknown as ObservedTexture;
  const { source: old, image, offset, repeat, matrix } = target;
  const incoming = source.source;
  const incomingImage = source.image;
  const held = name === "DataArrayTexture" ? (raw.layerUpdates as Set<number>) : null;
  const other = name === "DataArrayTexture" ? (peer.layerUpdates as Set<number>) : null;
  held?.add(2);
  other?.add(1).add(0);
  if (other) peer.wrapR = 1002;
  target.needsUpdate = true;
  offset.set(-1, -2);
  repeat.set(3, 4);
  matrix.set(1, 2, 3, 4, 5, 6, 7, 8, 9);
  const prior = target.clone() as ObservedTexture;
  source.premultiplyAlpha = true;
  source.offset.set(0.25, 0.75);
  source.repeat.set(5, 6);
  source.matrix.set(9, 8, 7, 6, 5, 4, 3, 2, 1);
  source.needsUpdate = true;
  source.needsUpdate = true;
  source.needsUpdate = true;
  let receiverEvents = 0;
  let peerEvents = 0;
  target.addEventListener("dispose", () => {
    receiverEvents++;
  });
  source.addEventListener("dispose", () => {
    peerEvents++;
  });
  const versions = () => [
    target.version,
    source.version,
    prior.version,
    old.version,
    incoming.version,
  ];
  const values = versions();
  const result = measure(() => target.copy(source), raw, "version");
  values.push(
    Number(result === target),
    Number(target.source === source.source),
    Number(target.source === incoming),
    Number(source.source === incoming),
    Number(target.premultiplyAlpha === true),
    Number(source.premultiplyAlpha === true),
    Number(prior.premultiplyAlpha === false),
    Number(prior.source === old),
    Number(old.data === image),
    Number(prior.image === image),
    Number(target.image === incomingImage),
    Number(source.image === incomingImage),
    Number(incoming.data === incomingImage),
    Number(target.offset === offset),
    Number(target.repeat === repeat),
    Number(target.matrix === matrix),
    Number(target.offset === source.offset),
    Number(target.repeat === source.repeat),
    Number(target.matrix === source.matrix),
    offset.x,
    offset.y,
    repeat.x,
    repeat.y,
    ...matrix.elements,
    prior.offset.x,
    prior.repeat.y,
    ...prior.matrix.elements,
    ...versions(),
    receiverEvents,
    peerEvents,
  );
  if (held && other) {
    values.push(
      Number(raw.wrapR === peer.wrapR),
      Number(peer.wrapR === 1002),
      Number(held !== other),
      ...layerState(raw, held),
      ...layerState(peer, other),
    );
    held.add(7);
    values.push(...layerState(raw, held), ...layerState(peer, other));
  }
  source.premultiplyAlpha = false;
  values.push(Number(target.premultiplyAlpha === true), Number(source.premultiplyAlpha === false));
  source.offset.x = -4;
  source.repeat.y = 7;
  source.matrix.identity();
  target.needsUpdate = true;
  values.push(offset.x, repeat.y, ...matrix.elements, ...versions());
  target.dispose();
  values.push(receiverEvents, peerEvents);
  if (!self) source.dispose();
  return new ObservedEffect([...values, receiverEvents, peerEvents]);
}

const layeredFields = [
  "depthBuffer",
  "stencilBuffer",
  "resolveColorBuffer",
  "resolveDepthBuffer",
  "resolveStencilBuffer",
  "storeMultisampledColorBuffer",
  "storeMultisampledDepthBuffer",
  "storeMultisampledStencilBuffer",
  "multiview",
  "useArrayDepthTexture",
  "samples",
];

type ObservedLayer = Omit<import("three").RenderTarget, "texture" | "textures"> & {
  depth: number;
  samples: number;
  scissorTest: boolean;
  viewport: import("three").Vector4;
  scissor: import("three").Vector4;
  texture: ObservedTexture;
  textures: ObservedTexture[];
  clone(): ObservedLayer;
};

function layeredCloneEffect(target: Obj, cube: boolean, clone: () => unknown) {
  type Target = ObservedLayer;
  const src = target as unknown as Target;
  src.setSize(4, cube ? 4 : 3, cube ? 1 : 2);
  src.scissor.set(1, 2, 3, 4);
  src.viewport.set(5, 6, 7, 8);
  src.scissorTest = true;
  src.texture.magFilter = 1003;
  for (const field of layeredFields) target[field] = field === "samples" ? 4 : !target[field];
  const pixels = src.texture.image as Record<number, object>;
  const sourceVersion = src.texture.source.version;
  const copy = clone() as Target;
  const first = copy.texture;
  const copied = first.image as Record<number, object>;
  const image = (cube ? copied[0] : copied) as { width: number; height: number; depth: number };
  const values = [
    Number(copy !== src),
    Number(copy.constructor === src.constructor),
    copy.width,
    copy.height,
    copy.depth,
    Number(copy.scissorTest),
    Number(copy.viewport !== src.viewport),
    Number(copy.scissor !== src.scissor),
    ...copy.viewport.toArray(),
    ...copy.scissor.toArray(),
    ...layeredFields.map((key) => Number(Reflect.get(copy, key) === target[key])),
    Number(copy.textures !== src.textures),
    Number(copy.textures[0] === first),
    Number(first !== src.texture),
    Number(first.constructor === src.texture.constructor),
    Number(first.source !== src.texture.source),
    Number(first.source.data === copied),
    Number(copied !== pixels),
    Number(Array.isArray(copied)),
    Number(!cube || (copied[0] === pixels[0] && copied[5] === pixels[5])),
    image.width,
    image.height,
    image.depth,
    first.magFilter,
    first.version,
    first.source.version,
    src.texture.source.version - sourceVersion,
    Number(Reflect.get(first, "renderTarget") === copy),
    Number(Reflect.get(first, "isRenderTargetTexture") === true),
    Number(Reflect.get(first.clone(), "renderTarget") === copy),
  ];
  copy.viewport.x = -1;
  copy.scissor.y = -2;
  first.magFilter = 1006;
  copy.samples = 2;
  return new ObservedEffect([
    ...values,
    src.viewport.x,
    src.scissor.y,
    src.texture.magFilter,
    src.samples,
    copy.samples,
  ]);
}

function methodCase(
  className: string,
  method: string,
  list: IArgumentList,
  sample: Obj,
  rotated = false,
  seedView = false,
  populated = false,
): ICase {
  const object3D = sample.isObject3D === true;
  const identity =
    className === "Frustum" && method === "containsPoint"
      ? "planes"
      : primitiveMember.get(className);
  const geometry =
    sample.isBufferGeometry === true &&
    /^(computeBoundingBox|computeBoundingSphere|computeVertexNormals|normalizeNormals)$/u.test(
      method,
    );
  return {
    id: `${className}.${method}(${rotated ? "rotated " : ""}${list.label})${seedView ? " [existing view]" : ""}${populated ? (className === "Data3DTexture" ? " [sized null]" : " [populated]") : ""}`,
    owner: className,
    run: (ns, measure) => {
      const target =
        populated && className === "Data3DTexture"
          ? neu(ns, className, null, 3, 2, 4)
          : populated && className === "SplineCurve"
            ? neu(ns, className, [
                neu(ns, "Vector2"),
                neu(ns, "Vector2", 2, 3),
                neu(ns, "Vector2", 4, 1),
              ])
            : receiver(ns, className);
      const fn = target[method];
      if (typeof fn !== "function")
        throw new Error(`TN_SWEEP_MISSING: ${className}.${method} is not a function`);
      if (method === "updateMatrixWorld" || (method === "updateMatrix" && object3D))
        (target.position as Obj).x = 3;
      if (method === "updateMatrix" && object3D) target.matrixWorldNeedsUpdate = false;
      if (method.startsWith("setRotationFrom")) (target.rotation as Obj).x = 0.7;
      if (method === "clearGroups") (target.addGroup as Fn).call(target, 1, 2, 3);
      const args = list.make(ns);
      if (className === "BatchedMesh" && (method === "addInstance" || method === "optimize")) {
        const batch = target as unknown as import("three").BatchedMesh;
        const result = measure(() => Reflect.apply(fn, target, args), target, "type");
        if (method === "optimize")
          return new ObservedEffect([Number(result === target), batch.instanceCount]);
        if (typeof result !== "number") throw Error("missing batch instance id");
        return new ObservedEffect([
          result,
          batch.instanceCount,
          Number(batch.maxInstanceCount === undefined),
          Number(batch.getVisibleAt(result)),
          batch.getGeometryIdAt(result),
        ]);
      }
      if (className === "SphericalHarmonics3" && (method === "scale" || method === "toArray")) {
        const sh = target as unknown as Harmonics;
        sh.coefficients.forEach((v, i) => v.set(i + 1, -2 * i, i + 3));
        const retained = heldSH(sh);
        const result = measure(() => Reflect.apply(fn, target, args), target, "coefficients");
        const values = [...retained(sh), Number(result === sh)];
        if (method === "toArray" && args.length) {
          const sink = args[0] as number[];
          values.push(Number(result === sink), sink.length, ...sink, ...(result as number[]));
        }
        return new ObservedEffect(values);
      }
      if (
        method === "clone" &&
        (className === "CubeRenderTarget" || className === "RenderTarget3D")
      )
        return layeredCloneEffect(target, className === "CubeRenderTarget", () =>
          measure(() => Reflect.apply(fn, target, args), target, "width"),
        );
      if (className === "LightProbe" && method === "clone") {
        const light = target as unknown as import("three").LightProbe;
        const copy = measure(() => Reflect.apply(fn, target, args), target) as typeof light;
        return new ObservedEffect([
          Number(copy !== light),
          Number(copy.constructor === light.constructor),
          Number(copy.sh !== light.sh),
          Number(copy.color !== light.color),
          copy.intensity,
          copy.color.r,
          copy.color.g,
          copy.color.b,
          ...shValues(copy.sh),
        ]);
      }
      if (className === "SphericalHarmonics3" && method === "fromArray") {
        const sh = target as unknown as Harmonics;
        const held = sh.coefficients;
        const answer = measure(
          () => Reflect.apply(fn, target, args),
          target,
          "isSphericalHarmonics3",
        );
        const snapshot = (value: Harmonics) =>
          [...value.coefficients.flatMap((v) => [v.x, v.y, v.z]), ...value.toArray()].flatMap(
            (v) => [Number(v === undefined), v === undefined ? 0 : v],
          );
        const copy = sh.clone();
        const values = [
          Number(answer === sh),
          Number(held === sh.coefficients),
          Number(copy.equals(sh)),
          ...snapshot(sh),
          ...snapshot(copy),
        ];
        held[8]?.set(11, 13, 17);
        return new ObservedEffect([...values, ...snapshot(sh), ...snapshot(copy)]);
      }
      if (className === "LightShadow" && method === "getViewport") {
        const shadow = target as unknown as import("three").LightShadow;
        const initial = shadow.getViewport(0);
        if (!initial) throw Error("Missing first viewport");
        const result = measure(() => (fn as Fn).apply(target, args), target, "bias");
        const values = [
          Number(result === undefined),
          Number(result === initial),
          initial.x,
          initial.y,
          initial.z,
          initial.w,
        ];
        initial.set(9, 7, 5, 3);
        const repeated = (fn as Fn).apply(target, args);
        const held = shadow.getViewport(0);
        if (!held) throw Error("Lost first viewport");
        return new ObservedEffect([
          ...values,
          Number(repeated === result),
          Number(repeated === undefined),
          Number(held === initial),
          held.x,
          held.y,
          held.z,
          held.w,
          shadow.getViewportCount(),
        ]);
      }
      if (className === "LightShadow" && method === "dispose") {
        const RenderTarget = ns.RenderTarget as new (
          width: number,
          height: number,
        ) => import("three").RenderTarget;
        const first = new RenderTarget(2, 3);
        const old = new RenderTarget(3, 4);
        const next = new RenderTarget(5, 6);
        const events: number[] = [];
        target.map = first;
        target.mapPass = old;
        first.addEventListener("dispose", () => {
          events.push(1);
          target.map = null;
          target.mapPass = next;
        });
        old.addEventListener("dispose", () => events.push(2));
        next.addEventListener("dispose", () => events.push(3));
        for (const rt of [first, old, next])
          rt.texture.addEventListener("dispose", () => events.push(4));
        const dispose = () => (fn as Fn).call(target);
        const answer = measure(dispose, target, "bias");
        const count = events.length;
        const repeated = dispose();
        const failed = new RenderTarget(2, 2);
        const follow = new RenderTarget(3, 3);
        const failure: number[] = [];
        const marker = new Error("shadow target listener failed");
        const nested = new RenderTarget(1, 1);
        const inner = new Error("nested listener failed");
        nested.addEventListener("dispose", () => {
          throw inner;
        });
        failed.addEventListener("dispose", () => {
          failure.push(1);
          try {
            nested.dispose();
          } catch (error) {
            failure.push(Number(error === inner));
          }
          throw marker;
        });
        follow.addEventListener("dispose", () => failure.push(2));
        failed.texture.addEventListener("dispose", () => failure.push(3));
        follow.texture.addEventListener("dispose", () => failure.push(4));
        // A failing map listener must also stop the subsequent mapPass disposal.
        const retained = [Number(target.map === null), Number(target.mapPass === next)];
        target.map = failed;
        target.mapPass = follow;
        let threw = false;
        try {
          dispose();
        } catch (error) {
          threw = error === marker && String(error).includes(marker.message);
        }
        return new ObservedEffect([
          Number(answer === undefined),
          Number(repeated === undefined),
          ...retained,
          Number(threw),
          Number(target.map === failed && target.mapPass === follow),
          failure.length,
          ...failure,
          count,
          events.length,
          ...events,
        ]);
      }
      if (className === "LightShadow" && /^(getFrustum|getFrameExtents|getCamera)$/u.test(method)) {
        const query = () => (fn as Fn).apply(target, args);
        const result = measure(query, target, "bias");
        if (method === "getCamera") {
          const camera = neu(ns, "PerspectiveCamera");
          target.camera = camera;
          return new ObservedEffect([Number(result === undefined), Number(query() === camera)]);
        }
        if (method === "getFrameExtents") {
          const size = result as import("three").Vector2;
          const values = [size.x, size.y];
          size.set(5, 7);
          const held = query() as typeof size;
          return new ObservedEffect([...values, Number(size === held), held.x, held.y]);
        }
        const frustum = result as import("three").Frustum;
        const { Matrix4, Vector3 } = ns as typeof import("three");
        const point = new Vector3(2, 0, 0);
        const before = frustum.containsPoint(point);
        frustum.setFromProjectionMatrix(new Matrix4());
        const held = query() as typeof frustum;
        return new ObservedEffect([
          Number(frustum === held),
          Number(before),
          Number(held.containsPoint(point)),
          Number(held.containsPoint(new Vector3())),
        ]);
      }
      if (
        className === "Raycaster" &&
        (method === "intersectObject" || method === "intersectObjects")
      )
        return rayHits(ns, target, args, list.label, () =>
          measure(() => (fn as Fn).apply(target, args), target, "near"),
        );
      if (method === "addEventListener" || method === "removeEventListener")
        return eventEffect(target, String(args[0]), method, measure);
      const invoke = () =>
        measure(
          () => (fn as Fn).apply(target, args),
          identity !== undefined ||
            object3D ||
            sample.isBufferGeometry ||
            (sample.isMaterial && method === "dispose")
            ? target
            : undefined,
          identity,
        );
      if (className === "Box3" && (method === "setFromObject" || method === "expandByObject"))
        return objectBoundsEffect(ns, target, args, list.label, () =>
          measure(() => (fn as Fn).apply(target, args), target, "min"),
        );
      if (
        (className === "Path" || className === "Shape") &&
        /^(moveTo|lineTo|quadraticCurveTo|bezierCurveTo|arc|absarc|ellipse|absellipse)$/u.test(
          method,
        )
      )
        return pathDrawingEffect(
          target,
          (method === "arc" || method === "ellipse") &&
            (args[0] === undefined || args[1] === undefined),
          () => measure(() => (fn as Fn).apply(target, args), target, "type"),
        );
      if (
        (sample.isBufferGeometry || sample.isBufferAttribute) &&
        (method === "copy" || method === "clone")
      )
        return bufferCopyEffect(
          ns,
          sample.isBufferGeometry === true,
          target,
          method === "copy" ? (args[0] as Obj) : target,
          () =>
            measure(
              () => (fn as Fn).apply(target, args),
              target,
              sample.isBufferGeometry ? "id" : "version",
            ),
        );
      if (sample.isBufferGeometry && /^(getAttribute|setAttribute|deleteAttribute)$/u.test(method))
        return attributeSlotEffect(ns, target, method, args, invoke);
      if (sample.isBufferGeometry && method === "toNonIndexed")
        return expandGeometry(ns, target, list.label, invoke);
      if (sample.isBufferGeometry && method === "setDrawRange") {
        const geometry = target as unknown as import("three").BufferGeometry;
        const held = geometry.drawRange;
        const answer = invoke();
        if (answer !== undefined) return answer;
        const range = geometry.drawRange;
        return new ObservedEffect([
          range.start,
          range.count,
          Number(held === range),
          held.start,
          held.count,
        ]);
      }
      if (sample.isBufferGeometry && method === "setIndex") {
        const buffer = target as unknown as import("three").BufferGeometry;
        const input = args[0] as import("three").BufferAttribute | number[] | null;
        // A bare geometry already has a null index. Prove the call replaced a real one.
        buffer.setIndex([2, 0, 1]);
        const prior = buffer.getIndex();
        const detached = prior?.array;
        const held = Array.isArray(input) ? input : input?.array;
        if (input && !Array.isArray(input) && input.itemSize === 3)
          for (let i = 0; i < input.array.length; i++) input.array[i] = i + 11;
        const result = invoke();
        const supplied = held ? Array.from(held) : [];
        const index = buffer.index;
        const values = [
          Number(result === target),
          Number(prior !== null),
          Number(prior?.array === detached),
          ...(detached ?? []),
          Number(index !== prior),
          Number(index === input),
          Number(buffer.getIndex() === index),
          Number(buffer.index === index),
          Number(index === null),
          supplied.length,
          ...supplied,
        ];
        if (index !== null) {
          const array = index.array;
          values.push(
            Number(index.isBufferAttribute === true),
            Number(index.constructor === ns.Uint16BufferAttribute),
            Number(index.constructor === ns.Uint32BufferAttribute),
            Number(array instanceof Uint16Array),
            Number(array instanceof Uint32Array),
            Number(array instanceof Float32Array),
            Number(array === held),
            Number(array === index.array),
            index.itemSize,
            index.count,
            index.version,
            Number(index.normalized),
            array.length,
            ...array,
          );
          if (Array.isArray(input)) {
            const clone = index.clone();
            const ctor = clone.constructor;
            values.push(
              Number(ctor === index.constructor),
              Number(clone.array !== array),
              ...clone.array,
            );
            buffer.setIndex(clone);
            values.push(Number(buffer.getIndex() === clone), Number(clone.constructor === ctor));
          }
        }
        return new ObservedEffect(values);
      }
      if (sample.isBufferGeometry && method === "setIndirect") {
        // Seed both fields so a missed clear or an omitted offset kept from an earlier call fails.
        const buffer = target as unknown as import("three").BufferGeometry;
        const prior = receiver(ns, "BufferAttribute") as unknown as import("three").BufferAttribute;
        buffer.indirect = prior;
        buffer.indirectOffset = 60;
        const input = args[0] as import("three").BufferAttribute | null;
        const record = input ?? prior;
        const held = record.array;
        for (let i = 0; i < held.length; i++) held[i] = i + 11;
        const version = record.version;
        const result = invoke();
        const contents = Array.from(held);
        const field = buffer.indirect;
        const offsets = buffer.indirectOffset;
        return new ObservedEffect([
          Number(result === target),
          Number(field === input),
          Number(buffer.getIndirect() === input),
          Number(buffer.indirect === input),
          Number(Array.isArray(offsets)),
          Number(offsets === args[1]),
          ...(Array.isArray(offsets) ? [offsets.length, ...offsets] : [offsets]),
          Number(record.array === held),
          record.version - version,
          contents.length,
          ...contents,
        ]);
      }
      if (mathResult(className, method)) return mathEffect(target, method, args, populated, invoke);
      if (vectorMutation(className, method)) {
        const axes = "xyzw".slice(0, Number(className.at(-1))).split("");
        if (populated) {
          for (const [i, key] of axes.entries()) target[key] = [-3.25, 0.75, 4.5, -1.5][i];
          if (args[1] && typeof args[1] === "object") {
            for (const [i, key] of axes.entries()) (args[0] as Obj)[key] = [-2, -1, -3, -4][i];
          }
          if (method === "reflect" || method === "projectOnPlane")
            Object.assign(args[0] as Obj, { x: 0.6, y: 0.8, z: 0 });
        }
        const result = invoke();
        // Reading the receiver alone misses methods which also overwrite a caller's argument.
        const objects = [
          target,
          ...args.filter((arg): arg is Obj => !!arg && typeof arg === "object"),
        ];
        return new ObservedEffect([
          Number(result === target),
          ...objects.flatMap((o) => axes.map((key) => o[key] as number)),
        ]);
      }
      if (typeof sample.getLengths === "function" && CURVE_SAMPLE.test(method)) {
        if (populated) seedCurve(ns, target);
        return curveSampleEffect(target, method, args, measure);
      }
      const path = typeof sample.getCurveLengths === "function";
      if (method === "updateArcLengths" || (path && method === "getLength")) {
        // Read the cache directly. Calling getLengths after the operation would repair a no-op.
        if (!path) {
          (target.getLengths as Fn).call(target);
          if (sample.v2) (target.v2 as Obj).x = 4;
          else if (sample.xRadius !== undefined) target.xRadius = 3;
          else {
            const point = (target.points as Obj[])[1];
            if (!point) throw new Error("Missing curve control point");
            point.x = 5;
          }
        }
        if (path && populated) {
          const segment = neu(ns, "LineCurve", neu(ns, "Vector2"), neu(ns, "Vector2", 3, 4));
          (target.add as Fn).call(target, segment);
          if (method === "updateArcLengths") {
            (target.getCurveLengths as Fn).call(target);
            (segment.v2 as Obj).x = 6;
            (segment.updateArcLengths as Fn).call(segment);
          }
        }
        const result = invoke();
        if (
          path && populated && method === "getLength"
            ? typeof result !== "number"
            : result !== undefined
        )
          return result;
        const cache = (path ? target.cacheLengths : target.cacheArcLengths) as number[] | null;
        return new ObservedEffect([
          ...(typeof result === "number" ? [result] : []),
          Number(target.needsUpdate === true),
          Number(target.needsUpdate === false),
          cache?.length ?? -1,
          ...(cache ?? []),
        ]);
      }
      if (
        spotLights.has(className) &&
        (method === "clone" ||
          (method === "copy" && /^(?:(?:IES)?SpotLight|ProjectorLight)(,|$)/u.test(list.label)))
      ) {
        const { Texture, SpotLight } = ns as typeof import("three");
        type Spot = import("three").SpotLight & { iesMap?: import("three").Texture | null };
        const light = target as unknown as Spot;
        const source = method === "clone" ? light : (args[0] as Spot);
        type Animated = import("three").Object3D & { animations: import("three").AnimationClip[] };
        const map = new Texture();
        const profile = new Texture();
        const existingTarget = light.target;
        const existingShadow = light.shadow;
        if (method === "copy") {
          light.map = profile;
          if (className === "IESSpotLight") light.iesMap = map;
        }
        if (className === "ProjectorLight") Reflect.set(light, "aspect", 0.5);
        if (
          method === "clone"
            ? className === "ProjectorLight"
            : list.label.startsWith("ProjectorLight")
        )
          Reflect.set(source, "aspect", 1.75);
        source.map = map;
        if ("iesMap" in source) source.iesMap = profile;
        source.color.setRGB(0.1, 0.35, 0.7);
        source.intensity = 2.75;
        source.distance = 17;
        source.angle = 0.63;
        source.penumbra = 0.31;
        source.decay = 1.25;
        source.target.position.set(-2, 3, 5);
        source.shadow.bias = 0.125;
        let result = light;
        const { Object3D, AnimationClip } = ns as typeof import("three");
        const clip = new AnimationClip("spin", 1, []);
        for (const [i, root] of [source.target, source.shadow.camera].entries()) {
          const child = new Object3D() as Animated;
          child.position.z = 21 + i;
          child.userData = { nested: { tag: 31 + i } };
          root.userData = { nested: { tag: 41 + i } };
          child.animations = [clip];
          root.add(child);
        }

        const perform = () => {
          result = invoke() as Spot;
          return result;
        };
        const graph =
          method === "clone"
            ? graphCloneEffect(ns, target, perform)
            : objectCopyEffect(ns, target, args, perform);
        const values = [
          ...graph.values,
          Number(result instanceof SpotLight && result.constructor === ns[className]),
          Number(result.type === "SpotLight"),
          Number(result instanceof (ns[className] as Ctor)),
          Number("aspect" in result),
          Number(Reflect.get(result, "aspect") === 1.75),
          Number(Reflect.get(result, "aspect") === undefined),
          Number(result.map === map),
          Number("iesMap" in result),
          Number(result.iesMap === profile),
          Number(result.iesMap === undefined),
          Number(result.color !== source.color),
          result.color.r,
          result.color.g,
          result.color.b,
          result.intensity,
          result.power,
          result.distance,
          result.angle,
          result.penumbra,
          result.decay,
          Number(result.target !== source.target),
          Number(result.target !== existingTarget),
          result.target.position.x,
          result.target.position.y,
          result.target.position.z,
          Number(result.shadow !== source.shadow),
          Number(result.shadow !== existingShadow),
          Number(result.shadow.camera !== source.shadow.camera),
          result.shadow.bias,
        ];
        for (const [original, copied] of [
          [source.target, result.target],
          [source.shadow.camera, result.shadow.camera],
        ] as const) {
          const child = copied.children[0] as Animated | undefined;
          const before = original.children[0] as Animated | undefined;
          values.push(
            copied.children.length,
            Number(child !== before && child?.parent === copied),
            child?.position.z ?? -1,
            Number(copied.userData.nested !== original.userData.nested),
            copied.userData.nested?.tag ?? -1,
            Number(child?.userData.nested !== before?.userData.nested),
            child?.userData.nested?.tag ?? -1,
            Number(child?.animations !== before?.animations && child?.animations[0] === clip),
          );
          if (child?.userData.nested) child.userData.nested.tag = -7;
          if (copied.userData.nested) copied.userData.nested.tag = -9;
          values.push(before?.userData.nested?.tag ?? -1, original.userData.nested?.tag ?? -1);
        }
        result.target.position.x = 19;
        result.shadow.bias = -2;
        result.color.g = 0.75;
        result.map = null;
        if ("iesMap" in result) result.iesMap = null;
        return new ObservedEffect([
          ...values,
          source.target.position.x,
          source.shadow.bias,
          existingTarget.position.x,
          existingShadow.bias,
          source.color.g,
          Number(result.map === null),
          Number(source.map === map),
          Number(result.iesMap === null),
          Number(source.iesMap === profile),
        ]);
      }
      if (
        className === "RectAreaLight" &&
        (method === "clone" || (method === "copy" && list.label.startsWith("RectAreaLight")))
      ) {
        type Area = import("three").RectAreaLight;
        const light = target as unknown as Area;
        const source = method === "clone" ? light : (args[0] as Area);
        const held = light.color;
        source.color.setRGB(0.125, 0.25, 0.5);
        source.intensity = 3;
        source.width = 4.5;
        source.height = 7;
        let result = light;
        const perform = () => {
          result = invoke() as Area;
          return result;
        };
        const graph =
          method === "clone"
            ? graphCloneEffect(ns, target, perform)
            : objectCopyEffect(ns, target, args, perform);
        const values = [
          ...graph.values,
          Number(result.color === held),
          Number(result.color !== source.color),
          result.color.r,
          result.color.g,
          result.color.b,
          result.width,
          result.height,
          result.intensity,
          result.power,
        ];
        result.color.r = 0.75;
        result.width = 2;
        return new ObservedEffect([
          ...values,
          source.color.r,
          source.width,
          source.power,
          result.power,
        ]);
      }
      if (
        method === "clone" &&
        /^(Object3D|Group|BundleGroup|ClippingGroup|Bone)$/u.test(className)
      )
        return graphCloneEffect(ns, target, invoke);
      if (object3D && method === "getObjectByName")
        return lookupEffect(ns, target, list.label, args, invoke, true);
      if (method === "copy" && /^(Object3D|Group|BundleGroup|ClippingGroup|Bone)$/u.test(className))
        return objectCopyEffect(ns, target, args, invoke);
      if (
        method === "copy" &&
        /^(Mesh|Line|LineLoop|LineSegments|Points|QuadMesh|Sprite)$/u.test(className)
      )
        return renderableCopyEffect(ns, className, target, list.label, args, invoke);
      if (object3D && method === "getObjectById")
        // The fixture reads id before measurement. Probe a fresh property on the same receiver.
        return lookupEffect(ns, target, list.label, args, () =>
          measure(() => (fn as Fn).apply(target, args), target, "uuid"),
        );
      if (
        className === "LOD" &&
        (method === "update" ||
          method === "getTransitionProgress" ||
          method === "clone" ||
          (method === "copy" && (args[0] as Obj)?.isLOD === true))
      )
        return transitionEffect(ns, target, method, args, invoke);
      if (className === "LOD" && method === "addLevel")
        return levelEffect(ns, target, args, invoke, "");
      if (object3D && /^(add|remove|clear|removeFromParent|attach)$/u.test(method))
        return hierarchyEffect(ns, method, target, args, invoke);
      const worldQuery = /^getWorld(Position|Quaternion|Scale|Direction)$/u.test(method);
      if (
        object3D &&
        (worldQuery ||
          /^(rotate(OnAxis|OnWorldAxis|[XYZ])|translate(OnAxis|[XYZ])|localToWorld|worldToLocal|applyQuaternion)$/u.test(
            method,
          ))
      ) {
        const node = target as unknown as import("three").Object3D;
        const { Object3D } = ns as typeof import("three");
        const parent = new Object3D();
        parent.position.set(4, -2, 1);
        parent.add(node);
        node.position.set(3, -4, 5);
        node.rotation.set(0.3, -0.4, 0.5);
        node.scale.set(2, 1, 0.5);
        if (rotated)
          args[0] =
            method === "applyQuaternion"
              ? neu(ns, "Quaternion", 0, 0, 0.6, 0.8)
              : neu(ns, "Vector3", 0.6, 0.8, 0);
        if (worldQuery) {
          parent.quaternion.set(0, 0.6, 0, 0.8);
          parent.scale.set(3, 3, 3);
          if (method === "getWorldQuaternion")
            (args[0] as import("three").Quaternion).set(13, -17, 19, 23);
          else (args[0] as import("three").Vector3).set(13, -17, 19);
        }
        const converts = worldQuery || method === "localToWorld" || method === "worldToLocal";
        const result = invoke();
        const { position, rotation, quaternion, scale } = node;
        const argument = args[0] as import("three").Vector3;
        return new ObservedEffect([
          Number(result === (converts ? argument : node)),
          position.x,
          position.y,
          position.z,
          rotation.x,
          rotation.y,
          rotation.z,
          quaternion.x,
          quaternion.y,
          quaternion.z,
          quaternion.w,
          scale.x,
          scale.y,
          scale.z,
          ...Array.from(node.matrix.elements),
          ...Array.from(node.matrixWorld.elements),
          Number(node.matrixWorldNeedsUpdate),
          Number(parent.matrixWorldNeedsUpdate),
          ...Array.from(parent.matrixWorld.elements),
          ...(sample.isCamera
            ? Array.from((node as import("three").Camera).matrixWorldInverse.elements)
            : []),
          ...(typeof argument === "object" ? [argument.x, argument.y, argument.z] : []),
          ...(method === "applyQuaternion" || method === "getWorldQuaternion"
            ? [(args[0] as import("three").Quaternion).w]
            : []),
          ...(worldQuery ? [Number(node.parent === parent), ...parent.matrix.elements] : []),
        ]);
      }
      if (rotated) {
        if (method === "setRotationFromAxisAngle") args[0] = neu(ns, "Vector3", 0, 0, 1);
        else if (method === "setRotationFromQuaternion")
          args[0] = neu(ns, "Quaternion", 0, 0, 0.6, 0.8);
        else if (method === "setRotationFromMatrix")
          (args[0] as { makeRotationZ(angle: number): void }).makeRotationZ(0.6);
        else {
          (target.position as Obj).x = 2;
          (args[0] as { set(...values: number[]): void }).set(
            0,
            -3,
            0,
            1,
            2,
            0,
            0,
            2,
            0,
            0,
            4,
            3,
            0,
            0,
            0,
            1,
          );
        }
      } else if (method === "applyMatrix4" && object3D)
        (args[0] as { makeTranslation(x: number, y: number, z: number): unknown }).makeTranslation(
          1,
          2,
          3,
        );
      if (className === "LineBasicNodeMaterial" && method === "setValues") {
        const before = lineNodeState(ns, target);
        const result = measure(() => (fn as Fn).apply(target, args), target, "version");
        return new ObservedEffect([
          ...before,
          Number(result === undefined),
          ...lineNodeState(ns, target),
        ]);
      }
      if (litNodeClasses.has(className) && method === "setValues") {
        const before = litState(ns, className, target);
        const result = measure(() => (fn as Fn).apply(target, args), target, "version");
        return new ObservedEffect([
          ...before,
          Number(result === undefined),
          ...litState(ns, className, target),
        ]);
      }
      if (sample.isMaterial && (method === "copy" || method === "clone"))
        return materialCopyEffect(
          ns,
          sample,
          target,
          method === "copy" ? (args[0] as Obj) : target,
          () => measure(() => (fn as Fn).apply(target, args), target, "version"),
        );
      if (
        className === "DataArrayTexture" &&
        (method === "addLayerUpdate" || method === "clearLayerUpdates")
      ) {
        const held = target.layerUpdates as Set<number>;
        const version = Number(target.version);
        const source = target.source as Obj;
        const before = Number(source.version);
        held.add(3).add(0);
        held.delete(3);
        const result = measure(() => Reflect.apply(fn, target, args), target, "version");
        const values = [Number(result === undefined), ...layerState(target, held)];
        // Adding the same index twice must not move it past a subsequent insertion.
        held.add(7);
        const repeat = Reflect.apply(fn, target, args);
        values.push(Number(repeat === undefined), ...layerState(target, held));
        held.clear();
        const empty = Reflect.apply(fn, target, args);
        return new ObservedEffect([
          ...values,
          Number(empty === undefined),
          ...layerState(target, held),
          Number(target.version) - version,
          Number(source.version) - before,
        ]);
      }
      if (sample.isTexture && method === "copy") {
        const source = args[0] as Obj;
        const incoming = source.source as Obj;
        const previous = target.source as Obj;
        const offset = target.offset as Obj;
        source.name = "source";
        (source.offset as Obj).x = 0.625;
        const prior = [Number(incoming.version), Number(target.version)];
        const result = measure(() => Reflect.apply(fn, target, args), target, "version") as Obj;
        const adopted = target.source as Obj;
        const values = [
          ...prior,
          Number(result === target),
          Number(result.name === source.name),
          Number(target.source === incoming),
          Number(adopted === previous),
          Number(source.source === incoming),
          Number(target.offset === offset),
          Number(target.offset === source.offset),
          Number(offset.x),
          Number(target.version),
          Number(incoming.version),
          Number(adopted.version),
          Number(target.type === source.type),
          Number(target.format === source.format),
          Number(target.flipY === source.flipY),
        ];
        if ("wrapR" in sample) values.push(Number(target.wrapR === source.wrapR));
        if ("compareFunction" in sample)
          values.push(Number(target.compareFunction === source.compareFunction));
        return new ObservedEffect(values);
      }
      if (sample.isTexture && method === "clone") {
        target.name = "storage source";
        target.needsUpdate = true;
        target.needsUpdate = true;
        (target.offset as Obj).x = 0.25;
        const source = target.source as Obj;
        if (className === "DepthTexture") {
          source.dataReady = false;
          target.compareFunction = 518;
        }
        const layers =
          className === "DataArrayTexture" ? (target.layerUpdates as Set<number>) : null;
        layers?.add(2).add(0);
        if (className === "DataArrayTexture") target.wrapR = 1002; // MirroredRepeatWrapping
        const before = source.version as number;
        const copy = measure(() => (fn as Fn).apply(target, args), target, "version") as Obj;
        const layerValues: number[] = [];
        if (layers) {
          const fresh = copy.layerUpdates as Set<number>;
          layerValues.push(Number(fresh !== layers), ...layerState(copy, fresh));
          fresh.add(1);
          layerValues.push(...layerState(target, layers), ...layerState(copy, fresh));
        }
        const comparison = [];
        if (className === "DepthTexture") {
          comparison.push(Number(copy.compareFunction === 518));
          target.compareFunction = null;
          comparison.push(
            Number(target.compareFunction === null),
            Number(copy.compareFunction === 518),
          );
        }
        const offset = copy.offset as { x: number };
        const x = offset.x;
        offset.x = 0.75;
        return new ObservedEffect([
          Number(copy !== target),
          Number(Object.getPrototypeOf(copy) === Object.getPrototypeOf(target)),
          ...(className === "Data3DTexture"
            ? [
                (copy.image as Obj).width as number,
                (copy.image as Obj).height as number,
                (copy.image as Obj).depth as number,
              ]
            : []),
          ...comparison,
          ...layerValues,
          Number(copy.isStorageTexture === true),
          Number(copy.name === target.name),
          target.version as number,
          copy.version as number,
          Number(copy.source != null && copy.source === target.source),
          Number(source === target.source),
          (source.version as number) - before,
          (copy.source as Obj).version as number,
          Number(source.dataReady === false),
          Number((copy.source as Obj).dataReady === true),
          Number(copy.offset !== target.offset),
          x,
          offset.x,
          (target.offset as Obj).x as number,
          copy.magFilter as number,
          copy.minFilter as number,
          className === "Storage3DTexture" ||
          className === "Data3DTexture" ||
          className === "DataArrayTexture"
            ? (copy.wrapR as number)
            : Number(copy.wrapR === undefined),
        ]);
      }
      if (
        sample.isBufferAttribute &&
        /^(copyArray|copyAt|getComponent|set|set(Component|[XYZW]|XY|XYZ|XYZW))$/u.test(method)
      ) {
        const attribute = target as unknown as import("three").BufferAttribute;
        const array = attribute.array;
        for (let i = 0; i < array.length; i++) array[i] = i + 7;
        const bulk =
          method === "copyArray" || method === "set" ? (args[0] as ArrayLike<number>) : undefined;
        const source =
          method === "copyAt" ? (args[1] as import("three").BufferAttribute) : undefined;
        const input = source?.array;
        if (input) for (let i = 0; i < input.length; i++) input[i] = i + 31;
        const prior = source?.version;
        const version = attribute.version;
        const result = measure(() => (fn as Fn).apply(target, args), target, "version");
        // Snapshot the held view before a getter can refresh it.
        const held = Array.from(array);
        const sourceHeld = input ? Array.from(input) : [];
        const tag = Object.prototype.toString.call(array);
        const bulkValues = bulk ? Array.from(bulk) : [];
        const current = attribute.array;
        const read = method === "getComponent";
        if (read && result !== undefined && typeof result !== "number") return result;
        return new ObservedEffect([
          ...(read
            ? [Number(result === undefined), Number(result ?? 0)]
            : [Number(result === target)]),
          Number(current === array),
          ...(bulk ? [bulkValues.length, ...bulkValues] : []),
          tag.length,
          ...Array.from(tag, (c) => c.charCodeAt(0)),
          ...(source && input
            ? [
                Number(source.array === input),
                Number(source.version === prior),
                ...sourceHeld,
                ...source.array,
              ]
            : []),
          held.length,
          ...held,
          attribute.version - version,
          current.length,
          ...current,
        ]);
      }
      if (
        (sample.isBufferAttribute || sample.isTexture) &&
        (method === "addUpdateRange" || method === "clearUpdateRanges")
      ) {
        const attribute = target as {
          version: number;
          updateRanges: { start: number; count: number }[];
          addUpdateRange(start: number, count: number): void;
        };
        const ranges = attribute.updateRanges;
        attribute.addUpdateRange(5, 2);
        const first = ranges[0];
        const version = attribute.version;
        const answer = measure(() => (fn as Fn).apply(target, args), target, "version");
        if (answer !== undefined) return answer;
        return new ObservedEffect([
          attribute.version - version,
          ranges.length,
          Number(!sample.isTexture || ranges[0] === first),
          Number(ranges === attribute.updateRanges),
          ranges.length,
          ...ranges.flatMap(({ start, count }) => [start, count]),
        ]);
      }
      if (
        (className === "PerspectiveCamera" || className === "OrthographicCamera") &&
        /^(setViewOffset|clearViewOffset|updateProjectionMatrix|setFocalLength)$/u.test(method)
      ) {
        const camera = target as unknown as import("three").PerspectiveCamera;
        if (method === "updateProjectionMatrix") camera.zoom = 1.7;
        if (seedView) camera.setViewOffset(800, 600, 37, 29, 410, 325);
        const held = target.view;
        if (seedView && method === "updateProjectionMatrix") (held as Obj).offsetX = 73;
        const answer = invoke();
        return answer === undefined ? cameraEffect(target, held) : answer;
      }
      if (sample.isTexture && method === "updateMatrix") {
        const texture = target as unknown as import("three").Texture;
        const held = texture.matrix;
        const elements = held.elements;
        texture.offset.x = 0.25;
        texture.offset.y = -0.4;
        texture.repeat.x = 2;
        texture.repeat.y = 3;
        texture.center.x = 0.2;
        texture.center.y = 0.7;
        texture.rotation = 0.65;
        const version = texture.version;
        const result = measure(() => (fn as Fn).apply(target, args), target, "version");
        if (result !== undefined) return result;
        const immediate = Array.from(elements);
        return new ObservedEffect([
          ...immediate,
          Number(held === texture.matrix),
          Number(elements === held.elements),
          texture.version - version,
          ...Array.from(elements),
          ...Array.from(texture.matrix.elements),
        ]);
      }
      if (
        method === "setSize" &&
        (className === "CubeRenderTarget" || className === "RenderTarget3D")
      ) {
        const rt = target as unknown as import("three").RenderTarget & {
          depth: number;
          viewport: import("three").Vector4;
          scissor: import("three").Vector4;
          texture: import("three").Texture & { image: unknown; isArrayTexture: boolean };
        };
        const { texture, viewport, scissor } = rt;
        const { source, version } = texture;
        const sourceVersion = source.version;
        const cube = className === "CubeRenderTarget";
        type Image = { width: number; height: number; depth: number };
        const images = cube ? (texture as unknown as { images: Image[] }).images : null;
        const image = (images ? images[0] : texture.image) as Image;
        const values: number[] = [];
        const events: { target: unknown }[] = [];
        let disposedTextures = 0;
        const observe = () => {
          values.push(
            rt.width,
            rt.height,
            rt.depth,
            Number(texture === rt.texture),
            Number(texture.source === source),
            Number(texture.image === (images ?? image)),
            Number(!images || (images.length === 6 && images.every((face) => face === image))),
            image.width,
            image.height,
            image.depth,
            Number(texture.isArrayTexture),
            texture.version - version,
            source.version - sourceVersion,
            Number(viewport === rt.viewport),
            Number(scissor === rt.scissor),
            viewport.x,
            viewport.y,
            viewport.z,
            viewport.w,
            scissor.x,
            scissor.y,
            scissor.z,
            scissor.w,
            events.length,
            disposedTextures,
          );
        };
        texture.addEventListener("dispose", () => {
          disposedTextures++;
        });
        rt.addEventListener("dispose", function (this: unknown, event) {
          events.push(event);
          values.push(Number(this === rt), Number(event.target === rt));
          observe();
        });
        const resize = () => (fn as Fn).apply(target, args);
        viewport.set(3, 4, 5, 6);
        scissor.set(7, 8, 9, 10);
        const result = measure(resize, target, "width");
        values.push(Number(result === undefined));
        observe();
        // Even an unchanged extent restores both rectangles without another disposal.
        viewport.set(3, 4, 5, 6);
        scissor.set(7, 8, 9, 10);
        values.push(Number(resize() === undefined));
        observe();
        if (args.length === 2) {
          rt.setSize(3, 3, 2);
          observe();
          resize();
          observe();
        }
        return new ObservedEffect([...values, ...events.map((e) => Number(e.target === null))]);
      }
      if (
        method === "setSize" &&
        (className === "StorageTexture" || className === "Storage3DTexture")
      ) {
        const texture = target as unknown as StorageProbe;
        const { image, source } = texture;
        // A resize retires the GPU copy but cannot reset or advance either public version.
        texture.needsUpdate = true;
        const snapshot = () => storageSize(texture, image, source);
        const values = snapshot();
        const events: { target: unknown }[] = [];
        function listener(this: unknown, event: { type: string; target: unknown }) {
          events.push(event);
          values.push(
            Number(this === texture),
            Number(event.target === texture),
            Number(event.type === "dispose"),
            ...snapshot(),
          );
        }
        texture.addEventListener("dispose", listener);
        const resize = () => (fn as Fn).apply(target, args);
        const result = measure(resize, target, "version");
        values.push(Number(result === undefined), events.length, ...snapshot());
        // Same dimensions on the next call must keep the allocation and dispatch nothing.
        const repeat = resize();
        texture.removeEventListener("dispose", listener);
        return new ObservedEffect([
          ...values,
          Number(repeat === undefined),
          events.length,
          ...events.map((event) => Number(event.target === null)),
          ...snapshot(),
        ]);
      }
      if (
        method === "dispose" &&
        (object3D ||
          sample.isBufferGeometry ||
          sample.isBufferAttribute ||
          className === "ReadbackBuffer" ||
          className === "CubeRenderTarget" ||
          className === "RenderTarget3D")
      )
        return disposalEffect(
          ns,
          className,
          sample,
          target,
          sample.isBufferAttribute
            ? () => measure(() => (fn as Fn).apply(target, args), target, "version")
            : invoke,
        );
      if ((sample.isMaterial || sample.isTexture) && method === "dispose") {
        const resource = target as unknown as import("three").Material | import("three").Texture;
        const texture = sample.isTexture ? (target as unknown as import("three").Texture) : null;
        const source = texture?.source;
        const sourceVersion = source?.version ?? 0;
        resource.name = "still usable";
        const before = resource.version;
        const events: { target: unknown }[] = [];
        const observations: number[] = [];
        const observeTexture = () => {
          if (texture && source)
            observations.push(
              Number(texture.source === source),
              source.version - sourceVersion,
              texture.version - before,
            );
        };
        function listener(this: unknown, event: { type: string; target: unknown }) {
          observeTexture();
          events.push(event);
          observations.push(
            Number(this === resource),
            Number(event.target === resource),
            Number(event.type === "dispose"),
          );
        }
        resource.addEventListener("dispose", listener);
        resource.addEventListener("dispose", listener);
        const answer = texture
          ? measure(() => (fn as Fn).apply(target, args), target, "version")
          : invoke();
        observeTexture();
        const firstCount = events.length;
        const retained = resource.hasEventListener("dispose", listener);
        const repeat = resource.dispose();
        observeTexture();
        resource.removeEventListener("dispose", listener);
        if (answer !== undefined) return answer;
        return new ObservedEffect([
          firstCount,
          Number(retained),
          Number(repeat === undefined),
          Number(events[0] !== events[1]),
          events.length,
          ...observations,
          ...events.map((event) => Number(event.target === null)),
          resource.version - before,
          Number(resource.name === "still usable"),
          Number(resource.hasEventListener("dispose", listener)),
        ]);
      }
      if (object3D && method === "updateWorldMatrix") {
        const { Object3D } = ns as typeof import("three");
        const parent = new Object3D();
        const child = new Object3D();
        const node = target as unknown as import("three").Object3D;
        parent.add(node);
        node.add(child);
        parent.position.x = 2;
        node.position.y = 3;
        child.position.z = 4;
        const result = invoke();
        if (typeof result !== "boolean") return result;
        return new ObservedEffect([
          Number(result),
          ...[parent, node, child].flatMap((o) => [
            Number(o.matrixWorldNeedsUpdate),
            ...Array.from(o.matrixWorld.elements),
          ]),
        ]);
      }
      if (
        sample.isBufferGeometry &&
        /^(rotate[XYZ]|translate|scale|center|applyMatrix4)$/u.test(method)
      ) {
        if (method === "applyMatrix4")
          (args[0] as import("three").Matrix4).makeTranslation(2, 3, 4);
        return geometryTransform(ns, target, invoke);
      }
      if (geometry) {
        const buffer = target as unknown as import("three").BufferGeometry;
        const normal = buffer.getAttribute("normal") as import("three").BufferAttribute | undefined;
        if (method === "normalizeNormals" || method === "computeVertexNormals") {
          if (normal && normal.count > 0) normal.setXYZ(0, 3, 4, 0);
        }
        const version = normal?.version ?? 0;
        const answer = invoke();
        return answer === undefined ? geometryEffect(method, buffer, normal, version) : answer;
      }
      const answer = invoke();
      return answer === undefined ? observedEffect(method, target, object3D) : answer;
    },
  };
}

function methodCases(
  classes: Map<string, ICatalogClass>,
  className: string,
  typedAs: readonly string[],
  sample: Obj,
  untyped: string[],
  ungenerated: string[],
): ICase[] {
  const cases = new Map<string, ICase>();
  for (const method of prototypeMethods(sample)) {
    if (method === "updateMorphTargets" && (sample.isMesh || sample.isPoints || sample.isLine)) {
      const id = `${className}.updateMorphTargets()`;
      cases.set(id, {
        id,
        owner: className,
        run(ns, measure) {
          const target = receiver(ns, className);
          const mesh = target as unknown as import("three").Mesh;
          const { Float32BufferAttribute, BufferGeometry } = ns as typeof import("three");
          mesh.geometry = new BufferGeometry();
          mesh.geometry.morphAttributes.position = [
            new Float32BufferAttribute(new Float32Array([0, 1, 2]), 3),
            new Float32BufferAttribute(new Float32Array([1, 0, 3]), 3),
          ];
          const initial: number[] = [];
          if (className === "InstancedMesh") {
            const { MeshBasicMaterial } = ns as typeof import("three");
            const instance = neu(ns, "InstancedMesh", mesh.geometry, new MeshBasicMaterial(), 1);
            initial.push(
              Number(instance.morphTargetInfluences === undefined),
              Number(instance.morphTargetDictionary === undefined),
            );
            (instance.updateMorphTargets as Fn).call(instance);
            initial.push(
              Number(instance.morphTargetInfluences === undefined),
              Number(instance.morphTargetDictionary === undefined),
            );
          }
          mesh.morphTargetInfluences = [0.5];
          mesh.morphTargetDictionary = { prior: 0 };
          const weights = mesh.morphTargetInfluences;
          const names = mesh.morphTargetDictionary;
          const result = measure(() => mesh.updateMorphTargets(), target, "type");
          weights[0] = 0.25;
          names.prior = 7;
          const current = mesh.morphTargetDictionary;
          return new ObservedEffect([
            Number(result === undefined),
            ...initial,
            mesh.morphTargetInfluences.length,
            ...mesh.morphTargetInfluences,
            Number(current === names),
            current.prior ?? -1,
            current["0"] ?? -1,
            current["1"] ?? -1,
          ]);
        },
      });
      continue;
    }
    if (className === "Sprite" && method === "raycast") {
      for (const hit of [true, false]) {
        const id = `Sprite.raycast(Raycaster, hits) [modelView ${hit ? "hit" : "miss"}]`;
        cases.set(id, {
          id,
          owner: className,
          run(ns, measure) {
            const { Raycaster, PerspectiveCamera, Vector3 } = ns as typeof import("three");
            const camera = new PerspectiveCamera();
            camera.position.set(1, 2, 7);
            camera.updateMatrixWorld(true);
            const sprite = receiver(ns, className) as unknown as import("three").Sprite & {
              raycast(ray: import("three").Raycaster, hits: import("three").Intersection[]): void;
            };
            sprite.position.set(hit ? 1 : 10, 2, -3);
            sprite.scale.set(2, 3, 1);
            sprite.updateMatrixWorld(true);
            const held = sprite.modelViewMatrix;
            const initial = Array.from(held.elements);
            held.makeTranslation(31, -2, 11);
            const ray = new Raycaster(new Vector3(1, 2, 7), new Vector3(0, 0, -1));
            ray.camera = camera;
            const hits: import("three").Intersection[] = [];
            const result = measure(() => sprite.raycast(ray, hits), sprite as unknown as Obj);
            return new ObservedEffect([
              ...initial,
              ...held.elements,
              Number(held === sprite.modelViewMatrix),
              Number(held !== sprite.matrixWorld),
              Number(result === undefined),
              hits.length,
              Number(hits[0]?.object === sprite),
              hits[0]?.distance ?? -1,
              ...sprite.matrixWorld.elements,
              ...camera.matrixWorldInverse.elements,
            ]);
          },
        });
      }
      continue;
    }
    if (SKIP_METHOD.test(method) && !(className === "Skeleton" && method === "init")) {
      ungenerated.push(`method ${className}.${method}`);
      continue;
    }
    if (className === "Skeleton" && method === "dispose") {
      for (const textured of [false, true]) {
        const test = skeletonDisposal(textured);
        cases.set(test.id, test);
      }
      continue;
    }
    if (method === "dispatchEvent") {
      const id = `${className}.dispatchEvent({ type: 'a' })`;
      cases.set(id, {
        id,
        owner: className,
        run: (ns, measure) => eventEffect(receiver(ns, className), "a", method, measure),
      });
      continue;
    }
    if (className === "Raycaster" && method === "intersectObjects") {
      const live = methodCase(
        className,
        method,
        {
          label: "root.children, true",
          make(ns) {
            const { Object3D, Mesh, BoxGeometry, MeshBasicMaterial } = ns as typeof import("three");
            const root = new Object3D();
            const held = root.children;
            root.add(new Object3D());
            root.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
            return [held, true];
          },
        },
        sample,
      );
      cases.set(live.id, live);
      for (const recursive of [true, false]) {
        const test = methodCase(
          className,
          method,
          {
            label: `[Object3D, Mesh], ${recursive}, seeded target`,
            make(ns) {
              const three = ns as typeof import("three");
              const { Object3D, Mesh, BoxGeometry, MeshBasicMaterial } = three;
              return [
                [new Object3D(), new Mesh(new BoxGeometry(), new MeshBasicMaterial())],
                recursive,
                seededHits.make(ns),
              ];
            },
          },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (spotLights.has(className) && method === "copy") {
      for (const kind of spotLights) {
        if (!classes.has(kind)) continue;
        for (const recursive of [undefined, true, false]) {
          const test = methodCase(
            className,
            method,
            {
              label: recursive === undefined ? kind : `${kind}, ${recursive}`,
              make(ns) {
                const source = receiver(ns, kind);
                return recursive === undefined ? [source] : [source, recursive];
              },
            },
            sample,
          );
          cases.set(test.id, test);
        }
      }
    }
    if (className === "RectAreaLight" && method === "copy") {
      // Keep the inherited Object3D variants and add the concrete light signature.
      for (const recursive of [undefined, true, false]) {
        const test = methodCase(
          className,
          method,
          {
            label: recursive === undefined ? "RectAreaLight" : `RectAreaLight, ${recursive}`,
            make(ns) {
              const source = receiver(ns, className);
              return recursive === undefined ? [source] : [source, recursive];
            },
          },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (sample.isObject3D && method === "getObjectById") {
      for (const label of ["self.id", "child.id", "hiddenLeaf.id", "detached.id", "parent.id"]) {
        const test = methodCase(className, method, { label, make: () => [] }, sample);
        cases.set(test.id, test);
      }
    }
    if (className === "LOD" && (method === "removeLevel" || method === "getObjectForDistance")) {
      const id =
        method === "removeLevel"
          ? "LOD.removeLevel(4) [listener]"
          : "LOD.getObjectForDistance(6) [edited level]";
      cases.set(id, {
        id,
        owner: className,
        run(ns, measure) {
          const { Object3D, LOD } = ns as typeof import("three");
          const lod = new LOD();
          const near = new Object3D();
          const far = new Object3D();
          lod.addLevel(near, 0);
          lod.addLevel(far, 4);
          const held = lod.levels;
          const entry = held[1];
          if (!entry) throw Error("missing level");
          if (method === "removeLevel") {
            const events: number[] = [];
            lod.addEventListener("childremoved", () => {
              events.push(held.length, Number(lod.getObjectForDistance(9) === near));
            });
            const ok = measure(() => lod.removeLevel(4), lod as unknown as Obj);
            return new ObservedEffect([
              Number(ok === true),
              ...events,
              held.length,
              Number(far.parent === null),
            ]);
          }
          entry.distance = 8;
          const selected = measure(() => lod.getObjectForDistance(6), lod as unknown as Obj);
          entry.hysteresis = 0.5;
          const after = lod.getObjectForDistance(6);
          const replacement = new Object3D();
          entry.object = replacement;
          return new ObservedEffect([
            Number(selected === near),
            Number(after === far),
            Number(lod.getObjectForDistance(6) === replacement),
            Number(lod.levels[1] === entry),
            entry.distance,
            entry.hysteresis,
          ]);
        },
      });
    }
    if (className === "LOD" && method === "addLevel") {
      for (const [label, values, scenario] of [
        ["-1, 0.25", [-1, 0.25], ""],
        ["undefined, 0.25", [undefined, 0.25], ""],
        ["1, undefined", [1, undefined], ""],
        ["1, 0.25", [1, 0.25], "repeated object"],
        ["0, 0.25", [0, 0.25], "retained levels"],
      ] as const) {
        const id = `LOD.addLevel(Object3D, ${label})${scenario ? ` [${scenario}]` : ""}`;
        cases.set(id, {
          id,
          owner: className,
          run(ns, measure) {
            const target = receiver(ns, className);
            const args = [receiver(ns, "Object3D"), ...values];
            return levelEffect(
              ns,
              target,
              args,
              () => measure(() => (target.addLevel as Fn).apply(target, args), target),
              scenario,
            );
          },
        });
      }
    }
    if (className === "Uint8ClampedBufferAttribute") {
      // setComponent crosses the ABI. setX and setXYZ can also write a retained view directly.
      for (const value of [-1, 3.5, 258, Number.NaN, Number.POSITIVE_INFINITY]) {
        const args =
          method === "setX"
            ? [1, value]
            : method === "setComponent"
              ? [1, 0, value]
              : method === "setXYZ"
                ? [1, value, 2.5, 3.5]
                : null;
        if (!args) break;
        const test = methodCase(
          className,
          method,
          { label: args.join(", "), make: () => [...args] },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (className === "FramebufferTexture" && (method === "copy" || method === "clone")) {
      const clone = method === "clone";
      const id = clone
        ? "FramebufferTexture.clone() [sized]"
        : "FramebufferTexture.copy(FramebufferTexture) [sized]";
      cases.set(id, {
        id,
        owner: className,
        run(ns, measure) {
          const src = neu(ns, className, 7, 5) as unknown as FrameProbe;
          const dst = clone ? src : (neu(ns, className, 3, 2) as unknown as FrameProbe);
          const previous = dst.source;
          const incoming = src.source;
          const original = src.image;
          incoming.dataReady = false;
          src.offset.x = 0.25;
          original.height = 6;
          const before = incoming.version;
          const result = measure(
            () => (clone ? src.clone() : dst.copy(src)),
            dst as unknown as Obj,
            "version",
          ) as FrameProbe;
          const image = result.image;
          const values = [
            ...framebufferState(result),
            Number(result !== src),
            Number(result === dst),
            Number(result.constructor === src.constructor),
            Number(result.source !== previous),
            Number(result.source !== incoming),
            Number(image !== original),
            Number(incoming === src.source),
            Number(incoming.data === original),
            incoming.version - before,
            Number(incoming.dataReady === false),
            Number(result.offset !== src.offset),
            result.offset.x,
          ];
          image.width = 11;
          original.height = 13;
          return new ObservedEffect([
            ...values,
            ...framebufferState(result),
            ...framebufferState(src),
            Number(result.image === image),
          ]);
        },
      });
    }
    if (className === "Data3DTexture" && method === "clone") {
      const sized = methodCase(
        className,
        method,
        { label: "", make: () => [] },
        sample,
        false,
        false,
        true,
      );
      cases.set(sized.id, sized);
    }
    // Include a nontrivial range even when the previous catalog lacks the typed method.
    if (sample.isBufferGeometry && method === "toNonIndexed") {
      for (const label of ["relative", "flat"]) {
        const test = methodCase(className, method, { label, make: () => [] }, sample);
        const id = `${className}.toNonIndexed() [${label}]`;
        cases.set(id, { ...test, id });
      }
    }
    if (
      className === "Matrix4" &&
      (method === "makePerspective" || method === "makeOrthographic")
    ) {
      // All one-argument variations of six ones leave at least one zero denominator.
      const args = [-3, 4, 2, -5, 0.25, 100];
      const test = methodCase(
        className,
        method,
        { label: args.join(", "), make: () => args.slice() },
        sample,
      );
      cases.set(test.id, test);
    }
    if (className === "DataArrayTexture" && method === "addLayerUpdate") {
      for (const index of [2, -1, 1.5]) {
        const test = methodCase(
          className,
          method,
          { label: String(index), make: () => [index] },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (sample.isTexture && method === "addUpdateRange") {
      const test = methodCase(className, method, { label: "3, 7", make: () => [3, 7] }, sample);
      cases.set(test.id, test);
    }
    if (sample.isBufferGeometry && method === "setIndex") {
      // The fixed primitive restart index 65535 requires a wider attribute in r188.
      for (const values of [[], [1, 65534, 2], [1, 65535, 2]]) {
        const list = { label: `[${values.join(", ")}]`, make: () => [values.slice()] };
        const test = methodCase(className, method, list, sample);
        cases.set(test.id, test);
      }
      // Typed views are valid through BufferAttribute. Bare typed arrays are outside the signature.
      for (const Type of [Uint16Array, Uint32Array]) {
        const test = methodCase(
          className,
          method,
          {
            label: `BufferAttribute(${Type.name}.subarray)`,
            make(ns) {
              const view = new Type([99, 0, 2, 1, 88]).subarray(1, 4);
              return [neu(ns, "BufferAttribute", view, 1)];
            },
          },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    // No typed overload: a method upstream declares with no parameters is still called bare.
    const overloads =
      firstOf(typedAs, (name) => overloadsOf(classes, name, method)) ??
      ((sample[method] as Fn).length === 0 ? [[]] : null);
    if (overloads === null) {
      untyped.push(`${className}.${method}`);
      continue;
    }
    let signatures = overloads;
    if ((className === "Path" || className === "Shape") && /^(abs)?(arc|ellipse)$/u.test(method)) {
      // r188 Path.d.ts allows shorter calls than the catalog. Relative centers are added
      // to currentPoint before EllipseCurve applies defaults, so missing coordinates are NaN.
      const absolute = method.startsWith("abs");
      signatures = overloads.map((parameters) =>
        parameters.map((parameter) => ({ ...parameter, optional: true })),
      );
      // Starting exactly at (4,-2) must not insert a zero-length join.
      const center = absolute ? [3, -2] : [-1, 0];
      const radii = method.endsWith("arc") ? [1] : [1, 2];
      const args = [...center, ...radii, 0, 2.2, true];
      const joined = methodCase(
        className,
        method,
        {
          label: args.join(", "),
          make: () => [...args],
        },
        sample,
      );
      cases.set(joined.id, joined);
      const full = method.endsWith("arc") ? args : [...args, 0.25];
      for (const index of full.keys()) {
        const skipped = full.map((value, i) => (index === i ? undefined : value));
        const test = methodCase(
          className,
          method,
          {
            label: skipped.map(String).join(", "),
            make: () => [...skipped],
          },
          sample,
        );
        cases.set(test.id, test);
      }
    }
    if (
      (className === "Float16BufferAttribute" || className === "BufferAttribute") &&
      method === "copy"
    ) {
      const half = methodCase(
        className,
        method,
        {
          label: "Float16BufferAttribute",
          make: (ns) => [receiver(ns, "Float16BufferAttribute")],
        },
        sample,
      );
      cases.set(half.id, half);
    }
    for (const parameters of signatures)
      for (const list of typedLists(`${className}.${method}`, parameters, ungenerated)) {
        if (
          typeof sample.getLengths === "function" &&
          CURVE_SAMPLE.test(method) &&
          /^1(, Vector[23])?$/u.test(list.label)
        ) {
          const input = /s$/u.test(method) ? 4 : 0.375;
          const seeded = methodCase(
            className,
            method,
            {
              label: String(input) + list.label.slice(1),
              make: (ns) => [input, ...list.make(ns).slice(1)],
            },
            sample,
            false,
            false,
            true,
          );
          cases.set(seeded.id, seeded);
        }
        if (sample.isBufferGeometry && method === "computeTangents" && !list.label) {
          for (const shape of ["default", "grouped", "resize", "unindexed"] as const) {
            if (className !== "BufferGeometry" && (shape === "resize" || shape === "unindexed"))
              continue;
            const test = tangentCase(className, shape);
            cases.set(test.id, test);
          }
          continue;
        }
        if (
          method === "computeLineDistances" &&
          !list.label &&
          /^(Line|LineSegments|LineLoop)$/u.test(className)
        ) {
          for (const shape of ["default", "strip", "empty", "odd"] as const) {
            const test = lineCase(className, shape);
            cases.set(test.id, test);
          }
          continue;
        }
        if (
          className === "BatchedMesh" &&
          (method === "computeBoundingBox" || method === "computeBoundingSphere") &&
          !list.label
        ) {
          for (const populated of [false, true]) {
            const bounds = batchBounds(method, populated);
            cases.set(bounds.id, bounds);
          }
          continue;
        }
        if (className === "BufferGeometry" && method === "computeBoundingSphere" && !list.label) {
          for (const relative of [false, true]) {
            const id = `BufferGeometry.computeBoundingSphere() [${relative ? "relative" : "absolute"} morph]`;
            cases.set(id, {
              id,
              owner: className,
              run: (ns, measure) => {
                const { BufferGeometry, Float32BufferAttribute } = ns as typeof import("three");
                const buffer = new BufferGeometry();
                buffer.setAttribute(
                  "position",
                  new Float32BufferAttribute(new Float32Array([0, 2, 0, 2, 0, 0]), 3),
                );
                buffer.morphAttributes.position = [
                  new Float32BufferAttribute(new Float32Array([0, 1, 0, 10, 4, 0]), 3),
                ];
                buffer.morphTargetsRelative = relative;
                const result = measure(() => buffer.computeBoundingSphere());
                return result === undefined ? geometryEffect(method, buffer) : result;
              },
            });
          }
        }
        if (
          (className === "PerspectiveCamera" || className === "OrthographicCamera") &&
          (method === "setViewOffset" ||
            method === "clearViewOffset" ||
            method === "updateProjectionMatrix")
        ) {
          const seeded = methodCase(className, method, list, sample, false, true);
          cases.set(seeded.id, seeded);
        }
        if (
          className === "Skeleton" &&
          /^(init|pose|calculateInverses|update)$/u.test(method) &&
          !list.label
        ) {
          for (const populated of [false, true]) {
            const test = skeletonCase(method, populated);
            cases.set(test.id, test);
          }
          continue;
        }
        if (
          (mathResult(className, method) &&
            (!list.label ||
              className === "Spherical" ||
              className === "Cylindrical" ||
              /^(Matrix|Vector|Quaternion|Euler|\{x|PerspectiveCamera|OrthographicCamera)/u.test(
                list.label,
              ) ||
              /^(divideScalar|fromBufferAttribute|setComponent|scale|rotate|translate|multiplyScalar|toArray|transposeIntoArray)$/u.test(
                method,
              ))) ||
          vectorMutation(className, method) ||
          (className === "SplineCurve" && method === "updateArcLengths") ||
          (typeof sample.getCurveLengths === "function" &&
            (method === "getLength" || method === "updateArcLengths"))
        ) {
          const seeded = methodCase(className, method, list, sample, false, false, true);
          if (
            vectorMutation(className, method) &&
            (method === "lerpVectors" || method === "lerp") &&
            list.label.endsWith(", 1")
          ) {
            const interior = methodCase(
              className,
              method,
              {
                label: `${list.label.slice(0, -1)}0.25`,
                make: (ns) => [...list.make(ns).slice(0, -1), 0.25],
              },
              sample,
              false,
              false,
              true,
            );
            cases.set(interior.id, interior);
          }
          cases.set(seeded.id, seeded);
        }
        if (
          sample.isBufferAttribute &&
          (method === "copyArray" || method === "set") &&
          list.label.startsWith("number[16]")
        ) {
          if (list.label === "number[16]") {
            const view = methodCase(
              className,
              method,
              {
                label: "DataView",
                make: () => [new DataView(new ArrayBuffer(8))],
              },
              sample,
            );
            cases.set(view.id, view);
            // Keep the original refused inputs. Separately compare failure type and atomicity.
            const id = `${className}.${method}(oversized) [RangeError]`;
            cases.set(id, {
              id,
              owner: className,
              run(ns, measure) {
                const dest = receiver(ns, className) as unknown as import("three").BufferAttribute;
                const held = dest.array;
                held.fill(23);
                const version = dest.version;
                const large = new Float32Array(held.length + 1).fill(88);
                let range = false;
                try {
                  measure(
                    () => (method === "set" ? dest.set(large) : dest.copyArray(large)),
                    dest as unknown as Obj,
                    "version",
                  );
                } catch (error) {
                  if (!(error instanceof RangeError)) throw error;
                  range = true;
                }
                const beforeRead = Array.from(held);
                return new ObservedEffect([
                  Number(range),
                  ...beforeRead,
                  Number(held === dest.array),
                  dest.version - version,
                  ...dest.array,
                ]);
              },
            });
          }
          const short = methodCase(
            className,
            method,
            {
              label: list.label.replace("number[16]", "number[3]"),
              make: (ns) => [[1.5, -2, 260], ...list.make(ns).slice(1)],
            },
            sample,
          );
          cases.set(short.id, short);
          const record = methodCase(
            className,
            method,
            {
              label: list.label.replace("number[16]", "ArrayLike"),
              make: (ns) => [{ 0: 7, 1: 8, length: 2 }, ...list.make(ns).slice(1)],
            },
            sample,
          );
          cases.set(record.id, record);
          if (method === "set" && list.label === "number[16]") {
            const omitted = methodCase(
              className,
              method,
              {
                label: "number[3], undefined",
                make: () => [[1.5, -2, 260], undefined],
              },
              sample,
            );
            cases.set(omitted.id, omitted);
          }
          if (className === "Float16BufferAttribute" && list.label === "number[16]") {
            const midpoint = methodCase(
              className,
              method,
              {
                label: "number[1] near half midpoint",
                make: () => [[1 + 2 ** -11 + 2 ** -25]],
              },
              sample,
            );
            cases.set(midpoint.id, midpoint);
          }
          if (method === "copyArray") {
            const typed = methodCase(
              className,
              method,
              {
                label: shortView.label,
                make: (ns) => [shortView.make(ns)],
              },
              sample,
            );
            cases.set(typed.id, typed);
          }
        }
        const one = methodCase(className, method, list, sample);
        if (!cases.has(one.id)) cases.set(one.id, one);
        if (one.id === "RenderTarget3D.clone()" || one.id === "CubeRenderTarget.clone()") {
          const id = one.id + " [two attachments]";
          cases.set(id, {
            id,
            owner: className,
            run(ns, measure) {
              const cube = className === "CubeRenderTarget";
              const options = { count: 2 };
              const target = cube
                ? neu(ns, className, 4, options)
                : neu(ns, className, 4, 3, 2, options);
              type Target = ObservedLayer;
              const src = target as unknown as Target;
              const extra = src.textures[1];
              if (!extra) return new ObservedEffect([src.textures.length]);
              extra.magFilter = 1003;
              const version = extra.source.version;
              const copy = measure(() => src.clone(), target, "width") as Target;
              const next = copy.textures[1];
              if (!next) return new ObservedEffect([src.textures.length, copy.textures.length]);
              type Image = { width: number; height: number; depth: number; data?: unknown };
              const original = extra.image as Image;
              const image = next.image as Image;
              const values = [
                src.textures.length,
                copy.textures.length,
                Number(extra !== src.texture),
                Number(next !== copy.texture),
                Number(extra !== next),
                Number(extra.constructor === next.constructor),
                Number(extra.constructor === src.texture.constructor),
                Number(Reflect.get(extra, "isData3DTexture") === true),
                Number(Reflect.get(next, "isData3DTexture") === true),
                Number(Reflect.get(extra, "isRenderTargetTexture") === true),
                Number(Reflect.get(next, "isRenderTargetTexture") === true),
                Number(Reflect.get(extra, "renderTarget") === src),
                Number(Reflect.get(next, "renderTarget") === copy),
                Number(extra.source !== next.source),
                Number(image !== original),
                Number(extra.source.data === original),
                Number(next.source.data === image),
                Number(image.data === null),
                image.width,
                image.height,
                image.depth,
                extra.source.version - version,
                next.source.version,
                next.version,
                next.magFilter,
              ];
              next.magFilter = 1006;
              copy.setSize(7, 5, 3);
              return new ObservedEffect([
                ...values,
                extra.magFilter,
                next.magFilter,
                Number(next === copy.textures[1]),
                Number(image === next.image),
                image.width,
                image.height,
                image.depth,
                original.width,
                original.height,
                original.depth,
                Number(Reflect.get(next, "isArrayTexture") === true),
              ]);
            },
          });
        }
        if (one.id === "Object3D.copy(Object3D, true)") {
          const id = `${one.id} [metadata]`;
          cases.set(id, {
            id,
            owner: className,
            run(ns, measure) {
              const { Object3D, AnimationClip } = ns as typeof import("three");
              type Animated = import("three").Object3D & {
                animations: import("three").AnimationClip[];
              };
              const source = new Object3D() as Animated;
              const target = new Object3D() as Animated;
              const child = new Object3D();
              const existing = new Object3D();
              const clip = new AnimationClip("idle", 1, []);
              source.add(child);
              target.add(existing);
              existing.userData = { keep: true };
              child.userData = { amount: 9 };
              source.userData = { nested: { amount: 7 } };
              source.animations = [clip];
              const extra = new Object3D();
              extra.userData.amount = 31;
              const second = new Object3D();
              second.userData.amount = 24;
              source.add(second);
              const pre = source.userData.nested as { amount: number };
              let inserted = false;
              const during: number[] = [];
              target.addEventListener("childadded", (event: unknown) => {
                const added = (event as { child: Animated }).child;
                if (added === extra) return;
                pre.amount = 99;
                during.push(
                  Number(added.userData.amount === (inserted ? 24 : 9)),
                  Number(target.animations?.[0] === clip),
                );
                added.userData.retained = true;
                target.userData.retained = true;
                if (!inserted) {
                  inserted = true;
                  target.add(extra);
                }
              });
              // The wrappers carry these game values. Keep the trace but do not claim a C++ receiver proof.
              const result = measure(() => target.copy(source, true));
              const nested = target.userData.nested as { amount?: number } | undefined;
              const original = source.userData.nested as { amount: number };
              const bad = new Object3D();
              const circular = new Object3D();
              circular.userData.self = circular.userData;
              bad.add(circular);
              bad.add(new Object3D());
              const dest = new Object3D();
              let events = 0;
              dest.addEventListener("childadded", () => {
                events++;
              });
              let rejected = false;
              try {
                dest.copy(bad);
              } catch {
                rejected = true;
              }
              original.amount = 22;
              child.userData.amount = 44;
              return new ObservedEffect([
                Number(result === target),
                Number(target.userData !== source.userData),
                Number(nested !== original),
                nested?.amount ?? -1,
                Number(target.animations !== source.animations),
                target.animations?.length ?? -1,
                Number(target.animations?.[0] === clip),
                Number(target.children[0] === existing),
                Number(existing.userData.keep === true),
                target.children.length,
                Number(target.children[1]?.userData.amount === 9),
                Number(target.children[2] === extra && extra.userData.amount === 31),
                Number(target.children[3]?.userData.amount === 24),
                ...during,
                Number(target.userData.retained === true),
                Number(target.children[1]?.userData.retained === true),
                Number(rejected),
                dest.children.length,
                events,
              ]);
            },
          });
        }
        if (
          sample.isObject3D &&
          /^(applyMatrix4|applyQuaternion|rotateOn(World)?Axis|translateOnAxis|setRotationFrom(AxisAngle|Matrix|Quaternion))$/u.test(
            method,
          )
        ) {
          const rotated = methodCase(className, method, list, sample, true);
          cases.set(rotated.id, rotated);
        }
      }
  }
  if (
    ["Texture", "DataTexture", "DataArrayTexture"].includes(className) &&
    typeof sample.copy === "function"
  ) {
    for (const cyclic of [false, true]) {
      const id = `${className}.copy(${className}) [${cyclic ? "circular" : "nested"} metadata]`;
      cases.set(id, {
        id,
        owner: className,
        run(ns, measure) {
          const make = () => neu(ns, className) as unknown as ObservedTexture;
          const target = make(),
            source = make();
          const held = target.userData;
          const meta = { tone: 3 };
          source.userData.meta = meta;
          if (cyclic) source.userData.self = source.userData;
          source.name = "input";
          source.offset.set(5, 6);
          const incoming = source.source;
          const before = [target.version, incoming.version];
          let threw = false;
          try {
            measure(() => target.copy(source));
          } catch (error) {
            if (!(error instanceof TypeError) || !/circular|cyclic/iu.test(error.message))
              throw error;
            threw = true;
          }
          meta.tone = 8;
          return new ObservedEffect([
            ...before,
            Number(threw),
            Number(target.name === "input"),
            target.offset.x,
            Number(target.source === incoming),
            Number(target.userData === held),
            Number(target.userData === source.userData),
            Number(target.userData.meta === meta),
            Number((target.userData.meta as typeof meta | undefined)?.tone ?? -1),
            target.version,
            incoming.version,
          ]);
        },
      });
    }
    for (const self of [false, true]) {
      const id = `${className}.copy(${self ? "self" : className})`;
      cases.set(id, {
        id,
        owner: className,
        run: (ns, measure) => textureCopyEffect(ns, className, self, measure),
      });
    }
  }
  return [...cases.values()];
}

// Three maintains one live Euler and Quaternion per node, synchronized in both directions.
function objectOrientationEffect(
  ns: Ns,
  className: string,
  target: Obj,
  field: "rotation" | "quaternion",
  measure: Measure,
) {
  const { Euler, Quaternion } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const held = measure(() => node[field], target);
  const e = field === "rotation" ? (held as typeof node.rotation) : node.rotation;
  const q = field === "quaternion" ? (held as typeof node.quaternion) : node.quaternion;
  const peer = receiver(ns, className) as unknown as typeof node;
  const orders = ["XYZ", "YXZ", "ZXY", "ZYX", "YZX", "XZY"] as const;
  const lanes = (rotation: typeof e, quaternion: typeof q) => [
    rotation.x,
    rotation.y,
    rotation.z,
    orders.indexOf(rotation.order),
    quaternion.x,
    quaternion.y,
    quaternion.z,
    quaternion.w,
  ];
  const values = [
    Number(e instanceof Euler && e.isEuler === true),
    Number(q instanceof Quaternion && q.isQuaternion === true),
    Number(peer.rotation !== e && peer.quaternion !== q),
    ...lanes(peer.rotation, peer.quaternion),
  ];
  const observe = () =>
    values.push(Number(e === node.rotation), Number(q === node.quaternion), ...lanes(e, q));
  observe();
  for (const order of orders) {
    values.push(Number(e.set(0.37, -0.41, 0.29, order) === e));
    observe();
    values.push(Number(q.set(0.2, -0.4, 0.4, 0.8) === q));
    observe();
  }
  node.rotation.y = -0.62;
  observe();
  e.order = "ZYX";
  observe();
  node.quaternion.w = -q.w;
  observe();
  const clone = node.clone();
  const copyE = clone.rotation;
  const copyQ = clone.quaternion;
  values.push(Number(clone !== node && copyE !== e && copyQ !== q), ...lanes(copyE, copyQ));
  copyE.x = -0.73;
  observe();
  q.x = -q.x;
  observe();
  return new ObservedEffect([
    ...values,
    Number(copyE === clone.rotation && copyQ === clone.quaternion),
    ...lanes(copyE, copyQ),
    ...lanes(peer.rotation, peer.quaternion),
  ]);
}

function customMaterialCases(owner: string): ICase[] {
  const cases: ICase[] = [];
  for (const field of ["customDepthMaterial", "customDistanceMaterial"] as const) {
    const sibling =
      field === "customDepthMaterial" ? "customDistanceMaterial" : "customDepthMaterial";
    for (const op of ["read", "MeshBasicMaterial", "null", "undefined"] as const) {
      cases.push({
        id: owner + "." + field + (op === "read" ? " (read) [assigned]" : " = " + op),
        owner,
        run(ns, measure) {
          const target = receiver(ns, owner);
          const peer = receiver(ns, owner);
          const { MeshStandardMaterial, MeshBasicMaterial } = ns as typeof import("three");
          const old = new MeshStandardMaterial();
          const other = new MeshStandardMaterial();
          const material = new MeshBasicMaterial();
          old.opacity = 0.25;
          other.opacity = 0.5;
          const present = field in target;
          target[sibling] = other;
          target[field] = op === "read" ? material : old;
          const held = target[field];
          const next = op === "null" ? null : op === "undefined" ? undefined : material;
          const answer =
            op === "read"
              ? measure(() => target[field], target)
              : measure(() => Reflect.set(target, field, next), target);
          material.opacity = 0.75;
          const after = target[field];
          return new ObservedEffect([
            Number(present),
            Number(held === (op === "read" ? material : old)),
            Number(answer === (op === "read" ? material : true)),
            Number(after === next),
            Number(target[field] === after),
            Number(after === undefined),
            Number(after === null),
            after === null || after === undefined ? -1 : (after as typeof material).opacity,
            (held as typeof old).opacity,
            Number(target[sibling] === other),
            other.opacity,
            Number(peer[field] === undefined),
            Number(peer[sibling] === undefined),
          ]);
        },
      });
    }
  }
  // r188 copy leaves the destination's overrides in place. clone copies onto a fresh receiver.
  for (const copy of [true, false])
    cases.push({
      id: owner + (copy ? ".copy(" + owner + ")" : ".clone()") + " [custom shadow materials]",
      owner,
      run(ns, measure) {
        const { MeshStandardMaterial, MeshBasicMaterial } = ns as typeof import("three");
        const raw = receiver(ns, owner);
        const dst = receiver(ns, owner);
        const source = raw as unknown as import("three").Object3D;
        const target = dst as unknown as typeof source;
        source.name = "shadow caster";
        const depth = new MeshStandardMaterial();
        const distance = new MeshBasicMaterial();
        source.customDepthMaterial = depth;
        source.customDistanceMaterial = distance;
        const first = new MeshBasicMaterial();
        const second = new MeshStandardMaterial();
        target.customDepthMaterial = first;
        target.customDistanceMaterial = second;
        const result = measure(
          () => (copy ? target.copy(source) : source.clone()),
          copy ? dst : raw,
        ) as typeof source;
        const values = [
          Number(result !== source),
          Number(result === target),
          Number(result.constructor === source.constructor),
          Number(result.name === "shadow caster"),
          Number("customDepthMaterial" in result),
          Number("customDistanceMaterial" in result),
          Number(result.customDepthMaterial === (copy ? first : undefined)),
          Number(result.customDistanceMaterial === (copy ? second : undefined)),
        ];
        if (owner === "QuadMesh") {
          const quad = result as unknown as Obj;
          values.push(
            Number(quad.isQuadMesh === true),
            Number(quad.camera === raw.camera && !!raw.camera),
            Number(quad.geometry === raw.geometry),
            Number(quad.material === raw.material),
          );
        }
        result.customDepthMaterial = second;
        result.customDistanceMaterial = first;
        return new ObservedEffect([
          ...values,
          Number(source.customDepthMaterial === depth),
          Number(source.customDistanceMaterial === distance),
        ]);
      },
    });
  return cases;
}

function materialPlaneCases(owner: string): ICase[] {
  type Surface = import("three").Material;
  return ["array", "null", "clone", "copy"].map((shape) => ({
    owner,
    id:
      shape === "array" || shape === "null"
        ? `${owner}.clippingPlanes = ${shape === "array" ? "Plane[]" : "null"}`
        : `${owner}.${shape}(${shape === "copy" ? owner : ""}) [retained clipping planes]`,
    run(ns, measure) {
      const { Plane } = ns as typeof import("three");
      const raw = receiver(ns, owner);
      const source = raw as unknown as Surface;
      const first = new Plane();
      first.constant = -7;
      const supplied = [first];
      const values = [
        Number(source.clippingPlanes === null),
        Number(Object.prototype.propertyIsEnumerable.call(source, "clippingPlanes")),
      ];
      if (shape === "array") {
        measure(
          () => {
            source.clippingPlanes = supplied;
          },
          raw,
          "version",
        );
        values.push(
          Number(source.clippingPlanes === supplied),
          Number(source.clippingPlanes?.[0] === first),
        );
        const second = new Plane();
        second.constant = 6;
        supplied.push(second);
        const held = source.clippingPlanes;
        values.push(Number(held === supplied), Number(held?.[1] === second), held?.length ?? -1);
        const empty: import("three").Plane[] = [];
        source.clippingPlanes = empty;
        supplied.reverse();
        values.push(Number(source.clippingPlanes === empty), source.clippingPlanes?.length ?? -1);
        const clone = source.clone();
        values.push(Number(clone.clippingPlanes !== empty), clone.clippingPlanes?.length ?? -1);
      } else if (shape === "null") {
        source.clippingPlanes = supplied;
        measure(
          () => {
            source.clippingPlanes = null;
          },
          raw,
          "version",
        );
        supplied.push(first);
        values.push(
          Number(source.clippingPlanes === null),
          Number(source.clone().clippingPlanes === null),
        );
      } else {
        const peer = receiver(ns, owner);
        const target = peer as unknown as Surface;
        const prior = [new Plane()];
        target.clippingPlanes = prior;
        source.clippingPlanes = supplied;
        // The caller mutates its array without invoking the getter before the operation.
        supplied.push(first);
        first.normal.y = 3;
        const copying = shape === "copy";
        const result = measure(
          () => (copying ? target.copy(source) : source.clone()),
          copying ? peer : raw,
          "version",
        ) as Surface;
        const planes = result.clippingPlanes;
        const a = planes?.[0],
          b = planes?.[1];
        values.push(
          Number(result !== source),
          Number(result === target),
          Number(planes === result.clippingPlanes),
          Number(planes !== supplied),
          Number(planes !== prior),
          Number(source.clippingPlanes === supplied),
          planes?.length ?? -1,
          Number(a instanceof Plane),
          Number(a !== first),
          Number(a !== b),
          Number(a?.normal !== first.normal),
          a?.constant ?? 0,
          b?.constant ?? 0,
          a?.normal.y ?? 0,
          b?.normal.y ?? 0,
        );
        if (a) {
          a.constant = 11;
          a.normal.y = -4;
        }
        prior.push(first);
        supplied.pop();
        values.push(
          first.constant,
          first.normal.y,
          b?.constant ?? 0,
          b?.normal.y ?? 0,
          result.clippingPlanes?.length ?? -1,
        );
        result.copy(result);
        values.push(
          Number(result.clippingPlanes !== planes),
          Number(result.clippingPlanes?.[0] !== a),
          result.clippingPlanes?.[0]?.constant ?? 0,
          result.clippingPlanes?.[0]?.normal.y ?? 0,
        );
      }
      return new ObservedEffect(values);
    },
  }));
}

function groupFieldEffect(ns: Ns, className: string, target: Obj, measure: Measure) {
  type Geometry = import("three").BufferGeometry;
  const geometry = target as unknown as Geometry;
  const groups = measure(() => geometry.groups, target) as Geometry["groups"];
  const peer = receiver(ns, className) as unknown as Geometry;
  const snapshot = (list: Geometry["groups"]) => [
    Number(Array.isArray(list)),
    list.length,
    ...list.flatMap((g) => [g.start, g.count, g.materialIndex ?? Number.NaN]),
  ];
  const values = [
    Number(groups === geometry.groups),
    Number(groups !== peer.groups),
    ...snapshot(groups),
  ];
  const start = groups.reduce((n, g) => Math.max(n, g.start + g.count), 0);
  const index = groups.length;
  const added = geometry.addGroup(start, 3, 7);
  const first = geometry.groups[index];
  const second = geometry.addGroup(start + 3, 6);
  values.push(
    Number(added === undefined && second === undefined),
    Number(groups === geometry.groups),
    Number(first !== undefined && first === geometry.groups[index]),
    ...snapshot(groups),
    ...snapshot(geometry.groups),
  );
  // r188 clearGroups replaces the array. Existing references still see the old draws.
  const result = geometry.clearGroups();
  const fresh = geometry.groups;
  values.push(Number(result === undefined), Number(fresh !== groups), ...snapshot(fresh));
  geometry.addGroup(0, 3, 2);
  return new ObservedEffect([
    ...values,
    Number(fresh === geometry.groups),
    ...snapshot(fresh),
    ...snapshot(groups),
    ...snapshot(peer.groups),
  ]);
}

function morphFieldEffect(ns: Ns, className: string, target: Obj, measure: Measure) {
  const { BufferAttribute } = ns as typeof import("three");
  type Geometry = import("three").BufferGeometry;
  const geometry = target as unknown as Geometry;
  const held = measure(() => geometry.morphAttributes, target) as Geometry["morphAttributes"];
  const peer = receiver(ns, className) as unknown as Geometry;
  const values = [
    Number(held === geometry.morphAttributes),
    Number(held !== peer.morphAttributes),
    Object.keys(held).length,
    Number(held.position === undefined),
    Number(held.normal === undefined),
  ];
  const first = new BufferAttribute(new Float32Array([1, 2, 3]), 3);
  const second = new BufferAttribute(new Float32Array([4, 5, 6]), 3);
  const normals = [new BufferAttribute(new Float32Array([0, 1, 0]), 3)];
  const positions = [first];
  held.normal = normals;
  held.position = positions;
  const assigned = geometry.morphAttributes;
  values.push(
    Number(assigned === held),
    Number(assigned.position === positions),
    Number(assigned.normal === normals),
    Number(assigned.position?.[0] === first),
    Number(assigned.normal?.[0] === normals[0]),
    Number(Object.keys(assigned).join(",") === "normal,position"),
  );
  positions.push(second);
  values.push(
    Number(geometry.morphAttributes.position?.length === 2),
    Number(geometry.morphAttributes.position?.[1] === second),
  );
  const next = { position: [second] };
  geometry.morphAttributes = next;
  values.push(
    Number(geometry.morphAttributes === next),
    Number(geometry.morphAttributes.position === next.position),
    Number(geometry.morphAttributes.normal === undefined),
    Number(held.normal === normals),
    Number(held.position === positions),
  );
  positions.length = 0;
  next.position.push(first);
  values.push(
    Number(geometry.morphAttributes.position?.[0] === second),
    Number(geometry.morphAttributes.position?.[1] === first),
  );
  geometry.morphAttributes = {};
  return new ObservedEffect([
    ...values,
    Object.keys(geometry.morphAttributes).length,
    next.position.length,
    Number(next.position[0] === second && next.position[1] === first),
    Object.keys(peer.morphAttributes).length,
  ]);
}

const appearanceFields = new Set([
  "color",
  "emissive",
  "groundColor",
  "specular",
  "specularColor",
  "normalScale",
  "clearcoatNormalScale",
]);

function appearanceRead(
  ns: Ns,
  className: string,
  sample: Obj,
  target: Obj,
  field: string,
  measure: Measure,
) {
  const { Color, Vector2 } = ns as typeof import("three");
  const held = measure(
    () => target[field],
    target,
    sample.isFog || sample.isFogExp2 ? "name" : "id",
  );
  const peer = receiver(ns, className);
  const values = [Number(held === target[field]), Number(held !== peer[field])];
  const vector = field === "normalScale" || field === "clearcoatNormalScale";
  const record = (value: unknown) => {
    if (vector) {
      const scale = value as import("three").Vector2;
      values.push(
        Number(scale instanceof Vector2),
        Number(scale.isVector2 === true),
        scale.x,
        scale.y,
      );
    } else {
      const color = value as import("three").Color;
      values.push(
        Number(color instanceof Color),
        Number(color.isColor === true),
        color.r,
        color.g,
        color.b,
      );
    }
  };
  const siblings = Object.keys(sample).filter(
    (key) =>
      key !== field &&
      appearanceFields.has(key) &&
      (key === "normalScale" || key === "clearcoatNormalScale") === vector,
  );
  record(held);
  for (const key of siblings) {
    values.push(Number(target[key] !== held));
    record(target[key]);
  }
  if (vector) {
    const scale = held as import("three").Vector2;
    values.push(Number(scale.set(-2.5, 3.25) === scale));
    record(target[field]);
    (target[field] as typeof scale).y = -0.75;
  } else {
    const color = held as import("three").Color;
    values.push(Number(color.setRGB(0.125, 0.375, 0.625) === color));
    record(target[field]);
    (target[field] as typeof color).b = 0.875;
  }
  record(held);
  for (const key of siblings) record(target[key]);
  // Cloning reads engine state, so a detached JS object cannot pass on its own writes.
  const clone = (target.clone as Fn).call(target) as Obj;
  const copied = clone[field];
  values.push(Number(copied !== held), Number(copied === clone[field]));
  record(copied);
  if (vector) (copied as import("three").Vector2).x = 13;
  else (copied as import("three").Color).r = 0.75;
  record(clone[field]);
  record(target[field]);
  record(peer[field]);
  return new ObservedEffect([...values, Number(held === target[field])]);
}

/** Every own field upstream exposes must read back; one typed plain number or boolean must take a write. */
function fieldCases(
  classes: Map<string, ICatalogClass>,
  className: string,
  typedAs: readonly string[],
  sample: Obj,
): ICase[] {
  const cases: ICase[] = [];
  if (sample.isObject3D) cases.push(...customMaterialCases(className));
  // Write-only prototype setters are absent from the enumerable field list.
  if (
    sample.isTexture ||
    sample.isBufferAttribute ||
    sample.isBundleGroup ||
    sample.isMaterial ||
    sample.isSource ||
    sample.isTextureSource
  ) {
    for (const field of ["needsUpdate", "needsPMREMUpdate"]) {
      if (!(field in sample)) continue;
      for (const flag of [false, true, 1])
        cases.push({
          id: `${className}.${field} = ${flag}`,
          owner: className,
          run(ns, measure) {
            const target = receiver(ns, className);
            const source = sample.isTexture ? (target.source as Obj) : undefined;
            const initial = Number(target.version);
            const initialSource = Number(source?.version);
            target[field] = true;
            const before = Number(target.version);
            const shared = Number(source?.version);
            const pmrem = Number(target.pmremVersion);
            measure(
              () => {
                target[field] = flag;
              },
              Object.hasOwn(sample, field) ? undefined : target,
              "version",
            );
            return new ObservedEffect([
              Number(target[field] === undefined),
              before - initial,
              ...(source ? [shared - initialSource] : []),
              Number(target.version) - before,
              ...(source
                ? [Number(source === target.source), Number(source.version) - shared]
                : []),
              ...(sample.isTexture ? [pmrem, Number(target.pmremVersion)] : []),
            ]);
          },
        });
    }
  }
  for (const [field, value] of Object.entries(sample)) {
    if (field.startsWith("_") || field === "uuid" || field === "id") continue;
    cases.push({
      id: `${className}.${field} (read)`,
      owner: className,
      run: (ns, measure) => {
        const target = receiver(ns, className);
        if (className === "CubeRenderTarget" || className === "RenderTarget3D") {
          if (layeredFields.includes(field)) {
            const held = measure(() => target[field], target, "width");
            const changed = field === "samples" ? 4 : !value;
            target[field] = changed;
            const peer = receiver(ns, className);
            return new ObservedEffect([
              Number(held === value),
              Number(target[field] === changed),
              Number(peer[field] === value),
            ]);
          }
          if (field === "textures") {
            const held = measure(() => target[field], target, "width") as Obj[];
            const texture = held[0];
            if (!texture) throw Error("missing layered attachment");
            texture.magFilter = 1003;
            return new ObservedEffect([
              held.length,
              Number(held === target[field]),
              Number(texture === target.texture),
              Number(texture.renderTarget === target),
              Number(texture.isRenderTargetTexture === true),
              Number((target.texture as Obj).magFilter),
              Number((receiver(ns, className).texture as Obj).magFilter),
            ]);
          }
          if (field === "scissor" || field === "viewport") {
            const rect = measure(() => target[field], target, "width") as import("three").Vector4;
            const before = rect.toArray();
            rect.set(3, 4, 5, 6);
            const current = target[field] as import("three").Vector4;
            const other = target[field === "viewport" ? "scissor" : "viewport"] as typeof current;
            return new ObservedEffect([
              ...before,
              ...current.toArray(),
              ...other.toArray(),
              Number(rect === current),
            ]);
          }
        }
        if (sample.isObject3D && field === "children") {
          return childrenEffect(ns, className, target, measure);
        }
        if (className === "LightProbe" && (field === "sh" || field === "color")) {
          const light = target as unknown as import("three").LightProbe;
          const held = measure(() => target[field], target);
          const peer = receiver(ns, className);
          const values = [Number(held === target[field]), Number(held !== peer[field])];
          if (field === "sh") {
            values.push(...shValues(light.sh));
            light.sh.coefficients[4]?.set(-3, 8, 1);
            values.push(...shValues(held as Harmonics));
          } else {
            const color = held as typeof light.color;
            values.push(color.r, color.g, color.b);
            color.setRGB(0.25, 0.5, 0.75);
            values.push(light.color.r, light.color.g, light.color.b);
          }
          return new ObservedEffect(values);
        }
        if (
          (sample.isLight || sample.isMaterial || sample.isFog || sample.isFogExp2) &&
          appearanceFields.has(field)
        ) {
          return appearanceRead(ns, className, sample, target, field, measure);
        }
        if (className === "SphericalHarmonics3" && field === "coefficients") {
          const sh = target as unknown as Harmonics;
          const array = measure(
            () => sh.coefficients,
            target,
            "isSphericalHarmonics3",
          ) as Harmonics["coefficients"];
          const before = shValues(sh);
          array[2]?.set(1, -2, 3);
          return new ObservedEffect([
            Number(array === sh.coefficients),
            ...before,
            ...shValues(sh),
          ]);
        }
        if (
          sample.isObject3D &&
          (field === "customDepthMaterial" || field === "customDistanceMaterial")
        ) {
          const present = field in target;
          const initial = measure(() => target[field], target);
          return new ObservedEffect([
            Number(present),
            Number(initial === undefined),
            Number(initial === target[field]),
          ]);
        }
        if (className === "LightShadow" && /^(camera|matrix|mapSize)$/u.test(field)) {
          const held = measure(() => target[field], target, "bias");
          const peer = receiver(ns, className);
          if (field === "camera") {
            const values = [Number(held === undefined)];
            for (const next of [
              neu(ns, "PerspectiveCamera"),
              null,
              neu(ns, "OrthographicCamera"),
              undefined,
            ]) {
              target.camera = next;
              values.push(
                Number(target.camera === next),
                Number((target.getCamera as Fn).call(target) === next),
                Number(peer.camera === undefined),
              );
            }
            return new ObservedEffect(values);
          }
          const shadow = target as unknown as import("three").LightShadow;
          const other = peer as unknown as typeof shadow;
          const values = [Number(held === target[field]), Number(held !== peer[field])];
          if (field === "matrix") {
            const matrix = held as typeof shadow.matrix;
            values.push(...matrix.elements);
            matrix.makeTranslation(1, -7, 3);
            values.push(...shadow.matrix.elements);
            shadow.matrix.makeScale(2, 3, 4);
            values.push(...matrix.elements, ...other.matrix.elements);
          } else {
            const size = held as typeof shadow.mapSize;
            values.push(size.x, size.y);
            size.set(13, 17);
            values.push(shadow.mapSize.x, shadow.mapSize.y);
            shadow.mapSize.y = 29;
            values.push(size.x, size.y, other.mapSize.x, other.mapSize.y);
          }
          return new ObservedEffect([...values, Number(held === target[field])]);
        }
        if (field === "layers" && (sample.isObject3D || className === "Raycaster")) {
          const { Layers } = ns as typeof import("three");
          const held = measure(() => target.layers, target) as import("three").Layers;
          const peer = receiver(ns, className).layers as typeof held;
          const node = target as unknown as import("three").Object3D;
          const values = [
            Number(held instanceof Layers),
            Number(held !== peer),
            held.mask,
            peer.mask,
          ];
          held.set(31);
          values.push(node.layers.mask, Number(node.layers.isEnabled(31)), Number(peer.test(held)));
          node.layers.enable(0);
          values.push(held.mask, Number(held.test(peer)));
          held.toggle(33);
          node.layers.disable(-1);
          values.push(held.mask, Number(held === node.layers));
          node.layers.mask = 13.5;
          values.push(held.mask, Number(held.isEnabled(2)), peer.mask);
          if (sample.isObject3D) {
            const clone = node.clone();
            values.push(Number(clone.layers !== held), clone.layers.mask);
            clone.layers.disableAll();
            values.push(held.mask, clone.layers.mask);
          }
          held.enableAll();
          values.push(node.layers.mask, peer.mask);
          return new ObservedEffect(values);
        }
        if (sample.isObject3D && (field === "rotation" || field === "quaternion"))
          return objectOrientationEffect(ns, className, target, field, measure);
        if (spotLights.has(className) && (field === "map" || field === "iesMap")) {
          const { Texture } = ns as typeof import("three");
          const peer = receiver(ns, className);
          const first = new Texture(),
            second = new Texture();
          const other = field === "map" ? "iesMap" : "map";
          const initial = measure(() => target[field], target);
          if (className === "IESSpotLight") target[other] = second;
          target[field] = first;
          const held = target[field] as import("three").Texture;
          held.name = "retained";
          const values = [
            Number(initial === null),
            Number(held === first),
            Number(target[field] === held),
            Number(first.name === "retained"),
            Number(peer[field] === null),
            Number(target[other] === second),
          ];
          target[field] = second;
          values.push(Number(target[field] === second), Number(held === first));
          target[field] = undefined;
          values.push(Number(target[field] === undefined));
          target[field] = null;
          return new ObservedEffect([
            ...values,
            Number(target[field] === null),
            Number(target[other] === second),
            Number(peer[field] === null),
          ]);
        }
        if (className === "ClippingGroup" && field === "clippingPlanes") {
          const { Frustum, Plane } = ns as typeof import("three/webgpu");
          const group = target as unknown as import("three/webgpu").ClippingGroup;
          const held = measure(() => group.clippingPlanes, target) as typeof group.clippingPlanes;
          const initial = held.length;
          const frustum = new Frustum();
          const first = frustum.planes[0] as import("three/webgpu").Plane;
          first.constant = 7;
          const second = new Plane();
          held.push(first, second);
          const values = [
            initial,
            Number(held === group.clippingPlanes),
            group.clippingPlanes.length,
            Number(group.clippingPlanes[0] === first),
            Number(group.clippingPlanes[1] === second),
          ];
          held.length = 3;
          values.push(Number(group.clippingPlanes === held), Number(2 in group.clippingPlanes));
          held[2] = first;
          values.push(Number(group.clippingPlanes[2] === first));
          held.splice(1, 2, second);
          values.push(group.clippingPlanes.length, Number(group.clippingPlanes[1] === second));
          const next = [second];
          group.clippingPlanes = next;
          held.pop();
          const replaced = group.clippingPlanes[0] === second;
          next.push(first);
          first.constant = -11;
          const current = group.clippingPlanes;
          const stored = current[1];
          if (stored) stored.normal.x = -19;
          return new ObservedEffect([
            ...values,
            Number(replaced),
            Number(current === next),
            current.length,
            Number(current[1] === first),
            current[1]?.constant ?? Number.NaN,
            Number(stored instanceof Plane),
            Number(stored?.normal === first.normal),
            frustum.planes[0]?.normal.x ?? Number.NaN,
          ]);
        }
        if (
          sample.isMaterial &&
          /^(clipIntersection|clipShadows|dithering|precision|allowOverride|depthFunc)$/u.test(
            field,
          )
        ) {
          const initial = measure(() => target[field], target);
          const [changed, written, edited] =
            field === "precision"
              ? ["highp", "mediump", "lowp"]
              : field === "depthFunc"
                ? [0, 7, 5]
                : [!value, !value, value];
          // Bare NodeMaterial has no parameters object. Exercise the setter directly there.
          const source =
            className === "NodeMaterial"
              ? receiver(ns, className)
              : neu(ns, className, { [field]: changed });
          if (className === "NodeMaterial") source[field] = changed;
          const values = [
            Number(initial === value),
            Number(source[field] === changed),
            Number(target[field] === value),
            Number(Object.keys(source).includes(field)),
          ];
          source[field] = value;
          values.push(Number(source[field] === value));
          source[field] = written;
          const clone = (source.clone as Fn).call(source) as Obj;
          const copied = (target.copy as Fn).call(target, source);
          values.push(
            Number(copied === target),
            Number(clone !== source && clone !== target),
            Number(source[field] === written),
            Number(clone[field] === written),
            Number(target[field] === written),
          );
          source[field] = value;
          values.push(
            Number(source[field] === value),
            Number(clone[field] === written),
            Number(target[field] === written),
          );
          clone[field] = edited;
          values.push(
            Number(clone[field] === edited),
            Number(target[field] === written),
            Number(source.version),
            Number(clone.version),
            Number(target.version),
          );
          if (field === "depthFunc") {
            for (let mode = 0; mode <= 7; mode++) {
              source[field] = mode;
              values.push(Number(source[field] === mode), Number(source.version));
            }
          }
          return new ObservedEffect(values);
        }
        if (
          sample.isMaterial &&
          /^(wireframeLine(width|cap|join)|linewidth|linecap|linejoin)$/u.test(field)
        ) {
          const initial = measure(() => target[field], target);
          const [override, edited] =
            field === "wireframeLinewidth" || field === "linewidth"
              ? [2.5, 4.25]
              : field.endsWith("cap")
                ? ["butt", "square"]
                : ["bevel", "miter"];
          const source = neu(ns, className, { [field]: override });
          const values = [
            Number(initial === value),
            Number(source[field] === override),
            Number(target[field] === value),
          ];
          source[field] = edited;
          const clone = (source.clone as Fn).call(source) as Obj;
          const copied = (target.copy as Fn).call(target, source);
          values.push(
            Number(copied === target),
            Number(clone !== source && clone !== target),
            Number(source[field] === edited),
            Number(clone[field] === edited),
            Number(target[field] === edited),
          );
          clone[field] = override;
          source[field] = value;
          values.push(
            Number(source[field] === value),
            Number(clone[field] === override),
            Number(target[field] === edited),
            Number(source.version),
            Number(clone.version),
            Number(target.version),
          );
          return new ObservedEffect(values);
        }
        if (sample.isMaterial && field.startsWith("stencil")) {
          const initial = measure(() => target[field], target);
          const options: Record<string, boolean | number> = {
            stencilWriteMask: 0x1234,
            stencilFunc: 514,
            stencilRef: -7,
            stencilFuncMask: 0x5a,
            stencilFail: 7681,
            stencilZFail: 34055,
            stencilZPass: 5386,
            stencilWrite: true,
          };
          if (!Object.hasOwn(options, field)) throw Error(`Unhandled stencil field ${field}`);
          const source =
            className === "NodeMaterial"
              ? receiver(ns, className)
              : neu(ns, className, { ...options });
          if (className === "NodeMaterial") Object.assign(source, options);
          const written = options[field];
          const intact = (object: Obj) =>
            Number(Object.entries(options).every(([key, expected]) => object[key] === expected));
          const values = [
            Number(initial === value),
            Number(target[field] === value),
            Number(Object.keys(source).includes(field)),
            Number(source[field] === written),
            intact(source),
          ];
          source[field] = value;
          values.push(Number(source[field] === value));
          source[field] = written;
          const clone = (source.clone as Fn).call(source) as Obj;
          const copied = (target.copy as Fn).call(target, source);
          values.push(
            Number(copied === target),
            Number(clone !== source && clone !== target),
            intact(source),
            intact(clone),
            intact(target),
          );
          source[field] = value;
          values.push(Number(source[field] === value), intact(clone), intact(target));
          clone[field] = value;
          values.push(
            Number(clone[field] === value),
            intact(target),
            Number(source.version),
            Number(clone.version),
            Number(target.version),
          );
          return new ObservedEffect(values);
        }
        if (sample.isMaterial && field === "blendAlpha") {
          const initial = measure(() => target.blendAlpha, target);
          const source =
            className === "NodeMaterial"
              ? receiver(ns, className)
              : neu(ns, className, { blendAlpha: 0.375 });
          if (className === "NodeMaterial") source.blendAlpha = 0.375;
          const values = [
            Number(initial === value),
            Number(source.blendAlpha === 0.375),
            Number(target.blendAlpha === value),
          ];
          source.blendAlpha = -0.25;
          const clone = (source.clone as Fn).call(source) as Obj;
          const copied = (target.copy as Fn).call(target, source);
          values.push(
            Number(copied === target),
            Number(clone !== source && clone !== target),
            Number(source.blendAlpha === -0.25),
            Number(clone.blendAlpha === -0.25),
            Number(target.blendAlpha === -0.25),
          );
          source.blendAlpha = 1.75;
          clone.blendAlpha = 0;
          return new ObservedEffect([
            ...values,
            Number(source.blendAlpha === 1.75),
            Number(clone.blendAlpha === 0),
            Number(target.blendAlpha === -0.25),
            Number(source.version),
            Number(clone.version),
            Number(target.version),
          ]);
        }
        if (sample.isBufferGeometry && field === "attributes")
          return attributeSlotEffect(ns, target, field, [], () =>
            measure(() => target.attributes, target),
          );
        if (sample.isBufferGeometry && field === "groups")
          return groupFieldEffect(ns, className, target, measure);
        if (sample.isBufferGeometry && field === "morphAttributes")
          return morphFieldEffect(ns, className, target, measure);
        if (sample.isBufferGeometry && field === "drawRange") {
          const geometry = target as unknown as import("three").BufferGeometry;
          const { range, values } = measure(() => {
            const range = geometry.drawRange;
            return {
              range,
              values: [range.start, Number(range.count === Number.POSITIVE_INFINITY)],
            };
          }, target) as { range: typeof geometry.drawRange; values: number[] };
          const other = receiver(ns, className) as unknown as import("three").BufferGeometry;
          values.push(Number(range === geometry.drawRange), Number(range === other.drawRange));
          range.start = 3;
          values.push(
            geometry.drawRange.start,
            Number(geometry.drawRange.count === Number.POSITIVE_INFINITY),
          );
          range.count = 6;
          values.push(
            geometry.drawRange.start,
            geometry.drawRange.count,
            other.drawRange.start,
            Number(other.drawRange.count === Number.POSITIVE_INFINITY),
          );
          geometry.setDrawRange(4, 7);
          values.push(range.start, range.count, Number(range === geometry.drawRange));
          return new ObservedEffect(values);
        }
        if (className === "DataArrayTexture" && field === "layerUpdates") {
          const held = measure(() => target.layerUpdates, target, "version") as Set<number>;
          const peer = receiver(ns, className);
          const values = layerState(target, held);
          held.add(2).add(1).add(2);
          values.push(...layerState(target, held), ...layerState(peer, held));
          held.delete(2);
          values.push(...layerState(target, held));
          held.clear();
          return new ObservedEffect([...values, ...layerState(target, held)]);
        }
        if (sample.isTexture && (field === "renderTarget" || field === "isRenderTargetTexture")) {
          const initial = measure(() => target[field], target);
          const owner = neu(ns, "RenderTarget", 2, 3);
          const other = neu(ns, "RenderTarget", 4, 5);
          const before = Number(target.version);
          target.renderTarget = owner;
          const values = [
            Number(initial === value),
            Number(target.renderTarget === owner),
            Number(target.isRenderTargetTexture === false),
          ];
          target.isRenderTargetTexture = true;
          const clone = (target.clone as Fn).call(target) as Obj;
          const dst = receiver(ns, className);
          const returned = (dst.copy as Fn).call(dst, target);
          target.renderTarget = other;
          target.isRenderTargetTexture = false;
          (owner.dispose as Fn).call(owner);
          (clone.dispose as Fn).call(clone);
          values.push(
            Number(target.renderTarget === other),
            Number(target.isRenderTargetTexture === false),
            Number(clone !== target),
            Number(clone.renderTarget === owner),
            Number(clone.isRenderTargetTexture === true),
            Number(returned === dst),
            Number(dst.renderTarget === owner),
            Number(dst.isRenderTargetTexture === true),
            Number(target.version) - before,
          );
          clone.renderTarget = null;
          values.push(
            Number(clone.renderTarget === null),
            Number(clone.isRenderTargetTexture === true),
            Number(dst.renderTarget === owner),
          );
          if (className === "DepthTexture") {
            target.renderTarget = null;
            const image = target.image as Obj;
            const { width, height, depth } = image;
            const version = Number(target.version);
            const sourceVersion = Number((target.source as Obj).version);
            const observeDepth = () => {
              values.push(
                Number(target.image === image),
                Number(image.width === width),
                Number(image.height === height),
                Number(image.depth === depth),
                Number(target.version) - version,
                Number((target.source as Obj).version) - sourceVersion,
              );
            };
            owner.depthTexture = target;
            observeDepth();
            other.depthTexture = target;
            observeDepth();
            (other.setSize as Fn).call(other, 6, 7);
            observeDepth();
            (owner.setSize as Fn).call(owner, 8, 9);
            observeDepth();
            values.push(
              Number(target.renderTarget === owner),
              Number(target.isRenderTargetTexture === false),
            );
            other.depthTexture = null;
            values.push(Number(target.renderTarget === owner));
            owner.depthTexture = null;
            values.push(Number(target.renderTarget === null));
            observeDepth();
            const configured = neu(ns, "RenderTarget", 10, 11, { depthTexture: target });
            values.push(
              Number(configured.depthTexture === target),
              Number(target.renderTarget === configured),
            );
            observeDepth();
            configured.depthTexture = null;
            values.push(Number(target.renderTarget === null));
          }
          return new ObservedEffect(values);
        }
        if (sample.isTexture && field === "source") {
          const texture = target as unknown as import("three").Texture;
          const held = measure(() => texture.source, target) as typeof texture.source & {
            isTextureSource: boolean;
          };
          const peer = receiver(ns, className) as unknown as import("three").Texture;
          const version = texture.version;
          const initial = held.version;
          const values = [
            Number(held === texture.source),
            Number(held !== peer.source),
            Number(held.isTextureSource === true),
            Number(held.dataReady === true),
            initial,
          ];
          held.dataReady = false;
          held.needsUpdate = true;
          values.push(
            Number(!texture.source.dataReady),
            Number(peer.source.dataReady),
            texture.source.version - initial,
            texture.version - version,
          );
          texture.needsUpdate = true;
          values.push(
            Number(held === texture.source),
            held.version - initial,
            texture.version - version,
          );
          const clone = texture.clone();
          values.push(
            Number(held === clone.source),
            Number(clone.source.dataReady),
            clone.source.version,
            held.version,
          );
          held.dataReady = true;
          values.push(Number(texture.source.dataReady), Number(clone.source.dataReady));
          return new ObservedEffect(values);
        }
        if (field === "envMapRotation" && /^Mesh(Lambert|Phong)(Node)?Material$/u.test(className)) {
          const { Euler } = ns as typeof import("three");
          const mat = target as unknown as import("three").MeshPhongMaterial;
          const held = measure(() => mat.envMapRotation, target, "id") as typeof mat.envMapRotation;
          const values = [
            Number(held instanceof Euler),
            Number(held.isEuler),
            Number(held === mat.envMapRotation),
            held.x,
            held.y,
            held.z,
            Number(held.order === "XYZ"),
          ];
          held.set(0.125, -0.25, 0.5, "ZYX");
          const other = mat.clone().envMapRotation;
          values.push(
            Number(other !== held),
            other.x,
            other.y,
            other.z,
            Number(other.order === "ZYX"),
          );
          held.z = 0.875;
          return new ObservedEffect([...values, mat.envMapRotation.z, other.z]);
        }
        if (sample.isMaterial && field === "blendColor") {
          const { Color } = ns as typeof import("three");
          const material = target as unknown as import("three").Material;
          const held = measure(() => material.blendColor, target) as typeof material.blendColor;
          const values = [
            Number(held instanceof Color),
            Number(held.isColor),
            Number(held === material.blendColor),
            held.r,
            held.g,
            held.b,
          ];
          const tint = new Color().setRGB(0.25, 0.5, 0.75);
          const source = (className === "NodeMaterial"
            ? receiver(ns, className)
            : neu(ns, className, { blendColor: tint })) as unknown as typeof material;
          if (className === "NodeMaterial") source.setValues({ blendColor: tint });
          const color = source.blendColor;
          tint.r = 0;
          values.push(
            Number(color !== held && color !== tint),
            color.r,
            color.g,
            color.b,
            Number(color.setRGB(0.875, 0.625, 0.375) === color),
          );
          source.blendColor.g = 1.25;
          const clone = source.clone();
          const result = material.copy(source);
          values.push(
            Number(result === material),
            Number(material.blendColor === held),
            Number(clone !== source && clone !== material),
            Number(clone.blendColor !== color && clone.blendColor !== held),
            Number(source.blendColor === color),
            color.r,
            color.g,
            color.b,
            held.r,
            held.g,
            held.b,
            clone.blendColor.r,
            clone.blendColor.g,
            clone.blendColor.b,
          );
          color.b = -2;
          clone.blendColor.r = 3;
          material.setValues({ blendColor: 0xff00ff });
          return new ObservedEffect([
            ...values,
            Number(held === material.blendColor),
            held.r,
            held.g,
            held.b,
            color.r,
            color.b,
            clone.blendColor.r,
            clone.blendColor.b,
            material.version,
            source.version,
            clone.version,
          ]);
        }
        if (sample.isTexture && (field === "offset" || field === "repeat" || field === "center")) {
          const texture = target as unknown as import("three").Texture;
          const held = measure(() => texture[field], target) as import("three").Vector2;
          const version = texture.version;
          const values = [
            Number(held === texture[field]),
            Number(held.isVector2 === true),
            held.x,
            held.y,
          ];
          if (field === "center") texture.repeat.set(2, 3);
          const set = held.set(0.25, -0.5);
          texture.updateMatrix();
          values.push(
            Number(set === held),
            texture[field].x,
            texture[field].y,
            ...texture.matrix.elements,
            texture.version - version,
          );
          const clone = texture.clone();
          values.push(Number(held !== clone[field]), clone[field].x, clone[field].y);
          clone[field].x = 0.75;
          texture[field].y = 0.125;
          values.push(
            held.x,
            held.y,
            clone[field].x,
            clone[field].y,
            Number(held === texture[field]),
          );
          return new ObservedEffect(values);
        }
        if (
          sample.isTexture &&
          /^(channel|internalFormat|matrixAutoUpdate|normalized|mipmapsAutoUpdate|premultiplyAlpha|isArrayTexture|isPMREMTexture)$/u.test(
            field,
          )
        ) {
          const initial = measure(() => target[field], target);
          const source = target.source as Obj;
          const changed = field === "channel" ? 2 : field === "internalFormat" ? "RGBA8" : !value;
          const version = Number(target.version);
          const sourceVersion = Number(source.version);
          const values = [Number(initial === value)];
          for (const next of [changed, value, changed]) {
            target[field] = next;
            values.push(
              Number(target[field] === next),
              Number(target.version) - version,
              Number(source.version) - sourceVersion,
            );
          }
          const clone = (target.clone as Fn).call(target) as Obj;
          const clonedVersion = Number(clone.version);
          values.push(Number(clone !== target), Number(clone[field] === changed));
          target[field] = value;
          values.push(Number(target[field] === value), Number(clone[field] === changed));
          clone[field] = value;
          target[field] = changed;
          values.push(
            Number(target[field] === changed),
            Number(clone[field] === value),
            Number(target.version) - version,
            Number(clone.version) - clonedVersion,
          );
          return new ObservedEffect(values);
        }
        if (className === "FramebufferTexture" && field === "mipmaps") {
          const held = measure(() => target.mipmaps, target) as object[];
          if (!Array.isArray(held)) return held;
          const peer = receiver(ns, className);
          const level = { width: 2, height: 1, data: new Uint8Array(8) };
          const second = { width: 1, height: 1, data: new Uint8Array(4) };
          const initial = held.length;
          held.push(level, second, level);
          const clone = (target.clone as Fn).call(target) as Obj;
          const prior = peer.mipmaps;
          (peer.copy as Fn).call(peer, target);
          const copied = peer.mipmaps as object[];
          const cloned = clone.mipmaps as object[];
          held.length = 0;
          const replacement = [second];
          target.mipmaps = replacement;
          return new ObservedEffect([
            initial,
            Number(target.mipmaps === replacement),
            Number(prior !== copied),
            Number(copied !== cloned),
            Number(copied === peer.mipmaps),
            Number(cloned === clone.mipmaps),
            ...[copied, cloned].flatMap((list) => [
              list.length,
              Number(list[0] === level),
              Number(list[1] === second),
              Number(list[2] === level),
            ]),
          ]);
        }
        if (className === "FramebufferTexture" && field === "onUpdate") {
          const first = measure(() => target.onUpdate, target);
          const peer = receiver(ns, className);
          let calls = 0;
          const callback = () => ++calls;
          const retained = () => ++calls;
          target.onUpdate = callback;
          peer.onUpdate = retained;
          target.needsUpdate = true;
          const clone = (target.clone as Fn).call(target) as Obj;
          (peer.copy as Fn).call(peer, target);
          const values = [
            Number(first === null),
            Number(target.onUpdate === callback),
            Number(peer.onUpdate === retained),
            Number(clone.onUpdate === null),
          ];
          target.onUpdate = null;
          return new ObservedEffect([...values, Number(target.onUpdate === null), calls]);
        }
        if (sample.isTexture && field === "unpackAlignment") {
          const texture = target as unknown as import("three").Texture;
          const initial = measure(() => texture.unpackAlignment, target);
          const original = texture.version;
          const before = texture.source.version;
          const values = [Number(initial === value)];
          for (const size of [1, 2, 4, 8]) {
            texture.unpackAlignment = size;
            values.push(
              Number(texture.unpackAlignment === size),
              texture.version - original,
              texture.source.version - before,
            );
          }
          const clone = texture.clone();
          const copiedVersion = clone.version;
          const sharedVersion = texture.source.version;
          const copySourceVersion = clone.source.version;
          values.push(Number(clone !== texture), Number(clone.unpackAlignment === 8));
          texture.unpackAlignment = 2;
          values.push(Number(texture.unpackAlignment === 2), Number(clone.unpackAlignment === 8));
          clone.unpackAlignment = 1;
          values.push(
            Number(texture.unpackAlignment === 2),
            Number(clone.unpackAlignment === 1),
            texture.version - original,
            clone.version - copiedVersion,
            texture.source.version - sharedVersion,
            clone.source.version - copySourceVersion,
          );
          return new ObservedEffect(values);
        }
        if ((className === "Matrix3" || className === "Matrix4") && field === "elements") {
          const held = measure(() => target.elements) as number[];
          const matrix = target as unknown as import("three").Matrix3 | import("three").Matrix4;
          const peer = receiver(ns, className).elements as number[];
          const values = [Number(held === matrix.elements), Number(held !== peer), ...held];
          held[1] = 7;
          matrix.elements[2] = -2;
          values.push(...held, ...matrix.elements, ...peer);
          matrix.identity();
          return new ObservedEffect([...values, Number(held === matrix.elements), ...held]);
        }
        if (sample.isObject3D && (field === "matrix" || field === "matrixWorld"))
          return objectMatrixEffect(ns, target, field, measure);
        if (sample.isObject3D && (field === "position" || field === "scale" || field === "up"))
          return objectVectorEffect(ns, className, target, field, measure);
        const result = measure(() => target[field]);
        if (sample.isBufferGeometry && field === "parameters") {
          const params = result as Obj;
          const values = geometryParameters(params);
          const other = receiver(ns, className);
          const mark = {};
          params.marker = mark;
          values.push(
            Number(target.parameters === params),
            Number(other.parameters === params),
            Number((target.parameters as Obj).marker === mark),
            Number((other.parameters as Obj).marker === undefined),
          );
          const cloned = (target.clone as Fn).call(target) as Obj;
          (other.copy as Fn).call(other, target);
          for (const copy of [cloned, other]) {
            const copied = copy.parameters as Obj;
            values.push(Number(copied !== params), Number(copied.marker === mark));
            copied.marker = undefined;
            values.push(Number(params.marker === mark));
          }
          return new ObservedEffect(values);
        }
        if (field === "type" && (className === "BatchedMesh" || className === "InstancedMesh")) {
          // Three exposes "Mesh" but lookup must still return the original specialized wrapper.
          const matches = (target.getObjectsByProperty as Fn).call(target, "type", value) as Obj[];
          return new ObservedEffect([
            Number(result === value),
            Number(target.isMesh === true),
            Number(target[`is${className}`] === true),
            matches.length,
            Number(matches[0] === target),
          ]);
        }
        if (
          (className === "BatchedMesh" && field === "geometry") ||
          (field === "material" && (className === "BatchedMesh" || className === "QuadMesh"))
        ) {
          if (!result || typeof result !== "object") return result;
          const resource = result as Obj;
          const other = receiver(ns, className);
          const material = field === "material";
          const expectedType = material ? "MeshBasicMaterial" : "BufferGeometry";
          const values = [
            Number(resource.type === expectedType),
            Number(resource[`is${expectedType}`] === true),
            Number(resource === target[field]),
            Number(resource === other[field]),
            Number(resource.name === ""),
            material ? Number(resource.opacity === 1) : Number(resource.index === null),
          ];
          resource.name = "assigned";
          values.push(
            Number((target[field] as Obj).name === "assigned"),
            Number((other[field] as Obj).name === ""),
          );
          return new ObservedEffect(values);
        }
        if (field === "morphTargetInfluences" || field === "morphTargetDictionary") {
          const values = [Number(field in target), Number(result === undefined)];
          const entry = field === "morphTargetInfluences" ? "0" : "first";
          target[field] = field === "morphTargetInfluences" ? [0.5] : { first: 1 };
          const current = target[field] as Record<string, number>;
          values.push(current[entry] ?? -1);
          current[entry] = 2;
          values.push((target[field] as Record<string, number>)[entry] ?? -1);
          return new ObservedEffect(values);
        }
        if (sample.isTexture && field === "updateRanges" && Array.isArray(result)) {
          const texture = target as unknown as import("three").Texture;
          const other = receiver(ns, className);
          const initial = result.length;
          texture.addUpdateRange(4, 9);
          const present = 0 in result;
          const record = result[0];
          texture.clearUpdateRanges();
          return new ObservedEffect([
            initial,
            Number(present),
            record?.start ?? -1,
            record?.count ?? -1,
            Number(0 in result),
            result.length,
            Number(result === texture.updateRanges),
            Number(result !== other[field]),
          ]);
        }
        if (field === "userData" && result && typeof result === "object") {
          const other = receiver(ns, className);
          const initial = Object.keys(result).length;
          const value = { amount: 7 };
          (result as Obj).entry = value;
          const held = target[field] as Obj;
          const isolated = other[field] as Obj;
          const replacement = { value };
          target[field] = replacement;
          return new ObservedEffect([
            initial,
            Number(Object.getPrototypeOf(result) === Object.prototype),
            Number(result === held),
            Number(held.entry === value),
            Number(result !== isolated),
            Number(isolated.entry === undefined),
            Number(target[field] === replacement),
          ]);
        }
        if (sample.isObject3D && field === "animations" && Array.isArray(result)) {
          const other = receiver(ns, className);
          const clip = neu(ns, "AnimationClip", "idle", 1, []);
          const initial = result.length;
          result.push(clip);
          const held = target[field] as unknown[];
          const isolated = other[field] as unknown[];
          return new ObservedEffect([
            initial,
            Number(result === held),
            held.length,
            Number(held[0] === clip),
            Number(isolated !== held),
            isolated.length,
          ]);
        }
        if (sample.isTexture && field === "matrix" && result) {
          const matrix = result as import("three").Matrix3;
          return new ObservedEffect([
            Number(matrix === target[field]),
            Number(matrix.isMatrix3),
            ...Array.from(matrix.elements),
          ]);
        }
        return result;
      },
    });
    if (sample.isMaterial && field === "blendColor")
      cases.push({
        owner: className,
        id: `${className}.blendColor = Color`,
        run(ns, measure) {
          const { Color } = ns as typeof import("three");
          const target = receiver(ns, className);
          const material = target as unknown as import("three").Material;
          const old = material.blendColor;
          const next = new Color().setRGB(0.125, 0.25, 0.5);
          measure(() => {
            material.blendColor = next;
          }, target);
          const current = material.blendColor;
          next.r = 0.75;
          current.g = 0.875;
          return new ObservedEffect([
            Number(current === next),
            Number(current !== old),
            Number(current === material.blendColor),
            old.r,
            old.g,
            old.b,
            current.r,
            current.g,
            current.b,
            next.g,
            material.version,
          ]);
        },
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
      run: (ns, measure) => {
        const target = receiver(ns, className);
        measure(() => {
          target[field] = kind === "number" ? (value === 1 ? 2 : 1) : !value;
        });
        if (className === "FramebufferTexture" && (field === "type" || field === "format")) {
          const values = [
            Number(target[field]),
            Number(target.version),
            Number((target.source as Obj).version),
          ];
          target[field] = field === "type" ? 1016 : 1028;
          const clone = (target.clone as Fn).call(target) as Obj;
          const peer = receiver(ns, className);
          (peer.copy as Fn).call(peer, target);
          target[field] = value;
          return new ObservedEffect([
            ...values,
            Number(target[field]),
            Number(clone[field]),
            Number(peer[field]),
            Number(target.version),
          ]);
        }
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

type Harmonics = import("three").SphericalHarmonics3;

function seededSH(ns: Ns, seed: number) {
  const sh = neu(ns, "SphericalHarmonics3") as unknown as Harmonics;
  sh.coefficients.forEach((v, i) => v.set(seed + i, seed * (i + 1), i * i - seed));
  return sh;
}

function shValues(sh: Harmonics) {
  const vectors = sh.coefficients;
  return [
    Number(sh.isSphericalHarmonics3 === true),
    Number(sh.coefficients === vectors),
    vectors.length,
    new Set(vectors).size,
    ...vectors.flatMap((v) => [Number(v.isVector3 === true), v.x, v.y, v.z]),
  ];
}

function heldSH(sh: Harmonics) {
  const array = sh.coefficients;
  const held = [...array];
  return (after: Harmonics) => [
    Number(sh === after),
    Number(array === after.coefficients),
    ...held.map((v, i) => Number(v === after.coefficients[i])),
    ...shValues(after),
  ];
}

function harmonicSetCases(): ICase[] {
  const owner = "SphericalHarmonics3";
  return (["foreign", "self", "valid", 0, 2, 8] as const).map((kind) => ({
    owner,
    id: `${owner}.set(Vector3[${typeof kind === "number" ? kind : 9}]) [${kind} coefficients]`,
    run(ns, measure) {
      const dest = seededSH(ns, -3);
      const source = kind === "self" ? dest : seededSH(ns, 7);
      if (kind === "self" || kind === "foreign") source.fromArray([1, Number.NaN, 3, 4]);
      if (kind === "valid" || kind === 2) dest.fromArray([11, 13, 17, 19]);
      const input =
        typeof kind === "number" ? source.coefficients.slice(0, kind) : source.coefficients;
      const held = heldSH(dest);
      const original = heldSH(source);
      const snapshot = () =>
        [...held(dest), ...dest.toArray(), ...original(source), ...source.toArray()].flatMap(
          (n) => [Number(n === undefined), Number(Number.isNaN(n)), Number.isFinite(n) ? n : 0],
        );
      let result: unknown;
      let failed = false;
      try {
        result = measure(() => dest.set(input), dest as unknown as Obj, "isSphericalHarmonics3");
      } catch (error) {
        // r188 copies the available prefix before it reads the first absent vector.
        if (typeof kind !== "number" || !(error instanceof TypeError)) throw error;
        failed = true;
      }
      const values = [Number(failed), Number(result === dest), ...snapshot()];
      source.coefficients[0]?.set(41, 43, 47);
      return new ObservedEffect([...values, ...snapshot()]);
    },
  }));
}

function harmonicCases(): ICase[] {
  const owner = "SphericalHarmonics3";
  const cases: ICase[] = [
    ...harmonicSetCases(),
    {
      id: "new SphericalHarmonics3()",
      owner,
      run(ns, measure) {
        const sh = measure(() => neu(ns, owner)) as Harmonics;
        const peer = neu(ns, owner) as unknown as Harmonics;
        const before = shValues(sh);
        sh.coefficients[4]?.set(-10, 20, 5);
        return new ObservedEffect([
          Number(sh.constructor === ns[owner]),
          ...before,
          ...shValues(sh),
          ...shValues(peer),
        ]);
      },
    },
    {
      id: "SphericalHarmonics3.getBasisAt(Vector3, number[])",
      owner,
      run(ns, measure) {
        const { Vector3, SphericalHarmonics3 } = ns as typeof import("three");
        const normal = new Vector3(2 / 7, -3 / 7, 6 / 7);
        const basis = Array<number>(10).fill(51);
        const result = measure(() => SphericalHarmonics3.getBasisAt(normal, basis));
        return new ObservedEffect([
          Number(result === undefined),
          normal.x,
          normal.y,
          normal.z,
          ...basis,
        ]);
      },
    },
  ];
  for (const [method, label] of [
    ["set", "Vector3[9]"],
    ["zero", ""],
    ["add", owner],
    ["addScaledSH", owner + ", -0.5"],
    ["scale", "-0.25"],
    ["lerp", owner + ", 0.375"],
    ["equals", owner],
    ["equals", "equal " + owner],
    ["copy", owner],
    ["clone", ""],
    ["getAt", "Vector3, Vector3"],
    ["getIrradianceAt", "Vector3, Vector3"],
    ["fromArray", "number[]"],
    ["fromArray", "number[], 2"],
    ["fromArray", "Float32Array, 2"],
    ["toArray", ""],
    ["toArray", "number[]"],
    ["toArray", "number[], 2"],
    ["toArray", "Float32Array, 2"],
  ] as const) {
    cases.push({
      id: owner + "." + method + "(" + label + ")",
      owner,
      run(ns, measure) {
        const sh = seededSH(ns, 3);
        const retained = heldSH(sh);
        const other = seededSH(ns, label.startsWith("equal ") ? 3 : -5);
        const { Vector3 } = ns as typeof import("three");
        const normal = new Vector3(2 / 7, -3 / 7, 6 / 7);
        const target = new Vector3(11, 14, 18);
        const numbers = Array.from({ length: 31 }, (_, i) => i * 2 - 19);
        const buffer = label.startsWith("Float") ? new Float32Array(numbers) : numbers;
        const args: Record<string, unknown[]> = {
          set: [other.coefficients],
          zero: [],
          add: [other],
          addScaledSH: [other, -0.5],
          scale: [-0.25],
          lerp: [other, 0.375],
          equals: [other],
          copy: [other],
          clone: [],
          getAt: [normal, target],
          getIrradianceAt: [normal, target],
          fromArray: label.endsWith(", 2") ? [buffer, 2] : [buffer],
          toArray: label.endsWith(", 2") ? [buffer, 2] : label ? [buffer] : [],
        };
        const result = measure(
          () => Reflect.apply(sh[method] as Fn, sh, args[method] ?? []),
          sh as unknown as Obj,
          "coefficients",
        );
        const values = [...retained(sh), ...shValues(other)];
        if (method === "clone") {
          const copy = result as Harmonics;
          values.push(Number(copy.constructor === ns[owner]), ...retained(copy));
          copy.coefficients[8]?.set(11, 13, 15);
          values.push(...shValues(sh), ...shValues(copy));
        } else if (method === "equals")
          values.push(Number(result === true), Number(result === false));
        else if (method === "getAt" || method === "getIrradianceAt")
          values.push(
            Number(result === target),
            target.x,
            target.y,
            target.z,
            normal.x,
            normal.y,
            normal.z,
          );
        else if (method === "toArray")
          values.push(
            Number(result === buffer),
            Number(Array.isArray(result)),
            ...Array.from(result as ArrayLike<number>),
            ...buffer,
          );
        else {
          values.push(Number(result === sh));
          if (method === "fromArray") values.push(...buffer);
          other.coefficients[5]?.set(100, 101, 102);
          values.push(...shValues(sh));
        }
        return new ObservedEffect(values);
      },
    });
  }
  return cases;
}

function lightProbeCases(): ICase[] {
  const owner = "LightProbe";
  const cases: ICase[] = [];
  for (const label of ["", "undefined, 0", "SphericalHarmonics3", "SphericalHarmonics3, -2"])
    cases.push({
      id: "new LightProbe(" + label + ")",
      owner,
      run(ns, measure) {
        const { LightProbe } = ns as typeof import("three");
        const sh = seededSH(ns, 4);
        const args: ConstructorParameters<typeof LightProbe> = !label
          ? []
          : label.startsWith("undefined")
            ? [undefined, 0]
            : label.endsWith("-2")
              ? [sh, -2]
              : [sh];
        const light = measure(() => new LightProbe(...args)) as import("three").LightProbe;
        const peer = new LightProbe();
        const held = light.sh;
        const before = shValues(held);
        held.coefficients[3]?.set(40, -1, 2);
        return new ObservedEffect([
          Number(light.constructor === LightProbe),
          Number(light.isLightProbe === true),
          Number(light.isLight === true),
          Number(light.type === owner),
          light.intensity,
          light.color.r,
          light.color.g,
          light.color.b,
          Number(held === light.sh),
          Number(held === sh),
          Number(held !== peer.sh),
          ...before,
          ...shValues(light.sh),
          ...shValues(sh),
          ...shValues(peer.sh),
        ]);
      },
    });
  cases.push({
    id: "LightProbe.sh = SphericalHarmonics3",
    owner,
    run(ns, measure) {
      const { LightProbe } = ns as typeof import("three");
      const light = new LightProbe(seededSH(ns, 3));
      const held = light.sh;
      const replacement = seededSH(ns, 8);
      const ok = measure(() => Reflect.set(light, "sh", replacement), light as unknown as Obj);
      replacement.coefficients[6]?.set(51, 52, 53);
      return new ObservedEffect([
        Number(ok === true),
        Number(light.sh === replacement),
        ...shValues(light.sh),
        ...shValues(held),
      ]);
    },
  });
  for (const copy of [true, false])
    for (const recursive of [undefined, false, true]) {
      const args = [
        copy ? "LightProbe" : "",
        recursive === undefined ? "" : String(recursive),
      ].filter(Boolean);
      cases.push({
        id: "LightProbe." + (copy ? "copy" : "clone") + "(" + args.join(", ") + ") [harmonics]",
        owner,
        run(ns, measure) {
          const { LightProbe, Object3D } = ns as typeof import("three");
          const source = new LightProbe(seededSH(ns, 4), 2.5);
          source.color.setRGB(0.125, 0.25, 0.75);
          source.add(new Object3D());
          const dst = new LightProbe(seededSH(ns, -3));
          const retained = heldSH(copy ? dst.sh : source.sh);
          const flags: [boolean?] = recursive === undefined ? [] : [recursive];
          const result = measure(
            () => (copy ? dst.copy(source, ...flags) : source.clone(...flags)),
            (copy ? dst : source) as unknown as Obj,
          ) as typeof source;
          const values = [
            Number(result === dst),
            Number(result !== source),
            Number(result.constructor === LightProbe),
            Number(result.type === owner),
            result.intensity,
            result.color.r,
            result.color.g,
            result.color.b,
            result.children.length,
            Number(result.children[0] === source.children[0]),
            Number(result.children[0]?.parent === result),
            Number(result.sh !== source.sh),
            ...retained(result.sh),
          ];
          result.sh.coefficients[0]?.set(-11, 5, 0);
          return new ObservedEffect([...values, ...shValues(source.sh), ...shValues(result.sh)]);
        },
      });
    }
  return cases;
}

export function buildCases(upstream: Ns, classes: Map<string, ICatalogClass>) {
  const cases: ICase[] = [];
  const untyped: string[] = [];
  const ungenerated: string[] = [];
  for (const className of Object.keys(upstream).sort()) {
    // CPU-only disposal is safe independently of renderer-dependent target methods.
    if (className === "RenderTarget")
      cases.push({
        id: "RenderTarget.dispose() [two attachments]",
        owner: className,
        run(ns, measure) {
          type Target = import("three").RenderTarget;
          const rt = neu(ns, "RenderTarget", 2, 3, { count: 2 }) as unknown as Target;
          const first = rt.texture;
          const second = rt.textures[1];
          if (!second) throw Error("Missing second attachment");
          const events: number[] = [];
          rt.addEventListener("dispose", function (this: unknown, event) {
            events.push(this === rt && event.target === rt ? 1 : -1);
          });
          first.addEventListener("dispose", () => events.push(2));
          second.addEventListener("dispose", () => events.push(3));
          const result = measure(() => rt.dispose(), rt as unknown as Obj, "width");
          const count = events.length;
          const repeat = rt.dispose();
          const again = events.length;
          first.dispose();
          second.dispose();
          return new ObservedEffect([
            Number(result === undefined),
            Number(repeat === undefined),
            Number(first !== second),
            Number(rt.texture === first),
            Number(rt.textures[0] === first),
            Number(rt.textures[1] === second),
            Number(Reflect.get(first, "renderTarget") === rt),
            Number(Reflect.get(second, "renderTarget") === rt),
            Number(Reflect.get(first, "isRenderTargetTexture") === true),
            Number(Reflect.get(second, "isRenderTargetTexture") === true),
            Number(Reflect.get(second.clone(), "renderTarget") === rt),
            count,
            again,
            events.length,
            ...events,
          ]);
        },
      });
    const sample = upstreamSample(upstream, className);
    if (sample === null) {
      if (typeof upstream[className] === "function" && /^[A-Z]/u.test(className))
        ungenerated.push(`class ${className}`);
      continue;
    }
    if (["BatchedMesh", "ReadbackBuffer", "InstancedMesh"].includes(className)) {
      const label =
        className === "BatchedMesh"
          ? "2, 24, 36"
          : className === "ReadbackBuffer"
            ? "8 bytes"
            : "instanceColor";
      cases.push({
        id: `${className}.dispose() [${label}]`,
        owner: className,
        run(ns, measure) {
          const target =
            className === "BatchedMesh"
              ? neu(ns, className, 2, 24, 36)
              : className === "ReadbackBuffer"
                ? neu(ns, className, 8)
                : receiver(ns, className);
          if (className === "InstancedMesh")
            (target.setColorAt as Fn).call(target, 0, neu(ns, "Color", 0.25, 0.5, 0.75));
          return disposalEffect(ns, className, sample, target, () =>
            measure(
              () => (target.dispose as Fn).call(target),
              target,
              className === "ReadbackBuffer" ? "maxByteLength" : "id",
            ),
          );
        },
      });
    }
    if (shadowLights.has(className))
      for (const stage of ["light", "map"])
        cases.push({
          id: `${className}.dispose() [${stage} listener exception]`,
          owner: className,
          run(ns, measure) {
            const target = receiver(ns, className);
            const light = target as unknown as Disposable;
            const shadow = target.shadow as Obj;
            const map = neu(ns, "RenderTarget", 2, 3);
            const pass = neu(ns, "RenderTarget", 4, 5);
            shadow.map = map;
            shadow.mapPass = pass;
            const owner = stage === "light" ? light : (map as unknown as Disposable);
            const marker = new Error("shadow listener failed");
            const log: number[] = [];
            const thrown: DisposeEvent[] = [];
            const fail = (event: DisposeEvent) => {
              thrown.push(event);
              log.push(1, Number(event.target === owner));
              throw marker;
            };
            owner.addEventListener("dispose", fail);
            for (const [i, value] of [light, map, pass, map.texture, pass.texture].entries()) {
              (value as Disposable).addEventListener("dispose", function (this: unknown, event) {
                log.push(i + 2, Number(this === value && event.target === value));
              });
            }
            const retained = () =>
              log.push(
                Number(thrown[0]?.target === owner),
                Number(target.shadow === shadow),
                Number(shadow.map === map),
                Number(shadow.mapPass === pass),
              );
            try {
              measure(() => light.dispose(), target);
            } catch (error) {
              if (!String(error).includes(marker.message)) throw error;
              log.push(7, Number(error === marker));
            }
            retained();
            owner.removeEventListener("dispose", fail);
            log.push(8, Number(light.dispose() === undefined));
            retained();
            return new ObservedEffect(log);
          },
        });
    if (["BufferGeometry", "BufferAttribute", "Object3D"].includes(className))
      cases.push({
        id: `${className}.dispose() [listener exception]`,
        owner: className,
        run(ns, measure) {
          const target = receiver(ns, className) as unknown as Disposable;
          const marker = new Error("dispose listener failed");
          const log: number[] = [];
          const thrown: DisposeEvent[] = [];
          const fail = (event: DisposeEvent) => {
            thrown.push(event);
            log.push(1, Number(event.target === target));
            throw marker;
          };
          target.addEventListener("dispose", fail);
          target.addEventListener("dispose", () => log.push(2));
          try {
            measure(() => target.dispose());
          } catch (error) {
            if (!String(error).includes(marker.message)) throw error;
            log.push(3, Number(error === marker));
          }
          target.removeEventListener("dispose", fail);
          log.push(
            4,
            Number(thrown[0]?.target === target),
            Number(target.dispose() === undefined),
            Number(thrown[0]?.target === target),
          );
          return new ObservedEffect(log);
        },
      });
    if (className === "LightShadow") {
      for (const copy of [false, true])
        cases.push({
          id: copy ? "LightShadow.copy(LightShadow) [camera]" : "LightShadow.clone() [camera]",
          owner: className,
          run(ns, measure) {
            const { PerspectiveCamera } = ns as typeof import("three");
            const RenderTarget = ns.RenderTarget as new (
              width: number,
              height: number,
            ) => import("three").RenderTarget;
            const camera = new PerspectiveCamera(63, 2, 0.25, 23);
            camera.position.x = 5;
            camera.userData.tag = { value: 7 };
            const child = new PerspectiveCamera();
            child.userData.tag = 13;
            camera.add(child);
            const raw = neu(ns, className, camera);
            const source = raw as unknown as import("three").LightShadow;
            source.map = new RenderTarget(3, 4);
            source.mapPass = new RenderTarget(4, 5);
            source.mapSize.set(17, 19);
            source.mapType = 1016;
            source.intensity = 0.75;
            source.bias = -0.125;
            source.normalBias = 0.25;
            source.radius = 3;
            source.blurSamples = 11;
            source.autoUpdate = false;
            source.needsUpdate = true;
            source.matrix.makeTranslation(1, 2, 3);
            const old = new PerspectiveCamera(37);
            const receiver = copy ? neu(ns, className, old) : raw;
            const target = receiver as unknown as typeof source;
            const before = target.mapSize;
            const retained = new RenderTarget(7, 2);
            if (copy) target.mapPass = retained;
            const slots = raw as Record<string, unknown>;
            const bias = { isNode: true };
            const filter = () => bias;
            const bound = { isNode: true };
            slots.biasNode = bias;
            slots.filterNode = filter;
            slots.shadowNode = { isNode: true };
            if (copy) (receiver as Record<string, unknown>).shadowNode = bound;
            const answer = measure(
              () => (copy ? target.copy(source) : source.clone()),
              receiver,
              "bias",
            ) as typeof source;
            const resultSlots = answer as unknown as Record<string, unknown>;
            slots.biasNode = null;
            slots.filterNode = null;
            const view = answer.camera as import("three").PerspectiveCamera;
            const values = [
              Number(answer !== source),
              Number(answer === target),
              Number(resultSlots.biasNode === bias),
              Number(resultSlots.filterNode === filter),
              Number(resultSlots.shadowNode === (copy ? bound : null)),
              Number(slots.biasNode === null && slots.filterNode === null),
              Number(view !== camera && view !== old && answer.getCamera() === view),
              Number(view instanceof PerspectiveCamera),
              old.fov,
              view.children.length,
              Number(view.children[0] !== child),
              Number(view.children[0]?.userData.tag === 13),
              answer.mapType,
              view.fov,
              view.far,
              view.position.x,
              Number(view.userData.tag !== camera.userData.tag),
              Number((view.userData.tag as { value?: number } | undefined)?.value),
              Number(answer.map === null),
              Number(answer.mapPass === (copy ? retained : null)),
              Number(answer.mapSize === before),
              Number(answer.mapSize !== source.mapSize),
              answer.mapSize.x,
              answer.mapSize.y,
              answer.intensity,
              answer.bias,
              answer.normalBias,
              answer.radius,
              answer.blurSamples,
              Number(answer.autoUpdate),
              Number(answer.needsUpdate),
              ...answer.matrix.elements,
            ];
            view.position.x = 31;
            answer.mapSize.x = 97;
            return new ObservedEffect([...values, camera.position.x, source.mapSize.x]);
          },
        });
      cases.push({
        id: "LightShadow.clone() [orthographic camera]",
        owner: className,
        run(ns, measure) {
          const { OrthographicCamera } = ns as typeof import("three");
          const camera = new OrthographicCamera(-4, 6, 3, -7, 0.5, 37);
          camera.position.set(1, 2, 3);
          const raw = neu(ns, className, camera);
          const shadow = raw as unknown as import("three").LightShadow;
          shadow.mapSize.set(19, 31);
          const copy = measure(() => shadow.clone(), raw, "bias") as typeof shadow;
          const view = copy.camera as import("three").OrthographicCamera;
          if (!shadow.camera) throw Error("LightShadow lost the source camera");
          const values = [
            Number(copy !== shadow),
            Number(copy.constructor === shadow.constructor),
            Number(view !== camera),
            Number(camera === shadow.camera),
            Number(view !== shadow.camera),
            Number(view === copy.getCamera()),
            Number(view instanceof OrthographicCamera),
            view.left,
            view.right,
            view.top,
            view.bottom,
            view.near,
            view.far,
            view.position.x,
            view.position.y,
            view.position.z,
            ...view.projectionMatrix.elements,
            Number(copy.mapSize !== shadow.mapSize),
            copy.mapSize.x,
            copy.mapSize.y,
          ];
          view.position.x = 71;
          copy.mapSize.x = 67;
          return new ObservedEffect([
            ...values,
            camera.position.x,
            shadow.camera.position.x,
            shadow.mapSize.x,
          ]);
        },
      });
      for (const child of [false, true])
        cases.push({
          id: `LightShadow.copy(LightShadow) [circular ${child ? "child" : "camera"} data]`,
          owner: className,
          run(ns, measure) {
            const { PerspectiveCamera } = ns as typeof import("three");
            const camera = new PerspectiveCamera(63);
            const nested = new PerspectiveCamera(41);
            camera.add(nested);
            const raw = (child ? nested : camera).userData;
            raw.self = raw;
            const old = new PerspectiveCamera(37);
            const source = neu(ns, className, camera) as unknown as import("three").LightShadow;
            const target = neu(ns, className, old) as unknown as typeof source;
            source.bias = 0.25;
            source.mapSize.set(7, 9);
            target.bias = 0.75;
            target.mapSize.set(17, 19);
            const held = target.mapSize;
            let circular = false;
            try {
              // The game metadata may reject the copy before the engine runs.
              measure(() => target.copy(source));
            } catch (error) {
              if (!(error instanceof TypeError) || !/circular|cyclic/iu.test(error.message))
                throw error;
              circular = true;
            }
            return new ObservedEffect([
              Number(circular),
              Number(target.camera === old),
              Number(target.getCamera() === old),
              Number(target.mapSize === held),
              target.mapSize.x,
              target.mapSize.y,
              target.bias,
              Number(source.camera === camera),
              Number(camera.children[0] === nested),
              Number(raw.self === raw),
              source.bias,
            ]);
          },
        });
      cases.push({
        id: "new LightShadow(PerspectiveCamera) [state]",
        run(ns, measure) {
          const camera = neu(ns, "PerspectiveCamera");
          const shadow = measure(() => neu(ns, className, camera)) as Obj;
          const other = neu(ns, className);
          const values = [
            Number(shadow.camera === camera),
            Number("userData" in shadow),
            Number((shadow.getCamera as Fn).call(shadow, 7) === camera),
            Number(other.camera === undefined),
            Number((other.getCamera as Fn).call(other) === undefined),
            Number(shadow.mapSize !== other.mapSize),
            Number(shadow.matrix !== other.matrix),
          ];
          shadow.camera = null;
          values.push(Number((shadow.getCamera as Fn).call(shadow) === null));
          shadow.camera = undefined;
          values.push(
            Number(shadow.camera === undefined),
            Number((shadow.getCamera as Fn).call(shadow) === undefined),
          );
          const next = neu(ns, "OrthographicCamera");
          shadow.camera = next;
          shadow.blurSamples = 19;
          shadow.mapType = 1016;
          const size = shadow.mapSize as import("three").Vector2;
          size.set(64, 128);
          return new ObservedEffect([
            ...values,
            Number((shadow.getCamera as Fn).call(shadow) === next),
            Number(shadow.camera === next),
            Number(shadow.mapSize === size),
            size.x,
            size.y,
            (other.mapSize as import("three").Vector2).x,
            Number(shadow.blurSamples),
            Number(other.blurSamples),
            Number(shadow.mapType),
            Number(other.mapType),
          ]);
        },
      });
      cases.push({
        id: "LightShadow.getViewport(0) [live]",
        owner: className,
        run(ns, measure) {
          const raw = neu(ns, className);
          const shadow = raw as unknown as import("three").LightShadow;
          const viewport = measure(() => shadow.getViewport(0), raw, "bias") as NonNullable<
            ReturnType<typeof shadow.getViewport>
          >;
          const values = [viewport.x, viewport.y, viewport.z, viewport.w];
          viewport.set(2, 3, 5, 7);
          const held = shadow.getViewport(0);
          if (!held) throw Error("Missing retained LightShadow viewport");
          return new ObservedEffect([
            ...values,
            Number(held === viewport),
            held.x,
            held.y,
            held.z,
            held.w,
            shadow.getViewportCount(),
            Number(shadow.getViewport(1) === undefined),
          ]);
        },
      });
    }
    if (className === "BundleGroup" || className === "ClippingGroup") {
      cases.push({
        id: `new ${className}()`,
        owner: className,
        run(ns, measure) {
          const { Group, BundleGroup, ClippingGroup } = ns as typeof import("three/webgpu");
          const Type = className === "BundleGroup" ? BundleGroup : ClippingGroup;
          const group = measure(() => new Type()) as InstanceType<typeof Type>;
          const other = new Type();
          const values = [
            Number(group !== other && group.id !== other.id),
            Number(group instanceof Group && group.constructor === Type),
            Number(group.isObject3D && group.isGroup),
            Number(group.type === (className === "BundleGroup" ? "BundleGroup" : "Group")),
            Number(group.parent === null),
            Number(group.children !== other.children),
            group.children.length,
            Number(group.position !== other.position),
            ...group.matrixWorld.elements,
          ];
          if ("isClippingGroup" in group && "isClippingGroup" in other) {
            values.push(
              Number(group.isClippingGroup),
              Number(group.enabled),
              Number(group.clipIntersection),
              Number(group.clipShadows),
              group.clippingPlanes.length,
              Number(group.clippingPlanes !== other.clippingPlanes),
            );
            group.enabled = false;
            values.push(Number(other.enabled));
          } else if ("isBundleGroup" in group && "isBundleGroup" in other) {
            values.push(Number(group.isBundleGroup), Number(group.static), group.version);
            group.needsUpdate = true;
            values.push(group.version, other.version);
          }
          return new ObservedEffect(values);
        },
      });
    }
    if (className === "BundleGroup") {
      cases.push({
        id: "new BundleGroup() [graph]",
        run(ns, measure) {
          const { BundleGroup, Group } = ns as typeof import("three/webgpu");
          const group = measure(() => new BundleGroup()) as InstanceType<typeof BundleGroup>;
          const parent = new Group();
          parent.add(group);
          return new ObservedEffect([
            Number(group.constructor === BundleGroup),
            Number(group instanceof Group),
            Number(
              group.isObject3D === true && group.isGroup === true && group.isBundleGroup === true,
            ),
            Number(group.type === "BundleGroup"),
            Number(group.static === true),
            group.version,
            Number(group.parent === parent && parent.children[0] === group),
            Number(parent.getObjectById(group.id) === group),
            Number("needsUpdate" in group),
            Number("needsUpdate" in parent),
          ]);
        },
      });
      for (const copy of [false, true])
        cases.push({
          id: copy ? "BundleGroup.copy(BundleGroup) [revision]" : "BundleGroup.clone() [revision]",
          owner: className,
          run(ns, measure) {
            const { BundleGroup } = ns as typeof import("three/webgpu");
            const source = new BundleGroup();
            source.static = false;
            source.needsUpdate = true;
            source.needsUpdate = true;
            const child = new BundleGroup();
            child.userData.marker = 19;
            source.add(child);
            const target = copy ? new BundleGroup() : source;
            if (copy) target.needsUpdate = true;
            const before = target.static;
            const result = measure(
              () => (copy ? target.copy(source) : target.clone()),
              target as unknown as Obj,
            ) as typeof source;
            const nested = result.children[0];
            const visited: number[] = [];
            result.traverse((node) => visited.push(node === result ? 1 : node === nested ? 2 : 0));
            child.userData.marker = 31;
            const values = [
              Number(before),
              Number(result === target),
              Number(result !== source),
              Number(result instanceof BundleGroup),
              Number(result.static === false),
              result.version,
              source.version,
              result.children.length,
              Number(nested instanceof BundleGroup && nested !== child),
              Number(nested?.parent === result),
              Number(nested?.userData.marker === 19),
              ...visited,
            ];
            result.needsUpdate = true;
            return new ObservedEffect([...values, result.version, source.version]);
          },
        });
    }
    if (sample.isMaterial && typeof upstream.Plane === "function")
      cases.push(...materialPlaneCases(className));
    if (className === "ClippingGroup") {
      cases.push({
        owner: className,
        id: "ClippingGroup.clippingPlanes = Array<Plane> [sparse]",
        run(ns, measure) {
          const { ClippingGroup, Plane } = ns as typeof import("three/webgpu");
          const group = new ClippingGroup();
          const initial = group.clippingPlanes;
          const first = new Plane();
          const last = new Plane();
          initial.push(first);
          const sparse = new Array<InstanceType<typeof Plane>>(3);
          sparse[2] = last;
          measure(
            () => {
              group.clippingPlanes = sparse;
            },
            group as unknown as Obj,
          );
          initial.pop();
          const held = group.clippingPlanes;
          const values = [
            Number(held === sparse),
            held.length,
            Number(0 in held),
            Number(1 in held),
            Number(held[2] === last),
          ];
          sparse[1] = last;
          values.push(
            Number(group.clippingPlanes === held),
            Number(group.clippingPlanes[1] === last),
            Number(0 in held),
          );
          held[0] = first;
          const filled = group.clippingPlanes;
          last.constant = -13;
          values.push(
            Number(filled === sparse),
            filled.length,
            Number(filled[0] === first),
            Number(filled[1] === last),
            Number(filled[2] === last),
            filled[1]?.constant ?? Number.NaN,
          );
          const empty = new Array<InstanceType<typeof Plane>>(2);
          group.clippingPlanes = empty;
          sparse.pop();
          const current = group.clippingPlanes;
          values.push(
            Number(current === empty),
            current.length,
            Number(0 in current),
            Number(1 in current),
          );
          empty[1] = first;
          empty[0] = last;
          const restored = group.clippingPlanes;
          values.push(
            Number(restored === empty),
            Number(restored[0] === last),
            Number(restored[1] === first),
          );
          return new ObservedEffect(values);
        },
      });
      for (const copy of [false, true])
        cases.push({
          owner: className,
          id: copy
            ? "ClippingGroup.copy(ClippingGroup) [planes]"
            : "ClippingGroup.clone() [planes]",
          run(ns, measure) {
            const { ClippingGroup, Group, Plane } = ns as typeof import("three/webgpu");
            const source = new ClippingGroup();
            const child = new ClippingGroup();
            source.add(child);
            source.enabled = false;
            source.clipIntersection = true;
            source.clipShadows = true;
            const original = new Plane();
            source.clippingPlanes.push(original);
            child.clipShadows = true;
            const receiver = copy ? new ClippingGroup() : source;
            const prior = receiver.clippingPlanes;
            const left = new Plane();
            const right = new Plane();
            if (copy) prior.push(left, right);
            const result = measure(
              () => (copy ? receiver.copy(source) : source.clone()),
              receiver as unknown as Obj,
            ) as typeof source;
            const nested = result.children[0] as typeof child;
            return new ObservedEffect([
              Number(result !== source),
              Number(result === receiver),
              Number(result instanceof Group && result instanceof ClippingGroup),
              Number(result.type === "Group"),
              Number(result.isGroup && result.isClippingGroup),
              Number(result.enabled),
              Number(result.clipIntersection),
              Number(result.clipShadows),
              result.clippingPlanes.length,
              Number(result.clippingPlanes === prior),
              Number(result.clippingPlanes[0] === left),
              Number(result.clippingPlanes[1] === right),
              Number(source.clippingPlanes[0] === original),
              Number(result.clippingPlanes !== source.clippingPlanes),
              Number(
                nested instanceof ClippingGroup && nested !== child && nested.parent === result,
              ),
              Number(nested.clipShadows),
              Number(child.clipShadows),
              Number(source.enabled),
              Number(source.clipIntersection),
              Number(source.clipShadows),
              source.clippingPlanes.length,
            ]);
          },
        });
    }
    if (className === "ProjectorLight")
      for (const aspect of [0, -2, 1.75, null])
        cases.push({
          owner: className,
          id: `${className}.aspect = ${aspect}`,
          run(ns, measure) {
            const light = receiver(ns, className);
            const peer = receiver(ns, className);
            light.aspect = 3;
            measure(() => {
              light.aspect = aspect;
            }, light);
            return new ObservedEffect([
              Number(light.aspect === aspect),
              Number(peer.aspect === null),
            ]);
          },
        });
    if (spotLights.has(className)) {
      cases.push({
        owner: className,
        id: `${className}.copy(self, false) [metadata]`,
        run(ns, measure) {
          const { AnimationClip, Object3D, Texture } = ns as typeof import("three");
          const light = receiver(ns, className) as unknown as import("three").SpotLight;
          const child = new Object3D();
          light.add(child);
          const { target, shadow } = light;
          const map = new Texture(),
            profile = new Texture();
          light.map = map;
          if (className === "IESSpotLight") Reflect.set(light, "iesMap", profile);
          if (className === "ProjectorLight") Reflect.set(light, "aspect", 2.25);
          const clip = new AnimationClip("retained", 1, []);
          type Animated = import("three").Object3D & {
            animations: import("three").AnimationClip[];
          };
          const original = ([light, target, shadow.camera] as Animated[]).map((node, index) => {
            const nested = { tag: 17 + index };
            node.userData = { nested };
            node.animations = [clip];
            return { data: node.userData, nested, clips: node.animations };
          });
          const copied = measure(() => light.copy(light, false), light as unknown as Obj);
          const values = [
            Number(copied === light),
            Number(light.target !== target),
            Number(light.shadow !== shadow),
            Number(light.shadow.camera !== shadow.camera),
            Number(light.map === map),
            Number(Reflect.get(light, "iesMap") === profile),
            Number(Reflect.get(light, "aspect") === 2.25),
            light.children.length,
            Number(light.children[0] === child && child.parent === light),
          ];
          for (const [index, node] of (
            [light, light.target, light.shadow.camera] as Animated[]
          ).entries()) {
            const old = original[index];
            if (!old) throw Error("Missing original light metadata");
            values.push(
              Number(node.userData !== old.data),
              Number(node.userData.nested !== old.nested),
              node.userData.nested?.tag ?? -1,
              Number(node.animations !== old.clips),
              node.animations.length,
              Number(node.animations[0] === clip),
            );
            if (node.userData.nested) node.userData.nested.tag = -9;
            node.animations.length = 0;
            values.push(old.nested.tag, old.clips.length);
          }
          return new ObservedEffect(values);
        },
      });
      for (const part of ["target", "shadow camera"])
        cases.push({
          owner: className,
          id: `${className}.copy(${className}, false) [circular ${part} data]`,
          run(ns, measure) {
            const { Texture } = ns as typeof import("three");
            const source = receiver(ns, className) as unknown as import("three").SpotLight;
            const light = receiver(ns, className) as unknown as typeof source;
            const { target, shadow } = light;
            const camera = shadow.camera;
            const map = new Texture(),
              old = new Texture();
            source.map = map;
            light.map = old;
            if (className === "IESSpotLight") {
              Reflect.set(source, "iesMap", old);
              Reflect.set(light, "iesMap", map);
            }
            if (className === "ProjectorLight") {
              Reflect.set(light, "aspect", 0.5);
              Reflect.set(source, "aspect", 1.75);
            }
            source.position.z = 23;
            source.userData = { nested: { tag: 31 } };
            source.intensity = 7;
            source.decay = 5;
            source.target.position.y = 29;
            source.target.userData = { marker: 41 };
            source.shadow.bias = 0.25;
            target.position.y = -11;
            shadow.bias = 0.75;
            const bad = (part === "target" ? source.target : source.shadow.camera).userData;
            bad.self = bad;
            let circular = false;
            try {
              // The metadata copy can fail after earlier assignments but before later slots.
              measure(() => light.copy(source, false));
            } catch (error) {
              if (!(error instanceof TypeError) || !/circular|cyclic/iu.test(error.message))
                throw error;
              circular = true;
            }
            return new ObservedEffect([
              Number(circular),
              light.position.z,
              light.intensity,
              light.decay,
              light.userData.nested?.tag ?? -1,
              Number(light.userData.nested !== source.userData.nested),
              Number(light.target === target),
              Number(light.target !== source.target),
              light.target.position.y,
              light.target.userData.marker ?? -1,
              Number(light.map === map),
              Number(light.map === old),
              Number(light.shadow === shadow),
              Number(light.shadow.camera === camera),
              Number(shadow.camera === camera),
              light.shadow.bias,
              Number(Reflect.get(light, "iesMap") === map),
              Number(Reflect.get(light, "aspect") === 0.5),
              target.position.y,
              shadow.bias,
              Number(bad.self === bad),
              Number(source.map === map),
              Number(Reflect.get(source, "iesMap") === old),
              source.target.position.y,
              source.shadow.bias,
            ]);
          },
        });
    }
    if (className === "PointLight" || spotLights.has(className) || className === "RectAreaLight")
      for (const power of [0, -2, 11.5])
        cases.push({
          id: `${className}.power = ${power}`,
          owner: className,
          run(ns, measure) {
            const light = receiver(ns, className);
            light.intensity = 2;
            if (className === "RectAreaLight") {
              light.width = 2.5;
              light.height = 7;
            }
            const initial = Number(light.power);
            measure(() => {
              light.power = power;
            }, light);
            const values = [initial, Number(light.power), Number(light.intensity)];
            light.intensity = 3;
            values.push(Number(light.power));
            if (className === "RectAreaLight") {
              light.width = 0;
              light.power = power;
              values.push(
                Number(Number.isNaN(light.power)),
                Number(Number.isNaN(light.intensity)),
                Number(light.intensity === Number.POSITIVE_INFINITY),
                Number(light.intensity === Number.NEGATIVE_INFINITY),
              );
            }
            return new ObservedEffect(values);
          },
        });
    if (/^(?:IndirectStorage|Storage|StorageInstanced)BufferAttribute$/u.test(className))
      cases.push(...storageAttributeCases(className));
    if (className === "InstancedBufferAttribute" || className === "StorageInstancedBufferAttribute")
      cases.push(...divisorCases(className));
    if (sample.isBufferGeometry && typeof upstream.IndirectStorageBufferAttribute === "function")
      cases.push(...indirectCases(className));
    if (className === "DataArrayTexture")
      cases.push({
        owner: className,
        id: "DataArrayTexture.layerUpdates = Set",
        run(ns, measure) {
          const target = receiver(ns, className);
          const prior = target.layerUpdates as Set<number>;
          prior.add(3);
          const external = new Set([2, 0]);
          measure(
            () => {
              target.layerUpdates = external;
            },
            target,
            "version",
          );
          const values = layerState(target, external);
          external.delete(0);
          (target.addLayerUpdate as Fn).call(target, 1);
          values.push(...layerState(target, external), external.size, ...external);
          (target.clearLayerUpdates as Fn).call(target);
          return new ObservedEffect([
            ...values,
            ...layerState(target, external),
            external.size,
            prior.size,
            ...prior,
          ]);
        },
      });
    if (className === "Texture" || className === "DataArrayTexture")
      for (const depth of [1, 3]) {
        const args =
          className === "Texture"
            ? `{ width: 1, height: 1, depth: ${depth} }`
            : `Uint8Array, 1, 1, ${depth}`;
        cases.push({
          owner: className,
          id: `new ${className}(${args}) [array flag]`,
          run(ns, measure) {
            const input =
              className === "Texture"
                ? [{ width: 1, height: 1, depth }]
                : [new Uint8Array(4 * depth), 1, 1, depth];
            const target = measure(() => neu(ns, className, ...input)) as Obj;
            const image = target.image as Obj;
            const flags = () => [
              Number(target.isArrayTexture === true),
              Number(target.isArrayTexture === false),
              Number(target.isPMREMTexture === false),
            ];
            const values = [Number(image.depth), ...flags()];
            image.depth = depth === 1 ? 3 : 1;
            return new ObservedEffect([...values, ...flags()]);
          },
        });
      }
    if (
      (className === "Mesh" || className === "Raycaster") &&
      typeof upstream.BufferGeometry === "function" &&
      typeof upstream.BufferAttribute === "function" &&
      typeof upstream.Mesh === "function" &&
      typeof upstream.MeshBasicMaterial === "function" &&
      typeof upstream.Vector3 === "function"
    )
      cases.push(...retainedGeometryCases(className));
    if (
      (className === "Mesh" || className === "InstancedMesh" || className === "SkinnedMesh") &&
      typeof upstream.BufferGeometry === "function" &&
      typeof upstream.BufferAttribute === "function" &&
      typeof upstream.MeshBasicMaterial === "function" &&
      typeof upstream.Vector3 === "function" &&
      typeof upstream.Raycaster === "function" &&
      (className !== "SkinnedMesh" ||
        (typeof upstream.Bone === "function" && typeof upstream.Skeleton === "function"))
    )
      cases.push(retainedMaterialCase(className));
    if (className === "AnimationClip") {
      for (const mode of [2500, 2501, 0, 2.5, -1]) {
        for (const construct of [false, true])
          cases.push({
            id: construct
              ? `new AnimationClip('mode', 1, [], ${mode})`
              : `AnimationClip.blendMode = ${mode}`,
            owner: className,
            run(ns, measure) {
              const clip = construct
                ? (measure(() => neu(ns, className, "mode", 1, [], mode)) as Obj)
                : neu(ns, className, "mode", 1, []);
              if (!construct)
                measure(
                  () => {
                    clip.blendMode = mode;
                  },
                  clip,
                  "name",
                );
              const clone = (clip.clone as Fn).call(clip) as Obj;
              const saved = (clip.toJSON as Fn).call(clip) as Obj;
              const before = clip.blendMode;
              clip.blendMode = mode === 2500 ? 2501 : 2500;
              return new ObservedEffect([
                Number(Object.is(before, mode)),
                Number(clone !== clip),
                Number(Object.is(clone.blendMode, mode)),
                Number(Object.is(saved.blendMode, mode)),
                Number(Object.is(clip.blendMode, mode === 2500 ? 2501 : 2500)),
              ]);
            },
          });
      }
    }
    if (className === "BatchedMesh")
      cases.push(...batchQueries(), batchCompaction(), batchViews(), batchPicks());
    if (className === "Skeleton") cases.push(skeletonCase("boneMatrices", true));
    if (className === "PerspectiveCamera" || className === "OrthographicCamera")
      for (const copy of [false, true])
        for (const clear of [false, true]) cases.push(cameraReplacement(className, copy, clear));
    const start = cases.length;
    const typedAs = catalogAncestors(classes, upstream[className] as Ctor);
    cases.push(
      ...constructorCases(
        className,
        classes.get(className) ??
          (className === "ProjectorLight" ? classes.get("SpotLight") : undefined),
        ungenerated,
      ),
      ...methodCases(classes, className, typedAs, sample, untyped, ungenerated),
      ...fieldCases(classes, className, typedAs, sample),
    );
    if (className === "LightProbe" || className === "SphericalHarmonics3") {
      // Strengthen matching generic calls in place and retain all other signatures.
      for (const probe of className === "LightProbe" ? lightProbeCases() : harmonicCases()) {
        const index = cases.slice(start).findIndex(({ id }) => id === probe.id);
        if (index === -1) cases.push(probe);
        else cases[start + index] = probe;
      }
    }
  }
  return { cases, untyped, ungenerated };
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
function compareCase(one: ICase, expected: unknown, ns: Ns, measure: Measure): IGap | null {
  try {
    const actual = one.run(ns, measure);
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

export function runCases(cases: readonly ICase[], upstream: Ns, engine: () => Ns, trace?: Trace) {
  const gaps: IGap[] = [];
  const crossings: Record<string, string[]> = {};
  const sites: Record<string, string[]> = {};
  const dispatches: Record<string, { method: string; site: string; setter?: true }> = {};
  const sameReceiver: Record<string, boolean> = {};
  const bodies: Record<string, string[]> = {};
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
      expected = one.run(upstream, direct);
    } catch {
      outcomes[one.id] = "upstream-refused";
      refused += 1;
      continue;
    }
    // Include only the operation. Constructors, argument setup and result reads can cross independently.
    let measured = false;
    const measure: Measure = (call, receiver, identityField = "id") => {
      if (measured) throw Error("Repeated differential measurement");
      measured = true;
      if (!trace) return call();
      trace(true);
      try {
        if (receiver) {
          void receiver[identityField];
          trace(true);
        }
        return call();
      } finally {
        const lines = trace(false).split("\n").filter(Boolean);
        crossings[one.id] = lines.filter((line) => !line.startsWith("@"));
        sameReceiver[one.id] =
          !!receiver &&
          lines
            .find((line) => line.startsWith("@body ") || line.startsWith("@self "))
            ?.startsWith("@self ") === true;
        const first = lines.findIndex((line) => line.startsWith("@self "));
        const call = lines[first - 2];
        const site = lines[first - 1];
        if (
          sameReceiver[one.id] &&
          call?.startsWith("@call ") &&
          site?.startsWith("@site ") &&
          lines.filter((line) => line === call).length === 1 &&
          lines.filter((line) => line === site).length === 1
        ) {
          dispatches[one.id] = { method: call.slice(6), site: site.slice(6) };
        }
        // A setter must be the sole binding, immediately followed by its own implementation.
        if (
          sameReceiver[one.id] &&
          first === 2 &&
          call?.startsWith("@call ") &&
          site?.startsWith("@setsite ") &&
          lines.filter((line) => /^@(call|site|setsite) /u.test(line)).length === 2
        ) {
          dispatches[one.id] = { method: call.slice(6), site: site.slice(9), setter: true };
        }
        bodies[one.id] = lines
          .filter((line) => line.startsWith("@body ") || line.startsWith("@self "))
          .map((line) => line.slice(6));
        sites[one.id] = lines
          .filter((line) => line.startsWith("@site ") || line.startsWith("@setsite "))
          .map((line) => line.slice(line.indexOf(" ") + 1));
      }
    };
    const gap = compareCase(one, expected, ns, measure);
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
  return {
    gaps,
    compared,
    refused,
    outcomes,
    probes,
    crossings,
    sites,
    bodies,
    sameReceiver,
    dispatches,
  };
}

export function runSweep(
  upstream: Ns,
  entries: readonly ICatalogClass[],
  engine: () => Ns,
  trace?: Trace,
) {
  const classes = new Map(
    entries.filter((entry) => entry.kind === "class").map((entry) => [entry.name, entry]),
  );
  const { cases, untyped, ungenerated } = buildCases(upstream, classes);
  if (!cases.length) throw Error("Empty differential sweep");
  return { ...runCases(cases, upstream, engine, trace), untyped, ungenerated };
}
