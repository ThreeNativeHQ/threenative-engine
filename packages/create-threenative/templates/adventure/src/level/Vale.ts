import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Group,
  MathUtils,
  Mesh,
  type Object3D,
  PlaneGeometry,
  Vector3,
} from "three";
import { flat, floorMaterial, structureMaterial, worldGridUVs } from "../render/materials.js";
import { createSign } from "../render/props.js";

export interface IVale {
  /** Everything the clearing draws. Meshes with `userData.solid` become fixed colliders. */
  readonly group: Group;
  readonly spawn: Vector3;
  readonly spawnYaw: number;
  readonly dummies: readonly Vector3[];
  readonly mosslings: readonly Vector3[];
  readonly flickers: readonly Vector3[];
  readonly thornbacks: readonly { readonly at: Vector3; readonly yaw: number }[];
  readonly swordChest: { readonly at: Vector3; readonly yaw: number };
  readonly sign: { readonly at: Vector3; readonly text: string };
  /** Walking into this point enters the Hollow. */
  readonly caveMouth: Vector3;
  /** Where the hero stands when she comes back out of the Hollow. */
  readonly caveExit: Vector3;
}

// ------------------------------------------------------------------------------------ the ground
// One height function is the whole landform: the floor the hero walks (a trimesh collider), the floor
// she sees, and the height every plant, prop, entity and playtest placement stands at. Metres, y up.

const smooth = (a: number, b: number, t: number): number => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return MathUtils.smoothstep(u, 0, 1);
};
/** 0..1 rolling noise from two crossed sine sheets. */
const wave = (x: number, z: number, f: number): number =>
  0.5 + 0.25 * (Math.sin(x * f + z * f * 0.55) + Math.sin(z * f * 1.4 - x * f * 0.37 + 1.3));

/** The path's centre line, x at a given z: it winds from the hero's start to the cave mouth at x = 0. */
export const pathX = (z: number): number =>
  Math.sin((9 - z) * 0.3) * 1.4 * Math.min(1, Math.max(0, (z + 20) / 5));

/** The clearing's walkable box: x from -HALF to HALF, z from NORTH to SOUTH. */
const CLEARING = { half: 20, north: -20, south: 16.5 };
/**
 * Flat play spaces, x, z, radius: the playtests and the fights stand here, so the ground under them
 * is level and every placement's height is the clearing floor's. The start yard (the chest, the
 * dummies, the sign), the ruin lane the Mosslings walk round, the Thornback lane, the Flicker's
 * circle, the second Mossling's post, and the hut's ledge.
 */
const PADS: readonly (readonly [number, number, number])[] = [
  [0.4, 6.6, 4.6],
  [-6, -6, 6.5],
  [-6, -2.5, 4],
  [-13, 1.5, 3.5],
  [-13, 6, 3.5],
  [-13, 10.5, 3.5],
  [12, -2, 5.5],
  [7, -9, 2.5],
];
/** A raised round ledge north-east of the path: x, z, ledge radius, ledge height. */
const HUT = { x: 10.5, z: -13.5, radius: 3.6, lift: 0.6 };
/** Steep mossy outcrops, x, z, radius, height: their sides pass the walk limit, so they are walls. */
const OUTCROPS: readonly (readonly [number, number, number, number])[] = [
  [-16.5, -14, 3.4, 2.8],
  [16, -17.5, 3, 2.4],
  [-17, 14.5, 3, 2.2],
  [-17.5, -4.5, 2.4, 2.2],
  [-9.5, -17.5, 2.6, 2],
  [14.5, -9.5, 1.8, 1.5],
];
/** A stream bed in the south-east corner, as a polyline; its water sits at `STREAM.water`. */
export const STREAM = {
  points: [
    [6, 18.5],
    [12, 12.5],
    [17, 9.5],
    [23, 8],
  ] as readonly (readonly [number, number])[],
  bed: -0.55,
  water: -0.3,
};

/** Plain length: `Math.hypot` costs several times more and this runs per height sample. */
const hyp = (dx: number, dz: number): number => Math.sqrt(dx * dx + dz * dz);

/** Squared distance to a segment; the caller takes one square root for the nearest. */
const distanceSqToSegment = (
  x: number,
  z: number,
  a: readonly [number, number],
  b: readonly [number, number],
): number => {
  const ax = a[0];
  const az = a[1];
  const dx = b[0] - ax;
  const dz = b[1] - az;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  const ex = x - ax - t * dx;
  const ez = z - az - t * dz;
  return ex * ex + ez * ez;
};

/** Metres from the stream's centre line. */
export function streamDistance(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < STREAM.points.length; i += 1) {
    const a = STREAM.points[i - 1];
    const b = STREAM.points[i];
    if (a !== undefined && b !== undefined) best = Math.min(best, distanceSqToSegment(x, z, a, b));
  }
  return Math.sqrt(best);
}

