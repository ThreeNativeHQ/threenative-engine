// Generated for you. This is ordinary Three.js — edit or delete it freely.
//
// The pieces of level furniture you reach: the bonus block and the goal flag. Each is a primitive on the grid materials, centred on its own origin, and every
// geometry is given world-metre UVs after it is moved into place so a grid tile is one metre.
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  type Material,
  Mesh,
  PlaneGeometry,
  SphereGeometry,
} from "three";
import { goalMaterial, propMaterial, structureMaterial, worldGridUVs } from "./materials.js";

function part(
  geometry: BoxGeometry | CylinderGeometry | SphereGeometry,
  material: Material,
  x: number,
  y: number,
  z: number,
): Mesh {
  geometry.translate(x, y, z);
  const mesh = new Mesh(worldGridUVs(geometry), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** The bonus block: an accent cube that bobs above the route. The origin is its own centre. */
export function bonusBlock(size = 1): Group {
  const group = new Group();
  const box = new Mesh(new BoxGeometry(size, size, size), propMaterial);
  box.castShadow = true;
  group.add(box);
  return group;
}

/** The goal flag on a pole. `cloth` is the plane `swayFlag` waves. */
export function goalFlag(): { cloth: Mesh; group: Group } {
  const group = new Group();
  group.add(part(new CylinderGeometry(0.1, 0.12, 6, 8), structureMaterial, 0, 3, 0));
  group.add(part(new CylinderGeometry(0.6, 0.75, 0.4, 10), structureMaterial, 0, 0.2, 0));
  const cloth = new Mesh(new PlaneGeometry(1.8, 1.1, 8, 1), goalMaterial);
  cloth.position.set(0.9, 5.2, 0);
  cloth.castShadow = true;
  group.add(cloth);
  group.add(part(new SphereGeometry(0.16, 8, 6), structureMaterial, 0, 6.1, 0));
  return { cloth, group };
}

/** Waves the goal cloth without a texture: a sine along its own x. */
export function swayFlag(cloth: Mesh, time: number): void {
  const position = cloth.geometry.getAttribute("position");
  if (position === undefined) return;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    position.setZ(i, Math.sin(time * 6 + x * 3) * 0.12 * (x + 0.9));
  }
  position.needsUpdate = true;
}
