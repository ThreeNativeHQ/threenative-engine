import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  type PerspectiveCamera,
  PlaneGeometry,
  type Scene,
  Vector3,
} from "three";

/** One framed shot: camera position and aim, world metres. */
interface IPose {
  readonly name: string;
  readonly eye: readonly [number, number, number];
  readonly aim: readonly [number, number, number];
}

/** Hand fan, fingernail macro, tiptoe foot from the medial side at floor level, toenail macro. */
export const POSES: readonly IPose[] = [
  { name: "hand-fan", eye: [0.34, 0.69, 0.44], aim: [0.335, 0.675, 0] },
  { name: "nail-macro", eye: [0.322, 0.772, 0.13], aim: [0.322, 0.757, 0.005] },
  { name: "foot-tiptoe", eye: [-0.3, 0.06, 0.25], aim: [0.16, 0.05, 0.075] },
  { name: "toe-macro", eye: [0.16, 0.1, 0.37], aim: [0.172, 0.014, 0.17] },
];

const KEY_DIRECTION = new Vector3(-0.45, 0.7, 0.55).normalize();

/** Studio rig: warm key above left, cool sky fill, a soft rim from behind and a grey floor. */
export function createStudio(scene: Scene) {
  scene.background = new Color(0x5d6068);
  const sky = new HemisphereLight(0xdfe6ff, 0x3a3330, 0.75);
  const key = new DirectionalLight(0xfff1e6, 3);
  key.target.position.set(0.2, 0.3, 0.05);
  key.position.copy(key.target.position).addScaledVector(KEY_DIRECTION, 2);
  const rim = new DirectionalLight(0xe8eeff, 1.1);
  rim.position.set(0.9, 1.4, -1.6);
  rim.target.position.set(0.2, 0.3, 0);
  const floor = new Mesh(
    new PlaneGeometry(3, 3),
    new MeshStandardMaterial({ color: 0x6b6e75, roughness: 0.85 }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(sky, key, key.target, rim, rim.target, floor);

  return (camera: PerspectiveCamera, pose: IPose) => {
    camera.fov = 30;
    camera.near = 0.005;
    camera.far = 20;
    camera.updateProjectionMatrix();
    camera.position.set(...pose.eye);
    camera.lookAt(...pose.aim);
  };
}
