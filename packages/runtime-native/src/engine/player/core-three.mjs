export { DefaultLoadingManager, LoadingManager } from "three/src/loaders/LoadingManager.js";

const loadGltf = globalThis.tn.loadGltf;
export const __tnLoadGltf = loadGltf && (async (bytes, files) => loadGltf(bytes, files));
export const __tnHasDecodedImage = undefined;

import { unsupportedExport } from "../../../../three-native/src/refused.ts";
import {
  Material,
  createGraphMetadata,
  defineObjectSurface,
  defineClassStatics,
  defineObjectDispose,
  defineStorageImages,
  defineTypeFlags,
  syncGeometryViews,
} from "../../../../three-native/src/object-surface.ts";
import { definePropertyBinding } from "../../../../three-native/src/property-binding.ts";
import { defineGridHelper } from "../../../../three-native/src/grid-helper.ts";
import { AnimationUtils, defineCreateInterpolant } from "../../../../three-native/src/animation-utils.ts";
import { defineBox2 } from "../../../../three-native/src/box2.ts";
import { ATTRIBUTE_CLASSES, denormalize, geometryWrites } from "../../../../three-native/src/browser-attribute-sync.ts";
import { defineFloat16BufferAttribute, defineTypedBufferAttribute, defineUploadCallbacks, defineBulkWrites } from "../../../../three-native/src/buffer-attributes.ts";
import { defineEdgesGeometry } from "../../../../three-native/src/edges-geometry.ts";
import { defineLayeredTargets } from "../../../../three-native/src/render-target.ts";
import { defineUnsupportedFieldWarnings } from "../../../../three-native/src/unsupported-fields.ts";
import { UNSUPPORTED_FIELDS } from "../../../../three-native/src/unsupported-field-table.ts";
// Identity-preserving imports over the V8 adapter, never upstream Three.js.
import { audio } from "./core-audio.mjs";
export const {
  ACESFilmicToneMapping,
  AddEquation,
  AdditiveBlending,
  AgXToneMapping,
  AmbientLight,
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  AttachedBindMode,
  BackSide,
  Bone,
  Box3,
  BoxGeometry,
  BufferGeometry,
  Camera,
  CapsuleGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  ClampToEdgeWrapping,
  Color,
  ConeGeometry,
  ConstantAlphaFactor,
  ConstantColorFactor,
  CubeTexture,
  CustomBlending,
  CylinderGeometry,
  DepthTexture,
  DirectionalLight,
  DodecahedronGeometry,
  DoubleSide,
  DstAlphaFactor,
  DstColorFactor,
  DynamicDrawUsage,
  EquirectangularReflectionMapping,
  EquirectangularRefractionMapping,
  Euler,
  EventDispatcher,
  ExtrudeGeometry,
  Float32BufferAttribute,
  FloatType,
  Fog,
  FogExp2,
  FramebufferTexture,
  FrontSide,
  Frustum,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  LOD,
  LatheGeometry,
  Layers,
  LightProbe,
  LightShadow,
  Line,
  LineBasicMaterial,
  LineLoop,
  LineSegments,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  LoopOnce,
  LoopPingPong,
  LoopRepeat,
  Matrix3,
  Matrix4,
  MaxEquation,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  MinEquation,
  MultiplyBlending,
  NearestFilter,
  NeutralToneMapping,
  NoBlending,
  NoColorSpace,
  NoToneMapping,
  NormalBlending,
  NumberKeyframeTrack,
  Object3D,
  OctahedronGeometry,
  OneFactor,
  OneMinusConstantAlphaFactor,
  OneMinusConstantColorFactor,
  OneMinusDstAlphaFactor,
  OneMinusDstColorFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  OrthographicCamera,
  PCFShadowMap,
  PCFSoftShadowMap,
  Path,
  PerspectiveCamera,
  QuadraticBezierCurve3,
  Triangle,
  SplineCurve,
  Spherical,
  SphericalHarmonics3,
  QuadraticBezierCurve,
  LineCurve3,
  LineCurve,
  Line3,
  EllipseCurve,
  Cylindrical,
  CurvePath,
  CubicBezierCurve3,
  CubicBezierCurve,
  ArcCurve,
  Plane,
  PlaneGeometry,
  PointLight,
  PolyhedronGeometry,
  Quaternion,
  QuaternionKeyframeTrack,
  RGBAFormat,
  Ray,
  Raycaster,
  RectAreaLight,
  RepeatWrapping,
  ReverseSubtractEquation,
  RingGeometry,
  Points,
  PointsMaterial,
  RoundedBoxGeometry,
  SRGBColorSpace,
  Scene,
  Shape,
  ShapeGeometry,
  Skeleton,
  SkinnedMesh,
  Sphere,
  SphereGeometry,
  SpotLight,
  Sprite,
  SpriteMaterial,
  SrcAlphaFactor,
  SrcAlphaSaturateFactor,
  SrcColorFactor,
  StaticDrawUsage,
  SubtractEquation,
  SubtractiveBlending,
  TetrahedronGeometry,
  TorusGeometry,
  TorusKnotGeometry,
  TubeGeometry,
  UVMapping,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  VectorKeyframeTrack,
  WireframeGeometry,
  ZeroFactor,
} = globalThis;
// three's PropertyBinding statics and console function over the engine class (shared with Wasm).
export const { PropertyBinding, getConsoleFunction, setConsoleFunction } = definePropertyBinding(
  globalThis.PropertyBinding,
);
// Texture sources (typed array, canvas, ImageBitmap) the engine copies; see core-textures.mjs.
import { DataArrayTexture, DataTexture, Texture } from "./core-textures.mjs";
export {
  CanvasTexture,
  DataArrayTexture,
  DataTexture,
  Data3DTexture,
  DataUtils,
  HalfFloatType,
  ImageBitmapLoader,
  Texture,
  TextureLoader,
} from "./core-textures.mjs";

