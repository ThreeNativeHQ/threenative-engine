import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  RepeatWrapping,
  type Texture,
} from "three";

// Five bushes and trees grown leaf by leaf. The same records make two things: the GLB `buildMeadowPlant`
// writes, and, read back out of that GLB by `readMeadowPlant`, the leaf list `LeafFoliage3D` draws.

type XYZ = [number, number, number];

interface IMeadowSpecies {
  readonly id: string;
  readonly name: string;
  readonly category: "Bushes" | "Trees";
  readonly stems: number;
  readonly spread: number;
  readonly length: number;
  readonly radius: number;
  /** Metres a branch grows before it may turn or fork. */
  readonly step: number;
  readonly depth: number;
  /** The first branch order that carries leaves. */
  readonly leafDepth: number;
  /** Chance of a side shoot a step, by branch order. */
  readonly shoots: readonly number[];
  readonly ratio: number;
  readonly angle: number;
  readonly wiggle: number;
  /** Upward pull by branch order. */
  readonly lift: readonly number[];
  readonly leaf: number;
  /** Metres between leaves. */
  readonly node: number;
  /** Crown ellipsoid: centre height and radii. */
  readonly crown: { readonly y: number; readonly radii: Readonly<XYZ> };
  /** Steps without a fork, by branch order. */
  readonly bare: readonly number[];
  readonly most: number;
}

export const meadowPlants: readonly IMeadowSpecies[] = [
  {
    id: "broadleaf-shrub",
    name: "Broadleaf shrub (hedge bush)",
    category: "Bushes",
    stems: 13,
    spread: 0.75,
    length: 1.75,
    radius: 0.013,
    step: 0.1,
    depth: 2,
    leafDepth: 0,
    shoots: [0.85, 0.55],
    ratio: 0.42,
    angle: 0.85,
    wiggle: 0.17,
    lift: [0.04, 0.06, 0],
    leaf: 0.076,
    node: 0.027,
    crown: { y: 1.15, radii: [1.35, 1.25, 1.35] },
    bare: [2, 1],
    most: 9000,
  },
  {
    id: "round-thicket",
    name: "Round thicket (hedge bush)",
    category: "Bushes",
    stems: 26,
    spread: 1,
    length: 1.55,
    radius: 0.01,
    step: 0.09,
    depth: 2,
    leafDepth: 0,
    shoots: [0.95, 0.6],
    ratio: 0.42,
    angle: 0.8,
    wiggle: 0.2,
    lift: [0.06, 0.07, 0.03],
    leaf: 0.056,
    node: 0.021,
    crown: { y: 0.82, radii: [1.5, 1.1, 1.5] },
    bare: [1, 1],
    most: 16384,
  },
  {
    id: "low-bramble",
    name: "Low bramble (wild bush)",
    category: "Bushes",
    stems: 20,
    spread: 1.25,
    length: 1.3,
    radius: 0.007,
    step: 0.09,
    depth: 1,
    leafDepth: 0,
    shoots: [0.6],
    ratio: 0.5,
    angle: 0.8,
    wiggle: 0.22,
    lift: [-0.03, 0.02],
    leaf: 0.06,
    node: 0.014,
    crown: { y: 0.4, radii: [1.3, 0.62, 1.3] },
    bare: [1],
    most: 7000,
  },
  {
    id: "field-oak",
    name: "Field oak tree",
    category: "Trees",
    stems: 1,
    spread: 0.05,
    length: 8.2,
    radius: 0.24,
    step: 0.55,
    depth: 3,
    leafDepth: 2,
    shoots: [2.8, 1.6, 1.1],
    ratio: 0.52,
    angle: 1.05,
    wiggle: 0.13,
    lift: [0.05, 0.05, 0.03, 0],
    leaf: 0.2,
    node: 0.07,
    crown: { y: 6.1, radii: [3.7, 3.9, 3.7] },
    bare: [4, 1, 0],
    most: 16384,
  },
  {
    id: "tall-ash",
    name: "Tall ash tree",
    category: "Trees",
    stems: 1,
    spread: 0.04,
    length: 12,
    radius: 0.21,
    step: 0.6,
    depth: 3,
    leafDepth: 2,
    shoots: [2.9, 1.8, 1.2],
    ratio: 0.4,
    angle: 0.85,
    wiggle: 0.1,
    lift: [0.06, 0.1, 0.05, 0],
    leaf: 0.2,
    node: 0.07,
    crown: { y: 7.6, radii: [2.7, 5.4, 2.7] },
    bare: [4, 1, 0],
    most: 16384,
  },
];

