// PRD-540: an engine object's browser wrapper keeps its JS state while another engine object holds
// it, and a subtree nothing reaches is still collected, on the real Wasm ABI module with a real
// collector. Run: tsx --expose-gc tests/browser-backend-gc.ts <tn-native-engine-abi-module.js>
// (ctest native_engine_wasm_browser_gc). Prints TN_BROWSER_GC_OK, or exits 1 naming each failure.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  type IRegistryDump,
  type TnAbiModule,
  createWasmRuntime,
  defineBrowserClasses,
} from "../src/browser-backend.js";
import type { ICatalog } from "../src/catalog.js";

const modulePath = process.argv[2];
if (modulePath === undefined) throw new Error("usage: browser-backend-gc.ts <abi module .js>");
const gc = (globalThis as { gc?: () => void }).gc;
if (gc === undefined) throw new Error("TN_BROWSER_GC_NO_COLLECTOR: run with --expose-gc");
const read = (file: string) =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "api", file), "utf8"));
const createTnAbi = createRequire(import.meta.url)(
  path.resolve(modulePath),
) as () => Promise<TnAbiModule>;
const runtime = createWasmRuntime(await createTnAbi());
const { classes, collect } = defineBrowserClasses(
  read("native-registry.json") as IRegistryDump,
  runtime,
  read("catalog.json") as ICatalog,
);

type Node3D = Record<string, unknown> & {
  userData: Record<string, unknown>;
  children: Node3D[];
  add(...objects: object[]): void;
  remove(...objects: object[]): void;
};
const failures: string[] = [];
const check = (ok: boolean, name: string) => {
  if (!ok) failures.push(name);
};
// A full collection, then the FinalizationRegistry callbacks it queued.
const collectAll = async () => {
  for (let i = 0; i < 4; i++) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const Group = classes.Group as new () => Node3D;
const Object3D = classes.Object3D as new () => Node3D;
class Enemy extends Object3D {
  hp = 3;
}

const scene = new Group();
let weakChild: WeakRef<Node3D>;
let weakDetached: WeakRef<Node3D>;
// Built in a function so no local keeps a wrapper alive: only the scene graph does.
(() => {
  const child = new Object3D();
  child.userData.name = "kept";
  (child as { expando?: string }).expando = "game state";
  scene.add(child, new Enemy());
  weakChild = new WeakRef(child);
  const detached = new Group();
  detached.add(new Object3D());
  weakDetached = new WeakRef(detached);
})();
collect(); // a safe point: the renderer runs one before every frame
await collectAll();

const [child, enemy] = scene.children as [Node3D, Node3D];
check(
  weakChild.deref() !== undefined && weakChild.deref() === child,
  "an attached wrapper survives collection",
);
check(child.userData.name === "kept", "userData of an attached object survives");
check(
  (child as { expando?: string }).expando === "game state",
  "an expando of an attached object survives",
);
check(
  enemy instanceof Enemy && (enemy as unknown as Enemy).hp === 3,
  "a JS subclass instance survives as itself",
);
check(weakDetached.deref() === undefined, "a detached subtree nothing reaches is collected");

// A settled wrapper is asked a sixty-fourth of a pass's peak per safe point (PRD-573 web perf): a removed
// object is asked within two passes, 128 safe points, so a game that adds and removes objects does not leak.
const weakRemoved: WeakRef<Node3D>[] = [];
(() => {
  const batch = Array.from({ length: 400 }, () => new Object3D());
  for (const node of batch) scene.add(node);
  collect();
  for (const node of batch) {
    scene.remove(node);
    weakRemoved.push(new WeakRef(node));
  }
})();
for (let i = 0; i < 130; i++) collect();
await collectAll();
const leaked = weakRemoved.filter((weak) => weak.deref() !== undefined).length;
check(leaked === 0, `removed objects are released within 130 safe points (${leaked} of 400 left)`);

// PRD-1036: data on an object that points back at its holder is a ring through JavaScript and C++. Plain three.js
// frees each of these once the game lets go.
type Class = new (...args: unknown[]) => Node3D;
const { Mesh, BufferGeometry, MeshBasicMaterial, AnimationMixer } = classes as Record<
  string,
  Class
>;
if (!Mesh || !BufferGeometry || !MeshBasicMaterial || !AnimationMixer)
  throw new Error("TN_BROWSER_GC_CLASSES: a class of the ring tests is missing");
// Twice: a holder that nothing keeps goes first, and what only it held goes in the round after that.
const safePoints = async () => {
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 700; i++) collect();
    await collectAll();
  }
};
const byRoot = new WeakMap<object, object>();
const inScene = (...objects: Node3D[]) => {
  scene.add(...objects);
  collect();
  scene.remove(...objects);
};
const rings: Record<string, () => object> = {
  "a removed group with a child": () => {
    const root = new Group();
    root.add(new Object3D());
    inScene(root);
    return root;
  },
  "root.userData.me = root": () => {
    const root = new Group();
    root.userData.me = root;
    inScene(root);
    return root;
  },
  "a mixer on a removed character": () => {
    const root = new Group();
    new AnimationMixer(root);
    inScene(root);
    return root;
  },
  "child.userData.owner = parent": () => {
    const root = new Group();
    const child = new Object3D();
    root.add(child);
    child.userData.owner = root;
    inScene(root);
    return root;
  },
  "root.userData.mixer = mixer": () => {
    const root = new Group();
    root.userData.mixer = new AnimationMixer(root);
    inScene(root);
    return root;
  },
  "a WeakMap from the root to its mixer": () => {
    const root = new Group();
    byRoot.set(root, new AnimationMixer(root));
    inScene(root);
    return root;
  },
  "geometry.userData.mesh = mesh": () => {
    const geometry = new BufferGeometry();
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    geometry.userData.mesh = mesh;
    inScene(mesh);
    return mesh;
  },
};
const ringRefs = Object.entries(rings).map(([name, make]) => [name, new WeakRef(make())] as const);
await safePoints();
for (const [name, weak] of ringRefs) check(weak.deref() === undefined, `ring stays: ${name}`);

