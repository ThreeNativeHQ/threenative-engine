import {
  BoxGeometry,
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  Group,
  type Material,
  Mesh,
  Vector3,
} from "three";
import { bonusBlock, goalFlag, swayFlag } from "../render/blocks.js";
import { floorMaterial, structureMaterial, worldGridUVs } from "../render/materials.js";

export interface IStage {
  /** The one root to add to the scene and hand to `buildStaticColliders`. */
  readonly group: Group;
  /** Where a fall puts the runner back: one point per walkable stretch, in route order. */
  readonly checkpoints: Vector3[];
  readonly goalX: number;
  readonly spawn: Vector3;
  update(dt: number, time: number): void;
}

/**
 * The route, in three acts: a deck and a span, rising islands, then the high deck and the goal.
 * Ninety-seven metres end to end, and every metre of it is authored here.
 *
 * Walkable geometry is tagged `userData.solid` and nothing else is, so the engine's
 * `buildStaticColliders` gets exactly the surfaces the runner can stand on out of a root that also
 * holds the far cliffs. Everything else is silhouette that costs no collision query.
 *
 * One more tag, read by the scene's merge: `userData.moving` on a subtree that animates keeps it
 * its own draw instead of joining a material bucket.
 */
/** Where the runner starts the route, at its waist. */
export const STAGE_SPAWN: Readonly<Vector3> = new Vector3(-5, 1.2, 0);

/** The kick walls: two facing slabs 3.4 m apart, tall enough that one kick does not clear them. */
export const KICK_WALLS = { height: 6, gap: 3.4, x: 21, z: -4.4, depth: 3 } as const;

