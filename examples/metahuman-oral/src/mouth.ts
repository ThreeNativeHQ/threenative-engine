import { BufferAttribute, BufferGeometry, Matrix4, SphereGeometry, Vector3 } from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

// The soft tissue around the generated dentition, built in code in the same head-local metres
// (bite plane at y = 1.536). A lip shell with an elliptical aperture and a rolled inner wall, a
// tongue dome on the floor of the mouth, and a dark oral cavity behind both. No binary asset.

/** Stomion (where the lips meet) at rest. */
export const STOMION = new Vector3(0, 1.5365, 0.131);
/** Mouth corner half width in metres. */
export const MOUTH_HALF_WIDTH = 0.024;
/** Temporomandibular hinge the lower jaw rotates around. */
export const JAW_HINGE = new Vector3(0, 1.57, 0.005);
/** Jaw rotation at `jawOpen = 1`, in radians (about 47 mm incisal opening). */
export const JAW_MAX_ANGLE = 0.42;

const ANGLES = 256;
const SKIN_RINGS = 48;
const WALL_RINGS = 10;
// Skin rings that span the vermilion, so its border runs along one ring line at every angle.
const LIP_RINGS = 12;
// Wall rings behind the wet line, shaded as oral lining.
const LINING_RINGS = 9;
const RIM_HALF_HEIGHT = 0.0004;
const REACH_X = 0.05;
const REACH_Y = 0.045;
// Ring parameter at the vermilion border: about 8 mm of red lip above and below the stomion.
const VERMILION = 0.18;
const WALL_DEPTH = 0.0095;
const WALL_CURL = 0.004;

const sat = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Rigid lower-jaw motion for an opening amount in `0..1`. */
export function jawMotion(jawOpen: number): Matrix4 {
  if (!Number.isFinite(jawOpen) || jawOpen < 0 || jawOpen > 1)
    throw new Error(`Invalid jawOpen ${jawOpen}`);
  const { x, y, z } = JAW_HINGE;
  return new Matrix4()
    .makeTranslation(x, y, z)
    .multiply(new Matrix4().makeRotationX(JAW_MAX_ANGLE * jawOpen))
    .multiply(new Matrix4().makeTranslation(-x, -y, -z));
}

/** Vermilion height in ring units at one angle: full at the centre, a sliver at the corners. */
function vermilion(sn: number): number {
  return VERMILION * (0.15 + 0.85 * Math.abs(sn) ** 0.6);
}

/** Rest skin depth: a rounded muzzle with rolled lips, a mentolabial dip and the chin. */
function skinZ(x: number, y: number, s: number, sn: number): number {
  const dy = y - STOMION.y;
  let z = STOMION.z - (x * x) / 0.15 - (dy * dy) / 0.24;
  const across = Math.sqrt(sat(1 - (x / (MOUTH_HALF_WIDTH + 0.002)) ** 2));
  const red = vermilion(sn);
  const roll = 0.004 * Math.sin(Math.PI * sat((s + 0.04) / (red + 0.08)));
  z += (roll - 0.0035 * Math.exp(-((s / 0.035) ** 2))) * across;
  // Below the mouth line only, blended in so the corners carry no crease.
  const lower = smooth(0, 0.3, -sn);
  z -= 0.003 * Math.exp(-(((s - 0.33) / 0.09) ** 2)) * across * lower;
  z += 0.005 * Math.exp(-(((s - 0.78) / 0.22) ** 2)) * lower;
  return z;
}

/** Lower-jaw skinning weight: the lower lip and chin follow fully, the corners and cheeks stay. */
function jawWeight(x: number, s: number, sn: number): number {
  const reach = MOUTH_HALF_WIDTH * (1 + 1.5 * s);
  return smooth(0, 0.3, -sn) * sat(1 - (x / reach) ** 2) ** 0.6;
}

/** One lip-shell vertex: rest position and how it follows parting and the jaw. */
interface IShellVertex {
  readonly rest: Vector3;
  readonly upper: boolean;
  /** Share of the rim parting this vertex takes. */
  readonly part: number;
  /** Lower-jaw skinning weight. */
  readonly jaw: number;
}

export interface ILipPose {
  /** Lower jaw opening in `0..1`. */
  readonly jawOpen: number;
  /** Upper and lower rim parting at the centre, in metres, with the jaw closed. */
  readonly partUpper: number;
  readonly partLower: number;
}

