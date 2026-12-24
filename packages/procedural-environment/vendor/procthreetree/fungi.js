// Six ground fungi, adapted from ProcThreeTree (see ../../LICENSES/ProcThreeTree-MIT.txt):
// https://github.com/SamG-Coder/ProcThreeTree at 2bb8c3a6348533b3d3d4b739ebeff6338530f264,
// `src/nature/forest-floor.js` (fungi), `src/nature/brush.js` (patch, sweep, bead) and the fungi rows
// of `src/nature/catalog.js`. MIT, Copyright (c) 2026 SamG-Coder and contributors.
// Changed: plain arrays into forest-kit's GeoBuilder instead of three vectors and a leaf batch, three
// levels of detail, bounded `count` and `capColor`, and every surface wound outward.
// The bracket forms (oyster, turkey tail) stay out: they need a host trunk.
import { GeoBuilder, lin, mixc, scalec } from "../forest-kit/GeoBuilder.js";
import { clamp, hash01, mulberry32 } from "../forest-kit/random.js";

const { cos, max, min, round, sin, sqrt, PI } = Math;
const TAU = PI * 2;
const TURN = PI * (3 - sqrt(5));
/** Grid density of each level of detail. */
const DENSITY = [0.62, 0.36, 0.2];

/** id: name, latin, form, height (m), flesh, cap, mushrooms in the cluster, cap radius (of height). */
const SPECIES = {
  flyagaric: [
    "Fly agaric mushroom",
    "Amanita muscaria",
    "agaric",
    0.19,
    "#e2d3ae",
    "#c82f1c",
    4,
    0.42,
  ],
  porcini: ["Porcini mushroom", "Boletus edulis", "bolete", 0.18, "#eadbb9", "#865130", 3, 0.45],
  chanterelle: [
    "Golden chanterelle mushroom",
    "Cantharellus cibarius",
    "chanterelle",
    0.12,
    "#e8ad46",
    "#e38b23",
    6,
    0.39,
  ],
  morel: [
    "Common morel mushroom",
    "Morchella esculenta",
    "morel",
    0.153,
    "#e6d4b3",
    "#9a7648",
    5,
    0.19,
  ],
  inkcap: [
    "Shaggy ink cap mushroom",
    "Coprinus comatus",
    "ink",
    0.21,
    "#e9dfc0",
    "#cbc1a7",
    6,
    0.14,
  ],
  puffball: [
    "Common puffball mushroom",
    "Lycoperdon perlatum",
    "puff",
    0.085,
    "#ded6b4",
    "#b6a680",
    8,
    0.36,
  ],
};

/** A closed-in-u grid of `sample(angle, t)` points with smooth normals, welded across the seam. */
function patch(b, rows, cols, sample) {
  const start = b.vertexCount;
  const P = [];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) P.push(sample(((i % cols) / cols) * TAU, j / rows));
  const at = (j, i) => P[j * (cols + 1) + ((i + cols) % cols)][0];
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= cols; i++) {
      const [p, c] = P[j * (cols + 1) + i];
      const l = at(j, i - 1);
      const r = at(j, i + 1);
      const d = at(max(0, j - 1), i);
      const u = at(min(rows, j + 1), i);
      // along the ring, then up the grid
      const e = [r[0] - l[0], r[1] - l[1], r[2] - l[2]];
      const f = [u[0] - d[0], u[1] - d[1], u[2] - d[2]];
      const n = [f[1] * e[2] - f[2] * e[1], f[2] * e[0] - f[0] * e[2], f[0] * e[1] - f[1] * e[0]];
      const s = Math.hypot(...n);
      const k = s > 1e-14 ? 1 / s : 0;
      b.v(...p, n[0] * k, k ? n[1] * k : 1, n[2] * k, ...c, i / cols, j / rows);
      if (j && i) {
        const q = start + j * (cols + 1) + i;
        const below = q - cols - 1;
        b.tri(below - 1, q, below);
        b.tri(below - 1, q - 1, q);
      }
    }
}

