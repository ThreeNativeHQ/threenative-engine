/**
 * The look of the flood: a translucent sheet over the solver's cells and a wooden crate. The
 * solver reports numbers only; every colour, opacity and threshold here is this example's choice.
 */
import type { ShallowWaterField } from "@threenative/core/world";
import { BoxGeometry, DoubleSide, Mesh, MeshStandardMaterial, PlaneGeometry } from "three";

/** Water shallower than this is drawn under the ground, so a wet film does not shimmer. */
const SHOWN_DEPTH = 0.03;

export function floodSurface(water: ShallowWaterField): { mesh: Mesh; update(): void } {
  const n = water.resolution;
  const geometry = new PlaneGeometry(water.size - water.dx, water.size - water.dx, n - 1, n - 1);
  // PlaneGeometry lies in x/y with its first row at +y. A -90° turn about x puts that row at -z,
  // where the solver's row 0 is, so vertex k sits over cell k.
  geometry.rotateX(-Math.PI / 2);
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({
      color: 0x2b6f8f,
      roughness: 0.15,
      metalness: 0,
      transparent: true,
      opacity: 0.78,
      side: DoubleSide,
    }),
  );
  mesh.position.set(water.centerX, 0, water.centerZ);
  const position = geometry.getAttribute("position");
  let seen = -1;
  const update = (): void => {
    if (water.version === seen) return;
    seen = water.version;
    for (let k = 0; k < n * n; k++) {
      const depth = water.depth[k] as number;
      const ground = water.bottom[k] as number;
      position.setY(k, depth > SHOWN_DEPTH ? ground + depth : ground - 0.25);
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  };
  // The first upload carries the real surface, never the flat plane the geometry was built as.
  update();
  return { mesh, update };
}

export function crateMesh(): Mesh {
  return new Mesh(
    new BoxGeometry(1, 1, 1),
    new MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.8 }),
  );
}

/** Where the camera stands to watch the reservoir on the hill's flank pour into the pit. */
export const FLOOD_POSE = { position: [6, 24, 44], target: [-8, -1, 1] } as const;
