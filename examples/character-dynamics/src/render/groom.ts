import { WorldEnvironment } from "@threenative/core";
// Game-owned look for the layered groom scene: every colour, light and material choice lives
// here, never in @threenative/metahuman. The hair passes take the starter kit's Marschner groom
// material, tuned for a warm brown groom under a back-left key light.
import {
  AmbientLight,
  Color,
  DirectionalLight,
  MeshStandardMaterial,
  type Object3D,
  Vector3,
} from "three";
import type { NodeMaterial } from "three/webgpu";
import { createGroomMaterial } from "../../../../packages/create-threenative/templates/starter/src/render/effects/hair.js";

export const groomBackground = new Color(0x263346);

/** The skin of the stand-in head and shoulders. */
export const skinMaterial = (): MeshStandardMaterial =>
  new MeshStandardMaterial({ color: 0xc89478, roughness: 0.62 });

/** The scalp under the hair: hair-coloured, so a gap between lock cards reads as hair, not skin. */
export const scalpMaterial = (): MeshStandardMaterial =>
  new MeshStandardMaterial({ color: 0x4a2c18, roughness: 0.9 });

/** The shirt on the shoulders. */
export const shirtMaterial = (): MeshStandardMaterial =>
  new MeshStandardMaterial({ color: 0x3f5c7a, roughness: 0.85 });

export function groomLights(): Object3D[] {
  const key = new DirectionalLight(0xffe4c4, 3);
  key.position.set(-2.5, 4.5, 3.5);
  const rim = new DirectionalLight(0xb8d0ff, 1.4);
  rim.position.set(2.5, 3, -4);
  return [new AmbientLight(0xd5e3ff, 1.3), key, rim];
}

/** The single-sample path (`?aa=fxaa`). Fine strands blend into every sample of the default 4x
 * MSAA target, which costs most of the hair pass. This path renders one sample
 * (`renderer.antialias: false`) and FXAA smooths edges after the tone curve. FXAA kept the strands
 * continuous where SMAA dotted them, but the head and neck rims still step against 4x MSAA, so it
 * is not the default. Every other stage is off: the same filmic curve at a
 * fixed exposure of 1 as the renderer default, and no bloom, vignette, ambient occlusion,
 * local exposure, screen-space GI or reflections. */
export const groomEnvironment = (): WorldEnvironment =>
  new WorldEnvironment({
    screenSpaceAA: "fxaa",
    samples: 0,
    tonemapMode: "filmic",
    exposure: 1,
    autoExposureEnabled: false,
    localExposureEnabled: false,
    bloomEnabled: false,
    unrealBloomEnabled: false,
    gtaoEnabled: false,
    vignetteAmount: 0,
    finalGatherMethod: "none",
    ssgiEnabled: false,
    ssrEnabled: false,
  });

/** Fine strands drawn at least 2 pixels wide at half the opacity: one sample a pixel misses the
 * centres along a 1-pixel ribbon and dots it. */
export const groomStrandPixels = 2;

/** The beauty pass unchanged: composing it installs the chain that runs `screenSpaceAA`, which
 * `WorldEnvironment` otherwise skips when no other stage runs. */
export const groomFrame: NonNullable<Parameters<WorldEnvironment["apply"]>[3]> = {
  baseColour: (beauty) => beauty.getTextureNode("output"),
};

/** One material per HairGroom3D pass, with the groom's surface inputs. */
export function groomMaterial(surface: {
  readonly tangent: Parameters<typeof createGroomMaterial>[0]["tangent"];
  readonly station: Parameters<typeof createGroomMaterial>[0]["station"];
  readonly reach: Parameters<typeof createGroomMaterial>[0]["reach"];
}): NodeMaterial {
  return createGroomMaterial(surface, {
    color: 0x7a4a2a,
    rootColor: 0x5e3820,
    lightColor: 0xfff0dc,
    lightDirection: new Vector3(-0.45, 0.6, 0.65),
    roughness: 0.35,
    rootLength: 0.02,
    rootFeather: 0.25,
    ambient: 0.55,
  });
}