// The other side of the same rule: what the scene still shows keeps its data, however it got its place.
const mark = (object: Node3D, name: string) => {
  object.name = name;
  object.userData.mark = name;
};
const marked = (object: Node3D | undefined, name: string) =>
  check(object?.userData.mark === name, `lost data: ${name}`);
const find = (name: string) =>
  (scene as unknown as { getObjectByName(name: string): Node3D | undefined }).getObjectByName(name);
await (async () => {
  const first = new Group();
  const second = new Group();
  scene.add(first, second);
  (() => {
    const child = new Object3D();
    mark(child, "moved child");
    first.add(child);
  })();
  await safePoints();
  (() => second.add(first.children[0] as Node3D))();
  scene.remove(first);
})();
await collectAll(); // before any safe point saw the move
marked(find("moved child"), "moved child");
await safePoints();
marked(find("moved child"), "moved child");
(() => {
  const model = new Group();
  const middle = new Group();
  const leaf = new Object3D();
  leaf.name = "leaf of a copy";
  middle.add(leaf);
  model.add(middle);
  scene.add((model as unknown as { clone(): Node3D }).clone());
})();
await collectAll();
(() => mark(find("leaf of a copy") as Node3D, "leaf of a copy"))(); // its parent has no wrapper
await safePoints();
marked(find("leaf of a copy"), "leaf of a copy");
await (async () => {
  const pair = new Group();
  scene.add(pair);
  (() => {
    const geometry = new BufferGeometry();
    mark(geometry, "shared geometry");
    pair.add(
      new Mesh(geometry, new MeshBasicMaterial()),
      new Mesh(geometry, new MeshBasicMaterial()),
    );
  })();
  await safePoints();
  (() => pair.remove(pair.children[0] as Node3D))();
  await safePoints();
  marked((pair.children[0] as unknown as { geometry: Node3D }).geometry, "shared geometry");
})();

if (failures.length > 0) {
  console.error(`TN_BROWSER_GC_FAILED: ${failures.join("; ")}`);
  process.exit(1);
}
console.log("TN_BROWSER_GC_OK");
