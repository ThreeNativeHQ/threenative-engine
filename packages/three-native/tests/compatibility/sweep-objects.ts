// PRD-960 parity sweep: geometry, batch, line and material effects. sweep-cases.ts builds and runs the cases.
import {
  type Ctor,
  type Fn,
  type ICase,
  type Measure,
  type Ns,
  type Obj,
  ObservedEffect,
  neu,
  receiver,
  shapes,
} from "./sweep-shapes.js";

export function observedEffect(
  method: string,
  target: Obj,
  object3D: boolean,
): ObservedEffect | undefined {
  if (method === "addGroup" || method === "clearGroups") {
    const groups = target.groups as { start: number; count: number; materialIndex: number }[];
    return new ObservedEffect([
      groups.length,
      ...groups.flatMap((g) => [g.start, g.count, g.materialIndex]),
    ]);
  }
  if (method === "lookAt" || method.startsWith("setRotationFrom")) {
    const { x, y, z, w } = target.quaternion as Record<"x" | "y" | "z" | "w", number>;
    const euler = target.rotation as Record<"x" | "y" | "z", number>;
    return new ObservedEffect([x, y, z, w, euler.x, euler.y, euler.z]);
  }
  if (method === "applyMatrix4" && object3D) {
    const { x, y, z } = target.position as Record<"x" | "y" | "z", number>;
    const scale = target.scale as Record<"x" | "y" | "z", number>;
    const q = target.quaternion as Record<"x" | "y" | "z" | "w", number>;
    return new ObservedEffect([
      x,
      y,
      z,
      q.x,
      q.y,
      q.z,
      q.w,
      scale.x,
      scale.y,
      scale.z,
      ...Array.from((target.matrix as { elements: ArrayLike<number> }).elements),
    ]);
  }
  if (method === "updateMatrixWorld" || (method === "updateMatrix" && object3D)) {
    const matrix = target[method === "updateMatrix" ? "matrix" : "matrixWorld"] as {
      elements: ArrayLike<number>;
    };
    const values = Array.from(matrix.elements);
    if (method === "updateMatrix") values.push(target.matrixWorldNeedsUpdate === true ? 1 : 0);
    return new ObservedEffect(values);
  }
  return undefined;
}

export function tangentCase(
  owner: string,
  shape: "default" | "grouped" | "resize" | "unindexed",
): ICase {
  return {
    owner,
    id: `${owner}.computeTangents()${shape === "default" ? "" : ` [${shape}]`}`,
    run(ns, measure) {
      const target = receiver(ns, owner);
      const buffer = target as unknown as import("three").BufferGeometry;
      if (shape !== "default") {
        const { Float32BufferAttribute } = ns as typeof import("three");
        const attr = (values: number[], width: number) =>
          new Float32BufferAttribute(new Float32Array(values), width);
        // Four disjoint triangles: ordinary, excluded by groups, mirrored and collapsed UVs.
        const triangle = [0, 0, 0, 2, 0, 0, 0, 3, 0];
        const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1];
        const uv = [0, 0, 1, 0, 0, 1];
        buffer.clearGroups();
        buffer.setAttribute(
          "position",
          attr([...triangle, ...triangle, ...triangle, ...triangle], 3),
        );
        // Include both fallback axes among the last three normals.
        buffer.setAttribute(
          "normal",
          attr([...normals, ...normals, ...normals, 1, 0, 0, 0, 0, 1, 0, 1, 0], 3),
        );
        const coords = attr([...uv, ...uv, ...uv, 0, 0, 0, 0, 0, 0], 2);
        buffer.setAttribute("uv", coords);
        buffer.setIndex(shape === "unindexed" ? null : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        if (shape === "grouped") {
          buffer.addGroup(0, 3, 0);
          buffer.addGroup(6, 6, 1);
        }
        const prior = new Float32BufferAttribute(
          new Float32Array(shape === "resize" ? 4 : 48).fill(17),
          4,
        );
        buffer.setAttribute("tangent", prior);
        coords.array[14] = -1; // A kept array edit must reach the indexed computation.
      }
      const index = buffer.getIndex();
      const held = buffer.getAttribute("tangent");
      const array = held?.array;
      const result = measure(() => buffer.computeTangents(), target);
      // Observe the held view before another engine call can refresh it.
      const immediate = array ? Array.from(array) : [];
      const tangent = buffer.getAttribute("tangent");
      const state = [
        Number(result === undefined),
        Number(index === buffer.getIndex()),
        Number(tangent === undefined),
        Number(tangent === held),
        Number(tangent?.array === array),
        ...immediate,
      ];
      if (tangent)
        state.push(
          Number(tangent.array instanceof Float32Array),
          Number(tangent.normalized),
          tangent.count,
          tangent.itemSize,
          (tangent as import("three").BufferAttribute).version,
          ...Array.from(tangent.array),
        );
      return new ObservedEffect(state);
    },
  };
}

export function skeletonDisposal(textured: boolean): ICase {
  return {
    id: `Skeleton.dispose()${textured ? " [current and previous textures]" : ""}`,
    owner: "Skeleton",
    run(ns, measure) {
      const bone = neu(ns, "Bone") as unknown as import("three").Bone;
      const bones = textured ? [bone] : [];
      const rig = neu(ns, "Skeleton", bones) as unknown as import("three").Skeleton;
      rig.update();
      const palette = rig.boneMatrices;
      if (!palette) throw Error("missing skeleton palette");
      const values = [
        Number(rig.boneTexture === null),
        Number(rig.previousBoneTexture === null),
        ...palette,
      ];
      const events: number[] = [];
      if (textured) {
        const current = receiver(ns, "DataTexture") as unknown as import("three").DataTexture;
        const previous = receiver(ns, "DataTexture") as unknown as import("three").DataTexture;
        rig.boneTexture = current;
        rig.previousBoneTexture = previous;
        for (const texture of [current, previous]) {
          texture.addEventListener("dispose", (event) => {
            events.push(
              Number(texture === current),
              Number(event.target === texture),
              Number(rig.boneTexture === current),
              Number(rig.boneTexture === null),
              Number(rig.previousBoneTexture === previous),
            );
          });
        }
      }
      const result = measure(() => rig.dispose(), rig as unknown as Obj, "bones");
      values.push(
        Number(result === undefined),
        Number(rig.boneTexture === null),
        Number(rig.previousBoneTexture === null),
        events.length,
        Number(rig.dispose() === undefined),
        events.length,
        ...events,
        Number(rig.boneMatrices === palette),
        rig.bones.length,
        rig.boneInverses.length,
        ...palette,
      );
      if (textured) {
        bone.position.x = 5;
        bone.updateMatrixWorld();
        rig.update();
        values.push(Number(rig.bones[0] === bone), ...palette);
      }
      return new ObservedEffect(values);
    },
  };
}

export function lineCase(owner: string, shape: "default" | "strip" | "empty" | "odd"): ICase {
  return {
    owner,
    id: `${owner}.computeLineDistances()${shape === "default" ? "" : ` [${shape}]`}`,
    run(ns, measure) {
      const { BufferGeometry, Float32BufferAttribute } = ns as typeof import("three");
      const geometry = new BufferGeometry();
      if (shape !== "default") {
        const points = new Float32Array([0, 0, 0, 3, 4, 0, 3, 4, 12, 3, 9, 12]);
        geometry.setAttribute(
          "position",
          new Float32BufferAttribute(
            points.slice(0, shape === "empty" ? 0 : shape === "odd" ? 9 : 12),
            3,
          ),
        );
      }
      const line = (shape === "default"
        ? receiver(ns, owner)
        : neu(ns, owner, geometry)) as unknown as import("three").Line;
      const buffer = line.geometry;
      const prior = new Float32BufferAttribute(new Float32Array([23]), 1);
      if (shape !== "empty") buffer.setAttribute("lineDistance", prior);
      const existed = buffer.hasAttribute("lineDistance");
      const held = shape === "strip" ? buffer.getAttribute("position")?.array : undefined;
      if (shape === "strip" && !held) throw new Error("Missing line positions");
      const before = buffer.getAttribute("lineDistance");
      const result = measure(() => line.computeLineDistances(), line as unknown as Obj);
      const distance = buffer.getAttribute("lineDistance");
      if (!distance) throw new Error("Missing line distance attribute");
      const state = [
        Number(existed),
        Number(buffer.hasAttribute("lineDistance")),
        Number(result === line),
        Number(line.geometry === buffer),
        Number(before === prior),
        Number(distance === prior),
        prior.getX(0),
        Number(distance.array instanceof Float32Array),
        distance.itemSize,
        distance.count,
        ...Array.from(distance.array).flatMap((v) => [
          Number(Number.isNaN(v)),
          Number.isNaN(v) ? 0 : v,
        ]),
      ];
      if (held) {
        held[3] = 9;
        const next = line.computeLineDistances();
        const updated = buffer.getAttribute("lineDistance");
        if (!updated) throw new Error("Missing updated line distances");
        state.push(
          Number(next === line),
          Number(updated === distance),
          ...updated.array,
          ...distance.array,
        );
      }
      return new ObservedEffect(state);
    },
  };
}

