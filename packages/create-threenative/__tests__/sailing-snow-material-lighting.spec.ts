import { Scene } from "three";
import { expect, test, vi } from "vitest";
import { SUN_ILLUMINANCE, sunLight } from "../templates/sailing/src/render/atmosphere.js";
import {
  createLightingConvention as sailingConvention,
  setupLighting as sailingLights,
} from "../templates/sailing/src/render/lighting.js";
import { SUN_DIRECTION } from "../templates/sailing/src/render/sky.js";
import {
  createLightingConvention as snowConvention,
  setupLighting as snowLights,
} from "../templates/snow/src/render/lighting.js";
import { materialLightingEnabled } from "../templates/snow/src/render/quality.js";
test("sailing keeps the atmosphere sun and exposes independent material controls", () => {
  const scene = new Scene();
  const key = sailingLights(scene, { shadowMap: { enabled: false, type: 0 } });
  // One sun at the sky's own illuminance and direction: the sea is lit by the sky it reflects.
  expect(key.intensity).toBe(SUN_ILLUMINANCE);
  expect(key.position.clone().normalize().distanceTo(SUN_DIRECTION)).toBeLessThan(1e-9);
  expect(sunLight.current).toBe(key);
  expect(sailingConvention().rimGain).toBe(0.12);
});
test("snow preserves storm lights and defaults analytic fill to zero", () => {
  const scene = new Scene();
  const lights = snowLights(scene, { shadowMap: { enabled: false, type: 0 } });
  expect(scene.children).toHaveLength(4);
  lights.update({ x: 0, z: 0 }, 1);
  expect(lights.sun.intensity).toBeCloseTo(0.4);
  expect(snowConvention().fillGain).toBe(0);
  expect(snowConvention().rimGain).toBe(0.12);
  expect(materialLightingEnabled("high", { web: false, rendererKind: "webgpu" })).toBe(false);
});

test("sailing setup samples the generated sky without disposing its texture", async () => {
  const { prepareEnvironmentSample, loadedEnvironmentSample } = await import(
    "../templates/sailing/src/render/environmentSetup.js"
  );
  await prepareEnvironmentSample({}, { web: false, rendererKind: "webgpu" });
  const sample = loadedEnvironmentSample();
  expect(sample?.source).toBeDefined();
  expect(sample?.measurement.status).toBe("unknown");
  const dispose = vi.spyOn(sample?.source as { dispose(): void }, "dispose");
  await prepareEnvironmentSample({}, { web: false, rendererKind: "webgpu" });
  expect(dispose).not.toHaveBeenCalled();
});
