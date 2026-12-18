import type { IMomentumBody, IMomentumBodyFrame } from "@threenative/metahuman/body";
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshNormalMaterial } from "three";

export function bodyMesh(body: IMomentumBody, frame: IMomentumBodyFrame) {
  const geometry = new BufferGeometry();
  geometry.setIndex(new BufferAttribute(body.indices, 1));
  geometry.setAttribute("position", new BufferAttribute(frame.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(frame.normals, 3));
  return new Mesh(geometry, new MeshNormalMaterial({ side: DoubleSide }));
}
