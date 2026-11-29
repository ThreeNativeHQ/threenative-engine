// Generated for you. This is ordinary Three.js — edit or delete it freely.
// ThreeNative does not read this file.
//
// One sun. The sky in `sky.ts` is the fill light — its environment reaches every face the
// sun misses — so there is no hemisphere or ambient light stacked on top to flatten the frame.
import { Color, DirectionalLight, Object3D, PCFSoftShadowMap, type Scene, Vector3 } from "three";
import {
  SUN_ILLUMINANCE,
  SUN_KELVIN,
  sunLight,
  sunLightTransmittance,
  temperatureColour,
} from "./atmosphere.js";
import { SUN_DIRECTION } from "./sky.js";

/** The sun as Unreal's default level has it: 6 lux at 6500 K, tinted by the air it crosses. */
function atmosphereSun(): DirectionalLight {
  const tint = temperatureColour(SUN_KELVIN);
  const through = sunLightTransmittance(Math.asin(Math.min(1, Math.max(-1, SUN_DIRECTION.y))));
  const colour = new Color().setRGB(
    tint[0] * through[0],
    tint[1] * through[1],
    tint[2] * through[2],
  );
  const key = new DirectionalLight(colour, SUN_ILLUMINANCE);
  // `gpuSky.ts` re-tints it when the sun moves.
  sunLight.current = key;
  return key;
}

type ShadowRenderer = { shadowMap: { enabled: boolean; type: number } };

/** The sun sits this far from the runner along `SUN_DIRECTION`, metres. */
const SUN_DISTANCE = 40;

export interface ILighting {
  /** The key light, returned because `WorldEnvironment`'s godrays stage raymarches its shadow map. */
  readonly key: DirectionalLight;
  /** Aimed at the runner every frame, so one map covers the route instead of 100 m of it. */
  follow(player: Vector3): void;
}

export function setupLighting(scene: Scene, renderer: ShadowRenderer, mobile = false): ILighting {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;

  const key = atmosphereSun();
  key.name = "key-light";
  const offset = SUN_DIRECTION.clone().multiplyScalar(SUN_DISTANCE);
  key.position.copy(offset);
  const target = new Object3D();
  target.name = "key-light-target";
  scene.add(target, key);
  key.target = target;
  key.castShadow = true;
  // The camera never sees more than about 40 m of the route at once, so the map is fitted to that
  // window and travels with the runner. 4096 px over 44 m is about a centimetre a texel; phones
  // take 2048 px over 28 m. Fitted to the whole 100 m route, every shadow would be the size of
  // the runner's hand.
  const size = mobile ? 2048 : 4096;
  const extent = mobile ? 14 : 22;
  key.shadow.mapSize.set(size, size);
  key.shadow.radius = 2;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 120;
  key.shadow.camera.left = -extent;
  key.shadow.camera.right = extent;
  key.shadow.camera.top = extent;
  key.shadow.camera.bottom = -extent;
  // Small biases: a large normal bias is what lifts a shadow off the feet of the thing casting it.
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.005;
  return {
    follow(player: Vector3): void {
      key.position.set(player.x + offset.x, player.y + offset.y, player.z + offset.z);
      target.position.copy(player);
      target.updateMatrixWorld();
    },
    key,
  };
}

/** Material conventions are game-owned; each scene gets independent mutable controls. */
export interface ILightingConvention {
  rimGain: number;
  fillGain: number;
  fillColor: Color;
  fillDirection: Vector3;
  fillAngularSize: number;
  darkThreshold: number;
  maxSourceTexels: number;
}
export function createLightingConvention(
  overrides: Partial<ILightingConvention> = {},
): ILightingConvention {
  return {
    rimGain: 0.12,
    fillGain: 1,
    fillColor: new Color(0x667b9d),
    fillDirection: new Vector3(0, 1, 1).normalize(),
    fillAngularSize: 0.7,
    darkThreshold: 0.001,
    maxSourceTexels: 65536,
    ...overrides,
  };
}
