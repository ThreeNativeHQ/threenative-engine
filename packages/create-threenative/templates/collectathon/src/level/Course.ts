import {
  Box3,
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  Group,
  type Material,
  Mesh,
  type Object3D,
  PlaneGeometry,
  RingGeometry,
  Vector3,
} from "three";
import { HERO_FEEL } from "../entities/Hero.js";
import type { WalkerKind } from "../entities/Walker.js";
import {
  floorMaterial,
  structureMaterial,
  waterMaterial,
  worldGridUVs,
} from "../render/materials.js";
import { TERRAIN_BOUNDS, buildTerrain } from "./terrain.js";

type Point = readonly [number, number, number];

/**
 * One island course, laid out from `HERO_FEEL` rather than tuned the other way round. At full run a
 * single jump rises about 3.1 m and carries 6.4 m; a double 3.4 m; a triple 6 m and 8.9 m; a long
 * jump 14 m. So the summit's steps are 2.5 m (a single jump) and 3.5 m (a double or a ledge grab),
 * the east islet sits 8.5 m off the shore (a long or a triple jump, never a single), and the shaft's
 * walls stand 4 m apart, which one wall kick (18.6 m/s up, 7.2 m/s across) crosses 4.7 m higher.
 */
export const COURSE = {
  islandRadius: 36,
  /** The water's surface: the hero swims when it falls through it (`HERO_FEEL.swim`). */
  seaLevel: -2.5,
  spawn: [0, 0, 14] as Point,
  /** Facing at spawn: -Z, toward the summit. */
  spawnYaw: 0,
  summit: {
    at: [-14, -22] as const,
    tiers: [
      [10, 2.5],
      [6.5, 5],
      [3.5, 8.5],
    ] as const,
  },
  islet: { at: [50, 6] as const, radius: 6 },
  /** The wall-kick shaft: a high slab you run under, a block you kick off, 4 m apart. */
  shaft: { slabX: 8, blockX: 13, blockTop: 11, z: [-30, -22] as const },
  pillar: { at: [-28, 18] as const, radius: 2.2, top: 7 },
  /** The orbiting platform circles the pillar and climbs from 0.6 m to 7.2 m once a lap. */
  platform: { radius: 5.5, low: 0.6, high: 7.2, period: 12, size: [3, 0.5, 3] as const },
  /** The practice yard: a grabbable 3 m ledge and a 4.5 m wall, 1.5 m higher, that is not. */
  yard: { ledge: [-20, 4] as const, wall: [-20, -6] as const, ledgeTop: 3, wallTop: 4.5 },
  /** The northern plateau, x, z, radius, height: a high flat the ground climbs to. */
  plateau: [2, -64, 14, 5] as const,
  /**
   * Level ground, [x min, x max, z min, z max]: every scenario route runs on one of these, so the
   * terrain keeps them flat at y = 0 and the jumps measured in `HERO_FEEL` keep their meaning.
   */
  routes: [
    // The test lane, spawn to the summit's foot: the move, collect and combat scenarios.
    [-6, 6, -20, 34],
    // The shaft and the ground its camera watches from.
    [-2, 19, -34, -15],
    // The practice yard.
    [-25, -14, -10, 8],
    // The run-up to the islet gap.
    [24, 40, 0, 12],
  ] as const,
} as const;

export interface ICourse {
  readonly group: Group;
  /** Terrain height at (x, z): what pickups, walkers, checkpoints and a placed hero stand on. */
  ground(x: number, z: number): number;
  readonly spawn: Vector3;
  readonly checkpoints: readonly Vector3[];
  readonly coins: readonly Point[];
  readonly gems: readonly Point[];
  readonly stars: Readonly<Record<"summit" | "shaft", Point>>;
  /** Walker homes by kind, each far enough off every scenario's route that it never wanders onto one. */
  readonly walkers: Readonly<Record<WalkerKind, readonly Point[]>>;
  /** The orbiting platform's mesh, its origin at the deck's centre. */
  readonly platform: Mesh;
  /** Where the platform is at `time` seconds. */
  platformAt(time: number, target: Vector3): Vector3;
  /**
   * Layout self-checks, read by `playtests/survives.playtest.json`: solids that neither stand on the
   * ground nor touch a solid that does, and the land's shape (relief and slope shares).
   */
  readonly audit: Readonly<
    Record<"floating" | "levelShare" | "reliefMetres" | "steepShare", number>
  >;
}

/** Counts floating solids in a built course group (see `ICourse.audit`). */
function floatingSolids(group: Group, ground: (x: number, z: number) => number): number {
  group.updateMatrixWorld(true);
  // The terrain is the ground itself; every other solid must reach it, or a solid that does.
  const solids: Object3D[] = [];
  group.traverse((object) => {
    if (object.userData.solid === true && object.name !== "terrain") solids.push(object);
  });
  const boxes = solids.map((object) => new Box3().setFromObject(object).expandByScalar(0.02));
  const centre = new Vector3();
  const grounded = boxes.map((box) => {
    box.getCenter(centre);
    return box.min.y <= ground(centre.x, centre.z) + 0.05;
  });
  for (let changed = true; changed; ) {
    changed = false;
    boxes.forEach((box, i) => {
      if (grounded[i] || !boxes.some((other, j) => grounded[j] && other.intersectsBox(box))) return;
      grounded[i] = true;
      changed = true;
    });
  }
  return grounded.filter((g) => !g).length;
}

