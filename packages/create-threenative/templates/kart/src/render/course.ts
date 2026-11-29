// Generated for you. This is ordinary Three.js — edit or delete it freely.
// ThreeNative does not read this file.
//
// The loop's look, all primitives on the metre-grid materials: flat ground that follows the road
// down and up, the asphalt ribbon, the shoulder, blocky walls, the bridge on its pillars, a water
// zone under the jump, the start gantry and the boost pads. Every shape follows
// `track/Course.ts`, so a change to the layout there moves all of it. About ten draw calls: the
// ribbons are one mesh each and the walls are one merged mesh.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Group,
  IcosahedronGeometry,
  MathUtils,
  type Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
} from "three";
import { type ICourse, PROFILE } from "../track/Course.js";
import {
  accentMaterial,
  at,
  floorMaterial,
  merge,
  padMaterial,
  roadMaterial,
  structureMaterial,
  waterMaterial,
  worldGridUVs,
} from "./materials.js";

/** A seeded generator, so a game that needs scatter gets the same one every run. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The shoulder ribbon ends this far out, behind the wall; the terrain starts under it. */
const SHOULDER = PROFILE.wall + 2.5;
/** Terrain cell size and how far it reaches past the course. */
const CELL = 6;
const MARGIN = 190;

export interface ICourseView {
  readonly group: Group;
  /** Ground height at any x/z: the terrain, or the road where the road is. */
  ground(x: number, z: number): number;
  /** The three countdown lamps on the start gantry, left to right; `Race.ts` lights them. */
  readonly lamps: readonly MeshStandardMaterial[];
  readonly audit: {
    readonly triangles: number;
    readonly pillars: number;
    /** Highest road point less the lowest, metres. */
    readonly reliefMetres: number;
  };
}

