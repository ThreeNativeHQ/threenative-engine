import type { ICoutureMaterial } from "@threenative/metahuman/clothing";
/**
 * The couture scene's look (PRD-1014): finishes, lights, floor and framing. Game source: change any
 * value here and the package geometry stays the same. A finish the cut carries in
 * `mesh.materials` (an author override passed to `createSunveil({ materials })`) wins over these.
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

/** Stock finish per couture slot, plus the body and the skirt. */
export const COUTURE_FINISHES: Record<string, ICoutureMaterial> = {
  body: { color: 0xc9b29b, roughness: 0.75 },
  skirt: { color: 0x283e66, roughness: 0.82 },
  wrap: { color: 0xd9a441, roughness: 0.6 },
  lining: { color: 0xa8342a, roughness: 0.7 },
  mantle: { color: 0xd9a441, roughness: 0.6 },
  veil: { color: 0xf0d9a8, roughness: 0.55, opacity: 0.85 },
  hood: { color: 0xd9a441, roughness: 0.6 },
  chiffon: { color: 0xf3e2b8, roughness: 0.5, opacity: 0.8 },
  train: { color: 0xc98f2e, roughness: 0.62 },
  gold: { color: 0xe8c15a, roughness: 0.3, metalness: 1 },
  sunstone: { color: 0xff8a2a, roughness: 0.25, metalness: 0.2 },
};

export function coutureMaterial(finish: ICoutureMaterial | undefined): MeshStandardMaterial {
  const opacity = finish?.opacity ?? 1;
  return new MeshStandardMaterial({
    color: new Color(finish?.color ?? 0xcccccc),
    roughness: finish?.roughness ?? 0.7,
    metalness: finish?.metalness ?? 0,
    transparent: opacity < 1,
    opacity,
    side: DoubleSide,
  });
}

/** Background, lights and a tiled floor so walking reads in a still frame. */
export function coutureStage(add: (object: Object3D) => void): Color {
  add(new AmbientLight(0xdfe7ff, 1.3));
  const key = new DirectionalLight(0xfff0dc, 3.2);
  key.position.set(3, 6, 4);
  add(key);
  const rim = new DirectionalLight(0xbcd2ff, 1.2);
  rim.position.set(-4, 3, -3);
  add(rim);
  const plane = new PlaneGeometry(1, 1);
  const light = new MeshStandardMaterial({ color: 0x5a6878, roughness: 0.95 });
  const dark = new MeshStandardMaterial({ color: 0x4a5868, roughness: 0.95 });
  for (let x = -8; x < 8; x++)
    for (let z = -4; z < 12; z++) {
      const tile = new Mesh(plane, (x + z) & 1 ? light : dark);
      tile.rotation.x = -Math.PI / 2;
      tile.position.set(x + 0.5, 0, z + 0.5);
      add(tile);
    }
  return new Color(0x263346);
}

/** Three-quarter front view that follows the walker: offset in the walker's heading frame. */
export const COUTURE_CAMERA = { side: 1.0, height: 1.35, front: 1.75, lookHeight: 1.05 } as const;
