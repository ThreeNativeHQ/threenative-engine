/**
 * What crosses the bridge, and what the engine sees. A transform write is a store into the Wasm
 * memory the engine owns, so N writes cost no crossing, and the engine reads the new value in the same
 * frame. The memory can grow between two writes (the engine allocates), which replaces every typed
 * view of it: a write after growth must land in the new memory, and a handle sent to the engine must
 * be read from it.
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import {
  Box3,
  Euler,
  Frustum,
  Matrix4,
  Object3D,
  PerspectiveCamera,
  Quaternion,
  Ray,
  Sphere,
  Vector3,
  WebGPUCoordinateSystem,
} from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import { refId } from "../src/browser-abi-types.js";
import {
  type IBrowserRuntime,
  type IEngineRef,
  type IRegistryDump,
  type TnAbiModule,
  createWasmRuntime,
  defineBrowserClasses,
  eulerFromQuaternion,
} from "../src/browser-backend.js";
import { DebugTelemetry } from "../src/debug-telemetry.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const registry = JSON.parse(
  readFileSync(
    path.join(process.cwd(), "packages", "three-native", "api", "native-registry.json"),
    "utf8",
  ),
) as IRegistryDump;

/** Engine memory is one Float64Array; an object's position lanes sit at its `__address`. */
function memoryRuntime() {
  const heap = new Float64Array(1024);
  const calls: string[] = [];
  let next = 0;
  const addresses = new Map<string, number>();
  const types = new Map<string, number>();
  const typeId = (name: string) =>
    types.get(name) ?? types.set(name, types.size + 1).get(name) ?? 0;
  const construct = (name: string): IEngineRef => {
    const key = `${name}:${next}`;
    addresses.set(key, next * 256);
    next += 1;
    return { key, type: typeId(name) };
  };
  const runtime: IBrowserRuntime = {
    typeId,
    construct(name) {
      calls.push(`construct ${name}`);
      return construct(name);
    },
    invoke(_self, method) {
      calls.push(`invoke ${method}`);
      return null;
    },
    get(self, property) {
      if (property === "__address") return addresses.get(self.key) as number;
      calls.push(`get ${property}`);
      if (
        property === "position" ||
        property === "scale" ||
        property === "quaternion" ||
        property === "rotation"
      ) {
        const ref = construct(
          property === "quaternion" ? "Quaternion" : property === "rotation" ? "Euler" : "Vector3",
        );
        // The member's lanes follow its owner's, as the transform page lays them out.
        addresses.set(
          ref.key,
          (addresses.get(self.key) as number) +
            (property === "scale"
              ? 64
              : property === "quaternion"
                ? 128
                : property === "rotation"
                  ? 160
                  : 0),
        );
        return ref;
      }
      throw new Error(`unexpected get ${property}`);
    },
    set(_self, property) {
      calls.push(`set ${property}`);
    },
    release: () => undefined,
    setCallback: () => undefined,
    readDoubles: (address, count) =>
      count === 1
        ? (heap[address / 8] as number)
        : [...heap.subarray(address / 8, address / 8 + count)],
    writeDouble(address, value) {
      heap[address / 8] = value;
    },
    readByte: () => 0,
  };
  return { runtime, calls, heap, addresses };
}

describe("transform writes on the browser back end", () => {
  it("cross no call however many there are, and the engine's memory holds each at once", () => {
    const { runtime, calls, heap, addresses } = memoryRuntime();
    const { classes } = defineBrowserClasses(registry, runtime);
    const Object3D = classes.Object3D as new () => {
      position: { x: number; set(x: number, y: number, z: number): unknown };
      scale: { set(x: number, y: number, z: number): unknown };
    };
    const object = new Object3D();
    const { position, scale } = object;
    const base = addresses.get(engineKey(object)) as number;
    const crossingsBefore = calls.filter((call) => /^(set|invoke) /u.test(call)).length;
    for (let write = 0; write < 300; write += 1) {
      position.set(write, write + 1, write + 2);
      position.x = write + 0.5;
      scale.set(2, 3, 4);
      // The engine reads its own memory: the value is there before the next statement.
      expect(heap[base / 8]).toBe(write + 0.5);
      expect(heap[base / 8 + 1]).toBe(write + 1);
    }
    expect(heap[(base + 64) / 8 + 2]).toBe(4);
    expect(calls.filter((call) => /^(set|invoke) /u.test(call))).toHaveLength(crossingsBefore);
  });
});

describe("an Object3D's rotation follows its quaternion on the browser back end", () => {
  it("syncs without a crossing, bit for bit as three's Euler.setFromQuaternion", () => {
    const { runtime, calls, heap, addresses } = memoryRuntime();
    const { classes } = defineBrowserClasses(registry, runtime);
    const Object3D = classes.Object3D as new () => {
      quaternion: { set(x: number, y: number, z: number, w: number): unknown };
      rotation: object;
    };
    const object = new Object3D();
    const { quaternion, rotation } = object;
    const at = addresses.get(engineKey(rotation)) as number;
    const lanes = ["x", "y", "z"].map(
      (key) => (registry.classes.Euler?.fields?.[key]?.[0] ?? 0) / 8,
    );
    const expected = new Euler();
    for (let step = 0; step < 200; step += 1) {
      const q = new Quaternion(
        Math.sin(step),
        Math.cos(step * 0.7),
        step % 5,
        1 + step,
      ).normalize();
      quaternion.set(q.x, q.y, q.z, q.w);
      expected.setFromQuaternion(q, "XYZ");
      expect(lanes.map((lane) => heap[at / 8 + lane])).toEqual([
        expected.x,
        expected.y,
        expected.z,
      ]);
    }
    expect(calls.filter((call) => call === "invoke setFromQuaternion")).toHaveLength(0);
  });

  it("turns by rotateX, rotateY and rotateZ without a crossing, bit for bit as three does", () => {
    const { runtime, calls } = memoryRuntime();
    const { classes } = defineBrowserClasses(registry, runtime);
    interface ITurned {
      quaternion: { set(x: number, y: number, z: number, w: number): unknown; toArray(): number[] };
      rotation: { x: number; y: number; z: number };
      rotateX(angle: number): ITurned;
      rotateY(angle: number): ITurned;
      rotateZ(angle: number): ITurned;
    }
    const node = new (classes.Object3D as unknown as new () => ITurned)();
    const three = new Object3D();
    for (const { quaternion } of [node, three]) quaternion.set(0.1, 0.2, 0.3, 0.9);
    void node.rotation.x;
    const before = calls.length;
    expect(node.rotateX(0.4).rotateY(-1.1).rotateZ(2.3)).toBe(node);
    three.rotateX(0.4).rotateY(-1.1).rotateZ(2.3);
    expect(calls.length).toBe(before);
    expect(node.quaternion.toArray()).toEqual(three.quaternion.toArray());
    const { x, y, z } = three.rotation;
    expect([node.rotation.x, node.rotation.y, node.rotation.z]).toEqual([x, y, z]);
  });

  it("matches three in every order, the gimbal-locked branch included", () => {
    const orders = ["XYZ", "YXZ", "ZXY", "ZYX", "YZX", "XZY"] as const;
    const quaternions = [
      ...Array.from({ length: 50 }, (_, i) =>
        new Quaternion(Math.sin(i * 1.3), Math.cos(i), Math.sin(i * 0.4), 0.5).normalize(),
      ),
      ...orders.map((order) =>
        new Quaternion().setFromEuler(new Euler(Math.PI / 2, Math.PI / 2, 0.3, order)),
      ),
      new Quaternion(Math.SQRT1_2, 0, 0, Math.SQRT1_2),
      new Quaternion(0, Math.SQRT1_2, 0, Math.SQRT1_2),
      new Quaternion(0, 0, Math.SQRT1_2, Math.SQRT1_2),
    ];
    const expected = new Euler();
    for (const order of orders)
      for (const q of quaternions) {
        expected.setFromQuaternion(q, order);
        expect(eulerFromQuaternion(q.x, q.y, q.z, q.w, order)).toEqual([
          expected.x,
          expected.y,
          expected.z,
        ]);
      }
  });
});

