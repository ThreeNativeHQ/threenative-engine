// Appended to the math and graph bindings. The player and WasmGC build share the same surface.
import {
  Float32BufferAttribute,
  Mesh,
  NodeMaterial,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  BufferGeometry as QuadGeometry,
  type Material as QuadMaterial,
  RenderTarget,
} from "./bindings.js";

export type TextureNode = TslNode;
export const NodeUpdateType = { NONE: "none", FRAME: "frame", RENDER: "render", OBJECT: "object" };

interface IQuadRenderer extends IRendererStateSurface {
  render(mesh: Mesh<QuadGeometry, QuadMaterial>, camera: Camera): void;
}
export interface NodeFrame {
  camera: Camera | null;
  scene: Scene | null;
  renderer: IQuadRenderer | null;
  frameId: number;
  renderId: number;
}
export class NodeBuilder {
  private properties = new Map<Node, object>();
  getNodeProperties(node: Node): object {
    let entries = this.properties.get(node);
    if (entries === undefined) {
      entries = {};
      this.properties.set(node, entries);
    }
    return entries;
  }
}

// Same full-screen triangle and camera as three-native/quad-mesh.ts. Bindings import this
// file before Mesh is initialized, so construct the mesh at first use.
export class QuadMesh {
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly mesh: Mesh<QuadGeometry, QuadMaterial>;
  constructor(material: QuadMaterial) {
    const geometry = new QuadGeometry();
    geometry.setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array([-1, 3, 0, -1, -1, 0, 3, -1, 0]), 3),
    );
    geometry.setAttribute(
      "uv",
      new Float32BufferAttribute(new Float32Array([0, -1, 0, 1, 2, 1]), 2),
    );
    this.mesh = new Mesh(geometry, material);
  }
  get material(): QuadMaterial {
    return this.mesh.material;
  }
  set material(material: QuadMaterial) {
    this.mesh.material = material;
  }
  render(renderer: IQuadRenderer): void {
    // A node's updateBefore edits uniform vectors in place and then draws. Three reads a uniform at draw time,
    // so write the edited values now instead of after the node update returns.
    if (flushBeforeQuad) for (const update of uniformUpdates) update(null);
    renderer.render(this.mesh, this.camera);
  }
}
// Bind the same fullscreen draw and target as three-native/rtt.ts.
export class RTTNode extends TslNode {
  readonly isRTTNode = true;
  constructor(
    id: number,
    readonly renderTarget: RenderTarget,
    readonly _quadMesh: QuadMesh,
  ) {
    super(id);
  }
  get value() {
    return this.renderTarget.texture;
  }
}
export function rtt(
  source: TslNode,
  width: number | null = null,
  height: number | null = null,
  options?: { minFilter?: number; magFilter?: number; type?: number; depthBuffer?: boolean },
): RTTNode {
  if ((options?.type !== undefined && options.type !== 1016) || options?.depthBuffer === true)
    throw new Error("TN_TSL_RTT_OPTION");
  const minFilter = options?.minFilter ?? 1006;
  const magFilter = options?.magFilter ?? 1006;
  const node = tslCall("rtt", 0, [source, width ?? 0, height ?? 0, minFilter, magFilter]);
  const material = new NodeMaterial();
  material.fragmentNode = source;
  const quad = new QuadMesh(material);
  const target = new RenderTarget(width ?? 1, height ?? 1, {
    type: 1016,
    minFilter,
    magFilter,
    depthBuffer: options?.depthBuffer,
  });
  tslCall("__rtt", node.nodeId, [target, quad.mesh]);
  return new RTTNode(node.nodeId, target, quad);
}

export const RendererUtils = defineRendererUtils();

