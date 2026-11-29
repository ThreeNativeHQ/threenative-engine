// Generated for you. This is ordinary Three.js — edit or delete it freely.
//
// The hero is the combat mannequin (`assets/mannequin-combat.glb`, Quaternius UAL, CC0) in the
// blue role tint, a blade in the right hand and a disc shield on the left arm, both plain
// primitives. Every action plays one of the file's own clips; `Hero.ts` decides which.
import { SkeletalMesh3D, attachToBone, normaliseToMetres, skeletonBones } from "@threenative/core";
import {
  type AnimationClip,
  Box3,
  BoxGeometry,
  CylinderGeometry,
  Group,
  type Material,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
} from "three";
import { glow, grid, lit } from "./materials.js";
import { C, palette } from "./palette.js";

/** What `ctx.assets.model("mannequin-combat.glb")` hands back. */
export interface IMannequin {
  readonly scene: Object3D;
  readonly animations: readonly AnimationClip[];
}

/** The clips of `mannequin-combat.glb`, by the action `Hero.ts` plays them under. */
export const HERO_CLIPS = {
  block: "Sword_Idle",
  climb: "Jump_Start",
  dead: "Death01",
  hop: "Jump_Loop",
  hurt: "Hit_Chest",
  idle: "Idle_Loop",
  push: "Interact",
  roll: "Roll",
  run: "Jog_Fwd_Loop",
  slash: "Sword_Attack",
  walk: "Walk_Loop",
} as const;
export type HeroAction = keyof typeof HERO_CLIPS;

/** The mannequin's hands, by the names the rig authors them under. */
const RIGHT_HAND = "hand_r";
const LEFT_ARM = "lowerarm_l";

export interface IHeroRig {
  /** The figure's root, soles on the group's origin. */
  readonly group: Group;
  readonly character: SkeletalMesh3D;
  /** How far the figure's lowest posed point sits under its own origin, metres. */
  readonly soles: number;
  readonly bones: readonly string[];
  /** The disc on the left arm: shown while a fight is on, flashed when it turns a hit. */
  readonly shield: Group;
  flashShield(amount: number): void;
}

/** The sword: a blue-grey bar and a cross-guard, gripped at its own origin. */
export function createBlade(): Group {
  const blade = new Group();
  blade.name = "blade";
  const edge = new Mesh(
    new BoxGeometry(0.05, 0.62, 0.014),
    lit(C.blade, { metalness: 0.6, roughness: 0.35 }),
  );
  edge.position.y = 0.4;
  const guard = new Mesh(new BoxGeometry(0.2, 0.035, 0.04), lit(palette.accent));
  guard.position.y = 0.085;
  const grip = new Mesh(new CylinderGeometry(0.02, 0.02, 0.16, 8), lit(palette.structure));
  const glowBar = new Mesh(new BoxGeometry(0.012, 0.44, 0.016), glow(C.slash, 2.5));
  glowBar.position.y = 0.42;
  blade.add(edge, guard, grip, glowBar);
  for (const part of blade.children) part.castShadow = true;
  return blade;
}

/** The disc shield: a flat dark grid cylinder with a blue boss. */
function createShield(material: Material): Group {
  const shield = new Group();
  shield.name = "shield";
  const face = new Mesh(new CylinderGeometry(0.2, 0.2, 0.03, 20), material);
  face.rotation.x = Math.PI / 2;
  const boss = new Mesh(new CylinderGeometry(0.05, 0.05, 0.05, 12), lit(palette.accent));
  boss.rotation.x = Math.PI / 2;
  boss.position.z = 0.03;
  shield.add(face, boss);
  return shield;
}

/** The mannequin in the hero's role tint, with the shield on its arm. Fails by name on a missing clip. */
export function createHero(model: IMannequin, strideRoot: Object3D): IHeroRig {
  const character = new SkeletalMesh3D({
    clips: model.animations,
    requiredClips: Object.values(HERO_CLIPS),
    source: model.scene,
    strideRoot,
  });
  const root = character.root;
  // Metres, measured: the figure's head joint sits 1.4 m over its soles, which fills the capsule.
  normaliseToMetres(root, { axis: "height", metres: 1.4 });
  const material = new MeshStandardMaterial({ color: C.hero, metalness: 0, roughness: 0.6 });
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (mesh.isMesh !== true) return;
    mesh.material = material;
    mesh.castShadow = true;
  });
  const shieldMaterial = new MeshStandardMaterial({
    emissive: C.flash,
    emissiveIntensity: 0,
    map: grid(palette.structure).map,
    roughness: 0.6,
  });
  const shield = createShield(shieldMaterial);
  shield.visible = false;
  attachToBone(root, LEFT_ARM, shield);
  shield.position.set(0.12, 0.05, 0.14);
  shield.rotation.set(0, Math.PI / 2, 0);
  const group = new Group();
  group.add(root);
  const soles = new Box3().setFromObject(root, true).min.y;
  return {
    bones: skeletonBones(root),
    character,
    flashShield: (amount) => {
      shieldMaterial.emissiveIntensity = amount * 1.4;
    },
    group,
    shield,
    soles,
  };
}

/** Parents the blade to the right hand: a weapon stays in the hand that holds it. */
export function giveBlade(rig: IHeroRig, blade: Object3D): void {
  attachToBone(rig.character.root, RIGHT_HAND, blade);
  blade.rotation.set(Math.PI / 2, 0, 0);
}