// three keeps the typed array a BufferAttribute is handed, so a game writes it and sets
// `needsUpdate`. The engine copies it at construction; `needsUpdate` sends the elements the game
// changed since the last sync and writes the engine's own changes (setX, computeVertexNormals)
// back into it, so neither side's write is lost. Instanced and storage attributes keep the public input array.
const attributeSources = new WeakMap();
function syncAttributeSource(attribute) {
  const entry = attributeSources.get(attribute);
  if (!entry) return;
  const { source, synced } = entry;
  let view = attribute.__view;
  // setArray or a resize replaced the storage: the handed array no longer describes it.
  if (!view || view.length !== source.length) {
    attributeSources.delete(attribute);
    attributeShapes.delete(attribute);
    return;
  }
  // The engine compares two arrays of one type in blocks, and marks only the blocks that the game changed.
  if (view.constructor === source.constructor) return void attribute.__syncSource(source, synced);
  // F64 inputs may use F32 storage. Expose the engine view, bypassing a storage array's own getter.
  view = memberOf(globalThis.BufferAttribute.prototype, "array").get.call(attribute);
  for (let i = 0; i < source.length; i++) {
    const wrote = source[i];
    const was = synced[i];
    if (!Object.is(wrote, was)) {
      view[i] = wrote;
      synced[i] = wrote;
    } else if (!Object.is(view[i], view instanceof Float32Array ? Math.fround(was) : was)) {
      source[i] = view[i];
      synced[i] = source[i];
    }
  }
}
function attributeKeepingSource(Native) {
  const nativeNeedsUpdate = (() => {
    for (let proto = Native.prototype; proto; proto = Object.getPrototypeOf(proto)) {
      const found = Object.getOwnPropertyDescriptor(proto, "needsUpdate");
      if (found?.set) return found.set;
    }
    throw new Error(`TN_NATIVE_ATTRIBUTE_SOURCE: ${Native.name} has no needsUpdate setter`);
  })();
  Object.defineProperty(Native.prototype, "needsUpdate", {
    configurable: true,
    set(value) {
      if (value === true) syncAttributeSource(this);
      nativeNeedsUpdate.call(this, value);
    },
  });
  function Attribute(array, ...rest) {
    const attribute = Reflect.construct(Native, [array, ...rest], new.target ?? Attribute);
    if (ArrayBuffer.isView(array) && !(array instanceof DataView)) {
      const retained = Native === globalThis.InstancedBufferAttribute || attribute.isStorageBufferAttribute;
      attributeSources.set(attribute, { source: array, synced: array.slice(), retained });
      // The GPU copy changes only on publication.
      if (retained) Object.defineProperty(attribute, "array", {
        configurable: true,
        get() { return attributeSources.get(this)?.source ?? this.__view; },
      });
    }
    return attribute;
  }
  Attribute.prototype = Native.prototype;
  // The adapter finds the engine class a subclass constructs by walking new.target's prototype chain.
  Object.setPrototypeOf(Attribute, Native);
  Object.defineProperty(Attribute, "name", { value: Native.name });
  return Attribute;
}
// three's per-element getters, `count` and `itemSize` read the attribute's own array. One engine call each made
// a large game's load cross 48 million times, one frame of it 23 s; the browser back end answers them in JS too
// (browser-backend.ts). The view is live engine memory, so an engine write shows with no copy to keep in step.
const attributeShapes = new WeakMap();
// Item writes go through the view too, as on the web (browser-attribute-sync.ts). The engine learns the elements from
// BufferStore::itemWrites: [0] a count of writes, [1] the number of ranges, then [first, end) pairs.
const ITEM_WRITES_ALL = 0xffffffff;
const ITEM_WRITE_RANGES = 512;
function wroteItems(attribute, shape, first, end) {
  if (shape.source) {
    // Keep the comparison baseline current even if the next edit restores the old value.
    for (let i = first; i < end; i++) shape.synced[i] = shape.source[i] = shape.array[i];
  }
  shape.writes ??= attribute.__itemWrites;
  const { writes } = shape;
  writes[0] += 1;
  const ranges = writes[1];
  if (ranges === ITEM_WRITES_ALL) return;
  const last = ranges * 2;
  if (ranges > 0 && first <= writes[last + 1] && end >= writes[last]) {
    if (first < writes[last]) writes[last] = first;
    if (end > writes[last + 1]) writes[last + 1] = end;
  } else if (ranges === ITEM_WRITE_RANGES) writes[1] = ITEM_WRITES_ALL;
  else {
    writes[last + 2] = first;
    writes[last + 3] = end;
    writes[1] = ranges + 1;
  }
}
const memberOf = (prototype, name) => {
  for (let proto = prototype; proto; proto = Object.getPrototypeOf(proto)) {
    const found = Object.getOwnPropertyDescriptor(proto, name);
    if (found) return found;
  }
  throw new Error(`TN_NATIVE_ATTRIBUTE_READ: no ${name}`);
};
// The engine's own getters, which answer for an attribute of any class.
const shapeFields = ["count", "itemSize", "normalized"].map((name) => [
  name,
  memberOf(globalThis.BufferAttribute.prototype, name),
]);
function shapeOf(attribute) {
  let shape = attributeShapes.get(attribute);
  if (shape === undefined) {
    const entry = attributeSources.get(attribute);
    shape = { array: attribute.__view, writes: undefined };
    if (entry?.retained) {
      shape.source = entry.source;
      shape.synced = entry.synced;
    }
    for (const [name, field] of shapeFields) shape[name] = field.get.call(attribute);
    attributeShapes.set(attribute, shape);
  }
  return shape;
}
function readAttributesInJs(prototype) {
  const find = (name) => memberOf(prototype, name);
  for (const [name, field] of shapeFields)
    Object.defineProperty(prototype, name, {
      configurable: true,
      enumerable: field.enumerable,
      get() { return shapeOf(this)[name]; },
      set(value) {
        attributeShapes.delete(this);
        field.set.call(this, value);
      },
    });
  defineBulkWrites(prototype, (target) => target.__view.length);
  const copy = find("copy").value;
  const mirrored = (name) => {
    const run = find(name).value;
    return function (...args) {
      const mirror = attributeSources.get(this)?.retained;
      if (name === "copyAt" && attributeSources.get(args[1])?.retained) syncAttributeSource(args[1]);
      if (mirror) syncAttributeSource(this);
      const result = run.apply(this, args);
      if (mirror && name !== "clone") syncAttributeSource(this);
      return result;
    };
  };
  const read = (attribute, index, lane) => {
    const { array, source, itemSize, normalized } = shapeOf(attribute);
    const value = (source ?? array)[index * itemSize + lane];
    return normalized ? denormalize(value, array) : value;
  };
  const methods = {
    getX(index) { return read(this, index, 0); },
    getY(index) { return read(this, index, 1); },
    getZ(index) { return read(this, index, 2); },
    getW(index) { return read(this, index, 3); },
    getComponent(index, lane) { return read(this, index, lane); },
    // The engine gives a copied attribute new storage.
    copy(source) {
      if (attributeSources.get(source)?.retained) syncAttributeSource(source);
      attributeShapes.delete(this);
      copy.call(this, source);
      if (attributeSources.get(this)?.retained) {
        attributeSources.delete(this);
        Reflect.deleteProperty(this, "array");
      }
      return this;
    },
  };
  // The element of an item that a script may write in place, else -1: the engine converts, refuses or ignores the rest.
  const writable = (shape, index, lanes) => {
    const at = index * shape.itemSize;
    return !shape.normalized && Number.isInteger(index) && at >= 0 && at + lanes <= shape.array.length ? at : -1;
  };
  for (const [lane, name] of ["setX", "setY", "setZ", "setW"].entries()) {
    const set = mirrored(name);
    methods[name] = function (index, value) {
      const shape = shapeOf(this);
      const at = writable(shape, index, lane + 1);
      if (at < 0 || typeof value !== "number") return set.call(this, index, value);
      shape.array[at + lane] = value;
      wroteItems(this, shape, at + lane, at + lane + 1);
      return this;
    };
  }
  const { setXY, setXYZ, setXYZW } = Object.fromEntries(
    ["setXY", "setXYZ", "setXYZW"].map((name) => [name, mirrored(name)]),
  );
  Object.assign(methods, {
    setXY(index, x, y) {
      const shape = shapeOf(this);
      const at = writable(shape, index, 2);
      if (at < 0 || typeof x !== "number" || typeof y !== "number") return setXY.call(this, index, x, y);
      shape.array[at] = x;
      shape.array[at + 1] = y;
      wroteItems(this, shape, at, at + 2);
      return this;
    },
    setXYZ(index, x, y, z) {
      const shape = shapeOf(this);
      const at = writable(shape, index, 3);
      if (at < 0 || typeof x !== "number" || typeof y !== "number" || typeof z !== "number")
        return setXYZ.call(this, index, x, y, z);
      const { array } = shape;
      array[at] = x;
      array[at + 1] = y;
      array[at + 2] = z;
      wroteItems(this, shape, at, at + 3);
      return this;
    },
    setXYZW(index, x, y, z, w) {
      const shape = shapeOf(this);
      const at = writable(shape, index, 4);
      if (at < 0 || typeof x !== "number" || typeof y !== "number" || typeof z !== "number" || typeof w !== "number")
        return setXYZW.call(this, index, x, y, z, w);
      const { array } = shape;
      array[at] = x;
      array[at + 1] = y;
      array[at + 2] = z;
      array[at + 3] = w;
      wroteItems(this, shape, at, at + 4);
      return this;
    },
  });
  // The caller may still hold the input array. Flush its edits before an engine operation
  // that reads the bytes and reflect C++ writes immediately, including edits via a second attribute.
  if (prototype === globalThis.BufferAttribute.prototype || prototype === globalThis.InstancedBufferAttribute.prototype)
    for (const name of ["set", "copyArray", "copyAt", "setComponent", "applyMatrix3", "applyMatrix4",
      "applyNormalMatrix", "transformDirection", "clone"]) {
      methods[name] = mirrored(name);
    }
  for (const [name, value] of Object.entries(methods))
    Object.defineProperty(prototype, name, { configurable: true, writable: true, value });
}
for (const name of ATTRIBUTE_CLASSES) if (globalThis[name]) readAttributesInJs(globalThis[name].prototype);
export const BufferAttribute = attributeKeepingSource(globalThis.BufferAttribute);
export const InstancedBufferAttribute = attributeKeepingSource(globalThis.InstancedBufferAttribute);
// setMatrixAt and setColorAt in place too. The mesh's attribute is kept until the mesh is given another one.
function writeInstancesInJs({ prototype }) {
  const kept = new WeakMap();
  for (const name of ["instanceMatrix", "instanceColor"]) {
    const field = Object.getOwnPropertyDescriptor(prototype, name);
    Object.defineProperty(prototype, name, {
      ...field,
      set(value) {
        kept.delete(this);
        field.set.call(this, value);
      },
    });
  }
  const { copy, setColorAt, setMatrixAt } = prototype;
  // The first element of the item, or -1 for a mesh, an attribute or an index that the engine must answer.
  const itemAt = (mesh, name, index, lanes) => {
    let attributes = kept.get(mesh);
    if (attributes === undefined) {
      attributes = { instanceMatrix: null, instanceColor: null };
      kept.set(mesh, attributes);
    }
    attributes[name] ??= mesh[name];
    if (!attributes[name]) return -1;
    item.attribute = attributes[name];
    item.shape = shapeOf(item.attribute);
    const { array, count, itemSize } = item.shape;
    const fits = itemSize === lanes && array instanceof Float32Array && Number.isInteger(index);
    return fits && index >= 0 && index < count ? index * lanes : -1;
  };
  const item = { attribute: null, shape: null };
  const methods = {
    copy(...args) {
      kept.delete(this);
      return copy.apply(this, args);
    },
    setMatrixAt(index, matrix) {
      const elements = matrix?.elements;
      const at = Array.isArray(elements) && elements.length === 16 ? itemAt(this, "instanceMatrix", index, 16) : -1;
      if (at < 0) return setMatrixAt.call(this, index, matrix);
      const { array } = item.shape;
      for (let lane = 0; lane < 16; lane++) array[at + lane] = elements[lane];
      wroteItems(item.attribute, item.shape, at, at + 16);
      return this;
    },
    setColorAt(index, color) {
      const at = color?.isColor === true ? itemAt(this, "instanceColor", index, 3) : -1;
      if (at < 0) return setColorAt.call(this, index, color);
      const { array } = item.shape;
      array[at] = color.r;
      array[at + 1] = color.g;
      array[at + 2] = color.b;
      wroteItems(item.attribute, item.shape, at, at + 3);
      return this;
    },
  };
  for (const [name, value] of Object.entries(methods))
    Object.defineProperty(prototype, name, { configurable: true, writable: true, value });
}
// With native math a matrix's elements are engine calls themselves, so the one call per item stays.
if (Array.isArray(new globalThis.Matrix4().elements)) writeInstancesInJs(InstancedMesh);