export const meadowLeafTint = "#ffffff";
export const meadowBarkTint = "#cdc4ba";
export const meadowFullness = { min: 0.2, max: 1, default: 1 };
const MOST_PIECES = 4000;
/** Corners round a stem piece; the seam is a sixth so bark UVs close. */
const SIDES = 5;
/** (along, across) of the leaf the GLB carries, and its four triangles. */
const LEAF_OUTLINE = [
  [0, 0],
  [0.24, -1],
  [0.64, -1],
  [1, 0],
  [0.64, 1],
  [0.24, 1],
] as const;
const LEAF_INDEX = [0, 1, 5, 1, 2, 4, 1, 4, 5, 2, 3, 4];

interface ILeaf {
  readonly at: XYZ;
  readonly direction: XYZ;
  readonly normal: XYZ;
  size: number;
  readonly hue: number;
  readonly seed: number;
  /** Share of sky the leaf sees through its crown, then its gradient. */
  openness: [number, number, number, number];
}
/** Both ends of a stem piece: xyz and radius. */
type Piece = [number, number, number, number, number, number, number, number];

export interface IMeadowPlantShape {
  readonly leaves: readonly ILeaf[];
  readonly stems: readonly Piece[];
  readonly leafSize: number;
  readonly height: number;
  readonly centre: number;
  readonly radius: number;
  readonly stemReach: readonly [number, number];
}

const add = (a: Readonly<XYZ>, b: Readonly<XYZ>, s = 1): XYZ => [
  a[0] + b[0] * s,
  a[1] + b[1] * s,
  a[2] + b[2] * s,
];
const scaled = (a: Readonly<XYZ>, s: number): XYZ => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Readonly<XYZ>, b: Readonly<XYZ>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Readonly<XYZ>, b: Readonly<XYZ>): XYZ => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Readonly<XYZ>): XYZ => scaled(a, 1 / (Math.hypot(...a) || 1));

