/**
 * three's `ShaderMaterial` on a node material, for the vendored spell effects. The effect code keeps
 * its GLSL and its `{ value }` uniforms. `prepareShaders` builds the nodes after the effect has made
 * its meshes, because the effects edit their shader text until then.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  type BufferGeometry,
  Color,
  type ColorRepresentation,
  CustomBlending,
  DataTexture,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  type InstancedMesh,
  LinearSRGBColorSpace,
  Matrix3,
  Matrix4,
  Mesh,
  NoBlending,
  NormalBlending,
  type Object3D,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SRGBColorSpace,
  SrcAlphaFactor,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
  ZeroFactor,
} from "three";
import * as tsl from "three/tsl";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import {
  type ShaderBlend,
  type UniformSource,
  constantValue,
  lowerPair,
  nodeValue,
} from "./lower.js";
import { type IUnit, parseGlsl } from "./parse.js";

export interface IShaderUniform {
  value: unknown;
}
type Uniforms = Record<string, IShaderUniform>;

export interface IShaderMaterialParameters {
  readonly uniforms?: Uniforms;
  readonly vertexShader?: string;
  readonly fragmentShader?: string;
  readonly defines?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

const waiting = new WeakSet<ShaderMaterial>();
/** The kind of mesh that each program was built for, and the copy that draws the other kind. */
const built = new WeakMap<
  ShaderMaterial,
  { instanced: boolean; early: boolean; twin?: ShaderMaterial }
>();
/** Puts a mesh of the donor's opaque pass before its transparent ones, so a lens in front shows it. */
const EARLY = -1000;

/** WebGL switches with no meaning in TSL, and the physical inputs of a shader that replaces the program. */
const SKIPPED = /^(extensions|glslVersion|clipping|lights|transmission|roughness|metalness)$/;

/** The `ShaderMaterial` that the vendored modules construct. */
export class ShaderMaterial extends MeshBasicNodeMaterial {
  uniforms: Uniforms;
  vertexShader: string;
  fragmentShader: string;
  override defines: Record<string, unknown>;
  uniformsNeedUpdate = false;
  /** The effects check it before they edit the shader text. */
  readonly isShaderMaterial = true;
  /** Refill the array uniforms, which the effects write in place. */
  readonly copies: (() => void)[] = [];
  readonly #parameters: IShaderMaterialParameters;

  constructor(parameters: IShaderMaterialParameters = {}) {
    super();
    const { uniforms, vertexShader, fragmentShader, defines, ...state } = parameters;
    this.#parameters = state;
    this.fog = false;
    // As in three's ShaderMaterial: a transparent double-sided mesh draws once, in index order.
    this.forceSinglePass = true;
    for (const [key, value] of Object.entries(state)) {
      if (value === undefined || SKIPPED.test(key)) continue;
      const now: unknown = Reflect.get(this, key);
      if (now instanceof Color) now.set(value as ColorRepresentation);
      else Reflect.set(this, key, value);
    }
    this.uniforms = uniforms ?? {};
    this.vertexShader = vertexShader ?? "";
    this.fragmentShader = fragmentShader ?? "";
    this.defines = defines ?? {};
    waiting.add(this);
  }

  override clone(): this {
    const uniforms: Uniforms = {};
    for (const [name, { value }] of Object.entries(this.uniforms)) {
      const copy =
        value instanceof Vector2 ||
        value instanceof Vector3 ||
        value instanceof Vector4 ||
        value instanceof Color ||
        value instanceof Matrix3 ||
        value instanceof Matrix4;
      uniforms[name] = { value: copy ? value.clone() : value };
    }
    const { vertexShader, fragmentShader, defines } = this;
    return new ShaderMaterial({
      ...this.#parameters,
      uniforms,
      vertexShader,
      fragmentShader,
      defines: { ...defines },
    }) as this;
  }

  /** A copy that shares the live uniforms, and goes when this one goes. */
  twin(): ShaderMaterial {
    const twin = this.clone();
    twin.uniforms = this.uniforms;
    twin.onBeforeCompile = this.onBeforeCompile;
    this.addEventListener("dispose", () => twin.dispose());
    return twin;
  }

  override dispose(): void {
    waiting.delete(this);
    super.dispose();
  }
}

type IUniformNode = { value: unknown };
/** One node per `{ value }` object, so materials that share the object share the uniform. */
const nodes = new WeakMap<IShaderUniform, unknown>();

function live(uniform: IShaderUniform, make: (value: unknown) => IUniformNode): unknown {
  let node = nodes.get(uniform) as IUniformNode | undefined;
  if (node === undefined) {
    const made = make(uniform.value);
    node = made;
    nodes.set(uniform, made);
    // The effect writes `uniform.value = x`. That write now goes to the node, with no copy per frame.
    Object.defineProperty(uniform, "value", {
      configurable: true,
      enumerable: true,
      get: () => made.value,
      set: (next) => {
        made.value = next;
      },
    });
  }
  return node;
}

