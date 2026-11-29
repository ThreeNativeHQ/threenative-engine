// A plain grid board. Primitive silhouettes and accent colours distinguish tower roles.
import {
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PlaneGeometry,
  RingGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import type { EnemyKind, TowerKind } from "../balance.js";
import {
  accentMaterial,
  bodyMaterial,
  darkMaterial,
  enemyMaterial,
  glowMaterial,
  goalMaterial,
  metalMaterial,
  padMarkMaterial,
  padMaterial,
  roadMaterial,
  slabBaseMaterial,
  slabTopMaterial,
  worldGridUVs,
} from "./materials.js";
import { palette } from "./palette.js";

type Material = Mesh["material"];

function part(
  geometry: BufferGeometry,
  material: Material,
  position: readonly [number, number, number],
  options: { cast?: boolean; receive?: boolean } = {},
): Mesh {
  const mesh = new Mesh(worldGridUVs(geometry), material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.castShadow = options.cast ?? true;
  mesh.receiveShadow = options.receive ?? true;
  return mesh;
}

/** The top of the slab is at floor height, shared by pads, towers, and the route. */
export function terrain(width = 38, depth = 25): Group {
  const group = new Group();
  group.name = "terrain";
  group.add(
    part(new BoxGeometry(width, 0.2, depth), slabTopMaterial, [0, -0.1, 0], { cast: false }),
    part(new BoxGeometry(width + 0.2, 0.45, depth + 0.2), slabBaseMaterial, [0, -0.425, 0], {
      cast: false,
    }),
  );
  return group;
}

/** One ribbon from the same curve the enemies follow. */
export function road(points: readonly Vector3[]): Mesh {
  const width = 2.3;
  const positions: number[] = [];
  const indices: number[] = [];
  const tangent = new Vector3();
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    const next = points[Math.min(index + 1, points.length - 1)];
    const previous = points[Math.max(index - 1, 0)];
    if (point === undefined || next === undefined || previous === undefined) continue;
    tangent.subVectors(next, previous).setY(0).normalize();
    const dx = (-tangent.z * width) / 2;
    const dz = (tangent.x * width) / 2;
    positions.push(point.x - dx, 0.01, point.z - dz, point.x + dx, 0.01, point.z + dz);
    if (index > 0) {
      const a = (index - 1) * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = part(geometry, roadMaterial, [0, 0, 0], { cast: false });
  mesh.name = "route";
  return mesh;
}

/**
 * Every build pad at once: square plates with a "+", as three instanced draws instead of
 * forty-eight. A pad is an invitation to build, so it stays visible from across the board.
 */
export function pads(places: readonly (readonly [number, number])[]): Group {
  const group = new Group();
  group.name = "pads";
  const plate = new InstancedMesh(
    worldGridUVs(new BoxGeometry(1.7, 0.14, 1.7).translate(0, 0.07, 0)),
    padMaterial,
    places.length,
  );
  const bar = new InstancedMesh(
    worldGridUVs(new BoxGeometry(0.62, 0.05, 0.13).translate(0, 0.16, 0)),
    padMarkMaterial,
    places.length,
  );
  const cross = new InstancedMesh(
    worldGridUVs(new BoxGeometry(0.13, 0.05, 0.62).translate(0, 0.16, 0)),
    padMarkMaterial,
    places.length,
  );
  const matrix = new Matrix4();
  for (const [index, [x, z]] of places.entries()) {
    matrix.makeTranslation(x, 0, z);
    plate.setMatrixAt(index, matrix);
    bar.setMatrixAt(index, matrix);
    cross.setMatrixAt(index, matrix);
  }
  plate.castShadow = plate.receiveShadow = true;
  bar.receiveShadow = cross.receiveShadow = true;
  group.add(plate, bar, cross);
  return group;
}

export interface ITowerModel {
  readonly group: Group;
  /** Turns to face a target; its local +z is the way it shoots. */
  readonly head: Group;
  /** Where a shot leaves, in the head's own space. */
  readonly muzzle: Vector3;
}

/** One tower of `kind` at `level`: MK.II adds a collar and side plates, MK.III a second collar. */
export function tower(kind: TowerKind, level: number): ITowerModel {
  const accent = accentMaterial(kind);
  const group = new Group();
  group.add(
    part(new CylinderGeometry(0.88, 1.0, 0.22, 8), darkMaterial, [0, 0.11, 0]),
    part(new CylinderGeometry(0.5, 0.62, 0.7, 8), bodyMaterial, [0, 0.57, 0]),
  );
  for (const [x, z] of [
    [-0.72, -0.72],
    [0.72, -0.72],
    [-0.72, 0.72],
    [0.72, 0.72],
  ] as const)
    group.add(part(new BoxGeometry(0.2, 0.3, 0.2), metalMaterial, [x, 0.3, z]));
  if (level >= 2) {
    const collar = part(new TorusGeometry(0.55, 0.06, 6, 14), accent, [0, 0.86, 0]);
    collar.rotation.x = Math.PI / 2;
    group.add(
      collar,
      part(new BoxGeometry(0.14, 0.4, 0.5), metalMaterial, [-0.62, 0.55, 0]),
      part(new BoxGeometry(0.14, 0.4, 0.5), metalMaterial, [0.62, 0.55, 0]),
    );
  }
  if (level >= 3) {
    const crown = part(new TorusGeometry(0.42, 0.05, 6, 14), accent, [0, 0.96, 0]);
    crown.rotation.x = Math.PI / 2;
    group.add(crown);
  }
  for (let pip = 0; pip < level; pip += 1)
    group.add(
      part(
        new BoxGeometry(0.13, 0.13, 0.13),
        padMarkMaterial,
        [(pip - (level - 1) / 2) * 0.24, 0.2, 0.98],
        {
          cast: false,
        },
      ),
    );

  const head = new Group();
  head.position.y = 1.05;
  const muzzle = new Vector3(0, 0.2, 0.7);
  if (kind === "sentry") {
    head.add(
      part(new BoxGeometry(0.62, 0.32, 0.72), accent, [0, 0.16, 0]),
      part(new BoxGeometry(0.11, 0.11, 0.78), metalMaterial, [-0.15, 0.2, 0.62]),
      part(new BoxGeometry(0.11, 0.11, 0.78), metalMaterial, [0.15, 0.2, 0.62]),
    );
    muzzle.set(0, 0.2, 1.05);
  } else if (kind === "mortar") {
    const barrel = part(new CylinderGeometry(0.2, 0.26, 0.95, 8), metalMaterial, [0, 0.35, 0.28]);
    barrel.rotation.x = Math.PI / 2 - 0.95;
    const lip = part(new CylinderGeometry(0.27, 0.27, 0.14, 8), accent, [0, 0.66, 0.6]);
    lip.rotation.x = Math.PI / 2 - 0.95;
    head.add(
      part(new BoxGeometry(0.14, 0.5, 0.62), accent, [-0.3, 0.22, 0]),
      part(new BoxGeometry(0.14, 0.5, 0.62), accent, [0.3, 0.22, 0]),
      barrel,
      lip,
    );
    muzzle.set(0, 0.7, 0.66);
  } else if (kind === "arc") {
    for (const [radius, y] of [
      [0.36, 0.12],
      [0.3, 0.32],
      [0.24, 0.5],
    ] as const) {
      const ring = part(new TorusGeometry(radius, 0.055, 6, 14), accent, [0, y, 0]);
      ring.rotation.x = Math.PI / 2;
      head.add(ring);
    }
    const orb = part(
      new IcosahedronGeometry(0.2, 0),
      glowMaterial(palette.towers.arc),
      [0, 0.78, 0],
      {
        cast: false,
      },
    );
    orb.name = "orb";
    head.add(part(new CylinderGeometry(0.1, 0.1, 0.7, 6), metalMaterial, [0, 0.35, 0]), orb);
    muzzle.set(0, 0.78, 0);
  } else {
    head.add(
      part(new CylinderGeometry(0.19, 0.19, 0.72, 8), accent, [-0.22, 0.34, 0]),
      part(new CylinderGeometry(0.19, 0.19, 0.72, 8), accent, [0.22, 0.34, 0]),
      part(new BoxGeometry(0.62, 0.12, 0.34), metalMaterial, [0, 0.72, 0]),
    );
    const nozzle = part(new ConeGeometry(0.16, 0.42, 8), metalMaterial, [0, 0.42, 0.42]);
    nozzle.rotation.x = Math.PI / 2;
    head.add(nozzle);
    muzzle.set(0, 0.42, 0.66);
  }
  group.add(head);
  return { group, head, muzzle };
}

/** Tracked roles have a block silhouette and a separate accent shell. */
export function trackedEnemy(kind: EnemyKind): Group {
  const group = new Group();
  group.add(
    part(new BoxGeometry(0.9, 0.38, 1.25), darkMaterial, [0, 0.19, 0]),
    part(new BoxGeometry(0.66, 0.42, 0.83), enemyMaterial(kind), [0, 0.57, 0]),
  );
  return group;
}

/** The defence target at the end of the route. */
export function goal(): Group {
  const group = new Group();
  group.name = "goal";
  group.add(
    part(new BoxGeometry(2.8, 0.25, 2.8), darkMaterial, [0, 0.125, 0]),
    part(new BoxGeometry(1.55, 1.55, 1.55), goalMaterial, [0, 1.025, 0]),
  );
  return group;
}

/** The outline of a range circle: thin, whatever the radius. */
export function rangeGeometry(radius: number): RingGeometry {
  return new RingGeometry(Math.max(0.01, radius - 0.07), Math.max(0.02, radius), 72).rotateX(
    -Math.PI / 2,
  );
}

/** A flat ring on the ground: a tower's range while it is hovered or selected. */
export function rangeRing(radius: number): Mesh {
  const ring = new Mesh(rangeGeometry(radius), glowMaterial(palette.accent, 0.55));
  ring.position.y = 0.09;
  ring.renderOrder = 2;
  return ring;
}

/** A see-through tower for the placement preview. */
export function ghostTower(kind: TowerKind): Group {
  const { group } = tower(kind, 1);
  const material = new MeshBasicMaterial({
    color: palette.towers[kind],
    depthWrite: false,
    opacity: 0.4,
    toneMapped: false,
    transparent: true,
  });
  group.traverse((object: Object3D) => {
    if (object instanceof Mesh) {
      object.material = material;
      object.castShadow = false;
      object.receiveShadow = false;
    }
  });
  return group;
}

export interface IHealthBar {
  readonly group: Group;
  readonly fill: Mesh;
  readonly fillMaterial: MeshBasicMaterial;
}

/** A health bar that faces the camera: an empty track and a fill scaled from its left edge. */
export function healthBar(width: number): IHealthBar {
  const group = new Group();
  const track = new Mesh(
    new PlaneGeometry(width + 0.08, 0.2),
    new MeshBasicMaterial({
      color: palette.effects.barEmpty,
      depthWrite: false,
      opacity: 0.8,
      transparent: true,
    }),
  );
  const fillMaterial = new MeshBasicMaterial({
    color: palette.effects.barFull,
    depthWrite: false,
    toneMapped: false,
  });
  const fill = new Mesh(new PlaneGeometry(width, 0.13).translate(width / 2, 0, 0), fillMaterial);
  fill.position.set(-width / 2, 0, 0.005);
  track.renderOrder = 3;
  fill.renderOrder = 4;
  group.add(track, fill);
  return { fill, fillMaterial, group };
}
