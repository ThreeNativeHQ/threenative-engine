// Generated for you. This is ordinary Three.js — edit or delete it freely.
// ThreeNative does not read this file.
//
// The items: a trap, a shot, and the rows of item boxes. All primitives on the lab materials: the
// trap and the shot are the hazard colour, the boxes the accent. The boxes are two instanced
// meshes, a see-through cube round a glowing core, so every box is two draw calls in all. A taken
// box shrinks to nothing and grows back when `Race.ts` says it has respawned.
import {
  BoxGeometry,
  ConeGeometry,
  type Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  OctahedronGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import type { ICourse } from "../track/Course.js";
import { accentMaterial, at, hazardMaterial, merge } from "./materials.js";
import { palette } from "./palette.js";

/** Spike directions: the twelve corners of an icosahedron, so the spikes stand evenly. */
const SPIKES = new IcosahedronGeometry(1, 0).getAttribute("position");
const spikeAxes = Array.from({ length: SPIKES.count }, (_, i) =>
  new Vector3().fromBufferAttribute(SPIKES, i).normalize(),
).filter((axis, i, all) => all.findIndex((other) => other.distanceTo(axis) < 1e-3) === i);

/**
 * A trap dropped on the road: a ball bristling with spikes, the size of a football so it reads
 * from the chase camera. Shared by every trap.
 */
const TRAP = merge([
  new SphereGeometry(0.24, 12, 8).applyMatrix4(at(0, 0.34, 0)),
  ...spikeAxes.map((axis) =>
    new ConeGeometry(0.06, 0.22, 5).applyMatrix4(
      new Matrix4().compose(
        axis
          .clone()
          .multiplyScalar(0.3)
          .add(new Vector3(0, 0.34, 0)),
        new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis),
        new Vector3(1, 1, 1),
      ),
    ),
  ),
]);

/** A shot fired up the road: a sphere with a stripe, spinning as it runs. Shared by every shot. */
const SHOT = merge([
  new SphereGeometry(0.3, 14, 10).applyMatrix4(at(0, 0.34, 0)),
  new BoxGeometry(0.72, 0.1, 0.1).applyMatrix4(at(0, 0.34, 0)),
]);

export function trapMesh(): Mesh {
  const mesh = new Mesh(TRAP, hazardMaterial);
  mesh.castShadow = true;
  return mesh;
}

export function shotMesh(): Mesh {
  const mesh = new Mesh(SHOT, hazardMaterial);
  mesh.castShadow = true;
  return mesh;
}

/** The rows of item boxes on the course. */
export class ItemBoxes {
  /** World position of each box, row by row, four abreast. */
  readonly spots: { x: number; y: number; z: number }[] = [];
  readonly #cubes: InstancedMesh;
  readonly #cores: InstancedMesh;
  readonly #scale: number[] = [];
  readonly #dummy = new Object3D();

  constructor(course: ICourse, group: Group, lanes: readonly number[] = [-4.5, -1.5, 1.5, 4.5]) {
    const cube = new BoxGeometry(1.15, 1.15, 1.15);
    for (const row of course.boxes) {
      for (const lateral of lanes) {
        const p = { x: 0, y: 0, z: 0 };
        course.pointAt(row, lateral, p);
        p.y += 1.1;
        this.spots.push(p);
        this.#scale.push(1);
      }
    }
    this.#cubes = new InstancedMesh(
      cube,
      new MeshStandardMaterial({
        color: palette.accent,
        depthWrite: false,
        emissive: palette.accent,
        emissiveIntensity: 0.12,
        opacity: 0.55,
        roughness: 0.2,
        transparent: true,
      }),
      this.spots.length,
    );
    this.#cores = new InstancedMesh(
      new OctahedronGeometry(0.34, 0),
      accentMaterial,
      this.spots.length,
    );
    this.#cubes.name = "item-boxes";
    this.#cores.name = "item-box-cores";
    this.#cubes.castShadow = true;
    group.add(this.#cubes, this.#cores);
    this.update(0, () => true);
  }

  /**
   * Spins and bobs the boxes; a box that is not `ready` shrinks away, then grows back. A box within
   * 6.5 m of `eye` (the camera) shrinks too, gone by 3.5 m, so the chase camera never flies through one.
   */
  update(
    time: number,
    ready: (box: number) => boolean,
    dt = 1,
    eye?: { x: number; y: number; z: number },
  ): void {
    const d = this.#dummy;
    this.spots.forEach((spot, i) => {
      const target = ready(i) ? 1 : 0;
      const scale = (this.#scale[i] ?? 0) + (target - (this.#scale[i] ?? 0)) * Math.min(1, dt * 8);
      this.#scale[i] = scale;
      const near = eye ? Math.hypot(spot.x - eye.x, spot.y - eye.y, spot.z - eye.z) : 9;
      d.position.set(spot.x, spot.y + Math.sin(time * 2.2 + i) * 0.12, spot.z);
      d.rotation.set(0.5, time * 1.6 + i * 0.7, 0.6);
      d.scale.setScalar(Math.max(1e-3, scale * Math.min(1, Math.max(0, (near - 3.5) / 3))));
      d.updateMatrix();
      this.#cubes.setMatrixAt(i, d.matrix);
      d.rotation.set(0, -time * 2.4, 0);
      d.updateMatrix();
      this.#cores.setMatrixAt(i, d.matrix);
    });
    this.#cubes.instanceMatrix.needsUpdate = true;
    this.#cores.instanceMatrix.needsUpdate = true;
  }
}
