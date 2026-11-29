// Generated for you. Every prop in the chamber is a few primitives on the grid materials: no asset.
import {
  CircleGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  TorusGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { IPortalFrame, PortalSlot } from "../rules/portals.js";
import { propMaterial, structureMaterial, worldGridUVs } from "./materials.js";
import { palette } from "./palette.js";

/** The test subject's suit: dark blue-grey, so the light grid frames it. */
export const playerMaterial = new MeshStandardMaterial({ color: 0x3d4a5c, roughness: 0.5 });

/**
 * Swap the skin material on a cloned rig. Only skinned meshes change: a prop already held in a
 * hand keeps its own material.
 */
export function dress(rig: Object3D, material: MeshStandardMaterial): void {
  rig.traverse((object) => {
    const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
    if (mesh.isSkinnedMesh === true) mesh.material = material;
  });
}

/** The cube: the one thing you carry, in the colour you can touch. */
export function createCube(size: number): Mesh {
  const cube = new Mesh(
    worldGridUVs(new RoundedBoxGeometry(size, size, size, 2, 0.04)),
    propMaterial,
  );
  cube.name = "cube";
  cube.castShadow = true;
  cube.receiveShadow = true;
  return cube;
}

const buttonOff = new MeshStandardMaterial({ color: 0x8a3b2c, roughness: 0.5 });
const buttonOn = new MeshStandardMaterial({ color: 0x3fae5a, emissive: 0x1b5c2a, roughness: 0.5 });

/** The floor button: a low plinth and a plate that sinks and turns green while held down. */
export function createButton(radius: number): {
  readonly root: Group;
  readonly set: (pressed: boolean) => void;
} {
  const root = new Group();
  root.name = "floor-button";
  const plinth = new Mesh(
    new CylinderGeometry(radius + 0.15, radius + 0.2, 0.06, 32),
    structureMaterial,
  );
  plinth.position.y = 0.03;
  plinth.receiveShadow = true;
  const plate = new Mesh(new CylinderGeometry(radius, radius, 0.06, 32), buttonOff);
  plate.receiveShadow = true;
  root.add(plinth, plate);
  const set = (pressed: boolean): void => {
    plate.position.y = pressed ? 0.05 : 0.08;
    plate.material = pressed ? buttonOn : buttonOff;
  };
  set(false);
  return { root, set };
}

const doorMaterial = new MeshStandardMaterial({
  color: palette.structure,
  roughness: 0.55,
  metalness: 0.2,
});

/** The exit door: one slab that slides up into the lintel. */
export function createDoor(width: number, height: number): Mesh {
  const door = new Mesh(
    worldGridUVs(new RoundedBoxGeometry(width, height, 0.3, 2, 0.03)),
    doorMaterial,
  );
  door.name = "exit-door";
  door.castShadow = true;
  door.receiveShadow = true;
  return door;
}

/** Slot 1 is blue, slot 2 orange: the two ends of the pair. */
const PORTAL_COLOURS: Readonly<Record<PortalSlot, number>> = { 1: 0x2a8cf0, 2: 0xf08a24 };

/**
 * One portal: an oval rim and a glowing sheet, one unit wide and two tall, built facing +z and
 * turned onto its frame. The sheet is drawn a hair larger than the opening (glportal
 * `portal-overlay-draw`, 0.05 units, source/renderer/GameRenderer.cpp:392).
 */
export function createPortal(slot: PortalSlot): {
  readonly root: Group;
  readonly place: (frame: IPortalFrame) => void;
  readonly open: (scale: number) => void;
} {
  const colour = PORTAL_COLOURS[slot];
  const root = new Group();
  root.name = `portal-${slot}`;
  const body = new Group();
  const rim = new Mesh(
    new TorusGeometry(0.5, 0.05, 8, 48),
    new MeshStandardMaterial({
      color: colour,
      emissive: colour,
      emissiveIntensity: 1.6,
      roughness: 0.4,
    }),
  );
  rim.scale.set(1, 2, 1);
  const sheet = new Mesh(
    new CircleGeometry(0.5 + 0.05 / 2, 48),
    new MeshBasicMaterial({
      color: colour,
      depthWrite: false,
      opacity: 0.55,
      side: DoubleSide,
      transparent: true,
    }),
  );
  sheet.scale.set(1, 2, 1);
  sheet.position.z = 0.005;
  body.add(rim, sheet);
  root.add(body);
  root.visible = false;
  const basis = new Matrix4();
  return {
    open: (scale) => {
      body.scale.setScalar(Math.max(0.001, scale));
    },
    place: (frame) => {
      basis.makeBasis(frame.r, frame.u, frame.n);
      root.quaternion.setFromRotationMatrix(basis);
      root.position.copy(frame.center);
      root.visible = true;
    },
    root,
  };
}
