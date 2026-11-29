// Generated for you. This is ordinary Three.js — edit or delete it freely.
//
// The two things that walk into the runner: a hopper that bounces and a crawler that glides.
// Both are stompable, both are primitives in the one hazard colour, so the whole bestiary is a
// handful of lines and zero asset bytes.
import { BoxGeometry, CylinderGeometry, Group, Mesh, SphereGeometry } from "three";
import { hazardMaterial } from "./materials.js";

function piece(geometry: BoxGeometry | CylinderGeometry | SphereGeometry, y: number): Mesh {
  const mesh = new Mesh(geometry, hazardMaterial);
  mesh.position.y = y;
  mesh.castShadow = true;
  return mesh;
}

/** The hopper: a squat cylinder under a dome. It patrols along X and hops as it goes. */
export function hopper(): Group {
  const group = new Group();
  group.add(piece(new CylinderGeometry(0.45, 0.5, 0.5, 14), 0.25));
  group.add(piece(new SphereGeometry(0.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), 0.5));
  return group;
}

/** The crawler: a long low box with a smaller box on its back. It glides along X. */
export function crawler(): Group {
  const group = new Group();
  group.add(piece(new BoxGeometry(1.3, 0.45, 0.8), 0.225));
  group.add(piece(new BoxGeometry(0.6, 0.4, 0.6), 0.65));
  return group;
}