export function skeletonCase(method: string, populated: boolean): ICase {
  return {
    id: `Skeleton.${method === "boneMatrices" ? "boneMatrices (read)" : `${method}()`}${populated ? " [two bones]" : ""}`,
    owner: "Skeleton",
    run(ns, measure) {
      const { Bone, Skeleton } = ns as typeof import("three");
      const bones = populated ? ([new Bone(), new Bone()] as const) : ([] as const);
      if (bones.length) {
        const [root, child] = bones;
        root.add(child);
        root.position.set(1, 2, 3);
        child.position.set(0, 1, 0);
        root.updateMatrixWorld(true);
      }
      const rig = neu(ns, "Skeleton", [...bones]) as unknown as InstanceType<typeof Skeleton>;
      if (bones.length) {
        const [root, child] = bones;
        root.position.x = 7;
        child.position.y = 4;
        if (method === "pose") {
          child.quaternion.set(0, 0, 0.6, 0.8);
          child.scale.set(2, 3, 4);
        }
        root.updateMatrixWorld(true);
      }
      if (method === "init") rig.update();
      const held = rig.boneMatrices;
      if (!held) throw Error("missing initial palette");
      const initial = Array.from(held);
      const answer = measure(
        () =>
          method === "boneMatrices"
            ? rig.boneMatrices
            : ((rig as unknown as Obj)[method] as Fn).call(rig),
        rig as unknown as Obj,
        "bones",
      );
      if (method !== "boneMatrices" && answer !== undefined) return answer;
      const heldAfterCall = Array.from(held);
      const palette = method === "boneMatrices" ? (answer as ArrayLike<number>) : rig.boneMatrices;
      if (!palette) throw Error("missing bone matrices");
      return new ObservedEffect([
        rig.bones.length,
        rig.boneInverses.length,
        Number(palette instanceof Float32Array),
        Number(held === palette),
        ...initial,
        ...heldAfterCall,
        ...Array.from(held),
        palette.length,
        ...Array.from(palette),
        ...rig.boneInverses.flatMap((matrix) => Array.from(matrix.elements)),
        ...bones.flatMap((bone, i) => [
          Number(rig.bones[i] === bone),
          bone.position.x,
          bone.position.y,
          bone.position.z,
          bone.quaternion.x,
          bone.quaternion.y,
          bone.quaternion.z,
          bone.quaternion.w,
          bone.scale.x,
          bone.scale.y,
          bone.scale.z,
          ...bone.matrix.elements,
          ...bone.matrixWorld.elements,
        ]),
      ]);
    },
  };
}

export function generatedCamera(ns: Ns, className: string, target: Obj, peer: Obj) {
  const camera = target as unknown as
    | import("three").PerspectiveCamera
    | import("three").OrthographicCamera;
  const keys = [
    "matrix",
    "matrixWorld",
    "matrixWorldInverse",
    "projectionMatrix",
    "projectionMatrixInverse",
  ] as const;
  const matrices = keys.map((key) => ({
    key,
    matrix: camera[key],
    elements: camera[key].elements,
  }));
  const all = keys.flatMap((key) => [camera[key], peer[key] as import("three").Matrix4]);
  // Observe constructor output before any projection refresh. cameraEffect distinguishes NaN and both infinities.
  return new ObservedEffect([
    Number(camera.constructor === ns[className]),
    Number(camera.type === className),
    Number(camera.isObject3D === true),
    Number(target.isCamera === true),
    Number(target.isPerspectiveCamera === true),
    Number(target.isOrthographicCamera === true),
    Number(target === peer),
    Number(Number.isInteger(camera.id) && camera.id !== peer.id),
    Number(camera.reversedDepth === false),
    camera.coordinateSystem,
    camera.zoom,
    camera.near,
    camera.far,
    ...("fov" in camera
      ? [camera.focus, camera.filmGauge, camera.filmOffset]
      : [camera.left, camera.right, camera.top, camera.bottom]),
    new Set(all).size,
    new Set(all.map((m) => m.elements)).size,
    ...matrices.flatMap(({ key, matrix, elements }) => [
      Number(Reflect.get(matrix, "isMatrix4") === true),
      Number(matrix === camera[key]),
      Number(elements === matrix.elements),
      elements.length,
    ]),
    ...camera.matrix.elements,
    ...camera.matrixWorld.elements,
    ...camera.matrixWorldInverse.elements,
    ...cameraEffect(target, null).values,
  ]);
}

export function cameraReplacement(owner: string, copy: boolean, clear: boolean): ICase {
  return {
    id: `${owner}.${copy ? "copy" : "view = "}${clear ? " [null view]" : " [new view]"}`,
    owner,
    run(ns, measure) {
      const camera = receiver(ns, owner);
      const source = receiver(ns, owner);
      (camera.setViewOffset as Fn).call(camera, 800, 600, 37, 29, 410, 325);
      const held = camera.view as Obj;
      if (!clear) (source.setViewOffset as Fn).call(source, 600, 400, 11, 7, 210, 125);
      const replacement = clear ? null : { ...(source.view as Obj) };
      const answer = measure(() => {
        if (copy) return (camera.copy as Fn).call(camera, source);
        camera.view = replacement;
        return camera.view;
      });
      const view = camera.view as Obj | null;
      const before = held.offsetX as number;
      held.offsetX = 101;
      const copiedOffset = view?.offsetX;
      if (view) view.offsetX = 41;
      (camera.updateProjectionMatrix as Fn).call(camera);
      return new ObservedEffect([
        Number(answer === (copy ? camera : replacement)),
        Number(view === held),
        Number(view === replacement),
        Number(view === source.view),
        before,
        held.offsetX as number,
        ...(view === null
          ? []
          : [
              copiedOffset as number,
              view.offsetX as number,
              view.width as number,
              (source.view as Obj).offsetX as number,
            ]),
        ...cameraEffect(camera, held).values,
      ]);
    },
  };
}

export function cameraEffect(target: Obj, held: unknown): ObservedEffect {
  const camera = target as unknown as import("three").PerspectiveCamera;
  const view = target.view as null | {
    enabled: boolean;
    fullWidth: number;
    fullHeight: number;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
  };
  const values = [
    ...(target.isPerspectiveCamera ? [camera.fov, camera.aspect] : []),
    ...camera.projectionMatrix.elements,
    ...camera.projectionMatrixInverse.elements,
    Number(view === held),
    ...(view === null
      ? []
      : [
          Number(view.enabled),
          view.fullWidth,
          view.fullHeight,
          view.offsetX,
          view.offsetY,
          view.width,
          view.height,
        ]),
  ];
  // Zero dimensions produce non-finite projection elements. Compare each kind explicitly.
  return new ObservedEffect(
    values.flatMap((v) =>
      Number.isNaN(v)
        ? [1, 0]
        : v === Number.POSITIVE_INFINITY
          ? [2, 0]
          : v === Number.NEGATIVE_INFINITY
            ? [-2, 0]
            : [0, v],
    ),
  );
}

// Preserve the generated call on its original receiver, including absent-name reads and
// deletes. Then exercise the same slot while populated and after replacing its value.
export function attributeSlotEffect(
  ns: Ns,
  target: Obj,
  method: string,
  args: unknown[],
  invoke: () => unknown,
) {
  const { BufferAttribute, BufferGeometry } = ns as typeof import("three");
  const geometry = target as unknown as import("three").BufferGeometry;
  const read = method === "attributes";
  const name = read ? "a" : (args[0] as string);
  const held = read ? (invoke() as typeof geometry.attributes) : geometry.attributes;
  const originals = Object.entries(held);
  const values = [Number(held === geometry.attributes)];
  if (read) {
    values.push(originals.length);
    for (const [key, attribute] of originals)
      values.push(
        key.length,
        ...Array.from(key, (c) => c.charCodeAt(0)),
        Number(attribute === geometry.getAttribute(key)),
        attribute.itemSize,
        attribute.count,
        Number(attribute.normalized),
      );
  } else {
    const answer = invoke();
    values.push(Number(method === "getAttribute" ? answer === undefined : answer === geometry));
  }
  const first =
    method === "setAttribute"
      ? (args[1] as import("three").BufferAttribute)
      : new BufferAttribute(new Float32Array([1, 2, 3, 4, 5, 6]), 3);
  const second = new BufferAttribute(new Float32Array([7, 8, 9, 10]), 2);
  const check = (expected?: typeof first) => {
    const current = geometry.getAttribute(name);
    values.push(
      Number(held === geometry.attributes),
      Number(held[name] === expected),
      Number(current === expected),
      Number(geometry.hasAttribute(name)),
      Number(name in held),
      Number(Object.hasOwn(held, name)),
      Number(Object.keys(held).includes(name)),
      Number(originals.every(([key, entry]) => held[key] === entry)),
    );
  };
  if (method !== "setAttribute") {
    check();
    values.push(Number(geometry.setAttribute(name, first) === geometry));
  }
  check(first);
  first.setX(0, -13);
  values.push(held[name]?.getX(0) ?? Number.NaN);
  held[name] = second;
  check(second);
  geometry.getAttribute(name)?.setY(0, 17);
  values.push(first.getX(0), second.getY(0), first.version, second.version);
  values.push(Number(geometry.deleteAttribute(name) === geometry));
  check();
  values.push(Number(geometry.setAttribute(name, second) === geometry));
  check(second);
  values.push(Number(delete held[name]));
  check();
  if (read) {
    const odd = new BufferGeometry();
    for (const key of ["", "a\nb", "a", "10", "2"]) {
      odd.setAttribute(key, first);
      const keys = Object.keys(odd.attributes);
      values.push(keys.length, Number(odd.getAttribute(key) === first));
      for (const entry of keys)
        values.push(entry.length, ...Array.from(entry, (c) => c.charCodeAt(0)));
    }
  }
  return new ObservedEffect([...values, first.getX(0), second.getY(0)]);
}