/** A mesh whose geometry is already in place, with world-metre UVs so a grid tile is a metre. */
function placed(geometry: BufferGeometry, material: Material): Mesh {
  const mesh = new Mesh(worldGridUVs(geometry), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function slab(
  material: Material,
  size: readonly [number, number, number],
  at: readonly [number, number, number],
): Mesh {
  return placed(new BoxGeometry(...size).translate(...at), material);
}

/** Deterministic: the route is the same course every run. */
export function buildStage(): IStage {
  const group = new Group();
  group.name = "stage";
  const checkpoints: Vector3[] = [];
  const updaters: ((dt: number, time: number) => void)[] = [];
  const goalX = 92;
  const spawn = STAGE_SPAWN.clone();

  const solid = (mesh: Mesh): Mesh => {
    mesh.userData.solid = true;
    return mesh;
  };

  /** A rock block with a floor cap. `top` is the walkable surface height. */
  const ground = (options: {
    x0: number;
    x1: number;
    top: number;
    z0?: number;
    z1?: number;
    depth?: number;
  }): void => {
    const { x0, x1, top } = options;
    const z0 = options.z0 ?? -7;
    const z1 = options.z1 ?? 6;
    const depth = options.depth ?? 16;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    group.add(
      solid(slab(floorMaterial, [x1 - x0 + 0.25, 0.6, z1 - z0 + 0.25], [cx, top - 0.3, cz])),
    );
    // The rock body is NOT solid. Only the walkable cap is, and that is a deliberate correction:
    // a collider for the whole 16 m block turns every gap in the route into a 16 m wall the runner
    // slides down and gets caught on the lip of. The cap is the surface; the block below is scenery.
    group.add(slab(structureMaterial, [x1 - x0, depth, z1 - z0], [cx, top - 0.6 - depth / 2, cz]));
    checkpoints.push(new Vector3(x0 + 1.5, top + 1.2, 0));
  };

  /** A floating island: a floor disc on a spike. The disc is the whole landing. */
  const island = (x: number, y: number, z: number, radius: number, depth: number): void => {
    group.add(
      solid(
        placed(
          new CylinderGeometry(radius, radius * 0.97, 0.5, 12).translate(x, y - 0.25, z),
          floorMaterial,
        ),
      ),
    );
    // ConeGeometry points up; flip it so the spike hangs point-down under the disc.
    group.add(
      placed(
        new ConeGeometry(radius * 0.95, depth, 10)
          .rotateX(Math.PI)
          .translate(x, y - 0.5 - depth / 2, z),
        structureMaterial,
      ),
    );
    checkpoints.push(new Vector3(x, y + 1.2, z));
  };

  /** A span: one solid deck with a beam under each edge. */
  const span = (x0: number, x1: number, top: number, width: number): void => {
    const length = x1 - x0;
    const cx = (x0 + x1) / 2;
    group.add(solid(slab(floorMaterial, [length, 0.26, width], [cx, top - 0.13, 0])));
    for (const side of [-1, 1])
      group.add(
        slab(structureMaterial, [length, 0.3, 0.35], [cx, top - 0.6, side * (width / 2 - 0.35)]),
      );
    checkpoints.push(new Vector3(x0 + 1, top + 1.2, 0));
  };

  // --- act 1: the deck, the span, the flat ------------------------------------
  ground({ x0: -20, x1: -7, top: 0 });
  span(-7, 10, 0, 5.4);
  ground({ x0: 10, x1: 30, top: 0 });
  // --- act 2: the rising islands ---------------------------------------------
  ground({ x0: 34, x1: 41, top: 1.5, z0: -5, z1: 5, depth: 14 });
  island(45.5, 3.2, 1.2, 2.4, 3.5);
  island(50.5, 4.8, -1.4, 2.1, 3.5);
  island(55, 6.2, 1, 2.6, 3.5);
  // --- act 3: the high deck, the second span, the goal -----------------------
  ground({ x0: 59, x1: 74, top: 3, depth: 18 });
  span(74, 82, 3, 5);
  ground({ x0: 82, x1: 97, top: 3, depth: 20 });

  // The kick walls: two tall slabs facing each other across a 3.4 m shaft, off the main line at
  // the south edge. A wall kick off one sends the runner to the other, and up.
  for (const side of [-1, 1])
    group.add(
      solid(
        slab(
          structureMaterial,
          [0.6, KICK_WALLS.height, KICK_WALLS.depth],
          [KICK_WALLS.x + side * (KICK_WALLS.gap / 2 + 0.3), KICK_WALLS.height / 2, KICK_WALLS.z],
        ),
      ),
    );
  for (const [x, y, z, size] of [
    [27.6, 0, 3.2, 1.1],
    [28.8, 0, 3.2, 1.1],
    [27.6, 1.1, 3.2, 1.1],
    [88, 3, 3.4, 1.2],
  ] as const) {
    group.add(solid(slab(structureMaterial, [size, size, size], [x, y + size / 2, z])));
  }
  // The bonus block floats 3.6 m up and bobs; a static collider cannot follow a bob, so it is
  // decoration and the bonus above it is the reward.
  const block = bonusBlock(1.2);
  block.userData.moving = true;
  block.position.set(24, 3.6, 2.6);
  group.add(block);
  updaters.push((_dt, time) => {
    block.position.y = 3.6 + Math.sin(time * 2) * 0.08;
  });
  const flag = goalFlag();
  flag.group.userData.moving = true;
  flag.group.position.set(goalX, 3, 0);
  group.add(flag.group);
  updaters.push((_dt, time) => swayFlag(flag.cloth, time));

  // --- the cliffs behind the route -------------------------------------------
  for (const [x, y, z, w, h, d] of [
    [4, -16, -46, 26, 24, 14],
    [40, -14, -54, 30, 28, 16],
    [78, -16, -48, 26, 26, 14],
    [-30, -18, -42, 20, 22, 12],
    [108, -18, -56, 28, 28, 16],
    [22, -22, -72, 34, 30, 18],
    [92, -24, -80, 30, 32, 18],
  ] as const)
    group.add(slab(structureMaterial, [w, h, d], [x, y, z]));

  checkpoints.sort((a, b) => a.x - b.x);
  return {
    checkpoints,
    goalX,
    group,
    spawn,
    update(dt: number, time: number): void {
      for (const step of updaters) step(dt, time);
    },
  };
}