/** A ribbon along the whole line: one quad per metre per column, skipping columns `keep` refuses. */
function ribbon(
  course: ICourse,
  laterals: readonly number[],
  keep: (i: number, column: number) => boolean,
  lift: (i: number, lateral: number) => number = () => 0,
): BufferGeometry {
  const positions: number[] = [];
  const p = { x: 0, y: 0, z: 0 };
  const corner = (i: number, lateral: number): readonly [number, number, number] => {
    course.pointAt(i, lateral, p);
    return [p.x, p.y + lift(course.wrap(i), lateral), p.z];
  };
  for (let i = 0; i < course.count; i += 1) {
    for (let c = 0; c < laterals.length - 1; c += 1) {
      if (!keep(i, c)) continue;
      const a = corner(i, laterals[c] ?? 0);
      const b = corner(i, laterals[c + 1] ?? 0);
      const d = corner(i + 1, laterals[c] ?? 0);
      const e = corner(i + 1, laterals[c + 1] ?? 0);
      // Counter-clockwise seen from above: forward × right points down, so a → b → d faces up.
      for (const v of [a, b, d, b, e, d]) positions.push(...v);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.computeVertexNormals();
  return worldGridUVs(geometry);
}

/** A box of `w` × `h` × `d` metres moved by `matrix`: indexed, so every piece merges with the rest. */
const box = (w: number, h: number, d: number, matrix: Matrix4): BoxGeometry =>
  new BoxGeometry(w, h, d).applyMatrix4(matrix);

function mesh(
  group: Group,
  name: string,
  geometry: BufferGeometry,
  material: MeshStandardMaterial,
  shadows = false,
): Mesh {
  const m = new Mesh(geometry, material);
  m.name = name;
  m.receiveShadow = true;
  m.castShadow = shadows;
  group.add(m);
  return m;
}

export function buildCourseView(course: ICourse): ICourseView {
  const group = new Group();
  group.name = "course";
  const n = course.count;
  const { x: cx, y: cy, z: cz, tx, tz, deck } = course;

  // ---- Height field ------------------------------------------------------------------------
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i += 1) {
    minX = Math.min(minX, cx[i] ?? 0);
    maxX = Math.max(maxX, cx[i] ?? 0);
    minZ = Math.min(minZ, cz[i] ?? 0);
    maxZ = Math.max(maxZ, cz[i] ?? 0);
  }
  const midX = (minX + maxX) / 2;
  const midZ = (minZ + maxZ) / 2;
  const halfX = (maxX - minX) / 2 + 20;
  const halfZ = (maxZ - minZ) / 2 + 20;
  // The water zone runs across the line at the jump's dip, square to it.
  const creekAt = Math.round((course.creek[0] + course.creek[1]) / 2);
  const creekY = cy[creekAt] ?? 0;
  const creekReach = channelReach(course, creekAt);
  const ground = (x: number, z: number): number => {
    let nearest = Number.POSITIVE_INFINITY;
    let low = Number.POSITIVE_INFINITY;
    for (let i = 0; i < n; i += 1) {
      if (deck[i] === 1) continue;
      const d = (x - (cx[i] ?? 0)) ** 2 + (z - (cz[i] ?? 0)) ** 2;
      if (d < nearest) nearest = d;
      if (d < (SHOULDER + 3) ** 2 && (cy[i] ?? 0) < low) low = cy[i] ?? 0;
    }
    const d = Math.sqrt(nearest);
    const base = Number.isFinite(low) ? low - 0.35 : 0;
    // The floor eases from the road's height out to level ground at y = 0.
    let h = base + (0 - base) * smooth(SHOULDER, SHOULDER + 24, d);
    // The water zone's channel: a trough square to the line at the dip, its banks easing up.
    const along =
      (x - (cx[creekAt] ?? 0)) * (tx[creekAt] ?? 0) + (z - (cz[creekAt] ?? 0)) * (tz[creekAt] ?? 0);
    const across =
      (x - (cx[creekAt] ?? 0)) * -(tz[creekAt] ?? 0) +
      (z - (cz[creekAt] ?? 0)) * (tx[creekAt] ?? 0);
    if (across > creekReach[0] - 10 && across < creekReach[1] + 10) {
      const end =
        smooth(creekReach[1], creekReach[1] + 10, across) +
        smooth(-creekReach[0], -creekReach[0] + 10, -across);
      const trough = creekY - 0.7 + smooth(4, 12, Math.abs(along)) * 30 + end * 30;
      h = Math.min(h, trough);
    }
    return h;
  };

  // ---- Terrain: the light grid underfoot ----------------------------------------------------------
  const width = 2 * (halfX + MARGIN);
  const depth = 2 * (halfZ + MARGIN);
  const terrainGeometry = new PlaneGeometry(
    width,
    depth,
    Math.ceil(width / CELL),
    Math.ceil(depth / CELL),
  );
  terrainGeometry.rotateX(-Math.PI / 2);
  terrainGeometry.translate(midX, 0, midZ);
  const tp = terrainGeometry.getAttribute("position");
  for (let i = 0; i < tp.count; i += 1) tp.setY(i, ground(tp.getX(i), tp.getZ(i)));
  terrainGeometry.computeVertexNormals();
  mesh(group, "terrain", worldGridUVs(terrainGeometry), floorMaterial);

  // ---- Road and shoulders -------------------------------------------------------------------------
  const r = PROFILE.road;
  const k = r + PROFILE.kerb;
  // The kerb strip drives like road, so it is road: both ribbons take their edge corners from the
  // same course.pointAt, so the seam is watertight and nothing overlaps to flicker.
  mesh(
    group,
    "road",
    ribbon(course, [-k, k], () => true),
    roadMaterial,
  );
  // The shoulder out past the wall, then a skirt down to the terrain, so a dip in the road (the
  // water zone, the cut under the bridge) never leaves the ribbon's edge hanging in the air.
  const skirt = SHOULDER + 2;
  const q = { x: 0, y: 0, z: 0 };
  mesh(
    group,
    "shoulder",
    ribbon(
      course,
      [-skirt, -SHOULDER, -k, k, SHOULDER, skirt],
      (i, c) => c !== 2 && deck[i] !== 1 && deck[(i + 1) % n] !== 1,
      (i, lateral) => {
        if (Math.abs(lateral) <= SHOULDER) return 0;
        course.pointAt(i, lateral, q);
        return Math.min(0, ground(q.x, q.z) - q.y - 0.05);
      },
    ),
    floorMaterial,
  );
  // The bridge's deck edge, kerb to rail.
  mesh(
    group,
    "deck",
    ribbon(
      course,
      [-PROFILE.rail - 0.3, -k, k, PROFILE.rail + 0.3],
      (i, c) => c !== 1 && deck[i] === 1,
    ),
    structureMaterial,
  );
  // The start line: one accent stripe across the road, 1 m deep.
  const p0 = { x: 0, y: 0, z: 0 };
  course.pointAt(0, 0, p0);
  const yaw0 = Math.atan2(-(tx[0] ?? 0), -(tz[0] ?? 0));
  mesh(
    group,
    "start-line",
    new PlaneGeometry(2 * r, 1)
      .rotateX(-Math.PI / 2)
      .applyMatrix4(at(p0.x, p0.y + 0.02, p0.z, 0, yaw0)),
    accentMaterial,
  );

  // ---- Water in the jump's dip --------------------------------------------------------------------
  const waterLength = creekReach[1] - creekReach[0] + 16;
  const water = mesh(
    group,
    "water",
    worldGridUVs(new PlaneGeometry(14, waterLength).rotateX(-Math.PI / 2)),
    waterMaterial,
  );
  const mid = (creekReach[0] + creekReach[1]) / 2;
  water.position.set(
    (cx[creekAt] ?? 0) - (tz[creekAt] ?? 0) * mid,
    creekY + 0.14,
    (cz[creekAt] ?? 0) + (tx[creekAt] ?? 0) * mid,
  );
  water.rotation.y = Math.atan2(-(tx[creekAt] ?? 0), -(tz[creekAt] ?? 0));

  // ---- Walls and bridge rails: blocks, 2 m each, one merged mesh ------------------------------------
  const dummy = new Object3D();
  const p = { x: 0, y: 0, z: 0 };
  const blocks: BoxGeometry[] = [];
  for (let i = 0; i < n; i += 2) {
    for (const side of [-1, 1]) {
      const onDeck = deck[i] === 1;
      const thick = onDeck ? 0.3 : 0.6;
      const tall = 0.75;
      course.pointAt(i + 1, side * ((course.wall[i] ?? 0) + thick / 2), p);
      dummy.position.set(p.x, p.y + tall / 2 - 0.05, p.z);
      dummy.rotation.set(
        Math.atan(course.slope[i] ?? 0),
        Math.atan2(-(tx[i] ?? 0), -(tz[i] ?? 0)),
        0,
        "YXZ",
      );
      dummy.updateMatrix();
      blocks.push(box(thick, tall, 2.02, dummy.matrix));
    }
  }
  mesh(group, "walls", worldGridUVs(merge(blocks)), structureMaterial, true);

  // ---- The bridge: a slab under the deck, pillars to the ground ------------------------------------
  const solids: BoxGeometry[] = [];
  let pillars = 0;
  for (let i = 0; i < n; i += 1) {
    if (deck[i] !== 1) continue;
    const yaw = Math.atan2(-(tx[i] ?? 0), -(tz[i] ?? 0));
    course.pointAt(i, 0, p);
    // Each 1 m slab pitches with the road, as the walls do: a level slab pokes its ends up through
    // a sloped deck and stripes the ramp.
    dummy.position.set(p.x, p.y - 0.51, p.z);
    dummy.rotation.set(Math.atan(course.slope[i] ?? 0), yaw, 0, "YXZ");
    dummy.updateMatrix();
    solids.push(box(2 * PROFILE.rail + 0.6, 0.9, 1.02, dummy.matrix));
    if (i % 9 !== 0) continue;
    for (const side of [-1, 1]) {
      course.pointAt(i, side * 5.2, p);
      // Keep the pillars off the road that runs underneath (any sample far along the lap).
      if (!clearOfBranch(course, i, p.x, p.z, PROFILE.wall + 2.5)) continue;
      const base = ground(p.x, p.z) - 0.5;
      const height = p.y - 0.9 - base;
      if (height < 0.5) continue;
      solids.push(box(1.3, height, 1.3, at(p.x, base + height / 2, p.z, 0, yaw)));
      pillars += 1;
    }
  }

  // ---- The start gantry: two posts, a banner and three lamps ---------------------------------------
  const span = PROFILE.wall + 0.6;
  for (const side of [-1, 1]) {
    course.pointAt(0, side * span, p);
    solids.push(box(0.7, 7.4, 0.7, at(p.x, p.y + 3.7, p.z, 0, yaw0)));
  }
  mesh(group, "structures", worldGridUVs(merge(solids)), structureMaterial, true);
  course.pointAt(0, 0, p);
  mesh(
    group,
    "banner",
    box(2 * span + 0.7, 1.6, 0.5, at(p.x, p.y + 6.6, p.z, 0, yaw0)),
    accentMaterial,
    true,
  );
  const lamps: MeshStandardMaterial[] = [];
  for (let l = 0; l < 3; l += 1) {
    const material = new MeshStandardMaterial({
      color: 0x331010,
      emissive: 0xff2a1a,
      emissiveIntensity: 0,
      roughness: 0.3,
    });
    const lamp = new Mesh(new IcosahedronGeometry(0.42, 2), material);
    course.pointAt(0, (l - 1) * 1.3, p);
    // On the banner's back face, toward the grid behind the line.
    lamp.position.set(p.x + (tx[0] ?? 0) * -0.4, p.y + 6.6, p.z + (tz[0] ?? 0) * -0.4);
    lamp.name = `lamp.${l}`;
    group.add(lamp);
    lamps.push(material);
  }

  // ---- Boost pads: three chevrons each, glowing ---------------------------------------------
  // Each flat piece is pitched to the road's slope, or on a hill one end sinks and the other floats.
  const pitch = (i: number): number => Math.atan(course.slope[i] ?? 0);
  const chevrons: BufferGeometry[] = [];
  for (const pad of course.pads) {
    const yaw = Math.atan2(-(tx[pad.index] ?? 0), -(tz[pad.index] ?? 0));
    for (let c = 0; c < 3; c += 1) {
      const i = Math.round(pad.index - 1 + c * 1.2);
      for (const side of [-1, 1]) {
        course.pointAt(i, pad.lateral + side * 0.75, p);
        chevrons.push(
          new PlaneGeometry(1.7, 0.55)
            .rotateX(-Math.PI / 2)
            .rotateY(side * 0.6)
            .rotateX(pitch(i))
            .applyMatrix4(at(p.x, p.y + 0.06, p.z, 0, yaw)),
        );
      }
    }
  }
  mesh(group, "boost-pads", merge(chevrons), padMaterial);

  let triangles = 0;
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const geometry = object.geometry as BufferGeometry;
    triangles += (geometry.index?.count ?? geometry.getAttribute("position").count) / 3;
  });
  const reliefMetres = Math.max(...cy) - Math.min(...cy);
  return {
    audit: { pillars, reliefMetres, triangles: Math.round(triangles) },
    ground,
    group,
    lamps,
  };
}

