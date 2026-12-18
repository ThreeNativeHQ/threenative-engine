import { BufferAttribute, BufferGeometry, Vector3 } from "three";

// A close-up portrait head generated in code: one welded-per-part skin mesh (face heightfield plus
// two eyelid patches), the eye sockets and the lip chart the portrait modules expect. Millimetres
// inside, metres out. No binary asset.

/** Right eye centre in millimetres; the left eye mirrors x. Matches the periocular wet line. */
export const EYE_MM = { x: 34, y: 1607.5, z: 80.5 } as const;
/** Lip chart centre height in millimetres (the `lipField` default). */
export const LIP_Y_MM = 1536.45;
const EYE_RADIUS = 13.09;
const LID_RADIUS = 14;
const OPENING = 12;
// Chart units per millimetre above and below the mouth line, so the painted lipstick lands on the
// modelled vermilion: the 2048-texel lip mask divided by four is the 512-unit face chart.
const LIP_UP = 2.5;
const LIP_DOWN = 1.9;
const CHART_X = 61.5 / EYE_MM.x;

const bell = (x: number) => Math.exp(-x * x);
const sat = (x: number) => Math.min(1, Math.max(0, x));
function smooth(a: number, b: number, x: number): number {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function smax(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

/** Upper vermilion border above the mouth line, from the Cupid lipstick outline. */
export function lipTopMm(x: number): number {
  const u = Math.abs(x) / (174 / 4 / CHART_X);
  if (u >= 1) return 0;
  const bow = 10 * Math.max(0, 1 - u / 0.235) - 1.2 * bell((u - 0.235) / 0.06);
  const px = 83.5 * Math.max(0, 1 - u * u) ** 0.66 + 1.5 * bell((u - 0.6) / 0.28) - bow;
  return Math.max(0, px / 4 / LIP_UP);
}
/** Lower vermilion border below the mouth line (negative). */
export function lipBottomMm(x: number): number {
  const u = Math.abs(x) / (174 / 4 / CHART_X);
  if (u >= 1) return 0;
  return -(77 * Math.max(0, 1 - u ** 2.55) ** 0.59) / 4 / LIP_DOWN;
}

/** Eyelid opening in eye-local millimetres; `o` runs medial (-12) to lateral (+12). */
function canthus(o: number) {
  return -0.2 + (0.6 * o) / OPENING;
}
function upperLid(o: number, blink: number): number {
  const t = 1 - (o / OPENING) ** 2;
  const open = canthus(o) + 5.2 * Math.max(0, t) ** 0.7 * (1 - (0.12 * o) / OPENING);
  // Shut, the upper margin lands exactly on the lower one, so the two strips share one seam.
  return open + (lowerLid(o) - open) * sat(blink);
}
function lowerLid(o: number): number {
  return canthus(o) - 3.6 * Math.max(0, 1 - (o / OPENING) ** 2) ** 0.85;
}

function faceMm(x: number, y: number): number {
  const ax = Math.abs(x);
  const b = y > 1620 ? 140 : 190;
  // A superellipse across keeps the forehead broad enough to carry the lateral brow tails.
  const across = Math.max(0, 1 - (ax / 86) ** 2.6) ** (1 / 2.6);
  let z = 100 * across * Math.sqrt(Math.max(0, 1 - ((y - 1620) / b) ** 2));
  z += 20 * bell(x / 28) * bell((y - 1540) / 40);
  z += 12 * bell(x / 18) * bell((y - 1492) / 14);
  z += 4 * bell((ax - 34) / 28) * bell((y - 1630) / 9);
  z += 7 * bell((ax - 48) / 20) * bell((y - 1580) / 22);
  z -= 10 * bell((ax - EYE_MM.x) / 16) * bell((y - 1609) / 12);
  // Nose: bridge to tip, then the columella and the alae.
  const along = sat((1618 - y) / 55);
  const ridge = (8 + 16 * along ** 1.3) * (y < 1566 ? smooth(1540, 1566, y) : 1);
  z += ridge * bell(x / (6 + 10 * along)) * smooth(1640, 1618, y);
  z += 6 * bell((ax - 15) / 6) * bell((y - 1562) / 6);
  z -= 1.2 * bell(x / 3) * bell((y - 1552) / 5);
  // Lips: two rolls around the mouth line, receding at the corners.
  const top = lipTopMm(x);
  const bottom = lipBottomMm(x);
  const rise = y - LIP_Y_MM;
  if (top > 0 && rise < top && rise > bottom) {
    const t = rise >= 0 ? rise / top : rise / bottom;
    const roll = rise >= 0 ? 6.5 : 7.5;
    const u = Math.abs(x) / (174 / 4 / CHART_X);
    z += roll * Math.sin(Math.PI * (0.15 + 0.85 * t)) * Math.sqrt(Math.max(0, 1 - u * u));
  }
  z -= 1.4 * bell(rise / 0.5) * smooth(26, 18, ax);
  return z;
}

/** Skin height: the face blended into the eyelid sphere, with a crease that flattens as it closes. */
function skinMm(x: number, y: number, blink: number): number {
  const dx = Math.abs(x) - EYE_MM.x;
  const dy = y - EYE_MM.y;
  const d2 = dx * dx + dy * dy;
  let lid = -1000;
  if (d2 < LID_RADIUS * LID_RADIUS) {
    lid = EYE_MM.z + Math.sqrt(LID_RADIUS * LID_RADIUS - d2);
    const o = Math.max(-OPENING, Math.min(OPENING, dx));
    const crease = 0.5 * (1 - sat(blink)) * smooth(OPENING, 9, Math.abs(dx));
    lid -= crease * bell((dy - upperLid(o, 0) - 6.5) / 1.2);
  }
  return smax(faceMm(x, y), lid, 1.5);
}

/** Orbicularis pull: the brow and upper face drop slightly as the lid closes. */
function browDropMm(x: number, y: number, blink: number): number {
  return -0.9 * sat(blink) * bell((Math.abs(x) - 36) / 18) * bell((y - 1628) / 10);
}

const CHART_ROWS: readonly (readonly [number, number])[] = [
  [1740, 0],
  [1700, 60],
  [1612.7, 187],
  [1607.5, 193],
  [1603.9, 198],
  [1550, 300 - (1550 - LIP_Y_MM) * LIP_UP],
  [LIP_Y_MM, 300],
  [LIP_Y_MM - 16, 300 + 16 * LIP_DOWN],
  [1490, 362],
  [1460, 400],
];
/** Face-chart UV (the painters' 512-unit symmetric chart), from rest millimetres. */
function chartUv(x: number, y: number): [number, number] {
  let row = 0;
  for (let i = 1; i < CHART_ROWS.length; i++) {
    const [y0, r0] = CHART_ROWS[i - 1] as readonly [number, number];
    const [y1, r1] = CHART_ROWS[i] as readonly [number, number];
    if (y <= y0 && (y >= y1 || i === CHART_ROWS.length - 1)) {
      row = r0 + ((y - y0) / (y1 - y0)) * (r1 - r0);
      break;
    }
  }
  return [0.5 + (x * CHART_X) / 512, row / 512];
}

const GRID = 0.6;
const X_RANGE = 78;
const Y_MIN = 1470;
const Y_MAX = 1730;
const ACROSS = 48;
const OUTWARD = 16;
const PATCH_X = 21;
const PATCH_UP = 15;
const PATCH_DOWN = 13;

interface ILidVertex {
  readonly side: -1 | 1;
  readonly upper: boolean;
  readonly j: number;
  readonly k: number;
}

/** One eye's opening in world metres: 33 upper and lower margin points ordered by world x. */
export interface IEyeOpening {
  readonly upper: Vector3[];
  readonly lower: Vector3[];
  readonly centre: Vector3;
}

/** The generated portrait: rest mesh, its pose function and the landmarks the modules bind to. */
export interface IPortraitFace {
  readonly geometry: BufferGeometry;
  readonly rest: Float32Array;
  readonly triangles: Uint32Array;
  /** Writes the posed positions for a blink into the geometry and returns them. */
  pose(blink: number): Float32Array;
  opening(side: -1 | 1, blink: number): IEyeOpening;
  lashRoots(side: -1 | 1, upper: boolean, blink: number): Vector3[];
  readonly browCentres: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
  ];
  readonly lipCentre: readonly [number, number, number];
}

function lidPoint(v: ILidVertex, blink: number): [number, number, number] {
  const t = v.j / ACROSS;
  const lx = -OPENING + 2 * OPENING * t;
  const o = lx * v.side;
  const ex = EYE_MM.x * v.side;
  const marginY = v.upper ? upperLid(o, blink) : lowerLid(o);
  const phi = Math.PI * (1 - t);
  const outer = [
    ex + PATCH_X * Math.cos(phi),
    EYE_MM.y + 0.5 + (v.upper ? PATCH_UP : -PATCH_DOWN) * Math.sin(phi),
  ] as const;
  const inner = [ex + lx, EYE_MM.y + marginY] as const;
  if (v.k === 0) {
    // Open, the margin tucks onto the globe so no gap shows between lid and eye. Shutting, both
    // margins rise to the lid surface and press together, so no globe shows between them.
    const d2 = lx * lx + marginY * marginY;
    const globe = EYE_MM.z + Math.sqrt(Math.max(0, (EYE_RADIUS + 0.05) ** 2 - d2));
    const pressed = smooth(0.7, 1, blink);
    const z = globe + (skinMm(inner[0], inner[1], blink) + 0.02 - globe) * pressed;
    return [inner[0], inner[1], z];
  }
  const s = 0.03 + 0.97 * ((v.k - 1) / (OUTWARD - 1)) ** 2;
  // Shutting, the upper strip's rows leave the margin straight up before they sweep sideways to
  // the outer ring: the shut margin dips below the canthus, and straight rows would fold there.
  const ease = v.upper ? smooth(0.5, 1, blink) : 0;
  const x = inner[0] + (outer[0] - inner[0]) * s * (s * ease + 1 - ease);
  const y = inner[1] + (outer[1] - inner[1]) * s;
  return [x, y + browDropMm(x, y, blink), skinMm(x, y, blink) + 0.02];
}

/**
 * Build the portrait skin. Face triangles fully inside either eyelid patch are dropped, so the
 * patches own the openings; the patches sit 0.02 mm proud of the face where the two overlap.
 */
export function buildPortraitFace(): IPortraitFace {
  const columns = Math.round((2 * X_RANGE) / GRID) + 1;
  const rows = Math.round((Y_MAX - Y_MIN) / GRID) + 1;
  const faceCount = columns * rows;
  const lids: ILidVertex[] = [];
  for (const side of [-1, 1] as const)
    for (const upper of [true, false])
      for (let j = 0; j <= ACROSS; j++)
        for (let k = 0; k <= OUTWARD; k++) lids.push({ side, upper, j, k });
  const count = faceCount + lids.length;
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const faceRest = new Float32Array(faceCount * 2);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const i = r * columns + c;
      const x = -X_RANGE + c * GRID;
      const y = Y_MIN + r * GRID;
      faceRest[i * 2] = x;
      faceRest[i * 2 + 1] = y;
      uv.set(chartUv(x, y), i * 2);
    }
  const inPatch = (x: number, y: number) => {
    const dx = Math.abs(x) - EYE_MM.x;
    const dy = y - EYE_MM.y - 0.5;
    return (dx / (PATCH_X - 2)) ** 2 + (dy / ((dy > 0 ? PATCH_UP : PATCH_DOWN) - 1.5)) ** 2 < 1;
  };
  const index: number[] = [];
  for (let r = 1; r < rows; r++)
    for (let c = 1; c < columns; c++) {
      const a = (r - 1) * columns + c - 1;
      const b = a + 1;
      const d = r * columns + c - 1;
      const e = d + 1;
      for (const tri of [
        [a, b, e],
        [a, e, d],
      ] as const) {
        const hidden = tri.every((id) =>
          inPatch(faceRest[id * 2] as number, faceRest[id * 2 + 1] as number),
        );
        if (!hidden) index.push(...tri);
      }
    }
  const stride = OUTWARD + 1;
  for (let strip = 0; strip < 4; strip++) {
    const base = faceCount + strip * (ACROSS + 1) * stride;
    const upper = strip % 2 === 0;
    // The strips meet on the canthus columns: the lower strip reuses the upper strip's vertices
    // there, so normals and per-vertex occlusion come from one fan and the seam shades smoothly.
    const vertex = (j: number, k: number) =>
      (upper || (j > 0 && j < ACROSS) ? base : base - (ACROSS + 1) * stride) + j * stride + k;
    for (let j = 1; j <= ACROSS; j++)
      for (let k = 1; k <= OUTWARD; k++) {
        const quad = [vertex(j - 1, k - 1), vertex(j, k - 1), vertex(j, k), vertex(j - 1, k)];
        const [q0, q1, q2, q3] = quad as [number, number, number, number];
        if (upper) index.push(q0, q1, q2, q0, q2, q3);
        else index.push(q0, q2, q1, q0, q3, q2);
      }
  }
  for (const [n, v] of lids.entries()) {
    const [x, y] = lidPoint(v, 0);
    uv.set(chartUv(x, y), (faceCount + n) * 2);
  }
  const geometry = new BufferGeometry();
  const attribute = new BufferAttribute(position, 3);
  geometry.setAttribute("position", attribute);
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  const triangles = Uint32Array.from(index);
  geometry.setIndex(new BufferAttribute(triangles, 1));

  // Shut, the upper and lower margins coincide on separate vertices: average their normals there
  // so the closed lid line carries no shading step. Near a canthus the shut upper strip folds a
  // sliver under the lower strip; where the two normals oppose, both take the lower one.
  function weldStripNormals(offset: number) {
    const n = geometry.getAttribute("normal");
    for (let side = 0; side < 2; side++)
      for (let j = 1; j < ACROSS; j++) {
        const a = offset + (side * 2 * (ACROSS + 1) + j) * stride;
        const b = a + (ACROSS + 1) * stride;
        const apart =
          Math.abs(attribute.getX(a) - attribute.getX(b)) +
          Math.abs(attribute.getY(a) - attribute.getY(b)) +
          Math.abs(attribute.getZ(a) - attribute.getZ(b));
        if (apart > 1e-9) continue;
        const facing =
          n.getX(a) * n.getX(b) + n.getY(a) * n.getY(b) + n.getZ(a) * n.getZ(b) > 0 ? 1 : 0;
        const x = n.getX(a) * facing + n.getX(b);
        const y = n.getY(a) * facing + n.getY(b);
        const z = n.getZ(a) * facing + n.getZ(b);
        const length = Math.hypot(x, y, z);
        n.setXYZ(a, x / length, y / length, z / length);
        n.setXYZ(b, x / length, y / length, z / length);
      }
  }
  function pose(blink: number): Float32Array {
    for (let i = 0; i < faceCount; i++) {
      const x = faceRest[i * 2] as number;
      const y = faceRest[i * 2 + 1] as number;
      position[i * 3] = x / 1000;
      position[i * 3 + 1] = (y + browDropMm(x, y, blink)) / 1000;
      position[i * 3 + 2] = skinMm(x, y, 0) / 1000;
    }
    for (const [n, v] of lids.entries()) {
      const [x, y, z] = lidPoint(v, blink);
      position.set([x / 1000, y / 1000, z / 1000], (faceCount + n) * 3);
    }
    attribute.needsUpdate = true;
    geometry.computeVertexNormals();
    weldStripNormals(faceCount);
    geometry.computeBoundingSphere();
    return position;
  }
  const rest = pose(0).slice();

  const globe = (lx: number, ly: number, lift: number) =>
    (EYE_MM.z + Math.sqrt(Math.max(0, (EYE_RADIUS + lift) ** 2 - lx * lx - ly * ly))) / 1000;
  function opening(side: -1 | 1, blink: number): IEyeOpening {
    const ex = EYE_MM.x * side;
    const upper: Vector3[] = [];
    const lower: Vector3[] = [];
    for (let i = 0; i <= 32; i++) {
      const lx = -OPENING + (2 * OPENING * i) / 32;
      const top = upperLid(lx * side, blink);
      const bottom = lowerLid(lx * side);
      upper.push(new Vector3((ex + lx) / 1000, (EYE_MM.y + top) / 1000, globe(lx, top, 0.02)));
      lower.push(
        new Vector3((ex + lx) / 1000, (EYE_MM.y + bottom) / 1000, globe(lx, bottom, 0.02)),
      );
    }
    return { upper, lower, centre: new Vector3(ex / 1000, EYE_MM.y / 1000, EYE_MM.z / 1000) };
  }
  function lashRoots(side: -1 | 1, upper: boolean, blink: number): Vector3[] {
    const count = upper ? 96 : 44;
    const [from, to] = upper ? [-10.5, 11.5] : [-7.5, 11];
    const roots: Vector3[] = [];
    for (let i = 0; i < count; i++) {
      const o = from + ((to - from) * i) / (count - 1);
      const lx = o * side;
      const y = upper ? upperLid(o, blink) + 0.25 : lowerLid(o) - 0.2;
      const x = EYE_MM.x * side + lx;
      roots.push(
        new Vector3(x / 1000, (EYE_MM.y + y) / 1000, (skinMm(x, EYE_MM.y + y, blink) - 0.1) / 1000),
      );
    }
    // Ordered by world x, so the lash fan opens outwards on both eyes.
    return side < 0 ? roots.reverse() : roots;
  }
  const browY = 1629;
  const lipTop = lipTopMm(0);
  return {
    geometry,
    rest,
    triangles,
    pose,
    opening,
    lashRoots,
    browCentres: [
      [-0.034, browY / 1000, skinMm(-34, browY, 0) / 1000],
      [0.034, browY / 1000, skinMm(34, browY, 0) / 1000],
    ],
    lipCentre: [0, LIP_Y_MM / 1000, (faceMm(0, LIP_Y_MM + 0.4 * lipTop) - 9) / 1000],
  };
}