function divisorState(attribute: Obj) {
  const divisor = attribute.meshPerAttribute;
  return [
    Number(attribute.isInstancedBufferAttribute === true),
    Number(attribute.isStorageInstancedBufferAttribute === true),
    Number(divisor === undefined),
    Number(typeof divisor === "number"),
    typeof divisor === "number" ? divisor : 0,
  ];
}

export function indirectCases(owner: string): ICase[] {
  type Geometry = import("three").BufferGeometry;
  // Two indexed draw records, five uint32 words each. Offsets are byte addresses.
  function records(ns: Ns) {
    return neu(
      ns,
      "IndirectStorageBufferAttribute",
      new Uint32Array([3, 1, 0, 0, 0, 6, 2, 3, 0, 0]),
      5,
    ) as unknown as NonNullable<import("three").BufferGeometry["indirect"]>;
  }
  function state(geo: Geometry, input: Geometry["indirect"], expected: number | number[]) {
    const offset = geo.indirectOffset;
    return [
      Number(geo.indirect === input),
      Number(geo.getIndirect() === input),
      Number(offset === expected),
      Number(Array.isArray(offset)),
      ...(Array.isArray(offset) ? [offset.length, ...offset] : [offset]),
    ];
  }
  const cases: ICase[] = [
    {
      owner,
      id: `${owner}.getIndirect() [indirect]`,
      run(ns, measure) {
        const raw = receiver(ns, owner);
        const geo = raw as unknown as Geometry;
        const input = records(ns);
        const offsets = [20, 0];
        geo.indirect = input;
        geo.indirectOffset = offsets;
        const result = measure(() => geo.getIndirect(), raw);
        return new ObservedEffect([Number(result === input), ...state(geo, input, offsets)]);
      },
    },
  ];
  for (const shape of owner === "BufferGeometry"
    ? ["[20, 0, 20]", "[]", "20", "default", "undefined"]
    : ["[20, 0, 20]"]) {
    const args = shape === "default" ? "" : `, ${shape}`;
    cases.push({
      owner,
      id: `${owner}.setIndirect(IndirectStorageBufferAttribute${args}) [indirect]`,
      run(ns, measure) {
        const raw = receiver(ns, owner);
        const geo = raw as unknown as Geometry;
        const prior = records(ns);
        const old = [0, 20];
        geo.indirect = prior;
        geo.indirectOffset = old;
        const input = records(ns);
        const held = input.array;
        const offset =
          shape === "default" || shape === "undefined"
            ? 0
            : shape === "20"
              ? 20
              : shape === "[]"
                ? []
                : [20, 0, 20];
        const result = measure(
          () =>
            shape === "default"
              ? geo.setIndirect(input)
              : geo.setIndirect(input, shape === "undefined" ? undefined : offset),
          raw,
        );
        const values = [
          Number(result === geo),
          ...state(geo, input, offset),
          Number(input.array === held),
          input.version,
          ...Array.from(held),
        ];
        if (Array.isArray(offset)) {
          offset.push(0);
          values.push(...state(geo, input, offset));
          const live = geo.indirectOffset;
          if (Array.isArray(live)) live[0] = 0;
          values.push(offset.length, ...offset);
        }
        geo.setIndirect(null);
        values.push(...state(geo, null, 0), old.length, ...old);
        if (Array.isArray(offset)) values.push(offset.length, ...offset);
        return new ObservedEffect(values);
      },
    });
  }
  if (owner === "BufferGeometry")
    for (const operation of ["copy(BufferGeometry)", "clone()"])
      cases.push({
        owner,
        id: `${owner}.${operation} [indirect]`,
        run(ns, measure) {
          const raw = receiver(ns, owner);
          const geo = raw as unknown as Geometry;
          const input = records(ns);
          const offsets = [20, 0];
          geo.indirect = input;
          geo.indirectOffset = offsets;
          if (operation === "clone()") {
            const clone = measure(() => geo.clone(), raw) as Geometry;
            return new ObservedEffect([
              Number(clone !== geo),
              ...state(clone, null, 0),
              ...state(geo, input, offsets),
            ]);
          }
          const source = receiver(ns, owner) as unknown as Geometry;
          const other = records(ns);
          source.indirect = other;
          source.indirectOffset = 20;
          const result = measure(() => geo.copy(source), raw);
          return new ObservedEffect([
            Number(result === geo),
            ...state(geo, input, offsets),
            ...state(source, other, 20),
          ]);
        },
      });
  return cases;
}

export function divisorCases(name: string): ICase[] {
  const cases: ICase[] = [];
  const values = () => new Float32Array([2, 3, 5, 7, 11, 13]);
  if (name === "InstancedBufferAttribute")
    cases.push({
      id: `new ${name}(Float32Array[6], 2, undefined, 3)`,
      run(ns, measure) {
        const held = values();
        const raw = measure(() => neu(ns, name, held, 2, undefined, 3)) as Obj;
        const attr = raw as unknown as import("three").InstancedBufferAttribute;
        return new ObservedEffect([
          ...divisorState(raw),
          Number(attr.normalized === false),
          Number(attr.array === held),
          attr.count,
          attr.itemSize,
          ...attr.array,
        ]);
      },
    });
  for (const plain of [false, true])
    for (const clone of [false, true]) {
      const sourceName = plain ? "BufferAttribute" : name;
      const method = clone ? "clone()" : `copy(${sourceName})`;
      const shape = plain ? "plain source" : "divisor 3";
      cases.push({
        id: `${name}.${method} [populated ${shape}]`,
        owner: name,
        run(ns, measure) {
          const target = neu(ns, name, values(), 2);
          target.meshPerAttribute = 7;
          const input = neu(ns, sourceName, values(), 2);
          if (!plain) input.meshPerAttribute = 3;
          if (clone) (target.copy as Fn).call(target, input);
          const result = bufferCopyEffect(ns, false, target, clone ? target : input, () =>
            measure(
              () =>
                clone ? (target.clone as Fn).call(target) : (target.copy as Fn).call(target, input),
              target,
              "version",
            ),
          );
          const state = [...result.values, ...divisorState(input), ...divisorState(target)];
          if (!plain) input.meshPerAttribute = 11;
          return new ObservedEffect([...state, ...divisorState(target)]);
        },
      });
    }
  return cases;
}

export function bufferCopyEffect(
  ns: Ns,
  geometry: boolean,
  target: Obj,
  source: Obj,
  invoke: () => unknown,
) {
  const { Float32BufferAttribute } = ns as typeof import("three");
  type Attribute = import("three").BufferAttribute;
  const attribute = (owner: Obj) =>
    (geometry ? (owner.getAttribute as Fn).call(owner, "limited") : owner) as Attribute;
  if (geometry)
    (source.setAttribute as Fn).call(
      source,
      "limited",
      new Float32BufferAttribute(new Float32Array(9), 3),
    );
  const original = source as unknown as import("three").BufferGeometry;
  if (geometry && !original.getAttribute("position"))
    original.setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), 3),
    );
  if (geometry && !original.getIndex()) original.setIndex([0, 1, 2]);
  const input = attribute(source);
  // A reduced draw count must survive without truncating the underlying typed array.
  input.set(Array.from({ length: input.array.length }, (_, i) => i + 3));
  input.name = "limited";
  Object.assign(input, { count: 2 });
  const held = input.array;
  const result = invoke() as Obj;
  const output = attribute(result);
  const array = output.array;
  const values = [
    Number(result === target),
    Number(result === source),
    Number(Object.getPrototypeOf(result) === Object.getPrototypeOf(target)),
    Number(input === output),
    Number(attribute(source) === input),
    Number(attribute(result) === output),
    Number(input.array === held),
    Number(held === array),
    Number(held.buffer === array.buffer),
    Number(array.constructor === held.constructor),
    Number(output.name === "limited"),
    input.count,
    output.count,
    Number(output.itemSize === undefined),
    output.itemSize === undefined ? 0 : output.itemSize,
    Number(output.normalized),
    held.length,
    ...held,
    array.length,
    ...array,
  ];
  if (geometry) {
    if (target.type === "EdgesGeometry") {
      const parameters = result.parameters as Obj;
      values.push(
        Number(parameters !== source.parameters),
        Number(parameters.width ?? 0),
        Number(parameters.height ?? 0),
        Number(parameters.depth ?? 0),
        Number(parameters.thresholdAngle ?? 0),
        Object.keys(parameters).length,
      );
    }
    const copy = result as unknown as import("three").BufferGeometry;
    for (const key of ["position", "normal", "uv", "index"]) {
      const get = (g: typeof original) => (key === "index" ? g.getIndex() : g.getAttribute(key));
      const a = get(original);
      const b = get(copy);
      const data = b?.array;
      values.push(
        Number(!!a === !!b),
        Number(
          !a ||
            (!!b &&
              a !== b &&
              a.array.buffer !== data?.buffer &&
              a.itemSize === b.itemSize &&
              a.count === b.count &&
              a.array.length === data?.length &&
              Array.from(a.array).every((v, i) => Object.is(v, data[i]))),
        ),
      );
    }
  } else {
    values.push(Number(result.isFloat16BufferAttribute === true));
    if (target.isInstancedBufferAttribute || result.isInstancedBufferAttribute)
      values.push(...divisorState(source), ...divisorState(result));
  }
  array[0] = 77;
  held[held.length - 1] = 81;
  values.push(...attribute(source).array, ...attribute(result).array);
  return new ObservedEffect(values);
}

