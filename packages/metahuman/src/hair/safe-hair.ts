import { N, guides, stride } from "./curves.js";
import { requireResearchOptIn, researchProvenance } from "./export-terms.js";
import { smooth } from "./math.js";
import { scalpOrigin } from "./scalp-field.js";

const follicles = 32768;
const maxRows = 20_000;
const hex = (rgb: number) => `#${rgb.toString(16).padStart(6, "0")}`;

function luminance(rgb: number) {
  const channel = (shift: number) => {
    const value = ((rgb >> shift) & 255) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

function readPigment(view: DataView, offset: number, count: number, stations: number) {
  if (view.byteLength === offset) return;
  const invalid = () => new Error("Invalid PIG1 SAFE-Hair pigment");
  if (
    (stations !== 48 && stations !== 64) ||
    view.byteLength !== offset + 20 + count * 2 ||
    view.getUint32(offset, true) !== 0x31474950 ||
    view.getUint16(offset + 16, true) !== count
  )
    throw invalid();
  const base = view.getUint32(offset + 4, true);
  const root = view.getUint32(offset + 8, true);
  const accent = view.getUint32(offset + 12, true);
  const length = view.getUint8(offset + 18);
  const feather = view.getUint8(offset + 19);
  const light = luminance(base);
  if (
    base > 0xffffff ||
    !root ||
    root > 0xffffff ||
    accent > 0xffffff ||
    length < 4 ||
    length > 65 ||
    feather < 6 ||
    feather > 52 ||
    light < 0.1 ||
    luminance(root) > 0.45 * light ||
    luminance(accent) > 0.92 * light
  )
    throw invalid();
  const rows = new Uint8Array(view.buffer, view.byteOffset + offset + 20, count * 2).slice();
  let roots = 0;
  let seen = 0;
  let dark = 0;
  let total = 0;
  for (let i = 0; i < rows.length; i += 2) {
    const mm = rows[i] as number;
    const weight = rows[i + 1] as number;
    if ((mm && (mm < 4 || mm > 65)) || (weight && !accent)) throw invalid();
    if (mm) roots++;
    total += mm;
    if (weight) seen++;
    if (weight > 1) dark++;
  }
  if (
    roots < 24 ||
    2 * Math.abs(total - length * roots) > roots ||
    (accent && (dark < 12 || dark > 0.4 * seen))
  )
    throw invalid();
  return {
    color: hex(base),
    rootColor: hex(root),
    accent: accent ? hex(accent) : undefined,
    length,
    feather,
    rows,
  };
}

type ScalpRadius = (longitude: number, latitude: number) => number;
type Fit = [sx: number, sy: number, sz: number, tx: number, ty: number, tz: number];

function radiusAt(radius: ScalpRadius, x: number, y: number, z: number) {
  const value = radius(Math.atan2(x, z), Math.atan2(y, Math.hypot(x, z)));
  if (!Number.isFinite(value) || value <= 0 || value > 500)
    throw new Error("Invalid SAFE-Hair scalp radius");
  return value;
}

function register(roots: Float32Array, radius: ScalpRadius): Fit {
  const crown = roots.reduce(
    (highest, value, i) => (i % 3 === 1 ? Math.max(highest, value) : highest),
    Number.NEGATIVE_INFINITY,
  );
  const lower = [0.7, 0.7, 0.7, -10, -80, -20];
  const upper = [1.15, 1.15, 1.15, 10, 10, 50];
  const loss = ([sx, sy, sz, tx, ty, tz]: Fit) => {
    let sum = 0;
    for (let i = 0; i < roots.length; i += 3) {
      const x = (roots[i] as number) * sx + tx;
      const y = (roots[i + 1] as number) * sy + ty;
      const z = (roots[i + 2] as number) * sz + tz;
      sum += Math.hypot(Math.hypot(x, y, z) - radiusAt(radius, x, y, z), 2);
    }
    return sum;
  };
  let fit: Fit = [1, 1, 1, 0, 0, 0];
  let best = loss(fit);
  for (const step of [10, 5, 2, 1, 0.5, 0.25, 0.125]) {
    for (let pass = 0; pass < 30; pass++) {
      const before = best;
      for (const axis of [0, 1, 2, 3, 4, 5] as const) {
        for (const direction of [-1, 1]) {
          const next: Fit = [...fit];
          next[axis] += direction * step * (axis < 3 ? 0.01 : 1);
          if (axis === 1) next[4] -= (next[1] - fit[1]) * crown;
          if (next.some((value, i) => value < (lower[i] as number) || value > (upper[i] as number)))
            continue;
          const score = loss(next);
          if (score < best) {
            best = score;
            fit = next;
          }
        }
      }
      if (best === before) break;
    }
  }
  return fit;
}

/** Local-only transfer reader, with anisotropic scale and translation fitted in millimetres. */
export function fitSafeHair(bytes: Uint8Array, radius: ScalpRadius, flag?: string) {
  requireResearchOptIn(flag);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < 16 || view.getUint32(12, true) !== 0x31464853)
    throw new Error("Invalid SHF1 SAFE-Hair file");
  const count = view.getUint32(0, true);
  const stations = view.getUint32(4, true);
  const rgb = view.getUint32(8, true);
  const pointsOffset = 16 + 4 * count;
  const pigmentStart = pointsOffset + 12 * count * stations;
  if (
    count < guides ||
    count > follicles ||
    stations < 2 ||
    stations > 64 ||
    rgb > 0xffffff ||
    pigmentStart > view.byteLength
  )
    throw new Error("Invalid SHF1 SAFE-Hair dimensions");
  const pigment = readPigment(view, pigmentStart, count, stations);
  const coord = (row: number, station: number, axis: number) =>
    view.getFloat32(pointsOffset + 4 * ((row * stations + station) * 3 + axis), true);
  const ids = new Uint32Array(count);
  const seen = new Uint8Array(follicles);
  for (let row = 0; row < count; row++) {
    const id = view.getUint32(16 + 4 * row, true);
    if (id >= follicles || seen[id]) throw new Error("Invalid SAFE-Hair follicle IDs");
    ids[row] = id;
    seen[id] = 1;
    let moved = false;
    for (let station = 0; station < stations; station++) {
      for (const axis of [0, 1, 2]) {
        const value = coord(row, station, axis);
        if (!(Math.abs(value) <= 5000)) throw new Error("Invalid SAFE-Hair coordinates");
        if (value !== coord(row, 0, axis)) moved = true;
      }
    }
    if (!moved) throw new Error("Empty SAFE-Hair strand");
  }

  const samples = Math.min(2048, count);
  const roots = Float32Array.from({ length: samples * 3 }, (_, i) =>
    coord(Math.floor((Math.floor(i / 3) * count) / samples), 0, i % 3),
  );
  const registration = register(roots, radius);
  const rows = Math.min(count, maxRows);
  const strands = new Float32Array(rows * stride);
  const follicleIds = new Uint32Array(rows);
  const pigmentRows = pigment && new Uint8Array(rows * 2);
  const axes = [0, 1, 2] as const;
  const translation = registration.slice(3);
  for (let row = 0; row < rows; row++) {
    const source = Math.floor((row * count) / rows);
    follicleIds[row] = ids[source] as number;
    if (pigmentRows && pigment)
      pigmentRows.set(pigment.rows.subarray(2 * source, 2 * source + 2), 2 * row);
    const [x, y, z] = axes.map(
      (axis) => coord(source, 0, axis) * registration[axis] + (translation[axis] as number),
    ) as [number, number, number];
    const snap = radiusAt(radius, x, y, z) / Math.hypot(x, y, z) - 1;
    if (!Number.isFinite(snap)) throw new Error("Unable to fit SAFE-Hair root to scalp");
    const correction = [x * snap, y * snap, z * snap];
    for (let j = 0; j < N; j++) {
      const t = (j * (stations - 1)) / (N - 1);
      const a = Math.min(stations - 2, Math.floor(t));
      const w = t - a;
      const fade = 1 - smooth(0, 0.29, j / (N - 1));
      for (const axis of axes) {
        const point = coord(source, a, axis) * (1 - w) + coord(source, a + 1, axis) * w;
        const value =
          scalpOrigin[axis] +
          0.001 *
            (point * registration[axis] +
              (translation[axis] as number) +
              (correction[axis] as number) * fade);
        if (!(Math.abs(value) <= 5)) throw new Error("Invalid fitted SAFE-Hair coordinates");
        strands[row * stride + j * 3 + axis] = value;
      }
    }
  }
  return {
    provenance: researchProvenance,
    color: hex(rgb),
    registration,
    strands,
    follicleIds,
    pigment: pigment && { ...pigment, rows: pigmentRows },
  };
}
