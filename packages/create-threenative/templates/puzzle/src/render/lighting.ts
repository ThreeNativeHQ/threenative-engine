// Generated for you. This is ordinary Three.js — edit or delete it freely.
// ThreeNative does not read this file.
//
// A dark room with two warm lamps in it (authored with the props themselves, in `vault.ts`). The
// whole read of this picture is that the *ambient* is almost nothing and every bright surface is
// bright because a named source is pointing at it, so the temptation to raise the fill until the
// crates are comfortably visible has to be resisted: the moment the floor stops being near-black
// the picture stops being a vault.
import type { ISceneResourceOptions } from "@threenative/core";
import { Color, DirectionalLight, HemisphereLight, PCFShadowMap, type Scene, Vector3 } from "three";

type ShadowRenderer = { shadowMap: { enabled: boolean; type: number } };

/** Returns the key light: the godrays stage raymarches a shadow map and refuses a shadowless one. */
export function setupLighting(
  scene: Scene,
  renderer: ShadowRenderer,
  mobile = false,
  options: ISceneResourceOptions = {},
): DirectionalLight {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  // Sky above, floor bounce below, both cold and both very quiet.
  scene.add(new HemisphereLight(0x5a7cc0, 0x26324a, 1.1));

  // The key. Warm, high, and from the lantern side, so crate tops catch a little of the same
  // colour the plaster does and the shadows all fall the same way.
  const key = new DirectionalLight(0xffe2c0, 1.8);
  key.position.set(-7, 15, 5);
  key.castShadow = true;
  const size = mobile ? 1024 : 2048;
  key.shadow.mapSize.set(size, size);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 46;
  // The extent covers the whole room and nothing else: the vault is 16 x 11 metres and a shadow
  // camera any wider spends its texels outside the walls.
  const extent = 10;
  key.shadow.camera.left = -extent;
  key.shadow.camera.right = extent;
  key.shadow.camera.top = extent;
  key.shadow.camera.bottom = -extent;
  key.shadow.bias = -0.0006;
  // Rounded geometry self-shadows at grazing angles without this, and the bias alone would have
  // to grow big enough to detach the contact shadow under every crate.
  key.shadow.normalBias = 0.035;
  // PCFShadowMap filters softly only with a radius; the soft PCF type this file used ignored it.
  key.shadow.radius = 2;
  scene.add(key);

  // The rim: cold, low and shadowless, from the far corner the lanterns never reach. A crate's
  // shadowed side is otherwise the same black as the floor it stands on, and the pile stops
  // reading as forty separate boxes.
  const rim = new DirectionalLight(0x6f9aea, 0.7);
  rim.position.set(9, 5, -7);
  scene.add(rim);

  if (options.sceneResources !== undefined) {
    const disposeKey = key.dispose.bind(key);
    key.dispose = options.sceneResources.own(
      "lighting",
      () => {
        key.removeFromParent();
        disposeKey();
      },
      options.ownership,
    );
    const disposeRim = rim.dispose.bind(rim);
    rim.dispose = options.sceneResources.own(
      "lighting",
      () => {
        rim.removeFromParent();
        disposeRim();
      },
      options.ownership,
    );
  }
  return key;
}

/** Existing authored rim/fill is preserved; opt in to extra terms with the named gains. */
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
    rimGain: 0,
    fillGain: 0,
    fillColor: new Color(0x667b9d),
    fillDirection: new Vector3(0, 1, 1).normalize(),
    fillAngularSize: 0.7,
    darkThreshold: 0.001,
    maxSourceTexels: 65536,
    ...overrides,
  };
}
