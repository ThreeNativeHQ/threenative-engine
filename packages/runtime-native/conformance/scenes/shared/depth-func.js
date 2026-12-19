import { THREE, assertCondition, startVisualScene } from "./scene-support.js";

// material.depthFunc picks the depth compare. A red plane level with the orange one fails LessDepth and stays hidden;
// a green plane behind the grey one passes GreaterDepth only where the grey plane is nearer. An engine that tests every
// material LessEqual shows the red plane and hides the green one.
export function startScene(canvas, dimensions) {
  return startVisualScene(canvas, dimensions, "depth-func", ({ scene }) => {
    const plane = (width, height, color, z, renderOrder, extra = {}) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(width, height),
        new THREE.MeshBasicMaterial({ color, ...extra }),
      );
      mesh.position.z = z;
      mesh.renderOrder = renderOrder;
      return mesh;
    };
    const grey = plane(2.4, 1.6, 0x718096, -0.3, 0);
    const orange = plane(1.3, 0.8, 0xf6ad55, 0, 1);
    const level = new THREE.Mesh(
      orange.geometry,
      new THREE.MeshBasicMaterial({ color: 0xe53e3e, transparent: true, depthFunc: THREE.LessDepth }),
    );
    level.renderOrder = 2;
    const behind = plane(1.0, 1.2, 0x48bb78, -0.6, 3, { transparent: true, depthFunc: THREE.GreaterDepth });
    behind.position.x = 0.9;
    scene.add(grey, orange, level, behind);
    assertCondition(level.material.depthFunc === THREE.LessDepth, "depthFunc LessDepth must read back");
    assertCondition(behind.material.depthFunc === THREE.GreaterDepth, "depthFunc GreaterDepth must read back");
    return { detail: { level: level.material.depthFunc, behind: behind.material.depthFunc } };
  });
}