describe("an object's parent on the browser back end", () => {
  it("is asked once and again only when its own parent changes, not when any other subtree does", () => {
    const { runtime, calls } = memoryRuntime();
    // Word 0: the process-wide hierarchy counter. Word 2: this node's parent pointer in engine memory.
    const words = [1, 0, 4096, 0];
    const parents = { 4096: runtime.construct("Group", []), 8192: runtime.construct("Group", []) };
    const get = runtime.get.bind(runtime);
    runtime.readWord = (address) => words[address / 4] ?? 0;
    runtime.get = (self, property) => {
      if (property === "__hierarchy") return 0;
      if (property === "__engineCounters") return "";
      if (property === "__parentAt") return 8;
      if (property !== "parent") return get(self, property);
      calls.push("get parent");
      return parents[words[2] as keyof typeof parents] ?? null;
    };
    const { classes } = defineBrowserClasses(registry, runtime);
    const node = new (classes.Object3D as unknown as new () => { parent: object | null })();
    const asked = () => calls.filter((call) => call === "get parent").length;
    const first = node.parent;
    for (let shot = 0; shot < 5; shot++) {
      words[0] = (words[0] as number) + 1; // a sound, a bullet or a tent joins the scene elsewhere
      expect(node.parent).toBe(first);
    }
    expect(asked()).toBe(1);
    words[2] = 8192; // attached to another group
    expect(node.parent).not.toBe(first);
    expect(asked()).toBe(2);
    words[2] = 0; // removed, or its parent was destroyed
    expect(node.parent).toBeNull();
  });
});

describe("the world-matrix dirty flag", () => {
  it("is armed in place, one byte, no crossing, as the engine's own walks write it", () => {
    const bytes = new Uint8Array(256);
    const calls: string[] = [];
    const runtime: IBrowserRuntime = {
      typeId: (name) => (name === "Mesh" ? 1 : 2),
      construct: (name) => ({ key: `${name}:1`, type: 1 }),
      invoke(_self, method) {
        calls.push(`invoke ${method}`);
        return null;
      },
      get(_self, property) {
        // The flags block the class exposes as its `__address`.
        if (property === "__address") return 64;
        calls.push(`get ${property}`);
        return property === "name" ? "" : 1;
      },
      set(_self, property) {
        calls.push(`set ${property}`);
      },
      release: () => undefined,
      setCallback: () => undefined,
      readDoubles: (_address, count) => (count === 1 ? 0 : [0]),
      writeDouble: () => undefined,
      readByte: (address) => bytes[address] ?? 0,
      writeByte: (address, value) => {
        bytes[address] = value;
      },
    };
    const { classes } = defineBrowserClasses(registry, runtime);
    const Mesh = classes.Mesh as new () => {
      matrixWorldNeedsUpdate: boolean;
      matrixAutoUpdate: boolean;
    };
    const offset = registry.classes.Mesh?.fields?.matrixWorldNeedsUpdate?.[0] as number;
    const mesh = new Mesh();
    // What core's physics interpolation does to every body after the draw, once a frame.
    mesh.matrixWorldNeedsUpdate = true;
    expect(calls).toEqual([]);
    expect(mesh.matrixWorldNeedsUpdate).toBe(true);
    expect(calls).toEqual([]);
    expect(bytes[64 + offset]).toBe(1);
    // A write of the value the flag holds changes nothing, and a clear is the same one store.
    mesh.matrixWorldNeedsUpdate = true;
    mesh.matrixWorldNeedsUpdate = false;
    expect(bytes[64 + offset]).toBe(0);
    // The renderer's own flags keep their call: those setters bump render revisions.
    mesh.matrixAutoUpdate = false;
    expect(calls).toEqual(["set matrixAutoUpdate"]);
  });
});

function engineKey(object: object): string {
  const ref = (object as Record<symbol, IEngineRef>)[
    Object.getOwnPropertySymbols(object)[0] as symbol
  ];
  return (ref as IEngineRef).key;
}

/** A module whose memory can grow: every view is replaced, as Emscripten does after `memory.grow`. */
function growableModule() {
  const module = {
    HEAPU8: new Uint8Array(1 << 20),
    HEAPF64: new Float64Array(0),
    handlesSeen: [] as number[][],
    mallocs: [] as Array<{ pointer: number; size: number }>,
    frees: [] as number[],
  } as unknown as TnAbiModule & {
    handlesSeen: number[][];
    mallocs: Array<{ pointer: number; size: number }>;
    frees: number[];
  };
  module.HEAPF64 = new Float64Array(module.HEAPU8.buffer);
  const grow = () => {
    const bigger = new Uint8Array(2 << 20);
    bigger.set(module.HEAPU8);
    module.HEAPU8 = bigger;
    module.HEAPF64 = new Float64Array(bigger.buffer);
  };
  let top = 1 << 12;
  const abi = module as unknown as Record<string, unknown>;
  abi._malloc = (size: number) => {
    const pointer = top;
    top += (size + 7) & ~7;
    module.mallocs.push({ pointer, size });
    return pointer;
  };
  abi._free = (pointer: number) => {
    module.frees.push(pointer);
    return 0;
  };
  abi._tn_engine_version = () => 0;
  abi._tn_context_create = () => 0;
  abi._tn_diagnostic_release = () => 0;
  // A get whose result is known: writes the number kind and its value into the output slot.
  abi._tn_get = (_handle: number, _name: number, out: number) => {
    const v = new DataView(module.HEAPU8.buffer);
    v.setUint32(out, 1, true);
    v.setFloat64(out + 8, 42, true);
    return 0;
  };
  abi._tn_invoke = (_handle: number, _name: number, _args: number, _count: number, out: number) => {
    new DataView(module.HEAPU8.buffer).setUint32(out, 8, true);
    return 0;
  };
  abi.lengthBytesUTF8 = (text: string) => text.length;
  abi.stringToUTF8 = () => undefined;
  abi.addFunction = () => 1;
  // The engine side of engineReferences: reads each handle's three words from the memory it sees now.
  abi._tn_object_engine_references = (handles: number, count: number, out: number) => {
    const words = new Uint32Array(module.HEAPU8.buffer, handles, count * 3);
    module.handlesSeen.push([...words]);
    const counts = new Uint32Array(module.HEAPU8.buffer, out, count);
    for (let i = 0; i < count; i += 1) counts[i] = 1;
    return 0;
  };
  return { module, grow };
}

