export { DefaultLoadingManager, LoadingManager } from "three/src/loaders/LoadingManager.js";

const loadGltf = globalThis.tn.loadGltf;
export const __tnLoadGltf = loadGltf && (async (bytes, files) => loadGltf(bytes, files));
export const __tnHasDecodedImage = undefined;

import { unsupportedExport } from "../../../../three-native/src/refused.ts";
import {
  Material,
  defineObjectSurface,
  defineClassStatics,
  defineReleaseNoops,
  defineTypeFlags,
} from "../../../../three-native/src/object-surface.ts";
import { definePropertyBinding } from "../../../../three-native/src/property-binding.ts";
import { defineGridHelper } from "../../../../three-native/src/grid-helper.ts";
import { AnimationUtils, defineCreateInterpolant } from "../../../../three-native/src/animation-utils.ts";
import { defineBox2 } from "../../../../three-native/src/box2.ts";
import { ATTRIBUTE_CLASSES, denormalize } from "../../../../three-native/src/browser-attribute-sync.ts";
import { defineFloat16BufferAttribute, defineTypedBufferAttribute, defineUploadCallbacks } from "../../../../three-native/src/buffer-attributes.ts";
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
  DataArrayTexture,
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
  ExtrudeGeometry,
  Float32BufferAttribute,
  FloatType,
  Fog,
  FogExp2,
  FrontSide,
  Frustum,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  LOD,
  LatheGeometry,
  Layers,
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
  RGFormat,
  Ray,
  Raycaster,
  RenderTarget,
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
import { DataTexture, Texture } from "./core-textures.mjs";
export {
  CanvasTexture,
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
// back into it, so neither side's write is lost. `array` stays the view over engine storage.
const attributeSources = new WeakMap();
function syncAttributeSource(attribute) {
  const entry = attributeSources.get(attribute);
  if (!entry) return;
  const { source, synced } = entry;
  const view = attribute.array;
  // setArray or a resize replaced the storage: the handed array no longer describes it.
  if (!view || view.length !== source.length) return void attributeSources.delete(attribute);
  for (let i = 0; i < source.length; i++) {
    const wrote = source[i];
    const was = synced[i];
    if (wrote !== was) {
      view[i] = wrote;
      synced[i] = wrote;
    } else if (view[i] !== was) {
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
      if (value) syncAttributeSource(this);
      nativeNeedsUpdate.call(this, value);
    },
  });
  function Attribute(array, ...rest) {
    const attribute = Reflect.construct(Native, [array, ...rest], new.target ?? Attribute);
    if (ArrayBuffer.isView(array) && !(array instanceof DataView))
      attributeSources.set(attribute, { source: array, synced: array.slice() });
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
function readAttributesInJs(prototype) {
  const find = (name) => {
    for (let proto = prototype; proto; proto = Object.getPrototypeOf(proto)) {
      const found = Object.getOwnPropertyDescriptor(proto, name);
      if (found) return found;
    }
    throw new Error(`TN_NATIVE_ATTRIBUTE_READ: no ${name}`);
  };
  const fields = ["count", "itemSize", "normalized"].map((name) => [name, find(name)]);
  const shapeOf = (attribute) => {
    let shape = attributeShapes.get(attribute);
    if (shape === undefined) {
      shape = { array: attribute.array };
      for (const [name, field] of fields) shape[name] = field.get.call(attribute);
      attributeShapes.set(attribute, shape);
    }
    return shape;
  };
  for (const [name, field] of fields)
    Object.defineProperty(prototype, name, {
      configurable: true,
      enumerable: field.enumerable,
      get() { return shapeOf(this)[name]; },
      set(value) {
        attributeShapes.delete(this);
        field.set.call(this, value);
      },
    });
  const copy = find("copy").value;
  const read = (attribute, index, lane) => {
    const { array, itemSize, normalized } = shapeOf(attribute);
    const value = array[index * itemSize + lane];
    return normalized && value !== undefined ? denormalize(value, array) : value;
  };
  const methods = {
    getX(index) { return read(this, index, 0); },
    getY(index) { return read(this, index, 1); },
    getZ(index) { return read(this, index, 2); },
    getW(index) { return read(this, index, 3); },
    getComponent(index, lane) { return read(this, index, lane); },
    // The engine gives a copied attribute new storage.
    copy(source) {
      attributeShapes.delete(this);
      copy.call(this, source);
      return this;
    },
  };
  for (const [name, value] of Object.entries(methods))
    Object.defineProperty(prototype, name, { configurable: true, writable: true, value });
}
for (const name of ATTRIBUTE_CLASSES) if (globalThis[name]) readAttributesInJs(globalThis[name].prototype);
export const BufferAttribute = attributeKeepingSource(globalThis.BufferAttribute);
export const InstancedBufferAttribute = attributeKeepingSource(globalThis.InstancedBufferAttribute);

// The binding registry represents the stateless namespaces as native objects.
// With JS math (the player's default) the global is three's own namespace object; otherwise a bound class.
export const MathUtils = typeof globalThis.MathUtils === "function" ? new globalThis.MathUtils() : globalThis.MathUtils;
const skeletonUtils = new globalThis.SkeletonUtils();
export const clone = (root) => skeletonUtils.clone(root);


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
// three's flags on the engine's layered texture, as the Wasm entry sets them (texture-sources.ts).
Object.assign(DataArrayTexture.prototype, { isArrayTexture: true, isDataArrayTexture: true });
// three exports the engine does not provide: refused at use, by name, as on Wasm (unsupportedExport).
export const WebGLRenderer = unsupportedExport("WebGLRenderer");
export const CompressedArrayTexture = unsupportedExport("CompressedArrayTexture");
export const InstancedInterleavedBuffer = unsupportedExport("InstancedInterleavedBuffer");
export const TextureUtils = unsupportedExport("TextureUtils");
// three's CubeRenderTarget, RenderTarget3D and CubeCamera (shared with the Wasm back end).
export const { CubeRenderTarget, RenderTarget3D, CubeCamera } = defineLayeredTargets(globalThis);
export const { AudioContext, AudioListener, Audio, PositionalAudio, AudioLoader } = audio;

// Native traversal and child enumeration are host callbacks, not a second JS scene graph.
const bags = new WeakMap();
// three's userData is the game's object, kept with the wrapper; a game may also replace it (`x.userData = {...}`).
const userData = {
  configurable: true,
  get() {
    if (!bags.has(this)) bags.set(this, {});
    return bags.get(this);
  },
  set(value) {
    bags.set(this, value);
  },
};
for (const name of [
  "Object3D",
  "Scene",
  "Mesh",
  "Group",
  "SkinnedMesh",
  "InstancedMesh",
  "Camera",
  "PerspectiveCamera",
  "OrthographicCamera",
  "DirectionalLight",
  "AmbientLight",
  "HemisphereLight",
  "PointLight",
  "SpotLight",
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
    userData,
  });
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
defineReleaseNoops(globalThis);
defineClassStatics(globalThis);
// three gives Material, Texture and BufferGeometry a userData too: as on Wasm (browser-backend.ts), every engine
// class with a dispose method (prd493's terrain splat writes material.userData.TN_TERRAIN_SPLAT).
for (const name of Object.getOwnPropertyNames(globalThis)) {
  const prototype = typeof globalThis[name] === "function" ? globalThis[name].prototype : undefined;
  if (typeof prototype?.dispose === "function" && !Object.hasOwn(prototype, "userData"))
    Object.defineProperty(prototype, "userData", userData);
}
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
      DirectionalLight,
      HemisphereLight,
      PointLight,
      SpotLight,
      Line,
      Points,
    ],
  ],
  [Line, [LineSegments, LineLoop]],
  [Camera, [PerspectiveCamera, OrthographicCamera]],
  [Mesh, [SkinnedMesh, InstancedMesh]],
  [BufferGeometry, geometries],
  [BufferAttribute, [Float32BufferAttribute, InstancedBufferAttribute]],
  [Texture, [DepthTexture, DataTexture, DataArrayTexture, globalThis.CanvasTexture]],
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
for (const { prototype } of new Set([BufferGeometry, ...geometries])) {
  if (!Object.hasOwn(prototype, "getAttribute")) continue;
  const lookup = prototype.getAttribute;
  const kept = new WeakMap();
  Object.defineProperty(prototype, "getAttribute", {
    configurable: true,
    writable: true,
    value(name) {
      let entry = kept.get(this);
      if (entry === undefined || entry.at !== geometryChanges[0])
        kept.set(this, (entry = { at: geometryChanges[0], attributes: new Map() }));
      let attribute = entry.attributes.get(name);
      if (attribute === undefined) entry.attributes.set(name, (attribute = lookup.call(this, name)));
      return attribute;
    },
  });
}
// attributes/groups, shape.holes and the abstract Material: shared with the Wasm back end.
defineObjectSurface({
  bufferGeometry: BufferGeometry,
  bufferAttribute: BufferAttribute,
  geometries,
  shape: Shape,
  raycaster: Raycaster,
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