// The binding registry represents the stateless namespaces as native objects.
// With JS math (the player's default) the global is three's own namespace object; otherwise a bound class.
export const MathUtils = typeof globalThis.MathUtils === "function" ? new globalThis.MathUtils() : globalThis.MathUtils;
const skeletonUtils = new globalThis.SkeletonUtils();
export const clone = (root) => {
  const result = skeletonUtils.clone(root);
  graphMetadata.syncGraphMeta(root, result, true);
  return result;
};


// three's BatchedMesh: an engine class (PRD-552), each geometry's instances drawn as one instanced mesh.
export const { BatchedMesh } = globalThis;
// three's InstancedBufferGeometry: an engine class, drawn instanceCount times.
export const { InstancedBufferGeometry } = globalThis;
// three's GridHelper: engine LineSegments with vertex colours (shared definer, ported from three).
export const GridHelper = defineGridHelper(globalThis);
// three's EdgesGeometry, Box2, typed BufferAttributes and AnimationUtils: JS ports over engine classes,
// shared with the Wasm entry (PRD-784 P5-9).
export const EdgesGeometry = defineEdgesGeometry(globalThis);
export const Box2 = defineBox2(globalThis);
defineUploadCallbacks([
  globalThis.BufferAttribute,
  globalThis.Float32BufferAttribute,
  globalThis.InstancedBufferAttribute,
]);
export const Int8BufferAttribute = defineTypedBufferAttribute(BufferAttribute, Int8Array);
export const Uint8BufferAttribute = defineTypedBufferAttribute(BufferAttribute, Uint8Array);
export const Uint8ClampedBufferAttribute = defineTypedBufferAttribute(BufferAttribute, Uint8ClampedArray);
export const Int16BufferAttribute = defineTypedBufferAttribute(BufferAttribute, Int16Array);
export const Uint16BufferAttribute = defineTypedBufferAttribute(BufferAttribute, Uint16Array);
export const Int32BufferAttribute = defineTypedBufferAttribute(BufferAttribute, Int32Array);
export const Uint32BufferAttribute = defineTypedBufferAttribute(BufferAttribute, Uint32Array);
export const Float16BufferAttribute = defineFloat16BufferAttribute(BufferAttribute);
export { AnimationUtils };
// three's track.createInterpolant over the engine tracks (shared with the Wasm entry, PRD-854).
defineCreateInterpolant(globalThis);
// three exports the engine does not provide: refused at use, by name, as on Wasm (unsupportedExport).
export const WebGLRenderer = unsupportedExport("WebGLRenderer");
export const CompressedArrayTexture = unsupportedExport("CompressedArrayTexture");
export const InstancedInterleavedBuffer = unsupportedExport("InstancedInterleavedBuffer");
export const TextureUtils = unsupportedExport("TextureUtils");
// three's CubeRenderTarget, RenderTarget3D and CubeCamera (shared with the Wasm back end).
export const { RenderTarget, CubeRenderTarget, RenderTarget3D, CubeCamera } = defineLayeredTargets(globalThis);
export const { AudioContext, AudioListener, Audio, PositionalAudio, AudioLoader } = audio;

