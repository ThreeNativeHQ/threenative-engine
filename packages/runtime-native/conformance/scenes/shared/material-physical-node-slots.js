import * as THREE from "three/webgpu";
import { color, float, positionLocal } from "three/tsl";
import { startVisualScene } from "./scene-support.js";

// PRD-1011: the physical node slots the portrait eye, lash and makeup graphs set. Five spheres under one light:
// a clearcoatNode on a material with clearcoat 0, a clearcoatRoughnessNode, a sheenNode with a sheenRoughnessNode,
// a graph-driven specularIntensityNode, and the plain physical baseline.
export function startScene(canvas, dimensions) {
  return startVisualScene(canvas, dimensions, "material-physical-node-slots", ({ scene }) => {
    const geometry = new THREE.SphereGeometry(0.45, 64, 32);
    const add = (x, setup) => {
      const material = new THREE.MeshPhysicalNodeMaterial({ color: 0x6a2f3a, roughness: 0.55, metalness: 0 });
      setup(material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.x = x;
      scene.add(mesh);
      return mesh;
    };
    const spheres = [
      add(-1.8, () => {}),
      add(-0.9, (m) => {
        m.clearcoatNode = float(1);
      }),
      add(0, (m) => {
        m.clearcoat = 1;
        m.clearcoatRoughnessNode = float(0.45);
      }),
      add(0.9, (m) => {
        m.sheenNode = color(0.9, 0.75, 1);
        m.sheenRoughnessNode = float(0.35);
      }),
      add(1.8, (m) => {
        m.roughness = 0.25;
        m.specularIntensityNode = positionLocal.y.mul(1.1).add(0.5).clamp(0, 1);
      }),
    ];
    const light = new THREE.DirectionalLight(0xffffff, 3);
    light.position.set(-2, 2.5, 3);
    scene.add(light, new THREE.AmbientLight(0x30384a, 0.6));
    return { spheres, light };
  });
}