it("keeps all four attribute view words clear of the handle and restores clamped bytes", () => {
  const { module } = growableModule();
  const self = { key: "5:0:1:1", type: 5 };
  const released: number[] = [];
  let tag = 8;
  module._tnw_attribute_view = (handle, out) => {
    const handleBytes = module.HEAPU8.slice(handle, handle + 12);
    const view = new DataView(module.HEAPU8.buffer);
    view.setBigUint64(out, 1024n, true);
    view.setBigUint64(out + 8, 4n, true);
    view.setBigUint64(out + 16, BigInt(tag), true);
    view.setBigUint64(out + 24, 123n, true);
    expect(module.HEAPU8.subarray(handle, handle + 12)).toEqual(handleBytes);
    return 42;
  };
  module._tnw_attribute_view_release = (lease) => released.push(lease);
  const runtime = createWasmRuntime(module);
  const values = new Float64Array([-1, 2.5, 3.5, 258]);
  runtime.attributeWrite?.(self, values);
  expect(runtime.attributeArray?.(self)).toEqual(new Uint8ClampedArray(values));
  expect(runtime.attributeArray?.(self, 1, 2)).toBeInstanceOf(Uint8ClampedArray);
  tag = 3;
  runtime.attributeWrite?.(self, values);
  expect(runtime.attributeArray?.(self)).toEqual(new Uint8Array(values));
  expect(released).toEqual([42, 42, 42, 42, 42]);
});

describe("Wasm memory growth under the bridge", () => {
  // The threaded build's memory is shared, and a pool worker can grow it. Emscripten refreshes a
  // thread's views only inside its own glue, so this thread's HEAPU8 stays at the old length while the
  // engine hands back pointers past it (CI: "Offset is outside the bounds of the DataView"). A shared
  // buffer never detaches, so a crossing inside the old length must not pay a `memory.buffer` read.
  it("reads a result the engine placed past the views after another thread grew shared memory", () => {
    const { module } = growableModule();
    const real = new WebAssembly.Memory({ initial: 2, maximum: 4, shared: true });
    let bufferReads = 0;
    const memory = {
      get buffer() {
        bufferReads += 1;
        return real.buffer;
      },
    };
    Object.assign(module, {
      wasmMemory: memory,
      HEAPU8: new Uint8Array(real.buffer),
      HEAPF64: new Float64Array(real.buffer),
    });
    const runtime = createWasmRuntime(module);
    const self = { key: "5:0:1:1", type: 5 };
    const past = real.buffer.byteLength + 64;
    let grow = false;
    (module as unknown as Record<string, unknown>)._tn_invoke = (
      _handle: number,
      _name: number,
      _args: number,
      _count: number,
      out: number,
    ) => {
      const v = new DataView(real.buffer);
      if (!grow) {
        v.setUint32(out, 1, true); // KIND.number
        v.setFloat64(out + 8, 3, true);
        return 0;
      }
      real.grow(1); // another thread's malloc; this thread's glue never runs
      const grown = new DataView(real.buffer);
      grown.setUint32(out, 6, true); // KIND.array of one number, stored past the old end
      grown.setUint32(out + 48, past, true);
      grown.setBigUint64(out + 40, 1n, true);
      grown.setUint32(past, 1, true);
      grown.setFloat64(past + 8, 7.5, true);
      return 0;
    };
    for (let crossing = 0; crossing < 20; crossing += 1)
      expect(runtime.invoke(self, "count", [1.5, "x", [2, 3]])).toBe(3);
    runtime.writeDouble?.(800, 1.5);
    expect(runtime.readDoubles?.(800, 1)).toBe(1.5);
    expect(runtime.heapF64?.(808)[100]).toBe(1.5);
    expect(bufferReads).toBe(0);
    grow = true;
    expect(runtime.invoke(self, "children", [])).toEqual([7.5]);
    runtime.writeDouble?.(past + 16, 2.5);
    expect(runtime.readDoubles?.(past + 8, 2)).toEqual([7.5, 2.5]);
    expect(runtime.heapF64?.(past + 24)[(past + 16) / 8]).toBe(2.5);
    // The fresh views went onto the module, so the renderer's and loader's readers see them too.
    expect(module.HEAPU8.byteLength).toBe(real.buffer.byteLength);
    expect(module.HEAPF64.byteLength).toBe(real.buffer.byteLength);
  });

  it("lands a transform write in the memory as it is after the engine grew it", () => {
    const { module, grow } = growableModule();
    const runtime = createWasmRuntime(module);
    runtime.writeDouble?.(800, 1.5);
    grow();
    runtime.writeDouble?.(808, 2.5);
    expect(module.HEAPF64[100]).toBe(1.5);
    expect(module.HEAPF64[101]).toBe(2.5);
    expect(runtime.readDoubles?.(800, 2)).toEqual([1.5, 2.5]);
  });

  it("sends a handle from the memory after growth, three stores and no parse", () => {
    const { module, grow } = growableModule();
    const runtime = createWasmRuntime(module);
    const ref = { key: "5:2:7:9", type: 5 };
    runtime.engineReferences?.([ref]);
    grow();
    runtime.engineReferences?.([ref, { key: "6:0:1:2", type: 6 }]);
    expect(module.handlesSeen).toEqual([
      [5 | (2 << 16), 7, 9],
      [5 | (2 << 16), 7, 9, 6, 1, 2],
    ]);
  });
});