export function expandGeometry(ns: Ns, target: Obj, mode: string, invoke: () => unknown) {
  const { BufferGeometry, BufferAttribute } = ns as typeof import("three");
  const source = target as unknown as import("three").BufferGeometry;
  const vector = (start: number) =>
    new BufferAttribute(
      Float32Array.from({ length: 9 }, (_, i) => start + i),
      3,
    );
  const position = vector(-4);
  const color = new BufferAttribute(new Uint8Array([0, 255, 128, 64, 3, 9]), 2, true);
  source.setAttribute("position", position);
  source.setAttribute("color", color);
  source.setIndex(mode === "flat" ? null : [2, 0, 1, 1, 0, 2]);
  source.clearGroups();
  source.addGroup(0, 3, 2);
  source.addGroup(3, 3, 1);
  source.morphAttributes.position = [vector(3), vector(11)];
  source.morphAttributes.normal = [vector(-9)];
  source.morphTargetsRelative = mode === "relative";
  const original = source.index;
  if (original && mode === "relative") {
    const indices = original.array;
    const positions = position.array;
    const normal = source.morphAttributes.normal[0]?.array;
    // Cross the bridge before editing retained arrays, so a one-shot upload cannot hide stale data.
    source.setDrawRange(0, 6);
    indices[0] = 1;
    positions[3] = 29;
    if (!normal) throw Error("missing morph normal");
    normal[3] = -37;
  }
  const output = invoke() as import("three").BufferGeometry;
  const values = [
    Number(output === source),
    Number(output.constructor === BufferGeometry),
    Number(output.index === null),
    Number(source.index === original),
    ...(original?.array ?? []),
    Number(output.morphTargetsRelative),
    ...(
      output.groups as unknown as { start: number; count: number; materialIndex: number }[]
    ).flatMap((g) => [g.start, g.count, g.materialIndex ?? -1]),
  ];
  const attributes = (g: import("three").BufferGeometry) => [
    g.getAttribute("position"),
    g.getAttribute("color"),
    ...(g.morphAttributes.position ?? []),
    ...(g.morphAttributes.normal ?? []),
  ];
  const inputs = attributes(source);
  const outputs = attributes(output);
  values.push(
    output.morphAttributes.position?.length ?? 0,
    output.morphAttributes.normal?.length ?? 0,
  );
  for (const [i, attr] of outputs.entries()) {
    const input = inputs[i];
    values.push(
      Number(attr === input),
      Number(attr.array === input?.array),
      Number(attr.array instanceof Uint8Array),
      Number(attr.array instanceof Float32Array),
      Number(attr.normalized),
      attr.itemSize,
      attr.count,
      ...attr.array,
    );
  }
  for (const attr of inputs) values.push(...attr.array);
  return new ObservedEffect(values);
}

export function geometryTransform(ns: Ns, target: Obj, invoke: () => unknown) {
  const { Float32BufferAttribute } = ns as typeof import("three");
  const buffer = target as unknown as import("three").BufferGeometry;
  const attributes = [
    ["position", new Float32BufferAttribute(new Float32Array([1, 2, 3, 4, 1, 2, 1, 5, 4]), 3)],
    [
      "normal",
      new Float32BufferAttribute(new Float32Array([0.6, 0.8, 0, 0, 0.6, 0.8, 0.8, 0, 0.6]), 3),
    ],
    [
      "tangent",
      new Float32BufferAttribute(
        new Float32Array([0.8, -0.6, 0, 1, 0, 0.8, -0.6, -1, 0.6, 0, -0.8, 1]),
        4,
      ),
    ],
  ] as const;
  for (const [name, attribute] of attributes) buffer.setAttribute(name, attribute);
  buffer.computeBoundingBox();
  buffer.computeBoundingSphere();
  const box = buffer.boundingBox;
  const sphere = buffer.boundingSphere;
  const held = attributes.map(([name, attribute]) => ({
    name,
    attribute,
    array: attribute.array,
    version: attribute.version,
  }));
  const result = invoke();
  const immediate = held.flatMap(({ array }) => Array.from(array));
  return new ObservedEffect([
    Number(result === target),
    ...immediate,
    ...held.flatMap(({ name, attribute, version, array }) => [
      Number(buffer.getAttribute(name) === attribute),
      Number(array === attribute.array),
      attribute.version - version,
      ...Array.from(attribute.array),
    ]),
    Number(box === buffer.boundingBox),
    Number(sphere === buffer.boundingSphere),
    ...geometryEffect("computeBoundingBox", buffer).values,
    ...geometryEffect("computeBoundingSphere", buffer).values,
  ]);
}

export function geometryEffect(
  method: string,
  geometry: import("three").BufferGeometry,
  before?: unknown,
  version = 0,
): ObservedEffect {
  if (method === "computeBoundingBox") {
    const box = geometry.boundingBox;
    if (!box) throw Error("missing geometry boundingBox");
    const { min, max } = box;
    // Empty boxes use signed infinities. Preserve signs without accepting NaN.
    return new ObservedEffect(
      [min.x, min.y, min.z, max.x, max.y, max.z].flatMap((value) =>
        value === Number.POSITIVE_INFINITY
          ? [1, 0]
          : value === Number.NEGATIVE_INFINITY
            ? [-1, 0]
            : [0, value],
      ),
    );
  }
  if (method === "computeBoundingSphere") {
    const sphere = geometry.boundingSphere;
    if (!sphere) throw Error("missing geometry boundingSphere");
    const { center, radius } = sphere;
    return new ObservedEffect([center.x, center.y, center.z, radius]);
  }
  const normal = geometry.getAttribute("normal");
  if (!normal) return new ObservedEffect([Number(normal === undefined)]);
  return new ObservedEffect([
    Number(before === normal),
    (normal as import("three").BufferAttribute).version - version,
    normal.count,
    normal.itemSize,
    ...Array.from(normal.array),
  ]);
}

export function batchBounds(method: string, populated: boolean): ICase {
  return {
    id: `BatchedMesh.${method}()${populated ? " [transformed instances]" : ""}`,
    owner: "BatchedMesh",
    run: (ns, measure) => {
      const { BoxGeometry, Matrix4 } = ns as typeof import("three");
      const batch = populated
        ? (neu(ns, "BatchedMesh", 3, 24, 36) as unknown as import("three").BatchedMesh)
        : (receiver(ns, "BatchedMesh") as unknown as import("three").BatchedMesh);
      if (populated) {
        const box = batch.addGeometry(new BoxGeometry(2, 4, 6));
        const hidden = batch.addInstance(box);
        batch.setVisibleAt(hidden, false);
        const moved = batch.addInstance(box);
        batch.setMatrixAt(moved, new Matrix4().makeTranslation(6, 0, 0));
        const removed = batch.addInstance(box);
        batch.setMatrixAt(removed, new Matrix4().makeTranslation(99, 0, 0));
        batch.deleteInstance(removed);
      }
      const answer = measure(() =>
        batch[method as "computeBoundingBox" | "computeBoundingSphere"](),
      );
      if (answer !== undefined) return answer;
      if (method === "computeBoundingBox") {
        const box = batch.boundingBox;
        if (!box) throw Error("missing boundingBox");
        const { min, max } = box;
        const values = [min.x, min.y, min.z, max.x, max.y, max.z];
        return new ObservedEffect(
          populated
            ? values
            : values.map((v, i) =>
                Number(v === (i < 3 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY)),
              ),
        );
      }
      const sphere = batch.boundingSphere;
      if (!sphere) throw Error("missing boundingSphere");
      const { center, radius } = sphere;
      return new ObservedEffect([center.x, center.y, center.z, radius]);
    },
  };
}