// Native traversal and child enumeration are host callbacks, not a second JS scene graph.
const graphMetadata = createGraphMetadata();
if (LightShadow) graphMetadata.wrapShadowCopies(LightShadow.prototype);
const userData = graphMetadata.userData(false);
const graphUserData = graphMetadata.userData(true);
for (const name of [
  "Object3D",
  "Scene",
  "Mesh",
  "Group",
  ...(globalThis.ClippingGroup ? ["ClippingGroup"] : []),
  ...(globalThis.BundleGroup ? ["BundleGroup"] : []),
  "SkinnedMesh",
  "BatchedMesh",
  "InstancedMesh",
  "Camera",
  "PerspectiveCamera",
  "OrthographicCamera",
  "DirectionalLight",
  "AmbientLight",
  ...(LightProbe ? ["LightProbe"] : []),
  "HemisphereLight",
  "PointLight",
  ...(globalThis.RectAreaLight ? ["RectAreaLight"] : []),
  "SpotLight",
  ...(globalThis.IESSpotLight ? ["IESSpotLight"] : []),
  ...(globalThis.ProjectorLight ? ["ProjectorLight"] : []),
  "Bone",
  "LOD",
  "Sprite",
  "Line",
  "LineSegments",
  "LineLoop",
  "Points",
]) {
  const prototype = globalThis[name].prototype;
  const parent = Object.getOwnPropertyDescriptor(prototype, "parent").get;
  Object.defineProperties(prototype, {
    parent: {
      get() {
        return parent.call(this) ?? null;
      },
    },
    userData: graphUserData,
  });
  if (!("animations" in prototype)) Object.defineProperty(prototype, "animations", graphMetadata.animations);
  // C++ clones the graph. Mirror the JavaScript metadata for each cloned node, as on Wasm.
  const cloneNode = prototype.clone;
  prototype.clone = function (...args) {
    const result = cloneNode.apply(this, args);
    graphMetadata.syncGraphMeta(this, result, Boolean(args[0] ?? true));
    return result;
  };
  graphMetadata.wrapChildren(prototype);
  graphMetadata.wrapCopy(prototype);
  // The engine's walk (`__walk`, shared with the Wasm back end): one call for the whole subtree.
  prototype.traverse = function (callback) {
    for (const object of this.__walk(false)) callback(object);
  };
  // three reads any property of each node; the native lookup knows eleven names and matches nothing else.
  prototype.getObjectsByProperty = function (property, value, result = []) {
    this.traverse((object) => { if (object[property] === value) result.push(object); });
    return result;
  };
  prototype.getObjectByProperty = function (property, value) {
    return this.getObjectsByProperty(property, value)[0];
  };
  prototype.traverseVisible = function (callback) {
    for (const object of this.__walk(true)) callback(object);
  };
}
defineTypeFlags(globalThis);
defineStorageImages(globalThis);
defineClassStatics(globalThis);
// The Wasm facade gets these flags from the catalog. Keep native wrapper chains intact since
// a base class method can require a different native receiver.
Object.assign(BatchedMesh.prototype, { isMesh: true, isObject3D: true });
Data3DTexture.prototype.isTexture = true;
MeshPhysicalMaterial.prototype.isMeshStandardMaterial = true;
if (globalThis.MeshPhysicalNodeMaterial)
  globalThis.MeshPhysicalNodeMaterial.prototype.isMeshStandardNodeMaterial = true;