type UniformValue = number | Color | Vector2 | Vector3 | Vector4;
type UniformUpdate<V> = (frame: NodeFrame) => V | undefined;
const uniformUpdates: ((frame: NodeFrame | null) => void)[] = [];
export class UniformNode<Kind extends string, V> extends TslNode {
  private update: UniformUpdate<V> | null = null;
  constructor(
    id: number,
    private current: V,
  ) {
    super(id);
    uniformUpdates.push((frame) => {
      if (frame !== null && this.update !== null) {
        const next = this.update(frame);
        if (next !== undefined) this.value = next;
      }
      // Math values can be mutated in place between frames.
      if (typeof this.current !== "number") this.value = this.current;
    });
  }
  onRenderUpdate(callback: UniformUpdate<V>): this {
    this.update = callback;
    return this;
  }
  get value(): V {
    return this.current;
  }
  set value(v: V) {
    writeUniform(this.nodeId, v as UniformValue);
    this.current = v;
  }
}
function writeUniform(id: number, v: UniformValue): void {
  let ok = 0;
  if (typeof v === "number") ok = scriptTslUniform(id, 1, v, 0, 0, 0);
  else if (v instanceof Color) ok = scriptTslUniform(id, 3, v.r, v.g, v.b, 0);
  else if (v instanceof Vector2) ok = scriptTslUniform(id, 2, v.x, v.y, 0, 0);
  else if (v instanceof Vector3) ok = scriptTslUniform(id, 3, v.x, v.y, v.z, 0);
  else if (v instanceof Vector4) ok = scriptTslUniform(id, 4, v.x, v.y, v.z, v.w);
  if (!ok) throw new Error("TN_TSL_UNIFORM");
}
export function uniform<V>(value: V, type?: string): UniformNode<string, V> {
  return new UniformNode(makeUniform(value as UniformValue, type).nodeId, value);
}
// Match the browser facade's live per-slot uniforms and dynamic index selection.
class UniformArray {
  private nodes = new Map<number, TslNode>();
  constructor(readonly array: UniformValue[]) {}
  element(index: number | TslNode): TslNode {
    if (index instanceof TslNode) {
      let picked = this.element(this.array.length - 1);
      for (let i = this.array.length - 2; i >= 0; i--)
        picked = index.equal(i).select(this.element(i), picked);
      return picked;
    }
    if (!Number.isInteger(index) || index < 0 || index >= this.array.length)
      throw new RangeError("TN_TSL_UNIFORM_ARRAY invalid index");
    const known = this.nodes.get(index);
    if (known !== undefined) return known;
    const node = uniform(this.array[index]).onRenderUpdate(() => this.array[index]);
    this.nodes.set(index, node);
    return node;
  }
}
export function uniformArray<Kind extends string>(
  values: UniformValue[],
  _type?: Kind,
): UniformArray {
  return new UniformArray(values);
}
function makeUniform(value: UniformValue, type?: string): TslNode {
  let input: number | TslNode;
  if (typeof value === "number") input = value;
  else if (value instanceof Color) input = vec3(value.r, value.g, value.b);
  else if (value instanceof Vector2) input = vec2(value.x, value.y);
  else if (value instanceof Vector3) input = vec3(value.x, value.y, value.z);
  else if (value instanceof Vector4) input = vec4(value.x, value.y, value.z, value.w);
  else throw new Error("TN_TSL_UNIFORM_TYPE");
  return tslCall("uniform", 0, type === undefined ? [input] : [input, type]);
}

import type { Path } from "./bindings.js";
declare function scriptTslFrames(id: number, closed: number, output: Uint8Array): number;

export class ShapeHoles {
  constructor(
    private readonly read: () => number[],
    private readonly write: () => void,
  ) {}
  get length(): number {
    return this.read().length;
  }
  push(path: Path): number {
    const all = this.read();
    all.push(path.handle.id);
    pushAllLent(all.map((id) => new Lent(id, 0, null)));
    this.write();
    return all.length;
  }
}

export function curveFrames(id: number, segments: number, closed: boolean) {
  if (!(Number.isSafeInteger(segments) && segments > 0)) throw new Error("TN_CURVE_SEGMENTS");
  const count = segments + 1;
  const lanes = new Float64Array(9 * count);
  if (!scriptTslFrames(id, closed ? 1 : 0, new Uint8Array(lanes.buffer)))
    throw new Error("TN_CURVE_FRAMES");
  const vectors = (group: number) => {
    const out: Vector3[] = [];
    for (let i = 0; i < count; i++) {
      const at = 3 * (group * count + i);
      out.push(new Vector3(lanes[at], lanes[at + 1], lanes[at + 2]));
    }
    return out;
  };
  return { tangents: vectors(0), normals: vectors(1), binormals: vectors(2) };
}

declare function scriptTslHits(
  id: number,
  objects: Uint8Array,
  recursive: number,
  output: Uint8Array,
): number;

