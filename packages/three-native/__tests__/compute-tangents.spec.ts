// PRD-961: the shared computeTangents answers what upstream three's does, vertex for vertex.
import { BoxGeometry, BufferAttribute, PlaneGeometry, SphereGeometry } from "three";
import { describe, expect, it, vi } from "vitest";

import { makeComputeTangents } from "../src/compute-tangents.js";

const computeTangents = makeComputeTangents(BufferAttribute);

describe("computeTangents", () => {
  it.each([
    ["a box", () => new BoxGeometry(1, 2, 3, 2, 2, 2)],
    ["a plane", () => new PlaneGeometry(2, 1, 3, 3)],
    ["a sphere", () => new SphereGeometry(1, 12, 8)],
  ])("matches three on %s", (_, make) => {
    const upstream = make();
    const ours = make();
    upstream.computeTangents();
    computeTangents.call(ours as never);
    const expected = (upstream.getAttribute("tangent") as BufferAttribute).array;
    const actual = (ours.getAttribute("tangent") as BufferAttribute).array;
    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < expected.length; i++)
      expect(actual[i]).toBeCloseTo(expected[i] as number, 5);
  });

  it("refuses a geometry without an index, as three does, and adds no attribute", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const geometry = new BoxGeometry().toNonIndexed();
    computeTangents.call(geometry as never);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("computeTangents() failed"));
    expect(geometry.getAttribute("tangent")).toBeUndefined();
    error.mockRestore();
  });
});
