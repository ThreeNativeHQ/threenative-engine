import { BoxGeometry, CylinderGeometry, InstancedMesh, Mesh, Object3D } from "three";
import type { Game } from "../sim/game.js";
import { terrainHeight } from "../sim/terrain.js";
import { gridMaterial } from "./materials.js";
import { palette } from "./palette.js";

/** Only navigable landmarks: blocked footprints and the bridge that crosses water. */
export function createEnvironment(game: Game): Object3D {
  const root = new Object3D();
  const obstacles = new InstancedMesh(
    new CylinderGeometry(1, 1, 1, 12),
    gridMaterial(palette.structure.obstacle),
    game.obstacles.length,
  );
  const dummy = new Object3D();
  game.obstacles.forEach(({ x, z, r }, index) => {
    const height = r * 0.84;
    dummy.position.set(x, terrainHeight(x, z, false) + height / 2, z);
    dummy.scale.set(r, height, r);
    dummy.updateMatrix();
    obstacles.setMatrixAt(index, dummy.matrix);
  });
  obstacles.castShadow = true;
  obstacles.receiveShadow = true;

  const surface = gridMaterial(palette.structure.hardware);
  const bridge = new Mesh(new BoxGeometry(43, 0.5, 6.4), surface);
  bridge.position.set(-12, 0.63, -20);
  surface.map?.repeat.set(43, 6.4);
  bridge.receiveShadow = true;
  root.add(obstacles, bridge);
  return root;
}