/**
 * The lip shell. Group 0 is the vermilion and the wet inner rim, group 1 the surrounding skin,
 * group 2 the oral lining behind the wet line.
 * `pose` writes the posed positions and returns the lip aperture the oral light gate reads.
 */
export function buildLips() {
  const vertices: IShellVertex[] = [];
  const rings = SKIN_RINGS + WALL_RINGS;
  for (let i = 0; i < ANGLES; i++) {
    const theta = (2 * Math.PI * i) / ANGLES;
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    const upper = sn >= 0;
    const rimX = c * MOUTH_HALF_WIDTH;
    const rimY = STOMION.y + sn * RIM_HALF_HEIGHT;
    const centre = Math.sqrt(sat(1 - (rimX / MOUTH_HALF_WIDTH) ** 2));
    const jaw = jawWeight(rimX, 0, sn);
    // Inner wall first (deepest ring at k = 0), then the rim, then the skin outwards.
    for (let k = 0; k < rings; k++) {
      if (k < WALL_RINGS) {
        const t = 1 - k / WALL_RINGS;
        const rimZ = skinZ(rimX, rimY, 0, sn);
        const curl = (upper ? 1 : -1) * WALL_CURL * t * t * centre;
        vertices.push({
          rest: new Vector3(rimX, rimY + curl, rimZ - WALL_DEPTH * t),
          upper,
          part: centre,
          jaw,
        });
        continue;
      }
      const ring = k - WALL_RINGS;
      const red = vermilion(sn);
      const s =
        ring <= LIP_RINGS
          ? (red * ring) / LIP_RINGS
          : red + (1 - red) * ((ring - LIP_RINGS) / (SKIN_RINGS - 1 - LIP_RINGS)) ** 1.6;
      const x = c * (MOUTH_HALF_WIDTH + s * REACH_X);
      const y = STOMION.y + sn * (RIM_HALF_HEIGHT + s * REACH_Y);
      vertices.push({
        rest: new Vector3(x, y, skinZ(x, y, s, sn)),
        upper,
        part: centre * (1 - smooth(0, 0.55, s)),
        jaw: jawWeight(x, s, sn),
      });
    }
  }
  const lip: number[] = [];
  const skin: number[] = [];
  const lining: number[] = [];
  for (let i = 0; i < ANGLES; i++) {
    const j = (i + 1) % ANGLES;
    for (let k = 1; k < rings; k++) {
      const a = i * rings + k - 1;
      const b = j * rings + k - 1;
      const target = k <= LINING_RINGS ? lining : k <= WALL_RINGS + LIP_RINGS ? lip : skin;
      target.push(a, b + 1, b, a, a + 1, b + 1);
    }
  }
  const position = new Float32Array(vertices.length * 3);
  const geometry = new BufferGeometry();
  const attribute = new BufferAttribute(position, 3);
  geometry.setAttribute("position", attribute);
  geometry.setIndex([...lip, ...skin, ...lining]);
  geometry.addGroup(0, lip.length, 0);
  geometry.addGroup(lip.length, skin.length, 1);
  geometry.addGroup(lip.length + skin.length, lining.length, 2);

  const moved = new Vector3();
  function pose({ jawOpen, partUpper, partLower }: ILipPose) {
    const motion = jawMotion(jawOpen);
    vertices.forEach((v, n) => {
      const lift = v.upper ? partUpper * v.part : -partLower * v.part;
      moved.copy(v.rest).setY(v.rest.y + lift);
      const fixed = moved.clone();
      moved.applyMatrix4(motion).lerp(fixed, 1 - v.jaw);
      moved.toArray(position, n * 3);
    });
    attribute.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    // Rim heights at the centre column: the top and bottom of the aperture.
    const top = position[(ANGLES / 4) * rings * 3 + WALL_RINGS * 3 + 1] as number;
    const bottom = position[((3 * ANGLES) / 4) * rings * 3 + WALL_RINGS * 3 + 1] as number;
    return {
      centre: new Vector3(0, (top + bottom) / 2, STOMION.z - 0.002),
      halfHeight: (top - bottom) / 2,
    };
  }
  return { geometry, pose, position };
}

/**
 * Tongue dome resting on the floor of the mouth, in rest lower-jaw space, with the `toothUV`
 * band `fitTongue` reads: the body blends fully (v = 0.40), the root stays put (v = 0.29).
 */
