// PRD-540: an engine object's browser wrapper keeps its JS state while another engine object holds
// it, and a subtree nothing reaches is still collected, on the real Wasm ABI module with a real
// collector. Run: tsx --expose-gc tests/browser-backend-gc.ts <tn-native-engine-abi-module.js>
// [seeds] (ctest native_engine_wasm_browser_gc). Prints TN_BROWSER_GC_OK, or exits 1 naming each failure.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  type IRegistryDump,
  type TnAbiModule,
  createWasmRuntime,
  defineBrowserClasses,
  engineRef,
} from "../src/browser-backend.js";
import type { ICatalog } from "../src/catalog.js";
import { defineLayeredTargets } from "../src/render-target.js";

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
const { AnimationClip, VectorKeyframeTrack } = classes as Record<string, Class>;
const { LOD, SkeletonUtils, DirectionalLight, RenderTarget, Texture } = classes as unknown as {
  LOD: new () => Node3D & { addLevel(level: object, distance: number): void; clone(): Node3D };
  SkeletonUtils: new () => { clone(source: object): Node3D };
  DirectionalLight: new () => { shadow: { camera: Node3D } };
  RenderTarget: new (width: number, height: number) => { texture: Node3D };
  Texture: new () => { source: object; clone(): { source: Node3D } };
};
// Only the texture survives a frame. Its public owner must stay reachable, but
// once both go the attachment and its target must not keep each other rooted.
Object.assign(
  classes,
  defineLayeredTargets(classes as never, (texture, pass) => {
    const ref = engineRef(texture);
    if (ref) ref.taker = new WeakRef(pass);
  }),
);
await (async () => {
  type Image = { renderTarget: object | null; clone(): Image; copy(source: Image): Image };
  const {
    RenderTarget: Target,
    Texture: Image,
    DepthTexture: Depth,
  } = classes as unknown as {
    RenderTarget: new (
      w: number,
      h: number,
      options?: object,
    ) => {
      texture: Image;
      textures: Image[];
      depthTexture: Image | null;
    };
    Texture: new () => Image;
    DepthTexture: new (w: number, h: number) => Image;
  };
  const retained = ["first", "second", "clone", "copy", "assigned", "depth", "option"].map(
    (name) => {
      const depth = new Depth(2, 3);
      const owner = new Target(2, 3, name === "option" ? { depthTexture: depth } : { count: 2 });
      const texture = (() => {
        switch (name) {
          case "first":
            return owner.texture;
          case "second":
            return owner.textures[1] as Image;
          case "clone":
            return owner.texture.clone();
          case "copy":
            return new Image().copy(owner.texture);
          case "assigned":
            return Object.assign(new Image(), { renderTarget: owner });
          case "depth":
            owner.depthTexture = depth;
            return depth;
          default:
            return depth;
        }
      })();
      return {
        name,
        owner: new WeakRef(owner),
        texture: texture as Image | null,
        weak: new WeakRef(texture),
      };
    },
  );
  await safePoints();
  for (const entry of retained) {
    const owner = entry.owner.deref();
    check(!!owner && entry.texture?.renderTarget === owner, `lost render target: ${entry.name}`);
    entry.texture = null;
  }
  await safePoints();
  await safePoints();
  for (const entry of retained)
    check(!entry.weak.deref() && !entry.owner.deref(), `render target leak: ${entry.name}`);
})();

