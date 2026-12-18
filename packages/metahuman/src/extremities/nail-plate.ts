import { Box3, type Triangle, Vector3 } from "three";
import { solvePositiveDefinite } from "../dna/identity.js";
import { normals } from "../dna/mesh.js";
import type { Digit } from "./controls.js";
import { toeIndex } from "./digit-frame.js";
import { surfaceTree } from "./surface-tree.js";

export interface IExtremityMesh {
  readonly positions: Float32Array;
  readonly triangles: Uint32Array;
}

export interface INailBed extends IExtremityMesh {
  readonly origin: Vector3;
  readonly dorsal: Vector3;
  readonly forward: Vector3;
}

export interface INailPlateOptions {
  readonly id: Digit;
  readonly halfWidth?: number;
  readonly halfLength?: number;
  readonly thickness?: number;
  /** Additional crown heights in metres. */
  readonly arch?: number;
  readonly bow?: number;
}

const beds: Record<Digit, readonly [number, number, number, number, number, number]> = {
  thumb: [13.7, 29.2, 0.95, 6.6, 4.4, 3.4],
  index: [10.2, 23.8, -0.32, 5.4, 4.9, 3.2],
  middle: [9.8, 23.3, -0.34, 5.5, 6.3, 5.1],
  ring: [9.2, 21.5, 0.32, 5.1, 6.3, 5.9],
  pinky: [11.4, 22.6, -0.94, 4.5, 5.7, 4],
  bigtoe: [12.7, 28.8, -3.12, 9.2, 3.3, 4.4],
  indextoe: [18.7, 30, -0.78, 5.85, 3.2, 2.9],
  middletoe: [16.8, 27.3, -1.04, 5.25, 4.1, 3.6],
  ringtoe: [14.3, 23.1, 0.51, 4.51, 1.9, 0.05],
  littletoe: [11.4, 18.8, 0.42, 3.85, 2.5, 0.41],
};

/**
 * Return anatomical nail bed landmarks in the distal phalanx frame, in millimetres.
 * @requires npm i @threenative/metahuman
 * @situation Locate the cuticle, lateral margins and dorsal crest of a named digit.
 * @example const { start, end, center, radius } = nailBedLandmarks("bigtoe");
 */
export function nailBedLandmarks(digit: Digit) {
  const [start, end, center, radius, rootCrest, tipCrest] = beds[digit];
  return { start, end, center, radius, rootCrest, tipCrest };
}

export function validateMesh(mesh: IExtremityMesh) {
  if (
    mesh.positions.length % 3 ||
    mesh.triangles.length % 3 ||
    !mesh.positions.every(Number.isFinite) ||
    mesh.triangles.some((i) => i >= mesh.positions.length / 3)
  )
    throw new RangeError("Invalid extremity mesh");
}

function trianglePoints(t: Triangle) {
  return [t.a, t.b, t.c] as const;
}

function triangleEdges([a, b, c]: ReturnType<typeof trianglePoints>) {
  return [b.clone().sub(a), c.clone().sub(b), a.clone().sub(c)];
}

function intersects(first: Triangle, second: Triangle) {
  const a = trianglePoints(first);
  const b = trianglePoints(second);
  const ae = triangleEdges(a);
  const be = triangleEdges(b);
  const n = first.getNormal(new Vector3());
  const m = second.getNormal(new Vector3());
  const cross = (x: Vector3, y: Vector3) => new Vector3().crossVectors(x, y);
  const axes = [
    n,
    m,
    ...ae.flatMap((x) => be.map((y) => cross(x, y))),
    ...ae.map((edge) => cross(n, edge)),
    ...be.map((edge) => cross(m, edge)),
  ];
  for (const axis of axes) {
    if (axis.lengthSq() < 1e-28) continue;
    axis.normalize();
    const p = a.map((v) => v.dot(axis));
    const q = b.map((v) => v.dot(axis));
    if (Math.max(...p) < Math.min(...q) - 1e-10 || Math.max(...q) < Math.min(...p) - 1e-10)
      return false;
  }
  return true;
}