describe("engine objects by handle", () => {
  const objectAt = (words: () => readonly [number, number, number]) => {
    const { module } = growableModule();
    (module as unknown as Record<string, unknown>)._tn_get = (
      _handle: number,
      _name: number,
      out: number,
    ) => {
      const v = new DataView(module.HEAPU8.buffer);
      v.setUint32(out, 4, true); // KIND.handle
      words().forEach((word, i) => v.setUint32(out + 16 + i * 4, word, true));
      return 0;
    };
    const runtime = createWasmRuntime(module);
    return () => runtime.get({ key: "1:0:1:1", type: 1 }, "parent") as IEngineRef;
  };

  it("finds an object the engine hands out again without reading its text key", () => {
    const { runtime } = memoryRuntime();
    const read = objectAt(() => [runtime.typeId("Mesh") | (2 << 16), 7, 9]);
    let texts = 0;
    runtime.get = () => {
      const ref = read();
      const { key } = ref;
      return Object.defineProperty(ref, "key", {
        get: () => {
          texts += 1;
          return key;
        },
      });
    };
    const { classes } = defineBrowserClasses(registry, runtime);
    const Object3D = classes.Object3D as new () => { parent: object };
    const child = new Object3D();
    const mesh = child.parent;
    for (let i = 0; i < 100; i += 1) expect(child.parent).toBe(mesh);
    expect(mesh).toBeInstanceOf(classes.Mesh);
    expect(engineKey(mesh)).toBe(`${runtime.typeId("Mesh")}:2:7:9`);
    expect(texts).toBe(1); // the read on the line above
  });

  it("wraps a plain ref and the runtime's own ref of one handle as one object, in either order", () => {
    for (const slot of [7, 2 ** 24]) {
      const { runtime } = memoryRuntime();
      const read = objectAt(() => [runtime.typeId("Mesh") | (2 << 16), slot, 9]);
      const plain = () => Object.freeze({ key: read().key, type: runtime.typeId("Mesh") });
      const first = defineBrowserClasses(registry, runtime);
      expect(first.wrap(read())).toBe(first.wrap(plain()));
      const second = defineBrowserClasses(registry, runtime);
      expect(second.wrap(plain())).toBe(second.wrap(read()));
    }
  });

  it("keeps a key that is no handle's as it is", () => {
    for (const key of [
      "Mesh:0:7:9",
      "Mesh:7",
      "5:02:7:9",
      "5:2:7",
      "5:2:7:9:1",
      "5:2:-7:9",
      "5:2:7.5:9",
      "",
    ])
      expect(refId({ key, type: 5 })).toBe(key);
  });

  it("keeps two handles apart that differ in slot, generation or context, at any size", () => {
    const handles: [number, number, number][] = [];
    for (const context of [0, 1, 511, 512, 65535])
      for (const slot of [0, 1, 2 ** 24 - 1, 2 ** 24, 2 ** 32 - 1])
        for (const generation of [1, 2, 2 ** 20 - 1, 2 ** 20, 2 ** 32 - 1])
          handles.push([(5 | (context << 16)) >>> 0, slot, generation]);
    let at = 0;
    const read = objectAt(() => handles[at] as [number, number, number]);
    const refs = handles.map((_, i) => {
      at = i;
      return read();
    });
    expect(new Set(refs.map(refId)).size).toBe(handles.length);
    expect(refs.map(({ key, type }) => refId({ key, type }))).toEqual(refs.map(refId));
    // Built when read: an own field would mean a text for every object the engine hands out.
    expect(Object.keys(read())).not.toContain("key");
  });
});

describe("value decoding on the Wasm bridge", () => {
  it("reads record keys from the heap and leaves only non-ASCII text to UTF8ToString", () => {
    const { module } = growableModule();
    const abi = module as unknown as Record<string, unknown>;
    let utf8Calls = 0;
    // Emscripten's UTF8ToString: the bytes up to `length` or the first NUL, decoded as UTF-8.
    abi.UTF8ToString = (at: number, length: number) => {
      utf8Calls += 1;
      const bytes = module.HEAPU8.subarray(at, at + length);
      const end = bytes.indexOf(0);
      return new TextDecoder().decode(end < 0 ? bytes : bytes.subarray(0, end));
    };
    const text = new TextEncoder();
    abi._tn_invoke = (_h: number, _n: number, _a: number, _c: number, out: number) => {
      const v = new DataView(module.HEAPU8.buffer);
      let bytes = 0x8_0000;
      const string = (at: number, value: Uint8Array) => {
        module.HEAPU8.set(value, bytes);
        v.setUint32(at, 3, true);
        v.setUint32(at + 32, bytes, true);
        v.setUint32(at + 40, value.length, true);
        v.setUint32(at + 44, 0, true);
        bytes += value.length;
      };
      const number = (at: number, value: number) => {
        v.setUint32(at, 1, true);
        v.setFloat64(at + 8, value, true);
      };
      const pairs = 0x9_0000;
      const entries: [string, (at: number) => void][] = [
        ["distance", (at) => number(at, 2.5)],
        ["name", (at) => string(at, text.encode("héllo"))],
        ["__proto__", (at) => number(at, 1)],
        ["cut", (at) => string(at, Uint8Array.of(0x61, 0x62, 0, 0x63, 0x64))],
      ];
      entries.forEach(([key, write], i) => {
        string(pairs + i * 2 * 56, text.encode(key));
        write(pairs + (i * 2 + 1) * 56);
      });
      v.setUint32(out, 7, true);
      v.setUint32(out + 40, entries.length, true);
      v.setUint32(out + 44, 0, true);
      v.setUint32(out + 48, pairs, true);
      return 0;
    };
    const runtime = createWasmRuntime(module);
    const record = runtime.invoke({ key: "5:2:7:9", type: 5 }, "hit", []) as Record<
      string,
      unknown
    >;
    expect(Object.keys(record)).toEqual(["distance", "name", "__proto__", "cut"]);
    expect(record.distance).toBe(2.5);
    expect(record.name).toBe("héllo");
    expect(Object.getOwnPropertyDescriptor(record, "__proto__")?.value).toBe(1);
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
    expect(record.cut).toBe("ab");
    expect(utf8Calls).toBe(1);
  });
});

