// Module functions aren't in scriptw's class catalog. The generator re-exports support.ts under all three specifiers.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { defineWgslFn } from "../../../three-native/src/wgsl-fn.ts";

const constants = "EPSILON HALF_PI INFINITY PI PI2 TWO_PI positionPrevious positionView normalViewGeometry tnLightDirection tnLightColor cameraNear cameraFar depth normalGeometry frameGroup renderGroup objectGroup screenCoordinate normalLocal tangentGeometry tangentLocal modelWorldMatrix modelViewProjection cameraPosition cameraProjectionMatrix cameraViewMatrix cameraWorldMatrix instanceIndex vertexIndex materialColor materialEmissive materialMetalness materialRoughness materialReferenceOpacity frontFacing faceDirection diffuseColor normalView normalWorld normalWorldGeometry positionGeometry positionLocal positionViewDirection positionWorld positionWorldDirection screenSize screenUV time deltaTime viewportLinearDepth";
const functions = "Discard Return element distance viewportSharedTexture viewportDepthTexture bloom toneMappingColor sign log div mul sub mat2 mat3 mat4 Break Continue property mod fwidth cross atan acos acosh asin asinh atanh tan tanh sinh cosh cbrt ceil round trunc degrees radians pow2 pow3 pow4 reciprocal sqrt inverseSqrt inversesqrt lengthSq transformNormalToView transformNormalByViewMatrix transformNormalByInverseViewMatrix oneMinus mx_noise_float mx_worley_noise_float mx_worley_noise_vec2 abs add bumpMap normalMap transformDirection atomicAdd atomicSub atomicMin atomicMax atomicAnd atomicOr atomicXor atomicLoad atomicStore inverse clamp color convertToTexture storageTexture textureStore cos dFdx dFdy dot exp exp2 float floor fract getViewPosition hash int bool ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 length lightShadowMatrix linearDepth log2 logarithmicDepthToViewZ luminance max min mix mixElement stepElement smoothstepElement faceForward faceforward difference negate not and or xor bitAnd bitOr bitXor bitNot shiftLeft shiftRight equal notEqual lessThan lessThanEqual greaterThan greaterThanEqual all any determinant transpose rand nodeObject normalize pow reflect refract renderOutput saturate saturation select sin smoothstep step texture texture3D textureLoad textureSize uint uv varying vec2 vec3 vec4 viewZToOrthographicDepth viewZToPerspectiveDepth increment incrementBefore decrement decrementBefore storageBarrier textureBarrier workgroupBarrier workgroupArray instanceMatrix";
const methods = "transformNormalByViewMatrix transformNormalByInverseViewMatrix reciprocal not step stepElement smoothstepElement mixElement faceForward faceforward difference lengthSq pow2 pow3 pow4 cbrt exp sqrt mod length round trunc degrees radians inverseSqrt inversesqrt atan acos acosh asin asinh atanh cosh sinh tanh tan sign cross setName assign addAssign subAssign mulAssign divAssign increment incrementBefore decrement decrementBefore log log2 dFdx dFdy reflect refract exp2 bias level grad depth ceil cos distance floor fract greaterThanEqual lessThanEqual equal notEqual greaterThan lessThan bitAnd bitOr bitXor bitNot shiftLeft shiftRight xor all any determinant inverse transpose rand and or toVar toFloat toInt toUint toReadOnly toWriteOnly toReadWrite setInterpolation setSampler sample textureValue compute element flipX flipY flipZ flipW saturate fwidth transformDirection abs add clamp div dot max min mix mul negate normalize oneMinus pow select sin smoothstep sub";
const swizzles = "xyx xyy yxy yyx xxx yzx zyx zx gb ba zw rg zy x y z w xy xz yz xyz rgb r g b a";

// Parse literals at generation time with the browser's parser. A template may interpolate its body.
function wgslBindings(entry) {
  if (!entry) return "";
  const program = ts.createProgram([entry], {noLib:true, types:[], module:ts.ModuleKind.NodeNext});
  const signatures = new Set();
  const parse = defineWgslFn((source,...signature) => {
    const prefix = JSON.stringify(source.slice(0, source.indexOf("{") + 1));
    signatures.add(`if (source.startsWith(${prefix})) {
      const fn = tslCall("wgslFunction", 0, [source, ${signature.map(t=>JSON.stringify(t)).join(", ")}]);
      return (...args:TslArg[]) => tslCall("invoke", fn.nodeId, args);
    }`);
  });
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "wgslFn") {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) parse(arg.text);
      else if (arg && ts.isTemplateExpression(arg)) parse(arg.head.text);
    }
    ts.forEachChild(node, visit);
  }
  for (const file of program.getSourceFiles()) if (!file.isDeclarationFile && file.text.includes("wgslFn")) visit(file);
  return [...signatures].join("\n");
}

