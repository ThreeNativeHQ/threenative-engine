import { BoxGeometry, CylinderGeometry, InstancedMesh, Object3D } from "three";
import type { Game } from "../sim/game.js";
import { HALF, RESOURCE_SITES, terrainHeight } from "../sim/terrain.js";
import { gridMaterial } from "./materials.js";
import { palette } from "./palette.js";

export function createResources() {
  const root = new Object3D();
  const capacity = RESOURCE_SITES.length * 8;
  const ore = new InstancedMesh(
    new BoxGeometry(1.9, 2.4, 1.9),
    gridMaterial(palette.resources.ore),
    capacity,
  );
  const gas = new InstancedMesh(
    new CylinderGeometry(1.5, 1.5, 0.9, 12),
    gridMaterial(palette.resources.gas),
    capacity,
  );
  const dummy = new Object3D();
  for (const mesh of [ore, gas]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    root.add(mesh);
  }
  return {
    root,
    sync: (game: Game) => {
      ore.count = gas.count = 0;
      for (const node of game.nodes) {
        const ix = Math.floor((node.x + HALF) / game.cell);
        const iz = Math.floor((node.z + HALF) / game.cell);
        const cell = iz * game.gridSize + ix;
        if (node.amount <= 0 || game.explored[cell] !== 1) continue;
        const height = node.kind === "ore" ? 0.4 + 0.6 * Math.min(1, node.amount / 2100) : 1;
        dummy.position.set(
          node.x,
          terrainHeight(node.x, node.z) + (node.kind === "ore" ? 1.2 * height : 0.45),
          node.z,
        );
        dummy.scale.set(1, height, 1);
        dummy.updateMatrix();
        const mesh = node.kind === "ore" ? ore : gas;
        mesh.setMatrixAt(mesh.count++, dummy.matrix);
      }
      ore.instanceMatrix.needsUpdate = gas.instanceMatrix.needsUpdate = true;
    },
    dispose: () => {
      for (const mesh of [ore, gas]) {
        mesh.geometry.dispose();
        mesh.material.map?.dispose();
        mesh.material.dispose();
      }
    },
  };
}
