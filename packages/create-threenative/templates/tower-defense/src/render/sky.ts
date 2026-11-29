// The board uses the clear procedural atmosphere as backdrop and indirect light.
import {
  DataTexture,
  EquirectangularReflectionMapping,
  Fog,
  LinearFilter,
  SRGBColorSpace,
  type Scene,
  Vector3,
} from "three";
import { SUN_ILLUMINANCE, SUN_KELVIN, bakeSkyRadiance, temperatureColour } from "./atmosphere.js";
import { palette } from "./palette.js";

export const SUN_DIRECTION = new Vector3(-18, 30, 17).normalize();

const RADIANCE_RANGE = 4;
const environments = new Map<boolean, DataTexture>();

function bakeEnvironment(softwareAdapter: boolean): DataTexture {
  const width = softwareAdapter ? 32 : 64;
  const height = width / 2;
  const radiance = bakeSkyRadiance(SUN_DIRECTION, width, height, true);
  const tint = temperatureColour(SUN_KELVIN);
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const source = (y * width + x) * 3;
      const target = ((height - y - 1) * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = Math.min(
          1,
          ((radiance[source + channel] ?? 0) * (tint[channel] ?? 0) * SUN_ILLUMINANCE) /
            RADIANCE_RANGE,
        );
        const srgb = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
        pixels[target + channel] = Math.round(255 * srgb);
      }
      pixels[target + 3] = 255;
    }
  }
  const texture = new DataTexture(pixels, width, height);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function setupSky(scene: Scene, softwareAdapter = false): void {
  let environment = environments.get(softwareAdapter);
  if (environment === undefined) {
    environment = bakeEnvironment(softwareAdapter);
    environments.set(softwareAdapter, environment);
  }
  scene.background = environment;
  scene.backgroundIntensity = RADIANCE_RANGE;
  scene.environment = environment;
  scene.environmentIntensity = RADIANCE_RANGE;
  scene.fog = new Fog(palette.world.horizon, 75, 155);
}
