import {
  Color,
  DirectionalLight,
  HemisphereLight,
  type PerspectiveCamera,
  type Scene,
  Vector3,
} from "three";

/** One framed shot: camera, aim and the held blink closure. */
interface IPose {
  readonly name: string;
  readonly eye: readonly [number, number, number];
  readonly aim: readonly [number, number, number];
  readonly blink: number;
}

const PORTRAIT_EYE = [0.07, 1.6, 0.47] as const;
const PORTRAIT_AIM = [0, 1.578, 0.09] as const;
// ~0.05 mm per pixel on the right eye: iris fibres, the caustic crescent and the lower tear line.
const MACRO_EYE = [0.044, 1.611, 0.158] as const;
const MACRO_AIM = [0.034, 1.6065, 0.09] as const;

/** Close-up neutral, then the eye macro open, mid-blink and shut, then the portrait shut. */
export const POSES: readonly IPose[] = [
  { name: "portrait-neutral", eye: PORTRAIT_EYE, aim: PORTRAIT_AIM, blink: 0 },
  { name: "eye-neutral", eye: MACRO_EYE, aim: MACRO_AIM, blink: 0 },
  { name: "eye-blink", eye: MACRO_EYE, aim: MACRO_AIM, blink: 0.55 },
  { name: "eye-closed", eye: MACRO_EYE, aim: MACRO_AIM, blink: 1 },
  { name: "portrait-blink", eye: PORTRAIT_EYE, aim: PORTRAIT_AIM, blink: 1 },
];

/** Key direction in head space; the eye graph's caustic crescent reads the same vector. */
export const KEY_DIRECTION = new Vector3(-0.4, 0.65, 0.65).normalize();

/** Studio rig: warm key above left, cool sky fill and a soft rim from behind. */
export function createStudio(scene: Scene) {
  scene.background = new Color(0x5d6068);
  const sky = new HemisphereLight(0xdfe6ff, 0x3a3330, 0.7);
  const key = new DirectionalLight(0xfff1e6, 3.2);
  key.target.position.set(0, 1.6, 0.08);
  key.position.copy(key.target.position).addScaledVector(KEY_DIRECTION, 2);
  const rim = new DirectionalLight(0xe8eeff, 1.1);
  rim.position.set(0.9, 1.9, -1.6);
  rim.target.position.set(0, 1.6, 0.05);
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