// LightShadow disposes its maps but has no userData of its own.
for (const name of Object.getOwnPropertyNames(globalThis)) {
  if (name === "LightShadow") continue;
  const prototype = typeof globalThis[name] === "function" ? globalThis[name].prototype : undefined;
  if ((prototype === AnimationClip.prototype || typeof prototype?.dispose === "function") && !Object.hasOwn(prototype, "userData"))
    Object.defineProperty(prototype, "userData", userData);
}
defineObjectDispose(globalThis);
const geometries = [
  BoxGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  PlaneGeometry,
  RingGeometry,
  RoundedBoxGeometry,
  SphereGeometry,
  TorusGeometry,
  LatheGeometry,
  TubeGeometry,
  ShapeGeometry,
  ExtrudeGeometry,
  IcosahedronGeometry,
  CapsuleGeometry,
  DodecahedronGeometry,
  OctahedronGeometry,
  TorusKnotGeometry,
  TetrahedronGeometry,
  PolyhedronGeometry,
  WireframeGeometry,
  InstancedBufferGeometry,
];
// Adapt wrapper inheritance only; native classes continue to own every scene operation.
for (const [base, names] of [
  [
    Object3D,
    [
      Scene,
      Mesh,
      Group,
      Camera,
      Bone,
      LOD,
      Sprite,
      AmbientLight,
      ...(LightProbe ? [LightProbe] : []),
      DirectionalLight,
      HemisphereLight,
      PointLight,
      ...(RectAreaLight ? [RectAreaLight] : []),
      SpotLight,
      Line,
      Points,
    ],
  ],
  [SpotLight, [globalThis.IESSpotLight, globalThis.ProjectorLight].filter(Boolean)],
  [Group, [globalThis.BundleGroup, globalThis.ClippingGroup].filter(Boolean)],
  [Line, [LineSegments, LineLoop]],
  [Camera, [PerspectiveCamera, OrthographicCamera]],
  [Mesh, [SkinnedMesh, InstancedMesh]],
  [BufferGeometry, geometries],
  [BufferAttribute, [Float32BufferAttribute, InstancedBufferAttribute]],
  [Texture, [DepthTexture, DataTexture, DataArrayTexture, globalThis.CanvasTexture, FramebufferTexture].filter(Boolean)],
  [Path, [Shape]],
]) {
  for (const derived of names) Object.setPrototypeOf(derived.prototype, base.prototype);
}
// The type flags three defines on its value classes (`isColor`, `isVector3`, ...).
for (const value of [
  Color,
  Vector2,
  Vector3,
  Vector4,
  Quaternion,
  Euler,
  Matrix3,
  Matrix4,
  Box3,
  Plane,
  Fog,
  FogExp2,
  Texture,
  DepthTexture,
  DataTexture,
  BufferGeometry,
  BufferAttribute,
  InstancedBufferAttribute,
])
  value.prototype[`is${value.name}`] = true;
