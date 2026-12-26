import { describe, expect, it, vi } from "vitest";
import {
  Material,
  createGraphMetadata,
  defineClassStatics,
  defineObjectDispose,
  defineObjectSurface,
  defineStorageImages,
  defineTypeFlags,
  syncGeometryViews,
  syncIndirectOffsets,
} from "../src/object-surface.js";

class BufferGeometry {
  readonly stored = new Map<string, unknown>();
  setAttribute(name: string, attribute: unknown) {
    this.stored.set(name, attribute);
    return this;
  }
  deleteAttribute(name: string) {
    this.stored.delete(name);
    return this;
  }
  hasAttribute(name: string) {
    return this.stored.has(name);
  }
  getAttribute(name: string) {
    return this.stored.get(name);
  }
  get __attributeNames() {
    return [...this.stored.keys()].join("\n");
  }
}

it("keeps held child lists live inside child callbacks before the parent gets its event", () => {
  class Node {
    __hierarchyRevision = 0;
    reads = 0;
    items: object[] = [];
    get children() {
      this.reads++;
      return this.items.slice();
    }
    publish(items: object[], onChild: () => void) {
      this.items = items;
      this.__hierarchyRevision++;
      onChild();
    }
  }
  createGraphMetadata().wrapChildren(Node.prototype);
  const root = new Node();
  const child = new Node();
  root.publish([], () => {});
  expect(root.reads).toBe(0);
  const held = root.children;
  root.publish([child], () => {
    expect(held[0]).toBe(child);
    expect(Object.keys(held)).toEqual(["0"]);
    expect([...held][0]).toBe(child);
    expect(root.reads).toBe(2);
  });
  root.publish([], () => {
    expect(0 in held).toBe(false);
    expect(held.length).toBe(0);
  });
  expect(root.children).toBe(held);
  expect(root.reads).toBe(3);
});

it("publishes complete child edits and keeps the old order after a rejected insertion", () => {
  const a = {};
  const b = {};
  const c = {};
  class Node {
    __hierarchyRevision = 0;
    items = [a, b, c];
    get children() {
      return this.items.slice();
    }
    __tnSetChildren(next: object[]) {
      if (next.some((item) => ![a, b, c].includes(item))) throw new TypeError("foreign child");
      this.items = next;
      this.__hierarchyRevision++;
    }
  }
  createGraphMetadata().wrapChildren(Node.prototype);
  const root = new Node();
  const held = root.children;
  expect(held.splice(2, 1)[0]).toBe(c);
  expect(root.items).toHaveLength(2);
  root.children.splice(1, 0, c);
  expect(root.items[1]).toBe(c);
  expect(held.reverse()).toBe(held);
  expect(root.items[0]).toBe(b);
  expect(root.__hierarchyRevision).toBe(3);
  expect(() => held.push({})).toThrow("foreign child");
  expect(held[0]).toBe(b);
  expect(root.items).toHaveLength(3);
  held.length = 2;
  held[2] = a;
  expect(root.items[2]).toBe(a);
  expect(() => {
    held[5] = b;
  }).toThrow(RangeError);
  expect(root.__hierarchyRevision).toBe(5);
});

it("pairs newly appended LOD children in insertion order, even on a shallow LOD copy", () => {
  const meta = createGraphMetadata();
  const node = (value: number) =>
    Object.assign(Object.defineProperty({}, "userData", meta.userData(true)), {
      userData: { value },
    });
  const a = node(1);
  const b = node(2);
  const old = node(3);
  const near = node(0);
  const far = node(0);
  const source = { isLOD: true, children: [b, a], levels: [{ object: a }, { object: b }] };
  const target = {
    isLOD: true,
    children: [old, near, far],
    levels: [{ object: near }, { object: old }, { object: far }],
  };
  meta.syncGraphMeta(source, target, false);
  expect(target.children.map((c) => c.userData.value)).toEqual([3, 1, 2]);
  const plain = { children: [node(0), node(0)] };
  meta.syncGraphMeta(source, plain, true);
  expect(plain.children.map((c) => c.userData.value)).toEqual([2, 1]);
});

