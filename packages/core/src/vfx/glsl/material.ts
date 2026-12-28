/**
 * three's `ShaderMaterial` on a node material, for the vendored spell effects. The effect code keeps
 * its GLSL and its `{ value }` uniforms. `prepareShaders` builds the nodes after the effect has made
 * its meshes, because the effects edit their shader text until then.
 */
import {
  BufferAttribute,
  type BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  type InstancedMesh,
  InterleavedBufferAttribute,
  Matrix3,
  Matrix4,
  Mesh,
  type Object3D,
  SRGBColorSpace,
  type Texture,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import * as tsl from "three/tsl";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import { type UniformSource, constantValue, lowerPair, nodeValue } from "./lower.js";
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

const waiting = new Set<ShaderMaterial>();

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
    for (const [key, value] of Object.entries(state)) {
      if (value === undefined || SKIPPED.test(key)) continue;
      Reflect.set(this, key, value);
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
    // quality-allow: three types clone() as `this`; a subclass of this class does not exist.
    return new ShaderMaterial({
      ...this.#parameters,
      uniforms,
      vertexShader,
      fragmentShader,
      defines: { ...defines },
    }) as this;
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

/** WebGL reads black from a sampler with no texture. */
const black = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
black.needsUpdate = true;
function textureUniform(value: unknown): IUniformNode {
  const node = tsl.texture((value as Texture | null) ?? black) as unknown as IUniformNode;
  return {
    get value() {
      return node.value === black ? null : node.value;
    },
    set value(next) {
      node.value = next ?? black;
    },
    sample: (uv: unknown) => (node as unknown as { sample(uv: unknown): unknown }).sample(uv),
  } as IUniformNode;
}

const VECTORS = [() => 0, () => new Vector2(), () => new Vector3(), () => new Vector4()] as const;
/** GLSL takes an array uniform as numbers, as one flat list or as a list of vectors. */
function copyList(to: (number | Vector4)[], from: unknown, lanes: number): void {
  const source = from as ArrayLike<number | Vector4>;
  for (let i = 0; i < to.length; i++) {
    const target = to[i];
    if (typeof target !== "object") to[i] = (source[i] as number | undefined) ?? 0;
    else if (typeof source[0] === "object")
      target.copy((source[i] as Vector4 | undefined) ?? target);
    else target.fromArray(source as ArrayLike<number>, i * lanes);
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
          const at = uv as unknown as { x: Node<"float">; y: Node<"float"> };
          return tsl.viewportSharedTexture(tsl.vec2(at.x, at.y.oneMinus())) as never;
        },
      };
    if (uniform === undefined || ((uniform.value ?? null) === null && type !== "sampler2D")) {
      // WebGL gives an unset uniform the value zero.
      if (type === "sampler2D" || length !== 0)
        throw new Error(`TN_VFX_GLSL: the uniform ${name} has no value`);
      const lanes = Number(/[234]$/.exec(type)?.[0] ?? 1);
      if (lanes === 1) return constantValue(0, type);
      return nodeValue(type, (tsl as unknown as Record<string, (v: number) => unknown>)[type]?.(0));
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
      const array = tsl.uniformArray(list as never) as unknown as { element(i: number): unknown };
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
        return tsl.uniform(value as never) as unknown as IUniformNode;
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

const engineMatrix = (Reflect.get(tsl, "instanceMatrix") ??
  (Reflect.get(tsl, "__tnTsl") as Record<string, unknown> | undefined)?.instanceMatrix) as
  | (() => unknown)
  | undefined;

/** The matrix of the drawn instance: the owned engine binds it, and stock three reads the attribute. */
function instanceMatrix(mesh: InstancedMesh): unknown {
  if (engineMatrix !== undefined) return engineMatrix();
  const column = (offset: number) =>
    tsl.instancedDynamicBufferAttribute(
      new InterleavedBufferAttribute(mesh.instanceMatrix as never, 4, offset) as never,
    );
  return tsl.mat4(column(0) as never, column(4) as never, column(8) as never, column(12) as never);
}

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

/** The numbers that the vendored modules draw instead of `Math.random`, so a seed repeats. */
let draw = 0;
export function random(): number {
  // mulberry32
  draw = (draw + 0x6d2b79f5) | 0;
  let t = Math.imul(draw ^ (draw >>> 15), 1 | draw);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** Runs `make` with the random numbers of `seed`. */
export function seeded<R>(seed: number, make: () => R): R {
  const outer = draw;
  draw = seed | 0;
  try {
    return make();
  } finally {
    draw = outer;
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
  }

  sync(): void {
    for (const entry of this.#from) {
      if (entry[0].version === entry[2]) continue;
      entry[2] = entry[0].version;
      entry[1].needsUpdate = true;
    }
  }
}

function build(mesh: Mesh, material: ShaderMaterial): void {
  const instanced = (mesh as Partial<InstancedMesh>).isInstancedMesh === true;
  const program = {
    uniforms: material.uniforms,
    vertexShader: material.vertexShader,
    fragmentShader: material.fragmentShader,
    outputColorSpace: SRGBColorSpace,
  };
  // Some effects finish their text in the hook that three calls before it compiles.
  (material.onBeforeCompile as unknown as (program: unknown) => void)(program);
  // GLSL writes the whole alpha. Only a shader that takes the material colour takes its opacity too.
  if (!program.fragmentShader.includes("materialColor")) material.opacityNode = tsl.float(1);
  const defines = {
    ...material.defines,
    ...(instanced ? { USE_INSTANCING: "" } : {}),
    ...(instanced && (mesh as InstancedMesh).instanceColor ? { USE_INSTANCING_COLOR: "" } : {}),
  };
  const vertex = parse(program.vertexShader, defines);
  const colors = instanced ? (mesh as InstancedMesh).instanceColor : null;
  // WebGL reads an attribute that the geometry lacks as zero. WebGPU refuses the draw.
  for (const { name, type } of vertex.attributes) {
    if (name === "instanceMatrix" || name === "instanceColor") continue;
    if (mesh.geometry.getAttribute(name) !== undefined || name === "color") continue;
    const lanes = Number(/[234]$/.exec(type)?.[0] ?? 1);
    const { count } = mesh.geometry.getAttribute("position");
    mesh.geometry.setAttribute(name, new BufferAttribute(new Float32Array(count * lanes), lanes));
  }
  if (colors !== null && vertex.attributes.some(({ name }) => name === "instanceColor"))
    mesh.geometry.setAttribute("instanceColor", colors);
  const made = lowerPair({
    vertex,
    fragment: parse(program.fragmentShader, defines),
    uniform: uniformSource(material),
    attribute: (name, type) => tsl.attribute(name, type as never),
    points: mesh instanceof PointQuads,
    instance: instanced ? () => instanceMatrix(mesh as InstancedMesh) : undefined,
  });
  material.vertexNode = made.vertex as never;
  material.colorNode = made.color as never;
  material.needsUpdate = true;
}

/** Builds the nodes of every shader under `root` that has none yet. */
export function prepareShaders(root: Object3D): void {
  root.traverse((object) => {
    if (object instanceof PointQuads) object.sync();
    const { material } = object as Partial<Mesh>;
    if (material === undefined) return;
    for (const one of Array.isArray(material) ? material : [material]) {
      if (!(one instanceof ShaderMaterial)) continue;
      for (const copy of one.copies) copy();
      if (waiting.delete(one)) build(object as Mesh, one);
    }
  });
}
