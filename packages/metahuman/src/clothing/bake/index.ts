import { Vector3 } from "three";

const unitsPerMetre = 100_000;
const minimumArea = 0.1;
const minimumGap = -0.0001;

/** Solved keys, matching posed reference cuts, and the wearer contact query for each key. */
export interface IClothMotionBake {
  poses: readonly Float32Array[];
  solved: readonly Float32Array[];
  triangles: Uint32Array;
  contact(
    positions: Float32Array,
    triangles: Uint32Array,
    key: number,
  ): { minGap: number; crossings: number };
}

function validateKey(base: Float32Array, length: number): void {
  if (base.length !== length || length === 0 || length % 3 !== 0 || !base.every(Number.isFinite)) {
    throw new Error("Invalid cloth position key");
  }
}

/**
 * Pack one draped key as signed offsets from its posed cut, in 0.01 mm units.
 * @situation store a baked cloth key relative to its posed reference mesh
 * @requires npm i @threenative/metahuman
 * @example const offsets = packDrape(posedPositions, drapedPositions);
 */
export function packDrape(base: Float32Array, drape: Float32Array): Int16Array {
  validateKey(base, drape.length);
  return Int16Array.from(drape, (position, i) => {
    const offset = Math.round((position - (base[i] ?? Number.NaN)) * unitsPerMetre);
    if (!Number.isFinite(offset) || Math.abs(offset) > 32767) {
      throw new Error("Cloth drape offset exceeds the Int16 range");
    }
    return offset;
  });
}

/**
 * Reconstruct a baked cloth key in metres from its posed cut and signed offsets.
 * @situation replay a baked garment key against the same reference cut
 * @requires npm i @threenative/metahuman
 * @example const positions = readDrape(posedPositions, offsets);
 */
export function readDrape(base: Float32Array, offsets: Int16Array): Float32Array {
  validateKey(base, offsets.length);
  return base.map((position, i) => position + (offsets[i] as number) / unitsPerMetre);
}

function sweptFolds(
  poses: readonly Float32Array[],
  drapes: readonly Float32Array[],
  triangles: Uint32Array,
): void {
  const edges = [new Vector3(), new Vector3(), new Vector3(), new Vector3()] as const;
  const pose = [new Vector3(), new Vector3(), new Vector3()] as const;
  const drape = [new Vector3(), new Vector3(), new Vector3()] as const;

  function controls(start: Float32Array, end: Float32Array, i: number, out: typeof pose): void {
    const a = (triangles[i] as number) * 3;
    const b = (triangles[i + 1] as number) * 3;
    const c = (triangles[i + 2] as number) * 3;
    const origin = out[1];
    const [u, v, w, x] = edges;
    origin.fromArray(start, a);
    u.fromArray(start, b).sub(origin);
    v.fromArray(start, c).sub(origin);
    origin.fromArray(end, a);
    w.fromArray(end, b).sub(origin);
    x.fromArray(end, c).sub(origin);
    out[0].crossVectors(u, v);
    out[2].crossVectors(w, x);
    // Cross product of linearly interpolating edges, in quadratic Bernstein form.
    out[1].crossVectors(u, x).add(u.crossVectors(w, v)).multiplyScalar(0.5);
  }

  for (let key = 0; key < poses.length; key++) {
    const prior = (key + poses.length - 1) % poses.length;
    for (let i = 0; i < triangles.length; i += 3) {
      controls(poses[prior] as Float32Array, poses[key] as Float32Array, i, pose);
      controls(drapes[prior] as Float32Array, drapes[key] as Float32Array, i, drape);
      const [a, b, c] = pose;
      const [x, y, z] = drape;
      x.addScaledVector(a, -minimumArea);
      y.addScaledVector(b, -minimumArea);
      z.addScaledVector(c, -minimumArea);
      // Positive binomial divisors can be dropped when testing the quartic's sign.
      if (
        !(a.dot(x) > 0 && c.dot(z) > 0) ||
        a.dot(y) + b.dot(x) < 0 ||
        a.dot(z) + 4 * b.dot(y) + c.dot(x) < 0 ||
        b.dot(z) + c.dot(y) < 0
      ) {
        throw new Error(`Cloth swept fold on keys ${prior} → ${key}, face ${i / 3}`);
      }
    }
  }
}

/**
 * Pack solver samples and certify the decoded loop for swept folds and wearer
 * crossings or excessive penetration at stored keys.
 * @situation validate and pack an offline pullover or pleated skirt motion bake
 * @requires npm i @threenative/metahuman
 * @example const keys = bakeClothMotion({ poses, solved, triangles, contact });
 */
export function bakeClothMotion({
  poses,
  solved,
  triangles,
  contact,
}: IClothMotionBake): Int16Array[] {
  const length = poses[0]?.length ?? 0;
  if (
    !length ||
    poses.length !== solved.length ||
    triangles.length === 0 ||
    triangles.length % 3 !== 0 ||
    triangles.some((index) => index >= length / 3)
  ) {
    throw new Error("Invalid cloth motion topology");
  }
  const keys = poses.map((pose, i) => {
    validateKey(pose, length);
    return packDrape(pose, solved[i] as Float32Array);
  });
  const decoded = keys.map((key, i) => readDrape(poses[i] as Float32Array, key));
  sweptFolds(poses, decoded, triangles);
  for (const [key, positions] of decoded.entries()) {
    const { minGap, crossings } = contact(positions, triangles, key);
    if (!Number.isFinite(minGap) || !Number.isSafeInteger(crossings) || crossings < 0) {
      throw new Error(`Invalid cloth contact audit at key ${key}`);
    }
    if (crossings !== 0) throw new Error(`Cloth crossing at key ${key}`);
    if (minGap < minimumGap) throw new Error(`Cloth gap below -0.1 mm at key ${key}`);
  }
  return keys;
}