/** 1 on a play space, the path or the cave approach, easing to 0 over a few metres round them. */
function flatness(x: number, z: number): number {
  let f = 1 - smooth(2.2, 4.4, Math.abs(x - pathX(z)));
  if (z < -15) f = Math.max(f, 1 - smooth(3.5, 5.5, Math.abs(x)));
  f = Math.max(f, 1 - smooth(HUT.radius, HUT.radius + 1.6, hyp(x - HUT.x, z - HUT.z)));
  for (const [px, pz, r] of PADS) f = Math.max(f, 1 - smooth(r, r + 3.2, hyp(x - px, z - pz)));
  return f;
}

/** The ground's height at (x, z): the one landform every system reads. */
export function valeHeight(x: number, z: number): number {
  // The rise to the cave mouth: the clearing's north end climbs 1.2 m to the cliff.
  const rise = 1.2 * smooth(-11, -17, z);
  const ledge = HUT.lift * (1 - smooth(HUT.radius, HUT.radius + 1.6, hyp(x - HUT.x, z - HUT.z)));
  // Inside the walls: rolling banks, higher toward the walls, and the outcrops.
  const edge = Math.min(CLEARING.half - Math.abs(x), z - CLEARING.north, CLEARING.south - z);
  const tunnel = Math.abs(x) < 3.5 && z < CLEARING.north + 1;
  let relief = 0.35 + 1.3 * wave(x, z, 0.23) + 0.45 * wave(x + 7, z - 3, 0.61);
  if (edge > 0) relief += 1.4 * (1 - smooth(0, 4.5, edge));
  for (const [ox, oz, r, h] of OUTCROPS)
    relief += h * (1 - smooth(r * 0.5, r, hyp(x - ox, z - oz)));
  // Outside them: a steep rocky bank, then wooded hills.
  if (edge < 0 && !tunnel)
    relief += 2.2 * smooth(0, 3, -edge) + (0.8 + 3.4 * wave(x, z, 0.09)) * smooth(2, 14, -edge);
  let h = rise + ledge + relief * (1 - flatness(x, z));
  // The stream cuts its bed through whatever stands there.
  const cut = 1 - smooth(0.7, 2.4, streamDistance(x, z));
  h += (Math.min(h, STREAM.bed) - h) * cut;
  return h;
}

/**
 * The clearing's landform on a 0.5 m grid: its height range, the share steeper than `walkLimit`
 * (radians; the character controller's climb limit) and the share under 6°, which the fights need.
 */
export function measureRelief(walkLimit = Math.PI / 4): {
  readonly range: number;
  readonly steepShare: number;
  readonly levelShare: number;
} {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  let steep = 0;
  let level = 0;
  let samples = 0;
  const step = 0.5;
  for (let x = -CLEARING.half + step; x < CLEARING.half; x += step)
    for (let z = CLEARING.north + step; z < CLEARING.south; z += step) {
      const h = valeHeight(x, z);
      const slope = Math.atan(
        Math.hypot(valeHeight(x + 0.1, z) - h, valeHeight(x, z + 0.1) - h) / 0.1,
      );
      low = Math.min(low, h);
      high = Math.max(high, h);
      samples += 1;
      if (slope > walkLimit) steep += 1;
      if (slope < (6 * Math.PI) / 180) level += 1;
    }
  return { levelShare: level / samples, range: high - low, steepShare: steep / samples };
}

