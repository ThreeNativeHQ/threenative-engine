import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  Group,
  type Material,
  Mesh,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { STARTS } from "../sim/terrain.js";
import { type EntityType, TYPES } from "../sim/types.js";
import { gridMaterial } from "./materials.js";
import { palette } from "./palette.js";

export interface IModelPart {
  readonly geometry: BufferGeometry;
  readonly material: Material;
}

export interface IUnitModels {
  readonly parts: (type: EntityType, team: number) => readonly IModelPart[];
  readonly dispose: () => void;
}

/** Use silhouettes to distinguish roles even at maximum map zoom. */
function compose(type: EntityType, team: Material, structure: Material, hardware: Material): Group {
  const model = new Group();
  const r = TYPES[type].r;
  const add = (geometry: BufferGeometry, y: number, z: number, material: Material) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(0, y, z);
    model.add(mesh);
    return mesh;
  };
  const box = (w: number, h: number, d: number, y: number, z = 0, material = structure) =>
    add(new BoxGeometry(w, h, d), y, z, material);
  const drum = (radius: number, height: number, y: number, material = structure) =>
    add(new CylinderGeometry(radius, radius, height, 12), y, 0, material);

  if (TYPES[type].building === true) {
    drum(r, 0.3, 0.15, hardware);
    switch (type) {
      case "core":
        drum(r * 0.65, 3.5, 2.05);
        drum(r * 0.45, 1, 4.3, team);
        break;
      case "refinery":
      case "relay":
        drum(r * 0.45, type === "relay" ? 3 : 2, 1.4);
        drum(r * 0.55, 0.35, type === "relay" ? 3.05 : 2.55, team);
        break;
      case "turret":
      case "antiair":
        drum(r * 0.45, 2, 1.3);
        box(r, 0.65, r * 0.7, 2.3, 0, team);
        box(0.3, 0.3, r, 2.35, r * 0.65, hardware).rotation.x =
          type === "antiair" ? -Math.PI / 4 : 0;
        break;
      default: {
        const height = type === "starport" ? 0.65 : type === "factory" ? 2.6 : 1.8;
        box(r * 1.4, height, r * 1.25, 0.3 + height / 2);
        box(r * 1.35, 0.25, r * 0.95, height + 0.43, 0, team);
      }
    }
  } else if (TYPES[type].air === true) {
    box(r * 0.6, 0.48, r * 2.1, 0.34, 0, hardware);
    box(r * 2.1, 0.25, type === "bomber" ? r * 1.25 : r * 0.55, 0.38, -r * 0.2, team);
  } else if (type === "hover") {
    drum(r, 0.45, 0.55, hardware);
    drum(r * 0.75, 0.3, 0.92, team);
  } else {
    for (const x of [-r * 0.72, r * 0.72])
      box(r * 0.5, r * 0.55, r * 2.1, r * 0.28, 0, hardware).position.x = x;
    box(r * 1.5, r * 0.65, r * 1.5, r * 0.62, 0, team);
    if (type !== "worker") {
      drum(r * 0.54, r * 0.4, r * 1.05);
      box(r * 0.23, r * 0.25, r * 1.55, r * 1.1, r * 0.85, hardware).rotation.x =
        type === "flak" ? -Math.PI / 4 : 0;
    }
  }
  return model;
}

export function createUnitModels(): IUnitModels {
  const cache = new Map<string, readonly IModelPart[]>();
  const teams = STARTS.map((start) => gridMaterial(start.color));
  const structure = gridMaterial(palette.structure.shell);
  const hardware = gridMaterial(palette.structure.hardware);
  return {
    parts: (type, team) => {
      const key = `${type}:${team}`;
      const cached = cache.get(key);
      if (cached !== undefined) return cached;
      const model = compose(type, teams[team] ?? structure, structure, hardware);
      const byMaterial = new Map<Material, BufferGeometry[]>();
      for (const part of model.children) {
        if (!(part instanceof Mesh)) continue;
        const material = part.material as Material;
        const parts = byMaterial.get(material) ?? [];
        part.updateMatrix();
        parts.push(part.geometry.applyMatrix4(part.matrix));
        byMaterial.set(material, parts);
      }
      const parts = [...byMaterial].map(([material, geometries]) => {
        const geometry = mergeGeometries(geometries);
        for (const source of geometries) source.dispose();
        if (geometry === null) throw new Error(`Could not merge ${type} primitives`);
        return { geometry, material };
      });
      cache.set(key, parts);
      return parts;
    },
    dispose: () => {
      for (const parts of cache.values()) for (const part of parts) part.geometry.dispose();
      for (const material of [...teams, structure, hardware]) {
        material.map?.dispose();
        material.dispose();
      }
      cache.clear();
    },
  };
}