/**
 * Check raised-nail triangles against posed skin using BVH pruning and triangle separating axes.
 * @requires npm i @threenative/metahuman
 * @situation Reject overlapping nail geometry before display or export.
 * @example if (nailSkinOverlaps(plate, posedSkin)) throw new Error("Plate intersects skin");
 */
export function nailSkinOverlaps(nail: IExtremityMesh, skin: IExtremityMesh): boolean {
  validateMesh(nail);
  validateMesh(skin);
  const skinTree = surfaceTree(skin.positions, skin.triangles);
  const nailTree = surfaceTree(nail.positions, nail.triangles);
  return nailTree.visit(nailTree.box, (plate) =>
    skinTree.visit(plate.box, (face) => intersects(plate.triangle, face.triangle)),
  );
}

function makeBed(skin: INailBed) {
  const forward = skin.forward.clone().normalize();
  const across = skin.dorsal.clone().cross(forward).normalize();
  const dorsal = forward.clone().cross(across);
  if (
    ![skin.origin, forward, across, dorsal].every((v) => v.toArray().every(Number.isFinite)) ||
    dorsal.lengthSq() < 0.5
  )
    throw new RangeError("Degenerate nail chart");
  const local = new Float32Array(skin.positions.length);
  const work = new Vector3();
  for (let k = 0; k < local.length; k += 3) {
    work.fromArray(skin.positions, k).sub(skin.origin);
    local.set([work.dot(across), work.dot(forward), work.dot(dorsal)], k);
  }
  const tree = surfaceTree(local, skin.triangles);
  const ray = new Box3();
  const point = new Vector3();
  const bary = new Vector3();
  return {
    dorsal,
    point: (u: number, v: number, height: number) =>
      skin.origin
        .clone()
        .addScaledVector(across, u)
        .addScaledVector(forward, v)
        .addScaledVector(dorsal, height),
    height(u: number, v: number) {
      ray.min.set(u - 1e-9, v - 1e-9, tree.box.min.z);
      ray.max.set(u + 1e-9, v + 1e-9, tree.box.max.z);
      let height = Number.NEGATIVE_INFINITY;
      tree.visit(ray, ({ triangle: t }) => {
        point.set(u, v, 0);
        const { a, b, c } = t;
        const bx = b.x - a.x;
        const by = b.y - a.y;
        const cx = c.x - a.x;
        const cy = c.y - a.y;
        const det = bx * cy - by * cx;
        if (Math.abs(det) < 1e-13) return false;
        const x = point.x - a.x;
        const y = point.y - a.y;
        bary.y = (x * cy - y * cx) / det;
        bary.z = (bx * y - by * x) / det;
        bary.x = 1 - bary.y - bary.z;
        if (Math.min(bary.x, bary.y, bary.z) >= -1e-7)
          height = Math.max(height, a.z * bary.x + b.z * bary.y + c.z * bary.z);
        return false;
      });
      return height;
    },
  };
}

function fitLivingFold(bed: ReturnType<typeof makeBed>, width: number, length: number) {
  const matrix = new Float64Array(36);
  const target = new Float64Array(6);
  const basis = (u: number, v: number) => [1, u, v, u * u, u * v, v * v];
  let samples = 0;
  for (const u of [-0.85, -0.425, 0, 0.425, 0.85])
    for (const v of [-0.85, -0.425, 0, 0.425, 0.85]) {
      const z = bed.height(u * width, v * length);
      if (!Number.isFinite(z)) continue;
      const row = basis(u, v);
      row.forEach((a, i) => {
        target[i] = (target[i] as number) + a * z;
        row.forEach((b, j) => {
          matrix[6 * i + j] = (matrix[6 * i + j] as number) + a * b;
        });
      });
      samples++;
    }
  if (samples < 6) throw new RangeError("Nail bed does not cover the fitting chart");
  const coefficients = solvePositiveDefinite(matrix, target);
  return (u: number, v: number) =>
    basis(u, v).reduce((z, term, i) => z + term * (coefficients[i] as number), 0);
}

function profile(angle: number) {
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  const exponent = y < 0 ? 2.45 : 4.6;
  return [
    Math.sign(x) * Math.abs(x) ** (2 / 3.25),
    Math.sign(y) * Math.abs(y) ** (2 / exponent),
  ] as const;
}

