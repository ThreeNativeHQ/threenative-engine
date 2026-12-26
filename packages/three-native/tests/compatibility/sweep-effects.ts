// PRD-960 parity sweep: graph, math, curve, texture and disposal effects. sweep-cases.ts builds and runs the cases.
import {
  type Fn,
  type Measure,
  type Ns,
  type Obj,
  ObservedEffect,
  neu,
  receiver,
} from "./sweep-shapes.js";

// Only classes that inherit Object3D.copy. Other clones also have class-specific resources.
export function graphCloneEffect(ns: Ns, target: Obj, invoke: () => unknown) {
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

export function lookupEffect(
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

export function transitionEffect(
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

export function levelEffect(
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

export function childrenEffect(ns: Ns, className: string, target: Obj, measure: Measure) {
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

export function hierarchyEffect(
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
  const types = ["added", "removed", "childadded", "childremoved"] as const;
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
          types.indexOf(observed.type as (typeof types)[number]),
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

export function mathResult(name: string, method: string) {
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

export function mathEffect(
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
        ...Array.from(`${error.name}\0${error.message}`, (char) => char.charCodeAt(0)),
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

export function vectorMutation(name: string, method: string) {
  return (
    /^Vector[234]$/u.test(name) &&
    /^(add|sub|multiply|divide|min|max|clamp|lerp|copy|cross|reflect|projectOnVector|projectOnPlane|addScaledVector|addVectors|subVectors|multiplyVectors|crossVectors|lerpVectors|addScalar|subScalar|multiplyScalar|clampScalar|clampLength|setLength|negate|normalize|floor|ceil|round|roundToZero|set|setScalar|set[XYZW])$/u.test(
      method,
    )
  );
}

export type DisposeEvent = { type: string; target: unknown };
export type Disposable = {
  dispose(): void;
  addEventListener(type: string, listener: (event: DisposeEvent) => void): void;
  removeEventListener(type: string, listener: (event: DisposeEvent) => void): void;
  hasEventListener(type: string, listener: (event: DisposeEvent) => void): boolean;
};

export const spotLights = new Set(["SpotLight", "IESSpotLight", "ProjectorLight"]);
export const shadowLights = new Set(["DirectionalLight", "PointLight", ...spotLights]);

export function disposalEffect(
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

export function eventEffect(target: Obj, type: string, method: string, measure: Measure) {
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

export function pathDrawingEffect(target: Obj, missingCenter: boolean, invoke: () => unknown) {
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

export const CURVE_SAMPLE = /^(getPoint(At|s)?|getTangent(At)?|getSpacedPoints|getLengths)$/u;

// The bare lines and Beziers have all controls at zero. Exercise the interior separately,
// without replacing empty paths, zero divisions or any reference refusal.
export function seedCurve(ns: Ns, curve: Obj) {
  if (typeof curve.add === "function") {
    const { Vector2 } = ns as typeof import("three");
    const path = curve as unknown as { add(curve: unknown): void; autoClose: boolean };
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

export function curveSampleEffect(target: Obj, method: string, args: unknown[], measure: Measure) {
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
export const primitiveMember = new Map([
  ["Spherical", "radius"],
  ["Cylindrical", "radius"],
  ["Vector2", "x"],
  ["Vector4", "x"],
  ["Line3", "start"],
  ["Triangle", "a"],
  ["Ray", "origin"],
  ["Plane", "constant"],
]);

export function layerState(target: Obj, held: Set<number>) {
  const layers = target.layerUpdates as Set<number>;
  return [Number(layers instanceof Set), Number(layers === held), layers.size, ...layers];
}

export type ObservedTexture = import("three").Texture & {
  image: unknown;
  source: { data: unknown };
  userData: Record<string, unknown>;
};

export function textureCopyEffect(ns: Ns, name: string, self: boolean, measure: Measure) {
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

export const layeredFields = [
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

export type ObservedLayer = Omit<import("three").RenderTarget, "texture" | "textures"> & {
  depth: number;
  samples: number;
  scissorTest: boolean;
  viewport: import("three").Vector4;
  scissor: import("three").Vector4;
  texture: ObservedTexture;
  textures: ObservedTexture[];
  clone(): ObservedLayer;
};

export function layeredCloneEffect(target: Obj, cube: boolean, clone: () => unknown) {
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
