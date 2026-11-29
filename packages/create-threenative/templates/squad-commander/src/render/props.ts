// Generated for you. Every prop on the field is a few primitives on the grid materials: no asset.
import {
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  RingGeometry,
  SphereGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { propMaterial, structureMaterial } from "./materials.js";
import { palette } from "./palette.js";

/** The leader: dark blue-grey, so it reads apart from the light followers around it. */
export const leaderMaterial = new MeshStandardMaterial({ color: 0x3d4a5c, roughness: 0.5 });
/** Every follower: one warm tint, so the swarm reads as one crowd against the grey grid. */
export const followerMaterial = new MeshStandardMaterial({
  color: palette.follower,
  roughness: 0.55,
});

/**
 * Swap the skin material on a cloned rig, so one asset dresses the leader and the followers apart.
 * Only skinned meshes change.
 */
export function dress(rig: Object3D, material: MeshStandardMaterial): void {
  rig.traverse((object) => {
    const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
    if (mesh.isSkinnedMesh === true) mesh.material = material;
  });
}

/** A load: a rounded crate in the touchable colour, as wide as its radius says. */
export function createCargo(radius: number): Group {
  const group = new Group();
  group.name = "cargo";
  const height = radius * 1.1;
  const crate = new Mesh(
    new RoundedBoxGeometry(radius * 1.6, height, radius * 1.6, 2, 0.04),
    propMaterial,
  );
  crate.position.y = height / 2;
  crate.castShadow = true;
  crate.receiveShadow = true;
  group.add(crate);
  return group;
}

const pipOff = new MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.6 });
const pipOn = new MeshStandardMaterial({
  color: palette.follower,
  emissive: palette.follower,
  emissiveIntensity: 0.6,
});

/**
 * The carry count over a load: one pip for each carrier it needs, lit as they take hold. More
 * holders than the minimum light every pip.
 */
export function attachCarryPips(root: Group, min: number, radius: number): void {
  const pips = new Group();
  pips.name = "carry-pips";
  const geometry = new SphereGeometry(0.09, 12, 8);
  for (let index = 0; index < min; index += 1) {
    const pip = new Mesh(geometry, pipOff);
    pip.position.set((index - (min - 1) / 2) * 0.24, radius * 1.1 + 0.45, 0);
    pips.add(pip);
  }
  root.add(pips);
}

export function showCarryCount(root: Group, holders: number, min: number): void {
  const pips = root.getObjectByName("carry-pips");
  if (pips === undefined) return;
  for (let index = 0; index < min; index += 1) {
    const pip = pips.children[index] as Mesh | undefined;
    if (pip !== undefined) pip.material = index < holders ? pipOn : pipOff;
  }
}

/** The predator: a squat body, a jaw that drops to bite, two eyes. Rotate the root to steer. */
export interface IPredatorMesh {
  readonly root: Group;
  readonly figure: Group;
  readonly body: Mesh;
  readonly jaw: Mesh;
}

const predatorSkin = new MeshStandardMaterial({ color: 0xb2473a, roughness: 0.6 });
const predatorMouth = new MeshStandardMaterial({ color: 0x2a1614, roughness: 0.8 });
const eyeMaterial = new MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.3 });

export function createPredator(radius: number): IPredatorMesh {
  const root = new Group();
  root.name = "predator";
  const figure = new Group();
  figure.name = "predator-figure";
  root.add(figure);
  const body = new Mesh(new SphereGeometry(radius, 24, 16), predatorSkin);
  body.scale.set(1, 0.75, 1.1);
  body.position.y = radius * 0.75;
  body.castShadow = true;
  figure.add(body);
  const jaw = new Mesh(
    new SphereGeometry(radius * 0.55, 16, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    predatorMouth,
  );
  jaw.position.set(0, radius * 0.45, radius * 0.75);
  jaw.castShadow = true;
  figure.add(jaw);
  for (const side of [-1, 1]) {
    const eye = new Mesh(new SphereGeometry(radius * 0.16, 12, 8), eyeMaterial);
    eye.position.set(side * radius * 0.35, radius * 1.2, radius * 0.7);
    figure.add(eye);
  }
  return { body, figure, jaw, root };
}

/** Pose the predator for its state: `amount` is 0..1 through a bite wind-up or a shake. */
export function posePredator(mesh: IPredatorMesh, state: string, amount: number): void {
  if (state === "down") {
    mesh.figure.rotation.z = Math.PI / 2.4;
    mesh.jaw.rotation.x = 0.4;
    return;
  }
  mesh.jaw.rotation.x = state === "bite" ? Math.sin(amount * Math.PI) * 0.6 : 0;
  // Shaking: `amount` runs 1 to 0 over the shake, three side-to-side swings.
  mesh.body.rotation.z = state === "shake" ? Math.sin(amount * Math.PI * 6) * 0.25 : 0;
}

/** The delivery pad has a low beacon so the leader stays visible when crossing behind it. */
export function createBase(radius: number): Group {
  const group = new Group();
  group.name = "base";
  const pad = new Mesh(new CylinderGeometry(radius, radius * 1.08, 0.14, 40), structureMaterial);
  pad.position.y = 0.07;
  pad.receiveShadow = true;
  group.add(pad);
  const beacon = new Mesh(
    new CylinderGeometry(0.26, 0.26, 0.46, 12),
    new MeshStandardMaterial({
      color: palette.follower,
      emissive: palette.follower,
      emissiveIntensity: 0.8,
    }),
  );
  beacon.name = "base-beacon";
  beacon.position.y = 0.37;
  beacon.castShadow = true;
  group.add(beacon);
  return group;
}

/** The safe ring round the base: idle followers inside it at sunset are saved. */
export function createSafeRing(range: number): Mesh {
  const ring = new Mesh(
    new RingGeometry(range - 0.08, range, 64).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      color: palette.follower,
      opacity: 0.45,
      side: DoubleSide,
      transparent: true,
    }),
  );
  ring.position.y = 0.02;
  ring.name = "safe-ring";
  return ring;
}

/** The cursor: a flat ring on the floor where throws land and the whistle calls. */
export function createCursor(): Mesh {
  const cursor = new Mesh(
    new RingGeometry(0.22, 0.32, 32).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: palette.accent, side: DoubleSide }),
  );
  cursor.position.y = 0.03;
  cursor.name = "cursor";
  return cursor;
}

/** The whistle circle: a thin unit ring, scaled to the call radius each tick. */
export function createWhistleRing(): Mesh {
  const ring = new Mesh(
    new RingGeometry(0.94, 1, 64).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: 0xf6d34a, opacity: 0.85, side: DoubleSide, transparent: true }),
  );
  ring.position.y = 0.04;
  ring.name = "whistle-ring";
  ring.visible = false;
  return ring;
}
