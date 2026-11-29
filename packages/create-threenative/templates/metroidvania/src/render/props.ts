// Generated for you. Every prop on the map is a few primitives on the grid materials: no asset.
import {
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  OctahedronGeometry,
  TorusGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { propMaterial, structureMaterial } from "./materials.js";
import { palette } from "./palette.js";

/** The player: dark blue-grey, so the light floor frames it. */
export const playerMaterial = new MeshStandardMaterial({ color: 0x3d4a5c, roughness: 0.5 });
/** The sentry: rust red, the one figure that hurts. */
export const sentryMaterial = new MeshStandardMaterial({ color: 0x9a4a32, roughness: 0.6 });

/**
 * Swap the skin material on a cloned rig, so one asset dresses the player and the sentry apart.
 * Only skinned meshes change.
 */
export function dress(rig: Object3D, material: MeshStandardMaterial): void {
  rig.traverse((object) => {
    const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
    if (mesh.isSkinnedMesh === true) mesh.material = material;
  });
}

const saveIdle = new MeshStandardMaterial({ color: 0x5f7f8f, emissive: 0x10232c, roughness: 0.5 });
const saveLit = new MeshStandardMaterial({ color: 0x7fd0f0, emissive: 0x2a7ea0, roughness: 0.4 });

/** A save point: a low plinth with a ring that lights up while it holds the run. */
export function createSavePoint(): { readonly root: Group; readonly light: (on: boolean) => void } {
  const root = new Group();
  root.name = "save-point";
  const plinth = new Mesh(new CylinderGeometry(0.9, 1, 0.12, 32), structureMaterial);
  plinth.position.y = 0.06;
  plinth.receiveShadow = true;
  root.add(plinth);
  const ring = new Mesh(new TorusGeometry(0.7, 0.06, 8, 40), saveIdle);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.16;
  root.add(ring);
  const post = new Mesh(new CylinderGeometry(0.08, 0.08, 1.4, 12), saveIdle);
  post.position.set(0, 0.8, -0.75);
  post.castShadow = true;
  root.add(post);
  return {
    light: (on) => {
      ring.material = on ? saveLit : saveIdle;
      post.material = on ? saveLit : saveIdle;
    },
    root,
  };
}

/** The ability: the accent colour, floating over a pedestal, so it reads as "take me". */
export function createAbilityOrb(): { readonly root: Group; readonly orb: Mesh } {
  const root = new Group();
  root.name = "ability";
  const pedestal = new Mesh(new RoundedBoxGeometry(0.8, 0.9, 0.8, 2, 0.04), structureMaterial);
  pedestal.position.y = 0.45;
  pedestal.castShadow = true;
  pedestal.receiveShadow = true;
  root.add(pedestal);
  const orb = new Mesh(
    new OctahedronGeometry(0.32),
    new MeshStandardMaterial({ color: palette.accent, emissive: 0x1a3c8a, roughness: 0.35 }),
  );
  orb.position.y = 1.4;
  orb.castShadow = true;
  root.add(orb);
  return { orb, root };
}

/** The health upgrade: a red gem, the colour the health bar is drawn in. */
export function createHealthUpgrade(): { readonly root: Group; readonly gem: Mesh } {
  const root = new Group();
  root.name = "health-upgrade";
  const pedestal = new Mesh(new RoundedBoxGeometry(0.8, 0.9, 0.8, 2, 0.04), structureMaterial);
  pedestal.position.y = 0.45;
  pedestal.castShadow = true;
  pedestal.receiveShadow = true;
  root.add(pedestal);
  const gem = new Mesh(
    new IcosahedronGeometry(0.3),
    new MeshStandardMaterial({ color: 0xd8443a, emissive: 0x5a1210, roughness: 0.35 }),
  );
  gem.position.y = 1.4;
  gem.castShadow = true;
  root.add(gem);
  return { gem, root };
}

/** The gate: one slab in the accent colour that sinks into the floor when the ability opens it. */
export function createGate(width: number, height: number): Mesh {
  const gate = new Mesh(new RoundedBoxGeometry(width, height, 0.3, 2, 0.03), propMaterial);
  gate.name = "gate";
  gate.castShadow = true;
  gate.receiveShadow = true;
  return gate;
}