function smooth(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return MathUtils.smoothstep(t, 0, 1);
}

/** True when x/z is at least `clearance` metres from every sample more than 60 m along the lap from `from`. */
function clearOfBranch(
  course: ICourse,
  from: number,
  x: number,
  z: number,
  clearance: number,
): boolean {
  for (let i = 0; i < course.count; i += 1) {
    let apart = Math.abs(i - from);
    apart = Math.min(apart, course.count - apart);
    if (
      apart > 60 &&
      (x - (course.x[i] ?? 0)) ** 2 + (z - (course.z[i] ?? 0)) ** 2 < clearance * clearance
    )
      return false;
  }
  return true;
}

/**
 * How far the water dip may run each way from the line, square to it, before it would reach another
 * part of the course: [left, right] in metres of lateral offset, at most 90 each way.
 */
function channelReach(course: ICourse, at: number): readonly [number, number] {
  const reach = (side: number): number => {
    for (let d = PROFILE.wall + 4; d <= 90; d += 2) {
      const x = (course.x[at] ?? 0) - (course.tz[at] ?? 0) * side * d;
      const z = (course.z[at] ?? 0) + (course.tx[at] ?? 0) * side * d;
      for (let i = 0; i < course.count; i += 1) {
        let apart = Math.abs(i - at);
        apart = Math.min(apart, course.count - apart);
        if (apart < 40) continue;
        if (
          (x - (course.x[i] ?? 0)) ** 2 + (z - (course.z[i] ?? 0)) ** 2 <
          (PROFILE.wall + 14) ** 2
        )
          return d - 14;
      }
    }
    return 90;
  };
  return [-reach(-1), reach(1)];
}
