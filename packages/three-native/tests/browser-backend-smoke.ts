// PRD-532: the browser-JS back end over the real Wasm ABI (tn-native-engine-abi-module), under node.
//   tsx tests/browser-backend-smoke.ts <path to tn-native-engine-abi-module.js>
// Prints TN_BROWSER_BACKEND_OK and exits 0 when every check holds; names the first that fails.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import type * as THREE from "three";

import { defineBufferGeometryUtils } from "../src/addons/merge-geometries.js";
import { definePostEffects } from "../src/addons/post-effects.js";
import { defineScreenSpaceReflections } from "../src/addons/screen-space.js";
import type { defineAudioClasses } from "../src/audio.js";
import {
  type IEngineRef,
  type IRegistryDump,
  TSL_NODE,
  type TnAbiModule,
  createWasmRuntime,
  defineBrowserClasses,
  engineRef,
} from "../src/browser-backend.js";
import { bindWebEngine } from "../src/browser-entry.js";
import { type ITslRuntime, type TslArgValue, defineTsl } from "../src/browser-tsl.js";
import { definePass } from "../src/pass-node.js";
import { defineReflector } from "../src/reflector.js";
import type { ConstClasses } from "../src/tsl-uniforms.js";

const modulePath = process.argv[2];
if (modulePath === undefined) throw new Error("usage: browser-backend-smoke.ts <abi module .js>");
const createTnAbi = createRequire(import.meta.url)(
  path.resolve(modulePath),
) as () => Promise<TnAbiModule>;
const registry = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "..", "api", "native-registry.json"), "utf8"),
) as IRegistryDump;

// The back end mirrors three's API, so three's declarations type it.
const abi = await createTnAbi();
const runtime = createWasmRuntime(abi);
const engine = defineBrowserClasses(registry, runtime);
const {
  AmbientLight,
  Box3,
  BoxGeometry,
  Color,
  DataTexture,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  LineBasicNodeMaterial,
  MeshLambertNodeMaterial,
  MeshPhongNodeMaterial,
  MeshStandardNodeMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Texture,
  Vector2,
  Vector3,
  Vector4,
} = engine.classes as unknown as typeof THREE;

const constClasses = engine.classes as unknown as ConstClasses;

function check(condition: boolean, what: string): void {
  if (!condition) {
    process.stderr.write(`TN_BROWSER_BACKEND_FAILED: ${what}\n`);
    process.exit(1);
  }
}

const v = new Vector3(1, 2, 3);
check(v.add(new Vector3(1, 1, 1)) === v, "a chaining method returns its own wrapper");
check(v.x === 2 && v.y === 3 && v.z === 4, `Vector3.add (${v.x}, ${v.y}, ${v.z})`);
v.x = 7;
check(v.x === 7, "a setter reaches the engine");

const material = new MeshStandardMaterial();
{
  const tint = new Color().setRGB(0.25, 0.5, 0.75);
  const dst = new MeshStandardMaterial();
  const old = dst.blendColor;
  dst.blendColor = tint;
  tint.r = 0.875;
  check(dst.blendColor === tint && dst.clone().blendColor.r === 0.875, "blendColor assignment");
  dst.setValues({ blendColor: 0x00ff00 });
  check(dst.blendColor === tint && tint.g === 1 && old.g === 0, "blendColor setValues");
  const src = new MeshStandardMaterial();
  src.blendColor.b = 0.375;
  dst.copy(src);
  check(dst.blendColor === tint && tint.b === 0.375, "blendColor copy preserves assigned view");
}

const mesh = new Mesh(new BoxGeometry(1, 1, 1), material);
// A world query needs current transforms, but must leave unrelated vertex edits for the next consumer.
{
  const { AnimationClip, AnimationMixer, Bone, NumberKeyframeTrack, Raycaster } =
    engine.classes as unknown as typeof THREE;
  const bone = new Bone();
  const parent = new Group();
  parent.add(bone);
  const Track = NumberKeyframeTrack as unknown as new (
    name: string,
    times: number[],
    values: number[],
  ) => THREE.NumberKeyframeTrack;
  const clip = new AnimationClip("slide", 2, [new Track(".position[x]", [0, 2], [0, 20])]);
  const mixer = new AnimationMixer(bone);
  const action = mixer.clipAction(clip);
  action.play();
  check(action.getClip() === clip && action.getRoot() === bone, "initial action references");
  const out = new Vector3();
  bone.getWorldPosition(out);
  mixer.update(0.5);
  parent.position.x = 3;
  check(bone.getWorldPosition(out).x === 8, "bone sees this tick's animation and moved parent");
  mixer.stopAllAction();
  mixer.uncacheClip(clip);
  const next = mixer.clipAction(clip);
  check(
    next !== action && next.getClip() === clip && next.getRoot() === bone,
    "fresh action after uncache",
  );
  const box = new Mesh(new BoxGeometry(1, 1, 1), material);
  const position = box.geometry.getAttribute("position");
  if (position === null) throw new Error("box is missing its position attribute");
  const ref = engineRef(position) as IEngineRef;
  const first = position.array[0] as number;
  const ray = new Raycaster(new Vector3(0, 0, 3), new Vector3(0, 0, -1));
  engine.flush();
  for (const consumer of ["draw", "raycast"]) {
    const before = runtime.attributeArray?.(ref)[0];
    const after = consumer === "draw" ? first + 1 : first;
    position.array[0] = after;
    bone.getWorldPosition(out);
    check(runtime.attributeArray?.(ref)[0] === before, "bone query defers vertex upload");
    if (consumer === "draw") engine.flush();
    else ray.intersectObject(box);
    check(runtime.attributeArray?.(ref)[0] === after, `vertex upload reaches ${consumer}`);
  }
}

// A dotted getter with no setter is still a holder (rain's lightning reads geometry.drawRange.count).
// three's CustomBlending state and premultipliedAlpha reach the engine (PRD-777: the spell port's OIT accumulation).
{
  const blended = new MeshBasicNodeMaterial() as unknown as Record<string, unknown>;
  check(
    blended.premultipliedAlpha === false &&
      blended.blendSrc === 204 &&
      blended.blendDstAlpha === null,
    `three's blend defaults (premultipliedAlpha ${String(blended.premultipliedAlpha)}, blendSrc ${String(blended.blendSrc)}, blendDstAlpha ${String(blended.blendDstAlpha)})`,
  );
  Object.assign(blended, {
    blending: 5, // CustomBlending
    blendSrc: 201, // OneFactor
    blendDst: 201,
    blendEquation: 100, // AddEquation
    blendSrcAlpha: 200, // ZeroFactor
    blendDstAlpha: 205, // OneMinusSrcAlphaFactor
    blendEquationAlpha: 102, // ReverseSubtractEquation
    premultipliedAlpha: true,
  });
  check(
    blended.blending === 5 &&
      blended.blendSrc === 201 &&
      blended.blendSrcAlpha === 200 &&
      blended.blendDstAlpha === 205 &&
      blended.blendEquationAlpha === 102 &&
      blended.premultipliedAlpha === true,
    "CustomBlending, its factors and premultipliedAlpha read back from the engine",
  );
  blended.blendDstAlpha = null;
  check(blended.blendDstAlpha === null, "blendDstAlpha = null reads back null");
  let refused = "";
  try {
    blended.blendSrc = 999;
  } catch (error) {
    refused = String(error);
  }
  check(refused.includes("blendSrc"), `an unknown blend factor is refused by name: ${refused}`);
}
const ranged = new BoxGeometry(1, 1, 1);
ranged.setDrawRange(0, 0);
check(
  ranged.drawRange?.count === 0,
  `geometry.drawRange.count reads the engine: ${ranged.drawRange?.count}`,
);
// The registry's `[offset, 0]` fields are byte flags read in place, not doubles.
check(
  mesh.castShadow === false && mesh.visible === true,
  `flag fields read as booleans (castShadow ${String(mesh.castShadow)}, visible ${String(mesh.visible)})`,
);
mesh.castShadow = true;
check(mesh.castShadow === true, "a set flag field reads back");
// three's morphTargetInfluences is a plain array: assigned whole (core's projection shares the source's) or per index.
mesh.morphTargetInfluences = [0.25, 0.5];
check(
  mesh.morphTargetInfluences[1] === 0.5,
  "an assigned morphTargetInfluences reaches the engine",
);
mesh.morphTargetInfluences[0] = 0.75;
check(
  mesh.morphTargetInfluences[0] === 0.75,
  "an index write to morphTargetInfluences reaches the engine",
);
const position = mesh.position;
check(position === mesh.position, "a member object keeps one identity");
mesh.position.x = 5;
mesh.updateMatrixWorld();
check(
  mesh.matrixWorld.elements[12] === 5,
  `matrixWorld.elements[12] is ${mesh.matrixWorld.elements[12]}`,
);
check(mesh.material === material, "the material member is the constructor's material");
material.color.r = 0.25;
check(
  (mesh.material as THREE.MeshStandardMaterial).color.r === 0.25,
  "a member chain writes through",
);
const geometry = mesh.geometry;
check(geometry === mesh.geometry, "the geometry member keeps one identity");
const bounds = new Box3().setFromObject(mesh);
check(bounds.min.x === 4.5 && bounds.max.x === 5.5, "object bounds include the world transform");
check(new Box3().setFromObject(mesh, true).equals(bounds), "precise object bounds reach vertices");
check(
  new Box3().expandByObject(mesh).equals(bounds),
  "expandByObject reaches the same scene bounds",
);
const worldPosition = new Vector3();
const worldScale = new Vector3();
const worldDirection = new Vector3();
const worldQuaternion = new Quaternion();
check(
  mesh.getWorldPosition(worldPosition) === worldPosition && worldPosition.x === 5,
  "world position returns its target",
);
check(
  mesh.getWorldScale(worldScale) === worldScale && worldScale.x === 1,
  "world scale returns its target",
);
check(
  mesh.getWorldDirection(worldDirection) === worldDirection && worldDirection.z === 1,
  "world direction returns its target",
);
check(
  mesh.getWorldQuaternion(worldQuaternion) === worldQuaternion && worldQuaternion.w === 1,
  "world quaternion returns its target",
);
const camera = new PerspectiveCamera(60, 1, 0.1, 100);
camera.position.z = 5;
camera.updateMatrixWorld();
const projected = new Vector3();
check(
  projected.project(camera) === projected && projected.z > 0,
  "camera projection returns the vector",
);
check(
  projected.unproject(camera) === projected && Math.abs(projected.z) < 1e-12,
  "camera unprojection reverses projection",
);
let refused = "";
try {
  mesh.applyMatrix4("not a matrix" as never);
} catch (error) {
  refused = String(error);
}
check(refused.includes("TN_ABI_"), `an engine refusal surfaces as an error (${refused || "none"})`);

// Callbacks: the engine fires onBeforeRender (here through the module's test hook, as the renderer
// would before a draw) and the closure gets three's arguments and the mesh as `this`.
const scene = new Scene();
scene.add(mesh);
let seen = "";
const callback = function (
  this: unknown,
  renderer: unknown,
  s: unknown,
  camera: unknown,
  g: unknown,
  m: unknown,
  group: unknown,
) {
  seen = [
    renderer === null,
    s === scene,
    camera === null,
    g === mesh.geometry,
    m === mesh.material,
    group === null,
    this === mesh,
  ].join();
};
mesh.onBeforeRender = callback as never;
check(mesh.onBeforeRender === (callback as never), "the callback reads back");
const fire = () => {
  const ref = engineRef(mesh);
  if (ref === undefined) throw new Error("no engine ref");
  const [type, context, index, generation] = ref.key.split(":").map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const pointer = abi._malloc(12);
  const view = new DataView(abi.HEAPU8.buffer);
  view.setUint16(pointer, type, true);
  view.setUint16(pointer + 2, context, true);
  view.setUint32(pointer + 4, index, true);
  view.setUint32(pointer + 8, generation, true);
  const status = (
    abi as unknown as { _tnw_fire_before_render(p: number): number }
  )._tnw_fire_before_render(pointer);
  abi._free(pointer);
  return status;
};
check(fire() === 0, "the engine ran the callback");
check(seen === "true,true,true,true,true,true,true", `callback arguments ${seen}`);
mesh.onBeforeRender = (() => {
  throw new Error("boom");
}) as never;
check(fire() === 1, "a throw comes back as a failure, not a crash");
mesh.onBeforeRender = null as never;
check(mesh.onBeforeRender === null && fire() === 2, "a cleared callback is gone from the engine");
let rejected = "";
try {
  mesh.onBeforeRender = 42 as never;
} catch (error) {
  rejected = String(error);
}
check(rejected.includes("must be a function"), "a non-function callback is refused");
engine.collect();