export function retainedMaterialCase(owner: "Mesh" | "InstancedMesh" | "SkinnedMesh"): ICase {
  const instanced = owner === "InstancedMesh";
  return {
    id: `new ${owner}(BufferGeometry, Material[]${instanced ? ", 1" : ""}) [retained groups]`,
    run(ns, measure) {
      const {
        BufferGeometry,
        BufferAttribute,
        MeshBasicMaterial,
        Raycaster,
        Vector3,
        Bone,
        Skeleton,
      } = ns as typeof import("three");
      const geometry = new BufferGeometry();
      geometry.setAttribute(
        "position",
        new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]), 3),
      );
      geometry.addGroup(0, 3, 0);
      if (owner === "SkinnedMesh") {
        geometry.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(12), 4));
        const weights = new Float32Array(12);
        for (let i = 0; i < 3; i++) weights[4 * i] = 1;
        geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
      }
      const first = new MeshBasicMaterial();
      const second = new MeshBasicMaterial();
      second.side = 1; // BackSide
      const input = [first, second];
      const args = [geometry, input, ...(instanced ? [1] : [])];
      const mesh = measure(() => neu(ns, owner, ...args)) as Obj;
      const slots = mesh.material;
      const values = [
        Number(mesh instanceof (ns[owner] as Ctor)),
        Number(mesh.geometry === geometry),
        Number(mesh.material === slots),
        Number(slots === input),
        Number(Array.isArray(slots)),
        Array.isArray(slots) ? slots.length : -1,
        Number(Array.isArray(slots) && slots[0] === first),
        Number(Array.isArray(slots) && slots[1] === second),
        ...(instanced ? [mesh.count as number] : []),
      ];
      if (owner === "SkinnedMesh") {
        const skinned = mesh as unknown as import("three").SkinnedMesh;
        skinned.bind(
          new (Skeleton as new (bones: import("three").Bone[]) => import("three").Skeleton)([
            new Bone(),
          ]),
        );
      }
      const above = new Raycaster(new Vector3(0, 0, 2), new Vector3(0, 0, -1));
      const below = new Raycaster(new Vector3(0, 0, -3), new Vector3(0, 0, 1));
      const object = mesh as unknown as import("three").Mesh;
      const observe = () => {
        // Keep the input live without a mesh.material getter to trigger synchronization.
        for (const ray of [above, below]) {
          const hits = ray.intersectObject(object, false);
          values.push(hits.length);
          for (const hit of hits) {
            values.push(
              Number(hit.object === object),
              hit.distance,
              hit.faceIndex ?? -1,
              hit.face?.materialIndex ?? -1,
              hit.instanceId ?? -1,
            );
          }
        }
        values.push(
          Number(mesh.material === input),
          Number(Array.isArray(slots) && slots[0] === input[0] && slots[1] === second),
        );
      };
      observe();
      input[0] = second;
      observe();
      input[0] = first;
      observe();
      geometry.clearGroups();
      geometry.addGroup(0, 3, 9);
      try {
        above.intersectObject(object, false);
        values.push(0);
      } catch (error) {
        values.push(error instanceof TypeError ? 1 : -1);
      }
      return new ObservedEffect(values);
    },
  };
}

export function retainedGeometryCases(owner: "Mesh" | "Raycaster"): ICase[] {
  const shapes =
    owner === "Mesh"
      ? ["morph push before construction", "morph replacement"]
      : ["morph replacement", "indexed groups", "nonindexed groups"];
  return shapes.map((shape) => ({
    owner,
    id: `${owner === "Mesh" ? "Mesh.getVertexPosition(0, Vector3)" : "Raycaster.intersectObject(Mesh, false)"} [retained ${shape}]`,
    run(ns, measure) {
      const { BufferGeometry, BufferAttribute, MeshBasicMaterial, Raycaster, Vector3 } =
        ns as typeof import("three");
      const geometry = new BufferGeometry();
      const triangle = (z: number) => [-1, -1, z, 1, -1, z, 0, 1, z];
      const attribute = (...depths: number[]) =>
        new BufferAttribute(new Float32Array(depths.flatMap(triangle)), 3);
      const grouped = shape.endsWith("groups");
      geometry.setAttribute("position", grouped ? attribute(1, 0) : attribute(0));
      const morphs = [attribute(0.5)];
      if (grouped) {
        if (shape === "indexed groups") geometry.setIndex([0, 1, 2, 3, 4, 5]);
        geometry.addGroup(0, 3, 0);
        geometry.addGroup(3, 3, 1);
      } else {
        geometry.morphAttributes.position = morphs;
        if (shape === "morph push before construction") morphs.push(attribute(2));
      }
      // No geometry getter between editing the caller's list and the constructor.
      const mesh = neu(
        ns,
        "Mesh",
        geometry,
        grouped ? [new MeshBasicMaterial(), new MeshBasicMaterial()] : new MeshBasicMaterial(),
      ) as unknown as import("three").Mesh;
      const values: number[] = [];
      if (grouped) {
        const [first, second] = geometry.groups;
        if (!first || !second) throw Error("Missing draw groups");
        first.materialIndex = 1;
        second.materialIndex = 0;
      } else {
        const weights = mesh.morphTargetInfluences;
        values.push(weights?.length ?? -1, ...(weights ?? []));
        if (shape === "morph push before construction") mesh.morphTargetInfluences = [0.25, 0.5];
        else {
          mesh.morphTargetInfluences = [1];
          morphs[0] = attribute(2);
        }
      }
      if (owner === "Mesh") {
        const out = new Vector3(7, 8, 9);
        const result = measure(
          () => mesh.getVertexPosition(0, out),
          mesh as unknown as Obj,
          "type",
        );
        return new ObservedEffect([...values, Number(result === out), out.x, out.y, out.z]);
      }
      // The origin projects strictly inside both front-facing triangles.
      const ray = new Raycaster(new Vector3(0, 0, 4), new Vector3(0, 0, -1));
      const hits = measure(
        () => ray.intersectObject(mesh, false),
        ray as unknown as Obj,
        "near",
      ) as import("three").Intersection[];
      values.push(hits.length);
      for (const hit of hits) {
        values.push(
          Number(hit.object === mesh),
          hit.distance,
          hit.point.x,
          hit.point.y,
          hit.point.z,
          hit.faceIndex ?? -1,
          hit.face?.materialIndex ?? -1,
          hit.face?.a ?? -1,
          hit.face?.b ?? -1,
          hit.face?.c ?? -1,
        );
      }
      return new ObservedEffect(values);
    },
  }));
}

// A nearer grandchild is visited after its parent. Correct hits must be distance-sorted
// and point back to the original objects, including a renderable root when it is hit.
export function rayHits(
  ns: Ns,
  target: Obj,
  args: unknown[],
  label: string,
  invoke: () => unknown,
) {
  const { Vector3, Vector2, Mesh, BoxGeometry, MeshBasicMaterial } = ns as typeof import("three");
  const ray = target as unknown as import("three").Raycaster;
  const root = (Array.isArray(args[0]) ? args[0][0] : args[0]) as import("three").Object3D;
  const supplied = args[2] as import("three").Intersection[] | undefined;
  const sentinel = supplied?.[0];
  const pointBefore = sentinel?.point;
  const objectBefore = sentinel?.object;
  const second = Array.isArray(args[0])
    ? (args[0][1] as import("three").Object3D | undefined)
    : undefined;
  if (second) {
    second.position.z = 4;
    second.updateMatrixWorld(true);
  }
  // Existing bare calls retain their original inputs. The new target overload also exercises
  // valid sprite camera and single-bone skinning setups.
  if (supplied && (label.startsWith("Sprite,") || label.startsWith("[Sprite],"))) {
    const { PerspectiveCamera } = ns as typeof import("three");
    ray.camera = new PerspectiveCamera();
    ray.camera.position.z = 7;
    ray.camera.updateMatrixWorld(true);
  }
  if (supplied && (label.startsWith("SkinnedMesh,") || label.startsWith("[SkinnedMesh],"))) {
    const { Bone, Skeleton, BufferAttribute } = ns as typeof import("three");
    const mesh = root as import("three").SkinnedMesh;
    const position = mesh.geometry.getAttribute("position");
    if (!position) throw Error("missing skin positions");
    const count = position.count;
    const weights = new Float32Array(count * 4);
    for (let i = 0; i < count; ++i) weights[i * 4] = 1;
    mesh.geometry.setAttribute("skinWeight", new BufferAttribute(weights, 4));
    mesh.geometry.setAttribute("skinIndex", new BufferAttribute(new Uint16Array(count * 4), 4));
    const bone = new Bone();
    mesh.add(bone);
    const Skin = Skeleton as new (bones: import("three").Bone[]) => import("three").Skeleton;
    mesh.bind(new Skin([bone]));
  }
  const far = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  const near = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  far.position.z = -2;
  near.position.z = 4;
  far.add(near);
  root.add(far);
  root.updateMatrixWorld(true);
  // Off the diagonal so a box face has just one front-facing triangle hit.
  ray.set(new Vector3(0.125, 0.25 + root.position.y, 7), new Vector3(0, 0, -1));
  const result = invoke();
  if (!Array.isArray(result)) return result;
  const hits = result as (import("three").Intersection & {
    index?: number;
    distanceToRay?: number;
  })[];
  const values = [root.position.y, hits.length];
  if (supplied) values.push(Number(result === supplied), supplied.length);
  if (sentinel)
    values.push(
      hits.indexOf(sentinel),
      Number(sentinel.point === pointBefore),
      Number(sentinel.object === objectBefore),
    );
  if (second)
    values.push(
      Number(hits.some((hit) => hit.object === second)),
      Number(
        Array.isArray(args[0]) &&
          args[0].length === 2 &&
          args[0][0] === root &&
          args[0][1] === second,
      ),
    );
  const vector = (v: import("three").Vector3) => [Number(v instanceof Vector3), v.x, v.y, v.z];
  for (const hit of hits) {
    const { object, point, face, barycoord, normal, uv } = hit;
    values.push(
      object === root
        ? 1
        : object === far
          ? 2
          : object === near
            ? 3
            : second && object === second
              ? 4
              : sentinel && object === objectBefore
                ? 5
                : Number.NaN,
      hit.distance,
      ...vector(point),
      Number(hit.index !== undefined),
      hit.index ?? -1,
      Number(hit.instanceId !== undefined),
      hit.instanceId ?? -1,
      Number(hit.distanceToRay !== undefined),
      hit.distanceToRay ?? -1,
      Number(hit.faceIndex === undefined),
      hit.faceIndex === null ? -2 : (hit.faceIndex ?? -1),
      face === null ? -2 : face === undefined ? -1 : 1,
      barycoord === null ? -2 : barycoord === undefined ? -1 : 1,
      Number(normal !== undefined),
      Number(uv !== undefined),
    );
    if (face) values.push(face.a, face.b, face.c, face.materialIndex, ...vector(face.normal));
    if (barycoord) values.push(...vector(barycoord));
    if (normal) values.push(...vector(normal));
    if (uv) values.push(Number(uv instanceof Vector2), uv.x, uv.y);
  }
  if (
    args[1] !== false &&
    (!hits.some((h) => h.object === near) || !hits.some((h) => h.object === far))
  )
    values.push(Number.NaN);
  return new ObservedEffect(values);
}