CatmullRomCurve3.prototype.isCatmullRomCurve3 = true;
// `geometry.attributes.position` inside a vertex loop is a plain property in three. Here each was an engine call, so
// an answer is kept until any geometry changes, as the browser back end keeps it.
const geometryChanges = globalThis.tn.geometryChanges;
// A geometry transform writes its attributes in C++, bypassing the public attribute methods.
// Only geometries given a retained input array need to reconcile the two views.
const storageGeometries = new WeakSet();
for (const { prototype } of new Set([BufferGeometry, ...geometries])) {
  if (!Object.hasOwn(prototype, "getAttribute")) continue;
  const lookup = prototype.getAttribute;
  const kept = new WeakMap();
  Object.defineProperty(prototype, "getAttribute", {
    configurable: true,
    writable: true,
    value(name) {
      let entry = kept.get(this);
      if (entry === undefined || entry.at !== geometryChanges[0]) {
        entry = { at: geometryChanges[0], attributes: new Map() };
        kept.set(this, entry);
      }
      if (!entry.attributes.has(name)) entry.attributes.set(name, lookup.call(this, name));
      return entry.attributes.get(name);
    },
  });
  for (const name of ["setAttribute", "setIndex", "copyAttributesFrom", ...geometryWrites.keys()]) {
    const method = Object.getOwnPropertyDescriptor(prototype, name);
    if (typeof method?.value !== "function") continue;
    Object.defineProperty(prototype, name, {
      ...method,
      value(...args) {
        if (name === "setAttribute" || name === "setIndex" || name === "copyAttributesFrom") {
          const result = method.value.apply(this, args);
          if (name === "copyAttributesFrom" ? storageGeometries.has(args[0]) : attributeSources.get(args[name === "setIndex" ? 0 : 1])?.retained)
            storageGeometries.add(this);
          return result;
        }
        if (!storageGeometries.has(this)) return method.value.apply(this, args);
        // Resolve the current slots so replacing or deleting an attribute detaches its old array.
        const current = this.__attributes;
        const retained = geometryWrites.get(name).map((slot) => current[slot]?.[0])
          .filter((attribute) => attributeSources.get(attribute)?.retained);
        if (name === "computeTangents" || name === "computeVertexNormals") {
          const index = this.index;
          if (attributeSources.get(index)?.retained) syncAttributeSource(index);
        }
        for (const attribute of retained) syncAttributeSource(attribute);
        const result = method.value.apply(this, args);
        for (const attribute of retained) syncAttributeSource(attribute);
        return result;
      },
    });
  }
}
// Ordinary V8 arrays already point into the packed store. Only a caller-owned array needs
// reconciliation before a packed read and after a move, including a replaced index.
function syncBatchAttributes(geometry) {
  if (!storageGeometries.has(geometry)) return;
  for (const [attribute] of Object.values(geometry.__attributes))
    if (attributeSources.get(attribute)?.retained) syncAttributeSource(attribute);
  const index = geometry.index;
  if (attributeSources.get(index)?.retained) syncAttributeSource(index);
}
for (const name of ["addGeometry", "optimize", "copy", "clone"]) {
  const method = Object.getOwnPropertyDescriptor(BatchedMesh.prototype, name);
  if (typeof method?.value !== "function") continue;
  Object.defineProperty(BatchedMesh.prototype, name, {
    ...method,
    value(...args) {
      if (name === "copy" || name === "clone") {
        syncBatchAttributes((name === "copy" ? args[0] : this)?.geometry);
        return method.value.apply(this, args);
      }
      const packed = this.geometry;
      if (name === "addGeometry") syncBatchAttributes(args[0]);
      syncBatchAttributes(packed);
      try {
        return method.value.apply(this, args);
      } finally {
        syncBatchAttributes(packed);
      }
    },
  });
}
// V8 constructs the mesh before returning its wrapper. Its constructor already reads morph targets.
Object.defineProperty(BufferGeometry.prototype, "__tnSyncGeometryViews", {
  configurable: true,
  value() { syncGeometryViews(this); },
});
// attributes/groups, shape.holes and the abstract Material: shared with the Wasm back end.
defineObjectSurface({
  bufferGeometry: BufferGeometry,
  indexClasses: { 16: Uint16BufferAttribute, 32: Uint32BufferAttribute },
  bufferAttribute: BufferAttribute,
  geometries,
  sprite: Sprite,
  meshes: [Mesh, SkinnedMesh, InstancedMesh, BatchedMesh, Points, Line, LineSegments, LineLoop],
  curves: [ArcCurve, CatmullRomCurve3, CubicBezierCurve, CubicBezierCurve3, CurvePath, EllipseCurve,
    LineCurve, LineCurve3, Path, QuadraticBezierCurve, QuadraticBezierCurve3, Shape, SplineCurve],
  shape: Shape,
  clippingGroup: globalThis.ClippingGroup,
  lod: LOD,
  raycaster: Raycaster,
  cameras: [PerspectiveCamera, OrthographicCamera],
  skeleton: Skeleton,
  materials: [
    LineBasicMaterial,
    MeshBasicMaterial,
    MeshLambertMaterial,
    MeshPhongMaterial,
    MeshPhysicalMaterial,
    MeshStandardMaterial,
    SpriteMaterial,
    PointsMaterial,
  ],
});
export { Material };