/** three types a TSL node by its operand types. Here they come from GLSL text, at run time. */
const typed = <T>(value: unknown): T => value as T;

/** WebGL reads black from a sampler with no texture. */
const black = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
black.needsUpdate = true;
function textureUniform(value: unknown): IUniformNode {
  const node = typed<IUniformNode & { sample(uv: unknown): unknown }>(
    tsl.texture((value as Texture | null) ?? black),
  );
  return {
    get value() {
      return node.value === black ? null : node.value;
    },
    set value(next) {
      node.value = next ?? black;
    },
    sample: (uv: unknown) => node.sample(uv),
  } as IUniformNode;
}

const VECTORS = [() => 0, () => new Vector2(), () => new Vector3(), () => new Vector4()] as const;
/** GLSL takes an array uniform as numbers, as one flat list or as a list of vectors. */
function copyList(to: (number | Vector4)[], from: unknown, lanes: number): void {
  const source = from as ArrayLike<number | Vector4 | Color>;
  for (let i = 0; i < to.length; i++) {
    const target = to[i];
    const item = source[i];
    if (typeof target !== "object") to[i] = (item as number | undefined) ?? 0;
    else if (item instanceof Color) target.set(item.r, item.g, item.b, 1);
    else if (typeof item === "object") target.copy(item);
    else if (typeof source[0] !== "object")
      target.fromArray(source as ArrayLike<number>, i * lanes);
  }
}

function uniformSource(material: ShaderMaterial): UniformSource {
  return (name, type, length) => {
    const uniform = material.uniforms[name];
    if (uniform === undefined && name === "materialColor")
      return nodeValue(type, tsl.materialColor);
    if (uniform === undefined && name === "transmissionSamplerSize")
      return nodeValue(type, tsl.screenSize);
    if (uniform === undefined && name === "transmissionSamplerMap")
      return {
        t: type,
        fixed: true,
        // WebGL counts rows from the bottom.
        texture: (uv) => {
          const at = typed<{ x: Node<"float">; y: Node<"float"> }>(uv);
          return smoothViewport(tsl.vec2(at.x, at.y.oneMinus())) as never;
        },
      };
    if (uniform === undefined || ((uniform.value ?? null) === null && type !== "sampler2D")) {
      // WebGL gives an unset uniform the value zero.
      if (type === "sampler2D" || length !== 0)
        throw new Error(`TN_VFX_GLSL: the uniform ${name} has no value`);
      const lanes = Number(/[234]$/.exec(type)?.[0] ?? 1);
      if (lanes === 1) return constantValue(0, type);
      return nodeValue(type, typed<Record<string, (v: number) => unknown>>(tsl)[type]?.(0));
    }
    if (type === "sampler2D") {
      const node = live(uniform, textureUniform) as {
        sample(uv: unknown): { level(lod: unknown): unknown };
      };
      return {
        t: type,
        fixed: true,
        texture: (uv, level) => {
          const taken = node.sample(uv);
          return (level === undefined ? taken : taken.level(level)) as never;
        },
      };
    }
    if (length !== 0) {
      const lanes = Number(/[234]$/.exec(type)?.[0] ?? 1);
      const list = Array.from({ length }, () => VECTORS[lanes - 1]?.() ?? 0);
      const array = typed<{ element(i: number): unknown }>(tsl.uniformArray(list as never));
      const copy = (): void => copyList(list as (number | Vector4)[], uniform.value, lanes);
      copy();
      material.copies.push(copy);
      return {
        t: `${type}[]`,
        fixed: true,
        parts: Array.from({ length }, (_, i) => nodeValue(type, array.element(i))),
      };
    }
    const node = live(uniform, (value) => {
      if (type === "bool" || typeof value === "boolean")
        return typed<IUniformNode>(tsl.uniform(value as never));
      return (
        type === "int" ? tsl.uniform(value as never, "int") : tsl.uniform(value as never)
      ) as never;
    });
    // A number can stand for a bool uniform, and a boolean for a float one.
    const { value } = uniform;
    if (type === "bool" && typeof value === "number")
      return nodeValue("bool", tsl.notEqual(node as never, 0));
    if (type === "float" && typeof value === "boolean")
      return nodeValue("float", tsl.select(node as never, tsl.float(1), tsl.float(0)));
    return nodeValue(type, node);
  };
}

/** A node that only one of the two engines exports, or `undefined`. */
const optionalNode = (name: string): unknown => (name in tsl ? Reflect.get(tsl, name) : undefined);

