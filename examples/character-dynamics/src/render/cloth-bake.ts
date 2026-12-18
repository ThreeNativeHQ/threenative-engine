/**
 * The cloth bake scene's look (PRD-1016): finishes, lights, floor and framing. Game source: change
 * any value here and the bake, its audit and its replay stay the same.
 */
import {
  AmbientLight,
  Color,
  DirectionalLight,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
} from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";

export const CLOTH_BAKE_FINISHES = {
  pullover: { color: 0x7a2f3a, roughness: 0.9 },
  skirt: { color: 0x283e66, roughness: 0.82 },
  wearer: { color: 0xc9b29b, roughness: 0.75 },
} as const;

/** The live solver's material: `SoftBody3D` replaces only its position node. */
export function liveClothMaterial(finish: { color: number; roughness: number }) {
  return new MeshStandardNodeMaterial({ ...finish, side: DoubleSide });
}

/** The replayed cut's material: same finish, ordinary mesh. */
export function replayClothMaterial(finish: { color: number; roughness: number }) {
  return new MeshStandardMaterial({ ...finish, side: DoubleSide });
}

export function wearerMaterial() {
  return new MeshStandardMaterial(CLOTH_BAKE_FINISHES.wearer);
}

/** Background, lights and a tiled floor. */
export function clothBakeStage(add: (object: Object3D) => void): Color {
  add(new AmbientLight(0xdfe7ff, 1.3));
  const key = new DirectionalLight(0xfff0dc, 3.2);
  key.position.set(2, 5, 4);
  add(key);
  const rim = new DirectionalLight(0xbcd2ff, 1.2);
  rim.position.set(-4, 3, -3);
  add(rim);
  const plane = new PlaneGeometry(0.5, 0.5);
  const light = new MeshStandardMaterial({ color: 0x5a6878, roughness: 0.95 });
  const dark = new MeshStandardMaterial({ color: 0x4a5868, roughness: 0.95 });
  for (let x = -8; x < 8; x++)
    for (let z = -4; z < 6; z++) {
      const tile = new Mesh(plane, (x + z) & 1 ? light : dark);
      tile.rotation.x = -Math.PI / 2;
      tile.position.set(x * 0.5 + 0.25, 0, z * 0.5 + 0.25);
      add(tile);
    }
  return new Color(0x263346);
}

/** Front view of the four stands: the live solver on the left, the replay mirrored on the right. */
export const CLOTH_BAKE_CAMERA = { eye: [0, 1.15, 3.05], look: [0, 0.98, 0] } as const;
/** Stand x positions: live pullover, live skirt, replayed pullover, replayed skirt (mirrored). */
export const CLOTH_BAKE_STANDS = [-1.2, -0.4, 1.2, 0.4] as const;
