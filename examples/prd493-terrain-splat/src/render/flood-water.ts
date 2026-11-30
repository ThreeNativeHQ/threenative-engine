/**
 * The look of the flood: a translucent sheet over the solver's cells and a wooden crate. The
 * solver reports numbers only; every colour, opacity and threshold here is this example's choice.
 */
import type { Heightfield, ShallowWaterField } from "@threenative/core/world";
import { BoxGeometry, DoubleSide, Mesh, MeshStandardMaterial, PlaneGeometry } from "three";

/** Water shallower than this is not drawn, so a wet film does not shimmer. */
const SHOWN_DEPTH = 0.03;

export function floodSurface(water: ShallowWaterField): { mesh: Mesh; update(): void } {
  const n = water.resolution;
  const plane = new PlaneGeometry(water.size - water.dx, water.size - water.dx, n - 1, n - 1);
  // PlaneGeometry lies in x/y with its first row at +y. A -90° turn about x puts that row at -z,
  // where the solver's row 0 is, so grid vertex k sits over cell k.
  plane.rotateX(-Math.PI / 2);
  // Each quad gets its own six vertices, and a quad that is not wet at all four corners collapses
  // to one point. Only positions change, which every host uploads, so the dry cells need no
  // ground over them to hide: the sheet reads right before the terrain has streamed in, and on a
  // host where it streams slowly.
  const corners = plane.getIndex()?.array.slice();
  if (corners === undefined) throw new Error("floodSurface needs an indexed plane.");
  const grid = plane.getAttribute("position");
  const x = Float32Array.from({ length: n * n }, (_, k) => grid.getX(k));
  const z = Float32Array.from({ length: n * n }, (_, k) => grid.getZ(k));
  const geometry = plane.toNonIndexed();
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
  const normal = geometry.getAttribute("normal");
  const surface = new Float32Array(n * n);
  const wet = new Uint8Array(n * n);
  let seen = -1;
  const update = (): void => {
    if (water.version === seen) return;
    seen = water.version;
    for (let k = 0; k < n * n; k++) {
      const depth = water.depth[k] as number;
      wet[k] = depth > SHOWN_DEPTH ? 1 : 0;
      surface[k] = (water.bottom[k] as number) + depth;
    }
    const corner = (q: number, k: number, v: number): number =>
      wet[k] && wet[k + 1] && wet[k + n] && wet[k + n + 1] ? (corners[q * 6 + v] as number) : k;
    for (let q = 0; q < (n - 1) * (n - 1); q++) {
      const k = q + Math.floor(q / (n - 1));
      for (let v = 0; v < 6; v++) {
        const g = corner(q, k, v);
        const [nx, nz] = slope(surface, n, g, water.dx);
        position.setXYZ(q * 6 + v, x[g] as number, surface[g] as number, z[g] as number);
        normal.setXYZ(q * 6 + v, nx, 1, nz);
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
  };
  // The first upload carries the real surface, never the flat plane the geometry was built as.
  update();
  return { mesh, update };
}

/** The surface normal at grid vertex `g` before normalising: its x and z, with y = 1. */
function slope(surface: Float32Array, n: number, g: number, dx: number): [number, number] {
  const i = g % n;
  const j = (g - i) / n;
  const at = (a: number, b: number): number =>
    surface[Math.min(n - 1, Math.max(0, b)) * n + Math.min(n - 1, Math.max(0, a))] as number;
  return [(at(i - 1, j) - at(i + 1, j)) / (2 * dx), (at(i, j - 1) - at(i, j + 1)) / (2 * dx)];
}

/**
 * The ground under the flood, drawn from the heightfield the solver reads, for the frames before
 * the streamed tiles in view are resident: the water then always has its slope and pit under it.
 * It sits 5 cm low so a tile that has arrived draws over it, and the scene hides it once every
 * tile in view is resident.
 */
export function groundStandIn(ground: Heightfield): Mesh {
  const geometry = new PlaneGeometry(
    ground.width,
    ground.depth,
    ground.columns - 1,
    ground.rows - 1,
  );
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position");
  for (let k = 0; k < position.count; k++) {
    const x = ground.origin.x + position.getX(k);
    const z = ground.origin.z + position.getZ(k);
    position.setY(k, ground.heightAt(x, z) - 0.05);
  }
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ color: 0x3b2a2c, roughness: 0.9 }));
  mesh.position.set(ground.origin.x, 0, ground.origin.z);
  return mesh;
}

export function crateMesh(): Mesh {
  return new Mesh(
    new BoxGeometry(1, 1, 1),
    new MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.8 }),
  );
}

/** Where the camera stands to watch the reservoir on the hill's flank pour into the pit. */
export const FLOOD_POSE = { position: [6, 24, 44], target: [-8, -1, 1] } as const;