import { wrapperOf } from "./runtime.js";
export function rayHits(id: number, ids: number[], recursive: boolean) {
  const hits: {
    object: Object3D;
    distance: number;
    point: Vector3;
    face: { normal: Vector3 } | null;
  }[] = [];
  if (!ids.length) return hits;
  const objects = new Uint8Array(new Float64Array(ids).buffer);
  let lanes = new Float64Array(8 * 9);
  let count = scriptTslHits(id, objects, recursive ? 1 : 0, new Uint8Array(lanes.buffer));
  if (count > lanes.length / 9) {
    lanes = new Float64Array(count * 9);
    count = scriptTslHits(id, objects, recursive ? 1 : 0, new Uint8Array(lanes.buffer));
  }
  if (count < 0 || count > lanes.length / 9) throw new Error("TN_NATIVE_RAY_HITS");
  for (let i = 0; i < count * 9; i += 9) {
    const object = wrapperOf(lanes[i + 8]);
    if (!(object instanceof Object3D)) throw new Error("TN_NATIVE_HIT_OBJECT");
    hits.push({
      object,
      distance: lanes[i],
      point: new Vector3(lanes[i + 1], lanes[i + 2], lanes[i + 3]),
      face:
        lanes[i + 4] === 0
          ? null
          : { normal: new Vector3(lanes[i + 5], lanes[i + 6], lanes[i + 7]) },
    });
  }
  return hits;
}

export function reflectorNode(
  target: EngineObject,
  camera: Camera,
  scale: number,
  bounces: boolean,
  automatic: boolean,
  minimum: number,
  interval: number,
): TslNode {
  return tslCall("reflector", 0, [
    target,
    camera,
    scale,
    bounces ? 1 : 0,
    0,
    0,
    0,
    automatic ? 1 : 0,
    minimum,
    interval,
  ]);
}

export interface IReflectorOptions {
  readonly target?: Object3D;
  readonly resolutionScale?: number;
  readonly resolution?: number;
  readonly generateMipmaps?: boolean;
  readonly bounces?: boolean;
  readonly depth?: boolean;
  readonly samples?: number;
  readonly excludeInstancedAndSkinned?: boolean;
  readonly minSize?: number;
  readonly refreshInterval?: number;
}

export class ReflectorBaseNode {
  readonly updateBeforeType = "none";
  private virtualCamWrapper: ((camera?: Camera) => PerspectiveCamera) | null = null;
  constructor(
    readonly target: Object3D,
    private readonly virtualCamera: PerspectiveCamera,
    readonly resolutionScale: number,
    readonly generateMipmaps: boolean,
    readonly bounces: boolean,
    readonly depth: boolean,
    readonly samples: number,
    readonly excludeInstancedAndSkinned: boolean,
    readonly minSize: number,
    readonly refreshInterval: number,
  ) {}
  get getVirtualCamera(): (camera?: Camera) => PerspectiveCamera {
    return this.virtualCamWrapper ?? (() => this.virtualCamera);
  }
  set getVirtualCamera(wrapper: (camera?: Camera) => PerspectiveCamera) {
    this.virtualCamWrapper = wrapper;
    wrapper();
  }
  dispose(): void {}
}

export class ReflectorNode extends TslNode {
  readonly target: Object3D;
  readonly reflector: ReflectorBaseNode;
  constructor(id: number, target: Object3D, reflectorBase: ReflectorBaseNode) {
    super(id);
    this.target = target;
    this.reflector = reflectorBase;
  }
}

export function reflector(parameters: IReflectorOptions = {}): ReflectorNode {
  const target = parameters.target ?? new Object3D();
  const resolutionScale = parameters.resolutionScale ?? parameters.resolution ?? 1;
  const generateMipmaps = parameters.generateMipmaps ?? false;
  const bounces = parameters.bounces ?? true;
  const depth = parameters.depth ?? false;
  const samples = parameters.samples ?? 0;
  const excludeInstancedAndSkinned = parameters.excludeInstancedAndSkinned ?? false;
  const minSize = parameters.minSize ?? 0;
  const refreshInterval = parameters.refreshInterval ?? 1;
  const camera = new PerspectiveCamera();
  const raw = tslCall("reflector", 0, [
    target,
    camera,
    resolutionScale,
    bounces ? 1 : 0,
    generateMipmaps ? 1 : 0,
    depth ? 1 : 0,
    samples,
    excludeInstancedAndSkinned ? 1 : 0,
    minSize,
    refreshInterval,
  ]);
  return new ReflectorNode(
    raw.nodeId,
    target,
    new ReflectorBaseNode(
      target,
      camera,
      resolutionScale,
      generateMipmaps,
      bounces,
      depth,
      samples,
      excludeInstancedAndSkinned,
      minSize,
      refreshInterval,
    ),
  );
}

export class TRAANode extends TslNode {}
export class BloomNode extends TslNode {}
export class DenoiseNode extends TslNode {}
export class GTAONode extends TslNode {}
export class SSRNode extends TslNode {}
export class SMAANode extends TslNode {}
export class FilmNode extends TslNode {}
export class Lut3DNode extends TslNode {}
export class SSGINode extends TslNode {}
