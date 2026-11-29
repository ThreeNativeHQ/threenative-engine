// Generated for you. This is ordinary Three.js — edit or delete it freely.
//
// What the runner collects, all in the one accent colour: a spinning coin, an octahedral token
// that counts toward the run, and the big bonus ring. Each is a `Group` whose local origin is its
// own centre. `coinArc` is how a line of coins becomes a jump arc, and `burst` is the pop a pickup
// or a stomp leaves.
import {
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  OctahedronGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { propMaterial } from "./materials.js";

const TAU = Math.PI * 2;

/** A coin: a flat accent disc standing on its edge. */
export function coin(): Group {
  const group = new Group();
  const disc = new Mesh(new CylinderGeometry(0.42, 0.42, 0.1, 14), propMaterial);
  disc.rotation.x = Math.PI / 2;
  disc.castShadow = true;
  group.add(disc);
  return group;
}

/** A token: the five the run asks for, an octahedron. */
export function token(): Group {
  const group = new Group();
  const body = new Mesh(new OctahedronGeometry(0.45), propMaterial);
  body.castShadow = true;
  group.add(body);
  return group;
}

/** The big bonus pickup: a ring, well above the ground, so it is a target and not litter. */
export function bonus(): Group {
  const group = new Group();
  const ring = new Mesh(new TorusGeometry(0.55, 0.14, 8, 18), propMaterial);
  ring.castShadow = true;
  group.add(ring);
  return group;
}

/**
 * A short burst of unlit spheres for a pickup or a stomp.
 *
 * Returns the per-frame step and `true` once it is finished, so the scene owns one list of live
 * effects instead of a timer per particle. The geometry is disposed on the way out: a route with
 * two hundred pickups in it would otherwise hold two hundred dead geometries alive.
 */
export function burst(
  scene: Object3D,
  position: Vector3,
  color: number,
  count = 12,
): (dt: number) => boolean {
  const group = new Group();
  group.position.copy(position);
  const material = new MeshBasicMaterial({ color, transparent: true });
  const bits: Mesh[] = [];
  for (let i = 0; i < count; i += 1) {
    const bit = new Mesh(new SphereGeometry(0.09 + Math.random() * 0.07, 5, 4), material);
    const a = Math.random() * TAU;
    bit.userData.v = new Vector3(Math.cos(a) * 3.2, (0.4 + Math.random()) * 4.5, Math.sin(a) * 3.2);
    group.add(bit);
    bits.push(bit);
  }
  scene.add(group);
  let life = 0;
  return (dt: number): boolean => {
    life += dt;
    for (const bit of bits) {
      const v = bit.userData.v as Vector3;
      v.y -= 18 * dt;
      bit.position.addScaledVector(v, dt);
    }
    material.opacity = Math.max(0, 1 - life / 0.7);
    if (life <= 0.7) return false;
    scene.remove(group);
    for (const bit of bits) bit.geometry.dispose();
    material.dispose();
    return true;
  };
}

/** An arc of coin positions between two points, for a jump that needs a reward at its top. */
export function coinArc(
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  count: number,
  height = 2.2,
): Vector3[] {
  const out: Vector3[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    out.push(
      new Vector3(
        from[0] + (to[0] - from[0]) * t,
        from[1] + (to[1] - from[1]) * t + Math.sin(t * Math.PI) * height,
        from[2] + (to[2] - from[2]) * t,
      ),
    );
  }
  return out;
}
