import { Box3, type Mesh, type Object3D, Raycaster, Vector3 } from "three";

import { MeshBVH, acceleratedRaycast } from "three-mesh-bvh";

const eyeHeight = 1.65;
const radius = 0.28;
const step = 0.32;

/** Probe only mesh bounds in the player's immediate reach, including merged deck and wall geometry. */
export function shipWalker(ship: Object3D) {
  const surfaces: { mesh: Mesh; bounds: Box3 }[] = [];
  ship.updateMatrixWorld(true);
  ship.traverse((node) => {
    const mesh = node as Mesh;
    if (mesh.isMesh) surfaces.push({ mesh, bounds: new Box3().setFromObject(mesh) });
  });
  const probe = new Raycaster();
  probe.firstHitOnly = true;
  const origin = new Vector3();
  const direction = new Vector3();
  const down = new Vector3(0, -1, 0);
  const area = new Box3();
  const nearby: Mesh[] = [];
  const hit = (x: number, y: number, z: number, dir: Vector3, far: number) => {
    probe.set(origin.set(x, y, z), dir);
    probe.far = far;
    return probe.intersectObjects(nearby, false)[0];
  };
  return (eye: Vector3, dx: number, dz: number) => {
    const floor = eye.y - eyeHeight;
    area.min.set(eye.x - 1, floor - 0.5, eye.z - 1);
    area.max.set(eye.x + 1, eye.y + 0.5, eye.z + 1);
    nearby.length = 0;
    for (const { mesh, bounds } of surfaces)
      if (bounds.intersectsBox(area)) {
        mesh.geometry.boundsTree ??= new MeshBVH(mesh.geometry, { indirect: true });
        mesh.raycast = acceleratedRaycast;
        nearby.push(mesh);
      }
    // Sliding axes preserve motion along a wall when the diagonal route is obstructed.
    for (const [mx, mz] of [
      [dx, 0],
      [0, dz],
    ] as const) {
      if (!mx && !mz) continue;
      direction.set(mx, 0, mz).normalize();
      const feet = eye.y - eyeHeight;
      const reach = Math.abs(mx + mz) + radius;
      const x = eye.x + mx;
      const z = eye.z + mz;
      // Sample the leading foot before body clearance: the next riser can lie within one radius.
      let ground = Number.NEGATIVE_INFINITY;
      for (const lead of [0, radius * 0.6, -radius * 0.45]) {
        const support = hit(
          x + lead * direction.x,
          feet + step,
          z + lead * direction.z,
          down,
          step * 2.5,
        );
        if (support) ground = Math.max(ground, support.point.y);
      }
      if (!Number.isFinite(ground)) continue;
      let blocked = false;
      for (const offset of [-radius * 0.8, 0, radius * 0.8]) {
        const x = eye.x + offset * direction.z;
        const z = eye.z - offset * direction.x;
        for (const y of [ground + step + 0.015, ground + 0.92, ground + eyeHeight]) {
          if (hit(x, y, z, direction, reach)) {
            blocked = true;
            break;
          }
        }
        if (blocked) break;
      }
      if (!blocked) eye.set(x, ground + eyeHeight, z);
    }
  };
}