const playing = (root: Node3D) => {
  const mixer = new AnimationMixer(root) as unknown as {
    clipAction(clip: object): { play(): object };
    update(seconds: number): void;
  };
  if (!AnimationClip || !VectorKeyframeTrack) throw new Error("TN_BROWSER_GC_CLASSES: clips");
  const track = new VectorKeyframeTrack(".position", [0, 1], [0, 0, 0, 1, 2, 3]);
  const clip = new AnimationClip("move", 1, [track]);
  const action = mixer.clipAction(clip);
  action.play();
  mixer.update(0.25);
  return { mixer, action, clip };
};
type IPart = { position: { x: number }; rotation: { y: number }; quaternion: object };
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
  "material.userData.mesh = mesh": () => {
    const material = new MeshBasicMaterial();
    const mesh = new Mesh(new BufferGeometry(), material);
    material.userData.mesh = mesh;
    inScene(mesh);
    return mesh;
  },
  "a running mixer in the userData of its root": () => {
    const root = new Group();
    root.userData.mixer = playing(root).mixer;
    inScene(root);
    return root;
  },
  "an action in the userData of its root": () => {
    const root = new Group();
    root.userData.action = playing(root).action;
    inScene(root);
    return root;
  },
  "a character whose parts point at it": () => {
    const root = new Group();
    const geometry = new BufferGeometry();
    const body = new Mesh(geometry, new MeshBasicMaterial());
    root.add(body);
    for (const part of [root, body] as unknown as IPart[]) {
      part.position.x = 1;
      part.rotation.y = 1;
      if (part.quaternion === null) throw new Error("no quaternion");
    }
    // A member given to a call: its owner keeps it, and it must not keep its owner.
    (root as unknown as { getWorldQuaternion(to: object): void }).getWorldQuaternion(
      (body as unknown as IPart).quaternion,
    );
    body.userData.owner = root;
    geometry.userData.owner = root;
    body.onBeforeRender = () => root;
    root.userData.mixer = playing(root).mixer;
    inScene(root);
    return root;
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
  check(object?.userData?.mark === name, `lost data: ${name}`);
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
// Out of its parent and in again, or to another one, with a collection and no safe point between.
await (async () => {
  const home = new Group();
  scene.add(home);
  (() => {
    const child = new Object3D();
    mark(child, "child that came back");
    home.add(child);
  })();
  await safePoints();
  (() => {
    const child = home.children[0] as Node3D;
    home.remove(child);
    home.add(child);
  })();
  await collectAll();
  marked(find("child that came back"), "child that came back");
  await safePoints();
  marked(find("child that came back"), "child that came back");
})();
// A copy shares the geometry and the material without naming them, then the source goes.
type IDrawn = Node3D & {
  geometry: Node3D;
  material: Node3D | Node3D[];
  clone(): Node3D;
  copy(source: object): Node3D;
};
const nested = (source: Node3D) => {
  const middle = new Group();
  const nest = new Group();
  middle.add(source);
  nest.add(middle);
  return nest as IDrawn;
};
const shares: Record<string, (source: IDrawn) => Promise<Node3D> | Node3D> = {
  "a clone": (source) => source.clone(),
  "a copy": (source) => (new Mesh() as IDrawn).copy(source),
  "a clone of a kept group": async (source) => {
    const nest = nested(source);
    await safePoints(); // the group keeps the mesh, and the mesh its geometry
    return nest.clone();
  },
  // The part is a root while its mixer lives, so the walk from the group does not reach what it keeps. With older
  // roots in front of it, the next pass asks the part before what it keeps.
  "a clone above a part with a mixer": async (source) => {
    const older = new Mesh(new BufferGeometry(), new MeshBasicMaterial()) as IDrawn;
    scene.add(older, new Mesh(older.geometry, older.material));
    await safePoints();
    const nest = nested(source);
    const { mixer } = playing(source);
    await safePoints();
    const made = nest.clone();
    mixer.update(0);
    return made;
  },
  // The group has the part since the last safe point, so its wrapper does not keep it yet.
  "a clone of a group it just joined": (source) => {
    const group = new Group() as IDrawn;
    group.add(source);
    return group.clone();
  },
  "SkeletonUtils.clone of a group it just joined": (source) => {
    const group = new Group();
    group.add(source);
    return new SkeletonUtils().clone(group);
  },
  "a clone of a group it moved to": async (source) => {
    const [first, second] = [new Group(), new Group() as IDrawn];
    first.add(source);
    await safePoints();
    second.add(source);
    return second.clone();
  },
  // A clone of an LOD clones its levels, also one that another group took since.
  "a clone of an LOD whose level has another parent": async (source) => {
    const [lod, other] = [new LOD(), new Group()];
    lod.addLevel(source, 0);
    other.add(source);
    await safePoints();
    return lod.clone();
  },
  "another mesh": (source) => new Mesh(source.geometry, source.material),
  "the material list of another mesh": (source) => {
    const mesh = new Mesh(source.geometry) as IDrawn;
    mesh.material = [source.material as Node3D];
    return mesh;
  },
};
// First what: a read of both holds them again, and a safe point comes before the first collection or after it.
type IFirst = "read" | "point" | "collection";
const sharing = async (name: string, share: (typeof shares)[string], first: IFirst) => {
  const holder = new Group();
  scene.add(holder);
  await (async () => {
    const make = () => {
      const geometry = new BufferGeometry();
      const material = new MeshBasicMaterial();
      mark(geometry, name);
      mark(material, name);
      return new Mesh(geometry, material) as IDrawn;
    };
    const source = make();
    await safePoints();
    holder.add(await share(source));
    if (first === "point") collect();
  })();
  await collectAll();
  const drawn = () => {
    let at = holder.children[0] as Node3D;
    while (at.children.length > 0) at = at.children[0] as Node3D;
    return at as IDrawn;
  };
  const both = () => {
    marked(drawn().geometry, name);
    marked([drawn().material].flat()[0], name);
  };
  if (first === "read") both();
  // A collection after each safe point: the source goes a part at a time.
  for (let i = 0; i < 60; i++) {
    collect();
    gc();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  both();
  scene.remove(holder);
};
for (const [name, share] of Object.entries(shares))
  for (const first of ["read", "point", "collection"] as const) await sharing(name, share, first);
// A member of one object that is an object of its own can get another holder, and the first one goes.
const members: Record<string, (name: string) => () => Node3D> = {
  "the camera of a shadow, in the scene": (name) => {
    const light = new DirectionalLight();
    const home = new Group();
    mark(light.shadow.camera, name);
    home.add(light.shadow.camera);
    return () => home.children[0] as Node3D;
  },
  "the texture of a target, as a map": (name) => {
    const target = new RenderTarget(4, 4);
    const material = new MeshBasicMaterial() as unknown as { map: Node3D };
    mark(target.texture, name);
    material.map = target.texture;
    return () => material.map;
  },
  "the source of a texture, in its clone": (name) => {
    const texture = new Texture();
    Object.assign(texture.source, { userData: { mark: name } });
    const material = new MeshBasicMaterial() as unknown as { map: { source: Node3D } };
    material.map = texture.clone();
    return () => material.map.source;
  },
};
for (const [name, make] of Object.entries(members)) {
  const read = make(name);
  await collectAll();
  marked(read(), name);
  await safePoints();
  marked(read(), name);
}
// A frozen object takes no list of what it keeps: its parts stay roots, and the safe point goes on for the others.
await (async () => {
  const home = new Group();
  scene.add(home);
  const { mixer, clip } = (() => {
    const names = ["part of a frozen mesh", "part of its neighbour"];
    const [frozen, neighbour] = names.map((name) => {
      const mesh = new Mesh(new BufferGeometry(), new MeshBasicMaterial()) as IDrawn;
      mark(mesh.geometry, name);
      home.add(mesh);
      return mesh;
    });
    Object.freeze(frozen);
    Object.seal(neighbour);
    const played = playing(new Group());
    Object.freeze(played.action);
    return { mixer: played.mixer, clip: played.clip };
  })();
  await safePoints();
  const [frozen, neighbour] = home.children as IDrawn[];
  marked(frozen?.geometry, "part of a frozen mesh");
  marked(neighbour?.geometry, "part of its neighbour");
  mixer.clipAction(clip).play();
})().catch((error) => failures.push(`a frozen object: ${error}`));
// A parent and a child that swap places keep each other until a pass asks them.
await (async () => {
  const [outer, inner] = [new Group() as IDrawn, new Group() as IDrawn];
  outer.add(inner);
  await safePoints();
  (inner as unknown as { removeFromParent(): void }).removeFromParent();
  inner.add(outer);
  collect();
  check(inner.clone().children.length === 1, "a clone after a swap");
})().catch((error) => failures.push(`a clone after a swap: ${error}`));
// The game keeps a member of the top and a leaf: the top is in use, and so is what is between.
await (async () => {
  const held = (() => {
    const [top, middle, leaf] = [new Group(), new Group(), new Object3D()];
    mark(middle, "between a kept position and a kept leaf");
    top.add(middle);
    middle.add(leaf);
    return { position: (top as unknown as IPart).position, leaf };
  })();
  await safePoints();
  marked(held.leaf.parent as Node3D | undefined, "between a kept position and a kept leaf");
  check(held.position.x === 0, "a kept position reads");
})();
// The parent that had no wrapper gets one, and the game drops it again.
check(find("leaf of a copy")?.parent !== null, "the leaf has a parent");
await safePoints();
marked(find("leaf of a copy"), "leaf of a copy");
// A subclass with private fields, and a callback, under objects that only their parents keep.
class Boss extends Object3D {
  #hp = 3;
  hit() {
    this.#hp -= 1;
    return this.#hp;
  }
}
(() => {
  const camp = new Group();
  const tent = new Group();
  const boss = new Boss();
  boss.name = "boss";
  boss.onBeforeRender = () => "drawn";
  scene.add(camp);
  camp.add(tent);
  tent.add(boss);
})();
await safePoints();
const boss = find("boss") as unknown as Boss;
check(boss instanceof Boss && boss.hit() === 2, "a subclass keeps its private fields");
check((boss.onBeforeRender as () => string)?.() === "drawn", "a callback stays");
// The game keeps the action alone: it reaches the root through its mixer.
const kept = (() => {
  const root = new Group();
  mark(root, "root of an action");
  return playing(root).action as unknown as { getRoot(): Node3D };
})();
await safePoints();
marked(kept.getRoot(), "root of an action");

// Random scene work against a model of what must live, for fixed seeds; `<module> 1-500` runs more of them.
await import(
  path.join(import.meta.dirname, "../../runtime-native/tests/native-engine/ring_fuzz.js")
);
const [firstSeed, lastSeed] = (process.argv[3] ?? "1-12").split("-").map(Number);
const { ringFuzz } = globalThis as unknown as {
  ringFuzz(...args: unknown[]): Generator<number | "gc", boolean>;
};
const fuzz = ringFuzz(classes, firstSeed, lastSeed, console.log);
let next = fuzz.next();
for (; !next.done; next = fuzz.next()) {
  if (next.value !== "gc") for (let i = next.value; i > 0; i--) collect();
  else {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
check(next.value === true, "the fuzz above");

if (failures.length > 0) {
  console.error(`TN_BROWSER_GC_FAILED: ${failures.join("; ")}`);
  process.exit(1);
}
console.log("TN_BROWSER_GC_OK");
