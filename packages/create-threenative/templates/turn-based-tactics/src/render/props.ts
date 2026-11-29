// Generated for you. Every prop is a few boxes on the grid materials: no asset.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  DoubleSide,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
} from "three";

/**
 * Rifle rotation in `hand_r` space, degrees XYZ, per rifle clip of the combat mannequin: the barrel
 * points at `hand_l` and the sights at the sky (measured off the clips, as the shooter kit does).
 * Clips not listed keep the last hold.
 */
export const RIFLE_HOLD: Readonly<Record<string, readonly [number, number, number]>> = {
  Rifle_Crouch_Walk: [-80.2, -21.4, -158.1],
  Rifle_Hit: [-70.4, -27.7, -113.4],
  Rifle_Idle: [-80.1, -13.4, -148.4],
  Rifle_Shoot: [-83.4, -20.1, -170],
  Rifle_Walk: [-80.2, -21.4, -158.1],
};

const gunmetal = new MeshStandardMaterial({ color: 0x2a2e33, roughness: 0.55, metalness: 0.5 });

/** Five boxes that read as a rifle at this distance. The grip is the origin, so the fist lands on it. */
export function createRifle(): Group {
  const rifle = new Group();
  rifle.name = "rifle";
  const part = (
    size: readonly [number, number, number],
    at: readonly [number, number, number],
  ): void => {
    const mesh = new Mesh(new BoxGeometry(size[0], size[1], size[2]), gunmetal);
    mesh.position.set(at[0], at[1], at[2]);
    rifle.add(mesh);
  };
  part([0.05, 0.09, 0.42], [0, 0, 0.06]);
  part([0.03, 0.03, 0.3], [0, 0.01, 0.4]);
  part([0.04, 0.14, 0.06], [0, -0.1, 0.02]);
  part([0.04, 0.08, 0.24], [0, -0.01, -0.26]);
  part([0.04, 0.1, 0.05], [0, -0.08, -0.04]);
  return rifle;
}

/** The two teams' uniforms: a near-white mannequin on a near-white floor is one silhouette. */
export const hostileMaterial = new MeshStandardMaterial({ color: 0x8a3b2e, roughness: 0.6 });
export const squadMaterial = new MeshStandardMaterial({ color: 0x3d4a5c, roughness: 0.5 });

/**
 * Swap the skin material on a cloned rig, so one asset dresses both teams apart. Only skinned
 * meshes change: a prop already held in a hand keeps its own material.
 */
export function dress(rig: Object3D, material: MeshStandardMaterial): void {
  rig.traverse((object) => {
    const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
    if (mesh.isSkinnedMesh === true) mesh.material = material;
  });
}

/** A flat fan of `range` metres and ±`halfAngle`, centred on +z (yaw 0). */
export function viewConeGeometry(range: number, halfAngle: number): CircleGeometry {
  // CircleGeometry sweeps counter-clockwise from +x; rotated flat and turned so the fan's centre
  // faces +z (yaw 0) once it is a child of the viewer.
  const geometry = new CircleGeometry(range, 24, Math.PI / 2 - halfAngle, halfAngle * 2);
  geometry.rotateX(-Math.PI / 2);
  geometry.rotateY(Math.PI);
  return geometry;
}

export function createViewCone(range: number, halfAngle: number, color: number): Mesh {
  const cone = new Mesh(
    viewConeGeometry(range, halfAngle),
    new MeshBasicMaterial({
      color,
      depthWrite: false,
      opacity: 0.14,
      side: DoubleSide,
      transparent: true,
    }),
  );
  cone.name = "view-cone";
  cone.renderOrder = 1;
  return cone;
}

export interface ITracer {
  readonly line: Line;
  /** Stretch the tracer from the muzzle to where the round went, world space. */
  readonly aim: (
    fromX: number,
    fromY: number,
    fromZ: number,
    toX: number,
    toY: number,
    toZ: number,
  ) => void;
}

/** A bullet's streak: one bright segment shown for a few frames per shot. */
export function createTracer(): ITracer {
  const positions = new Float32Array(6);
  const geometry = new BufferGeometry();
  const attribute = new BufferAttribute(positions, 3);
  geometry.setAttribute("position", attribute);
  const line = new Line(geometry, new LineBasicMaterial({ color: 0xffd27a }));
  line.name = "tracer";
  line.frustumCulled = false;
  line.visible = false;
  return {
    aim: (fromX, fromY, fromZ, toX, toY, toZ) => {
      positions.set([fromX, fromY, fromZ, toX, toY, toZ]);
      attribute.needsUpdate = true;
    },
    line,
  };
}