describe("scope cleanup on the Wasm bridge", () => {
  const ref: IEngineRef = { key: "5:2:7:9", type: 5 };

  it("allocates no empty cleanup array on an ordinary get", () => {
    const { module } = growableModule();
    const runtime = createWasmRuntime(module);
    const results: unknown[] = [];
    const splice = Array.prototype.splice;
    let empty = 0;
    Array.prototype.splice = function (this: unknown[], ...args: unknown[]) {
      if (this.length === 0 && args.length === 1) empty += 1;
      return Reflect.apply(splice, this, args) as unknown[];
    } as typeof Array.prototype.splice;
    try {
      for (let call = 0; call < 100; call += 1) results.push(runtime.get(ref, "value"));
    } finally {
      Array.prototype.splice = splice;
    }
    expect(results).toEqual(Array.from({ length: 100 }, () => 42));
    expect(empty).toBe(0);
  });

  it("frees an overflow allocation exactly once", () => {
    const { module } = growableModule();
    const runtime = createWasmRuntime(module);
    runtime.invoke(ref, "overflow", [new Float64Array(9000)]);
    const fallbacks = module.mallocs.filter((entry) => entry.size > 64 * 1024);
    expect(fallbacks).toHaveLength(1);
    expect(module.frees.filter((pointer) => pointer === fallbacks[0]?.pointer)).toHaveLength(1);
  });

  it("frees an outer overflow allocation only after a nested call returns", () => {
    const { module } = growableModule();
    const runtime = createWasmRuntime(module);
    let freesWhenNested = -1;
    const abi = module as unknown as Record<string, unknown>;
    abi._tn_invoke = (
      _handle: number,
      _name: number,
      _args: number,
      _count: number,
      out: number,
    ) => {
      runtime.get(ref, "value");
      freesWhenNested = module.frees.length;
      new DataView(module.HEAPU8.buffer).setUint32(out, 8, true);
      return 0;
    };
    runtime.invoke(ref, "overflow", [new Float64Array(9000)]);
    const overflow = module.mallocs.find((entry) => entry.size > 64 * 1024);
    expect(freesWhenNested).toBe(0);
    expect(module.frees.filter((pointer) => pointer === overflow?.pointer)).toHaveLength(1);
  });

  it("rewinds the arena when a scoped call throws", () => {
    const { module } = growableModule();
    const runtime = createWasmRuntime(module);
    const abi = module as unknown as Record<string, unknown>;
    let fail = true;
    abi._tn_invoke = (
      _handle: number,
      _name: number,
      _args: number,
      _count: number,
      out: number,
      diag: number,
    ) => {
      const v = new DataView(module.HEAPU8.buffer);
      if (fail) {
        fail = false;
        v.setUint32(diag, 0, true);
        return 1;
      }
      v.setUint32(out, 8, true);
      return 0;
    };
    // 8000 doubles fill the arena without overflowing it, so a rewound arena fits the retry.
    const value = new Float64Array(8000);
    expect(() => runtime.invoke(ref, "fill", [value])).toThrow(/TN_ABI_1/u);
    const mallocs = module.mallocs.length;
    runtime.invoke(ref, "fill", [value]);
    expect(module.mallocs.length).toBe(mallocs);
    expect(module.frees).toHaveLength(0);
  });
});

describe("per-crossing glue on the Wasm bridge", () => {
  /** A module whose invoke answers the handle in `answer` (type|context, index, generation). */
  function answering(answer: number[]) {
    const { module, grow } = growableModule();
    const scratch: number[][] = [];
    (module as unknown as Record<string, unknown>)._tn_invoke = (
      _handle: number,
      _name: number,
      _args: number,
      _count: number,
      out: number,
      diag: number,
    ) => {
      const words = new Uint32Array(module.HEAPU8.buffer);
      // What the engine finds in its output and diagnostic slots before it writes them.
      scratch.push([
        ...words.subarray(out >>> 2, (out + 56) >>> 2),
        words[diag >>> 2] ?? -1,
        words[(diag >>> 2) + 1] ?? -1,
      ]);
      const v = new DataView(module.HEAPU8.buffer);
      v.setUint32(out, 4, true); // KIND.handle
      v.setUint32(out + 16, answer[0] ?? 0, true);
      v.setUint32(out + 20, answer[1] ?? 0, true);
      v.setUint32(out + 24, answer[2] ?? 0, true);
      // Junk the next call must not see.
      v.setUint32(out + 40, 0xdeadbeef, true);
      v.setUint32(diag, 0xdeadbeef, true);
      return 0;
    };
    return { module, grow, scratch, runtime: createWasmRuntime(module) };
  }
  const self: IEngineRef = { key: "5:0:1:1", type: 5 };

  it("borrows a resident slice for one synchronous call and copies external slices", () => {
    const { module, grow } = growableModule();
    const runtime = createWasmRuntime(module);
    const seen: number[][] = [];
    module._tn_invoke = (_h, _name, args, _count, out) => {
      const view = new DataView(module.HEAPU8.buffer);
      const start = view.getUint32(args + 48, true);
      seen.push([start, Number(view.getBigUint64(args + 40, true)), view.getFloat32(start, true)]);
      view.setUint32(out, 8, true);
      return 0;
    };
    const slice = new Float32Array(module.HEAPU8.buffer, 128, 5).subarray(1, 4);
    slice.set([3, 4, 5]);
    runtime.invoke(self, "fromArray", [slice]);
    slice[0] = 6;
    runtime.invoke(self, "fromArray", [slice]);
    grow();
    runtime.invoke(self, "fromArray", [slice]);
    expect(seen.slice(0, 2)).toEqual([
      [132, 3, 3],
      [132, 3, 6],
    ]);
    expect(seen[2]?.[0]).not.toBe(132);
    expect(seen[2]?.slice(1)).toEqual([3, 6]);
    const external = slice.slice();
    structuredClone(external.buffer, { transfer: [external.buffer] });
    expect(() => runtime.invoke(self, "fromArray", [external])).toThrow();
    expect(seen).toHaveLength(3);
  });

  it("reuses the receiver only for a complete handle match", () => {
    const answer = [5, 1, 1];
    const { runtime } = answering(answer);
    expect(runtime.invoke(self, "rotateX", [0])).toBe(self);
    for (const [word, value] of [
      [0, 65541],
      [0, 6],
      [1, 2],
      [2, 2],
    ] as const) {
      answer[word] = value;
      expect(runtime.invoke(self, "clone", [])).not.toBe(self);
      answer[word] = word === 0 ? 5 : 1;
    }
  });

  it("decodes a record with a literal __proto__ key and detached numeric lanes", () => {
    const { module } = growableModule();
    const v = new DataView(module.HEAPU8.buffer);
    module.UTF8ToString = () => "__proto__";
    module._tn_invoke = (_h, _name, _args, _count, out) => {
      v.setUint32(out, 7, true);
      v.setBigUint64(out + 40, 1n, true);
      v.setUint32(out + 48, 128, true);
      v.setUint32(128, 3, true);
      v.setUint32(184, 5, true);
      v.setBigUint64(184 + 40, 2n, true);
      v.setUint32(184 + 48, 256, true);
      return 0;
    };
    module.HEAPF64.set([3, 7], 32);
    const record = createWasmRuntime(module).invoke(self, "read", []);
    module.HEAPF64.fill(0, 32, 34);
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
    expect(record).toStrictEqual({ ["__proto__"]: [3, 7] });
  });

  it("hands every call zeroed output and diagnostic slots, before and after the memory grows", () => {
    const { runtime, grow, scratch } = answering([5, 7, 9]);
    runtime.invoke(self, "updateMatrixWorld", []);
    runtime.invoke(self, "updateMatrixWorld", []);
    grow();
    runtime.invoke(self, "updateMatrixWorld", []);
    expect(scratch).toHaveLength(3);
    for (const seen of scratch) expect(seen.every((word) => word === 0)).toBe(true);
  });

  // The glue a crossing pays, counted: `view()` used to read two `.buffer`s per use (3 uses here) and
  // `alloc` filled its scratch through `HEAPU8.fill`, 466 ns a crossing against 340 with the kept views
  // and the word-store zeroing (PERFORMANCE-LEARNINGS 2026-10-27, bridge glue). Both counts are zero
  // again the moment the views are rebuilt per use, so undoing the lever reds this test.
  it("reads the heap's buffer once a crossing, and zeroes its scratch without a fill", () => {
    const { module } = growableModule();
    let bufferReads = 0;
    let fills = 0;
    const counted = (heap: Uint8Array) =>
      new Proxy(heap, {
        get(target, property) {
          if (property === "buffer") bufferReads += 1;
          if (property === "fill") fills += 1;
          const value = Reflect.get(target, property, target) as unknown;
          return typeof value === "function" ? (value as () => unknown).bind(target) : value;
        },
      });
    module.HEAPU8 = counted(module.HEAPU8) as Uint8Array;
    const runtime = createWasmRuntime(module);
    // The fixture's own `_tn_invoke` answers through one DataView of the heap, per crossing.
    runtime.invoke(self, "updateMatrixWorld", []);
    const readsBefore = bufferReads;
    const fillsBefore = fills;
    for (let crossing = 0; crossing < 50; crossing += 1)
      runtime.invoke(self, "updateMatrixWorld", []);
    expect((bufferReads - readsBefore) / 50).toBeLessThanOrEqual(1);
    expect(fills - fillsBefore).toBe(0);
  });
});