export function buildCourse(): ICourse {
  const group = new Group();
  group.name = "course";
  const [sx, sz] = COURSE.summit.at;
  const [px, pz] = COURSE.pillar.at;
  const terrain = buildTerrain({
    level: [
      ...COURSE.routes,
      // The pillar with the platform's orbit, and the summit's foot with its ramp.
      [px, pz, COURSE.pillar.radius + COURSE.platform.radius + 1.5],
      [sx, sz, COURSE.summit.tiers[0][0] + 2],
    ],
    pad: COURSE.plateau,
    seaLevel: COURSE.seaLevel,
  });
  const ground = (x: number, z: number): number => terrain.ground(x, z);
  /** A point `above` metres over the ground at (x, z). */
  const onGround = (x: number, above: number, z: number): Point => [x, ground(x, z) + above, z];
  /** Walkable: `Play.ts` builds a fixed trimesh body from every mesh tagged `solid`. */
  const solid = (geometry: BufferGeometry, material: Material): Mesh => {
    const mesh = new Mesh(worldGridUVs(geometry), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.solid = true;
    group.add(mesh);
    return mesh;
  };
  /** A block from `min` to `max`, on the dark grid. */
  const box = (min: Point, max: Point): Mesh => {
    const geometry = new BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    geometry.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    return solid(geometry, structureMaterial);
  };
  /** A drum: the shape of every tier, islet and pillar, a dark wall with a light grid on top. */
  const drum = (x: number, z: number, radius: number, top: number, bottom: number): void => {
    const segments = Math.max(16, Math.round(radius * 4));
    const wall = new CylinderGeometry(radius, radius * 0.92, top - bottom, segments, 1, true);
    wall.translate(x, (top + bottom) / 2, z);
    solid(wall, structureMaterial);
    const cap = new RingGeometry(0, radius, segments, Math.ceil(radius / 2.5));
    cap.rotateX(-Math.PI / 2);
    cap.translate(x, top, z);
    solid(cap, floorMaterial);
  };

  // The island: one terrain mesh, walkable, on the light grid. Then the water round it.
  const land = new Mesh(
    worldGridUVs(
      terrain.field.toGeometry().translate(terrain.field.origin.x, 0, terrain.field.origin.z),
    ),
    floorMaterial,
  );
  land.name = "terrain";
  land.receiveShadow = true;
  land.castShadow = true;
  land.userData.solid = true;
  group.add(land);
  const sea = new Mesh(new PlaneGeometry(1600, 1600).rotateX(-Math.PI / 2), waterMaterial);
  sea.name = "water";
  sea.position.y = COURSE.seaLevel;
  group.add(sea);

  // The summit: three tiers, then the star on top.
  for (const [radius, top] of COURSE.summit.tiers) drum(sx, sz, radius, top, -0.5);
  // A ramp onto the first tier, so the climb has a walking start.
  const ramp = new BoxGeometry(3, 0.5, 8, 2, 1, 4);
  ramp.rotateX(Math.atan2(2.5, 7.5));
  ramp.translate(sx + 8, 1.15, sz + 9.5);
  solid(ramp, structureMaterial);

  // The east islet, past a gap only a long jump or a triple jump crosses.
  drum(COURSE.islet.at[0], COURSE.islet.at[1], COURSE.islet.radius, 0, -10);

  // The wall-kick shaft. Run in under the slab, kick off the block, kick off the slab, and the third
  // kick carries you over the block's top. The slab starts 5 m up: a running single jump's head
  // (3 m apex + 1.6 m of hero) passes under it.
  const { slabX, blockX, blockTop, z } = COURSE.shaft;
  box([slabX, 5, z[0]], [slabX + 1, 16, z[1]]);
  box([blockX, 0, z[0]], [blockX + 4, blockTop, z[1]]);
  // Its ends are 3 m kerbs, not walls: the open sides are where the camera watches the climb from.
  box([slabX, 0, z[0] - 0.6], [blockX, 3, z[0]]);
  box([slabX, 0, z[1]], [blockX, 3, z[1] + 0.6]);
  // Two piers carry the slab down to the ground at its ends, an arch you run through.
  box([slabX, 0, z[0] - 0.6], [slabX + 1, 16, z[0]]);
  box([slabX, 0, z[1]], [slabX + 1, 16, z[1] + 0.6]);

  // The pillar the orbiting platform rises to.
  drum(px, pz, COURSE.pillar.radius, COURSE.pillar.top, -0.5);
  const platform = new Mesh(
    worldGridUVs(new BoxGeometry(...COURSE.platform.size)),
    structureMaterial,
  );
  platform.castShadow = true;
  platform.receiveShadow = true;
  platform.name = "orbiting-platform";
  group.add(platform);
  const { radius, low, high, period } = COURSE.platform;
  const platformAt = (time: number, target: Vector3): Vector3 => {
    const angle = (time / period) * Math.PI * 2;
    return target.set(
      px + Math.cos(angle) * radius,
      low + ((high - low) * (1 - Math.cos(angle))) / 2,
      pz + Math.sin(angle) * radius,
    );
  };
  platformAt(0, platform.position);

  // The practice yard.
  const { ledge, wall, ledgeTop, wallTop } = COURSE.yard;
  box([ledge[0] - 2, 0, ledge[1] - 3], [ledge[0] + 2, ledgeTop, ledge[1] + 3]);
  box([wall[0] - 2, 0, wall[1] - 3], [wall[0] + 2, wallTop, wall[1] + 3]);

  const coins: Point[] = [];
  // A line from spawn to the summit's ramp, an arc over the islet gap, a ring round the pillar.
  for (let i = 0; i < 10; i += 1) coins.push(onGround(-1 - i * 0.6, 1, 10 - i * 2));
  for (let i = 0; i < 8; i += 1) {
    const t = (i + 1) / 9;
    coins.push([35.5 + t * 8.5, 1.2 + Math.sin(t * Math.PI) * 3.2, 6]);
  }
  for (let i = 0; i < 10; i += 1) {
    const a = (i / 10) * Math.PI * 2;
    coins.push(onGround(px + Math.cos(a) * 3.5, 1, pz + Math.sin(a) * 3.5));
  }
  for (let i = 0; i < 6; i += 1) coins.push(onGround(2 + i * 1.2, 1, -26));
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    coins.push([sx + Math.cos(a) * 8.2, 3.5, sz + Math.sin(a) * 8.2]);
  }
  const gems: Point[] = [
    [48, 1.2, 4],
    [52, 1.2, 8],
    [50, 1.2, 6],
    [px, COURSE.pillar.top + 1.2, pz],
    [px - 4, COURSE.platform.high + 1.5, pz],
    [sx + 5, COURSE.summit.tiers[1][1] + 1.2, sz],
    [ledge[0], ledgeTop + 1.2, ledge[1]],
    onGround(-6, 1.2, 28),
  ];
  const stars = {
    shaft: [blockX + 2, blockTop + 1.4, (z[0] + z[1]) / 2] as Point,
    summit: [sx, COURSE.summit.tiers[2][1] + 1.4, sz] as Point,
  };

  // The land's shape on a 1 m grid: the climb from the shore to the top, the share of ground too
  // steep to walk, and the share left dead level for the routes.
  let landCells = 0;
  let steep = 0;
  let level = 0;
  let bottom = Number.POSITIVE_INFINITY;
  let top = Number.NEGATIVE_INFINITY;
  for (let zz = TERRAIN_BOUNDS.minZ + 0.5; zz < TERRAIN_BOUNDS.maxZ; zz += 1) {
    for (let x = TERRAIN_BOUNDS.minX + 0.5; x < TERRAIN_BOUNDS.maxX; x += 1) {
      const y = ground(x, zz);
      if (y < COURSE.seaLevel) continue;
      landCells += 1;
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
      if (terrain.flatness(x, zz) < 0.7) steep += 1;
      if (Math.abs(y) < 0.02) level += 1;
    }
  }
  const shape = {
    levelShare: level / landCells,
    reliefMetres: top - bottom,
    steepShare: steep / landCells,
  };

  let audit: ICourse["audit"] | undefined;
  return {
    // Measured on first read, not on every load: only the debug snapshot and the layout
    // playtests read it, and walking every solid's bounds costs a run ~0.1 s.
    get audit() {
      audit ??= { floating: floatingSolids(group, ground), ...shape };
      return audit;
    },
    checkpoints: [
      new Vector3(...COURSE.spawn),
      new Vector3(...onGround(sx + 9, 0, sz + 13)),
      new Vector3(...onGround(slabX - 6, 0, -26)),
      new Vector3(COURSE.islet.at[0], 0, COURSE.islet.at[1]),
    ],
    coins,
    gems,
    ground,
    group,
    platform,
    platformAt,
    stars,
    spawn: new Vector3(...onGround(COURSE.spawn[0], 0.85, COURSE.spawn[2])),
    walkers: {
      walker: [
        onGround(6, 0, 2),
        onGround(-8, 0, -4),
        [sx + 2, COURSE.summit.tiers[0][1], sz + 7],
        [50, 0, 4],
        onGround(-12, 0, 12),
      ],
      hopper: [onGround(20, 0, 18), onGround(24, 0, -12)],
      spiked: [onGround(-30, 0, -2), onGround(13, 0, 26)],
    },
  };
}

/** The fall that ends in a respawn, from `HERO_FEEL`, for the scene's respawn test. */
export const KILL_PLANE = HERO_FEEL.killPlane;