/** An upright tube round `path(t)`. */
const sweep = (b, rows, cols, path, radius, paint, lift = () => 0) =>
  patch(b, rows, cols, (a, t) => {
    const c = path(t);
    const r = radius(t);
    return [[c[0] + cos(a) * r, c[1] + lift(t, a), c[2] + sin(a) * r], paint(t, a)];
  });

/** An ellipsoid of half width `w` and half height `h`. */
const bead = (b, rows, cols, c, w, h, paint, shape = () => 1) =>
  patch(b, rows, cols, (a, t) => {
    const z = sin(PI * (t - 0.5));
    const r = w * max(0.004, cos(PI * (t - 0.5))) * shape(z, a);
    return [[c[0] + cos(a) * r, c[1] + h * z, c[2] + sin(a) * r], paint(t, a)];
  });

function mushroom(b, form, i, foot, a, h, r, flesh, cap, seed, grid, ring) {
  const tall = form === "morel" || form === "ink" || form === "puff";
  const shaft = { puff: 0.34, morel: 0.51, ink: 0.51, bolete: 0.57 }[form] ?? 0.76;
  const thick = ({ bolete: 0.169, puff: 0.169, ink: 0.037 }[form] ?? 0.078) * h;
  const path = (t) => {
    const lean = h * (0.09 * t + 0.046 * sin(t * PI));
    return [foot[0] + cos(a) * lean, t * h * shaft, foot[1] + sin(a) * lean];
  };
  const at = path(1);
  sweep(
    b,
    grid(9),
    grid(14),
    path,
    (t) => thick * (1.25 - 0.58 * t + 0.16 * cos(t * 6)),
    (t) => scalec(flesh, 0.78 + 0.26 * t),
  );
  if (tall) {
    const length = form === "puff" ? 0.38 : 0.29;
    const shape = {
      morel: (z, x) => 1 - 0.19 * z + 0.089 * sin(13 * x + z * 5) * cos(z * 13),
      ink: (z, x) => 1 - 0.32 * z + 0.043 * sin(9 * x),
      puff: (z) => 1 + 0.1 * z,
    }[form];
    const ink = lin("#2a2630");
    const skin = form === "puff" ? flesh : cap;
    const cols = ring(form === "morel" ? 64 : 40);
    const rows = grid(form === "morel" ? 44 : 30);
    bead(
      b,
      rows,
      cols,
      [at[0], at[1] + h * length * 0.79, at[2]],
      r,
      h * length,
      (t, x) => {
        const z = 2 * t - 1;
        // Scales on an ink cap and a puffball: uneven spots, one per grid point.
        const scale =
          1 -
          (form === "ink" ? 0.5 : 0.3) *
            hash01(round((x * cols) / TAU), round(t * rows), seed) ** 2;
        if (form === "ink") {
          const crown = mixc(skin, lin("#7d5a3a"), 0.7 * clamp((t - 0.78) * 6));
          return mixc(ink, scalec(crown, scale), clamp(t * 4 - 0.4));
        }
        if (form === "puff") return scalec(skin, (0.6 + 0.4 * t) * scale);
        // The pits of a morel are darker than its ridges.
        const pit = 0.5 + 0.5 * sin(13 * x + z * 5) * cos(z * 13);
        return scalec(skin, (0.6 + 0.4 * t) * (0.6 + 0.6 * pit));
      },
      shape,
    );
    return;
  }
  const funnel = form === "chanterelle";
  const cols = ring(64);
  const gills = (x) => cos((x * cols) / 2);
  const surface = (t, x, under) => {
    const flute = 0.68 * sin(x * 6 + i) + 0.32 * cos(x * 13 - 2 * t);
    const radius = r * (0.003 + 0.997 * t) * (1 + (funnel ? 0.08 : 0.035) * flute);
    const top = funnel
      ? 0.21 * t ** 1.5
      : (form === "bolete" ? 0.38 : 0.31) * sqrt(max(0, 1 - t * t));
    const gill = 0.02 * gills(x) * (1 - t);
    const y =
      (under ? (funnel ? 0.33 * t ** 1.7 - 0.12 : -0.043 * (1 - t)) + gill : top) +
      (0.016 + (funnel ? 0.04 : 0.012) * t) * flute * t;
    return [at[0] + cos(x) * radius, at[1] + h * y, at[2] + sin(x) * radius];
  };
  // The crown runs rim to centre and the gills centre to rim, so both face out of the cap.
  patch(b, grid(19), cols, (x, s) => {
    // Even steps along a dome's arc, or its steep rim is one long band.
    const t = funnel ? 1 - s : cos((s * PI) / 2);
    return [
      surface(t, x, false),
      scalec(mixc(cap, flesh, t ** (funnel ? 23 : 160) * 0.5), 1 - 0.24 * t + 0.05 * sin(x * 6)),
    ];
  });
  patch(b, grid(12), cols, (x, t) => [
    surface(t, x, true),
    scalec(flesh, 0.61 + 0.26 * t + 0.085 * gills(x)),
  ]);
  if (form !== "agaric") return;
  sweep(
    b,
    grid(4),
    grid(14),
    (t) => path(0.62 + 0.17 * t),
    (t) => thick * (2.06 - 1.22 * t),
    () => scalec(flesh, 0.95),
    (t, x) => 0.017 * h * sin(8 * x) * (1 - t),
  );
  const warts = grid(43);
  const size = mulberry32(seed);
  for (let k = 0; k < warts; k++)
    bead(
      b,
      max(2, grid(3)),
      max(4, grid(6)),
      surface(sqrt((k + 0.28) / (warts + 1)) * 0.96, TURN * k, false),
      r * (0.038 + 0.039 * size()) * sqrt(43 / warts),
      h * 0.022,
      () => flesh,
    );
}