// A write to a renderer field the engine ignores warns once (TN_NATIVE_FIELD_UNSUPPORTED), as on Wasm. The
// layered render targets are exports, not globals; core-webgpu.mjs covers the node materials.
defineUnsupportedFieldWarnings(UNSUPPORTED_FIELDS, { __proto__: globalThis, CubeRenderTarget, RenderTarget3D });

// three's blending constant "use the material's own blending" (constants.js). It is a value in three,
// not an engine class, so it has no catalog entry; `new BlendMode(MaterialBlending)` names it.
export const MaterialBlending = 6;
// The store widens RED and RG texels to the RGBA three samples them as (bindings_material.cpp).
export const RedFormat = 1028;
export const RGFormat = 1030;
// three's older spelling of LinearMipmapLinearFilter.
export const LinearMipMapLinearFilter = LinearMipmapLinearFilter;

// three r185 constants that core's own modules compare against and the Wasm engine already exports
// with these catalog values. CustomToneMapping is the mode the tone-mapping library compiles
// (tone-mapping.ts); the depth and shadow-map values only label what the engine refuses or ignores.
export const LessEqualCompare = 515;
export const GreaterEqualCompare = 518;
export const CustomToneMapping = 5;
export const AlwaysDepth = 1;
export const VSMShadowMap = 3;
// three's interpolation and animation blend constants (constants.js); the engine's keyframe track and
// AnimationClip constructors accept exactly these values.
export const InterpolateDiscrete = 2300;
export const InterpolateLinear = 2301;
export const InterpolateSmooth = 2302;
export const NormalAnimationBlendMode = 2500;
export const AdditiveAnimationBlendMode = 2501;