export function buildTongue() {
  // Welded, so the seam and the pole stay closed under the diffusion passes.
  const dome = new SphereGeometry(1, 56, 20, 0, 2 * Math.PI, 0, Math.PI / 2);
  dome.deleteAttribute("uv");
  dome.deleteAttribute("normal");
  const geometry = mergeVertices(dome, 1e-6);
  const position = geometry.getAttribute("position");
  const count = position.count;
  const toothUV = new Float32Array(count * 2);
  // Atlas coordinates in the soft-tissue band, so the dorsum picks up its papillae grain.
  const uv = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = position.getX(i);
    const up = position.getY(i);
    const along = position.getZ(i);
    // Flattened dorsum, a shallow median groove, and a narrower tip.
    const tip = smooth(0.2, 1, along);
    const width = 0.028 * (1 - 0.35 * tip);
    const groove = 0.0012 * Math.exp(-((x / 0.18) ** 2)) * up;
    const z = 0.074 + 0.033 * along;
    position.setXYZ(i, x * width, 1.5185 + up * 0.0115 * (1 - 0.3 * tip) - groove, z);
    toothUV[i * 2] = 0.5 + 0.5 * x;
    uv[i * 2] = 0.1 + 0.4 * (x + 1);
    uv[i * 2 + 1] = 0.6 + 0.3 * (along + 1) * 0.5;
    toothUV[i * 2 + 1] = z < 0.062 ? 0.29 : 0.4;
  }
  geometry.computeVertexNormals();
  const index = geometry.getIndex();
  if (!index) throw new Error("Tongue dome must be indexed");
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  return {
    geometry,
    rest: (position.array as Float32Array).slice(),
    topology: { indices: Uint32Array.from(index.array), toothUV },
  };
}

/** Inward-facing cavity behind the lips and teeth, seen only through the aperture. */
export function buildCavity() {
  const geometry = new SphereGeometry(1, 48, 32);
  geometry.deleteAttribute("uv");
  geometry.scale(0.044, 0.042, 0.05);
  geometry.translate(0, 1.53, 0.07);
  return geometry;
}

/**
 * Teeth through lips: posed points that sit in front of the lip shell. A -z ray from such a
 * point hits the shell, so the shell's nearest depth is rasterized on a 0.25 mm grid and every
 * point is compared with it.
 */
export function countThroughLips(shell: BufferGeometry, points: readonly Float32Array[]) {
  const cell = 0.00025;
  const x0 = -0.08;
  const y0 = 1.48;
  const columns = 640;
  const rows = 480;
  const depth = new Float32Array(columns * rows).fill(Number.POSITIVE_INFINITY);
  const p = shell.getAttribute("position");
  const index = shell.getIndex();
  if (!index) throw new Error("Lip shell must be indexed");
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let t = 0; t < index.count; t += 3) {
    a.fromBufferAttribute(p, index.getX(t));
    b.fromBufferAttribute(p, index.getX(t + 1));
    c.fromBufferAttribute(p, index.getX(t + 2));
    const area = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
    if (Math.abs(area) < 1e-14) continue;
    const minX = Math.max(0, Math.floor((Math.min(a.x, b.x, c.x) - x0) / cell));
    const maxX = Math.min(columns - 1, Math.ceil((Math.max(a.x, b.x, c.x) - x0) / cell));
    const minY = Math.max(0, Math.floor((Math.min(a.y, b.y, c.y) - y0) / cell));
    const maxY = Math.min(rows - 1, Math.ceil((Math.max(a.y, b.y, c.y) - y0) / cell));
    for (let r = minY; r <= maxY; r++)
      for (let q = minX; q <= maxX; q++) {
        const x = x0 + (q + 0.5) * cell;
        const y = y0 + (r + 0.5) * cell;
        const u = ((b.x - x) * (c.y - y) - (c.x - x) * (b.y - y)) / area;
        const v = ((c.x - x) * (a.y - y) - (a.x - x) * (c.y - y)) / area;
        const w = 1 - u - v;
        if (u < 0 || v < 0 || w < 0) continue;
        const z = u * a.z + v * b.z + w * c.z;
        const at = r * columns + q;
        if (z < (depth[at] as number)) depth[at] = z;
      }
  }
  let through = 0;
  for (const set of points)
    for (let i = 0; i < set.length; i += 3) {
      const q = Math.floor(((set[i] as number) - x0) / cell);
      const r = Math.floor(((set[i + 1] as number) - y0) / cell);
      if (q < 0 || r < 0 || q >= columns || r >= rows) continue;
      if ((set[i + 2] as number) > (depth[r * columns + q] as number) + 0.0001) through++;
    }
  return through;
}