export function objectBoundsEffect(
  ns: Ns,
  target: Obj,
  args: unknown[],
  label: string,
  invoke: () => unknown,
) {
  const three = ns as typeof import("three");
  const { Mesh, BufferGeometry, Float32BufferAttribute, MeshBasicMaterial } = three;
  const root = args[0] as import("three").Object3D;
  const box = target as unknown as import("three").Box3;
  const { min, max } = box;
  min.set(-40, -3, -2);
  max.set(-35, 1, 1);
  root.position.set(5, 2, 3);
  root.rotation.z = 0.4;
  const triangle = () =>
    new BufferGeometry().setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array([0, 0, 0, 3, 0, 1, 0, 2, -1]), 3),
    );
  const child = new Mesh(triangle(), new MeshBasicMaterial());
  child.position.set(-12, 4, 2);
  root.add(child);
  // Precise Mesh queries include morphs. Lines and Points use raw positions.
  // The conservative path instead includes the entire morph envelope.
  const shaped = /^(Mesh|Points|Line|LineSegments)(,|$)/u.test(label);
  const model = root as import("three").Mesh;
  if (shaped) {
    model.geometry = triangle();
    model.geometry.morphAttributes.position = [
      new Float32BufferAttribute(new Float32Array([8, 0, 3, 11, 0, 4, 8, 2, 2]), 3),
    ];
    model.morphTargetInfluences = [0.5];
  }
  const answer = invoke();
  return new ObservedEffect([
    Number(answer === box),
    Number(box.min === min),
    Number(box.max === max),
    box.min.x,
    box.min.y,
    box.min.z,
    box.max.x,
    box.max.y,
    box.max.z,
    Number(child.geometry.boundingBox === null),
    Number(shaped && model.geometry.boundingBox === null),
    ...root.matrixWorld.elements,
    ...child.matrixWorld.elements,
  ]);
}

export function batchPicks(): ICase {
  return {
    owner: "Raycaster",
    id: "Raycaster.intersectObject(BatchedMesh) [packed instances]",
    run(ns, measure) {
      const { BoxGeometry, Matrix4, Vector3, Raycaster } = ns as typeof import("three");
      const batch = neu(ns, "BatchedMesh", 3, 48, 72) as unknown as import("three").BatchedMesh;
      const spare = batch.addGeometry(new BoxGeometry());
      const live = batch.addGeometry(new BoxGeometry());
      batch.deleteInstance(batch.addInstance(spare));
      const hidden = batch.addInstance(live);
      batch.setVisibleAt(hidden, false);
      const id = batch.addInstance(live);
      batch.setMatrixAt(id, new Matrix4().makeTranslation(4, 0, 0));
      batch.position.x = 3;
      batch.updateMatrixWorld(true);
      const ray = new Raycaster(new Vector3(7.1, 0.2, 5), new Vector3(0, 0, -1));
      const hits = measure(
        () => ray.intersectObject(batch, false),
        ray as unknown as Obj,
        "near",
      ) as import("three").Intersection[];
      const hit = hits[0];
      if (!hit?.face || hit.faceIndex == null) throw Error("missing translated batch hit");
      const before = [
        hits.length,
        hit.distance,
        hit.faceIndex,
        hit.face.a,
        Number(hit.object === batch),
        Number(hit.batchId === id),
        Number("instanceId" in hit),
      ];
      batch.deleteGeometry(spare).optimize();
      const compact = ray.intersectObject(batch, false)[0];
      if (!compact?.face || compact.faceIndex == null) throw Error("missing compacted batch hit");
      ray.set(new Vector3(3.1, 0.2, 5), new Vector3(0, 0, -1));
      return new ObservedEffect([
        ...before,
        compact.faceIndex,
        compact.face.a,
        Number(compact.batchId === id),
        ray.intersectObject(batch, false).length,
      ]);
    },
  };
}

export function batchViews(): ICase {
  return {
    owner: "BatchedMesh",
    id: "BatchedMesh.optimize() [retained packed arrays]",
    run(ns, measure) {
      const { BoxGeometry } = ns as typeof import("three");
      const batch = neu(ns, "BatchedMesh", 2, 48, 72) as unknown as import("three").BatchedMesh;
      const g = batch.geometry;
      const empty = Number(g.getAttribute("position") == null && g.getIndex() == null);
      const first = batch.addGeometry(new BoxGeometry());
      const p = g.getAttribute("position") as import("three").BufferAttribute;
      const i = g.getIndex();
      if (!p || !i) throw Error("missing combined batch attributes");
      const xyz = p.array;
      const index = i.array;
      const box = new BoxGeometry();
      box.translate(10, 0, 0);
      const second = batch.addGeometry(box);
      if (xyz[72] === undefined || index[36] === undefined) throw Error("missing packed write");
      const written = [xyz[72], index[36]];
      batch.addInstance(second);
      batch.deleteGeometry(first);
      xyz[72] = 13;
      p.needsUpdate = true;
      const result = measure(() => batch.optimize(), batch as unknown as Obj, "type");
      if (xyz[0] === undefined || index[0] === undefined) throw Error("missing compacted range");
      const moved = [xyz[0], index[0]];
      batch.computeBoundingBox();
      if (!batch.boundingBox) throw Error("missing packed bounds");
      return new ObservedEffect([
        empty,
        first,
        second,
        ...written,
        ...moved,
        Number(result === batch),
        Number(batch.geometry === g),
        Number(p === g.getAttribute("position")),
        Number(i === g.getIndex()),
        Number(xyz === p.array),
        Number(index === i.array),
        p.version,
        i.version,
        p.getX(0),
        i.getX(0),
        batch.boundingBox.min.x,
        batch.boundingBox.max.x,
      ]);
    },
  };
}

export function batchCompaction(): ICase {
  return {
    owner: "BatchedMesh",
    id: "BatchedMesh.optimize() [deleted reservations]",
    run(ns, measure) {
      const { BoxGeometry, Matrix4 } = ns as typeof import("three");
      const batch = neu(ns, "BatchedMesh", 2, 54, 80) as unknown as import("three").BatchedMesh;
      const early = batch.addInstance(1);
      const box = new BoxGeometry(2, 4, 6);
      const removed = batch.addGeometry(box, 30, 44);
      const kept = batch.addGeometry(box);
      const late = batch.addInstance(removed);
      batch.setMatrixAt(early, new Matrix4().makeTranslation(6, 0, 0));
      const deleted = batch.deleteGeometry(removed);
      const count = batch.instanceCount;
      const reserve = () => {
        try {
          return batch.addGeometry(box, 30, 44);
        } catch (error) {
          if (!String(error).includes("Reserved space request exceeds the maximum buffer size"))
            throw error;
          return -1;
        }
      };
      const before = reserve();
      const result = measure(() => batch.optimize(), batch as unknown as Obj, "type");
      const packed = reserve();
      const reused = packed === -1 ? -1 : batch.addInstance(packed);
      batch.computeBoundingBox();
      const bounds = batch.boundingBox;
      if (!bounds) throw Error("missing packed bounds");
      return new ObservedEffect([
        early,
        late,
        removed,
        kept,
        Number(deleted === batch),
        count,
        before,
        Number(result === batch),
        packed,
        reused,
        batch.instanceCount,
        batch.getGeometryIdAt(early),
        Number(batch.getVisibleAt(early)),
        bounds.min.x,
        bounds.max.x,
        bounds.min.y,
        bounds.max.y,
      ]);
    },
  };
}

