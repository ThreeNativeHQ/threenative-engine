import { Box3, DoubleSide, Raycaster, Vector3, type Camera, type Intersection, type Material, type Mesh, type Object3D, type Scene } from "three";

import type { IPlaytestSightLineObservation } from "../protocol.js";

const MAX_BLOCKERS = 5;
const EPSILON_M = 0.05;
/** A solid the ray crosses in less than this is a rope, a wire or a rail: the eye sees past it. */
const SLIVER_M = 0.15;
/** A rope or a rail is thin in two axes; a panel thin in one axis is still a wall. */
const SLIVER_SECTION_M = 0.3;
const UP = new Vector3(0, 1, 0);
const SIDE = new Vector3(1, 0, 0);
/** Two hits this close are one surface met on a shared triangle edge, not an entry and an exit. */
const SAME_SURFACE_M = 1e-4;

/** True when the object and every ancestor is visible; three renders nothing under a hidden node. */
function visibleThroughAncestors(object: Object3D): boolean {
  for (let current: Object3D | null = object; current !== null; current = current.parent) {
    if (!current.visible) return false;
  }
  return true;
}

/** True when the object is the root itself or sits under it. */
function within(object: Object3D, root: Object3D): boolean {
  for (let current: Object3D | null = object; current !== null; current = current.parent) {
    if (current === root) return true;
  }
  return false;
}

/**
 * A surface the eye sees through: mostly transparent, an alpha-tested cutout (leaves and grass are
 * quads the ray meets and the eye passes through the holes of), or a transparent effect that writes
 * no depth (light shafts, mist, glow). A transparent surface that writes depth stays a wall.
 */
function fadesAway(material: Material | Material[]): boolean {
  const materials = Array.isArray(material) ? material : [material];
  return materials.some(
    (entry) => entry.alphaTest > 0 || (entry.transparent && (entry.opacity < 0.5 || !entry.depthWrite)),
  );
}

/**
 * The box of the subject's solid body, the part a viewer must see. A see-through decal under the
 * subject (a contact-shadow blob left on the ledge the player fell from) would pull the centre
 * into the level, so it is left out, as it is from the blockers.
 */
function solidBounds(subject: Object3D): Box3 {
  const bounds = new Box3();
  const part = new Box3();
  subject.updateWorldMatrix(true, true);
  subject.traverse((object) => {
    const mesh = object as Mesh & { boundingBox?: Box3 | null; computeBoundingBox?: () => void };
    if (mesh.isMesh !== true || !visibleThroughAncestors(mesh) || fadesAway(mesh.material)) return;
    // The mesh's own box, not its children's: Box3.setFromObject would recurse into them.
    if (mesh.boundingBox === null) mesh.computeBoundingBox?.();
    if (mesh.boundingBox === undefined && mesh.geometry.boundingBox === null) mesh.geometry.computeBoundingBox();
    const local = mesh.boundingBox ?? mesh.geometry.boundingBox;
    if (local !== null) bounds.union(part.copy(local).applyMatrix4(mesh.matrixWorld));
  });
  return bounds;
}

/** True when the mesh's own shape, at its world scale, is under {@link SLIVER_SECTION_M} on two axes. */
function thinInTwoAxes(object: Object3D): boolean {
  const geometry = (object as Mesh).geometry;
  if (geometry === undefined) return false;
  if (geometry.boundingBox === null) geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (bounds === null) return false;
  const size = bounds.getSize(new Vector3()).multiply(object.getWorldScale(new Vector3()));
  const [, middle = 0] = [Math.abs(size.x), Math.abs(size.y), Math.abs(size.z)].sort((a, b) => a - b);
  return middle < SLIVER_SECTION_M;
}

/**
 * True when rays parallel to the sight line, {@link SLIVER_SECTION_M} to both sides of the hit on one
 * axis, miss the hit's mesh at that depth: a rope or a post, even one the stage merged with every
 * other rope into a mesh whose own bounds are wide both ways.
 */
function narrowAtHit(hit: Intersection<Object3D>, origin: Vector3, direction: Vector3, distance: number): boolean {
  const across = new Vector3().crossVectors(direction, Math.abs(direction.y) < 0.9 ? UP : SIDE).normalize();
  const other = new Vector3().crossVectors(direction, across).normalize();
  const probe = new Raycaster();
  probe.layers.enableAll();
  probe.far = distance;
  const meets = (axis: Vector3, sign: number): boolean => {
    probe.set(origin.clone().addScaledVector(axis, sign * SLIVER_SECTION_M), direction);
    return probe.intersectObject(hit.object, false).some((other) => Math.abs(other.distance - hit.distance) < SLIVER_SECTION_M);
  };
  return [across, other].some((axis) => !meets(axis, 1) && !meets(axis, -1));
}