it("skips child enumeration before graph metadata is used or when copying shallowly", () => {
  const meta = createGraphMetadata();
  const source = {
    get children(): never {
      throw Error("unexpected graph walk");
    },
  };
  const target = {};
  meta.syncGraphMeta(source, target, true);
  Object.defineProperty(source, "userData", meta.userData(true));
  Object.defineProperty(target, "userData", meta.userData(true));
  const data = { nested: { value: 42 } };
  Object.assign(source, { userData: data });
  meta.syncGraphMeta(source, target, false);
  data.nested.value = 99;
  expect(target).toHaveProperty("userData.nested.value", 42);
});

it("stages shadow camera metadata once before changing the native destination", () => {
  const meta = createGraphMetadata();
  class Camera {
    declare userData: Record<string, unknown>;
    children: Camera[] = [];
  }
  Object.defineProperty(Camera.prototype, "userData", meta.userData(true));
  let calls = 0;
  class Shadow {
    camera = new Camera();
    copy(source: Shadow) {
      calls++;
      this.camera = new Camera();
      this.camera.children = source.camera.children.map(() => new Camera());
      return this;
    }
  }
  meta.wrapShadowCopies(Shadow.prototype);
  const source = new Shadow();
  const target = new Shadow();
  const before = target.camera;
  const child = new Camera();
  source.camera.children.push(child);
  child.userData.self = child.userData;
  expect(() => target.copy(source)).toThrow(TypeError);
  expect(target.camera).toBe(before);
  expect(calls).toBe(0);
  let reads = 0;
  child.userData = { toJSON: () => ({ tag: ++reads }) };
  expect(target.copy(source)).toBe(target);
  expect(calls).toBe(1);
  expect(reads).toBe(1);
  expect(target.camera.children[0]?.userData).toEqual({ tag: 1 });
});