/** A grid of the height function over x0..x1, z0..z1 at `step`: the floor the hero sees and stands on. */
function heightGrid(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  step: number,
  lower: (x: number, z: number) => number,
  skip?: (x: number, z: number) => boolean,
): BufferGeometry {
  const nx = Math.round((x1 - x0) / step);
  const nz = Math.round((z1 - z0) / step);
  const position = new Float32Array((nx + 1) * (nz + 1) * 3);
  for (let j = 0; j <= nz; j += 1) {
    for (let i = 0; i <= nx; i += 1) {
      const x = x0 + i * step;
      const z = z0 + j * step;
      position.set([x, valeHeight(x, z) - lower(x, z), z], (j * (nx + 1) + i) * 3);
    }
  }
  const index: number[] = [];
  for (let j = 0; j < nz; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      if (skip?.(x0 + (i + 0.5) * step, z0 + (j + 0.5) * step) === true) continue;
      const a = j * (nx + 1) + i;
      const c = a + nx + 1;
      index.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return worldGridUVs(geometry);
}

/** The fine floor's extent: the clearing, its banks and the cave tunnel. */
const INNER = { x0: -26.25, x1: 26.25, z0: -30, z1: 22.5, step: 0.75 };

/**
 * The clearing: a walled yard on one rolling ground, a path-width corridor to a cave mouth in the
 * north cliff, banks and outcrops between the play spaces, a stream bed, a ledge, a ruined wall the
 * Mosslings must go around, two practice dummies, the sword chest, a signpost, a Flicker and a
 * Thornback. Every surface is a metre grid. Coordinates are metres; north is -Z.
 */
export function buildVale(): IVale {
  const group = new Group();
  group.name = "vale";
  const solid = (mesh: Mesh): Mesh => {
    mesh.userData.solid = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const hidden = (mesh: Mesh): void => {
    solid(mesh).visible = false;
  };
  const at = (x: number, z: number, lift = 0): Vector3 =>
    new Vector3(x, valeHeight(x, z) + lift, z);
  const stoneBox = (w: number, h: number, d: number, x: number, z: number, y = 0): Mesh =>
    solid(
      new Mesh(
        worldGridUVs(new BoxGeometry(w, h, d).translate(x, y + h / 2, z)),
        structureMaterial,
      ),
    );

  // The ground: a fine grid where the hero walks (also her collider) and a coarse one for the hills.
  const inner = new Mesh(
    heightGrid(INNER.x0, INNER.x1, INNER.z0, INNER.z1, INNER.step, () => 0),
    floorMaterial,
  );
  inner.name = "vale-floor";
  inner.receiveShadow = true;
  solid(inner);
  // The hills skip what the fine grid covers, and dip a little under its rim so the two never fight.
  const outer = new Mesh(
    heightGrid(
      -72,
      72,
      -72,
      72,
      4,
      (x, z) =>
        x > INNER.x0 - 4 && x < INNER.x1 + 4 && z > INNER.z0 - 4 && z < INNER.z1 + 4 ? 0.25 : 0,
      (x, z) => x > INNER.x0 + 2 && x < INNER.x1 - 2 && z > INNER.z0 + 2 && z < INNER.z1 - 2,
    ),
    floorMaterial,
  );
  outer.receiveShadow = true;
  group.add(outer);

  // The north cliff with the cave mouth at x = 0: buttresses of even height, so the mouth reads.
  const top = valeHeight(0, -19);
  for (const side of [-1, 1])
    for (let i = 0; i < 4; i += 1) stoneBox(7.4, 8.5, 3.4, side * (5.2 + i * 7), -21.7, top - 1);
  stoneBox(3.4, 5.4, 3, 0, -21.5, top + 3.6);
  // The walls that close the clearing stand where the banks steepen: they hold the hero in.
  hidden(new Mesh(new BoxGeometry(2, 6, 40).translate(-21, 3, -2)));
  hidden(new Mesh(new BoxGeometry(2, 6, 40).translate(21, 3, -2)));
  hidden(new Mesh(new BoxGeometry(44, 6, 2).translate(0, 3, 17.5)));
  // The tunnel behind the mouth: dark walls, a dark back so the mouth reads as a way in.
  stoneBox(1, 3.6, 6, -2.1, -26, top);
  stoneBox(1, 3.6, 6, 2.1, -26, top);
  const back = new Mesh(new PlaneGeometry(4, 4), flat(0x050605));
  back.position.set(0, top + 2, -28.8);
  group.add(back);
  const roof = new Mesh(
    worldGridUVs(new BoxGeometry(5, 1, 6).translate(0, top + 4.1, -26)),
    structureMaterial,
  );
  roof.castShadow = true;
  group.add(roof);

  // The ledge row west of the spawn on level ground: a hop, a step-up and a hanging pull-up, from
  // lowest to highest (heights in metres above the floor).
  for (const [height, z] of [
    [0.55, 12.5],
    [0.85, 9.5],
    [1.5, 6.5],
  ] as const)
    stoneBox(2, height + 0.5, 2.4, -16, z, -0.5);

  // The ruin the Mosslings have to walk around.
  stoneBox(6, 1.6, 0.6, -6, -6);
  stoneBox(1.2, 0.5, 0.9, -2.4, -6.4);

  // Ten pillars frame the path; each is solid at its trunk.
  const pillars: [number, number, number][] = [
    [-11, 12, 1.25],
    [-16, -9, 1.35],
    [-13.5, -15.5, 1.5],
    [15.5, -12.5, 1.4],
    [9, 6.5, 1.15],
    [-4.3, -12.8, 1.15],
    [4.4, -13.2, 1.2],
    [6, 13.5, 1.25],
    [-6.5, 15, 1.05],
    [16.5, 2.5, 1.1],
  ];
  for (const [x, z, s] of pillars) {
    const y = valeHeight(x, z);
    const pillar = new Mesh(
      worldGridUVs(new CylinderGeometry(0.5 * s, 0.6 * s, 4, 10).translate(x, y + 2, z)),
      structureMaterial,
    );
    solid(pillar);
  }

  const sign = createSign();
  sign.position.copy(at(3.5, 9.5));
  sign.rotation.y = -0.4;
  group.add(sign);

  return {
    caveExit: at(0, -17),
    caveMouth: at(0, -23),
    dummies: [at(-1.6, 4), at(1.8, 4.5)],
    flickers: [at(12, -6)],
    group,
    mosslings: [at(-6, -10), at(7, -9)],
    sign: {
      at: at(3.5, 9.5),
      text: "ADVENTURE KIT: the cave to the north leads to the dungeon. Mind the boss.",
    },
    spawn: at(0, 8),
    spawnYaw: Math.PI,
    swordChest: { at: at(-1.6, 8.4), yaw: Math.PI / 2 },
    thornbacks: [{ at: at(-14, 1.5), yaw: Math.PI / 2 }],
  };
}

/** True for the meshes `buildStaticColliders` should turn into fixed bodies. */
export function isSolid(object: Object3D): boolean {
  return object.userData.solid === true;
}
