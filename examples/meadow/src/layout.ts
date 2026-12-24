import { terrain } from "./terrain.js";

export const PLANTS = [
  "broadleaf-shrub",
  "round-thicket",
  "low-bramble",
  "field-oak",
  "tall-ash",
] as const;
const SHRUB = 0;
const THICKET = 1;
const BRAMBLE = 2;
const OAK = 3;
const ASH = 4;
const TURN = 6.283;

function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface IPlacement {
  readonly plant: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scale: number;
  readonly tint: number;
  readonly yaw: number;
}

/** Broad leaves close on the left, a round bush mid right, loose scrub, and a ring of woodland. */
export function layout(): IPlacement[] {
  const random = seeded(41);
  const list: IPlacement[] = [];
  const put = (plant: number, x: number, z: number, scale: number, tint = random()): void => {
    list.push({ plant, x, y: terrain(x, z), z, scale, tint, yaw: random() * TURN });
  };
  put(SHRUB, -1.75, -1.6, 1.05, 0.1);
  put(SHRUB, -3.2, -3.6, 1.15, 0.15);
  put(SHRUB, -1.9, 0.6, 1.05, 0.1);
  put(BRAMBLE, -2.3, -5.6, 1.1, 0.3);
  put(THICKET, 3.15, -7.6, 1, 0.35);
  put(BRAMBLE, 5, -9.2, 1, 0.4);
  put(THICKET, 8.6, -13, 1.1, 0.3);
  put(THICKET, -9.5, -14, 1.25, 0.2);
  const taken = (x: number, z: number): boolean =>
    list.some((b) => Math.hypot(b.x - x, b.z - z) < (b.plant >= OAK ? 3.4 : 2.2)) ||
    Math.hypot(x, z) < 7 ||
    (Math.abs(x + z * 0.05) < 7 - z * 0.12 && z < 0 && z > -46);
  // Loose scrub, then a few lone trees.
  for (let at = 0; at < 150; at += 1) {
    const angle = random() * TURN;
    const radius = 9 + 88 * Math.sqrt(random());
    const [x, z] = [Math.cos(angle) * radius, Math.sin(angle) * radius];
    if (taken(x, z)) continue;
    put(random() < 0.5 ? THICKET : random() < 0.6 ? BRAMBLE : SHRUB, x, z, 0.7 + 0.75 * random());
  }
  for (let at = 0; at < 16; at += 1) {
    const angle = random() * TURN;
    const radius = 38 + 38 * random();
    const [x, z] = [Math.cos(angle) * radius, Math.sin(angle) * radius];
    if (!taken(x, z)) put(random() < 0.6 ? OAK : ASH, x, z, 0.75 + 0.4 * random());
  }
  // The wood's edge bends in and out; its trees stand behind a skirt of thicket.
  const edge = (angle: number): number => Math.sin(angle * 5 + 0.6) * 13 + Math.sin(angle * 11) * 7;
  for (let at = 0; at < 330; at += 1) {
    const angle = (at / 330) * TURN + random() * 0.05;
    const radius = 104 + edge(angle) + random() * random() * 62;
    const kind = random() < 0.62 ? OAK : ASH;
    put(kind, Math.cos(angle) * radius, Math.sin(angle) * radius, 0.72 + 0.62 * random());
  }
  for (let at = 0; at < 220; at += 1) {
    const angle = (at / 220) * TURN + random() * 0.05;
    const radius = 99 + edge(angle) + random() * 10;
    const scale = 1.2 + 1.3 * random();
    put(THICKET, Math.cos(angle) * radius, Math.sin(angle) * radius, scale, 0.2 + 0.5 * random());
  }
  return list;
}
