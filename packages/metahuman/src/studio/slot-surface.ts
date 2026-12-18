import type { IMaterialInstance } from "../../../ueformat/src/material-instance.js";
import { type StudioMaterialSlot, studioMaterialSlots } from "./material-layout.js";

/**
 * Resolves the visible mesh binding and standard PBR parameters for an active material slot.
 * @situation apply a parsed MaterialInstanceConstant to one portrait surface
 * @requires npm i @threenative/metahuman
 * @example const surface = studioSlotSurface("Body", 0, materialInstance);
 */
export function studioSlotSurface(
  slot: StudioMaterialSlot,
  lod: number,
  source: IMaterialInstance,
) {
  if (!Object.hasOwn(studioMaterialSlots, slot)) throw new Error("Unknown studio material slot");
  const material = studioMaterialSlots[slot];
  if (!(material.lods as readonly number[]).includes(lod)) return undefined;
  const binding =
    "alternate" in material && (material.alternate.lods as readonly number[]).includes(lod)
      ? material.alternate.binding
      : material.binding;
  const parameters = new Map(
    Object.entries(source.parameters).map(([name, value]) => [
      name.toLowerCase().replace(/[ _-]/gu, ""),
      value,
    ]),
  );
  function channel(name: string) {
    const value = parameters.get(name);
    return typeof value === "number" && value >= 0 && value <= 1 ? value : undefined;
  }
  const color = ["basecolor", "basecolortint", "tint", "color"]
    .map((key) => parameters.get(key))
    .find((value) => Array.isArray(value));
  return {
    binding,
    color,
    roughness: channel("roughness"),
    metalness: channel("metallic"),
    specular: channel("specular"),
    textures: source.textures,
  };
}
