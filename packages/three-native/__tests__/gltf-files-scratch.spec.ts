import { describe, expect, it, vi } from "vitest";
import { gltfOf } from "../src/browser-abi-types.js";

// gltfOf stages each side file twice: a scratch copy the facade allocates, then the engine's own copy
// (tnw_web_gltf_file). The scratch is dead once that call returns, so it must not pile up across files.
describe("gltfOf side-file scratch", () => {
  const MB = 1024 * 1024;

  function harness({ fileStatus = 0, resident = 0, probe = true } = {}) {
    const heap = new Uint8Array(8 * MB);
    let live = 0;
    const stack: number[] = [];
    let next = 8;
    const allocSizes: number[] = [];
    const alloc = (size: number): number => {
      allocSizes.push(size);
      stack.push(size);
      live += size;
      const pointer = next;
      next += 8;
      return pointer;
    };
    const scoped = <T>(work: () => T): T => {
      const mark = stack.length;
      try {
        return work();
      } finally {
        while (stack.length > mark) live -= stack.pop() as number;
      }
    };
    const liveAtFileCall: number[] = [];
    const fileCalls: number[][] = [];
    const allocsAtFileCall: number[][] = [];
    const clear = vi.fn(() => 0);
    const abi = {
      HEAPU8: heap,
      lengthBytesUTF8: (text: string) => text.length,
      stringToUTF8: () => {},
      UTF8ToString: () => "",
      _tnw_web_load_error: () => 0,
      _tnw_web_gltf_files_clear: clear,
      ...(probe ? { _tnw_web_has_decoded_image: () => resident } : {}),
      _tnw_web_gltf_file: (name: number, copy: number, size: number, immutable: number) => {
        liveAtFileCall.push(live);
        fileCalls.push([name, copy, size, immutable]);
        allocsAtFileCall.push([...allocSizes]);
        return fileStatus;
      },
      _tnw_web_load_gltf: (
        _c: number,
        _d: number,
        _n: number,
        _o: number,
        _cap: number,
        count: number,
      ) => {
        new DataView(heap.buffer).setUint32(count, 1, true);
        return 0;
      },
    };
    const gltf = gltfOf(abi as never, 1, { scoped, alloc, keyOf: () => ({}) as never });
    return { gltf, liveAtFileCall, fileCalls, allocsAtFileCall, clear, live: () => live };
  }

  it("frees each file's scratch right after the engine copies it", () => {
    const { gltf, liveAtFileCall, clear, live } = harness();
    const files = new Map(["a.png", "b.png", "c.png"].map((uri) => [uri, new Uint8Array(4 * MB)]));
    gltf.loadGltf?.(new Uint8Array(16), files);
    expect(liveAtFileCall).toHaveLength(3);
    // One 4 MB file plus its name at a time, not 4, 8 and 12 MB.
    for (const seen of liveAtFileCall) expect(seen).toBeLessThanOrEqual(4 * MB + 64);
    expect(live()).toBe(0);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  // PRD-964 AC-1: a cooked image the engine already holds is staged as a marker — pointer 0, size 0,
  // flag 1 — so the loader adopts the resident TextureSource and the page copies no bytes at all.
  it("stages a resident image as pointer 0, size 0, flag 1, reserving no heap for its bytes", () => {
    const { gltf, fileCalls, allocsAtFileCall, liveAtFileCall, live } = harness();
    const uri = "shared/images/0123456789abcdef.uastc.ktx2";
    gltf.loadGltf?.(new Uint8Array(16), new Map([[uri, new Uint8Array(0)]]), new Set([uri]));
    expect(fileCalls.map(([, copy, size, immutable]) => [copy, size, immutable])).toEqual([
      [0, 0, 1],
    ]);
    // Only the uri's name is on the heap: no scratch copy of an image the engine already holds.
    expect(liveAtFileCall[0]).toBe(uri.length + 1);
    expect(allocsAtFileCall[0]).toEqual([uri.length + 1]);
    expect(live()).toBe(0);
  });

  // A whole file the page did fetch is marker-immutable but still copied once for the engine.
  it("stages fetched cooked bytes with flag 1 and a real copy", () => {
    const { gltf, fileCalls, allocsAtFileCall } = harness();
    const uri = "shared/images/0123456789abcdef.uastc.ktx2";
    gltf.loadGltf?.(new Uint8Array(16), new Map([[uri, new Uint8Array(6)]]), new Set([uri]));
    expect(fileCalls.map(([, , size, immutable]) => [size, immutable])).toEqual([[6, 1]]);
    expect(allocsAtFileCall[0]).toEqual([uri.length + 1, 6]);
  });

  // The engine can release the last reference between the page's probe and its staging; the sentinel
  // lets the loader fetch the image and load again instead of failing the model.
  it("reports an evicted resident image by its sentinel and still clears the staged files", () => {
    const { gltf, clear } = harness({ fileStatus: 2, resident: 1 });
    const uri = "shared/images/0123456789abcdef.uastc.ktx2";
    expect(() =>
      gltf.loadGltf?.(new Uint8Array(16), new Map([[uri, new Uint8Array(0)]]), new Set([uri])),
    ).toThrow("TN_WASM_GLTF_IMAGE_EVICTED");
    expect(clear).toHaveBeenCalledTimes(1);
  });

  // PRD-964: the probe the loader asks before it fetches. Absent from an old module, so it stays optional.
  it("answers whether the engine holds a cooked image, and is absent without the export", () => {
    const resident = harness({ resident: 1 });
    expect(resident.gltf.hasDecodedImage?.("shared/images/0123456789abcdef.uastc.ktx2")).toBe(true);
    expect(resident.live()).toBe(0);
    expect(harness({ resident: 0 }).gltf.hasDecodedImage?.("shared/images/x.uastc.ktx2")).toBe(
      false,
    );
    expect(harness({ probe: false }).gltf.hasDecodedImage).toBeUndefined();
  });
});

// PRD-762: a cooked model keeps each LOD level as a named scene (`fir_lod1`). The engine hands back the
// default scene, the clips, then every scene; reading only the first handle as a scene lost every
// level, and the forest drew 202 M triangles at LOD0 on the default engine.
describe("gltfOf scenes", () => {
  it("splits the default scene, the clips and every scene", () => {
    const heap = new Uint8Array(1024);
    const abi = {
      HEAPU8: heap,
      UTF8ToString: () => "",
      _tnw_web_load_error: () => 0,
      _tnw_web_load_gltf: (...args: number[]) => {
        const view = new DataView(heap.buffer);
        view.setUint32(args[5] as number, 4, true);
        view.setUint32(args[6] as number, 2, true);
        return 0;
      },
    };
    let next = 16;
    const alloc = (size: number): number => {
      const pointer = next;
      next += Math.max(8, size);
      return pointer;
    };
    const gltf = gltfOf(abi as never, 1, {
      scoped: (work) => work(),
      alloc,
      keyOf: (pointer: number) => ({ key: String(pointer) }) as never,
    });
    const loaded = gltf.loadGltf?.(new Uint8Array(16), undefined);
    const out = Number((loaded?.scene as unknown as { key: string }).key);
    const at = (i: number) => String(out + i * 12);
    expect(
      (loaded?.animations ?? []).map((ref) => (ref as unknown as { key: string }).key),
    ).toEqual([at(1)]);
    expect((loaded?.scenes ?? []).map((ref) => (ref as unknown as { key: string }).key)).toEqual([
      at(2),
      at(3),
    ]);
  });
});

// PRD-860: with the loader-thread exports, the load returns at once and hands the model over once the
// engine reports the ticket done; the main thread never waits inside the parse.
describe("gltfOf loader thread", () => {
  it("wakes on the ticket and shares the model only once the engine is done", async () => {
    const heap = new Uint8Array(new SharedArrayBuffer(1024));
    const address = 4;
    const words = new Int32Array(heap.buffer);
    let next = 8;
    const calls: string[] = [];
    const abi = {
      HEAPU8: heap,
      lengthBytesUTF8: (text: string) => text.length,
      stringToUTF8: () => {},
      UTF8ToString: () => "",
      _tnw_web_load_error: () => 0,
      _tnw_web_gltf_files_clear: () => 0,
      _tnw_web_gltf_file: () => 0,
      _tnw_web_load_gltf: () => {
        calls.push("sync");
        return 1;
      },
      _tnw_web_load_gltf_begin: (_data: number, size: number) => {
        calls.push(`begin:${String(size)}`);
        return 7;
      },
      _tnw_web_load_gltf_completion: () => address,
      _tnw_web_load_gltf_done: (ticket: number) => (ticket === 7 ? Atomics.load(words, 1) : 0),
      _tnw_web_load_gltf_finish: (
        _c: number,
        ticket: number,
        out: number,
        _cap: number,
        count: number,
        scenes: number,
      ) => {
        calls.push(`finish:${String(ticket)}`);
        // The default scene, one clip, then the file's two scenes.
        new DataView(heap.buffer).setUint32(count, 4, true);
        new DataView(heap.buffer).setUint32(scenes, 2, true);
        return out > 0 ? 0 : 1;
      },
    };
    const alloc = (size: number): number => {
      const pointer = next;
      next += Math.max(8, size);
      return pointer;
    };
    const gltf = gltfOf(abi as never, 1, {
      alloc,
      keyOf: (pointer) => ({ pointer }) as never,
      scoped: (work) => work(),
    });

    const loading = gltf.loadGltfAsync?.(new Uint8Array(16));
    expect(loading).toBeInstanceOf(Promise);
    expect(calls).toEqual(["begin:16"]);
    Atomics.store(words, 1, 1);
    expect(Atomics.notify(words, 1)).toBe(1);
    const model = await loading;
    expect(calls).toEqual(["begin:16", "finish:7"]);
    expect(model?.animations).toHaveLength(1);
    expect(model?.scenes).toHaveLength(2);
  });

  it("gives the browser the pictures inside a GLB, and leaves a refused one to the engine's decoder", async () => {
    const encoder = new TextEncoder();
    const json = JSON.stringify({
      bufferViews: [
        { buffer: 0, byteLength: 4 },
        { buffer: 0, byteLength: 4, byteOffset: 4 },
        { buffer: 0, byteLength: 4, byteOffset: 8 },
      ],
      images: [
        { uri: "beside.png" },
        { bufferView: 0, mimeType: "image/jpeg" },
        { bufferView: 1, mimeType: "image/ktx2" },
        { bufferView: 2, mimeType: "image/png" },
      ],
    });
    const text = encoder.encode(json.padEnd(Math.ceil(json.length / 4) * 4));
    const glb = new Uint8Array(20 + text.length + 8 + 12);
    const words = new DataView(glb.buffer);
    [0x46546c67, 2, glb.length, text.length, 0x4e4f534a].forEach((word, i) =>
      words.setUint32(i * 4, word, true),
    );
    glb.set(text, 20);
    words.setUint32(20 + text.length, 12, true);
    glb.set(encoder.encode("goodktx2bad!"), 28 + text.length);

    const heap = new Uint8Array(new SharedArrayBuffer(64 * 1024));
    const taken: number[][] = [];
    const calls: string[] = [];
    let next = 8;
    const abi = {
      HEAPU8: heap,
      wasmMemory: { buffer: heap.buffer },
      UTF8ToString: () => "",
      _tnw_web_load_error: () => 0,
      _tnw_web_load_gltf: () => 1,
      _tnw_web_gltf_image: (...image: number[]) => {
        taken.push(image);
        return 0;
      },
      _tnw_web_gltf_files_clear: () => calls.push("clear"),
      _tnw_web_load_gltf_begin: () => calls.push(`begin after ${String(taken.length)}`) && 1,
      _tnw_web_load_gltf_completion: () => 16,
      _tnw_web_load_gltf_done: () => 1,
      _tnw_web_load_gltf_finish: () => 0,
      tnImages: undefined as Map<number, unknown> | undefined,
    };
    const decoded: string[] = [];
    vi.stubGlobal("createImageBitmap", async (blob: Blob, options: ImageBitmapOptions) => {
      expect(options).toEqual({ premultiplyAlpha: "none" });
      const content = await blob.text();
      decoded.push(`${blob.type} ${content}`);
      if (content === "bad!") throw new DOMException("no picture", "InvalidStateError");
      return { height: 3, width: 2 };
    });
    const gltf = gltfOf(abi as never, 1, {
      alloc: (size) => {
        next += Math.max(8, size);
        return next;
      },
      keyOf: (pointer) => ({ pointer }) as never,
      scoped: (work) => work(),
    });
    await gltf.loadGltfAsync?.(glb);
    vi.unstubAllGlobals();
    expect(decoded).toEqual(["image/jpeg good", "image/png bad!"]);
    const [id] = [...(abi.tnImages?.keys() ?? [])];
    expect(taken).toEqual([[1, id, 2, 3]]);
    expect(calls).toEqual(["begin after 1", "clear"]);
  });

  it("waits on the right word when the engine's memory is past 2 GB", async () => {
    // A pointer comes back from Wasm as a signed i32, so an address past 2 GB is negative: every model
    // of a large game failed with `Invalid atomic access index` from 0.3.37 to 0.3.43.
    const heap = new Uint8Array(new SharedArrayBuffer(1024));
    let done = 0;
    let next = 8;
    const waited: number[] = [];
    const waitAsync = Object.getOwnPropertyDescriptor(Atomics, "waitAsync");
    Object.defineProperty(Atomics, "waitAsync", {
      configurable: true,
      value: (_words: Int32Array, index: number) => {
        waited.push(index);
        done = 1;
        return { async: false, value: "ok" };
      },
    });
    try {
      const gltf = gltfOf(
        {
          HEAPU8: heap,
          _tnw_web_load_error: () => 0,
          _tnw_web_gltf_files_clear: () => 0,
          _tnw_web_gltf_file: () => 0,
          _tnw_web_load_gltf: () => 1,
          _tnw_web_load_gltf_begin: () => 7,
          _tnw_web_load_gltf_completion: () => (2 ** 31 + 64) | 0,
          _tnw_web_load_gltf_done: () => done,
          _tnw_web_load_gltf_finish: (
            _c: number,
            _ticket: number,
            _out: number,
            _cap: number,
            count: number,
            scenes: number,
          ) => {
            new DataView(heap.buffer).setUint32(count, 1, true);
            new DataView(heap.buffer).setUint32(scenes, 1, true);
            return 0;
          },
        } as never,
        1,
        {
          alloc: (size: number) => {
            const pointer = next;
            next += Math.max(8, size);
            return pointer;
          },
          keyOf: (pointer) => ({ pointer }) as never,
          scoped: (work) => work(),
        },
      );
      await gltf.loadGltfAsync?.(new Uint8Array(16));
      expect(waited).toEqual([(2 ** 31 + 64) / 4]);
    } finally {
      if (waitAsync === undefined) Reflect.deleteProperty(Atomics, "waitAsync");
      else Object.defineProperty(Atomics, "waitAsync", waitAsync);
    }
  });

  it("polls the ticket where Atomics.waitAsync is missing instead of parsing on the main thread", async () => {
    const heap = new Uint8Array(new SharedArrayBuffer(1024));
    const words = new Int32Array(heap.buffer);
    let next = 8;
    const calls: string[] = [];
    const abi = {
      HEAPU8: heap,
      lengthBytesUTF8: (text: string) => text.length,
      stringToUTF8: () => {},
      UTF8ToString: () => "",
      _tnw_web_load_error: () => 0,
      _tnw_web_gltf_files_clear: () => 0,
      _tnw_web_gltf_file: () => 0,
      _tnw_web_load_gltf: () => {
        calls.push("sync");
        return 1;
      },
      _tnw_web_load_gltf_begin: () => {
        calls.push("begin");
        return 7;
      },
      _tnw_web_load_gltf_completion: () => 4,
      _tnw_web_load_gltf_done: () => Atomics.load(words, 1),
      _tnw_web_load_gltf_finish: (
        _c: number,
        _ticket: number,
        out: number,
        _cap: number,
        count: number,
        scenes: number,
      ) => {
        calls.push("finish");
        new DataView(heap.buffer).setUint32(count, 1, true);
        new DataView(heap.buffer).setUint32(scenes, 1, true);
        return out > 0 ? 0 : 1;
      },
    };
    const waitAsync = Object.getOwnPropertyDescriptor(Atomics, "waitAsync");
    Reflect.deleteProperty(Atomics, "waitAsync");
    try {
      const gltf = gltfOf(abi as never, 1, {
        alloc: (size: number) => {
          const pointer = next;
          next += Math.max(8, size);
          return pointer;
        },
        keyOf: (pointer) => ({ pointer }) as never,
        scoped: (work) => work(),
      });
      const loading = gltf.loadGltfAsync?.(new Uint8Array(16));
      expect(loading).toBeInstanceOf(Promise);
      setTimeout(() => Atomics.store(words, 1, 1), 10);
      await loading;
      expect(calls).toEqual(["begin", "finish"]);
    } finally {
      if (waitAsync !== undefined) Object.defineProperty(Atomics, "waitAsync", waitAsync);
    }
  });

  it("reaches a ticket and scratch in memory that a worker grew after the last view refresh", async () => {
    const memory = new WebAssembly.Memory({ initial: 1, maximum: 4, shared: true });
    const stale = new Uint8Array(memory.buffer);
    memory.grow(1);
    // Everything the engine hands out now lies past the end of the view that this thread holds.
    const words = new Int32Array(memory.buffer);
    const completion = stale.byteLength + 16;
    let next = stale.byteLength + 64;
    const side = new Uint8Array([1, 2, 3, 4]);
    const abi = {
      HEAPU8: stale,
      HEAPF64: new Float64Array(stale.buffer),
      wasmMemory: memory,
      lengthBytesUTF8: (text: string) => text.length,
      stringToUTF8: () => {},
      UTF8ToString: () => "",
      _tnw_web_load_error: () => 0,
      _tnw_web_gltf_files_clear: () => 0,
      _tnw_web_gltf_file: () => 0,
      _tnw_web_load_gltf: () => 1,
      _tnw_web_load_gltf_begin: () => 7,
      _tnw_web_load_gltf_completion: () => completion,
      _tnw_web_load_gltf_done: () => Atomics.load(words, completion / 4),
      _tnw_web_load_gltf_finish: (
        _c: number,
        _ticket: number,
        _out: number,
        _cap: number,
        count: number,
        scenes: number,
      ) => {
        new DataView(memory.buffer).setUint32(count, 1, true);
        new DataView(memory.buffer).setUint32(scenes, 1, true);
        return 0;
      },
    };
    const gltf = gltfOf(abi as never, 1, {
      alloc: (size: number) => {
        const pointer = next;
        next += Math.ceil(Math.max(8, size) / 8) * 8;
        return pointer;
      },
      keyOf: (pointer) => ({ pointer }) as never,
      scoped: (work) => work(),
    });
    const loading = gltf.loadGltfAsync?.(
      new Uint8Array(16),
      new Map([["side.bin", side]]) as never,
    );
    setTimeout(() => {
      Atomics.store(words, completion / 4, 1);
      Atomics.notify(words, completion / 4);
    }, 5);
    expect((await loading)?.scenes).toHaveLength(1);
  });
});