export function addTsl(out, ffi, entry) {
  for (const [name, params] of Object.entries({
    push: ["u32", "f64", "bytes"],
    call: ["bytes", "f64"],
    set: ["f64", "bytes", "f64"],
    compute: ["f64", "bytes"],
    effect: ["f64", "bytes", "f64"],
    uniform: ["f64", "u32", "f64", "f64", "f64", "f64"],
    release: ["f64"],
    frames: ["f64","u32","mutable-bytes"],
    hits: ["f64","bytes","u32","mutable-bytes"],
  })) ffi.functions.push({ name: `scriptTsl${name[0].toUpperCase()}${name.slice(1)}`, symbol: `script_tsl_${name}`, params, returns: "f64" });
  const catalog = JSON.parse(readFileSync(new URL("../../../three-native/api/catalog.json", import.meta.url), "utf8"));
  let parts = readFileSync(new URL("parts.ts", import.meta.url), "utf8");
  parts = parts.replace("class Raycaster {", `class Raycaster {
  intersectObjects(objects: readonly Object3D[], recursive = true) {
    return rayHits(this.handle.id, objects.map(object => object.handle.id), recursive);
  }`);
  parts += `
class Shape {
  readonly holes = new ShapeHoles(() => { get(this.handle,"holes"); return resultObjects(); }, () => set(this.handle, "holes"));
}
class CatmullRomCurve3 {
  computeFrenetFrames(segments:number,closed:boolean = false) {
    return curveFrames(this.handle.id,segments,closed);
  }
}
`;
  for (const entry of catalog.entries) {
    const parent = catalog.entries.find(e => e.name === entry.extends);
    const fields = entry.fields?.filter(f => f.mutable && (f.type.startsWith("Node | null") || f.type.startsWith("Node<")) && !parent?.fields?.some(p => p.name === f.name));
    if (!fields?.length) continue;
    let members = "";
    for (const {name} of fields) {
      members += `  private _${name}: TslNode | null = null;
  get ${name}(): TslNode | null { return this._${name}; }
  set ${name}(node:TslNode | null) { tslSet(this, "${name}", node); this._${name} = node; }
`;
    }
    const declaration = `class ${entry.name} {`;
    parts = parts.includes(declaration)
      ? parts.replace(declaration, `${declaration}\n${members}`)
      : `${parts}\n${declaration}\n${members}}\n`;
  }
  writeFileSync(join(out, "tsl-parts.ts"), parts);
  const map = (names, emit) => names.split(" ").map(emit).join("\n");
  // Keep three-math's private helpers separate from TSL exports of the same name.
  const support = join(out, "support.ts");
  const source = readFileSync(support, "utf8");
  const math = ts.createSourceFile("support.ts", source, ts.ScriptTarget.Latest, true);
  const edits = [];
  function rename(node) {
    const name = ts.isCallExpression(node) ? node.expression : ts.isFunctionDeclaration(node) ? node.name : undefined;
    if (name && ts.isIdentifier(name) && ["clamp", "smoothstep"].includes(name.text)) edits.push(name.getStart());
    ts.forEachChild(node, rename);
  }
  rename(math);
  writeFileSync(support, edits.reverse().reduce((text, i) => `${text.slice(0, i)}math_${text.slice(i)}`, source));
  appendFileSync(support, `
export function wgslFn(source:string):(...args:TslArg[])=>TslNode {
  ${wgslBindings(entry)}
  throw new Error("TN_TSL_WGSL_DECLARATION: expected a static function signature");
}
import { FogExp2, InstancedBufferAttribute, type Camera, type Scene, type DirectionalLightShadow } from "./bindings.js";
declare function scriptTslPush(kind:number, value:number, text:Uint8Array):number;
declare function scriptTslCall(name:Uint8Array, receiver:number):number;
declare function scriptTslSet(object:number, path:Uint8Array, node:number):number;
declare function scriptTslCompute(node:number, path:Uint8Array):number;
declare function scriptTslUniform(node:number, count:number, x:number,y:number,z:number,w:number):number;
declare function scriptTslRelease(node:number):number;
const tslEncoder = new TextEncoder();
const tslEmpty = new Uint8Array(0);
const tslNodes: number[] = [];
type TslArg = TslNode | number | boolean | string | EngineObject | Vector2 | Vector3 | Vector4 | Color;
export type ComputeNode = TslNode;
const customNodes:TslNode[] = [];
let flushBeforeQuad=false;
export class TslNode {
  private id:number;
  private building = false;
  updateBeforeType:string = "none";
  constructor(type:string | number) { this.id = typeof type === "number" ? type : 0; }
  get nodeId():number {
    if (this.id < 0) throw new Error("TN_NATIVE_TEMPNODE_DISPOSED");
    if (this.id === 0) {
      if (this.building) throw new Error("TN_NATIVE_TEMPNODE_SETUP cycle");
      this.building = true;
      try { this.id = this.setup(new NodeBuilder()).nodeId; }
      finally { this.building = false; }
      customNodes.push(this);
    }
    return this.id;
  }
  setup(builder:NodeBuilder):TslNode { throw new Error("TN_NATIVE_TEMPNODE_SETUP"); }
  updateBefore(frame:NodeFrame):undefined { throw new Error("TN_NATIVE_TEMPNODE_UPDATE_TYPE"); }
  dispose():void { this.id = -1; const index = customNodes.indexOf(this); if (index >= 0) customNodes.splice(index,1); }
  setGroup(group:TslNode):this { tslCall("setGroup", this.nodeId, [group]); return this; }
  ElseIf(condition:TslNode, body:()=>void):TslNode {
    tslCall("scope:open", 0, []);
    body();
    return tslCall("ElseIf", this.nodeId, [condition, tslCall("scope:close", 0, [])]);
  }
  Else(body:()=>void):TslNode {
    tslCall("scope:open", 0, []);
    body();
    return tslCall("Else", this.nodeId, [tslCall("scope:close", 0, [])]);
  }
  get(name:string):TslNode { return tslCall("struct:get", this.nodeId, [name]); }
  ${map(methods, n => `${n}(...args:TslArg[]):TslNode { return tslCall("${n}", this.nodeId, args); }`)}
  ${map(swizzles, n => `get ${n}():TslNode { return tslCall("swizzle:${n}", this.nodeId, []); }`)}
}
export class Node<T extends string = string> extends TslNode {}
// three types a node by its value kind. The player has one node class, so a type-only Node is this alias (kit.mjs).
export type TslNodeOf<_T extends string = string> = TslNode;
// Three wraps a math value argument in a constant node of the same type.
function tslConstant(arg:TslArg):TslNode | number | boolean | string | EngineObject {
  return arg instanceof Vector2 ? tslCall("vec2", 0, [arg.x, arg.y])
    : arg instanceof Vector3 ? tslCall("vec3", 0, [arg.x, arg.y, arg.z])
    : arg instanceof Vector4 ? tslCall("vec4", 0, [arg.x, arg.y, arg.z, arg.w])
    : arg instanceof Color ? tslCall("color", 0, [arg.r, arg.g, arg.b])
    : arg;
}
function tslCall(name:string, receiver:number, values:TslArg[]):TslNode {
  const args = values.map(tslConstant);
  for (const arg of args) {
    const ok = typeof arg === "number" ? scriptTslPush(1, arg, tslEmpty)
      : typeof arg === "boolean" ? scriptTslPush(1, arg ? 1 : 0, tslEmpty)
      : typeof arg === "string" ? scriptTslPush(2, 0, tslEncoder.encode(arg))
      : arg instanceof TslNode ? scriptTslPush(0, arg.nodeId, tslEmpty)
      : scriptTslPush(7, arg.handle.id, tslEmpty);
    if (!ok) throw new Error("TN_TSL_ARGUMENT " + name);
  }
  const id = scriptTslCall(tslEncoder.encode(name + "\\0"), receiver);
  if (id < 0) throw new Error("TN_TSL_CALL " + name);
  if (id > 0) tslNodes.push(id);
  return new TslNode(id);
}
export function tslSet(material:EngineObject, path:string, node:TslNode | null):void {
  if (!scriptTslSet(material.handle.id, tslEncoder.encode(path + "\\0"), node === null ? 0 : node.nodeId)) throw new Error("TN_TSL_SET " + path);
}
export function tslCompile(material:EngineObject, path:string):void {
  if (!scriptTslSet(material.handle.id, tslEncoder.encode(path + "\\0"), -1)) throw new Error("TN_TSL_COMPILE");
}
export function tslCompileCompute(node:TslNode, path:string):void {
  if (!scriptTslCompute(node.nodeId, tslEncoder.encode(path + "\\0"))) throw new Error("TN_COMPUTE_PROGRAM");
}
export function tslRelease():void {
  for (const id of tslNodes) if (!scriptTslRelease(id)) throw new Error("TN_TSL_RELEASE");
  tslNodes.length = 0;
  references.length = 0;
  uniformUpdates.length = 0;
  customNodes.length = 0;
}
${map(constants, n => `export const ${n} = tslCall("constant:${n}", 0, []);`)}
// three.js shadow filter nodes: the owned engine filters its own virtual shadow maps, so a game sets
// one only on the three.js path (renderer.info.engine undefined) and never reads it here.
export const PCFShadowFilter: unknown = undefined;
${map(functions, n => `export function ${n}(...args:TslArg[]):TslNode { return tslCall("${n === "saturate" ? "clamp" : n}", 0, args); }`)}
export function perspectiveDepthToViewZ(depth:TslArg, near:TslArg, far:TslArg):TslNode {
  const d = typeof depth === "number" ? float(depth) : depth as TslNode;
  const n = typeof near === "number" ? float(near) : near as TslNode;
  const f = typeof far === "number" ? float(far) : far as TslNode;
  return n.mul(f).div(f.sub(n).mul(d).sub(f));
}
export function pmremTexture(texture:TslArg, direction?:TslArg, level?:TslArg):TslNode {
  return tslCall("pmremTexture", 0, [texture, direction === undefined ? normalWorld : direction, level === undefined ? float(0) : level]);
}
export function vertexColor(index:number = 0):TslNode {
  return tslCall("attribute", 0, [index > 0 ? "color" + index : "color", "vec4"]);
}
export function triplanarTexture(textureXNode:TslNode, textureYNode:TslNode | null = null, textureZNode:TslNode | null = null, scaleNode:number | TslNode = 1, positionNode:TslNode = positionWorld, normalNode:TslNode = normalWorld):TslNode {
  const y = textureYNode === null ? textureXNode : textureYNode;
  const z = textureZNode === null ? textureXNode : textureZNode;
  return tslCall("triplanarTexture", 0, [textureXNode, y, z, scaleNode, positionNode, normalNode]);
}
// three's lights([...]): the native TSL call takes each light as its own argument.
export function lights(list:readonly TslArg[]):TslNode {
  return tslCall("lights", 0, [...list]);
}
// three's equirectUV(direction): the spherical UV of a direction, used to sample an equirectangular map.
export function equirectUV(direction:TslArg):TslNode {
  const d = typeof direction === "number" ? vec3(direction) : direction as TslNode;
  return vec2(
    atan(d.z, d.x).mul(0.15915494309189535).add(0.5),
    tslCall("asin", 0, [clamp(d.y, -1, 1)]).mul(0.3183098861837907).add(0.5),
  );
}
// three's normalFlat: the geometric normal from the fragment's view-space derivatives.
export const normalFlat:TslNode = normalize(cross(dFdx(positionView), dFdy(positionView)));
// Post addon facades: configure like three's node and stay safe when the pipeline is disabled.
class GodraysNode extends TslNode {
  readonly density = { value: 0.7 };
  readonly maxDensity = { value: 0.5 };
  readonly raymarchSteps = { value: 60 };
  constructor() { super(0); }
}
export function godrays(_depth: TslArg, _view: TslArg, _light: TslArg): TslNode { return new GodraysNode(); }
export function sharpen(input: TslArg, _strength?: TslArg, _legacy?: boolean): TslNode {
  return typeof input === "number" ? float(input) : input as TslNode;
}

export const metalness = materialMetalness;
export const roughness = materialRoughness;
export const modelWorldMatrixInverse = inverse(modelWorldMatrix);
function noiseScalar(value:number | TslNode):TslNode {
  return typeof value === "number" ? float(value) : value;
}
export function mx_fractal_noise_float(position:TslNode, octaves:number = 3, lacunarity:number | TslNode = 2, diminish:number | TslNode = 0.5, amplitude:number | TslNode = 1):TslNode {
  if (!(octaves >= 0 && octaves <= 16 && Math.floor(octaves) === octaves)) throw new Error("TN_NATIVE_FRACTAL_OCTAVES");
  let p = vec3(position);
  let sum = float(0);
  let weight = float(1);
  for (let i = 0; i < octaves; i++) {
    sum = sum.add(weight.mul(tslCall("mx_noise_float", 0, [p])));
    weight = weight.mul(noiseScalar(diminish));
    p = p.mul(noiseScalar(lacunarity));
  }
  return sum.mul(noiseScalar(amplitude));
}
let nextStorage = 0;
export class StorageBufferNode<T extends string = string> {
  readonly isStorageBufferNode = true;
  private atomic = 0;
  private name = "nodeStorageBuffer" + (++nextStorage).toString();
  private elements:TslNode[] = [];
  constructor(readonly value:InstancedBufferAttribute, readonly bufferType:T) {}
  toAtomic():this {
    if (this.bufferType !== "uint" && this.bufferType !== "int") throw new Error("TN_TSL toAtomic: expected integer elements");
    this.atomic = 1;
    for (const node of this.elements) tslCall("storage:atomic", node.nodeId, []);
    this.elements.length = 0;
    return this;
  }
  setPBO(_enabled:boolean):this { return this; }
  element(index:TslArg):TslNode {
    const node = tslCall("storage:object", 0, [this.value, this.bufferType, this.name, index, this.atomic]);
    if (!this.atomic) this.elements.push(node);
    return node;
  }
  toAttribute():TslNode { return varying(this.element(instanceIndex)); }
}
export function storage(attribute:InstancedBufferAttribute, type:string = "float", _count?:number):StorageBufferNode {
  if (!attribute) throw new Error("TN_TSL storage: expected an attribute");
  return new StorageBufferNode(attribute, type);
}
export function instancedArray<T extends string>(count:number | Float32Array | Uint32Array, type:T):StorageBufferNode<T> {
  const size = type === "float" || type === "int" || type === "uint" ? 1 : type === "vec2" || type === "uvec2" ? 2 : type === "vec3" || type === "vec4" || type === "uvec4" ? 4 : 0;
  if (size === 0) throw new Error("TN_TSL storage: unsupported type " + type);
  if (typeof count !== "number") {
    const width = type === "vec3" ? 3 : size;
    if (!count.length || count.length % width || (type.startsWith("u") !== (count instanceof Uint32Array)) || type === "int") throw new Error("TN_TSL_ARGUMENT instancedArray data");
    if (width !== size) {
      const padded = new Float32Array(count.length / 3 * 4);
      for(let i=0;i<count.length;i++) padded[Math.floor(i / 3)*4 + i%3] = count[i];
      return new StorageBufferNode(new InstancedBufferAttribute(padded, size), type);
    }
    return new StorageBufferNode(new InstancedBufferAttribute(count, size), type);
  }
  if (!(count > 0 && Number.isSafeInteger(count))) throw new Error("TN_TSL_ARGUMENT instancedArray");
  const data = type.startsWith("u") ? new Uint32Array(count * size) : type === "int" ? new Int32Array(count) : new Float32Array(count * size);
  return new StorageBufferNode(new InstancedBufferAttribute(data, size), type);
}
export function attribute<T extends string>(name:string, type:T):TslNode { return tslCall("attribute",0,[name,type]); }
export function traa(input:TslNode, depth:TslNode, velocity:TslNode, camera:Camera):TslNode {
  return tslCall("traa", 0, [input, depth, velocity, camera]);
}
// The factory samples the frame attachments. Explicit COLOR passes own separate targets.
export const output = "output";
interface ISceneMrt { output?: string; normal?: TslNode; metalness?: TslNode; roughness?: TslNode; velocity?: () => TslNode; }
export function mrt(slots:ISceneMrt):ISceneMrt {
  if (slots.output !== output || slots.normal !== normalView) throw new Error("TN_NATIVE_MRT_UNSUPPORTED");
  return slots;
}
export class PassNode {
  private slots:ISceneMrt | null = null;
  static readonly COLOR = "color";
  private scale=1;
  private target:RenderTarget | undefined;
  private disposed=false;
  constructor(private readonly scope:string, readonly scene:Scene, readonly camera:Camera, options?:{depthBuffer?:boolean;samples?:number}) {
    if (scope==="frame")return;
    if (scope!==PassNode.COLOR || options?.samples)throw new Error("TN_NATIVE_PASS_UNSUPPORTED");
    this.target=new RenderTarget(1,1,{type:1016,depthBuffer:options?.depthBuffer});
  }
  get renderTarget():RenderTarget {
    if(!this.target)throw new Error("TN_NATIVE_PASS_TARGET");
    return this.target;
  }
  setResolutionScale(scale:number):this {
    if(!this.target || !Number.isFinite(scale) || scale<=0)throw new Error("TN_NATIVE_PASS_RESOLUTION_SCALE");
    this.scale=scale;
    return this;
  }
  setSize(width:number,height:number):void {
    const target=this.renderTarget;
    const w=Math.max(1,Math.floor(width*this.scale));
    const h=Math.max(1,Math.floor(height*this.scale));
    if(target.width!==w || target.height!==h)target.setSize(w,h);
  }
  dispose():void {
    this.disposed=true;
    scenePasses.delete(this);
    this.target?.dispose();
    this.target=undefined;
  }
  setMRT(layout:ISceneMrt):void { this.slots = layout; }
  getTextureNode(name:string = "output"):TslNode {
    if(this.disposed)throw new Error("TN_NATIVE_PASS_DISPOSED");
    if(this.target) {
      if(name!=="output")throw new Error("TN_NATIVE_PASS_TEXTURE_UNSUPPORTED "+name);
      scenePasses.add(this);
      return texture(this.target.texture);
    }
    if (name === "metalness" || name === "roughness") {
      if (this.slots === null) throw new Error("TN_NATIVE_PASS_TEXTURE_UNSUPPORTED " + name);
      const alpha = postTexture("normal").a;
      const metal = alpha.greaterThan(0.125).select(alpha.mul(0.5).floor().div(7), 0);
      const rough = alpha.greaterThan(0.125).select(alpha.sub(alpha.mul(0.5).floor().mul(2)).sub(0.25).mul(2).clamp(0,1), 1);
      const value = name === "metalness" ? metal : rough;
      return vec4(value, value, value, 1);
    }
    if (name !== "output" && name !== "depth" && name !== "velocity" && !(name === "normal" && this.slots !== null))
      throw new Error("TN_NATIVE_PASS_TEXTURE_UNSUPPORTED " + name);
    return postTexture(name === "output" ? "scene" : name);
  }
  getViewZNode(name:string = "depth"):TslNode {
    const depth = this.getTextureNode(name).x;
    return cameraNear.mul(cameraFar).div(cameraFar.sub(cameraNear).mul(depth).sub(cameraFar));
  }
  getLinearDepthNode(name:string = "depth"):TslNode {
    return viewZToOrthographicDepth(this.getViewZNode(name), cameraNear, cameraFar);
  }
}
export const scenePasses = new Set<PassNode>();
declare function scriptTslEffect(node:number,name:Uint8Array,value:number):number;
export function effectParameter(node:TslNode, name:string, value:number):void {
  if(!scriptTslEffect(node.nodeId,tslEncoder.encode(name+"\\0"),value)) throw new Error("TN_TSL_EFFECT_PARAMETER "+name);
}
export function postTexture(name:string):TslNode {
  if (name !== "scene" && name !== "depth" && name !== "normal" && name !== "emissive" && name !== "indirectDiffuse" && name !== "albedo" && name !== "translucent" && name !== "velocity")
    throw new Error("TN_NATIVE_PASS_TEXTURE_UNSUPPORTED "+name);
  if (!scriptTslPush(3, 0, tslEncoder.encode(name))) throw new Error("TN_TSL_ARGUMENT texture");
  return tslCall("texture", 0, []);
}
export function pipelineOutput(node:TslNode, transform:number):TslNode {
  return tslCall("pipelineOutput",0,[node,transform]);
}
// Native effects use the live render camera. A non-node normal selects depth reconstruction.
export function ao(depth:TslNode, normal:TslNode|null, camera:Camera):TslNode {
  return tslCall("ao",0,[depth,normal??0,camera]);
}
// The engine's own SSRNode and SMAANode: the effects V8 builds through three-native's ssr() and smaa().
export function ssr(color:TslNode, depth:TslNode, normal:TslNode, metalness:TslNode, roughness:TslNode):TslNode {
  return tslCall("ssr",0,[color,depth,normal,metalness,roughness]);
}
export function smaa(input:TslNode):TslNode {
  return tslCall("smaa",0,[input]);
}
export const viewportCoordinate:TslNode = screenCoordinate;
export function compute(node:TslNode, count:number, workgroupSize?:number):TslNode {
  return workgroupSize === undefined ? node.compute(count) : node.compute(count, workgroupSize);
}
export function cubeTexture(value:EngineObject, uvNode?:TslArg, level?:TslArg):TslNode {
  const args:TslArg[] = [value];
  if (level !== undefined) { args.push(uvNode ?? normalWorld, level); }
  else if (uvNode !== undefined) { args.push(uvNode); }
  return tslCall("cubeTexture", 0, args);
}
export function film(input:TslNode, intensity?:TslArg, uvNode?:TslArg):TslNode {
  const args:TslArg[] = [input];
  if (uvNode !== undefined) { args.push(intensity ?? 1, uvNode); }
  else if (intensity !== undefined) { args.push(intensity); }
  return tslCall("film", 0, args);
}
export function lut3D(input:TslNode, lut:TslNode, size:number, intensity:TslArg = 1):TslNode {
  return tslCall("lut3D", 0, [input, lut, size, intensity]);
}
export function ssgi(..._args:unknown[]):TslNode {
  throw new Error("TN_NATIVE_UNSUPPORTED_SSGI: use WorldEnvironment ssgiEnabled for native SSGI");
}
export function rotateUV(uvNode:TslNode, rotation:TslArg, centerNode:TslArg = vec2(0.5, 0.5)):TslNode {
  const centered = uvNode.sub(centerNode);
  const c = cos(rotation);
  const s = sin(rotation);
  return vec2(centered.x.mul(c).sub(centered.y.mul(s)), centered.x.mul(s).add(centered.y.mul(c))).add(centerNode);
}
export function denoise(input:TslNode,depth:TslNode,normal:TslNode|null,camera:Camera,layout?:number):TslNode {
  return tslCall("denoise",0,layout===undefined ? [input,depth,normal??0,camera] : [input,depth,normal??0,camera,layout]);
}
export function pass(scene:Scene, camera:Camera):PassNode { return new PassNode("frame", scene, camera); }
// The native backend refuses both of these by name in three-native/tsl-extras.ts.
export function context():TslNode { throw new Error("TN_NATIVE_UNSUPPORTED_CONTEXT"); }
export function velocity():TslNode { throw new Error("TN_NATIVE_UNSUPPORTED_VELOCITY"); }
interface IReferenceTarget { readonly bias?: number; readonly density?: number; }
type ReferenceTarget = FogExp2 | IReferenceTarget;
function referenceValue(target:ReferenceTarget, property:string):number {
  if (target instanceof FogExp2) return target.density;
  return property === "bias" ? (target.bias as number) : (target.density as number);
}
class BiasReference {
  constructor(readonly target:ReferenceTarget, readonly property:string, readonly node:UniformNode<string,number>) {}
}
const references:BiasReference[] = [];
export function reference(property:string, type:string, target:ReferenceTarget):TslNode {
  if ((property !== "bias" && property !== "density") || type !== "float") throw new Error("TN_TSL_REFERENCE_TYPE " + property);
  const initial = referenceValue(target, property);
  const node = uniform(initial);
  references.push(new BiasReference(target, property, node));
  return node;
}
export function tslUpdateReferences(camera:Camera | null = null, scene:Scene | null = null, frameId:number = 0, renderer:IQuadRenderer | null = null):void {
  const frame:NodeFrame = {camera, scene, frameId, renderId:frameId, renderer};
  const previous = flushBeforeQuad;
  flushBeforeQuad = true;
  try {
    for (const node of customNodes) {
      if (node.updateBeforeType === "frame") node.updateBefore(frame);
      else if (node.updateBeforeType !== "none") throw new Error("TN_NATIVE_TEMPNODE_UPDATE_TYPE");
    }
  } finally {
    flushBeforeQuad = previous;
  }
  for (const update of uniformUpdates) update(frame);
  for (const item of references) item.node.value = referenceValue(item.target, item.property);
}
export function struct(layout:Record<string,string>, name:string = "NativeStruct"):(...args:TslArg[])=>TslNode {
  const fields:TslArg[] = [name];
  for (const [key, type] of Object.entries(layout)) { fields.push(key); fields.push(type); }
  const schema = tslCall("struct", 0, fields);
  return (...args:TslArg[]) => tslCall("struct:new", schema.nodeId, args);
}

export function fog(color:TslNode, factor:TslArg):TslNode { return vec4(color, factor); }
export function densityFogFactor(density:TslArg):TslNode {
  const near = tslCall("cameraNear", 0, []);
  const viewZ = near.add(linearDepth().mul(tslCall("cameraFar", 0, []).sub(near)));
  return float(density).mul(density).mul(viewZ).mul(viewZ).negate().exp().oneMinus();
}
export function Fn(body:(params:TslNode[])=>TslNode | void):(...args:(TslNode | number)[])=>TslNode {
  return (...args:(TslNode | number)[]) => {
    tslCall("scope:open", 0, ["Fn"]);
    const result = body(args.map(noiseScalar));
    return tslCall("scope:close", 0, result === undefined ? [] : [result]);
  };
}
export function If(condition:TslNode, body:()=>void):TslNode {
  tslCall("scope:open", 0, []);
  body();
  return tslCall("If", 0, [condition, tslCall("scope:close", 0, [])]);
}
interface LoopSpec {start:number|TslNode;end:number|TslNode;condition?:string;type?:string;}
function loopBody(count:number|TslNode|LoopSpec, body:(index:{i:TslNode})=>void, type:string):TslNode {
  const spec=typeof count==="number" || count instanceof TslNode ? undefined : count;
  if(spec?.condition!==undefined && spec.condition!=="<" && spec.condition!=="<=")throw new Error("TN_TSL_LOOP_CONDITION");
  if(spec?.type!==undefined)type=spec.type;
  const limit=typeof count==="number" || count instanceof TslNode ? count : count.end;
  const end=spec?.condition==="<=" ? typeof limit==="number"?limit+1:limit.add(1) : limit;
  const index = tslCall("Loop:index", 0, [type]);
  tslCall("scope:open", 0, []);
  body({i:index});
  const block=tslCall("scope:close",0,[]);
  return spec===undefined ? tslCall("Loop",0,[end,index,block])
    : tslCall("Loop",0,[end,index,block,spec.start]);
}
export function Loop(count:number|TslNode|LoopSpec, second:LoopSpec|((index:{i:TslNode})=>void), third?:string|((index:{i:TslNode;j:TslNode})=>void)):TslNode {
  if(typeof second==="function")return loopBody(count,second,typeof third==="string"?third:"int");
  if(typeof third!=="function")throw new Error("TN_TSL_LOOP_BODY");
  return loopBody(count,({i})=>{loopBody(second,({i:j})=>third({i,j}),"int");},"int");
}
`);
  const renderer = readFileSync(new URL("../../../three-native/src/renderer-utils.ts", import.meta.url), "utf8");
  // scriptw has no Object.assign lowering or constructor-valued arguments.
  appendFileSync(support, renderer.replace("export function defineRendererUtils(Color: new () => object)", "function defineRendererUtils()")
    .replace(/for \(const key of \[([\s\S]*?)\] as const\)\s*Object.assign.*;/u, (_, list) => JSON.parse(`[${list.replace(/,\s*$/, "")}]`).map(k => `state.${k} = renderer.${k};`).join("\n")));
  const quad = readFileSync(new URL("tsl-support.ts", import.meta.url),"utf8");
  appendFileSync(support, ffi.functions.some(f=>f.name==="playerDrawTarget")
    ? quad.replace("interface IQuadRenderer extends IRendererStateSurface {",
       "interface IQuadRenderer { getRenderTarget():RenderTarget|null;setRenderTarget(target:RenderTarget|null):void;")
    : quad);
}