/** The small seeded generator every plant and noise channel draws from. */
export function meadowRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Grows one plant. The same id and seed always give the same plant. */
export function growMeadowPlant(id: string, seed = 1): IMeadowPlantShape {
  const place = meadowPlants.findIndex((species) => species.id === id);
  const kind = meadowPlants[place];
  if (kind === undefined) throw new Error(`No meadow plant "${id}".`);
  const random = meadowRandom(100 + place * 7 + (seed - 1) * 1009);
  const swing = (): number => random() * 2 - 1;
  const leaves: ILeaf[] = [];
  const stems: Piece[] = [];
  const { crown } = kind;
  const inCrown = (p: Readonly<XYZ>): number =>
    Math.hypot(p[0] / crown.radii[0], (p[1] - crown.y) / crown.radii[1], p[2] / crown.radii[2]);
  let spiral = 0;
  const leaf = (p: Readonly<XYZ>, d: Readonly<XYZ>): void => {
    spiral += 2.4 + swing() * 0.4;
    const u = unit(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const out = add(scaled(u, Math.cos(spiral)), cross(d, u), Math.sin(spiral));
    const direction = unit(add(add(out, d, 0.55), [0, -0.18 + swing() * 0.2, 0]));
    const away = unit([p[0], (p[1] - crown.y) * 0.6, p[2]]);
    const up = unit([
      away[0] * 0.55 + swing() * 0.5,
      0.85 + swing() * 0.4,
      away[2] * 0.55 + swing() * 0.5,
    ]);
    leaves.push({
      at: add(p, out, kind.leaf * 0.12),
      direction,
      normal: unit(add(up, direction, -dot(up, direction))),
      size: kind.leaf * (0.62 + 0.6 * random()),
      hue: random(),
      seed: swing(),
      openness: [1, 0, 0, 0],
    });
  };
  const fork = (
    from: XYZ,
    d: XYZ,
    length: number,
    radius: number,
    depth: number,
    along: number,
  ): void => {
    for (let k = kind.shoots[depth] ?? 0; k > 0; k -= 1) {
      if (random() >= k) continue;
      const u = unit(cross(d, [swing(), swing(), swing()]));
      const angle = kind.angle * (0.7 + 0.6 * random());
      const turned = unit(add(scaled(d, Math.cos(angle)), u, Math.sin(angle)));
      const reach = length * kind.ratio * (1.15 - 0.6 * along) * (0.7 + 0.6 * random());
      branch(from, turned, reach, radius * 0.62, depth + 1);
    }
  };
  const branch = (
    start: XYZ,
    heading: XYZ,
    length: number,
    radius: number,
    depth: number,
  ): void => {
    let p = start;
    let d = heading;
    const steps = Math.max(3, Math.round(length / (kind.step * (depth ? 0.75 : 1))));
    const stride = length / steps;
    // a few shoots poke out of the crown
    const limit = 1 + (random() < 0.12 ? 0.16 + 0.2 * random() : 0.06 * swing());
    for (let s = 0; s < steps; s += 1) {
      d = unit([
        d[0] + swing() * kind.wiggle,
        d[1] + swing() * kind.wiggle * 0.7 + (kind.lift[depth] ?? 0),
        d[2] + swing() * kind.wiggle,
      ]);
      const q = add(p, d, stride);
      const along = (s + 1) / steps;
      const thin = radius * (1 - 0.82 * along);
      // The crown ends a shoot; a main stem ends there only when it carries leaves itself.
      if ((depth || kind.leafDepth === 0) && inCrown(q) > limit + (depth ? 0 : 0.12)) {
        leaf(p, d);
        return;
      }
      stems.push([...p, radius * (1 - (0.82 * s) / steps), ...q, thin]);
      if (depth < kind.depth && s >= (kind.bare[depth] ?? 0))
        fork(q, d, length, thin, depth, along);
      if (depth >= kind.leafDepth && (depth || s >= (kind.bare[0] ?? 0) + 1)) {
        const count = stride / kind.node;
        for (let k = 0; k < count; k += 1)
          if (k < Math.floor(count) || random() < count % 1)
            leaf(add(p, d, (stride * k) / count), d);
      }
      p = q;
    }
    leaf(p, d);
  };
  for (let at = 0; at < kind.stems; at += 1) {
    const angle = at * 2.39996 + swing() * 0.4;
    const t = Math.sqrt((at + 0.5) / kind.stems);
    const lean = kind.spread * t;
    branch(
      kind.stems > 1
        ? [Math.cos(angle) * 0.22 * t, -0.05, Math.sin(angle) * 0.22 * t]
        : [0, -0.3, 0],
      unit([Math.cos(angle) * lean, 1 - 0.25 * lean, Math.sin(angle) * lean]),
      kind.length * (0.8 + 0.35 * random()),
      kind.radius * (0.75 + 0.5 * random()),
      0,
    );
  }
  // Shuffled, so any prefix is the whole plant with fewer leaves.
  for (let at = leaves.length - 1; at > 0; at -= 1) {
    const other = Math.floor(random() * (at + 1));
    [leaves[at], leaves[other]] = [leaves[other] as ILeaf, leaves[at] as ILeaf];
  }
  const spread = Math.min(1.6, Math.sqrt(Math.max(1, leaves.length / kind.most)));
  leaves.length = Math.min(leaves.length, kind.most);
  for (const one of leaves) one.size *= spread;
  stems.sort((a, b) => b[3] - a[3]);
  stems.length = Math.min(stems.length, MOST_PIECES);
  bakeOpenness(leaves, kind);
  const tree = kind.category === "Trees";
  return {
    leaves,
    stems,
    leafSize: kind.leaf * spread,
    height: crown.y + crown.radii[1],
    centre: crown.y,
    radius: Math.max(...crown.radii) * 1.25 + (tree ? 1.5 : 0.3),
    stemReach: tree ? [26, 170] : [9, 26],
  };
}

const GRID = 26;
/** Marches a leaf-area grid from each leaf and fits openness(direction) = c + g · direction. */
function bakeOpenness(leaves: readonly ILeaf[], { crown }: IMeadowSpecies): void {
  const centre: XYZ = [0, crown.y, 0];
  const low = crown.radii.map((r, axis) => (centre[axis] as number) - r * 1.35) as XYZ;
  const cell = crown.radii.map((r) => (r * 2.7) / GRID) as XYZ;
  const area = new Float32Array(GRID ** 3);
  const cellAt = (p: Readonly<XYZ>): number => {
    const x = Math.trunc((p[0] - low[0]) / cell[0]);
    const y = Math.trunc((p[1] - low[1]) / cell[1]);
    const z = Math.trunc((p[2] - low[2]) / cell[2]);
    const out = x < 0 || y < 0 || z < 0 || x >= GRID || y >= GRID || z >= GRID;
    return out ? -1 : x + GRID * (y + GRID * z);
  };
  const volume = cell[0] * cell[1] * cell[2];
  for (const { at, size } of leaves) {
    const here = cellAt(at);
    if (here >= 0) area[here] = (area[here] as number) + (size * size * 0.36) / volume;
  }
  const rays = Array.from({ length: 18 }, (_, k): XYZ => {
    const y = 1 - (k + 0.5) / 9;
    const r = Math.sqrt(1 - y * y);
    return [Math.cos(k * 2.39996) * r, y, Math.sin(k * 2.39996) * r];
  });
  const stride = Math.min(...cell) * 1.1;
  for (const leaf of leaves) {
    let mean = 0;
    let slope: XYZ = [0, 0, 0];
    for (const ray of rays) {
      let depth = 0;
      for (let k = 1; k < 18; k += 1) {
        const here = cellAt(add(leaf.at, ray, stride * (k + 0.1)));
        if (here < 0) break;
        depth += area[here] as number;
        if (depth * stride > 9) break;
      }
      const through = Math.exp(-depth * stride * 0.62);
      mean += through;
      slope = add(slope, ray, through);
    }
    leaf.openness = [mean / 18, slope[0] / 6, slope[1] / 6, slope[2] / 6];
  }
}

const halfWidth = (u: number): number => 1.9 * u ** 0.62 * Math.max(1 - u, 0) ** 0.8 * 0.36;
const curlOf = (seed: number): number => 0.18 + 0.22 * seed;
const snorm = (value: number): number => Math.round(Math.min(1, Math.max(-1, value)) * 127);
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** A leaf's own green, darker inside the crown. The runtime look colours leaves by the same rule. */
function leafColor({ hue, openness }: ILeaf): XYZ {
  const at = hue * hue;
  let color: XYZ = [0.027 + 0.043 * at, 0.046 + 0.046 * at, 0.012 + 0.01 * at];
  const turning = clamp01((hue - 0.965) / 0.035);
  const yellow = turning * turning * (3 - 2 * turning) * 0.8;
  color = add(scaled(color, 1 - yellow), [0.17, 0.14, 0.035], yellow);
  const sky = clamp01(0.09 + 1.1 * clamp01(openness[0] + openness[2] * 0.5) ** 1.25);
  const shade = 1.25 * (0.4 + 0.6 * sky);
  // `meadowFoliage` lights a leaf from behind, which makes it green. A plain PBR material does not,
  // and its white reflection turns a dark leaf gray, so the file carries a lit leaf's color.
  const lift = shade * 2.3;
  return [color[0] * lift, color[1] * 1.35 * lift, color[2] * 0.6 * lift];
}

function leafGeometry(leaves: readonly ILeaf[], scale: number): BufferGeometry {
  const corners = LEAF_OUTLINE.length;
  const total = leaves.length * corners;
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const color = new Uint16Array(total * 4);
  const index = new Uint32Array(leaves.length * LEAF_INDEX.length);
  leaves.forEach((leaf, at) => {
    const side = unit(cross(leaf.direction, leaf.normal));
    const up = cross(side, leaf.direction);
    const curl = curlOf(leaf.seed);
    const tone = leafColor(leaf).map((value) => Math.round(clamp01(value) * 65535));
    LEAF_OUTLINE.forEach(([u, v], corner) => {
      const vertex = at * corners + corner;
      const half = halfWidth(u);
      let offset = scaled(leaf.direction, u);
      offset = add(offset, side, v * half);
      offset = add(offset, up, Math.abs(v) * half * 0.42 - curl * u * u);
      position.set(scaled(add(leaf.at, offset, leaf.size), scale), vertex * 3);
      const facing = add(add(up, side, -v * 0.38), leaf.direction, curl * 1.6 * u);
      normal.set(unit(facing), vertex * 3);
      uv.set([u, v * 0.5 + 0.5], vertex * 2);
      color.set([...tone, 65535], vertex * 4);
    });
    index.set(
      LEAF_INDEX.map((corner) => at * corners + corner),
      at * LEAF_INDEX.length,
    );
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setAttribute("color", new BufferAttribute(color, 4, true));
  geometry.setIndex(new BufferAttribute(index, 1));
  return geometry;
}

/** Two rings a piece, always `SIDES + 1` corners, so `readMeadowPlant` finds each end again. */
function stemGeometry(stems: readonly Piece[], scale: number): BufferGeometry {
  const ring = SIDES + 1;
  const position = new Float32Array(stems.length * ring * 6);
  const normal = new Float32Array(position.length);
  const uv = new Float32Array(stems.length * ring * 4);
  const index: number[] = [];
  stems.forEach((piece, at) => {
    const from: XYZ = [piece[0], piece[1], piece[2]];
    const to: XYZ = [piece[4], piece[5], piece[6]];
    const axis = unit(add(to, from, -1));
    const u = unit(cross(axis, Math.abs(axis[0]) > 0.7 ? [0, 0, 1] : [1, 0, 0]));
    const v = cross(axis, u);
    for (let corner = 0; corner < ring * 2; corner += 1) {
      const vertex = at * ring * 2 + corner;
      const upper = corner >= ring;
      const angle = ((corner % ring) / SIDES) * Math.PI * 2;
      const out = add(scaled(u, Math.cos(angle)), v, Math.sin(angle));
      const end = upper ? to : from;
      position.set(scaled(add(end, out, upper ? piece[7] : piece[3]), scale), vertex * 3);
      normal.set(out, vertex * 3);
      uv.set([(corner % ring) / SIDES, end[1] * 0.8], vertex * 2);
    }
    const first = at * ring * 2;
    for (let corner = first; corner < first + SIDES; corner += 1)
      index.push(corner, corner + ring, corner + 1, corner + 1, corner + ring, corner + ring + 1);
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(position, 3));
  geometry.setAttribute("normal", new BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

export interface IMeadowPlantBuild {
  readonly seed?: number;
  readonly scale?: number;
  /** Share of the leaves kept; the rest grow larger to hold the crown's cover. */
  readonly fullness?: number;
  /** Stems only: the plant in winter. */
  readonly bare?: boolean;
  /** Multiplies every leaf colour. */
  readonly accent?: string;
  readonly bark?: { readonly map: Texture; readonly normalMap: Texture };
}

/** The plant as two meshes, `leaf` and `bark`; the leaf mesh carries what `readMeadowPlant` needs. */
export function buildMeadowPlant(id: string, build: IMeadowPlantBuild = {}): Group {
  const { accent = meadowLeafTint, bare = false, fullness = 1, scale = 1 } = build;
  const shape = growMeadowPlant(id, build.seed ?? 1);
  const count = Math.max(1, Math.round(shape.leaves.length * fullness));
  const larger = 1 / Math.sqrt(count / shape.leaves.length);
  const leaves = shape.leaves
    .slice(0, count)
    .map((leaf) => ({ ...leaf, size: leaf.size * larger }));
  const group = new Group();
  group.name = `meadow-${id}`;
  if (!bare) {
    const leaf = new MeshStandardMaterial({
      color: new Color(accent),
      metalness: 0,
      name: "leaf",
      roughness: 0.8,
      side: DoubleSide,
      vertexColors: true,
    });
    const mesh = new Mesh(leafGeometry(leaves, scale), leaf);
    mesh.name = "leaf";
    // On this node, not the root: the asset cook drops a node that draws nothing, and it may
    // quantize and reorder vertices, so the lists travel as data and not as the mesh's corners.
    mesh.userData.meadowPlant = {
      centre: shape.centre * scale,
      height: shape.height * scale,
      leafSize: shape.leafSize * larger * scale,
      radius: shape.radius * scale,
      stemReach: shape.stemReach,
      ...packLists(leaves, shape.stems, scale),
    };
    group.add(mesh);
  }
  const bark = new MeshStandardMaterial({ metalness: 0, name: "bark", roughness: 0.94 });
  if (build.bark === undefined) bark.color.setRGB(0.075, 0.058, 0.04);
  else {
    for (const map of Object.values(build.bark)) map.wrapS = map.wrapT = RepeatWrapping;
    bark.map = build.bark.map;
    bark.normalMap = build.bark.normalMap;
    bark.color.set(meadowBarkTint);
  }
  const stems = new Mesh(stemGeometry(shape.stems, scale), bark);
  stems.name = "bark";
  group.add(stems);
  return group;
}

/** A plant's leaf and stem lists, in the layout core's `LeafFoliage3D` takes as a prototype. */
export interface IMeadowPrototype {
  readonly leaves: Float32Array;
  readonly traits: Uint32Array;
  readonly stems: Float32Array;
  readonly leafSize: number;
  readonly height: number;
  readonly centre: number;
  readonly radius: number;
  readonly stemReach: readonly [number, number];
}

const packed = (a: number, b: number, c: number, d: number): number =>
  ((snorm(a) & 255) |
    ((snorm(b) & 255) << 8) |
    ((snorm(c) & 255) << 16) |
    ((snorm(d) & 255) << 24)) >>>
  0;

/** The lists as `readMeadowPlant` reads them: places on a 16-bit grid over the plant, then base64. */
interface IPackedLists {
  readonly leafCount: number;
  /** The grid's corner, its span in metres, and the largest leaf size or stem radius. */
  readonly grid: readonly [x: number, y: number, z: number, span: number, reach: number];
  readonly lists: string;
}

const LEAF_WORDS = 5;

function packLists(leaves: readonly ILeaf[], stems: readonly Piece[], scale: number): IPackedLists {
  const places = [
    ...leaves.map(({ at, size }) => [...at, size]),
    ...stems.flatMap((piece) => [piece.slice(0, 4), piece.slice(4, 8)]),
  ].map((place) => place.map((value) => value * scale));
  const low: [number, number, number] = [
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ];
  let [span, reach] = [0, 0];
  for (const place of places)
    for (let k = 0; k < 3; k += 1) low[k] = Math.min(low[k] as number, place[k] as number);
  for (const place of places) {
    for (let k = 0; k < 3; k += 1) span = Math.max(span, (place[k] as number) - (low[k] as number));
    reach = Math.max(reach, place[3] as number);
  }
  const words = new Uint32Array(leaves.length * LEAF_WORDS + stems.length * 4);
  places.forEach((place, at) => {
    const [x, y, z, w] = place.map((value, k) =>
      Math.round(k < 3 ? ((value - (low[k] as number)) / span) * 65535 : (value / reach) * 65535),
    ) as [number, number, number, number];
    const leaf = leaves[at];
    const first =
      leaf === undefined ? leaves.length * LEAF_WORDS + (at - leaves.length) * 2 : at * LEAF_WORDS;
    words[first] = x | (y << 16);
    words[first + 1] = z | (w << 16);
    if (leaf === undefined) return;
    const up = cross(unit(cross(leaf.direction, leaf.normal)), leaf.direction);
    words[first + 2] = packed(...leaf.direction, leaf.hue * 2 - 1);
    words[first + 3] = packed(...up, leaf.seed);
    words[first + 4] = packed(...leaf.openness);
  });
  let binary = "";
  for (const byte of new Uint8Array(words.buffer)) binary += String.fromCharCode(byte);
  return {
    grid: [...low, span, reach],
    leafCount: leaves.length,
    lists: btoa(binary),
  };
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 to words. By hand, because the desktop player has no `atob`. */
function unpackWords(text: string): Uint32Array {
  const bytes = new Uint8Array(Math.floor((text.replace(/=+$/u, "").length * 3) / 4));
  const digits = Uint8Array.from({ length: 128 }, (_, code) =>
    Math.max(0, BASE64.indexOf(String.fromCharCode(code))),
  );
  const digit = (at: number): number => digits[text.charCodeAt(at) & 127] as number;
  for (let at = 0, out = 0; out < bytes.length; at += 4) {
    const bits = (digit(at) << 18) | (digit(at + 1) << 12) | (digit(at + 2) << 6) | digit(at + 3);
    for (let shift = 16; shift >= 0; shift -= 8)
      if (out < bytes.length) bytes[out++] = bits >> shift;
  }
  return new Uint32Array(bytes.buffer);
}

/** Reads the leaf and stem lists back out of a loaded `bakeMeadowPlant` GLB. */
export function readMeadowPlant(model: Object3D): IMeadowPrototype {
  type Facts = Omit<IMeadowPrototype, "leaves" | "traits" | "stems"> & IPackedLists;
  let found: Facts | undefined;
  model.traverse((node) => {
    found ??= node.userData.meadowPlant as Facts | undefined;
  });
  if (typeof found?.lists !== "string")
    throw new Error(
      `readMeadowPlant: "${model.name}" is not a bakeMeadowPlant GLB with leaves; bake one, or fetch a "meadow-" model from the shared library.`,
    );
  const { grid, leafCount, lists, ...facts } = found;
  const [x, y, z, span, reach] = grid;
  const words = unpackWords(lists);
  const leafEnd = leafCount * LEAF_WORDS;
  const place = (into: Float32Array, at: number, first: number): void => {
    const [a, b] = [words[first] as number, words[first + 1] as number];
    into[at] = x + ((a & 65535) / 65535) * span;
    into[at + 1] = y + ((a >>> 16) / 65535) * span;
    into[at + 2] = z + ((b & 65535) / 65535) * span;
    into[at + 3] = ((b >>> 16) / 65535) * reach;
  };
  const leaves = new Float32Array(leafCount * 4);
  const traits = new Uint32Array(leafCount * 3);
  for (let leaf = 0; leaf < leafCount; leaf += 1) {
    const first = leaf * LEAF_WORDS;
    place(leaves, leaf * 4, first);
    traits.set(words.subarray(first + 2, first + LEAF_WORDS), leaf * 3);
  }
  const stems = new Float32Array((words.length - leafEnd) * 2);
  for (let end = 0; end < stems.length / 4; end += 1) place(stems, end * 4, leafEnd + end * 2);
  return { ...facts, leaves, stems, traits };
}
