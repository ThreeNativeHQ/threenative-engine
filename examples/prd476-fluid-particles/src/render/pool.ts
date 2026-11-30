import type { RippleField } from "@threenative/core";
import {
  AmbientLight,
  BoxGeometry,
  type Camera,
  Color,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  type Scene,
  SphereGeometry,
} from "three";

export function createPoolView(
  ctx: { scene: Scene; camera: Camera },
  water: RippleField,
  radius: number,
) {
  const { scene, camera } = ctx;
  scene.background = new Color(0x102539);
  camera.position.set(3.7, 3.35, 4.2);
  camera.lookAt(0, 0, 0);

  const light = new DirectionalLight(0xe1f7ff, 2.8);
  light.position.set(-3, 5, -2);
  scene.add(new AmbientLight(0xb6d9ff, 1.4), light);

  const { size, resolution } = water;
  const floor = new PlaneGeometry(size, size, resolution - 1, resolution - 1);
  floor.rotateX(-Math.PI / 2);
  const surface = new Mesh(floor, new MeshStandardMaterial({ color: 0x178a9f, roughness: 0.27 }));
  scene.add(surface);

  const stone = new MeshStandardMaterial({ color: 0x718795, roughness: 0.72 });
  const wall = new BoxGeometry(size + 0.26, 0.5, 0.13);
  for (let side = 0; side < 4; side++) {
    const rim = new Mesh(wall, stone);
    const angle = (side * Math.PI) / 2;
    const edge = size / 2 + 0.065;
    rim.rotation.y = angle;
    rim.position.set(Math.sin(angle) * edge, -0.19, Math.cos(angle) * edge);
    scene.add(rim);
  }

  const positions = floor.getAttribute("position");
  let version = -1;
  const renderWater = () => {
    if (version === water.version) return;
    for (let k = 0; k < water.height.length; k++) positions.setY(k, water.height[k] as number);
    positions.needsUpdate = true;
    floor.computeVertexNormals();
    version = water.version;
  };
  const ball = new Mesh(
    new SphereGeometry(radius, 32, 24),
    new MeshStandardMaterial({ color: 0xf2a65a, roughness: 0.28 }),
  );
  return { ball, renderWater };
}