/**
 * The hits that stand in the way. The ray is double sided, so a closed solid reports an entry and an
 * exit; a pair under {@link SLIVER_M} apart is a sliver, and a sliver does not hide anyone. A surface
 * the ray crosses once (a plane) has no exit and stays a wall.
 */
function standingInTheWay(
  hits: readonly Intersection<Object3D>[],
  distance: number,
  narrowAtHit: (hit: Intersection<Object3D>) => boolean,
): Intersection<Object3D>[] {
  const surfaces: Intersection<Object3D>[] = [];
  for (const hit of hits) {
    const last = surfaces[surfaces.length - 1];
    if (last !== undefined && last.object === hit.object && hit.distance - last.distance < SAME_SURFACE_M) continue;
    surfaces.push(hit);
  }
  const walls: Intersection<Object3D>[] = [];
  for (let index = 0; index < surfaces.length; index += 1) {
    const entry = surfaces[index];
    if (entry === undefined || !(entry.distance < distance - EPSILON_M)) break;
    const exit = surfaces[index + 1];
    if (
      exit !== undefined &&
      exit.object === entry.object &&
      exit.distance - entry.distance < SLIVER_M &&
      (thinInTwoAxes(entry.object) || narrowAtHit(entry))
    ) {
      index += 1;
      continue;
    }
    walls.push(entry);
  }
  return walls;
}

/**
 * Casts one ray from the camera's world position to the subject's world bounds centre (its world
 * position when it has no mesh) and reports
 * the solid meshes in the way. The subject's own subtree never blocks its own sight line, and a
 * hidden node, a points cloud, a line, a sprite, a cutout, a sliver (a rope or a rail, thin in two axes, the ray
 * crosses in under 15 cm) or a mostly transparent surface is not a wall.
 *
 * A camera inside a solid must report blocked, but a front-side mesh ignores the back face the ray
 * leaves through. Candidates are raycast as double sided for the duration of this one cast, then
 * their materials are restored, so the camera-inside-a-pillar case and the wall case share one ray.
 */
export function observeSightLine(
  scene: Scene,
  camera: Camera,
  subject: Object3D,
): IPlaytestSightLineObservation {
  // A meshless subject (a first-person player is a bare Group) has empty bounds, whose centre three
  // reports as the world origin: aim at the subject's own position instead.
  const bounds = solidBounds(subject);
  const target = bounds.isEmpty() ? subject.getWorldPosition(new Vector3()) : bounds.getCenter(new Vector3());
  const origin = camera.getWorldPosition(new Vector3());
  const direction = target.clone().sub(origin);
  const distance = direction.length();
  const candidates: Mesh[] = [];
  scene.traverse((object) => {
    const mesh = object as Mesh;
    if (mesh.isMesh !== true || !visibleThroughAncestors(mesh) || within(mesh, subject) || within(mesh, camera)) return;
    if (fadesAway(mesh.material)) return;
    candidates.push(mesh);
  });
  if (!(distance > 0) || candidates.length === 0) return { blocked: false, blockers: [], distance };

  const sides = new Map<Material, Material["side"]>();
  for (const mesh of candidates) {
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (sides.has(material)) continue;
      sides.set(material, material.side);
      material.side = DoubleSide;
    }
  }
  let walls: Intersection<Object3D>[];
  try {
    const raycaster = new Raycaster();
    raycaster.layers.enableAll();
    raycaster.far = distance;
    raycaster.set(origin, direction.normalize());
    const hits = raycaster.intersectObjects(candidates, false);
    walls = standingInTheWay(hits, distance, (hit) => narrowAtHit(hit, origin, direction, distance));
  } finally {
    sides.forEach((side, material) => {
      material.side = side;
    });
  }

  const blockers: string[] = [];
  for (const hit of walls) {
    const name = hit.object.name || hit.object.type;
    if (blockers.includes(name)) continue;
    blockers.push(name);
    if (blockers.length === MAX_BLOCKERS) break;
  }
  return { blocked: blockers.length > 0, blockers, distance };
}