const engineMatrix = (optionalNode("instanceMatrix") ??
  (optionalNode("__tnTsl") as Record<string, unknown> | undefined)?.instanceMatrix) as
  | (() => unknown)
  | undefined;

/** The matrix of the drawn instance: the owned engine binds it, and stock three refers to the attribute. */
const instanceMatrix = (): unknown =>
  engineMatrix?.() ??
  (Reflect.get(tsl, "referenceAttribute") as (name: string, type: string) => unknown)(
    "instanceMatrix",
    "mat4",
  );

/** Parsed once per text: every instance of an effect shares its shaders. */
const parsed = new Map<string, IUnit>();
function parse(source: string, defines: Record<string, unknown>): IUnit {
  const key = `${JSON.stringify(defines)}${source}`;
  let unit = parsed.get(key);
  if (unit === undefined) {
    unit = parseGlsl(source, defines);
    parsed.set(key, unit);
  }
  return unit;
}

/** Where a stream of random numbers stands. */
export interface IRandomState {
  at: number;
}
let stream: IRandomState = { at: 1 };
/** The numbers that the vendored modules draw instead of `Math.random`, so a seed repeats. */
export function random(): number {
  // mulberry32
  stream.at = (stream.at + 0x6d2b79f5) | 0;
  const { at } = stream;
  let t = Math.imul(at ^ (at >>> 15), 1 | at);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** Runs `call` with the random numbers of one effect. */
export function randomFrom<R>(state: IRandomState, call: () => R): R {
  const outer = stream;
  stream = state;
  try {
    return call();
  } finally {
    stream = outer;
  }
}

/**
 * `Points` with a size. WebGPU draws a point as one pixel, so each point becomes one instance of a
 * quad. The effect keeps its own geometry and writes to it. `sync` passes the writes on.
 */
export class PointQuads extends Mesh {
  readonly #from: [BufferAttribute, InstancedBufferAttribute, number][] = [];

  constructor(points: BufferGeometry, material: ShaderMaterial) {
    const quads = new InstancedBufferGeometry();
    const corners = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
    quads.setAttribute("position", new Float32BufferAttribute(corners, 3));
    quads.setIndex([0, 1, 2, 0, 2, 3]);
    super(quads, material);
    for (const [name, value] of Object.entries(points.attributes)) {
      const from = value as BufferAttribute;
      const to = new InstancedBufferAttribute(from.array, from.itemSize, from.normalized);
      to.setUsage(from.usage);
      quads.setAttribute(name === "position" ? "pointPosition" : name, to);
      this.#from.push([from, to, from.version]);
    }
    quads.instanceCount = points.getAttribute("position").count;
    this.frustumCulled = false;
    // An effect that keeps its own reference disposes the geometry that it gave.
    points.addEventListener("dispose", () => quads.dispose());
  }

  sync(): void {
    for (const entry of this.#from) {
      if (entry[0].version === entry[2]) continue;
      entry[2] = entry[0].version;
      entry[1].needsUpdate = true;
    }
  }
}

/** WebGL draws as many instances as the attributes hold when no count is set. WebGPU needs the number. */
function countInstances({ geometry }: Mesh): void {
  if (!(geometry instanceof InstancedBufferGeometry) || Number.isFinite(geometry.instanceCount))
    return;
  const counts = Object.values(geometry.attributes).flatMap((attribute) =>
    attribute instanceof InstancedBufferAttribute
      ? attribute.count * attribute.meshPerAttribute
      : [],
  );
  geometry.instanceCount = counts.length > 0 ? Math.min(...counts) : 1;
}

/** The picture behind the draw, mixed from four pixels: the engine and three read the nearest one. */
function smoothViewport(uv: Node<"vec2">): Node<"vec4"> {
  const at = uv.mul(tsl.screenSize).sub(0.5);
  const low = at.floor().add(0.5).toVar();
  const part = at.fract().toVar();
  const read = (x: number, y: number) =>
    tsl.viewportSharedTexture(low.add(tsl.vec2(x, y)).div(tsl.screenSize));
  return tsl.mix(
    tsl.mix(read(0, 0), read(1, 0), part.x),
    tsl.mix(read(0, 1), read(1, 1), part.x),
    part.y,
  ) as Node<"vec4">;
}

/**
 * Reads the blend mode, and sets the factors for a colour that is final. A node material multiplies
 * by alpha for `premultipliedAlpha`; the GLSL of the donor has done that already.
 */
function blendOf(material: ShaderMaterial, linear: boolean): ShaderBlend {
  const { blending, premultipliedAlpha } = material;
  if (blending === NoBlending) return linear ? "light" : "mix";
  if (!material.transparent) {
    if (blending === NormalBlending) return linear ? "light" : "mix";
    // WebGL blends these too, after the floor only when the floor is older. Here they draw after it,
    // and `prepareShaders` puts them before the transparent meshes.
    material.transparent = true;
  }
  const custom = blending === CustomBlending;
  const whole = custom ? material.blendSrc === OneFactor : premultipliedAlpha;
  const adds = custom ? material.blendDst === OneFactor : blending === AdditiveBlending;
  material.premultipliedAlpha = false;
  const covers = !adds && !whole;
  if (covers && custom && material.blendDst !== OneMinusSrcAlphaFactor)
    return linear ? "light" : "mix";
  if (linear && covers) return "light";
  if (!custom || covers) {
    material.blending = CustomBlending;
    // A shader that takes the material opacity still has it in its alpha.
    material.blendSrc = adds && !whole ? SrcAlphaFactor : OneFactor;
    material.blendDst = adds ? OneFactor : OneMinusSrcAlphaFactor;
    // The canvas keeps its own alpha.
    material.blendSrcAlpha = adds ? ZeroFactor : OneFactor;
    material.blendDstAlpha = material.blendDst;
  }
  if (linear) return "light";
  if (covers) return "cover";
  if (!adds) return "over";
  return whole ? "add" : "add-alpha";
}

function build(mesh: Mesh, material: ShaderMaterial, linear: boolean): void {
  const instanced = (mesh as Partial<InstancedMesh>).isInstancedMesh === true;
  const early = !material.transparent;
  // A node material multiplies its result by the instance colour. A GLSL shader does not.
  if (instanced && (mesh as InstancedMesh).instanceColor !== null)
    throw new Error("TN_VFX_GLSL: keep shader data in a geometry attribute, not in instanceColor.");
  const program = {
    uniforms: material.uniforms,
    vertexShader: material.vertexShader,
    fragmentShader: material.fragmentShader,
    outputColorSpace: linear ? LinearSRGBColorSpace : SRGBColorSpace,
  };
  // Some effects finish their text in the hook that three calls before it compiles.
  typed<(program: unknown) => void>(material.onBeforeCompile)(program);
  // GLSL writes the whole alpha. Only a shader that takes the material colour takes its opacity too.
  if (!program.fragmentShader.includes("materialColor")) material.opacityNode = tsl.float(1);
  const defines = {
    ...material.defines,
    ...(instanced ? { USE_INSTANCING: "" } : {}),
  };
  const vertex = parse(program.vertexShader, defines);
  // WebGL reads an attribute that the geometry lacks as zero. WebGPU refuses the draw.
  for (const { name, type } of vertex.attributes) {
    if (name === "instanceMatrix") continue;
    if (mesh.geometry.getAttribute(name) !== undefined || name === "color") continue;
    const lanes = Number(/[234]$/.exec(type)?.[0] ?? 1);
    const { count } = mesh.geometry.getAttribute("position");
    mesh.geometry.setAttribute(name, new BufferAttribute(new Float32Array(count * lanes), lanes));
  }
  const made = lowerPair({
    vertex,
    fragment: parse(program.fragmentShader, defines),
    uniform: uniformSource(material),
    attribute: (name, type) => tsl.attribute(name, type as never),
    points: mesh instanceof PointQuads,
    blend: blendOf(material, linear),
    instance: instanced ? instanceMatrix : undefined,
  });
  material.vertexNode = made.vertex as never;
  material.colorNode = made.color as never;
  material.needsUpdate = true;
  built.set(material, { instanced, early: early && material.transparent });
}

/**
 * Builds the nodes of every shader under `root` that has none yet. With `linear` the layers mix in linear
 * light, as in a render target. Without it they give the sums of a WebGL canvas, which mixes display values.
 */
export function prepareShaders(root: Object3D, linear = false): void {
  root.traverse((object) => {
    if (object instanceof PointQuads) object.sync();
    const { material } = object as Partial<Mesh>;
    if (material === undefined) return;
    for (const one of Array.isArray(material) ? material : [material]) {
      if (!(one instanceof ShaderMaterial)) continue;
      const instanced = (object as Partial<InstancedMesh>).isInstancedMesh === true;
      if (!instanced) countInstances(object as Mesh);
      const other = built.get(one);
      if (other !== undefined && other.instanced !== instanced && !Array.isArray(material)) {
        // three makes a program per kind of mesh. A node material holds one, so the other kind gets a
        // copy that reads the same uniforms.
        other.twin ??= one.twin();
        (object as Mesh).material = other.twin;
        if (waiting.delete(other.twin)) build(object as Mesh, other.twin, linear);
      } else {
        for (const copy of one.copies) copy();
        if (waiting.delete(one)) build(object as Mesh, one, linear);
      }
      if (built.get(one)?.early && object.renderOrder > EARLY / 2) object.renderOrder += EARLY;
    }
  });
}