describe("debug bridge ABI observations", () => {
  it("preserves actual off malloc/free/crossing census and reports Uint8 fog bytes on", () => {
    function run(enabled: boolean) {
      vi.stubEnv("TN_DEBUG", enabled ? "1" : "0");
      vi.stubGlobal("__THREENATIVE_DEBUG__", false);
      vi.stubGlobal("location", { search: "" });
      const { module, grow } = growableModule();
      const sets = vi.fn(() => 0);
      module._tn_set = sets;
      const runtime = createWasmRuntime(module);
      const ref = { key: "1:0:1:1", type: 1 };
      runtime.set(ref, "image.data", new Uint8Array(112 * 112 * 4));
      const before = module.mallocs.length;
      for (let i = 0; i < 995; i++) runtime.get(ref, "count");
      expect(module.mallocs.length).toBe(before + 1); // one interned property name
      grow();
      runtime.get(ref, "count");
      return {
        mallocs: module.mallocs,
        frees: module.frees,
        crossings: sets.mock.calls.length,
        debug: runtime.debugTelemetry,
      };
    }
    const off = run(false);
    expect(off.debug).toBeUndefined();
    const on = run(true);
    expect(on.mallocs).toEqual(off.mallocs);
    expect(on.frees).toEqual(off.frees);
    expect(on.crossings).toBe(off.crossings);
    // Typed arrays cross as their own bytes (KIND.bytes), so the fog frame neither widens nor overflows.
    expect(on.debug?.totals).toMatchObject({
      bridgeTypedSourceBytes: 50176,
      bridgeTypedEncodedBytes: 50176,
      wasmGrowthEvents: 1,
      wasmGrowthBytes: 1048576,
    });
    expect(on.debug?.totals).not.toHaveProperty("bridgeOverflowAllocations");
    expect(on.debug?.totals).not.toHaveProperty("bridgeWidenings");
  });

  it("routes bridge totals through the existing browser engine counter reader", () => {
    vi.stubEnv("TN_DEBUG", "1");
    vi.stubGlobal("__tnDebugSources", {});
    const { runtime } = memoryRuntime();
    const get = runtime.get;
    runtime.get = (self, path) => (path === "name" ? "" : get(self, path));
    const engine = defineBrowserClasses(registry, runtime);
    const Object3D = engine.classes.Object3D as new () => { count: number };
    new Object3D();
    const counters = engine.counters();
    expect(counters.bridgeConstructCrossings).toBe(1);
    expect(counters.bridgeWrappersCreated).toBe(1);
    expect(counters.bridgeLiveWrappers).toBe(1);
    expect(
      (globalThis as { __tnDebugSources?: Record<string, { unit: string }> }).__tnDebugSources
        ?.bridgeLiveWrappers?.unit,
    ).toBe("gauge");
    expect(counters.bridgeCrossingMs).toBeGreaterThanOrEqual(0);
    expect(
      (globalThis as { __tnDebugSources?: Record<string, { unit: string }> }).__tnDebugSources
        ?.bridgeCrossingMs?.unit,
    ).toContain("estimated");
  });
});

describe("Wasm memory growth under the bridge", () => {
  // A move, not a change: the counters keep the default attribution the back end always gave them,
  // so a debug report reads the same across the split.
  it("attributes a growth counter with the back end's default caller", () => {
    vi.stubEnv("TN_DEBUG", "1");
    vi.stubGlobal("__tnDebugSources", {});
    const { module, grow } = growableModule();
    const runtime = createWasmRuntime(module);
    runtime.engineReferences?.([{ key: "5:2:7:9", type: 5 }]);
    grow();
    runtime.engineReferences?.([{ key: "6:0:1:2", type: 6 }]);
    const caller = (globalThis as { __tnDebugSources?: Record<string, { caller?: string }> })
      .__tnDebugSources?.wasmGrowthEvents?.caller;
    expect(caller).toBe("browser-backend.ts");
  });
});

describe("shared transform write telemetry", () => {
  it("observes repeated same-value position and quaternion writes without changing their values or crossings", () => {
    function run(debug: "0" | "1" | "writes") {
      vi.stubEnv("TN_DEBUG", debug);
      const { runtime, calls, heap, addresses } = memoryRuntime();
      const get = runtime.get;
      runtime.get = (self, property) => (property === "name" ? "" : get(self, property));
      const browser = defineBrowserClasses(registry, runtime);
      const Object3D = browser.classes.Object3D as new () => {
        position: { set(x: number, y: number, z: number): void };
        quaternion: { set(x: number, y: number, z: number, w: number): void };
      };
      const object = new Object3D();
      const { position, quaternion } = object;
      const start = calls.length;
      const now = vi.spyOn(performance, "now");
      // A game writes every moving transform each frame: the debug count is an integer bump per
      // write, folded into the totals once per `counters()` read, never a recorded observation each.
      const add = vi.spyOn(DebugTelemetry.prototype, "add");
      position.set(5, 6, 7);
      position.set(5, 6, 7);
      quaternion.set(1, 2, 3, 4);
      quaternion.set(1, 2, 3, 4);
      expect(now).not.toHaveBeenCalled();
      expect(add.mock.calls.map(([name]) => name)).not.toContain("sharedTransformWrites");
      expect(add.mock.calls.map(([name]) => name)).not.toContain("unchangedSharedTransformWrites");
      now.mockRestore();
      add.mockRestore();
      const writes = calls.slice(start);
      const base = addresses.get(engineKey(object)) ?? 0;
      const values = [
        ...heap.subarray(base / 8, base / 8 + 3),
        ...heap.subarray((base + 128) / 8, (base + 128) / 8 + 4),
      ];
      return { values, writes, counters: browser.counters() };
    }
    const off = run("0");
    // Plain debug skips the per-write hook: 24,576 writes a frame at 4,096 moving instances kept
    // PRD-769's web L2 debug cost over budget. `tnDebug=writes` asks for the counts.
    const debug = run("1");
    const on = run("writes");
    expect(off.values).toEqual([5, 6, 7, 1, 2, 3, 4]);
    for (const arm of [debug, on]) {
      expect(arm.values).toEqual(off.values);
      expect(arm.writes).toEqual(off.writes);
    }
    expect(off.counters).not.toHaveProperty("sharedTransformWrites");
    expect(debug.counters).not.toHaveProperty("sharedTransformWrites");
    expect(debug.counters).toHaveProperty("bridgeCrossings");
    expect(on.counters).toMatchObject({
      sharedTransformWrites: 14,
      unchangedSharedTransformWrites: 7,
    });
  });
});

