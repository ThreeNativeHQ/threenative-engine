// Numeric parity runs over the real Wasm module in tests/browser-backend-smoke.ts.
import { expect, it, vi } from "vitest";
import { defineObjectSurface } from "../src/object-surface.js";

it("forwards computeTangents once and reports a missing input only when the engine signals it", () => {
  const invoke = vi.fn<() => false | undefined>().mockReturnValueOnce(false);
  class Geometry {
    computeTangents() {
      return invoke();
    }
  }
  defineObjectSurface({ bufferGeometry: Geometry, geometries: [], materials: [] });
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const geometry = new Geometry();
    expect(geometry.computeTangents()).toBeUndefined();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("computeTangents() failed"));
    expect(geometry.computeTangents()).toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(2);
  } finally {
    error.mockRestore();
  }
});
