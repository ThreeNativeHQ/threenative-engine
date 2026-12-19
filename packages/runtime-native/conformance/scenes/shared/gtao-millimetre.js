import * as THREE from "three/webgpu";
import { pass, vec3, vec4 } from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { startVisualScene } from "./scene-support.js";

// PRD-1008: GTAO at a millimetre world radius, as the oral close-up uses it (gtaoRadius 6 mm, near plane 5 mm). A
// 30 x 20 x 20 mm cavity open toward the camera holds a 6 mm "tongue" sphere on its floor; the output is GTAO's
// occlusion as grey. Upstream three darkens the cavity's corners and the sphere's contact; the owned engine must too.
export async function startScene(canvas, dimensions) {
  return startVisualScene(
    canvas,
    dimensions,
    "gtao-millimetre",
    ({ scene, camera, renderer }) => {
      const material = new THREE.MeshBasicNodeMaterial({ color: 0xffffff, side: THREE.DoubleSide });
      const wall = (w, h, x, y, z, rx, ry) => {
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
        mesh.position.set(x, y, z);
        mesh.rotation.set(rx, ry, 0);
        scene.add(mesh);
      };
      const half = Math.PI / 2;
      wall(0.03, 0.02, 0, 0, -0.01, 0, 0); // back
      wall(0.03, 0.02, 0, -0.01, 0, -half, 0); // floor
      wall(0.03, 0.02, 0, 0.01, 0, half, 0); // roof
      wall(0.02, 0.02, -0.015, 0, 0, 0, half); // left
      wall(0.02, 0.02, 0.015, 0, 0, 0, -half); // right
      const tongue = new THREE.Mesh(new THREE.SphereGeometry(0.006, 48, 24), material);
      tongue.position.set(0.004, -0.007, -0.002);
      scene.add(tongue);
      camera.position.set(0, 0.006, 0.07);
      camera.lookAt(0, -0.002, -0.004);
      const scenePass = pass(scene, camera);
      const occlusion = ao(scenePass.getTextureNode("depth"), null, camera);
      occlusion.radius.value = 0.006;
      const pipeline = new THREE.RenderPipeline(renderer);
      pipeline.outputNode = vec4(vec3(occlusion.getTextureNode().r), 1);
      return { detail: { gtaoRadius: 0.006, near: camera.near }, render: () => pipeline.render() };
    },
    {
      background: 0x000000,
      camera: (dimensions) => new THREE.PerspectiveCamera(30, dimensions.width / dimensions.height, 0.005, 20),
    },
  );
}
