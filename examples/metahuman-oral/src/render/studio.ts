import {
  Color,
  DirectionalLight,
  HemisphereLight,
  type PerspectiveCamera,
  type Scene,
  Vector3,
} from "three";

/** One framed shot: camera, aim and the held mouth pose. */
export interface IPose {
  readonly name: string;
  readonly eye: readonly [number, number, number];
  readonly aim: readonly [number, number, number];
  readonly jawOpen: number;
  readonly partUpper: number;
  readonly partLower: number;
}

/** Closed bite with parted lips, then the open mouth at jawOpen 0.7, then the incisal macro. */
export const POSES: readonly IPose[] = [
  {
    name: "closed-bite",
    eye: [0.02, 1.545, 0.27],
    aim: [0, 1.536, 0.11],
    jawOpen: 0,
    partUpper: 0.0042,
    partLower: 0.0036,
  },
  {
    name: "open-mouth",
    eye: [0.02, 1.56, 0.27],
    aim: [0, 1.528, 0.1],
    jawOpen: 0.7,
    partUpper: 0.0045,
    partLower: 0.003,
  },
  {
    name: "incisal-macro",
    eye: [0.012, 1.548, 0.19],
    aim: [0, 1.532, 0.105],
    jawOpen: 0.7,
    partUpper: 0.0045,
    partLower: 0.003,
  },
];

/** Key direction in head space, toward the light; the oral gate reads the same vector. */
export const KEY_DIRECTION = new Vector3(-0.35, 0.3, 0.9).normalize();

/** Studio rig: warm key in front above left, cool sky fill and a soft rim from behind. */
export function createStudio(scene: Scene) {
  scene.background = new Color(0x5d6068);
  const sky = new HemisphereLight(0xdfe6ff, 0x3a3330, 0.7);
  const key = new DirectionalLight(0xfff1e6, 3.2);
  key.target.position.set(0, 1.536, 0.1);
  key.position.copy(key.target.position).addScaledVector(KEY_DIRECTION, 2);
  const rim = new DirectionalLight(0xe8eeff, 1.1);
  rim.position.set(0.9, 1.9, -1.6);
  rim.target.position.set(0, 1.536, 0.05);
  scene.add(sky, key, key.target, rim, rim.target);

  return (camera: PerspectiveCamera, pose: IPose) => {
    camera.fov = 30;
    camera.near = 0.005;
    camera.far = 20;
    camera.updateProjectionMatrix();
    camera.position.set(...pose.eye);
    camera.lookAt(...pose.aim);
  };
}
