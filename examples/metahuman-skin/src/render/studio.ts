import {
  Color,
  DirectionalLight,
  HemisphereLight,
  type PerspectiveCamera,
  type Scene,
  Vector3,
} from "three";

/** One framed shot: camera, aim, and the key/back light balance. */
interface IPose {
  readonly name: string;
  readonly eye: readonly [number, number, number];
  readonly aim: readonly [number, number, number];
  readonly key: number;
  readonly back: number;
  /** Index into `SKIN_DIAGNOSTIC_VIEWS`; 0 (Shaded) when omitted. */
  readonly view?: number;
}

/**
 * Macro (~0.05 m, ~0.04 mm per pixel: full pore relief), a dolly out to 3.2 m where the micro
 * fetch fades and LEAN widening must keep the highlight steady, then the ear and hand backlit.
 */
export const POSES: readonly IPose[] = [
  { name: "macro", eye: [0.062, 1.632, 0.112], aim: [0.04, 1.625, 0.07], key: 3, back: 1.2 },
  { name: "dolly-near", eye: [0.22, 1.7, 0.55], aim: [0, 1.66, 0], key: 3, back: 1.2 },
  { name: "dolly-mid", eye: [0.6, 1.8, 1.5], aim: [0, 1.66, 0], key: 3, back: 1.2 },
  { name: "dolly-far", eye: [1.28, 2, 3.2], aim: [0, 1.66, 0], key: 3, back: 1.2 },
  { name: "backlight", eye: [0.16, 1.645, 0.42], aim: [0.15, 1.645, 0], key: 0.35, back: 2 },
  // Diagnostic views: tissue thickness at the backlight framing, LEAN detail fade at the near dolly.
  {
    name: "view-thickness",
    eye: [0.16, 1.645, 0.42],
    aim: [0.15, 1.645, 0],
    key: 3,
    back: 1.2,
    view: 5,
  },
  {
    name: "view-detail-fade",
    eye: [0.22, 1.7, 0.55],
    aim: [0, 1.66, 0],
    key: 3,
    back: 1.2,
    view: 10,
  },
];

/**
 * Studio rig: warm key from the front left, cool sky fill and a back light on the camera axis
 * behind the aim point. Kept on axis, it only reaches the camera through tissue; off axis it
 * becomes a rim light whose sub-pixel band on a finger edge aliases into single bright pixels.
 */
export function createStudio(scene: Scene) {
  // A mid-grey backdrop keeps the metered exposure on the skin when the head is small in frame.
  scene.background = new Color(0x6e7079);
  const sky = new HemisphereLight(0xdfe6ff, 0x3a3330, 0.55);
  const key = new DirectionalLight(0xfff1e6, 3);
  key.position.set(1.4, 2.6, 2.2);
  const back = new DirectionalLight(0xfff4ea, 1.2);
  scene.add(sky, key, back, back.target);

  return (camera: PerspectiveCamera, pose: IPose) => {
    camera.fov = 35;
    camera.near = 0.01;
    camera.far = 50;
    camera.updateProjectionMatrix();
    camera.position.set(...pose.eye);
    camera.lookAt(...pose.aim);
    const aim = new Vector3(...pose.aim);
    back.target.position.copy(aim);
    back.position.copy(aim).addScaledVector(aim.clone().sub(camera.position).normalize(), 2.4);
    key.intensity = pose.key;
    back.intensity = pose.back;
  };
}
