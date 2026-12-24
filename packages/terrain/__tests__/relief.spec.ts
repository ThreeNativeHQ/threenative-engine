import { expect, it, vi } from "vitest";
import { bakeRelief } from "../src/cook/relief.js";
import * as webgpu from "../src/runtime/relief-webgpu.js";
import { checkRelief, loadRelief, reliefAtlas, reliefGrids } from "../src/runtime/relief.js";

const field = {
  resolution: 2,
  size: 20,
  heights: [0, 2, 5, 6],
  massif: {
    columns: 2,
    rows: 3,
    spacing: 4,
    offset: 7,
    heights: Buffer.from(new Int16Array([0, 100, -3, 40, 0, 50]).buffer).toString("base64"),
  },
};

it("loads both rectangles byte-for-byte and falls back on a missing, stale or corrupt sidecar", async () => {
  const { bytes, relief } = await bakeRelief(field, "cpu");
  expect(bytes.byteLength).toBe(10 * 8);
  const source = { ...field, relief };
  const fetchFile = async () => new Response(bytes);
  const expected = reliefAtlas(field);
  await loadRelief(source, fetchFile);
  expect(reliefAtlas(source)).toEqual(expected);
  expect(reliefAtlas(source)).toBe(reliefAtlas(source));
  for (const [input, read] of [
    [{ ...source, size: 21 }, fetchFile],
    [{ ...source }, async () => new Response(new Uint8Array(80))],
    [
      { ...source },
      async () => {
        throw new Error("offline");
      },
    ],
  ] as const) {
    await loadRelief(input, read);
    expect(reliefAtlas(input)).not.toBe(reliefAtlas(input));
    expect(reliefAtlas(input)).toEqual(reliefAtlas({ ...input }));
  }
});

it("rejects wrong same-length accelerator output", () => {
  const pixels = new Uint16Array(40);
  expect(() => checkRelief(reliefGrids(field), pixels, 0)).toThrow(/mismatch/);
});

it("falls back on missing CUDA, but an explicit CUDA request fails", () => {
  vi.stubEnv("TN_RELIEF_CUDA", "/nonexistent/tn-relief");
  try {
    expect(bakeRelief(field)).toEqual(bakeRelief(field, "cpu"));
    expect(() => bakeRelief(field, "cuda")).toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("keeps the original relief when the GPU adapter is unavailable", async () => {
  const requestAdapter = vi.fn(async () => null);
  vi.stubGlobal("navigator", { gpu: { requestAdapter } });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await loadRelief(field, async () => {
      throw new Error("offline");
    });
    expect(requestAdapter).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    expect(reliefAtlas(field)).toEqual(reliefAtlas({ ...field }));
  } finally {
    warn.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("rebuilds on the GPU without downloading the baked atlas", async () => {
  const { bytes, relief } = bakeRelief(field, "cpu");
  const packed = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
  vi.stubGlobal("navigator", { gpu: {} });
  const gpu = vi.spyOn(webgpu, "gpuRelief").mockResolvedValue(packed);
  const fetchFile = vi.fn(async () => new Response(bytes));
  try {
    const source = { ...field, relief };
    await loadRelief(source, fetchFile);
    expect(gpu).toHaveBeenCalledOnce();
    expect(fetchFile).not.toHaveBeenCalled();
    expect(reliefAtlas(source)).toEqual(reliefAtlas({ ...field }));
    // A GPU that fails leaves the file as the source.
    gpu.mockRejectedValue(new Error("lost"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await loadRelief({ ...source }, fetchFile);
    expect(fetchFile).toHaveBeenCalledOnce();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
