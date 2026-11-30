import { readFile } from "node:fs/promises";
import { DoubleSide, type Group, MeshStandardMaterial, Object3D, type Texture } from "three";
import { resolveWoodFinish, staticKitTexture } from "./static-kit-materials.js";
import type { StaticKitMesh, XYZ } from "./static-kit-mesh.js";

export interface IReferenceDimensions {
  width: number;
  height: number;
  depth: number;
  opening: number;
}

const palette = {
  masonry: { color: "#e6c8a0", roughness: 0.92 },
  sandstone: { color: "#e8cfaf", roughness: 0.89 },
  plaster: { color: "#eee0c6", roughness: 0.93 },
  wood: { color: "#b99b77", roughness: 0.9 },
  iron: { color: "#3e3932", roughness: 0.66, metalness: 0.42 },
  water: { color: "#c2dcd5", roughness: 0.34, metalness: 0.13, vertexColors: true },
  foam: {
    color: "#c9f0e0",
    roughness: 0.63,
    emissive: "#4c7a70",
    emissiveIntensity: 0.1,
    side: DoubleSide,
  },
  tile: { color: "#285e93", roughness: 0.32, metalness: 0.06 },
  "tile-trim": { color: "#c8a578", roughness: 0.38 },
  canvas: { color: "#a83d2e", roughness: 0.95, side: DoubleSide },
  "canvas-trim": { color: "#d8ab60", roughness: 0.92, side: DoubleSide },
  soil: { color: "#806445", roughness: 1 },
  rope: { color: "#bda482", roughness: 1 },
  bronze: { color: "#9f773c", roughness: 0.48, metalness: 0.62 },
  paint: { color: "#873d2a", roughness: 0.97, side: DoubleSide },
} as const;

export type ReferenceSlot = keyof typeof palette;
const scans: Partial<Record<ReferenceSlot, string>> = {
  masonry: "sandstone_blocks_05",
  sandstone: "sandstone_cracks",
  plaster: "white_rough_plaster",
  canvas: "hessian_380",
  "canvas-trim": "hessian_380",
  rope: "hessian_380",
  soil: "sandy_gravel",
};

const textures = new Map<string, Promise<Texture>>();
function scanTexture(scan: string, role: "diff" | "nor_gl") {
  const key = `${scan}-${role}`;
  let pending = textures.get(key);
  if (!pending) {
    pending = readFile(new URL(`../scans/${key}.webp`, import.meta.url)).then((bytes) =>
      staticKitTexture(bytes, role === "diff", key),
    );
    textures.set(key, pending);
  }
  return pending;
}

async function finishSlot(slot: ReferenceSlot, solid: boolean, accent?: string) {
  const scan = solid ? undefined : scans[slot];
  const wood = !solid && slot === "wood" ? await resolveWoodFinish("rough-wood") : undefined;
  const [map, normalMap] = await Promise.all([
    scan ? scanTexture(scan, "diff") : wood?.maps?.color,
    scan ? scanTexture(scan, "nor_gl") : wood?.maps?.normal,
  ]);
  const material = new MeshStandardMaterial({
    name: slot,
    ...palette[slot],
    map: map ?? null,
    normalMap: normalMap ?? null,
  });
  if (slot === "canvas" && accent) material.color.set(accent);
  return [slot, material] as const;
}

export async function finishReferenceKit(
  id: string,
  rig: StaticKitMesh<ReferenceSlot>,
  slots: readonly ReferenceSlot[],
  solid: boolean,
  accent?: string,
): Promise<Group> {
  const materials = Object.fromEntries(
    await Promise.all(slots.map((slot) => finishSlot(slot, solid, accent))),
  );
  return rig.finish(
    `desert-courtyard-${id}`,
    materials as Record<ReferenceSlot, MeshStandardMaterial>,
  );
}

export function referenceAnchor(group: Group, name: string, position: XYZ, yaw = 0): void {
  const anchor = new Object3D();
  anchor.name = name;
  anchor.position.set(...position);
  anchor.rotation.y = yaw;
  group.add(anchor);
}