// Equal-sized radial rings keep plate triangulation portable and the sidewall closed.
function plateTopology(segments: number, rings: number) {
  const side = segments * rings + 1;
  const triangles: number[] = [];
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    triangles.push(0, j + 1, i + 1, side, side + i + 1, side + j + 1);
    for (let ring = 1; ring < rings; ring++) {
      const a = 1 + segments * (ring - 1);
      const b = a + segments;
      triangles.push(
        a + i,
        a + j,
        b + i,
        a + j,
        b + j,
        b + i,
        side + a + i,
        side + b + i,
        side + a + j,
        side + a + j,
        side + b + i,
        side + b + j,
      );
    }
    const rim = 1 + segments * (rings - 1);
    triangles.push(rim + i, rim + j, side + rim + i, rim + j, side + rim + j, side + rim + i);
  }
  return Uint32Array.from(triangles);
}

/**
 * Build a closed, skin-checked raised plate over a posed finger or toe.
 * @requires npm i @threenative/metahuman
 * @situation Fit raised nails to a sculpted distal bed, including after flexion.
 * @override options: tune plate dimensions, thickness and crown per digit.
 * @example const plate = createNailPlate(posedBed, { id: "bigtoe", halfWidth: 0.0045 });
 */
export function createNailPlate(skin: INailBed, options: INailPlateOptions) {
  validateMesh(skin);
  const landmarks = nailBedLandmarks(options.id);
  const toe = toeIndex(options.id) >= 0;
  const segments = toe ? 56 : 64;
  const rings = 5;
  const width = options.halfWidth ?? landmarks.radius * 0.00085;
  const length = options.halfLength ?? (landmarks.end - landmarks.start) * 0.00043;
  const { thickness = toe ? 0.00038 : 0.00032, arch = 0.00008, bow = 0.00003 } = options;
  if (
    ![width, length, thickness, arch, bow].every(Number.isFinite) ||
    Math.min(width, length, thickness) <= 0
  )
    throw new RangeError("Invalid nail dimensions");
  const bed = makeBed(skin);
  const fittedHeight = fitLivingFold(bed, width, length);
  const uv: (readonly [number, number])[] = [[0, 0]];
  for (let ring = 1; ring <= rings; ring++)
    for (let i = 0; i < segments; i++) {
      const [x, y] = profile((i * 2 * Math.PI) / segments);
      uv.push([(x * ring) / rings, (y * ring) / rings]);
    }
  const positions = new Float32Array(6 * uv.length);
  let maxBedClearance = 0;
  uv.forEach(([u, v], i) => {
    const x = width * u;
    const y = length * v;
    const actual = bed.height(x, y);
    if (!Number.isFinite(actual)) throw new RangeError("Nail extends outside the distal bed");
    const fit = fittedHeight(u, v);
    const lower = Math.max(actual, Math.min(actual + 0.000025, fit)) + 0.000018;
    const crest = fit + thickness + arch * (1 - u * u) + bow * (1 - v * v);
    bed.point(x, y, Math.max(lower + thickness * 0.25, crest)).toArray(positions, 3 * i);
    bed.point(x, y, lower).toArray(positions, 3 * (i + uv.length));
    maxBedClearance = Math.max(maxBedClearance, lower - actual);
  });
  const triangles = plateTopology(segments, rings);
  while (nailSkinOverlaps({ positions, triangles }, skin)) {
    const raise = 0.000009;
    maxBedClearance += raise;
    if (maxBedClearance > 0.0001)
      throw new RangeError("Cannot seat the plate without skin overlap within 0.10 mm");
    const p = new Vector3();
    for (let k = 0; k < positions.length; k += 3)
      p.fromArray(positions, k).addScaledVector(bed.dorsal, raise).toArray(positions, k);
  }
  // The plate chart in [-1, 1]: u across, v from the cuticle (-1) to the free edge (+1).
  const chart = new Float32Array(4 * uv.length);
  uv.forEach(([u, v], i) => {
    chart.set([u, v], 2 * i);
    chart.set([u, v], 2 * (i + uv.length));
  });
  return {
    positions,
    triangles,
    normals: normals(positions, triangles),
    chart,
    halfWidth: width,
    halfLength: length,
    segments,
    maxBedClearance,
  };
}