describe("typed-array ABI bytes", () => {
  it("keeps a fog-sized Uint8Array in the scratch arena without widening", () => {
    const { module } = growableModule();
    const runtime = createWasmRuntime(module);
    const source = new Uint8Array(50180);
    source.fill(173);
    const fog = source.subarray(2, 50178);
    let seen: unknown;
    Reflect.set(module, "_tn_set", (_self: number, _name: number, at: number) => {
      const view = new DataView(module.HEAPU8.buffer);
      const pointer = view.getUint32(at + 48, true);
      seen = {
        kind: view.getUint32(at, true),
        count: Number(view.getBigUint64(at + 40, true)),
        bytes: [...module.HEAPU8.subarray(pointer, pointer + fog.byteLength)],
      };
      return 0;
    });
    runtime.set({ key: "5:2:7:9", type: 5 }, "image.data", new Uint8Array());
    const before = module.mallocs.length;
    runtime.set({ key: "5:2:7:9", type: 5 }, "image.data", fog);
    expect(seen).toEqual({ kind: 9, count: 50176, bytes: [...fog] });
    expect(module.mallocs.slice(before)).toEqual([]);
  });

  it.each([
    Int8Array,
    Uint8Array,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
  ])("preserves %s element type and sliced bytes", (Scalar) => {
    const { module } = growableModule();
    const runtime = createWasmRuntime(module);
    const array = new Scalar([0, 1, 7, 0]).subarray(1, 3);
    let seen: unknown;
    const strings = new Map<number, string>();
    Reflect.set(module, "stringToUTF8", (value: string, pointer: number) =>
      strings.set(pointer, value),
    );
    Reflect.set(module, "_tn_set", (_self: number, _name: number, at: number) => {
      const view = new DataView(module.HEAPU8.buffer);
      const pointer = view.getUint32(at + 48, true);
      seen = [
        view.getUint32(at, true),
        strings.get(view.getUint32(at + 32, true)),
        Number(view.getBigUint64(at + 40, true)),
        [...module.HEAPU8.subarray(pointer, pointer + array.byteLength)],
      ];
      return 0;
    });
    runtime.set({ key: "5:2:7:9", type: 5 }, "array", array);
    expect(seen).toEqual([
      9,
      Scalar.name,
      2,
      [...new Uint8Array(array.buffer, array.byteOffset, array.byteLength)],
    ]);
  });
});

describe("RTS immutable shape mirrors", () => {
  function setup() {
    const { runtime, calls } = memoryRuntime();
    const read = runtime.get;
    const values = new Map<string, unknown>();
    let capacity = 32;
    const matrix = runtime.construct("BufferAttribute", []);
    const color = runtime.construct("BufferAttribute", []);
    runtime.get = (ref, key) => {
      if (key === "__address") return read(ref, key);
      calls.push(`get ${key}`);
      if (key === "itemSize") return 16;
      if (key === "instanceMatrix") return matrix;
      if (key === "instanceColor") return (values.get(key) as never) ?? null;
      if (key === "count") return capacity;
      return null;
    };
    runtime.set = (_ref, key, value) => {
      calls.push(`set ${key}`);
      if (key === "count") {
        if (!Number.isInteger(value) || Number(value) < 0) throw new Error("invalid count");
        capacity = Number(value);
      }
      values.set(key, value);
    };
    runtime.invoke = (_ref, method) => {
      calls.push(`invoke ${method}`);
      if (method === "setColorAt") values.set("instanceColor", color);
      if (method === "copy") {
        capacity = 12;
        values.set("instanceColor", null);
      }
      return null;
    };
    const { classes } = defineBrowserClasses(registry, runtime);
    return { classes, calls };
  }

  it("keeps itemSize through range and usage changes", () => {
    const { classes, calls } = setup();
    const attr = new (
      classes.BufferAttribute as new () => {
        itemSize: number;
        setUsage(n: number): void;
        clearUpdateRanges(): void;
        addUpdateRange(s: number, c: number): void;
      }
    )();
    expect(attr.itemSize).toBe(16);
    attr.setUsage(35048);
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, 16);
    calls.length = 0;
    expect(attr.itemSize).toBe(16);
    expect(calls).toEqual([]);
  });

  it("keeps instance members and validated count through hot calls, invalidating copy and replacement", () => {
    const { classes, calls } = setup();
    const Mesh = classes.InstancedMesh as new () => {
      count: number;
      instanceMatrix: object;
      instanceColor: object | null;
      setMatrixAt(i: number, m: object): void;
      setColorAt(i: number, c: object): void;
      computeBoundingSphere(): void;
      copy(o: object): void;
    };
    const mesh = new Mesh();
    const matrix = mesh.instanceMatrix;
    expect(mesh.count).toBe(32);
    expect(mesh.instanceColor).toBeNull();
    mesh.setColorAt(0, {});
    const color = mesh.instanceColor;
    expect(color).not.toBeNull();
    mesh.count = 7;
    mesh.setMatrixAt(0, {});
    mesh.computeBoundingSphere();
    calls.length = 0;
    expect(mesh.count).toBe(7);
    expect(mesh.instanceMatrix).toBe(matrix);
    expect(mesh.instanceColor).toBe(color);
    expect(calls).toEqual([]);
    expect(() => {
      mesh.count = -1;
    }).toThrow();
    expect(mesh.count).toBe(7);
    const replacement = new (classes.BufferAttribute as new () => object)();
    mesh.instanceMatrix = replacement;
    expect(mesh.instanceMatrix).toBe(replacement);
    mesh.copy(new Mesh());
    expect(mesh.count).toBe(12);
    expect(mesh.instanceColor).toBeNull();
  });

  it("reads the count of a batch's detail levels live once the engine fills them", () => {
    const { classes, calls } = setup();
    const Mesh = classes.InstancedMesh as new () => {
      count: number;
      __tnInstancedLodAttach(children: object[]): void;
    };
    const batch = new Mesh();
    const level = new Mesh();
    level.count = 0;
    expect(level.count).toBe(0);
    batch.__tnInstancedLodAttach([level]);
    calls.length = 0;
    // The engine's sort writes the level's count each time the camera moves: every read has to ask.
    void level.count;
    void level.count;
    expect(calls).toEqual(["get count", "get count"]);
    void batch.count;
    void batch.count;
    expect(calls.length).toBe(3);
  });
});