describe("defineObjectSurface", () => {
  it("flushes material plane edits before copy and retires replaced views, including empty ones", () => {
    class Plane {
      constructor(public constant = 0) {}
    }
    class Surface {
      native: Plane[] | null = null;
      get clippingPlanes() {
        return this.native?.slice() ?? null;
      }
      set clippingPlanes(value: Plane[] | null) {
        this.native = value?.slice() ?? null;
      }
      copy(source: Surface) {
        this.native = source.native?.map((plane) => new Plane(plane.constant)) ?? null;
        return this;
      }
      clone() {
        const copy = new Surface();
        copy.native = this.native?.map((plane) => new Plane(plane.constant)) ?? null;
        return copy;
      }
    }
    defineClassStatics({ MeshStandardMaterial: Surface });
    const src = new Surface();
    const dst = new Surface();
    expect(src.clippingPlanes).toBeNull();
    const supplied: Plane[] = [];
    src.clippingPlanes = supplied;
    expect(src.clippingPlanes).toBe(supplied);
    supplied.push(new Plane(3));
    const clone = src.clone();
    expect(clone.clippingPlanes?.[0]?.constant).toBe(3);
    expect(clone.clippingPlanes?.[0]).not.toBe(supplied[0]);
    supplied[0] = new Plane(7);
    dst.copy(src);
    expect(dst.clippingPlanes?.[0]?.constant).toBe(7);
    const prior = dst.clippingPlanes;
    src.clippingPlanes = [];
    dst.copy(src);
    prior?.push(new Plane(4));
    expect(dst.clippingPlanes).toEqual([]);
    const empty = dst.clippingPlanes;
    dst.copy(dst);
    expect(dst.clippingPlanes).not.toBe(empty);
    src.clippingPlanes = null;
    dst.copy(src);
    expect(dst.clippingPlanes).toBeNull();
  });

  it("retains assigned sparse clipping views and refuses invalid occupied slots atomically", () => {
    class Plane {}
    class Clip {
      stored: object[] = [];
      get clippingPlanes() {
        return this.stored.slice();
      }
      set clippingPlanes(next: object[]) {
        for (const item of next)
          if (!(item instanceof Plane)) throw new TypeError("Expected Plane");
        this.stored = next.slice();
      }
    }
    defineObjectSurface({
      bufferGeometry: class extends BufferGeometry {},
      geometries: [],
      materials: [],
      clippingGroup: Clip,
    });
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const group = new Clip();
      const first = new Plane();
      const last = new Plane();
      const initial = group.clippingPlanes;
      initial.push(first);
      const empty = new Array<Plane>(2);
      group.clippingPlanes = empty;
      expect(group.stored).toEqual([]);
      expect(group.clippingPlanes).toBe(empty);
      const sparse = new Array<Plane>(3);
      sparse[2] = last;
      group.clippingPlanes = sparse;
      initial.push(last);
      expect(group.stored).toHaveLength(1);
      expect(group.stored[0]).toBe(last);
      expect(group.clippingPlanes).toBe(sparse);
      expect(0 in group.clippingPlanes).toBe(false);
      for (const invalid of [undefined, null, {}]) {
        const bad = new Array<unknown>(3);
        bad[1] = invalid;
        expect(() => {
          group.clippingPlanes = bad as object[];
        }).toThrow("Expected Plane");
        expect(group.clippingPlanes).toBe(sparse);
        expect(group.stored[0]).toBe(last);
      }
      sparse[1] = last;
      sparse[0] = first;
      expect(group.clippingPlanes).toBe(sparse);
      expect(group.stored).toHaveLength(3);
      expect(group.stored[0]).toBe(first);
      expect(group.stored[1]).toBe(last);
      expect(group.stored[2]).toBe(last);
      expect(warning).toHaveBeenCalledTimes(1);
    } finally {
      warning.mockRestore();
    }
  });

  it("forwards draw range writes and reads engine-side changes through the retained view", () => {
    class Ranged extends BufferGeometry {
      state = { start: 0, count: Number.POSITIVE_INFINITY };
      get drawRange() {
        const owner = this;
        return {
          get start() {
            return owner.state.start;
          },
          get count() {
            return owner.state.count;
          },
        };
      }
      setDrawRange(start: number, count: number) {
        this.state = { start, count };
      }
    }
    defineObjectSurface({ bufferGeometry: Ranged, geometries: [], materials: [] });
    const geometry = new Ranged();
    const held = geometry.drawRange as { start: number; count: number };
    held.start = 3;
    expect(geometry.state).toEqual({ start: 3, count: Number.POSITIVE_INFINITY });
    held.count = 9;
    expect(geometry.state).toEqual({ start: 3, count: 9 });
    geometry.state = { start: 2, count: 5 };
    expect(geometry.drawRange).toBe(held);
    expect(held).toEqual(geometry.state);
    expect(new Ranged().drawRange).not.toBe(held);
  });

  it("retains layer updates across native operations and publishes edits to assigned sets", () => {
    class Layers {
      pending = [3, 1];
      writes: number[][] = [];
      get layerUpdates() {
        return this.pending.slice();
      }
      set layerUpdates(value: number[]) {
        this.writes.push(value);
        this.pending = value.slice();
      }
      addLayerUpdate(index: number) {
        // A distinct native result catches wrappers that replay the call locally.
        this.pending.push(index + 10);
      }
      clearLayerUpdates() {
        this.pending = [];
      }
    }
    defineClassStatics({ DataArrayTexture: Layers });
    defineClassStatics({ DataArrayTexture: Layers });
    const texture = new Layers() as unknown as Omit<Layers, "layerUpdates"> & {
      layerUpdates: Set<number>;
    };
    const held = texture.layerUpdates;
    expect(held).toBeInstanceOf(Set);
    expect([...held]).toEqual([3, 1]);
    const iterator = held.values();
    expect(iterator.next().value).toBe(3);
    expect(texture.layerUpdates).toBe(held);
    expect(texture.addLayerUpdate(4)).toBeUndefined();
    expect([...iterator]).toEqual([1, 14]);
    expect(texture.writes).toEqual([]);
    held.delete(1);
    held.add(2);
    expect(texture.layerUpdates).toBe(held);
    expect(texture.pending).toEqual([3, 14, 2]);
    const assigned = new Set([8, 2]);
    texture.layerUpdates = assigned;
    held.clear();
    assigned.delete(8);
    assigned.add(8);
    texture.addLayerUpdate(5);
    expect(texture.writes).toEqual([
      [3, 14, 2],
      [8, 2],
      [2, 8],
    ]);
    expect(texture.layerUpdates).toBe(assigned);
    expect([...assigned]).toEqual([2, 8, 15]);
    expect(texture.clearLayerUpdates()).toBeUndefined();
    expect(assigned.size).toBe(0);
    expect(texture.pending).toEqual([]);
    expect(held.size).toBe(0);
  });

  it("publishes edits through the retained indirect offsets and stops on scalar replacement", () => {
    class Indirect extends BufferGeometry {
      writes = 0;
      storedOffsets: number | number[] = 0;
      get indirectOffset() {
        return this.storedOffsets;
      }
      set indirectOffset(value: number | number[]) {
        this.writes++;
        this.storedOffsets = Array.isArray(value) ? value.slice() : value;
      }
      setIndirect(_attribute: unknown, offsets: number | number[] = 0) {
        this.indirectOffset = offsets;
        return this;
      }
    }
    class Hook {
      installed: ((...args: unknown[]) => void) | null = null;
      get onBeforeRender() {
        return this.installed;
      }
      set onBeforeRender(fn: ((...args: unknown[]) => void) | null) {
        this.installed = fn;
      }
    }
    defineObjectSurface({
      bufferGeometry: Indirect,
      geometries: [],
      materials: [],
      meshes: [Hook],
    });
    const geo = new Indirect();
    const offsets = [20, 0, 20];
    expect(geo.setIndirect({}, offsets)).toBe(geo);
    expect(geo.indirectOffset).toBe(offsets);
    syncIndirectOffsets();
    expect(geo.writes).toBe(1);
    offsets[1] = 40;
    syncIndirectOffsets();
    expect(geo.storedOffsets).toEqual([20, 40, 20]);
    Reflect.deleteProperty(offsets, "1");
    expect(syncIndirectOffsets).toThrow(TypeError);
    const next: number[] = [];
    geo.indirectOffset = next;
    offsets.push(60);
    next.push(80);
    syncIndirectOffsets();
    expect(geo.storedOffsets).toEqual([80]);
    geo.setIndirect(null);
    next.push(20);
    syncIndirectOffsets();
    expect(geo.storedOffsets).toBe(0);
    expect(geo.writes).toBe(5);
    const hook = new Hook();
    const live = [0];
    geo.setIndirect({}, live);
    function edit(this: Hook, ...args: unknown[]) {
      expect(this).toBe(hook);
      expect(args[3]).toBe(geo);
      live.push(20);
    }
    hook.onBeforeRender = edit;
    expect(hook.onBeforeRender).toBe(edit);
    hook.installed?.(null, null, null, geo);
    expect(geo.storedOffsets).toEqual([0, 20]);
    hook.onBeforeRender = null;
    expect(hook.installed).toBeNull();
    geo.setIndirect(null);
  });

  it("enumerates geometry.attributes, so Object.entries works on an engine geometry", () => {
    class MeshStandardMaterial {}
    defineObjectSurface({
      bufferGeometry: BufferGeometry,
      geometries: [],
      materials: [MeshStandardMaterial],
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", "p");
    geometry.setAttribute("custom", "c");
    const { attributes } = geometry as unknown as { attributes: Record<string, unknown> };
    expect(Object.entries(attributes)).toEqual([
      ["position", "p"],
      ["custom", "c"],
    ]);
    expect(new MeshStandardMaterial()).toBeInstanceOf(Material);
    expect(
      (MeshStandardMaterial.prototype as { isMeshStandardMaterial?: boolean })
        .isMeshStandardMaterial,
    ).toBe(true);
  });

  it("lists the attribute names on every geometry class, not only BufferGeometry", () => {
    // The registry gives each class its own dotted getters (`attributes.position.array`), which
    // read as junk keys unless the view replaces them.
    class BoxGeometry extends BufferGeometry {
      get attributes() {
        return { "position.array": 1 };
      }
    }
    defineObjectSurface({
      bufferGeometry: BufferGeometry,
      geometries: [BoxGeometry],
      materials: [],
    });
    const box = new BoxGeometry();
    box.setAttribute("position", "p");
    expect(Object.keys((box as unknown as { attributes: object }).attributes)).toEqual([
      "position",
    ]);
  });

  it("answers a missing attribute with undefined, as three does, where the engine says null", () => {
    class NullGeometry extends BufferGeometry {
      override getAttribute(name: string) {
        return super.getAttribute(name) ?? null;
      }
    }
    defineObjectSurface({ bufferGeometry: NullGeometry, geometries: [], materials: [] });
    defineObjectSurface({ bufferGeometry: NullGeometry, geometries: [], materials: [] });
    const geometry = new NullGeometry().setAttribute("position", "p") as NullGeometry;
    expect(geometry.getAttribute("_wind")).toBeUndefined();
    expect(geometry.getAttribute("position")).toBe("p");
    // A class whose engine method lives on a shared base gets it too.
    class Base {
      getAttribute(_name: string) {
        return null;
      }
    }
    class Inherited extends Base {}
    defineObjectSurface({ bufferGeometry: Inherited as never, geometries: [], materials: [] });
    expect(new Inherited().getAttribute("_wind")).toBeUndefined();
  });

  it("asks the engine for the names once for each listing, and lists none for an empty geometry", () => {
    let reads = 0;
    class CountedGeometry extends BufferGeometry {
      override get __attributeNames() {
        reads += 1;
        return super.__attributeNames;
      }
    }
    defineObjectSurface({ bufferGeometry: CountedGeometry, geometries: [], materials: [] });
    const geometry = new CountedGeometry() as unknown as { attributes: object } & BufferGeometry;
    expect(Reflect.ownKeys(geometry.attributes)).toEqual([]);
    geometry.setAttribute("custom", "c");
    geometry.setAttribute("position", "p");
    reads = 0;
    expect(Reflect.ownKeys(geometry.attributes)).toEqual(["custom", "position"]);
    expect(reads).toBe(1);
    geometry.setAttribute("", "unnamed"); // the engine takes any text as a name
    geometry.setAttribute("custom", "replacement");
    expect(Object.entries(geometry.attributes)).toEqual([
      ["custom", "replacement"],
      ["position", "p"],
      ["", "unnamed"],
    ]);
    geometry.deleteAttribute("custom");
    geometry.setAttribute("custom", "c");
    expect(Object.entries(geometry.attributes)).toEqual([
      ["position", "p"],
      ["", "unnamed"],
      ["custom", "c"],
    ]);
  });

  it("reads geometry.attributes.position with one engine call", () => {
    class CountedGeometry extends BufferGeometry {
      calls = 0;
      override hasAttribute(name: string) {
        this.calls++;
        return super.hasAttribute(name);
      }
      override getAttribute(name: string) {
        this.calls++;
        return super.getAttribute(name);
      }
    }
    defineObjectSurface({ bufferGeometry: CountedGeometry, geometries: [], materials: [] });
    const geometry = new CountedGeometry().setAttribute("position", "p") as CountedGeometry;
    const { attributes } = geometry as unknown as { attributes: Record<string, unknown> };
    expect(attributes.position).toBe("p");
    expect(attributes.normal).toBeUndefined();
    expect(geometry.calls).toBe(2);
    // Listing asks the engine for every name at once and reads no attribute.
    expect(Object.keys(attributes)).toEqual(["position"]);
    expect(geometry.calls).toBe(2);
  });

  it("keeps a material flag the back end already defined read-only", () => {
    class MeshBasicMaterial {}
    Object.defineProperty(MeshBasicMaterial.prototype, "isMeshBasicMaterial", {
      configurable: true,
      value: true,
    });
    expect(() =>
      defineObjectSurface({
        bufferGeometry: BufferGeometry,
        geometries: [],
        materials: [MeshBasicMaterial],
      }),
    ).not.toThrow();
    expect(new MeshBasicMaterial()).toBeInstanceOf(Material);
  });

  it("keeps groups live across native additions, edits and replacements", () => {
    class Grouped extends BufferGeometry {
      draws = [0, 3, 2];
      writes = 0;
      get groups() {
        return "[]";
      }
      get __tnGroups() {
        return this.draws.slice();
      }
      set __tnGroups(values: number[]) {
        this.draws = values.slice();
        this.writes++;
      }
      addGroup(start: number, count: number) {
        this.draws.push(start, count, 9);
      }
      clearGroups() {
        this.draws = [];
      }
      copy(other: Grouped) {
        this.draws = other.draws.slice();
        return this;
      }
    }
    defineObjectSurface({ bufferGeometry: Grouped, geometries: [], materials: [] });
    const raw = new Grouped();
    const geo = raw as unknown as import("three").BufferGeometry;
    const held = geo.groups;
    const first = held[0];
    if (!first) throw Error("missing native group");
    first.count = 6;
    geo.addGroup(6, 3);
    expect(geo.groups).toBe(held);
    expect(held[0]).toBe(first);
    expect(held[1]).toEqual({ start: 6, count: 3, materialIndex: 9 });
    expect(raw.draws).toEqual([0, 6, 2, 6, 3, 9]);
    syncGeometryViews(raw);
    expect(raw.writes).toBe(1);
    geo.clearGroups();
    expect(geo.groups).not.toBe(held);
    expect(held).toHaveLength(2);
    const replacement = [{ start: 2, count: Number.POSITIVE_INFINITY, materialIndex: 7 }];
    geo.groups = replacement;
    expect(geo.groups).toBe(replacement);
    expect(raw.draws).toEqual([2, Number.POSITIVE_INFINITY, 7]);
    replacement.push({ start: 5, count: 1, materialIndex: 8 });
    syncGeometryViews(raw);
    expect(raw.draws.slice(-3)).toEqual([5, 1, 8]);
    raw.copy(new Grouped());
    replacement.length = 0;
    syncGeometryViews(raw);
    expect(geo.groups).toEqual([{ start: 0, count: 3, materialIndex: 2 }]);
  });

  it("only publishes the selected geometry for a direct raycast", () => {
    class Geometry extends BufferGeometry {
      get groups() {
        return "[]";
      }
      writes = 0;
      get __tnGroups() {
        return [0, 3, 0];
      }
      set __tnGroups(_values: number[]) {
        this.writes++;
      }
    }
    class Raycaster {
      intersectObject(mesh: { geometry: Geometry }, _recursive: boolean) {
        return mesh.geometry.writes;
      }
    }
    defineObjectSurface({
      bufferGeometry: Geometry,
      geometries: [],
      materials: [],
      raycaster: Raycaster,
    });
    const a = new Geometry();
    const b = new Geometry();
    for (const item of [a, b]) {
      const list = Reflect.get(item, "groups") as unknown as { count: number }[];
      if (!list[0]) throw Error("Missing group");
      list[0].count = 6;
    }
    expect(new Raycaster().intersectObject({ geometry: a }, false)).toBe(1);
    expect(b.writes).toBe(0);
  });

  it("publishes retained morph lists before consumers and detaches obsolete dictionaries", () => {
    class Morph extends BufferGeometry {
      holder = { position: [] as object[], normal: [] as object[] };
      get morphAttributes() {
        const data = this.holder;
        return {
          get position() {
            return data.position.slice();
          },
          set position(list: object[]) {
            data.position = list.slice();
          },
          get normal() {
            return data.normal.slice();
          },
          set normal(list: object[]) {
            data.normal = list.slice();
          },
        };
      }
      computeBoundingBox() {
        return this.holder.position.length;
      }
      copy(other: Morph) {
        this.holder.position = other.holder.position.slice();
        this.holder.normal = other.holder.normal.slice();
        return this;
      }
    }
    defineObjectSurface({ bufferGeometry: Morph, geometries: [], materials: [] });
    const geo = new Morph();
    const first = geo.morphAttributes;
    expect(Object.keys(first)).toEqual([]);
    const a = { index: 1 };
    const b = { index: 2 };
    const positions = [a];
    first.position = positions;
    expect(geo.holder.position[0]).toBe(a);
    expect(geo.morphAttributes.position).toBe(positions);
    positions.push(b);
    expect(geo.computeBoundingBox()).toBe(2);
    expect(geo.holder.position[1]).toBe(b);
    expect(() => Reflect.set(first, "color", [])).toThrow("morphAttributes.color");
    const next = { position: [b], normal: [a] };
    Reflect.set(geo, "morphAttributes", next);
    expect(geo.morphAttributes).toBe(next);
    first.position = [];
    expect(geo.holder.position[0]).toBe(b);
    next.normal[0] = b;
    syncGeometryViews(geo);
    expect(geo.holder.normal[0]).toBe(b);
    const peer = new Morph();
    peer.morphAttributes.position = [a];
    geo.copy(peer);
    next.position.length = 0;
    syncGeometryViews(geo);
    expect(geo.morphAttributes.position[0]).toBe(a);
    Reflect.deleteProperty(geo.morphAttributes, "position");
    expect(geo.holder.position).toEqual([]);
  });

  it("replaces morphAttributes whole through the engine's holder, refusing other keys", () => {
    const holder: Record<string, unknown> = { position: ["p"], normal: ["n"] };
    class MorphGeometry extends BufferGeometry {}
    Object.defineProperty(MorphGeometry.prototype, "morphAttributes", {
      configurable: true,
      get: () => holder,
    });
    defineObjectSurface({ bufferGeometry: MorphGeometry, geometries: [], materials: [] });
    const geometry = new MorphGeometry() as unknown as { morphAttributes: Record<string, unknown> };
    geometry.morphAttributes = {};
    expect(holder).toEqual({ position: [], normal: [] });
    expect(() => {
      geometry.morphAttributes = { color: [] };
    }).toThrow("morphAttributes.color");
  });
});

describe("defineTypeFlags", () => {
  it("leaves the flag writable, as three's own `this.isTexture = true` is", () => {
    class Texture {}
    defineTypeFlags({ Texture });
    const texture = new Texture() as { isTexture?: boolean };
    expect(texture.isTexture).toBe(true);
    texture.isTexture = true;
    expect(Object.hasOwn(texture, "isTexture")).toBe(true);
  });

  it("flags the instanced attribute and geometry, which a particle batch tests before its upload", () => {
    // A game re-sends only `a.isInstancedBufferAttribute` attributes each frame, as three's idiom
    // has it; without the flag Midway's smoke never left the zeros it was created with.
    class InstancedBufferAttribute {}
    class InstancedBufferGeometry {}
    class InterleavedBufferAttribute {}
    defineTypeFlags({
      InstancedBufferAttribute,
      InstancedBufferGeometry,
      InterleavedBufferAttribute,
    });
    expect(
      (new InstancedBufferAttribute() as { isInstancedBufferAttribute?: boolean })
        .isInstancedBufferAttribute,
    ).toBe(true);
    expect(
      (new InstancedBufferGeometry() as { isInstancedBufferGeometry?: boolean })
        .isInstancedBufferGeometry,
    ).toBe(true);
    expect(
      (new InterleavedBufferAttribute() as { isInterleavedBufferAttribute?: boolean })
        .isInterleavedBufferAttribute,
    ).toBe(true);
  });
});

describe("defineObjectDispose", () => {
  it("gives lights and instanced meshes three's dispose, keeping one the back end defines", () => {
    // A scene's exit disposes its sun, as three allows; the engine frees the light with the object.
    class DirectionalLight {}
    class Mesh {
      dispose() {
        return "engine";
      }
    }
    defineObjectDispose({ DirectionalLight, InstancedMesh: Mesh });
    expect(new DirectionalLight() as { dispose?: () => void }).toHaveProperty("dispose");
    expect((new DirectionalLight() as { dispose: () => void }).dispose()).toBeUndefined();
    expect(new Mesh().dispose()).toBe("engine");
  });

  it("fires the dispose event, on a class that inherits it too, as three's Object3D does", () => {
    class Object3D {
      readonly fired: string[] = [];
      dispatchEvent(event: { type: string }) {
        this.fired.push(event.type);
      }
    }
    class InstancedMesh extends Object3D {}
    defineObjectDispose({ InstancedMesh, Object3D });
    for (const object of [new InstancedMesh(), new Object3D()]) {
      (object as Object3D & { dispose(): void }).dispose();
      expect(object.fired).toEqual(["dispose"]);
    }
  });
});

it("retains a camera view through clear and forwards projection edits to its owner", () => {
  class Camera {
    get __hasView() {
      return this.created;
    }
    created = false;
    __view_enabled = true;
    __view_offsetX = 17;
    declare view: { enabled: boolean; offsetX: number } | null;
  }
  defineObjectSurface({
    bufferGeometry: BufferGeometry,
    geometries: [],
    materials: [],
    cameras: [Camera],
  });
  const camera = new Camera();
  expect(camera.view).toBeNull();
  camera.created = true;
  const view = camera.view;
  if (!view) throw Error("missing camera view");
  expect(view.offsetX).toBe(17);
  view.offsetX = 45;
  expect(camera.__view_offsetX).toBe(45);
  camera.__view_enabled = false;
  expect(view.enabled).toBe(false);
  expect(camera.view).toBe(view);
  expect(new Camera().view).toBeNull();
});

it("keeps a held skeleton palette live on update and replaces it only on init", () => {
  class Rig {
    value = 0;
    __paletteVersion = 0;
    get boneMatrices() {
      return [this.value];
    }
    update() {
      this.__paletteVersion++;
      this.value = 0.1;
    }
    init() {
      this.__paletteVersion++;
      this.value = 0;
    }
  }
  defineObjectSurface({
    bufferGeometry: BufferGeometry,
    geometries: [],
    materials: [],
    skeleton: Rig,
  });
  const rig = new Rig();
  const initial = rig.boneMatrices;
  expect(initial).toBeInstanceOf(Float32Array);
  initial[0] = 7;
  expect(rig.boneMatrices[0]).toBe(7);
  rig.update();
  expect(initial[0]).toBe(Math.fround(0.1));
  expect(rig.boneMatrices).toBe(initial);
  rig.value = 8;
  rig.__paletteVersion++;
  expect(rig.boneMatrices).toBe(initial);
  expect(initial[0]).toBe(8);
  rig.update();
  rig.init();
  expect(rig.boneMatrices).not.toBe(initial);
  expect(rig.boneMatrices[0]).toBe(0);
  expect(initial[0]).toBe(Math.fround(0.1));
});

it("shares live storage image dimensions without changing other sources", () => {
  class Source {
    constructor(readonly size?: number[]) {}
    get __storageSize() {
      return this.size;
    }
  }
  const shared = new Source([3, 2, 1]);
  class Storage3DTexture {
    get source() {
      return shared;
    }
  }
  defineStorageImages({ Source, Storage3DTexture });
  const plain = new Source();
  expect("data" in plain).toBe(false);
  expect(Reflect.set(plain, "data", 7)).toBe(true);
  const first = new Storage3DTexture();
  const image = Reflect.get(first.source, "data");
  expect(image).toMatchObject({ width: 3, height: 2, depth: 1 });
  expect(Reflect.get(new Storage3DTexture(), "image")).toBe(image);
  shared.size?.splice(0, 3, 0, 2, 4);
  expect(image).toMatchObject({ width: 0, height: 2, depth: 4 });
});