function fungi(id, { seed = 1, lod = 0, count, capColor }) {
  const [, , form, height, fleshHex, capHex, stock, width] = SPECIES[id];
  const rand = mulberry32(seed);
  const b = new GeoBuilder();
  const grid = (n) => max(3, round(n * DENSITY[lod]));
  const ring = (n) => 2 * max(2, round((n * DENSITY[lod]) / 2));
  const flesh = lin(fleshHex);
  const cap = lin(capColor ?? capHex);
  const phase = rand() * TAU;
  for (let i = 0; i < (count ?? stock); i++) {
    const a = phase + i * TURN;
    const h = i ? 0.52 + 0.41 * rand() : 1;
    const reach = sqrt(i) * width * 0.99;
    const tone = 1 + (rand() * 2 - 1) * 0.17;
    mushroom(
      b,
      form,
      i,
      [cos(a) * reach, sin(a) * reach],
      a,
      h,
      width * h,
      flesh,
      scalec(cap, tone),
      seed * 31 + i,
      grid,
      ring,
    );
  }
  // Unit height to metres, the tallest on y = 0 at the seed's own size.
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (let i = 1; i < b.pos.length; i += 3) {
    low = min(low, b.pos[i]);
    high = max(high, b.pos[i]);
  }
  const scale = (height * (0.88 + 0.24 * rand())) / (high - low);
  for (let i = 0; i < b.pos.length; i++) b.pos[i] = (b.pos[i] - (i % 3 === 1 ? low : 0)) * scale;
  return b;
}

/** The presets, in forest-kit's row shape. `slot` names the glTF material. */
export const FUNGI = Object.fromEntries(
  Object.entries(SPECIES).map(([id, [name, latin, , , , capColor, count]]) => [
    id,
    {
      name,
      latin,
      kind: "cover",
      part: "bark",
      slot: "fungus",
      stock: { capColor, count },
      generate: (options) => fungi(id, options),
    },
  ]),
);