// three's audio classes on the web engine: bound by the entry over the engine's Object3D, reading
// world poses off the Wasm scene. Node has no WebAudio; a recording context
// stands in for it, so only the engine side is under test here (the WebAudio side: audio.spec.ts).
{
  const web = (await bindWebEngine(createTnAbi, [
    "AudioContext",
    "AudioListener",
    "Audio",
    "PositionalAudio",
    "AudioLoader",
    "Object3D",
    "PerspectiveCamera",
    "Mesh",
    "Scene",
  ])) as unknown as typeof THREE;
  const sound = web as unknown as ReturnType<typeof defineAudioClasses>;
  const heard: string[] = [];
  const spatial = (who: string) => ({
    setPosition: (x: number, y: number, z: number) => heard.push(`${who}:${x},${y},${z}`),
    setOrientation: () => undefined,
  });
  const node = (extra: object = {}) => ({
    connect: () => undefined,
    disconnect: () => undefined,
    ...extra,
  });
  const param = { value: 1, setTargetAtTime: () => undefined };
  sound.AudioContext.setContext({
    currentTime: 0,
    destination: node(),
    listener: spatial("listener"),
    createGain: () => node({ gain: param }),
    createPanner: () => node(spatial("voice")),
    createBufferSource: () =>
      node({ start: () => undefined, stop: () => undefined, playbackRate: param, detune: param }),
  } as never);
  const scene = new web.Scene();
  const camera = new web.PerspectiveCamera();
  const listener = new sound.AudioListener();
  camera.add(listener as never);
  scene.add(camera);
  camera.position.set(0, 1, 5);
  const emptyMesh = Reflect.construct(web.Mesh, [undefined, null]);
  check(
    emptyMesh.geometry?.isBufferGeometry && emptyMesh.material === null,
    "only geometry defaults",
  );
  let rejectedNullGeometry = false;
  try {
    Reflect.construct(web.Mesh, [null]);
  } catch (error) {
    rejectedNullGeometry = String(error).includes("geometry");
  }
  check(rejectedNullGeometry, "explicit null does not construct a mesh with missing geometry");
  const boat = new web.Mesh();
  scene.add(boat);
  const voice = new sound.PositionalAudio(listener);
  boat.add(voice as never);
  voice.setBuffer({ duration: 1 } as AudioBuffer);
  voice.play();
  boat.position.set(-4, 0, 1);
  check(
    listener instanceof web.Object3D && listener.parent === camera,
    "the listener is an engine child",
  );
  check(voice instanceof sound.Audio && voice.parent === boat, "the voice is welded to the mesh");
  // What three's renderer does each frame: world matrices, then each audio object's override.
  scene.updateMatrixWorld(true);
  listener.updateMatrixWorld(true);
  voice.updateMatrixWorld(true);
  check(heard.includes("listener:0,1,5"), `listener pose ${heard.join(" ")}`);
  check(heard.includes("voice:-4,0,1"), `voice pose ${heard.join(" ")}`);
}
// The engine's Shape and ExtrudeGeometry on the web: a hole pushed onto shape.holes is cut, and the
// options object reaches the generator; positions, normals and uvs equal the pinned three's.
{
  type Ctor = new (...args: unknown[]) => Record<string, unknown>;
  const names = ["Shape", "Path", "Vector2", "ExtrudeGeometry", "ShapeGeometry", "BufferGeometry"];
  const web = (await bindWebEngine(createTnAbi, names)) as Record<string, Ctor>;
  // three/webgpu carries every core class; tsx would map a bare `three` to the generated d.ts.
  const upstream = (await import(
    pathToFileURL(
      createRequire(path.join(import.meta.dirname, "../../core/package.json")).resolve(
        "three/webgpu",
      ),
    ).href
  )) as Record<string, Ctor>;
  const build = (K: Record<string, Ctor>): string => {
    const V = K.Vector2 as Ctor;
    const shape = new (K.Shape as Ctor)([new V(-1, -1), new V(1, -1), new V(1, 1), new V(-1, 1)]);
    const hole = new (K.Path as Ctor)() as { absellipse(...args: unknown[]): unknown };
    hole.absellipse(0, 0, 0.5, 0.3, 0, Math.PI * 2, false, 0.4);
    (shape.holes as unknown[]).push(hole);
    const geometries = [
      new (K.ExtrudeGeometry as Ctor)(shape, {
        depth: 0.2,
        bevelSegments: 2,
        curveSegments: 6,
        steps: 2,
      }),
      new (K.ShapeGeometry as Ctor)(shape, 6),
    ] as unknown as { getAttribute(name: string): { array: ArrayLike<number> } }[];
    return JSON.stringify(
      geometries.map((g) =>
        ["position", "normal", "uv"].map((n) => Array.from(g.getAttribute(n).array)),
      ),
    );
  };
  check(build(web) === build(upstream), "web shape geometries equal three's");
  check(
    new (web.ExtrudeGeometry as Ctor)() instanceof (web.BufferGeometry as Ctor),
    "extrude is a BufferGeometry",
  );
}
// The templates' check (src/render/materialAssignments.ts): a material whose hooks are three's
// defaults reads them from Material.prototype, and a game's own hook is told apart (PRD-546).
{
  type Hooks = { onBeforeCompile: unknown; customProgramCacheKey: () => unknown };
  const web = (await bindWebEngine(createTnAbi, ["MeshStandardMaterial", "Material"])) as Record<
    string,
    new () => Hooks
  >;
  const base = (web.Material as unknown as { prototype: Hooks }).prototype;
  const lit = new (web.MeshStandardMaterial as new () => Hooks)();
  check(
    lit.onBeforeCompile === base.onBeforeCompile &&
      lit.customProgramCacheKey === base.customProgramCacheKey &&
      typeof lit.customProgramCacheKey() === "string",
    "Material hooks read three's defaults",
  );
  lit.onBeforeCompile = () => {};
  check(lit.onBeforeCompile !== base.onBeforeCompile, "a game's onBeforeCompile is its own");
}
// three answers a lookup that finds nothing with undefined, not null: sailing's `getObjectByName("rudder")`
// is checked `!== undefined` and read as an object the moment it is not (PRD-617).
{
  const { Group: EngineGroup, Object3D: EngineObject3D } =
    engine.classes as unknown as typeof THREE;
  const group = new EngineGroup();
  group.add(new EngineObject3D());
  check(group.getObjectByName("rudder") === undefined, "getObjectByName finds nothing: undefined");
  check(group.getObjectById(123456) === undefined, "getObjectById finds nothing: undefined");
}
// three's Scene.backgroundRotation is a plain property: sailing's sky assigns it a new Euler (PRD-617).
{
  const { Euler: EngineEuler, Scene: EngineScene } = engine.classes as unknown as typeof THREE;
  const world = new EngineScene();
  world.backgroundRotation = new EngineEuler(0, 1.5, 0);
  world.environmentRotation = new EngineEuler(0.25, 0, 0);
  check(
    world.backgroundRotation.y === 1.5 && world.environmentRotation.x === 0.25,
    `Scene rotation assignment: ${world.backgroundRotation.y}, ${world.environmentRotation.x}`,
  );
}
// three's Matrix4.setPosition takes (x, y, z) as well as a Vector3; the runner template calls it with
// numbers at module scope, where a refusal blanks the page before any bridge installs (PRD-617).
{
  const { Matrix4: EngineMatrix4 } = engine.classes as unknown as typeof THREE;
  const byNumbers = new EngineMatrix4().setPosition(1, 2, 3);
  const byVector = new EngineMatrix4().setPosition(new Vector3(4, 5, 6));
  check(
    byNumbers.elements[12] === 1 && byNumbers.elements[13] === 2 && byNumbers.elements[14] === 3,
    `Matrix4.setPosition(x, y, z): ${byNumbers.elements.slice(12, 15).join(",")}`,
  );
  check(
    byVector.elements[12] === 4 && byVector.elements[14] === 6,
    "Matrix4.setPosition(Vector3) still works",
  );
}
// A Matrix4's copy and equals between engine matrices run over the engine's memory (PRD-573 web cut 2): no
// engine call once both addresses are known, and still right after the Wasm memory grows (the heap view
// is re-read, never kept).
{
  const { Matrix4: EngineMatrix4 } = engine.classes as unknown as typeof THREE;
  const source = new Mesh(new BoxGeometry(1, 1, 1), material);
  source.position.set(1, 2, 3);
  source.updateMatrixWorld();
  const kept = new EngineMatrix4();
  kept.copy(source.matrixWorld);
  kept.equals(source.matrixWorld);
  const counts = new Map<string, number>();
  (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = counts;
  const same = kept.equals(source.matrixWorld);
  source.position.set(4, 5, 6);
  source.updateMatrixWorld();
  const differs = !kept.equals(source.matrixWorld);
  kept.copy(source.matrixWorld);
  (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = undefined;
  const matrixCalls = [...counts].filter(([key]) => /\.(copy|equals)$/u.test(key));
  check(same && differs, "Matrix4.equals answers over memory");
  check(
    kept.elements[12] === 4 && kept.elements[14] === 6,
    `Matrix4.copy over memory: ${kept.elements[12]}`,
  );
  check(
    matrixCalls.length === 0,
    `Matrix4 copy/equals cross no engine call: ${JSON.stringify(matrixCalls)}`,
  );
  const before = abi.HEAPF64.buffer.byteLength;
  const grown = abi._malloc(256 * 1024 * 1024);
  check(abi.HEAPF64.buffer.byteLength > before, "the Wasm memory grew");
  source.position.set(7, 8, 9);
  source.updateMatrixWorld();
  kept.copy(source.matrixWorld);
  check(
    kept.elements[12] === 7 && kept.equals(source.matrixWorld),
    "Matrix4.copy after memory growth",
  );
  abi._free?.(grown);
}
// An object's rotation is written in place and its quaternion synced in JS (PRD-573 web cut 4): no engine
// call, and the same quaternion and world matrix the engine computes for that Euler.
{
  const { Euler: EngineEuler } = engine.classes as unknown as typeof THREE;
  const turned = new Mesh(new BoxGeometry(1, 1, 1), material);
  const reference = new Mesh(new BoxGeometry(1, 1, 1), material);
  void turned.rotation;
  void turned.quaternion; // kept members: their one get is not a per-frame cost
  const counts = new Map<string, number>();
  (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = counts;
  turned.rotation.x = 0.3;
  turned.rotation.y = -1.1;
  turned.rotation.set(0.3, -1.1, 0.7);
  (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = undefined;
  const rotationCalls = [...counts].filter(([key]) => !key.endsWith(".__address"));
  check(
    rotationCalls.length === 0,
    `rotation writes cross no engine call: ${JSON.stringify(rotationCalls)}`,
  );
  reference.quaternion.setFromEuler(new EngineEuler(0.3, -1.1, 0.7));
  const [a, b] = [turned.quaternion, reference.quaternion];
  check(
    Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z) + Math.abs(a.w - b.w) < 1e-12,
    `in-place rotation syncs the quaternion: ${[a.x, a.y, a.z, a.w].join()} vs ${[b.x, b.y, b.z, b.w].join()}`,
  );
  turned.updateMatrixWorld();
  reference.updateMatrixWorld();
  check(
    turned.matrixWorld.equals(reference.matrixWorld),
    "in-place rotation reaches the world matrix",
  );
}
// The host projection report on the web back end (PRD-573 web cut 3), as v8_adapter_test's projectionReport:
// one call a frame answers the native scene's batching, the same crossings for 1,000 and 4,000 cubes.
{
  type Report = {
    projecting: boolean;
    reasonCode: string;
    sourceRenderables: number;
    projectedObjects: number;
    instancedBatches: number;
    exactObjects: number;
  };
  type Reporting = { __tnProjectionReport(minMeshes: number): Report };
  const crossed: number[] = [];
  for (const cubes of [1000, 4000]) {
    const scene = new Scene();
    const geometry = new BoxGeometry(1, 1, 1);
    const cubeMaterial = new MeshStandardMaterial();
    for (let i = 0; i < cubes; ++i) scene.add(new Mesh(geometry, cubeMaterial));
    const counts = new Map<string, number>();
    (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = counts;
    let report: Report | undefined;
    for (let frame = 0; frame < 3; ++frame)
      report = (scene as unknown as Reporting).__tnProjectionReport(200);
    (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = undefined;
    crossed.push([...counts.values()].reduce((sum, n) => sum + n, 0));
    const answer = [
      report?.projecting,
      report?.reasonCode,
      report?.sourceRenderables,
      report?.projectedObjects,
      report?.instancedBatches,
      report?.exactObjects,
    ].join();
    check(
      answer === `true,projected,${cubes},${cubes},1,0`,
      `projection report at ${cubes} cubes: ${answer}`,
    );
  }
  check(
    crossed[0] === crossed[1] && (crossed[0] ?? 99) <= 3,
    `projection report crossings for three frames: ${crossed.join(", ")}`,
  );
  const small = new Scene();
  for (let i = 0; i < 10; ++i) small.add(new Mesh(new BoxGeometry(1, 1, 1), material));
  const declined = (small as unknown as Reporting).__tnProjectionReport(200);
  check(
    `${declined.projecting},${declined.reasonCode},${declined.sourceRenderables}` ===
      "false,belowMeshFloor,10",
    "a scene under the mesh floor is declined",
  );
}
// three's InstancedMesh/BatchedMesh.dispose, which core's projection mirror calls on a retired batch: the
// engine frees instance buffers with the object, so the call releases nothing (as core-three.mjs).
{
  const web = (await bindWebEngine(createTnAbi, ["InstancedMesh", "BatchedMesh"])) as Record<
    string,
    { prototype: { dispose?: unknown } }
  >;
  check(
    typeof web.InstancedMesh?.prototype.dispose === "function" &&
      typeof web.BatchedMesh?.prototype.dispose === "function",
    "InstancedMesh and BatchedMesh have dispose",
  );
}
{
  const web = (await bindWebEngine(createTnAbi, [
    "QuadraticBezierCurve3",
    "TubeGeometry",
    "Vector3",
  ])) as unknown as Pick<typeof THREE, "QuadraticBezierCurve3" | "Vector3"> & {
    TubeGeometry: new (
      path: THREE.QuadraticBezierCurve3,
      segments: number,
      radius: number,
      radialSegments: number,
    ) => THREE.TubeGeometry;
  };
  const curve = new web.QuadraticBezierCurve3(
    new web.Vector3(),
    new web.Vector3(1, 4, 0),
    new web.Vector3(4, 0, 0),
  );
  const tube = new web.TubeGeometry(curve, 8, 0.2, 4);
  check(
    curve.getPoint(0.5).y === 2 && tube.getAttribute("position")?.count === 45,
    "quadratic tube on Wasm",
  );
}
// The value classes and curves three keeps beside Ray and Plane. The numbers are what upstream three 0.187
// answers for the same calls (tests/compatibility/sweep.ts holds the broad comparison).
{
  type Dyn = ReturnType<typeof JSON.parse>;
  const web = (await bindWebEngine(createTnAbi, [
    "Line3",
    "Triangle",
    "Spherical",
    "Cylindrical",
    "Vector2",
    "Vector3",
    "Box3",
    "Plane",
    "LineCurve",
    "LineCurve3",
    "QuadraticBezierCurve",
    "CubicBezierCurve",
    "CubicBezierCurve3",
    "EllipseCurve",
    "ArcCurve",
    "SplineCurve",
    "CatmullRomCurve3",
    "CurvePath",
  ])) as Record<string, unknown>;
  const make = (kind: string, ...args: unknown[]): Dyn =>
    new (web[kind] as new (...rest: unknown[]) => Dyn)(...args);
  const v3 = (x: number, y: number, z: number) => make("Vector3", x, y, z);
  const v2 = (x: number, y: number) => make("Vector2", x, y);
  const at = (point: Dyn, x: number, y: number, z = 0) =>
    Math.abs(point.x - x) < 1e-9 &&
    Math.abs(point.y - y) < 1e-9 &&
    Math.abs((point.z ?? 0) - z) < 1e-9;
  const line = make("Line3", v3(1, 2, 3), v3(4, 6, 3));
  check(
    line.distance() === 5 &&
      at(line.at(0.25, v3(0, 0, 0)), 1.75, 3, 3) &&
      Math.abs(line.closestPointToPointParameter(v3(2, 2, 2), true) - 0.12) < 1e-12 &&
      line.start.x === 1,
    "Line3 on Wasm",
  );
  const plane = make("Plane", v3(0, 1, 0), -1);
  const wall = make("Line3", v3(0, 0, 0), v3(0, 3, 0));
  const short = make("Line3", v3(0, 0, 0), v3(0, 0.5, 0));
  check(
    plane.intersectLine(wall, v3(0, 0, 0)) !== null &&
      plane.intersectsLine(wall) &&
      plane.intersectLine(short, v3(0, 0, 0)) === null &&
      plane.intersectLine(short, v3(0, 0, 0), false) !== null,
    "Plane.intersectLine reads a Line3",
  );
  const triangle = make("Triangle", v3(0, 0, 0), v3(2, 0, 0), v3(0, 2, 0));
  const near = make("Box3", v3(0.2, 0.2, -1), v3(0.4, 0.4, 1));
  const far = make("Box3", v3(5, 5, 5), v3(6, 6, 6));
  check(
    triangle.getArea() === 2 &&
      at(triangle.getBarycoord(v3(0.5, 0.5, 0), v3(0, 0, 0)), 0.5, 0.25, 0.25) &&
      at(
        triangle.getInterpolation(v3(0.5, 0.5, 0), v2(1, 0), v2(0, 1), v2(1, 1), v2(0, 0)),
        0.75,
        0.5,
      ) &&
      at(triangle.closestPointToPoint(v3(3, -1, 0), v3(0, 0, 0)), 2, 0) &&
      triangle.containsPoint(v3(0.5, 0.5, 0)) &&
      !triangle.containsPoint(v3(3, 3, 0)) &&
      triangle.intersectsBox(near) &&
      !triangle.intersectsBox(far),
    "Triangle on Wasm",
  );
  const spherical = make("Spherical").setFromVector3(v3(1, 2, 3));
  const cylindrical = make("Cylindrical").setFromVector3(v3(1, 2, 3));
  check(
    spherical.radius === 3.7416573867739413 &&
      spherical.phi === 1.0068536854342678 &&
      spherical.theta === 0.3217505543966422 &&
      cylindrical.radius === 3.1622776601683795 &&
      cylindrical.theta === 0.3217505543966422 &&
      cylindrical.y === 2,
    "Spherical and Cylindrical on Wasm",
  );
  check(
    at(make("LineCurve", v2(1, 2), v2(5, -3)).getPoint(0.5), 3, -0.5) &&
      at(make("QuadraticBezierCurve", v2(0, 0), v2(1, 3), v2(4, 0)).getPoint(0.5), 1.5, 1.5) &&
      at(make("CubicBezierCurve", v2(0, 0), v2(1, 3), v2(3, 3), v2(4, 0)).getPoint(0.5), 2, 2.25) &&
      at(
        make("EllipseCurve", 1, 2, 3, 2, 0.2, 4.1, false, 0.5).getPoint(0.5),
        -1.2435159340990816,
        2.681643838997747,
      ) &&
      at(make("ArcCurve", 1, 1, 2, 0, Math.PI, false).getPoint(0.5), 1, 3) &&
      make("ArcCurve").type === "ArcCurve" &&
      at(make("SplineCurve", [v2(0, 0), v2(1, 2), v2(3, 1), v2(4, 4)]).getPoint(0.5), 2, 1.4375) &&
      at(make("LineCurve3", v3(1, 2, 3), v3(-4, 5, 6)).getPoint(0.5), -1.5, 3.5, 4.5) &&
      at(
        make("CubicBezierCurve3", v3(0, 0, 0), v3(1, 3, 1), v3(3, 3, -1), v3(4, 0, 2)).getPoint(
          0.5,
        ),
        2,
        2.25,
        0.25,
      ),
    "2D and 3D curves on Wasm",
  );
  const badArc = make("CatmullRomCurve3", [v3(0, 0, 0), v3(1, 1, 0), v3(2, 0, 0)]);
  const lengths = badArc.getLengths();
  lengths[lengths.length - 1] = -1;
  let invalidSample = false;
  try {
    badArc.getPointAt(0.5);
  } catch (error) {
    invalidSample = String(error).includes("TN_SPLINE_POINT_OUT_OF_RANGE");
  }
  check(invalidSample, "invalid curve mapping is refused before indexing control points");
  const edge = make("LineCurve", v2(0, 0), v2(2, 0));
  const edited = edge.clone();
  edited.v2.x = 9;
  check(edge.getLength() === 2 && edited.getLength() === 9, "a cloned curve owns its points");
  const path = make("CurvePath");
  path.add(make("LineCurve", v2(0, 0), v2(2, 0)));
  path.add(make("QuadraticBezierCurve", v2(2, 0), v2(3, 1), v2(2, 2)));
  check(
    Math.abs(path.getLength() - 4.2955812568232385) < 1e-9 &&
      at(path.getPoint(0.3), 1.2886743770469715, 0) &&
      path.curves.length === 2 &&
      path.clone().getLength() === path.getLength() &&
      make("CurvePath").getPoint(0.5) === null,
    "CurvePath on Wasm",
  );
}
// PRD-960 lane D: BufferAttribute's plain fields take writes, copy() replaces the array, the typed and
// half-float attributes keep three's storage, and LineLoop, the polyhedra, WireframeGeometry and the layered
// targets' listeners exist. The same calls run on pinned three and on the engine; every answer must be equal.
{
  type Dyn = ReturnType<typeof JSON.parse>;
  type Ctor = new (...args: unknown[]) => Dyn;
  const names = [
    "BufferAttribute",
    "Float32BufferAttribute",
    "Int8BufferAttribute",
    "Int16BufferAttribute",
    "Int32BufferAttribute",
    "Uint8ClampedBufferAttribute",
    "Uint16BufferAttribute",
    "Float16BufferAttribute",
    "LineLoop",
    "Line",
    "TetrahedronGeometry",
    "PolyhedronGeometry",
    "WireframeGeometry",
    "LatheGeometry",
    "BoxGeometry",
    "CubeRenderTarget",
    "RenderTarget3D",
  ];
  const web = (await bindWebEngine(createTnAbi, names)) as Record<string, Ctor>;
  const upstream = (await import(
    pathToFileURL(
      createRequire(path.join(import.meta.dirname, "../../core/package.json")).resolve(
        "three/webgpu",
      ),
    ).href
  )) as Record<string, Ctor>;
  const probe = (K: Record<string, Ctor>): string => {
    const out: unknown[] = [];
    const A = K.BufferAttribute as Ctor;
    const T = (name: string) => K[name] as Ctor;
    // Item 2: the fields three leaves writable. `version` is what needsUpdate bumps.
    const fields = new A(new Float32Array(12), 3);
    fields.version = 5;
    out.push(fields.version);
    fields.needsUpdate = 1;
    out.push(fields.version);
    fields.needsUpdate = true;
    out.push(fields.version);
    fields.normalized = true;
    out.push(fields.normalized);
    fields.itemSize = 2;
    out.push(fields.itemSize);
    const counted = new A(new Float32Array(12), 3);
    counted.count = 2;
    out.push(counted.count);
    // copy(): the source's array type, items and settings; the copy owns its array.
    const source = new (T("Uint16BufferAttribute"))([1, 2, 3, 4, 5, 6], 2, true);
    const copied = new A(new Float32Array(3), 1);
    out.push(copied.copy(source) === copied);
    copied.array[0] = 9;
    out.push([
      copied.array.constructor.name,
      Array.from(copied.array),
      copied.itemSize,
      copied.normalized,
      copied.count,
      Array.from(source.array),
    ]);
    // The typed attributes keep the array's own type, and a normalized lane reads back through it.
    out.push(
      [
        new (T("Int8BufferAttribute"))([-1, 300, 5], 1),
        new (T("Int16BufferAttribute"))([-32768, 16384], 1, true),
        new (T("Int32BufferAttribute"))([-5, 2 ** 31], 1),
        new (T("Uint8ClampedBufferAttribute"))([300, -5, 7.5], 1, true),
      ].map((a) => [a.array.constructor.name, Array.from(a.array), a.getX(0), a.getX(1)]),
    );
    const half = new (T("Float16BufferAttribute"))([15872, 49152, 11878], 1);
    half.setX(1, 3.25);
    out.push([half.getX(0), half.getX(1), half.getX(2), Array.from(half.array)]);
    // Item 3 and 4: LineLoop, the polyhedra and the wireframe.
    const loop = new (T("LineLoop"))();
    out.push([
      loop.type,
      loop.isLine,
      loop.isLineLoop,
      loop.isLineSegments === true,
      loop instanceof (T("Line") as Ctor),
    ]);
    const geometry = (g: Dyn) => [
      g.type,
      JSON.stringify(Object.entries(g.parameters).sort()), // the engine writes its parameters sorted
      g.getAttribute("position").count,
      Array.from(g.getAttribute("position").array),
      Array.from(g.getAttribute("normal")?.array ?? []),
    ];
    const profile = new (T("LatheGeometry"))();
    const cloned = profile.clone();
    const copiedProfile = new (T("LatheGeometry"))().copy(new (T("BoxGeometry"))(7));
    const empty = new (T("LatheGeometry"))([]);
    out.push([
      cloned.parameters !== profile.parameters,
      cloned.parameters.points === profile.parameters.points,
      copiedProfile.parameters.width,
      empty.getIndex().count,
      empty.getAttribute("position").count,
    ]);
    out.push(geometry(new (T("TetrahedronGeometry"))(2, 1)));
    out.push(
      geometry(
        new (T("PolyhedronGeometry"))(
          [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0, 1],
          [0, 2, 3, 1, 2, 3],
          1,
          0,
        ),
      ),
    );
    const wire = (source: Dyn) => {
      const g = new (T("WireframeGeometry"))(source);
      return [
        g.type,
        g.getAttribute("position").count,
        Array.from(g.getAttribute("position").array),
      ];
    };
    out.push(wire(new (T("BoxGeometry"))(1, 1, 1, 1, 1, 1)));
    out.push(wire(new (T("TetrahedronGeometry"))(1, 0)));
    // Item 5: a layered target is an event target.
    for (const make of [
      () => new (T("CubeRenderTarget"))(4),
      () => new (T("RenderTarget3D"))(2, 2, 2),
    ]) {
      const target = make();
      const listener = () => {};
      let fired = 0;
      target.addEventListener("dispose", listener);
      target.addEventListener("dispose", () => {
        fired += 1;
      });
      const had = target.hasEventListener("dispose", listener);
      target.dispose();
      target.removeEventListener("dispose", listener);
      out.push([had, fired, target.hasEventListener("dispose", listener)]);
    }
    return JSON.stringify(out);
  };
  const [got, want] = [probe(web), probe(upstream)];
  check(
    got === want,
    `typed attributes, field writes, copy, LineLoop and polyhedra equal three's:\nweb   ${got}\nthree ${want}`,
  );
  // The engine's count is the array's: a count past the end is refused, not stored (three stores any number).
  const short = new (web.BufferAttribute as Ctor)(new Float32Array(6), 3);
  let refused = false;
  try {
    short.count = 3;
  } catch {
    refused = true;
  }
  check(refused && short.count === 2, "count past the array's end is refused and the count stays");
}
// three's CanvasTexture is the engine's own class (PRD-546): three's Texture defaults (flipped, linear,
// mipmapped) on the canvas's pixels, and a needsUpdate re-reads the canvas.
{
  const web = (await bindWebEngine(createTnAbi, ["CanvasTexture", "Texture"])) as Record<
    string,
    new (
      ...args: unknown[]
    ) => Record<string, unknown>
  >;
  let reads = 0;
  const canvas = {
    width: 2,
    height: 1,
    getContext: () => ({
      getImageData: () => {
        reads++;
        return { data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]), width: 2, height: 1 };
      },
    }),
  };
  const texture = new (web.CanvasTexture as new (...args: unknown[]) => Record<string, unknown>)(
    canvas,
  );
  check(
    texture.isCanvasTexture === true &&
      texture instanceof (web.Texture as new () => object) &&
      texture.generateMipmaps === true &&
      texture.flipY === true &&
      texture.magFilter === 1006 &&
      texture.minFilter === 1008 &&
      texture.image === canvas,
    "CanvasTexture carries three's Texture defaults",
  );
  const version = texture.version;
  texture.needsUpdate = 1;
  check(reads === 1 && texture.version === version, "numeric flag leaves canvas pixels pending");
  texture.needsUpdate = true;
  check(reads === 2, "CanvasTexture re-reads its canvas on needsUpdate");
}
// The mixer's EventDispatcher on the Wasm engine, as on V8: listeners live in JS and the engine calls
// back for `finished` and `loop` while something listens (the minimal template's AnimationPlayer).
{
  type Fn = (...args: unknown[]) => unknown;
  type Ctor = new (
    ...args: unknown[]
  ) => {
    clipAction: Fn;
    update: Fn;
    addEventListener: Fn;
    removeEventListener: Fn;
    hasEventListener: Fn;
  };
  const web = (await bindWebEngine(createTnAbi, [
    "AnimationMixer",
    "AnimationClip",
    "VectorKeyframeTrack",
    "Object3D",
    "LoopOnce",
    "LoopRepeat",
  ])) as Record<string, unknown>;
  const root = new (web.Object3D as Ctor)();
  const track = new (web.VectorKeyframeTrack as Ctor)(".position", [0, 1], [0, 0, 0, 1, 2, 3]);
  const clip = new (web.AnimationClip as Ctor)("move", 1, [track]);
  const mixer = new (web.AnimationMixer as Ctor)(root);
  const action = mixer.clipAction(clip) as {
    setLoop(mode: unknown, repetitions: number): unknown;
    play(): unknown;
    stop(): unknown;
    reset(): unknown;
    clampWhenFinished: boolean;
  };
  action.setLoop(web.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  // three's `mixer.stats`: one cached action, running, over one bound property.
  const stats = (
    mixer as unknown as {
      stats: Record<
        "actions" | "bindings" | "controlInterpolants",
        { total: number; inUse: number }
      >;
    }
  ).stats;
  const actionStats = stats.actions;
  check(
    (mixer as unknown as { stats: unknown }).stats === stats && stats.actions === actionStats,
    "mixer.stats and nested counts keep their identity",
  );
  check(
    stats.actions.total === 1 &&
      stats.actions.inUse === 1 &&
      stats.bindings.total === 1 &&
      stats.bindings.inUse === 1 &&
      stats.controlInterpolants.total === 0 &&
      stats.controlInterpolants.inUse === 0,
    "mixer.stats counts the action and its binding",
  );
  const events: Record<string, unknown>[] = [];
  const onFinished = (event: Record<string, unknown>) => events.push({ ...event });
  mixer.addEventListener("finished", onFinished);
  check(mixer.hasEventListener("finished", onFinished) === true, "mixer listener registered");
  mixer.update(0.5);
  check(events.length === 0, "no finished event mid-clip");
  mixer.update(1);
  check(
    events.length === 1 &&
      events[0]?.type === "finished" &&
      events[0]?.action === action &&
      events[0]?.direction === 1 &&
      events[0]?.target === mixer,
    "finished event reaches its listener with its action and target",
  );
  action.stop();
  check(stats.actions.inUse === 0, "mixer.stats reads live action counts after stop");
  mixer.removeEventListener("finished", onFinished);
  check(mixer.hasEventListener("finished", onFinished) === false, "mixer listener removed");
  const loops: unknown[] = [];
  mixer.addEventListener("loop", (event: Record<string, unknown>) => loops.push(event.loopDelta));
  action.reset();
  action.setLoop(web.LoopRepeat, Number.POSITIVE_INFINITY);
  action.play();
  mixer.update(1.25);
  check(loops.length === 1 && loops[0] === 1, "loop event");
}
// three's MathUtils is a namespace object, not a constructor: its functions are called on the export
// itself (the minimal template's Player wraps its heading with MathUtils.euclideanModulo).
{
  const web = (await bindWebEngine(createTnAbi, ["MathUtils"])) as {
    MathUtils: {
      euclideanModulo(n: number, m: number): number;
      clamp(v: number, a: number, b: number): number;
    };
  };
  check(typeof web.MathUtils === "object", "MathUtils is a namespace object");
  check(web.MathUtils.euclideanModulo(-1, 3) === 2, "MathUtils.euclideanModulo");
  check(web.MathUtils.clamp(5, 0, 1) === 1, "MathUtils.clamp");
}
// three's SkeletonUtils.clone through the engine's namespace (the minimal template's mannequin): a
// cloned skin is bound to the cloned bones, never to its source's.
{
  // biome-ignore lint/suspicious/noExplicitAny: engine objects typed as three's at runtime only
  type Obj = Record<string, any>;
  const web = (await bindWebEngine(createTnAbi, [
    "BundleGroup",
    "SkeletonUtils",
    "Group",
    "Bone",
    "SkinnedMesh",
    "Skeleton",
    "BoxGeometry",
    "MeshStandardMaterial",
  ])) as Record<
    | "BundleGroup"
    | "Group"
    | "Bone"
    | "SkinnedMesh"
    | "Skeleton"
    | "BoxGeometry"
    | "MeshStandardMaterial",
    new (
      ...args: unknown[]
    ) => Obj
  > & { SkeletonUtils: Obj };
  const bundle = new web.BundleGroup();
  const child = new web.BundleGroup();
  child.userData.nested = { marker: 19 };
  const clip = {};
  child.animations = [clip];
  bundle.add(child);
  bundle.needsUpdate = true;
  for (const copy of [bundle.clone(), web.SkeletonUtils.clone(bundle)]) {
    const nested = copy.children[0];
    check(
      copy.version === 0 &&
        nested instanceof web.BundleGroup &&
        nested !== child &&
        nested.userData.nested !== child.userData.nested &&
        nested.userData.nested.marker === 19 &&
        nested.animations !== child.animations &&
        nested.animations[0] === clip,
      "cloned bundle metadata and animations",
    );
  }
  const root: Obj = new web.Group();
  const hip: Obj = new web.Bone();
  hip.name = "hip";
  root.add(hip);
  const mesh: Obj = new web.SkinnedMesh(new web.BoxGeometry(), new web.MeshStandardMaterial());
  mesh.name = "skin";
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new web.Skeleton([hip]));
  check(typeof web.SkeletonUtils === "object", "SkeletonUtils is a namespace object");
  const copy: Obj = web.SkeletonUtils.clone(root);
  const copyHip = copy.getObjectByName("hip");
  const copyMesh = copy.getObjectByName("skin");
  check(
    copy !== root && copyHip !== hip && copyMesh !== mesh,
    "SkeletonUtils.clone copies the hierarchy",
  );
  check(
    copyMesh.skeleton.bones[0] === copyHip && mesh.skeleton.bones[0] === hip,
    "SkeletonUtils.clone remaps the skin",
  );
}
// Reads that need no engine call (Wasm): a math field the engine holds in place (`x`, `r`, `radius`,
// `elements`) comes from its memory, and a fixed member (`position`, `matrixWorld`) is the same
// object every read. Writes still go through the engine, and memory reads see them, and see what the
// engine itself computes (updateMatrixWorld).
{
  // biome-ignore lint/suspicious/noExplicitAny: engine objects typed as three's at runtime only
  type Any = Record<string, any>;
  const web = (await bindWebEngine(createTnAbi, [
    "Object3D",
    "Vector3",
    "Sphere",
    "Color",
  ])) as Record<string, new (...args: unknown[]) => Any>;
  const object = new (web.Object3D as new () => Any)();
  const sphere = new (web.Sphere as new (...a: unknown[]) => Any)(
    new (web.Vector3 as new (...a: unknown[]) => Any)(1, 2, 3),
    4,
  );
  const colour = new (web.Color as new (...a: unknown[]) => Any)(0.25, 0.5, 0.75);
  object.position.set(1, 2, 3);
  object.updateMatrixWorld(true);
  const counts = new Map<string, number>();
  (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = counts;
  const position = object.position;
  for (let i = 0; i < 50; i++) {
    void object.position.x;
    void object.matrixWorld.elements;
    void sphere.radius;
    void colour.g;
  }
  const reads = [...counts.values()].reduce((sum, n) => sum + n, 0);
  object.position.x = 7; // a write crosses
  object.updateMatrixWorld(true);
  (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = undefined;
  check(object.position === position, "a fixed member is the same object every read");
  check(
    object.position.x === 7 && object.matrixWorld.elements[12] === 7,
    "memory reads see engine writes and updates",
  );
  check(
    sphere.radius === 4 && colour.g === 0.5 && sphere.center.z === 3,
    "math fields read in place",
  );
  // Each object's first read asks for its address (position, matrixWorld, its elements' owner, sphere,
  // colour) and each fixed member is fetched once; nothing per read after that.
  check(
    reads <= 8,
    `50 rounds of field reads cost ${reads} engine calls (${[...counts.keys()].join(", ")})`,
  );
}
// traverse and traverseVisible are one engine walk (`__walk`), in three's order: a frame's scene walks
// cost one crossing each, not two per object (the minimal template made 330 such calls a frame).
{
  type Node3D = Record<string, unknown> & {
    name: string;
    visible: boolean;
    add(...children: object[]): void;
    traverse(callback: (object: Node3D) => void): void;
    traverseVisible(callback: (object: Node3D) => void): void;
  };
  const web = (await bindWebEngine(createTnAbi, ["Group", "Object3D"])) as Record<
    string,
    new () => Node3D
  >;
  const made = (name: string) => {
    const node = new (web.Object3D as new () => Node3D)();
    node.name = name;
    return node;
  };
  const root = new (web.Group as new () => Node3D)();
  root.name = "root";
  const a = made("a");
  const b = made("b");
  const a1 = made("a1");
  const b1 = made("b1");
  root.add(a, b);
  a.add(a1);
  b.add(b1);
  b.visible = false;
  const counts = new Map<string, number>();
  (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = counts;
  const order: string[] = [];
  root.traverse((object) => order.push(object.name));
  const visible: string[] = [];
  root.traverseVisible((object) => visible.push(object.name));
  (globalThis as { __tnCallCounts?: Map<string, number> }).__tnCallCounts = undefined;
  const crossings = [...counts.values()].reduce((sum, n) => sum + n, 0);
  check(order.join() === "root,a,a1,b,b1", `traverse order: ${order.join()}`);
  check(
    visible.join() === "root,a,a1",
    `traverseVisible skips a hidden subtree: ${visible.join()}`,
  );
  // Two walks, and each name crosses once until a setter or method runs on its object: 2 walks, the
  // first walk's 5 names, and root's again (its __walk is a method, which drops what it kept).
  check(
    crossings === 8,
    `two walks cost two engine calls plus the names read: ${crossings} (${[...counts.keys()].join(", ")})`,
  );
}
// three's type flags on the scene classes (PRD-540): a game, three's own code and the playtest
// bridge find lights, cameras and bones by `isLight`, `isCamera`, `isBone`, never by class.
{
  const flagged = [
    "DirectionalLight",
    "PointLight",
    "SpotLight",
    "AmbientLight",
    "HemisphereLight",
    "PerspectiveCamera",
    "OrthographicCamera",
    "Bone",
    "SkinnedMesh",
    "InstancedMesh",
    "Sprite",
    "LineSegments",
    "LOD",
    "Scene",
    "Group",
    "MeshLambertNodeMaterial",
    "MeshPhongNodeMaterial",
    "NodeMaterial",
    "MeshLambertMaterial",
    "MeshPhongMaterial",
  ];
  const web = (await bindWebEngine(createTnAbi, flagged)) as Record<string, new () => object>;
  const flags = (name: string) => {
    const prototype = web[name]?.prototype as Record<string, unknown>;
    return (flag: string) => prototype[flag] === true;
  };
  for (const light of flagged.slice(0, 5))
    check(
      flags(light)("isLight") && flags(light)(`is${light}`) && flags(light)("isObject3D"),
      `${light} flags`,
    );
  for (const camera of ["PerspectiveCamera", "OrthographicCamera"])
    check(flags(camera)("isCamera") && flags(camera)(`is${camera}`), `${camera} flags`);
  for (const [name, inherited] of [
    ["SkinnedMesh", "isMesh"],
    ["InstancedMesh", "isMesh"],
    ["LineSegments", "isLine"],
  ] as const)
    check(flags(name)(`is${name}`) && flags(name)(inherited), `${name} flags`);
  for (const name of ["Bone", "Sprite", "LOD", "Scene", "Group"])
    check(flags(name)(`is${name}`), `${name} flag`);
  for (const name of ["MeshLambertNodeMaterial", "MeshPhongNodeMaterial"]) {
    const Node = web.NodeMaterial;
    const Classic = web[name.replace("Node", "")];
    const Lit = web[name];
    if (!Node || !Classic || !Lit) throw Error(`Missing ${name} hierarchy`);
    const instance = new Lit();
    check(
      flags(name)("isNodeMaterial") &&
        instance instanceof Node &&
        !(instance instanceof Classic) &&
        flags(name)(`is${name}`) &&
        flags(name)(`is${name.replace("Node", "")}`),
      `${name} flags`,
    );
  }
  check(!flags("Group")("isLight") && !flags("Bone")("isMesh"), "flags stay on their own classes");
}
// three's attribute.array is the attribute's own JS typed array (PRD-540): of its scalar type, one
// per attribute, kept across Wasm memory growth; an element write is what the engine reads back
// before its next call, BufferAttribute keeps the array it is handed, and needsUpdate sends a write.
{
  let grown: TnAbiModule | undefined;
  const web = (await bindWebEngine(async () => {
    grown = await createTnAbi();
    return grown;
  }, [
    "BufferGeometry",
    "Float32BufferAttribute",
    "BufferAttribute",
    "BoxGeometry",
  ])) as unknown as typeof THREE;
  const g = new web.BufferGeometry();
  g.setAttribute(
    "position",
    new web.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0] as never, 3),
  );
  const p = g.getAttribute("position") as InstanceType<typeof THREE.BufferAttribute>;
  const a = p.array;
  a[3] = 5;
  // A kept array stays the attribute's across memory growth: grow the heap by 64 MB.
  const heap = grown as TnAbiModule;
  const before = heap.HEAPU8.buffer.byteLength;
  heap._free(heap._malloc(64 << 20));
  check(heap.HEAPU8.buffer.byteLength > before, "the heap grew");
  a[4] = 7;
  check(
    a.length === 9 && a[3] === 5 && p.getY(1) === 7,
    `a kept array survives growth: ${String(a.length)}`,
  );
  g.computeBoundingBox();
  g.translate(1, 0, 0);
  const index = new web.BoxGeometry().getIndex() as InstanceType<typeof THREE.BufferAttribute>;
  const handed = new Uint32Array([7, 8]);
  const wide = new web.BufferAttribute(handed, 1);
  wide.array[1] = 9;
  const late = new web.Float32BufferAttribute([0, 0, 0] as never, 3);
  const lateArray = late.array;
  lateArray[2] = 4;
  (late as unknown as { needsUpdate: boolean }).needsUpdate = true;
  const got = [
    a instanceof Float32Array,
    p.array === a,
    p.getX(1),
    g.boundingBox?.max.x,
    a[3],
    index.array instanceof Uint16Array,
    index.array.length,
    wide.array === handed,
    wide.getX(1),
    late.getZ(0),
    late.version,
  ].join();
  check(got === "true,true,6,6,6,true,36,true,9,4,1", `attribute arrays ${got}`);
}
// PRD-617: an engine `setY` and a later game edit to the same kept array must not clobber each other.
// The engine's range is copied back into the array, so the game's later edit wins; an edit before the
// setter is overwritten at that component, as the setter is last.
{
  const web = (await bindWebEngine(createTnAbi, [
    "Float32BufferAttribute",
  ])) as unknown as typeof THREE;
  const mixed = new web.Float32BufferAttribute(new Float32Array([0, 0, 0, 1, 2, 3]), 3);
  const array = mixed.array;
  mixed.setY(0, 5);
  array[1] = 7;
  (mixed as unknown as { needsUpdate: boolean }).needsUpdate = true;
  check(
    array[1] === 7 && mixed.getY(0) === 7,
    `a later game edit wins over an engine setY: ${String(array[1])}, ${String(mixed.getY(0))}`,
  );
  const setterLast = new web.Float32BufferAttribute(new Float32Array(3), 3);
  setterLast.array[1] = 3;
  setterLast.setY(0, 9);
  (setterLast as unknown as { needsUpdate: boolean }).needsUpdate = true;
  check(
    setterLast.getY(0) === 9,
    `an engine setY wins over an earlier edit: ${String(setterLast.getY(0))}`,
  );
}
// PRD-617: the private attribute range API (`attributeArray`/`attributeWrite`) validates its bounds.
// A full-data write with no offset must be the exact length; an explicit offset writes a subrange;
// every offset and count is a finite safe integer inside the data, with no truncation or clamping.
{
  const Attribute = engine.classes.BufferAttribute as unknown as new (
    array: Float32Array,
    itemSize: number,
  ) => object;
  const attribute = new Attribute(new Float32Array([1, 2, 3, 4, 5, 6]), 3);
  const ref = engineRef(attribute) as IEngineRef;
  const read = runtime.attributeArray;
  const write = runtime.attributeWrite;
  check(read !== undefined && write !== undefined, "the real ABI exposes the attribute range API");
  if (read !== undefined && write !== undefined) {
    const throws = (work: () => unknown): boolean => {
      try {
        work();
        return false;
      } catch {
        return true;
      }
    };
    check(read(ref).length === 6, "attributeArray full default is the whole attribute");
    check(read(ref, 0, 6).length === 6, "attributeArray offset zero, full count");
    check(read(ref, 3, 3).length === 3, "attributeArray last item length");
    check(read(ref, 5, 1)[0] === 6, "attributeArray last element value");
    check(
      throws(() => read(ref, 1.5, 1)),
      "attributeArray fractional offset throws",
    );
    check(
      throws(() => read(ref, Number.NaN, 1)),
      "attributeArray NaN offset throws",
    );
    check(
      throws(() => read(ref, Number.POSITIVE_INFINITY, 1)),
      "attributeArray Infinity throws",
    );
    check(
      throws(() => read(ref, -1, 1)),
      "attributeArray negative offset throws",
    );
    check(
      throws(() => read(ref, 0, 7)),
      "attributeArray overflow count throws",
    );
    check(
      throws(() => read(ref, 7)),
      "attributeArray offset past end throws",
    );
    check(
      throws(() => write(ref, new Float32Array(3))),
      "attributeWrite short default throws",
    );
    check(
      throws(() => write(ref, new Float32Array(7))),
      "attributeWrite long default throws",
    );
    check(!throws(() => write(ref, new Float32Array(6))), "attributeWrite exact default works");
    check(
      !throws(() => write(ref, new Float32Array(3), 0)),
      "attributeWrite partial at zero works",
    );
    check(
      !throws(() => write(ref, new Float32Array(3), 3)),
      "attributeWrite partial at last works",
    );
    check(
      throws(() => write(ref, new Float32Array(3), 4)),
      "attributeWrite partial overflow throws",
    );
    check(
      throws(() => write(ref, new Float32Array(3), 0.5)),
      "attributeWrite fractional throws",
    );
    check(
      throws(() => write(ref, new Float32Array(3), Number.NaN)),
      "attributeWrite NaN throws",
    );
    check(
      throws(() => write(ref, new Float32Array(3), -1)),
      "attributeWrite negative throws",
    );
  }
}
// three's geometry.clone() is a deep copy of the same class, dispose() leaves the CPU data usable,
// and morphAttributes reads back the attributes it was given, on the web as on V8.
{
  const web = (await bindWebEngine(createTnAbi, [
    "BoxGeometry",
    "Float32BufferAttribute",
  ])) as unknown as typeof THREE;
  const box = new web.BoxGeometry(2, 1, 1);
  const target = new web.Float32BufferAttribute(new Float32Array(72) as never, 3);
  box.morphAttributes.position = [target];
  const copy = box.clone();
  (copy.getAttribute("position") as InstanceType<typeof THREE.BufferAttribute>).setX(0, 9);
  box.dispose();
  check(
    box.morphAttributes.normal === undefined && !Object.hasOwn(box.morphAttributes, "normal"),
    "unassigned morph normal must be absent",
  );
  const empty: THREE.BufferAttribute[] = [];
  box.morphAttributes.normal = empty;
  check(
    box.morphAttributes.normal === empty,
    "explicit empty morph normal must retain its identity",
  );
  const morphs = box.morphAttributes as { position: unknown[]; normal: unknown[] };
  const got = [
    copy instanceof web.BoxGeometry,
    copy.type,
    copy !== box,
    (box.getAttribute("position") as InstanceType<typeof THREE.BufferAttribute>).getX(0),
    (copy.getAttribute("position") as InstanceType<typeof THREE.BufferAttribute>).getX(0),
    copy.getIndex()?.count,
    morphs.position.length,
    morphs.position[0] === target,
    morphs.normal.length,
  ].join();
  check(got === "true,BoxGeometry,true,1,9,36,1,true,0", `geometry lifecycle ${got}`);
}
// BufferGeometryUtils.mergeGeometries over the web engine's geometries equals three's over its own:
// indexed parts with groups and morph targets, the arrays' types included.
{
  // biome-ignore lint/suspicious/noExplicitAny: three's and the engine's classes, compared by value.
  type Loose = any;
  const fromCore = createRequire(path.join(import.meta.dirname, "../../core/package.json"));
  const T: Loose = await import(pathToFileURL(fromCore.resolve("three/webgpu")).href);
  const utils: Loose = await import(
    pathToFileURL(fromCore.resolve("three/addons/utils/BufferGeometryUtils.js")).href
  );
  const web: Loose = await bindWebEngine(createTnAbi, [
    "BoxGeometry",
    "SphereGeometry",
    "Float32BufferAttribute",
    "BufferAttribute",
    "BufferGeometry",
  ]);
  const parts = (K: Loose) => {
    const box = new K.BoxGeometry(1, 2, 3);
    const sphere = new K.SphereGeometry(1, 5, 4);
    for (const g of [box, sphere]) {
      const count = g.getAttribute("position").count;
      g.morphAttributes.position = [
        new K.Float32BufferAttribute(
          new Float32Array(count * 3).map((_, i) => i / 9),
          3,
        ),
      ];
    }
    return [box, sphere];
  };
  const dump = (g: Loose) =>
    JSON.stringify([
      g.index.array.constructor.name,
      ...["position", "normal", "uv"].map((n) => [
        g.getAttribute(n).array.constructor.name,
        Array.from(g.getAttribute(n).array),
      ]),
      Array.from(g.index.array),
      g.morphAttributes.position.map((a: Loose) => Array.from(a.array)),
      g.groups,
    ]);
  const ported = defineBufferGeometryUtils(web).mergeGeometries(parts(web) as never, true);
  check(
    dump(ported) === dump(utils.mergeGeometries(parts(T), true)),
    "web mergeGeometries equals three's",
  );
}
// The calls the spec read off its fake runtime, read off the real one. Each node id is numbered in
// the order it was made, from 1, as the fake numbered them, so the spec's expected values hold as written.
interface ITrace {
  readonly calls: { name: string; receiver: number | null; args: TslArgValue[] }[];
  readonly sets: string[];
  readonly uniforms: string[];
  readonly released: number[];
  readonly runtime: ITslRuntime;
  // biome-ignore lint/suspicious/noExplicitAny: smoke test calls dynamic TSL methods
  readonly tsl: Record<string, any>;
  sync(): void;
}

function traceTsl(real: ITslRuntime): ITrace {
  const calls: ITrace["calls"] = [];
  const sets: string[] = [];
  const uniforms: string[] = [];
  const released: number[] = [];
  const numbered = new Map<number, number>();
  let made = 0;
  const ordinal = (node: number): number => numbered.get(node) ?? node;
  const argument = (value: TslArgValue): TslArgValue => {
    if (value.kind === "node") return { kind: "node", node: ordinal(value.node) };
    if (value.kind === "rgb" || value.kind === "vector")
      return { kind: value.kind, numbers: [...value.numbers] };
    return value;
  };
  const runtime: ITslRuntime = {
    call(name, receiver, args) {
      calls.push({
        name,
        receiver: receiver === null ? null : ordinal(receiver),
        args: args.map(argument),
      });
      const node = real.call(name, receiver, args);
      numbered.set(node, ++made);
      return node;
    },
    release(node) {
      released.push(ordinal(node));
      real.release(node);
    },
    set(material, path, node) {
      sets.push(`${material.type}.${path}=${ordinal(node)}`);
      real.set(material, path, node);
    },
    setUniform(node, lanes) {
      uniforms.push(`${ordinal(node)}=${lanes.join(",")}`);
      real.setUniform(node, lanes);
    },
    effectParameter(node, name, value) {
      calls.push({
        name: `effect ${name}`,
        receiver: ordinal(node),
        args: value === undefined ? [] : [{ kind: "number", number: value }],
      });
      return real.effectParameter(node, name, value);
    },
    setPost: (node) => real.setPost(node),
    compute: (node) => real.compute(node),
    readStorage: (attribute) => real.readStorage(attribute),
    deleteStorage: (attribute) => real.deleteStorage(attribute),
  };
  const live = defineTsl(runtime, constClasses);
  return { calls, sets, uniforms, released, runtime, tsl: live.exports, sync: live.sync };
}

// TSL by name over the real ABI: pmremTexture's texture crosses as a handle in tn_tsl_arg_t.
check(runtime.tsl !== undefined, "the module answers TSL by name");
if (runtime.tsl !== undefined) {
  const tslInstance = defineTsl(runtime.tsl, constClasses);
  // biome-ignore lint/suspicious/noExplicitAny: smoke test calls dynamic TSL methods
  const tsl = tslInstance.exports as Record<string, any>;
  const direction = tsl.vec3?.(0, 1, 0);
  check(
    tsl.pmremTexture?.(new DataTexture(), direction, 0.5) !== undefined,
    "pmremTexture over a texture",
  );
  let refused = "";
  try {
    tsl.pmremTexture?.(new MeshStandardMaterial(), direction, 0.5);
  } catch (error) {
    refused = String(error);
  }
  check(refused.includes("pmremTexture"), `pmremTexture refuses a material: ${refused}`);
  const { Object3D } = engine.classes as unknown as typeof THREE;
  const reflector = defineReflector(tsl.reflector as never, { Object3D, PerspectiveCamera });
  const mirror = reflector({ resolutionScale: 0.5 }) as { target: unknown };
  check(mirror.target instanceof Object3D, "reflector builds its target over the real module");
  let wrong = "";
  try {
    tsl.reflector?.(new PerspectiveCamera(), new PerspectiveCamera(), 1, 1, 0, 0, 0);
  } catch (error) {
    wrong = String(error);
  }
  check(wrong.includes("reflector"), `reflector refuses a camera as its target: ${wrong}`);

  // TSL behaviors on the real Node-Wasm ABI module (PRD-540)
  // 1. builds uniform(0) and its node methods and swizzles
  const clock = tsl.uniform(0);
  const scaled = clock.mul(2);
  const swiz = scaled.x;
  check(typeof swiz[TSL_NODE] === "number", "uniform(0).mul(2).x creates a valid TSL node");

  // 2. turns three values into what TSL makes of them, and assigns graphs to node materials
  const sun = new Vector3(1, 2, 3);
  (sun as { isVector3?: boolean }).isVector3 = true;
  const sunVec = tsl.vec3(sun);
  check(typeof sunVec[TSL_NODE] === "number", "vec3(Vector3) creates a valid TSL node");
  const sea = new Texture();
  sea.name = "sea";
  const sample = tsl.texture(sea, tsl.uv());
  check(typeof sample[TSL_NODE] === "number", "texture(Texture, uv()) creates a valid TSL node");
  // three's texture(value) samples at uv() by default; rain's bloom pass builds it this way at module scope.
  const defaultUv = tsl.texture(sea);
  check(typeof defaultUv[TSL_NODE] === "number", "texture(Texture) defaults its uv, as three does");
  const differs = tsl.float(1).notEqual(tsl.float(2));
  check(typeof differs[TSL_NODE] === "number", "node.notEqual(node) creates a valid TSL node");
  check(
    typeof tsl.notEqual(1, 2)[TSL_NODE] === "number",
    "notEqual(a, b) creates a valid TSL node",
  );
  // rain's fragment node names its terms with toVar outside any Fn: a variable the program declares first.
  const outside = tsl.float(2).mul(3);
  check(
    typeof outside.toVar()[TSL_NODE] === "number",
    "toVar outside a function body makes a variable node",
  );
  // sailing's swell slope and rain's declared variables (PRD-617): both exist in the shared table.
  const viewNormal = tsl.transformNormalToView(tsl.vec3(0, 1, 0));
  check(
    typeof viewNormal[TSL_NODE] === "number",
    "transformNormalToView(vec3) creates a valid TSL node",
  );
  check(
    typeof tsl.property("float")[TSL_NODE] === "number",
    "property('float') creates a valid TSL node",
  );
  // rain groups its uniforms and textures by upload rate: uniform(...).setGroup(frameGroup).
  const lanesValue = new Vector3();
  (lanesValue as { isVector3?: boolean }).isVector3 = true;
  const grouping = tsl.uniform(lanesValue, "vec3");
  const grouped = grouping.setGroup(tsl.frameGroup);
  check(typeof grouped[TSL_NODE] === "number", "uniform(...).setGroup(frameGroup) keeps its node");
  check(grouped === grouping, "setGroup answers the uniform it was called on, as three does");
  grouped.value.set(1, 2, 3);
  check(grouped.value.z === 3, "a grouped uniform keeps its live value");
  const groupedTexture = tsl.texture(sea).setGroup(tsl.renderGroup);
  check(
    typeof groupedTexture[TSL_NODE] === "number",
    "texture(...).setGroup(renderGroup) keeps its node",
  );
  const namedSample = tsl.texture({ name: "scene" }, tsl.uv());
  check(
    typeof namedSample[TSL_NODE] === "number",
    "texture({ name: 'scene' }, uv()) creates a valid TSL node",
  );
  const nodeMat = new MeshBasicNodeMaterial();
  nodeMat.colorNode = sample;
  check(nodeMat.colorNode === sample, "MeshBasicNodeMaterial.colorNode setter and getter match");
  for (const Type of [MeshLambertNodeMaterial, MeshPhongNodeMaterial]) {
    const lit = new Type();
    lit.colorNode = sample;
    check(lit.colorNode === sample, `${Type.name} color node identity`);
  }

  // 3. writes uniform.value through to the engine: numbers at once, edited vectors each frame
  const clk = tsl.uniform(0);
  check(clk.value === 0, "uniform(0).value initial is 0");
  clk.value = 2.5;
  check(clk.value === 2.5, "uniform.value setter updates value");
  const origin = new Vector2(1, 2);
  (origin as { isVector2?: boolean }).isVector2 = true;
  const center = tsl.uniform(origin);
  check(center.value === origin, "uniform(Vector2).value preserves vector reference");
  origin.x = 4;
  origin.y = 5;
  tslInstance.sync();
  check(center.value.x === 4 && center.value.y === 5, "uniform vector value synced");

  // 4. runs uniform onRenderUpdate/onFrameUpdate before each frame's lanes
  const ticks = tsl.uniform(0);
  let seenThis: unknown;
  let updateCalls = 0;
  ticks.onRenderUpdate(function (this: unknown, frame: { frameId: number }) {
    seenThis = this;
    updateCalls++;
    return updateCalls * 10;
  });
  const side = tsl.uniform(7);
  let frames = 0;
  side.onFrameUpdate(() => {
    frames++;
  });
  tslInstance.sync();
  tslInstance.sync();
  check(seenThis === ticks, "uniform onRenderUpdate receives node as this");
  check(ticks.value === 20, "uniform onRenderUpdate return value updates .value");
  check(side.value === 7, "uniform without return keeps its value");
  check(frames === 2, "uniform onFrameUpdate called each sync");
  let updateThrew = false;
  try {
    side.onObjectUpdate(() => 1);
  } catch (error) {
    updateThrew = /TN_TSL_UPDATE_UNSUPPORTED/.test(String(error));
  }
  check(updateThrew, "uniform onObjectUpdate is refused by name");

  // 5. reads uniformArray entries each render, caching element by index
  const ships = [new Vector4(1, 2, 3, 4), new Vector4(5, 6, 7, 8)];
  (ships[0] as { isVector4?: boolean }).isVector4 = true;
  (ships[1] as { isVector4?: boolean }).isVector4 = true;
  const array = tsl.uniformArray(ships, "vec4");
  const first = array.element(1);
  check(array.element(1) === first, "uniformArray.element caches node by index");
  (ships[0] as { x: number }).x = 9;
  tslInstance.sync();
  // PRD-854: a node index selects among the constant elements (`uniformArray(values).element(i)`
  // at a loop's node index); only a fractional number still refuses.
  let nodeIndexAccepted = true;
  try {
    array.element(first);
  } catch {
    nodeIndexAccepted = false;
  }
  check(nodeIndexAccepted, "uniformArray.element takes the loop's node index");
  let arrayThrew1 = false;
  try {
    array.element(1.5);
  } catch (error) {
    arrayThrew1 = /TN_TSL_UNIFORM_ARRAY/.test(String(error));
  }
  check(arrayThrew1, "uniformArray.element refuses a fractional index");
  let arrayThrew2 = false;
  try {
    array.element(2);
  } catch (error) {
    arrayThrew2 = /TN_TSL_UNIFORM_ARRAY/.test(String(error));
  }
  check(arrayThrew2, "uniformArray.element refuses out-of-bounds index");

  // The TSL the spell port needs (PRD-777): a struct of nodes as a Fn argument, a matrix uniform,
  // textureLoad on an engine texture and Discard.
  {
    const light = { colour: tsl.vec3(1, 0.5, 0.25), range: tsl.float(2) };
    const lit = tsl.Fn(([l, scale]: [typeof light, unknown]) => l.colour.mul(l.range).mul(scale))(
      light,
      2,
    );
    check(
      typeof lit[TSL_NODE] === "number",
      "a plain object of nodes passes through a Fn argument",
    );
    const { Matrix3: EngineMatrix3, Matrix4: EngineMatrix4 } =
      engine.classes as unknown as typeof THREE;
    for (const matrix of [new EngineMatrix3(), new EngineMatrix4()]) {
      const rotation = tsl.uniform(matrix);
      check(
        typeof rotation[TSL_NODE] === "number",
        `uniform(new ${matrix.constructor.name}()) builds a node`,
      );
      matrix.elements[0] = 2;
      rotation.value = matrix;
      tslInstance.sync();
    }
    const PixelTexture = DataTexture as unknown as new (
      data: Uint8Array,
      width: number,
      height: number,
    ) => object;
    const texels = new PixelTexture(new Uint8Array(16), 2, 2);
    const texel = tsl.textureLoad(texels, tsl.ivec2(1, 0), tsl.int(0));
    check(typeof texel[TSL_NODE] === "number", "textureLoad loads from an engine texture itself");
    const cut = tsl.Fn(() => {
      tsl.Discard(tsl.float(1).lessThan(0.5));
      tsl.Discard();
      return tsl.vec4(1, 1, 1, 1);
    })();
    check(
      typeof cut[TSL_NODE] === "number",
      "Discard() and Discard(condition) build a fragment graph",
    );
    // An `out` parameter (GLSL's volumeSample, impactWeights): a Fn assigns the variable it is handed, as three's
    // inlined Fn does, whether the caller made it inside a Fn or at the top level.
    for (const inside of [true, false]) {
      let outThrew = "";
      try {
        const twice = tsl.Fn(
          ([x, o]: [{ mul(by: number): unknown }, { assign(v: unknown): void }]) => {
            o.assign(x.mul(2));
            return x;
          },
        );
        if (inside)
          tsl.Fn(() => {
            const o = tsl.float(0).toVar();
            twice(tsl.float(1), o);
            return o;
          })();
        else twice(tsl.float(1), tsl.float(0).toVar());
      } catch (error) {
        outThrew = String(error);
      }
      check(
        outThrew === "",
        `a Fn assigns its out parameter (${inside ? "inside a Fn" : "top level"}) ${outThrew}`,
      );
    }
    // three's MRT on a render target (PRD-777): `count` colour textures, and a material mrtNode of named outputs.
    const { RenderTarget: EngineRenderTarget } = engine.classes as unknown as {
      RenderTarget: new (
        width: number,
        height: number,
        options: object,
      ) => { readonly texture: object; readonly textures: { name: string }[] };
    };
    const target = new EngineRenderTarget(4, 4, { count: 3, type: 1016 });
    const textures = target.textures;
    check(
      textures.length === 3 && textures[0] === target.texture && textures[1] instanceof Texture,
      `RenderTarget({ count: 3 }).textures holds 3 textures, texture first (${textures.length})`,
    );
    (textures[1] as { name: string }).name = "accum";
    check(target.textures[1]?.name === "accum", "an MRT texture keeps its name");
    let countThrew = false;
    try {
      new EngineRenderTarget(4, 4, { count: 9 });
    } catch {
      countThrew = true;
    }
    check(countThrew, "RenderTarget count over 8 is refused");
    // The facade's mrt({...}) record, the form a game writes: the engine's raw mrt(names, ...nodes) carries no outputs.
    const outputs = definePass(tsl as never).mrt({
      accum: tsl.vec4(1, 0, 0, 1),
      reveal: tsl.float(0.5),
    });
    const mrtMaterial = new MeshBasicNodeMaterial() as unknown as Record<string, unknown>;
    mrtMaterial.mrtNode = outputs;
    check(mrtMaterial.mrtNode === outputs, "material.mrtNode takes an mrt() of named outputs");
    for (const Type of [LineBasicNodeMaterial, MeshLambertNodeMaterial, MeshPhongNodeMaterial]) {
      interface ILit {
        opacity: number;
        colorNode: unknown;
        mrtNode: unknown;
        copy(source: object): ILit;
        clone(): ILit;
      }
      const lit = new Type() as unknown as ILit;
      lit.colorNode = sample;
      lit.mrtNode = outputs;
      const classic = new MeshStandardMaterial();
      classic.opacity = 0.75;
      check(lit.copy(classic) === lit && lit.opacity === 0.75, `${Type.name} classic copy`);
      check(
        lit.colorNode === sample && lit.mrtNode === outputs,
        `${Type.name} classic copy retains nodes`,
      );
      const duplicate = lit.clone();
      check(duplicate !== lit && duplicate.mrtNode === outputs, `${Type.name} cloned MRT`);
      lit.copy(new Type());
      check(
        lit.colorNode === null && lit.mrtNode === null && duplicate.mrtNode === outputs,
        `${Type.name} node copy clears slots`,
      );
    }
    {
      const source = new MeshStandardNodeMaterial();
      const line = new LineBasicNodeMaterial();
      const other = new MeshStandardNodeMaterial();
      Reflect.set(source, "colorNode", sample);
      Reflect.set(source, "emissiveNode", sample);
      line.copy(source as never);
      other.copy(line as never);
      check(Reflect.get(other, "colorNode") === sample, "line copies the shared color graph");
      check(Reflect.get(other, "emissiveNode") === null, "line drops mesh-only emissive graph");
      check(
        Reflect.get(source, "emissiveNode") === sample,
        "line copy preserves the original graph",
      );
    }
    interface IPhongSlots {
      colorNode: unknown;
      shininessNode: unknown;
      specularNode: unknown;
      copy(source: object): IPhongSlots;
      clone(): IPhongSlots;
    }
    const phong = new MeshPhongNodeMaterial() as unknown as IPhongSlots;
    check(phong.shininessNode === null && phong.specularNode === null, "Phong node defaults");
    const gloss = tsl.uniform(17);
    const tint = tsl.vec3(0.1, 0.2, 0.4);
    phong.shininessNode = gloss;
    phong.specularNode = tint;
    const lambert = new MeshLambertNodeMaterial();
    lambert.colorNode = sample;
    phong.copy(lambert);
    check(
      phong.shininessNode === gloss && phong.specularNode === tint && phong.colorNode === sample,
      "Lambert copy updates shared slots and preserves Phong overrides",
    );
    const clonedPhong = phong.clone();
    phong.copy(new MeshPhongNodeMaterial());
    check(
      phong.shininessNode === null &&
        phong.specularNode === null &&
        clonedPhong.shininessNode === gloss &&
        clonedPhong.specularNode === tint,
      "Phong copy clears its own slots without clearing the clone",
    );
    let mrtThrew = false;
    try {
      mrtMaterial.mrtNode = tsl.vec4(1, 0, 0, 1);
    } catch {
      mrtThrew = true;
    }
    check(mrtThrew, "material.mrtNode refuses a node that is not an mrt()");
  }
  // r185's local accessors the engine answers: a debris material rotates normalLocal in its vertex stage (PRD-777).
  for (const name of ["normalLocal", "tangentLocal", "positionPrevious"])
    check(tsl[name]?.isNode === true, `${name} is a TSL node`);
  // ivec3 / ivec4 / bool, which the engine builds as ConvertType does (the fluid port's voxel index).
  check(tsl.ivec3?.(1, 2, 3)?.isNode === true, "ivec3(1, 2, 3) is a TSL node");
  check(tsl.ivec4?.(1)?.isNode === true, "ivec4(1) is a TSL node");
  check(tsl.bool?.(tsl.float(1))?.isNode === true, "bool(float(1)) is a TSL node");

  // rain writes lanes of a variable (`rd.y.assign(abs(rd.y))`); the other lanes keep their value (PRD-617).
  const lanes = tsl.Fn(() => {
    const direction = tsl.vec3(1, -2, 3).toVar();
    direction.y.assign(direction.y.abs());
    direction.xz.assign(tsl.vec2(0, 1));
    return direction;
  })();
  check(typeof lanes[TSL_NODE] === "number", "assign to a swizzle of a variable builds a graph");

  // 6. answers every swizzle: xyzw, rgba and stpq, one to four lanes
  const v = tsl.vec3(1, 2, 3);
  for (const alias of ["xz", "zxy", "st", "bgr", "xxxx"]) {
    check(v[alias] !== undefined && typeof v[alias][TSL_NODE] === "number", `swizzle ${alias}`);
  }
  check(v.xyzwx === undefined, "invalid swizzle length is undefined");

  // post-shader's blur runs Loop({ start: int(-3), end: int(3), condition: "<=" }) (PRD-617).
  const inclusive = tsl.Fn(() => {
    const total = tsl.float(0).toVar();
    tsl.Loop({ start: tsl.int(-3), end: tsl.int(3), condition: "<=" }, ({ i }: { i: unknown }) => {
      total.addAssign(tsl.float(i));
    });
    return total;
  })();
  check(typeof inclusive[TSL_NODE] === "number", 'Loop with condition "<=" builds a graph');
  // world-shader's cell search nests two: Loop(first, second, ({ i, j }) => ...).
  let seenNames = "";
  const nested = tsl.Fn(() => {
    const total = tsl.float(0).toVar();
    tsl.Loop(
      { start: tsl.int(-1), end: tsl.int(1), condition: "<=" },
      { start: tsl.int(-1), end: tsl.int(1), condition: "<=" },
      (indices: Record<string, unknown>) => {
        seenNames = Object.keys(indices).join();
        total.addAssign(tsl.float(indices.i).add(tsl.float(indices.j)));
      },
    );
    return total;
  })();
  check(
    typeof nested[TSL_NODE] === "number" && seenNames === "i,j",
    `nested Loop names ${seenNames}`,
  );
  let badCondition = "";
  try {
    tsl.Fn(() => {
      tsl.Loop({ start: 0, end: 3, condition: ">" }, () => undefined);
    })();
  } catch (error) {
    badCondition = String(error);
  }
  check(
    badCondition.includes("TN_TSL Loop: condition"),
    `Loop refuses an unsupported condition: ${badCondition}`,
  );

  // 7. runs Fn, If, Else and Loop callbacks inside engine scopes
  const shade = tsl.Fn(() => {
    const acc = tsl.float(0).toVar();
    tsl.Loop(2, ({ i }: { i: { lessThan(n: number): unknown } }) => {
      const branch = tsl.If(i.lessThan(1), () => acc.assign(1));
      branch.Else(() => acc.assign(2));
    });
  });
  const graphA = shade() as Record<symbol, number>;
  const graphB = shade() as Record<symbol, number>;
  check(
    graphA !== graphB && (graphA[TSL_NODE] ?? 0) > 0 && (graphB[TSL_NODE] ?? 0) > 0,
    "each Fn call builds its own graph",
  );
  let fnThrew = false;
  try {
    tsl.Fn(() => {
      throw new Error("original");
    })();
  } catch (error) {
    fnThrew = String(error).includes("original");
  }
  check(fnThrew, "throwing callback inside Fn preserves original error");
  let ifThrew = false;
  try {
    tsl.If(tsl.float(1), () => {});
  } catch (error) {
    ifThrew = String(error).includes("statement outside Fn");
  }
  check(ifThrew, "statement outside Fn is refused");

  // 8. publishes live effect uniforms as ao(...).radius.value
  const effects = definePostEffects(tsl as never);
  const depthTexture = tsl.texture({ name: "depth" }, tsl.uv());
  const ao = effects.ao(depthTexture, undefined, undefined) as unknown as {
    radius: { value: number };
  };
  check(ao.radius?.value === 0.25, "ao radius initial value");
  ao.radius.value = 0.5;
  check(ao.radius?.value === 0.5, "ao radius updated value");

  // 8a. Object3D lookups walk the subtree in three's order
  {
    const holder = new Scene();
    const first = new Mesh(new BoxGeometry(1, 1, 1));
    const second = new Mesh(new BoxGeometry(1, 1, 1));
    first.name = "first";
    second.name = "second";
    holder.add(first, second);
    check(
      holder.getObjectByProperty("visible", true) === holder,
      "getObjectByProperty finds the first match, the root before its children",
    );
    check(holder.getObjectByName("second") === second, "getObjectByName finds a named child");
    check(
      holder.getObjectsByProperty("visible", true).length === 3,
      "getObjectsByProperty finds every match",
    );
    check(
      holder.getObjectByProperty("name", "none") === undefined,
      "getObjectByProperty answers undefined for none",
    );
  }

  // 8b. screen-space reflections are authored over the engine TSL: the graph builds (Loop, If, Break,
  // bisection and the projection-column maths) and publishes the SSR uniforms of three.
  const reflections = defineScreenSpaceReflections(tsl as never)(
    tsl.texture({ name: "colour" }, tsl.uv()),
    tsl.texture({ name: "depth" }, tsl.uv()),
    tsl.texture({ name: "normal" }, tsl.uv()),
    {
      camera: {
        near: 0.1,
        projectionMatrix: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.1, 0] },
      },
      metalnessNode: tsl.float(1),
      roughnessNode: tsl.float(0.1),
      reflectNonMetals: true,
    },
  );
  check(typeof reflections[TSL_NODE] === "number", "ssr builds a render-texture node");
  check(reflections.maxDistance.value === 1, "ssr maxDistance defaults to three's 1");
  reflections.maxDistance.value = 30;
  check(reflections.maxDistance.value === 30, "ssr maxDistance is a live uniform");
  reflections.resolutionScale = 0.5;
  check(reflections.resolutionScale === 0.5, "ssr resolutionScale reaches the render texture");

  // 9. builds screenUV once and flips it
  const screen = tsl.screenUV;
  check(tsl.screenUV === screen, "screenUV singleton instance");
  const flipped = screen.flipX();
  check(typeof flipped[TSL_NODE] === "number", "screenUV.flipX() builds a TSL node");

  // 10. refuses argument TSL has no meaning for
  let sinThrew = false;
  try {
    tsl.sin({ plain: true });
  } catch (error) {
    sinThrew = String(error).includes("TN_TSL sin: argument 0");
  }
  check(sinThrew, "sin refuses argument TSL has no meaning for");

  // The spec's call traces (PRD-540), read off the real module. Each block runs one spec test's
  // steps in the spec's order, so each expected value is the spec's own.
  {
    const t = traceTsl(runtime.tsl);
    const scaled = t.tsl.uniform(0).mul(2);
    void scaled.x;
    check(
      isDeepStrictEqual(t.calls, [
        { name: "uniform", receiver: null, args: [{ kind: "number", number: 0 }] },
        { name: "mul", receiver: 1, args: [{ kind: "number", number: 2 }] },
        { name: "swizzle:x", receiver: 2, args: [] },
      ]),
      "uniform(0).mul(2).x crosses as three calls, each on the node before it",
    );
  }
  // A mat4 of four vec4 uniforms, each reading one column of a camera matrix with fromArray(elements, 4 * column),
  // follows the camera. The offset used to be dropped, so all four columns read the first four lanes and the matrix
  // stayed at its first pose (the volumetric fog and the glass refraction drew nothing on this engine).
  {
    const t = traceTsl(runtime.tsl);
    const camera = new PerspectiveCamera();
    const columns = [0, 1, 2, 3].map((column) => {
      const value = new Vector4();
      (value as { isVector4?: boolean }).isVector4 = true;
      return t.tsl
        .uniform(value)
        .onRenderUpdate(() => value.fromArray(camera.matrixWorld.elements, column * 4));
    });
    t.tsl.mat4(...columns);
    const lastColumns = () => t.uniforms.slice(-8).map((entry) => entry.split("=")[1]);
    camera.position.set(1, 2, 3);
    camera.updateMatrixWorld();
    t.sync();
    check(
      isDeepStrictEqual(lastColumns().slice(0, 4), ["1,0,0,0", "0,1,0,0", "0,0,1,0", "1,2,3,1"]),
      "a mat4 of four vec4 columns reads each column of the camera matrix",
    );
    camera.position.set(4, 5, 6);
    camera.updateMatrixWorld();
    const before = t.uniforms.length;
    t.sync();
    // Only the translation column changed, and an unchanged column is not written again.
    const moved = t.uniforms.slice(before).map((entry) => entry.split("=")[1]);
    check(
      isDeepStrictEqual(moved, ["4,5,6,1"]),
      `a mat4 of four vec4 columns follows the camera's pose: ${moved.join(" ")}`,
    );
  }
  // toArray(array, offset) fills the array it is given from offset on and answers that array, as three's does.
  for (const [name, lanes] of [
    ["Vector2", 2],
    ["Vector4", 4],
    ["Quaternion", 4],
    ["Color", 3],
    ["Matrix3", 9],
    ["Matrix4", 16],
  ] as const) {
    // biome-ignore lint/suspicious/noExplicitAny: smoke test builds a class by name
    const value = new (engine.classes as any)[name]();
    const source = Array.from({ length: lanes + 3 }, (_, index) => index + 1);
    // biome-ignore lint/suspicious/noExplicitAny: smoke test calls dynamic math methods
    (value as any).fromArray(source, 3);
    const target = new Array(lanes + 4).fill(-1);
    // biome-ignore lint/suspicious/noExplicitAny: smoke test calls dynamic math methods
    const answer = (value as any).toArray(target, 2);
    check(
      answer === target &&
        isDeepStrictEqual(
          target,
          [-1, -1, ...source.slice(3, 3 + lanes), -1, -1].slice(0, lanes + 4),
        ),
      `${name}.toArray(array, offset) fills the array from offset`,
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    const sun = new Vector3(1, 2, 3);
    (sun as { isVector3?: boolean }).isVector3 = true;
    t.tsl.vec3(sun);
    const sea = new Texture();
    sea.name = "sea";
    const sample = t.tsl.texture(sea, t.tsl.uv());
    const names = t.calls.map(({ name }) => name);
    check(names.join() === "vec3,uv,texture", `TSL calls: ${names.join()}`);
    check(
      isDeepStrictEqual(t.calls[0]?.args, [{ kind: "vector", numbers: [1, 2, 3] }]),
      "vec3(Vector3) crosses as its three lanes",
    );
    const handle = t.calls[2]?.args[0];
    check(
      handle?.kind === "handle" &&
        handle.ref.type === runtime.typeId("Texture") &&
        isDeepStrictEqual(t.calls[2]?.args[1], { kind: "node", node: 2 }),
      "an engine Texture crosses as a handle, and uv as node 2",
    );
    t.tsl.texture({ name: "scene" }, t.tsl.uv());
    check(
      isDeepStrictEqual(t.calls[4]?.args[0], { kind: "named", text: "scene" }),
      "a plain object crosses as its name",
    );
    const traced = defineBrowserClasses(registry, { ...runtime, tsl: t.runtime })
      .classes as unknown as typeof THREE;
    const material = new traced.MeshBasicNodeMaterial();
    material.colorNode = sample;
    check(
      t.sets.join() === `${runtime.typeId("MeshBasicNodeMaterial")}.colorNode=3`,
      `colorNode reaches the engine as node 3: ${t.sets.join()}`,
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    const clock = t.tsl.uniform(0);
    clock.value = 2.5;
    const origin = new Vector2(0, 0);
    (origin as { isVector2?: boolean }).isVector2 = true;
    t.tsl.uniform(origin);
    origin.x = 4;
    origin.y = 5;
    t.sync();
    check(
      isDeepStrictEqual(t.uniforms, ["1=2.5", "2=4,5"]),
      `uniform lanes reach the engine: ${t.uniforms.join(" ")}`,
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    const ticks = t.tsl.uniform(0);
    check(
      ticks.onRenderUpdate((frame: { frameId: number }) => frame.frameId * 10) === ticks,
      "onRenderUpdate returns its node, so calls chain",
    );
    t.tsl.uniform(7).onFrameUpdate(() => undefined);
    t.sync();
    t.sync();
    check(
      isDeepStrictEqual(t.uniforms, ["1=10", "1=20"]),
      `a render update's value reaches the engine each frame: ${t.uniforms.join(" ")}`,
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    const first = new Vector4(0, 0, 0, 0);
    const second = new Vector4(0, 0, 0, 0);
    for (const ship of [first, second]) (ship as { isVector4?: boolean }).isVector4 = true;
    t.tsl.uniformArray([first, second], "vec4").element(1);
    second.x = 3;
    second.y = 4;
    second.z = 5;
    second.w = 6;
    t.sync();
    check(
      /^\d+=3,4,5,6$/.test(t.uniforms.at(-1) ?? ""),
      `an array entry's edit reaches the engine: ${t.uniforms.at(-1)}`,
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    const v = t.tsl.vec3(1, 2, 3);
    for (const alias of ["xz", "zxy", "st", "bgr", "xxxx"]) {
      void v[alias];
    }
    check(
      isDeepStrictEqual(
        t.calls.map(({ name }) => name).filter((name) => name.startsWith("swizzle:")),
        ["swizzle:xz", "swizzle:zxy", "swizzle:xy", "swizzle:zyx", "swizzle:xxxx"],
      ),
      "each alias crosses as its xyzw lanes: st as xy, bgr as zyx",
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    t.tsl.Fn(() => {
      const acc = t.tsl.float(0).toVar();
      t.tsl.Loop(2, ({ i }: { i: { lessThan(n: number): unknown } }) => {
        const branch = t.tsl.If(i.lessThan(1), () => acc.assign(1));
        branch.Else(() => acc.assign(2));
      });
    })();
    const names = () => t.calls.map(({ name }) => name);
    check(
      isDeepStrictEqual(names(), [
        "scope:open",
        "float",
        "toVar",
        "Loop:index",
        "scope:open",
        "lessThan",
        "scope:open",
        "assign",
        "scope:close",
        "If",
        "scope:open",
        "assign",
        "scope:close",
        "Else",
        "scope:close",
        "Loop",
        "scope:close",
      ]),
      "Fn, If, Else and Loop open and close their scopes in order",
    );
    // Each scope's handles are the engine's to hold once they cross: only Fn's graph stays with the game.
    const made = (name: string) => t.calls.flatMap((c, i) => (c.name === name ? [i + 1] : []));
    const handles = [...made("scope:open"), ...made("scope:close").slice(0, -1)];
    check(
      handles.every((handle) => t.released.includes(handle)),
      `every scope handle but Fn's graph is released: made ${handles.join()}, released ${t.released.join()}`,
    );
    t.calls.length = 0;
    let threw = "";
    try {
      t.tsl.Fn(() => {
        throw new Error("original");
      })();
    } catch (error) {
      threw = String(error);
    }
    check(
      threw.includes("original") && names().join() === "scope:open,scope:close",
      `a throwing callback closes its scope: ${names().join()}`,
    );
  }
  {
    // r185's InputNode.value: a write replaces the value, the getter returns what was written, and a
    // later edit to it reaches the engine. A value of another type is refused by the engine, by name.
    const t = traceTsl(runtime.tsl);
    const flagged = <T extends object>(value: T, flag: string): T =>
      Object.assign(value, { [flag]: true });
    const offset = t.tsl.uniform(flagged(new Vector2(1, 2), "isVector2"));
    const next = flagged(new Vector2(7, 8), "isVector2");
    offset.value = next;
    check(offset.value === next, "uniform.value returns the value that was written");
    next.x = 9;
    t.sync();
    check(
      t.uniforms.at(-1)?.endsWith("=9,8") === true,
      `an edit to the written vector reaches the engine: ${t.uniforms.join(" ")}`,
    );
    let refused = "";
    try {
      offset.value = flagged(new Vector3(1, 2, 3), "isVector3");
    } catch (error) {
      refused = String(error);
    }
    check(
      refused.includes("TN_TSL_UNIFORM_VALUE") && offset.value === next,
      `a Vector3 written to a vec2 uniform is refused by name and the value stays: ${refused}`,
    );
    // r185's ConstNode.value: float(2).value is 2 and vec3(1, 2, 3).value a Vector3.
    const three = t.tsl.vec3(1, 2, 3).value;
    check(
      t.tsl.float(2).value === 2 &&
        three instanceof Vector3 &&
        three.z === 3 &&
        t.tsl.vec2(4).value?.y === 4,
      "a constant node answers its value as r185's ConstNode does",
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    const effects = definePostEffects(t.tsl as never);
    // The engine refuses a bare uv() as ao's depth (TN_TSL_POST_INPUT), so the depth is a texture of uv.
    const depth = t.tsl.texture({ name: "depth" }, t.tsl.uv());
    const ao = effects.ao(depth, undefined, undefined) as unknown as { radius: { value: number } };
    check(
      isDeepStrictEqual(t.calls.at(-1), {
        name: "ao",
        receiver: null,
        args: [{ kind: "node", node: 2 }, { kind: "other" }, { kind: "other" }],
      }),
      "ao crosses with its depth node and two omitted inputs",
    );
    void ao.radius.value;
    ao.radius.value = 0.5;
    check(
      isDeepStrictEqual(
        t.calls.slice(-2).map(({ name, args }) => [name, args]),
        [
          ["effect radius", []],
          ["effect radius", [{ kind: "number", number: 0.5 }]],
        ],
      ),
      "a post effect's uniform reads and writes through the engine",
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    const sky = new DataTexture();
    t.tsl.pmremTexture(sky, t.tsl.uv(), 0.5);
    const call = t.calls[1];
    const texture = call?.args[0];
    check(
      call?.name === "pmremTexture" && call.receiver === null,
      "pmremTexture is the second call, on no receiver",
    );
    check(
      texture?.kind === "handle" && texture.ref.type === runtime.typeId("DataTexture"),
      "pmremTexture takes its texture as an engine handle",
    );
    check(
      isDeepStrictEqual(call?.args.slice(1), [
        { kind: "node", node: 1 },
        { kind: "number", number: 0.5 },
      ]),
      "uv crosses as node 1, and 0.5 as a number",
    );
  }
  {
    const t = traceTsl(runtime.tsl);
    t.tsl.screenUV.flipX();
    check(
      isDeepStrictEqual(t.calls, [
        { name: "constant:screenUV", receiver: null, args: [] },
        { name: "flipX", receiver: 1, args: [] },
      ]),
      "screenUV is built once, and flipX takes it as its receiver",
    );
  }
}
// PRD-742: Color's srgb and srgb-linear spaces agree with three's JS; native has no ColorManagement global.
{
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-12;
  for (const space of ["srgb", "srgb-linear"] as const) {
    const nativeColor = runtime.construct("Color", []);
    try {
      for (const [method, input] of [
        ["setHex", 0x123456],
        ["setHex", 0x80c020],
        ["setStyle", "#123456"],
        ["setStyle", "rgb(18,52,86)"],
      ] as const) {
        runtime.invoke(nativeColor, method, [input, space]);
        const colour = new Color();
        if (method === "setHex") colour.setHex(input, space);
        else colour.setStyle(input, space);
        const red = runtime.get(nativeColor, "r") as number;
        const green = runtime.get(nativeColor, "g") as number;
        const blue = runtime.get(nativeColor, "b") as number;
        check(
          near(red, colour.r) && near(green, colour.g) && near(blue, colour.b),
          `native Color.${method}(${String(input)}, ${space}) RGB (${red}, ${green}, ${blue}) is three's (${colour.r}, ${colour.g}, ${colour.b})`,
        );
        const hex = runtime.invoke(nativeColor, "getHex", [space]) as number;
        const style =
          space === "srgb"
            ? `rgb(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255})`
            : `color(${space} ${red.toFixed(3)} ${green.toFixed(3)} ${blue.toFixed(3)})`;
        check(colour.getStyle(space) === style, `Color.getStyle(${space}) formats native channels`);
        check(
          hex === colour.getHex(space),
          `native Color.getHex(${space}) after ${method}(${String(input)}) packs three's hex`,
        );
      }
    } finally {
      runtime.release(nativeColor);
    }
  }
  const Light = AmbientLight as unknown as new (
    colour: InstanceType<typeof Color>,
  ) => InstanceType<typeof AmbientLight>;
  const light = new Light(new Color().set(0.25, 0.5, 0.75));
  const { r, g, b } = light.color;
  check(
    near(r, 0.25) && near(g, 0.5) && near(b, 0.75) && r !== g && g !== b,
    `a promoted Color(0.25, 0.5, 0.75) keeps distinct AmbientLight channels: (${r}, ${g}, ${b})`,
  );
}
{
  // PRD-898 J4: core's posedBounds hook crosses once with an object array and a radius array, and the
  // engine composes the moved transforms itself before it reads them.
  const root = new Group();
  const foot = new Group();
  const head = new Group();
  root.add(foot);
  foot.add(head);
  root.position.y = 2;
  foot.position.x = 1;
  head.position.y = 1.5;
  const hooks = root as unknown as {
    __tnSphereBoundsAttach?: (objects: unknown[], radii: number[]) => void;
    __tnSphereBounds?: () => number[];
  };
  check(
    typeof hooks.__tnSphereBounds === "function",
    "Object3D carries the engine's __tnSphereBounds",
  );
  hooks.__tnSphereBoundsAttach?.call(root, [foot, head], [0.25, 0.5]);
  const box = hooks.__tnSphereBounds?.call(root);
  const expected = [0.5, 1.75, -0.5, 1.5, 4, 0.5];
  check(
    Array.isArray(box) &&
      box.length === 6 &&
      expected.every((value, i) => Math.abs((box[i] as number) - value) < 1e-9),
    `__tnSphereBounds answers the composed box: ${JSON.stringify(box)}`,
  );
}
{
  // PRD-898 J3: core's attachInstancedLod hands the partitions over once, then one call a frame sorts
  // every instance into its level's partition; an unchanged second frame keeps the same partitions.
  const geometry = new BoxGeometry(1, 1, 1);
  const material = new MeshBasicNodeMaterial();
  // The facade's InstancedMesh type takes no arguments; the engine class takes three's three.
  const Instanced = InstancedMesh as unknown as new (
    geometry: unknown,
    material: unknown,
    count: number,
  ) => THREE.InstancedMesh;
  const source = new Instanced(geometry, material, 2);
  source.setMatrixAt(0, new Matrix4().makeTranslation(1, 2, 3));
  const group = new Group().add(source);
  const clone = group.clone().children[0] as THREE.InstancedMesh;
  clone.setMatrixAt(0, new Matrix4());
  const matrix = new Matrix4();
  source.getMatrixAt(0, matrix);
  check(
    clone.count === 2 && matrix.elements[12] === 1,
    "recursive instanced clone owns its Wasm matrix buffer",
  );

  const mesh = new Instanced(geometry, material, 2);
  mesh.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, -5));
  mesh.setMatrixAt(1, new Matrix4().makeTranslation(0, 0, -100));
  const children = [new Instanced(geometry, material, 2), new Instanced(geometry, material, 2)];
  for (const child of children) mesh.add(child);
  const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  camera.updateMatrixWorld();
  const lod = mesh as unknown as {
    __tnInstancedLodAttach?: (...args: unknown[]) => void;
    __tnInstancedLodUpdate?: (camera: unknown, viewportHeight: number, bias: number) => number;
  };
  check(
    typeof lod.__tnInstancedLodAttach === "function",
    "InstancedMesh carries __tnInstancedLodAttach",
  );
  lod.__tnInstancedLodAttach?.call(mesh, children, [0, 0], [0, 50], [0, 0, 0, 0.87], null, 4, 0.15);
  const first = lod.__tnInstancedLodUpdate?.call(mesh, camera, 1080, 1);
  const second = lod.__tnInstancedLodUpdate?.call(mesh, camera, 1080, 1);
  check(
    first === 24 && second === 24 && children[0]?.count === 1 && children[1]?.count === 1,
    `__tnInstancedLodUpdate sorts near and far: ${first}, ${second}, ${children.map((c) => c.count)}`,
  );
}
{
  // PRD-898 J2: the chain is handed over once, one camera call selects, and only changed levels return.
  // Same chain and views as model-lod-runtime.spec.ts: far picks level 1, close refines to 0.
  const target = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicNodeMaterial());
  target.updateMatrixWorld();
  const lod = target as unknown as { __tnModelLodAttach?: (...args: unknown[]) => void };
  check(typeof lod.__tnModelLodAttach === "function", "Mesh carries __tnModelLodAttach");
  lod.__tnModelLodAttach?.call(target, [0, 0.05, 5], [1, 0, 0.5, Math.sqrt(1.25)], 1, 0.15, 0);
  const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  const select = (z: number) => {
    camera.position.set(0, 0, z);
    camera.updateMatrixWorld();
    return (
      camera as unknown as {
        __tnModelLodSelect: (height: number, bias: number) => number[];
      }
    ).__tnModelLodSelect(1080, 1);
  };
  (camera as unknown as { __tnModelLodMeshes: (meshes: unknown[]) => void }).__tnModelLodMeshes([
    target,
  ]);
  const picks = [select(100), select(100), select(3), select(100)];
  check(
    JSON.stringify(picks) === JSON.stringify([[0, 1], [], [0, 0], [0, 1]]),
    `__tnModelLodSelect answers changed levels only: ${JSON.stringify(picks)}`,
  );
}
// PRD-960 blind-spot fixes: Sprite.center as Vector2, deep Object3D.copy() across subclasses +
// recursive children, and Scene.copy/clone owning distinct Color background and Fog copies.
{
  type Dyn = ReturnType<typeof JSON.parse>;
  const web = (await bindWebEngine(createTnAbi, [
    "AmbientLight",
    "Bone",
    "BoxGeometry",
    "Color",
    "DirectionalLight",
    "Fog",
    "FogExp2",
    "Group",
    "HemisphereLight",
    "InstancedMesh",
    "LOD",
    "Line",
    "LineBasicMaterial",
    "LineSegments",
    "Matrix4",
    "Mesh",
    "MeshBasicMaterial",
    "MeshStandardMaterial",
    "OrthographicCamera",
    "PerspectiveCamera",
    "PointLight",
    "Points",
    "PointsMaterial",
    "Scene",
    "Skeleton",
    "SkinnedMesh",
    "SpotLight",
    "Sprite",
    "SpriteMaterial",
  ])) as Record<string, unknown>;
  const make = (kind: string, ...args: unknown[]): Dyn =>
    new (web[kind] as new (...rest: unknown[]) => Dyn)(...args);

  // Sprite.center is a fixed Vector2 member with stable identity and Vector2 methods.
  const sprite = make("Sprite", make("SpriteMaterial"));
  const center0 = sprite.center;
  check(
    center0.isVector2 === true && sprite.center === center0 && typeof center0.set === "function",
    "Sprite.center is a Vector2 with stable identity",
  );
  sprite.center.set(0.25, 0.75);
  const spriteCopy = make("Sprite");
  spriteCopy.copy(sprite);
  const spriteClone = sprite.clone();
  spriteClone.center.set(0.1, 0.9);
  check(
    sprite.center.x === 0.25 &&
      sprite.center.y === 0.75 &&
      spriteCopy.center.x === 0.25 &&
      spriteCopy.center.y === 0.75 &&
      spriteCopy.material === sprite.material &&
      spriteClone.center.x === 0.1 &&
      sprite.center.x === 0.25,
    "Sprite.center.set, Sprite.copy and Sprite.clone preserve independent Vector2 center",
  );

  // Object3D.copy respects recursive = true (default) vs false.
  const srcGroup = make("Group");
  srcGroup.name = "src";
  const srcChild = make("Group");
  srcChild.name = "kid";
  srcGroup.add(srcChild);
  const dstShallow = make("Group").copy(srcGroup, false);
  const dstDeep = make("Group").copy(srcGroup);
  check(
    dstShallow.children.length === 0 &&
      dstDeep.children.length === 1 &&
      dstDeep.children[0]?.name === "kid" &&
      dstDeep.children[0] !== srcChild,
    `Group.copy recursive=${dstDeep.children.length} non-recursive=${dstShallow.children.length}`,
  );

  // Mesh, InstancedMesh, SkinnedMesh, Points, Line, LineSegments, LOD copy subclass state.
  const boxGeo = make("BoxGeometry", 2, 2, 2);
  const stdMat = make("MeshStandardMaterial", { color: 0xff0000 });
  const srcMesh = make("Mesh", boxGeo, stdMat);
  srcMesh.add(make("Group"));
  const dstMesh = make("Mesh").copy(srcMesh);
  check(
    dstMesh.geometry === boxGeo && dstMesh.material === stdMat && dstMesh.children.length === 1,
    "Mesh.copy copies geometry, material and children",
  );

  const srcInst = make("InstancedMesh", boxGeo, stdMat, 3);
  srcInst.setMatrixAt(0, make("Matrix4").makeTranslation(7, 8, 9));
  srcInst.setColorAt(0, make("Color", 0.2, 0.4, 0.6));
  srcInst.count = 2;
  const dstInst = make("InstancedMesh", make("BoxGeometry"), make("MeshBasicMaterial"), 1);
  dstInst.copy(srcInst);
  const m0 = make("Matrix4");
  const c0 = make("Color");
  dstInst.getMatrixAt(0, m0);
  dstInst.getColorAt(0, c0);
  dstInst.setMatrixAt(0, make("Matrix4"));
  const srcM0 = make("Matrix4");
  srcInst.getMatrixAt(0, srcM0);
  check(
    dstInst.count === 2 &&
      dstInst.geometry === boxGeo &&
      m0.elements[12] === 7 &&
      Math.abs(c0.r - 0.2) < 1e-6 &&
      srcM0.elements[12] === 7,
    "InstancedMesh.copy copies count, geometry, cloned instanceMatrix and instanceColor",
  );

  const bone = make("Bone");
  const skel = make("Skeleton", [bone]);
  const srcSkinned = make("SkinnedMesh", boxGeo, stdMat);
  srcSkinned.add(bone);
  srcSkinned.bind(skel);
  const dstSkinned = make("SkinnedMesh").copy(srcSkinned);
  check(
    dstSkinned.skeleton === skel && dstSkinned.bindMode === "attached",
    "SkinnedMesh.copy copies skeleton and bindMode",
  );

  const srcPts = make("Points", boxGeo, make("PointsMaterial"));
  const dstPts = make("Points").copy(srcPts);
  const srcLine = make("Line", boxGeo, make("LineBasicMaterial"));
  const dstLine = make("Line").copy(srcLine);
  const srcSegs = make("LineSegments", boxGeo, make("LineBasicMaterial"));
  const dstSegs = make("LineSegments").copy(srcSegs);
  check(
    dstPts.geometry === boxGeo &&
      dstPts.material === srcPts.material &&
      dstLine.geometry === boxGeo &&
      dstLine.material === srcLine.material &&
      dstSegs.geometry === boxGeo &&
      dstSegs.material === srcSegs.material,
    "Points/Line/LineSegments.copy copy geometry and material",
  );

  const srcLod = make("LOD");
  srcLod.autoUpdate = false;
  srcLod.addLevel(make("Mesh", boxGeo, stdMat), 15);
  const dstLod = make("LOD").copy(srcLod);
  check(
    dstLod.autoUpdate === false &&
      dstLod.levels.length === 1 &&
      dstLod.levels[0]?.distance === 15 &&
      dstLod.levels[0]?.object !== srcLod.levels[0]?.object,
    "LOD.copy copies autoUpdate and clones levels",
  );

  // Cameras and lights copy subclass state.
  const srcPersp = make("PerspectiveCamera", 45, 2.0, 0.5, 500);
  srcPersp.zoom = 2;
  srcPersp.updateProjectionMatrix();
  srcPersp.add(make("Group"));
  const dstPersp = make("PerspectiveCamera").copy(srcPersp, false);
  const srcOrtho = make("OrthographicCamera", -5, 5, 4, -4, 0.2, 200);
  srcOrtho.zoom = 1.5;
  srcOrtho.updateProjectionMatrix();
  srcOrtho.add(make("Group"));
  const dstOrtho = make("OrthographicCamera").copy(srcOrtho, true);
  check(
    dstPersp.fov === 45 &&
      dstPersp.aspect === 2.0 &&
      dstPersp.near === 0.5 &&
      dstPersp.far === 500 &&
      dstPersp.zoom === 2 &&
      dstPersp.children.length === 0 &&
      dstOrtho.left === -5 &&
      dstOrtho.top === 4 &&
      dstOrtho.zoom === 1.5 &&
      dstOrtho.children.length === 1,
    "PerspectiveCamera.copy and OrthographicCamera.copy copy lens and recursive children",
  );

  const srcAmb = make("AmbientLight", 0xff0000, 2.5);
  const dstAmb = make("AmbientLight").copy(srcAmb);
  const srcHemi = make("HemisphereLight", 0xff0000, 0x00ff00, 2.0);
  const dstHemi = make("HemisphereLight").copy(srcHemi);
  const srcDir = make("DirectionalLight", 0xff0000, 3.0);
  srcDir.shadow.bias = -0.002;
  srcDir.shadow.radius = 5;
  srcDir.target.position.set(1, 2, 3);
  const dstDir = make("DirectionalLight").copy(srcDir);
  const srcPt = make("PointLight", 0x00ff00, 4.0, 20, 1.5);
  const dstPt = make("PointLight").copy(srcPt);
  const srcSpot = make("SpotLight", 0x0000ff, 5.0, 30, 0.4, 0.3, 1.8);
  const dstSpot = make("SpotLight").copy(srcSpot);
  check(
    dstAmb.intensity === 2.5 &&
      dstAmb.color.r === 1 &&
      dstHemi.intensity === 2.0 &&
      dstHemi.groundColor.g === 1 &&
      dstDir.intensity === 3.0 &&
      dstDir.shadow.bias === -0.002 &&
      dstDir.shadow.radius === 5 &&
      dstDir.target !== srcDir.target &&
      dstDir.target.position.x === 1 &&
      dstPt.intensity === 4.0 &&
      dstPt.distance === 20 &&
      dstPt.decay === 1.5 &&
      dstSpot.intensity === 5.0 &&
      dstSpot.distance === 30 &&
      Math.abs(dstSpot.angle - 0.4) < 1e-9 &&
      dstSpot.penumbra === 0.3 &&
      dstSpot.decay === 1.8,
    "Light.copy copies color, intensity, shape, target and shadow across all light types",
  );

  // Scene.copy / Scene.clone copy scene fields and clone Color background and Fog.
  const srcScene = make("Scene");
  srcScene.background = make("Color", 0x112233);
  srcScene.fog = make("Fog", 0x445566, 2, 20);
  srcScene.backgroundIntensity = 0.5;
  srcScene.environmentIntensity = 0.7;
  const dstScene = make("Scene").copy(srcScene);
  const clonedScene = srcScene.clone();
  clonedScene.background.setHex(0xffffff);
  clonedScene.fog.near = 99;
  check(
    dstScene.backgroundIntensity === 0.5 &&
      dstScene.environmentIntensity === 0.7 &&
      dstScene.background !== srcScene.background &&
      dstScene.fog !== srcScene.fog &&
      dstScene.fog.near === 2 &&
      srcScene.fog.near === 2 &&
      srcScene.background.getHex() === 0x112233,
    "Scene.copy and Scene.clone clone background Color and Fog independently",
  );
}
// PRD-960 blind-spot fixes: userData and animations survive clone(), copy() and SkeletonUtils.clone().
{
  type Dyn = ReturnType<typeof JSON.parse>;
  const web = (await bindWebEngine(createTnAbi, [
    "AnimationClip",
    "Bone",
    "BoxGeometry",
    "BufferGeometry",
    "DataTexture",
    "Group",
    "LOD",
    "Mesh",
    "MeshStandardMaterial",
    "Skeleton",
    "SkeletonUtils",
    "SkinnedMesh",
    "Texture",
  ])) as Record<string, unknown>;
  const make = (kind: string, ...args: unknown[]): Dyn =>
    new (web[kind] as new (...rest: unknown[]) => Dyn)(...args);

  // Object3D.clone and Object3D.copy deep-copy userData and shallow-copy animations through subtrees.
  const clip = make("AnimationClip", "idle", 1, []);
  const root = make("Group");
  root.userData = { hp: 100, nested: { tag: "boss" } };
  root.animations = [clip];
  const child = make("Mesh", make("BoxGeometry"), make("MeshStandardMaterial"));
  child.name = "weapon";
  child.userData = { dmg: 25 };
  child.animations = [clip];
  root.add(child);

  const cloned = root.clone(true);
  const copied = make("Group");
  const existing = make("Group");
  existing.userData = { keep: true };
  copied.add(existing);
  copied.copy(root, true);
  const copiedShallow = make("Group").copy(root, false);

  root.userData.hp = 0;
  root.userData.nested.tag = "mutated";
  child.userData.dmg = 0;

  check(
    cloned.userData.hp === 100 &&
      cloned.userData.nested.tag === "boss" &&
      cloned.userData !== root.userData &&
      cloned.children[0].userData.dmg === 25 &&
      cloned.animations.length === 1 &&
      cloned.animations[0] === clip &&
      cloned.animations !== root.animations &&
      cloned.children[0].animations.length === 1 &&
      copied.userData.hp === 100 &&
      copied.children[0].userData.keep === true &&
      copied.children[1].userData.dmg === 25 &&
      copiedShallow.userData.hp === 100 &&
      copiedShallow.children.length === 0,
    "Object3D clone/copy deep-copies userData and slices animations across subtrees",
  );

  // LOD.clone copies userData on both LOD and its cloned level objects.
  const lod = make("LOD");
  lod.userData = { lodTag: "tree" };
  const lodMesh = make("Mesh", make("BoxGeometry"), make("MeshStandardMaterial"));
  lodMesh.userData = { level: 0 };
  lod.addLevel(lodMesh, 10);
  const lodClone = lod.clone();
  lod.userData.lodTag = "changed";
  lodMesh.userData.level = 9;
  check(
    lodClone.userData.lodTag === "tree" && lodClone.levels[0].object.userData.level === 0,
    "LOD.clone deep-copies userData on LOD and level objects",
  );

  // SkeletonUtils.clone deep-copies userData across the cloned rig.
  const rig = make("Group");
  rig.userData = { character: "knight" };
  const bone = make("Bone");
  bone.name = "hips";
  bone.userData = { joint: true };
  const skinned = make("SkinnedMesh", make("BoxGeometry"), make("MeshStandardMaterial"));
  skinned.name = "body";
  skinned.userData = { slot: "torso" };
  rig.add(bone, skinned);
  skinned.bind(make("Skeleton", [bone]));
  const rigClone = (web.SkeletonUtils as { clone(o: Dyn): Dyn }).clone(rig);
  rig.userData.character = "mutated";
  skinned.userData.slot = "mutated";
  check(
    rigClone.userData.character === "knight" &&
      rigClone.getObjectByName("body").userData.slot === "torso" &&
      rigClone.getObjectByName("hips").userData.joint === true,
    "SkeletonUtils.clone deep-copies userData across the cloned hierarchy",
  );

  // Material, Texture and BufferGeometry clone/copy userData per three@0.187 semantics.
  const mat = make("MeshStandardMaterial");
  mat.userData = { tier: 2, flags: [1, 2] };
  const matClone = mat.clone();
  const matCopy = make("MeshStandardMaterial").copy(mat);
  mat.userData.tier = 99;
  mat.userData.flags.push(3);
  check(
    matClone.userData.tier === 2 &&
      matClone.userData.flags.length === 2 &&
      matCopy.userData.tier === 2 &&
      matCopy.userData.flags.length === 2,
    "Material clone/copy deep-copies userData",
  );

  const tex = make("DataTexture", new Uint8Array([255, 0, 0, 255]), 1, 1);
  tex.userData = { mip: 1 };
  const texClone = tex.clone();
  tex.userData.mip = 9;
  check(
    texClone.userData.mip === 1 && texClone.userData !== tex.userData,
    "Texture.clone deep-copies userData",
  );

  const geo = make("BoxGeometry", 1, 1, 1);
  geo.userData = { tag: "prop" };
  const geoClone = geo.clone();
  const geoCopy = make("BufferGeometry").copy(geo);
  check(
    geoClone.userData === geo.userData &&
      geoCopy.userData === geo.userData &&
      geoClone.userData.tag === "prop",
    "BufferGeometry clone/copy copies userData reference (three@0.187)",
  );
}
// PRD-960 blind-spot fixes: MathUtils extras, Vector3 spherical/cylindrical setters, and class statics.
{
  type Dyn = ReturnType<typeof JSON.parse>;
  const web = (await bindWebEngine(createTnAbi, [
    "AnimationClip",
    "BufferAttribute",
    "Cylindrical",
    "Group",
    "MathUtils",
    "Object3D",
    "Quaternion",
    "Spherical",
    "Texture",
    "Triangle",
    "Vector2",
    "Vector3",
    "Vector4",
  ])) as Record<string, unknown>;
  const make = (kind: string, ...args: unknown[]): Dyn =>
    new (web[kind] as new (...rest: unknown[]) => Dyn)(...args);
  const M = web.MathUtils as Dyn;
  const uuid1 = M.generateUUID();
  const uuid2 = M.generateUUID();
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
  const properQ = make("Quaternion");
  M.setQuaternionFromProperEuler(properQ, 0.2, 0.4, 0.6, "ZYZ");
  check(
    uuidRe.test(uuid1) &&
      uuidRe.test(uuid2) &&
      uuid1 !== uuid2 &&
      M.denormalize(255, new Uint8Array(1)) === 1 &&
      M.denormalize(-128, new Int8Array(1)) === -1 &&
      M.denormalize(0.5, new Float32Array(1)) === 0.5 &&
      M.normalize(1, new Uint8Array(1)) === 255 &&
      M.normalize(0.5, new Uint16Array(1)) === 32768 &&
      M.normalize(0.5, new Float32Array(1)) === 0.5 &&
      Math.abs(properQ.x - 0.039469502998557456) < 1e-12 &&
      Math.abs(properQ.y - 0.19470917115432523) < 1e-12 &&
      Math.abs(properQ.z - 0.3816559020950483) < 1e-12 &&
      Math.abs(properQ.w - 0.90270109637546) < 1e-12,
    "MathUtils generateUUID, normalize, denormalize and setQuaternionFromProperEuler match three@0.187",
  );

  const fromSph = make("Vector3").setFromSpherical(make("Spherical", 5, Math.PI / 3, Math.PI / 4));
  const fromCyl = make("Vector3").setFromCylindrical(make("Cylindrical", 3, Math.PI / 6, 4));
  check(
    Math.abs(fromSph.x - 3.0618621784789726) < 1e-12 &&
      Math.abs(fromSph.y - 2.5) < 1e-12 &&
      Math.abs(fromSph.z - 3.0618621784789726) < 1e-12 &&
      Math.abs(fromCyl.x - 1.5) < 1e-12 &&
      Math.abs(fromCyl.y - 4) < 1e-12 &&
      Math.abs(fromCyl.z - 2.598076211353316) < 1e-12,
    "Vector3.setFromSpherical and setFromCylindrical match three@0.187",
  );

  const Tri = web.Triangle as Dyn;
  const ta = make("Vector3", 0, 0, 0);
  const tb = make("Vector3", 2, 0, 0);
  const tc = make("Vector3", 0, 2, 0);
  const normal = make("Vector3");
  const bary = make("Vector3");
  const interp = make("Vector2");
  const attrTarget = make("Vector4");
  const attr = make("BufferAttribute", new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]), 4);
  check(
    Tri.getNormal(ta, tb, tc, normal) === normal &&
      normal.x === 0 &&
      normal.y === 0 &&
      normal.z === 1 &&
      Tri.getBarycoord(make("Vector3", 0.5, 0.5, 0), ta, tb, tc, bary) === bary &&
      bary.x === 0.5 &&
      bary.y === 0.25 &&
      bary.z === 0.25 &&
      Tri.getBarycoord(ta, ta, ta, ta, make("Vector3")) === null &&
      Tri.containsPoint(make("Vector3", 0.5, 0.5, 0), ta, tb, tc) === true &&
      Tri.containsPoint(make("Vector3", 3, 3, 0), ta, tb, tc) === false &&
      Tri.getInterpolation(
        make("Vector3", 0.5, 0.5, 0),
        ta,
        tb,
        tc,
        make("Vector2", 1, 0),
        make("Vector2", 0, 1),
        make("Vector2", 1, 1),
        interp,
      ) === interp &&
      interp.x === 0.75 &&
      interp.y === 0.5 &&
      Tri.getInterpolatedAttribute(attr, 0, 1, 2, bary, attrTarget) === attrTarget &&
      Math.abs(attrTarget.x - 0.5) < 1e-6 &&
      Math.abs(attrTarget.y - 0.25) < 1e-6 &&
      Math.abs(attrTarget.z - 0.25) < 1e-6 &&
      Tri.isFrontFacing(ta, tb, tc, make("Vector3", 0, 0, -1)) === true &&
      Tri.isFrontFacing(ta, tb, tc, make("Vector3", 0, 0, 1)) === false,
    "Triangle static helpers match three@0.187",
  );

  const O3D = web.Object3D as Dyn;
  const Clip = web.AnimationClip as Dyn;
  const Tex = web.Texture as Dyn;
  const c1 = make("AnimationClip", "walk", 1, []);
  const c2 = make("AnimationClip", "run", 2, []);
  const holder = make("Group");
  holder.animations = [c1, c2];
  check(
    O3D.DEFAULT_UP.x === 0 &&
      O3D.DEFAULT_UP.y === 1 &&
      O3D.DEFAULT_UP.z === 0 &&
      O3D.DEFAULT_MATRIX_AUTO_UPDATE === true &&
      O3D.DEFAULT_MATRIX_WORLD_AUTO_UPDATE === true &&
      Clip.findByName([c1, c2], "run") === c2 &&
      Clip.findByName(holder, "walk") === c1 &&
      Clip.findByName([c1], "missing") === null &&
      Tex.DEFAULT_IMAGE === null &&
      Tex.DEFAULT_MAPPING === 300 &&
      Tex.DEFAULT_ANISOTROPY === 1,
    "Object3D, AnimationClip and Texture class statics match three@0.187",
  );
}
// PRD-960 lane E: Object3D.pivot reads null until set and takes a Vector3, Fog.name, AnimationClip's clone,
// optimize, trim, validate, resetDuration and writable duration, writable texture and material `version`,
// Object3D.intersectsFrustum and BatchedMesh.clone. The same calls run on pinned three and on the engine.
{
  type Dyn = ReturnType<typeof JSON.parse>;
  type Ctor = new (...args: unknown[]) => Dyn;
  const names = [
    "AnimationClip",
    "BatchedMesh",
    "BoxGeometry",
    "DataTexture",
    "Fog",
    "FogExp2",
    "Frustum",
    "Group",
    "Matrix4",
    "Mesh",
    "MeshStandardMaterial",
    "NumberKeyframeTrack",
    "PerspectiveCamera",
    "Scene",
    "Sprite",
    "SpriteMaterial",
    "Texture",
    "Vector3",
  ];
  const web = (await bindWebEngine(createTnAbi, names)) as Record<string, Ctor>;
  const upstream = (await import(
    pathToFileURL(
      createRequire(path.join(import.meta.dirname, "../../core/package.json")).resolve(
        "three/webgpu",
      ),
    ).href
  )) as Record<string, Ctor>;
  const probe = (K: Record<string, Ctor>): string => {
    const T = (name: string) => K[name] as Ctor;
    const out: unknown[] = [];
    const round = (list: ArrayLike<number>): number[] =>
      Array.from(list, (n) => Math.round(n * 1e6) / 1e6);
    // pivot: null until set, then a Vector3 the matrix honours.
    for (const make of [
      () => new (T("Group"))(),
      () => new (T("Mesh"))(new (T("BoxGeometry"))(), new (T("MeshStandardMaterial"))()),
      () => new (T("Scene"))(),
    ]) {
      const node = make();
      const before = node.pivot;
      node.rotation.y = 1;
      node.updateMatrix();
      const plain = round(node.matrix.elements);
      node.pivot = new (T("Vector3"))(1, 2, 3);
      const set = [node.pivot.x, node.pivot.y, node.pivot.z];
      node.updateMatrix();
      const pivoted = round(node.matrix.elements);
      node.pivot.set(4, 5, 6);
      node.updateMatrix();
      const moved = [round(node.matrix.elements), node.pivot.x, node.pivot.z];
      node.pivot = null;
      node.updateMatrix();
      out.push([before, plain, set, pivoted, moved, node.pivot, round(node.matrix.elements)]);
    }
    // Fog.name.
    for (const fog of [new (T("Fog"))(0x808080, 1, 100), new (T("FogExp2"))(0x808080, 0.01)]) {
      const first = fog.name;
      fog.name = "haze";
      out.push([first, fog.name, fog.clone().name]);
    }
    // AnimationClip.
    const track = (times: number[], values: number[]) =>
      new (T("NumberKeyframeTrack"))(".x", times, values);
    const shape = (clip: Dyn) => [
      clip.name,
      clip.duration,
      clip.blendMode,
      clip.tracks.map((t: Dyn) => [round(t.times), round(t.values)]),
    ];
    const clip = new (T("AnimationClip"))("walk", -1, [
      track([0, 1, 2, 3, 4], [0, 0, 0, 1, 1]),
      track([0, 2, 4], [5, 6, 7]),
    ]);
    clip.userData = { tag: { deep: 1 } };
    const copy = clip.clone();
    clip.userData.tag.deep = 2;
    out.push([shape(copy), copy.userData, copy.validate()]);
    out.push([clip.optimize() === clip, shape(clip), clip.validate()]);
    clip.duration = 1.5;
    out.push([clip.duration, clip.trim() === clip, shape(clip)]);
    clip.duration = 99;
    out.push([clip.resetDuration() === clip, clip.duration]);
    // Texture, DataTexture and material `version` are plain counters.
    const data = new (T("DataTexture"))(new Uint8Array([255, 0, 0, 255]), 1, 1);
    for (const subject of [new (T("Texture"))(), data, new (T("MeshStandardMaterial"))()]) {
      subject.version = 7;
      const written = subject.version;
      subject.needsUpdate = true;
      out.push([written, subject.version]);
    }
    // Object3D.intersectsFrustum.
    const camera = new (T("PerspectiveCamera"))(60, 1, 0.1, 100);
    camera.updateMatrixWorld();
    const frustum = new (T("Frustum"))().setFromProjectionMatrix(
      new (T("Matrix4"))().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const sprite = new (T("Sprite"))(new (T("SpriteMaterial"))());
    sprite.position.set(0, 0, 50);
    sprite.updateMatrixWorld();
    const hits: boolean[] = [new (T("Group"))().intersectsFrustum(frustum)];
    for (const z of [-5, 50, -500]) {
      const mesh = new (T("Mesh"))(new (T("BoxGeometry"))(), new (T("MeshStandardMaterial"))());
      mesh.position.set(0, 0, z);
      mesh.updateMatrixWorld();
      hits.push(mesh.intersectsFrustum(frustum));
    }
    hits.push(sprite.intersectsFrustum(frustum));
    out.push(hits);
    // BatchedMesh.clone keeps geometries and instances.
    const batched = new (T("BatchedMesh"))(4, 64, 128, new (T("MeshStandardMaterial"))());
    const geometry = batched.addGeometry(new (T("BoxGeometry"))());
    const first = batched.addInstance(geometry);
    batched.addInstance(geometry);
    batched.setMatrixAt(first, new (T("Matrix4"))().makeTranslation(3, 0, 0));
    batched.setVisibleAt(1, false);
    batched.position.set(1, 2, 3);
    for (const cloned of [batched.clone(), batched.clone(false)]) {
      const matrix = new (T("Matrix4"))();
      cloned.getMatrixAt(first, matrix);
      out.push([
        cloned.maxInstanceCount,
        cloned.instanceCount,
        cloned.getVisibleAt(0),
        cloned.getVisibleAt(1),
        round(matrix.elements),
        cloned.position.y,
        cloned !== batched,
      ]);
    }
    return JSON.stringify(out);
  };
  const [got, want] = [probe(web), probe(upstream)];
  check(
    got === want,
    `pivot, Fog.name, AnimationClip, version, intersectsFrustum and BatchedMesh.clone equal three's:\nweb   ${got}\nthree ${want}`,
  );
}
// PRD-961 Phase 3: Raycaster.params (Line & Points thresholds), AnimationMixer.time write,
// Extrude/Shape/TubeGeometry.parameters and TubeGeometry Frenet frames vs upstream three.
{
  type Ctor = new (...args: unknown[]) => Record<string, unknown>;
  const names = [
    "Raycaster",
    "Line",
    "LineLoop",
    "LineBasicMaterial",
    "Points",
    "PointsMaterial",
    "BufferGeometry",
    "Object3D",
    "Vector2",
    "Vector3",
    "AnimationClip",
    "AnimationMixer",
    "NumberKeyframeTrack",
    "Shape",
    "ShapeGeometry",
    "ExtrudeGeometry",
    "CatmullRomCurve3",
    "TubeGeometry",
  ];
  const web = (await bindWebEngine(createTnAbi, names)) as Record<string, Ctor>;
  const upstream = (await import(
    pathToFileURL(
      createRequire(path.join(import.meta.dirname, "../../core/package.json")).resolve(
        "three/webgpu",
      ),
    ).href
  )) as Record<string, Ctor>;
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  const probe = (ns: Record<string, Ctor>): string => {
    const V2 = ns.Vector2 as Ctor;
    const V3 = ns.Vector3 as Ctor;
    const caster = new (ns.Raycaster as Ctor)(new V3(0, 0, 5), new V3(0, 0, -1)) as {
      params: { Line: { threshold: number }; Points: { threshold: number } };
      intersectObject(
        o: unknown,
        recursive: boolean,
      ): Array<{ distance: number; distanceToRay?: number; index?: number }>;
    };
    const lineGeo = (
      new (ns.BufferGeometry as Ctor)() as { setFromPoints(p: unknown[]): unknown }
    ).setFromPoints([new V3(0.4, -1, 0), new V3(0.4, 1, 0)]);
    const line = new (ns.Line as Ctor)(lineGeo, new (ns.LineBasicMaterial as Ctor)()) as {
      updateMatrixWorld(f: boolean): void;
    };
    line.updateMatrixWorld(true);
    caster.params.Line.threshold = 0.5;
    const lineHit = caster.intersectObject(line, false);
    caster.params.Line.threshold = 0.2;
    const lineMiss = caster.intersectObject(line, false);

    const ptsGeo = (
      new (ns.BufferGeometry as Ctor)() as { setFromPoints(p: unknown[]): unknown }
    ).setFromPoints([new V3(0.4, 0, 0), new V3(2, 0, 0)]);
    const pts = new (ns.Points as Ctor)(ptsGeo, new (ns.PointsMaterial as Ctor)()) as {
      updateMatrixWorld(f: boolean): void;
      raycast(c: unknown, out: unknown[]): void;
    };
    pts.updateMatrixWorld(true);
    caster.params.Points.threshold = 0.5;
    const ptsHit = caster.intersectObject(pts, false);
    const ptsDirect: unknown[] = [];
    pts.raycast(caster, ptsDirect);
    caster.params.Points.threshold = 0.2;
    const ptsMiss = caster.intersectObject(pts, false);

    // AnimationMixer.time write
    const root = new (ns.Object3D as Ctor)() as { position: { x: number } };
    const track = new (ns.NumberKeyframeTrack as Ctor)(".position[x]", [0, 2], [0, 20]);
    const clip = new (ns.AnimationClip as Ctor)("slide", 2, [track]);
    const mixer = new (ns.AnimationMixer as Ctor)(root) as {
      time: number;
      clipAction(c: unknown): {
        time: number;
        play(): { fadeIn(d: number): { getEffectiveWeight(): number } };
        getEffectiveWeight(): number;
      };
      update(dt: number): void;
    };
    const action = mixer.clipAction(clip);
    action.play().fadeIn(2);
    mixer.time = 1;
    mixer.update(0);
    const atOne = [round(mixer.time), round(action.time), round(action.getEffectiveWeight())];
    mixer.update(0.5);
    const atOneFive = [round(mixer.time), round(action.time), round(root.position.x)];

    // Geometry parameters and TubeGeometry Frenet frames
    const shape = new (ns.Shape as Ctor)([new V2(0, 0), new V2(1, 0), new V2(0, 1)]);
    const shapeGeo = new (ns.ShapeGeometry as Ctor)(shape, 6) as {
      parameters: { shapes: unknown; curveSegments: number };
    };
    const extrudeGeo = new (ns.ExtrudeGeometry as Ctor)([shape], {
      depth: 2,
      bevelEnabled: false,
    }) as {
      parameters: { shapes: unknown[]; options: Record<string, unknown> };
    };
    const curve = new (ns.CatmullRomCurve3 as Ctor)([
      new V3(0, 0, 0),
      new V3(1, 1, 0),
      new V3(2, 0, 0),
    ]);
    const tubeGeo = new (ns.TubeGeometry as Ctor)(curve, 4, 0.5, 6, false) as {
      parameters: {
        path: unknown;
        tubularSegments: number;
        radius: number;
        radialSegments: number;
        closed: boolean;
      };
      tangents: Array<{ x: number; y: number; z: number }>;
      normals: Array<{ x: number; y: number; z: number }>;
      binormals: Array<{ x: number; y: number; z: number }>;
    };
    const vecs = (list: Array<{ x: number; y: number; z: number }>) =>
      list.map((v) => [round(v.x), round(v.y), round(v.z)]);
    return JSON.stringify({
      line: [lineHit.length, lineHit[0]?.index, lineMiss.length],
      pts: [
        ptsHit.length,
        ptsDirect.length,
        ptsHit[0]?.index,
        round(ptsHit[0]?.distanceToRay ?? -1),
        ptsMiss.length,
      ],
      mixer: [atOne, atOneFive],
      shapeParams: [shapeGeo.parameters.shapes === shape, shapeGeo.parameters.curveSegments],
      extrudeParams: [
        Array.isArray(extrudeGeo.parameters.shapes),
        extrudeGeo.parameters.shapes[0] === shape,
        extrudeGeo.parameters.options,
      ],
      tubeParams: [
        tubeGeo.parameters.path === curve,
        tubeGeo.parameters.tubularSegments,
        tubeGeo.parameters.radius,
        tubeGeo.parameters.radialSegments,
        tubeGeo.parameters.closed,
      ],
      tubeFrames: [vecs(tubeGeo.tangents), vecs(tubeGeo.normals), vecs(tubeGeo.binormals)],
    });
  };
  const [got, want] = [probe(web), probe(upstream)];
  check(got === want, `PRD-961 Phase 3 parity mismatch:\nweb   ${got}\nthree ${want}`);
}
await (await import("./compute-tangents.js")).checkTangents(createTnAbi);
process.stdout.write("TN_BROWSER_BACKEND_OK\n");