export function batchQueries(): ICase[] {
  return ["world box", "frustum near", "frustum far", "matrix precision"].map((query) => ({
    id:
      query === "world box"
        ? "Box3.setFromObject(BatchedMesh)"
        : query === "matrix precision"
          ? "BatchedMesh.computeBoundingBox() [matrix precision]"
          : `BatchedMesh.intersectsFrustum(Frustum) [${query}]`,
    owner: "BatchedMesh",
    run: (ns, measure) => {
      const { BoxGeometry, Box3, Matrix4, Frustum } = ns as typeof import("three");
      const batch = neu(ns, "BatchedMesh", 1, 24, 36) as unknown as import("three").BatchedMesh;
      const geometry = new BoxGeometry(4, 4, 4);
      const precision = query === "matrix precision";
      if (precision) geometry.translate(-16777216, 0, 0);
      const id = batch.addInstance(batch.addGeometry(geometry));
      batch.setMatrixAt(id, new Matrix4().makeTranslation(precision ? 16777217 : 6, 0, 0));
      batch.position.x = query === "frustum near" ? -6 : 10;
      batch.updateMatrixWorld();
      if (precision) {
        const answer = measure(() => batch.computeBoundingBox(), batch as unknown as Obj, "type");
        if (answer !== undefined) return answer;
        const box = batch.boundingBox;
        if (!box) throw Error("missing boundingBox");
        return new ObservedEffect([box.min.x, box.max.x]);
      }
      if (query === "world box") {
        const box = new Box3();
        const answer = measure(() => box.setFromObject(batch));
        return new ObservedEffect([
          Number(answer === box),
          box.min.x,
          box.min.y,
          box.min.z,
          box.max.x,
          box.max.y,
          box.max.z,
        ]);
      }
      const frustum = new Frustum().setFromProjectionMatrix(new Matrix4());
      return measure(() => batch.intersectsFrustum(frustum));
    },
  }));
}

// Read the retained lanes before another getter can refresh a stale matrix view.
export function objectMatrixEffect(
  ns: Ns,
  target: Obj,
  field: "matrix" | "matrixWorld",
  measure: Measure,
) {
  const { Object3D, Matrix4 } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const held = measure(() => node[field], target) as typeof node.matrix;
  const lanes = held.elements;
  const parent = new Object3D();
  const child = new Object3D();
  const values = [
    Number(held instanceof Matrix4),
    Number("isMatrix4" in held && held.isMatrix4 === true),
    Number(held === node.matrix),
    Number(held === node.matrixWorld),
    Number(held !== parent[field]),
    Number(lanes !== parent[field].elements),
    ...lanes,
  ];
  const snapshot = () => {
    values.push(
      ...lanes,
      Number(held === node[field]),
      Number(lanes === held.elements),
      ...node.matrix.elements,
      ...node.matrixWorld.elements,
      ...child.matrixWorld.elements,
    );
  };
  parent.add(node);
  node.add(child);
  parent.position.set(-3, 4, 7);
  parent.rotation.set(0.25, -0.35, 0.5);
  node.position.set(5, 2, -1);
  node.scale.set(2, 3, 4);
  node.rotation.set(-0.25, 0.5, 0.75);
  child.position.set(1, -2, 3);
  parent.updateMatrixWorld(true);
  snapshot();
  parent.position.z = 12;
  node.position.x = -7;
  parent.updateMatrixWorld(true);
  snapshot();
  // Manual matrices must also drive the descendant's world transform.
  if (field === "matrix") node.matrixAutoUpdate = false;
  else node.matrixWorldAutoUpdate = false;
  values.push(Number(held.makeTranslation(11, -13, 17) === held));
  lanes[12] = 19;
  node[field].elements[13] = -23;
  parent.updateMatrixWorld(true);
  snapshot();
  return new ObservedEffect(values);
}

// Trace only the inherited field read. Edits through both references, composition and
// cloning then distinguish the live Vector3 from a snapshot with the same initial values.
export function objectVectorEffect(
  ns: Ns,
  className: string,
  target: Obj,
  field: "position" | "scale" | "up",
  measure: Measure,
) {
  const { Vector3 } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const held = measure(() => node[field], target) as typeof node.position;
  const peer = receiver(ns, className) as unknown as typeof node;
  const lanes = (v: typeof held) => [v.x, v.y, v.z];
  const values = [
    Number(held instanceof Vector3),
    Number(held.isVector3 === true),
    Number(held === node[field]),
    Number(held !== peer[field]),
    Number(held === node.position),
    Number(held === node.scale),
    Number(held === node.up),
    ...lanes(held),
  ];
  node.updateMatrixWorld(true);
  const set = field === "up" ? held.set(0, 0, -1) : held.set(2, 3, -5);
  values.push(Number(set === held), ...lanes(node[field]));
  node[field].z = field === "up" ? 1 : 7;
  values.push(...lanes(held), ...lanes(peer[field]));
  if (field === "up") node.lookAt(4, -3, 2);
  node.updateMatrix();
  values.push(Number(node.matrixWorldNeedsUpdate), ...node.matrix.elements);
  node.updateMatrixWorld(true);
  values.push(Number(node.matrixWorldNeedsUpdate), ...node.matrixWorld.elements);
  const detached = held.clone();
  const clone = node.clone();
  const copied = clone[field];
  values.push(
    Number(detached instanceof Vector3 && detached !== held),
    Number(clone !== node && copied !== held && copied !== detached),
    Number(copied === clone[field]),
    ...lanes(detached),
    ...lanes(copied),
  );
  detached.x = 13;
  copied.y = -11;
  held.z = 17;
  return new ObservedEffect([
    ...values,
    Number(held === node[field]),
    ...lanes(node[field]),
    ...lanes(clone[field]),
    ...lanes(detached),
    ...lanes(peer[field]),
  ]);
}

// These receivers inherit Object3D.copy. Mesh, lights, cameras and other overrides also
// copy class-specific state and need their own observers.
export function objectCopyEffect(ns: Ns, target: Obj, args: unknown[], invoke: () => unknown) {
  const { Object3D, Vector3 } = ns as typeof import("three");
  const node = target as unknown as import("three").Object3D;
  const source = args[0] as import("three").Object3D;
  const parent = new Object3D();
  const existing = new Object3D();
  const branch = new Object3D();
  const leaf = new Object3D();
  parent.add(node);
  node.add(existing);
  source.add(branch);
  branch.add(leaf);
  existing.position.x = 13;
  branch.position.x = -7;
  leaf.position.y = 9;
  source.name = "copy source";
  source.up.set(1, 0, 0);
  source.position.set(3, -5, 7);
  source.rotation.order = "ZYX";
  source.quaternion.set(0.2, 0.4, 0.4, 0.8);
  source.scale.set(2, 3, 4);
  source.pivot = new Vector3(8, 6, 4);
  source.matrixAutoUpdate = false;
  source.matrixWorldAutoUpdate = false;
  source.matrix.makeTranslation(12, 14, 16);
  source.matrixWorld.makeTranslation(-2, -4, -6);
  source.matrixWorldNeedsUpdate = true;
  source.layers.mask = 5;
  source.visible = false;
  source.castShadow = true;
  source.receiveShadow = true;
  source.frustumCulled = false;
  source.renderOrder = 41;
  source.static = true;
  const members = [
    "up",
    "position",
    "rotation",
    "quaternion",
    "scale",
    "matrix",
    "matrixWorld",
    "layers",
  ] as const;
  const held = members.map((key) => node[key]);
  const id = node.id;
  const added: import("three").Object3D[] = [];
  const onAdded = (event: unknown) =>
    added.push((event as { child: import("three").Object3D }).child);
  node.addEventListener("childadded", onAdded);
  let result: unknown;
  try {
    result = invoke();
  } finally {
    node.removeEventListener("childadded", onAdded);
  }
  const copy = node.children[1];
  const grandchild = copy?.children[0];
  const values = [
    Number(result === node),
    Number(node.id === id && node.id !== source.id),
    Number(node.parent === parent),
    Number(parent.children[0] === node),
    ...members.map((key, i) => Number(node[key] === held[i] && node[key] !== source[key])),
    Number(node.pivot !== source.pivot),
    node.children.length,
    Number(node.children[0] === existing),
    Number(existing.parent === node),
    existing.position.x,
    added.length,
    Number(added[0] === copy),
    Number(copy !== branch),
    Number(copy?.parent === node),
    copy?.position.x ?? 0,
    copy?.children.length ?? 0,
    Number(grandchild !== leaf),
    Number(grandchild !== undefined && grandchild.parent === copy),
    grandchild?.position.y ?? 0,
    source.children.length,
    Number(source.children[0] === branch && branch.parent === source),
    Number(branch.children[0] === leaf && leaf.parent === branch),
  ];
  for (const item of [node, source]) {
    values.push(
      Number(item.name === "copy source"),
      item.up.x,
      item.up.y,
      item.up.z,
      item.position.x,
      item.position.y,
      item.position.z,
      Number(item.rotation.order === "ZYX"),
      item.rotation.x,
      item.rotation.y,
      item.rotation.z,
      item.quaternion.x,
      item.quaternion.y,
      item.quaternion.z,
      item.quaternion.w,
      item.scale.x,
      item.scale.y,
      item.scale.z,
      item.pivot?.x ?? 0,
      item.pivot?.y ?? 0,
      item.pivot?.z ?? 0,
      ...Array.from(item.matrix.elements),
      ...Array.from(item.matrixWorld.elements),
      Number(item.matrixAutoUpdate),
      Number(item.matrixWorldAutoUpdate),
      Number(item.matrixWorldNeedsUpdate),
      item.layers.mask,
      Number(item.visible),
      Number(item.castShadow),
      Number(item.receiveShadow),
      Number(item.frustumCulled),
      item.renderOrder,
      Number(item.static),
    );
  }
  node.position.x = -19;
  if (node.pivot) node.pivot.y = -21;
  if (copy) copy.position.x = 23;
  if (grandchild) grandchild.position.y = -29;
  return new ObservedEffect([
    ...values,
    source.position.x,
    source.pivot?.y ?? 0,
    branch.position.x,
    leaf.position.y,
  ]);
}

