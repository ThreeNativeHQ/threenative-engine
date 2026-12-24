import { Mesh, MeshPhysicalMaterial, Texture } from "three";
import { describe, expect, it, vi } from "vitest";
import { forEachMaterialTexture } from "../src/streamed-textures.js";

describe("forEachMaterialTexture", () => {
  it("reads a shared material's slots once in a walk, and still visits every mesh", () => {
    // Each slot read crosses the bridge on the owned engine: 280 `clearcoatNormalMap` reads a scan.
    const map = new Texture();
    const material = new MeshPhysicalMaterial({ map });
    const slot = vi.fn(() => null);
    Object.defineProperty(material, "clearcoatNormalMap", { configurable: true, get: slot });
    const meshes = Array.from({ length: 50 }, () => new Mesh(undefined, material));
    const visit = vi.fn();
    const read = new Map<object, readonly Texture[]>();
    for (const mesh of meshes) forEachMaterialTexture(mesh, visit, read);
    expect(slot).toHaveBeenCalledTimes(1);
    expect(visit).toHaveBeenCalledTimes(50);
    expect(visit).toHaveBeenLastCalledWith(map);
  });
});