it("keeps plain numeric arrays as ABI doubles", () => {
  const { module } = growableModule();
  const runtime = createWasmRuntime(module);
  let seen: unknown;
  Reflect.set(module, "_tn_set", (_self: number, _name: number, at: number) => {
    const view = new DataView(module.HEAPU8.buffer);
    const pointer = view.getUint32(at + 48, true);
    seen = [view.getUint32(at, true), [...module.HEAPF64.subarray(pointer / 8, pointer / 8 + 2)]];
    return 0;
  });
  runtime.set({ key: "5:2:7:9", type: 5 }, "array", [1.25, -3.5]);
  expect(seen).toEqual([5, [1.25, -3.5]]);
});

describe("updateMatrix direct export", () => {
  // The three idiom for instancing: a helper Object3D, `updateMatrix()`, then `setMatrixAt` per instance.
  // Through the generic invoke that is a named lookup and a marshalled call per instance (4,096
  // instances cost about 4.5 ms a frame on the web); the engine's direct export composes the same matrix.
  it("takes the runtime's direct updateMatrix, not the generic invoke", () => {
    const { runtime, calls } = memoryRuntime();
    const direct: IEngineRef[] = [];
    runtime.updateMatrix = (self) => {
      direct.push(self);
    };
    const { classes } = defineBrowserClasses(registry, runtime);
    const object = new (classes.Object3D as new () => { updateMatrix(): void })();
    calls.length = 0;
    expect(object.updateMatrix()).toBeUndefined();
    expect(calls).not.toContain("invoke updateMatrix");
    expect(direct).toHaveLength(1);
  });

  it("keeps the generic invoke when the runtime has no direct export", () => {
    const { runtime, calls } = memoryRuntime();
    const { classes } = defineBrowserClasses(registry, runtime);
    const object = new (classes.Object3D as new () => { updateMatrix(): void })();
    calls.length = 0;
    object.updateMatrix();
    expect(calls).toContain("invoke updateMatrix");
  });
});

describe("questions of plain geometry on the browser back end", () => {
  // A game asks whether each man is in view and whether a shot meets a wall, hundreds of times a frame.
  const setup = () => {
    const memory = memoryRuntime();
    const { runtime, calls } = memory;
    const get = runtime.get.bind(runtime);
    runtime.get = (self, property) => {
      if (property !== "origin" && property !== "direction") return get(self, property);
      const ref = runtime.construct("Vector3", []);
      memory.addresses.set(
        ref.key,
        (memory.addresses.get(self.key) as number) + (property === "origin" ? 0 : 24),
      );
      return ref;
    };
    const { classes } = defineBrowserClasses(registry, runtime);
    const make = <T>(name: string, ...args: unknown[]): T =>
      new (classes[name] as unknown as new (...values: unknown[]) => T)(...args);
    const asked = () => calls.filter((call) => /^(invoke|get|set) /u.test(call));
    return { asked, calls, make };
  };
  const camera = new PerspectiveCamera(60, 1.5, 0.1, 100);
  const view = new Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    new Matrix4().makeTranslation(1, -2, -9),
  );
  const points = Array.from({ length: 60 }, (_, i) => [
    Math.sin(i) * 14,
    Math.cos(i * 1.7) * 9,
    (i % 12) * 4 - 20,
  ]) as [number, number, number][];

  it("tests spheres, boxes and points against a frustum without a crossing, as three does", () => {
    const { asked, calls, make } = setup();
    const three = new Frustum().setFromProjectionMatrix(view, WebGPUCoordinateSystem);
    const frustum = make<Frustum>("Frustum");
    const matrix = make<Matrix4>("Matrix4").fromArray(view.elements);
    frustum.setFromProjectionMatrix(matrix, WebGPUCoordinateSystem);
    const before = asked().length;
    const answers = points.map(([x, y, z]) => {
      const at = make<Vector3>("Vector3", x, y, z);
      const to = make<Vector3>("Vector3", x + 1, y + 2, z + 1);
      return [
        frustum.intersectsSphere(make<Sphere>("Sphere", at, 1.5)),
        frustum.intersectsBox(make<Box3>("Box3", at, to)),
        frustum.containsPoint(at),
      ];
    });
    expect(asked()).toHaveLength(before);
    const expected = points.map(([x, y, z]) => {
      const at = new Vector3(x, y, z);
      return [
        three.intersectsSphere(new Sphere(at, 1.5)),
        three.intersectsBox(new Box3(at, new Vector3(x + 1, y + 2, z + 1))),
        three.containsPoint(at),
      ];
    });
    expect(answers).toEqual(expected);
    expect(new Set(answers.map(([sphere]) => sphere)).size).toBe(2);
    // Planes the engine copied from another frustum are the engine's to answer for.
    frustum.copy(make<Frustum>("Frustum"));
    frustum.containsPoint(make<Vector3>("Vector3"));
    expect(calls.at(-1)).toBe("invoke containsPoint");
  });

  it("casts a ray at boxes and spheres without a crossing, as three does", () => {
    const { asked, make } = setup();
    const three = new Ray(new Vector3(0, 0, -30), new Vector3(0.1, 0.05, 1).normalize());
    const ray = make<Ray>("Ray");
    ray.origin.set(0, 0, -30);
    ray.direction.set(three.direction.x, three.direction.y, three.direction.z);
    const before = asked().length;
    const list = (hit: Vector3 | null) => (hit === null ? null : [hit.x, hit.y, hit.z]);
    const cast = (
      caster: Ray,
      vector: (x: number, y: number, z: number) => Vector3,
      native: boolean,
    ) =>
      points.map(([x, y, z]) => {
        const [min, max] = [vector(x / 4, y / 4, z), vector(x / 4 + 5, y / 4 + 5, z + 5)];
        const box = native ? make<Box3>("Box3", min, max) : new Box3(min, max);
        const ball = native ? make<Sphere>("Sphere", min, 4) : new Sphere(min, 4);
        return [
          list(caster.intersectBox(box, vector(0, 0, 0))),
          caster.intersectsBox(box),
          list(caster.intersectSphere(ball, vector(0, 0, 0))),
          caster.intersectsSphere(ball),
          list(caster.at(z, vector(0, 0, 0))),
        ];
      });
    const answers = cast(ray, (x, y, z) => make<Vector3>("Vector3", x, y, z), true);
    expect(asked()).toHaveLength(before);
    expect(answers).toEqual(cast(three, (x, y, z) => new Vector3(x, y, z), false));
    expect(new Set(answers.map(([, meets]) => meets)).size).toBe(2);
  });
});