export function materialCopyEffect(
  ns: Ns,
  sample: Obj,
  target: Obj,
  source: Obj,
  invoke: () => unknown,
) {
  type Surface = import("three").Material & {
    alphaTest: number;
    readonly id: number;
    color?: import("three").Color;
    map?: import("three").Texture | null;
  };
  const input = source as unknown as Surface;
  const receiver = target as unknown as Surface;
  const held = receiver.color;
  const switches = [
    "clearcoat",
    "sheen",
    "transmission",
    "iridescence",
    "anisotropy",
    "dispersion",
    "diffuseRoughness",
    "retroreflectivity",
  ];
  if (String(input.type).startsWith("MeshPhysical")) {
    for (const key of switches) source[key] = 0.25;
  }
  if (source !== target && String(receiver.type).startsWith("MeshPhysical"))
    target.clearcoat = 0.75;
  input.name = "copied material";
  input.opacity = 0.375;
  input.transparent = !sample.transparent;
  input.visible = false;
  input.vertexColors = true;
  input.depthWrite = false;
  if (sample.color) input.color?.setRGB(0.125, 0.25, 0.5);
  const texture =
    sample.map === undefined ? undefined : new (ns as typeof import("three")).Texture();
  if (texture) input.map = texture;
  // Source and destination have separate update histories before copy.
  input.needsUpdate = true;
  input.needsUpdate = true;
  if (source !== target) receiver.needsUpdate = true;
  const { id, uuid, type } = receiver;
  const { id: sourceId, uuid: sourceUuid, version: sourceVersion } = input;
  const result = invoke() as Surface;
  const values = [
    Number(result === receiver),
    Number(result === input),
    Number(Object.getPrototypeOf(result) === Object.getPrototypeOf(receiver)),
    Number(result.type === type),
    Number(Number.isInteger(result.id)),
    Number(typeof result.uuid === "string" && result.uuid.length > 0),
    Number(result.id === id),
    Number(result.uuid === uuid),
    Number(result.id === sourceId),
    Number(result.uuid === sourceUuid),
    Number(input.id === sourceId),
    Number(input.uuid === sourceUuid),
    Number(input.name === "copied material"),
    input.opacity,
    result.version,
    Number(result.name === "copied material"),
    result.opacity,
    Number(result.transparent),
    Number(result.visible),
    Number(result.vertexColors),
    Number(result.depthWrite),
  ];
  result.needsUpdate = true;
  values.push(sourceVersion, result.version, input.version - sourceVersion);
  if (String(type).startsWith("MeshPhysical")) {
    const physical = result as unknown as Obj;
    for (const key of switches) {
      values.push(Number(physical[key] === 0.25), Number(physical[key] === 0.75));
      physical[key] = 0.5;
      values.push(result.version);
      physical[key] = 0;
      values.push(result.version);
    }
  }
  for (const threshold of [0.25, 0.5, 0]) {
    result.alphaTest = threshold;
    values.push(result.alphaTest, result.version);
  }
  if (sample.color) {
    const color = result.color;
    if (!color || !input.color) throw Error("missing material color");
    values.push(Number(color === held), Number(color === input.color), color.r, color.g, color.b);
    color.r = 0.875;
    values.push(result.color?.r ?? -1, input.color.r);
  }
  if (texture) {
    values.push(Number(result.map === texture), Number(input.map === texture));
    result.map = null;
    values.push(Number(result.map === null), Number(input.map === texture));
  }
  return new ObservedEffect(values);
}

export function renderableCopyEffect(
  ns: Ns,
  name: string,
  target: Obj,
  label: string,
  args: unknown[],
  invoke: () => unknown,
) {
  const source = args[0] as Obj;
  const sprite = name === "Sprite";
  const counted = sprite || name === "Mesh" || name === "QuadMesh";
  const heldGeometry = target.geometry;
  const heldCamera = target.camera;
  const center = target.center as import("three").Vector2 | undefined;
  if (sprite) center?.set(0.1, 0.9);
  if (counted) target.count = 6;
  if (/^(Mesh|InstancedMesh|SkinnedMesh|Sprite)(,|$)/u.test(label)) source.count = 3;
  if (/^Sprite(,|$)/u.test(label)) {
    // Sprites normally share a geometry, which hides an accidental geometry assignment.
    source.geometry = neu(ns, "BoxGeometry");
    (source.center as import("three").Vector2).set(0.25, 0.75);
  }
  if (!sprite) {
    target.morphTargetInfluences = [0.875];
    target.morphTargetDictionary = { stale: 0 };
    if (/^(Mesh|SkinnedMesh|Line|LineSegments|Points)(,|$)/u.test(label)) {
      source.morphTargetInfluences = [0.25, 0.5];
      source.morphTargetDictionary = { left: 0, right: 1 };
    }
  }
  // Keep the omitted Mesh overload single-material and exercise a material array on the explicit call.
  if (label === "Mesh, true") source.material = [source.material, neu(ns, "MeshBasicMaterial")];
  const geometry = source.geometry;
  const material = source.material;
  const count = source.count;
  const oldWeights = target.morphTargetInfluences as number[] | undefined;
  const oldNames = target.morphTargetDictionary as Record<string, number> | undefined;
  const heldMaterial = target.material;
  const during: number[] = [];
  const observe = () => {
    during.push(Number(heldGeometry === target.geometry), Number(heldMaterial === target.material));
  };
  const node = target as unknown as import("three").Object3D;
  node.addEventListener("childadded", observe);
  const base = objectCopyEffect(ns, target, args, invoke);
  node.removeEventListener("childadded", observe);
  if (oldWeights) oldWeights[0] = -7;
  if (oldNames) oldNames.left = 9;
  const copied = target.material;
  const values = [
    ...base.values,
    ...during,
    Number(target.geometry === heldGeometry),
    Number(target.geometry === geometry),
    Number(target.geometry === undefined),
    Number(source.geometry === geometry),
    Number(copied === material),
    Number(copied === undefined),
  ];
  if (Array.isArray(material)) {
    const slots = Array.isArray(copied) ? copied : [];
    values.push(slots.length, Number(slots[0] === material[0]), Number(slots[1] === material[1]));
    slots.reverse();
    values.push(
      Number((source.material as unknown[])[0] === slots[0]),
      Number(target.material === slots),
      Number((target.material as unknown[])?.[0] === slots[0]),
    );
    slots.length = 0;
    const cloned = neu(ns, "Mesh");
    (cloned.copy as Fn).call(cloned, target, false);
    values.push(
      Number(Array.isArray(cloned.material)),
      (cloned.material as unknown[])?.length ?? -1,
    );
  } else values.push(Number(source.material === material));
  if (counted)
    values.push(
      Number(target.count === count),
      Number(source.count === count),
      Number(count === undefined),
    );
  if (name === "QuadMesh") values.push(Number(target.camera === heldCamera && !!heldCamera));
  if (sprite) {
    const current = target.center as import("three").Vector2;
    const from = source.center as import("three").Vector2 | undefined;
    values.push(Number(current === center), Number(current !== from), current.x, current.y);
    current.x = 0.875;
    values.push(from?.x ?? -1);
  } else {
    const mesh = target as unknown as import("three").Mesh;
    const from = source as unknown as Partial<import("three").Mesh>;
    const weights = mesh.morphTargetInfluences;
    const names = mesh.morphTargetDictionary;
    values.push(
      Number(weights === undefined),
      Number(names === undefined),
      Number(weights === from.morphTargetInfluences),
      Number(names === from.morphTargetDictionary),
      weights?.length ?? -1,
      ...(weights ?? []),
      Object.keys(names ?? {}).length,
      names?.left ?? -1,
      names?.right ?? -1,
    );
    if (weights?.length) weights[0] = 0.625;
    if (names) names.left = 1;
    values.push(
      mesh.morphTargetInfluences?.[0] ?? -1,
      mesh.morphTargetDictionary?.left ?? -1,
      from.morphTargetInfluences?.[0] ?? -1,
      from.morphTargetDictionary?.left ?? -1,
    );
  }
  return new ObservedEffect(values);
}
