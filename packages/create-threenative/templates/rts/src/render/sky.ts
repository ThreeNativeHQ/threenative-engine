import {
  DataTexture,
  EquirectangularReflectionMapping,
  FogExp2,
  LinearFilter,
  type Scene,
  Vector3,
} from "three";
import { SUN_ILLUMINANCE, bakeSkyRadiance } from "./atmosphere.js";
import { palette } from "./palette.js";

export const SUN_DIRECTION = new Vector3(-35, 70, -20).normalize();

/** Bake the procedural atmosphere once. Byte pixels also feed the owned renderer's sky light. */
export function setupSky(scene: Scene, softwareAdapter = false): DataTexture {
  const width = softwareAdapter ? 64 : 128;
  const height = width / 2;
  const radiance = bakeSkyRadiance(SUN_DIRECTION, width, height, true);
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const source = (row * width + column) * 3;
      const target = ((height - 1 - row) * width + column) * 4;
      for (let channel = 0; channel < 3; channel += 1)
        pixels[target + channel] = Math.round(
          255 * Math.min(1, (radiance[source + channel] ?? 0) * SUN_ILLUMINANCE),
        );
      pixels[target + 3] = 255;
    }
  }
  const sky = new DataTexture(pixels, width, height);
  sky.mapping = EquirectangularReflectionMapping;
  sky.minFilter = sky.magFilter = LinearFilter;
  sky.needsUpdate = true;
  scene.background = sky;
  scene.environment = sky;
  scene.fog = new FogExp2(palette.sky, 0.0016);
  return sky;
}
