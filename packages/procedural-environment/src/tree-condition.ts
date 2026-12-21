// Leafless, dead and burnt trees, adapted from ProcThreeTree (see ../LICENSES/ProcThreeTree-MIT.txt):
// https://github.com/SamG-Coder/ProcThreeTree at 2bb8c3a6348533b3d3d4b739ebeff6338530f264,
// `src/conditions.js` (conditionShape, fracture, conditionMaterial) and the broken-limb stub
// and scorched streaks of `src/grow.js`. MIT, Copyright (c) 2026 SamG-Coder and contributors.
// Changed: it edits the skeleton Arbor already grew instead of the growth recipe, so a condition keeps
// the living tree's trunk and limbs for the same seed, and `breakage` is the caller's.
import sharp from "sharp";
import Arbor, {
  type IArborPreset,
  type IArborTree,
  type IArborBranch,
  type IArborPart,
  type IArborSkeleton,
} from "../vendor/arbor.js";
import { procThreeTreeNotice } from "./procthreetree-notice.js";

export type TreeCondition = "winter" | "dead" | "charred";

interface IConditionRule {
  /** Share of the limbs that are snapped to a stub. */
  readonly breakage: number;
  /** Share of the twigs (branches off a limb's branches) that are gone. */
  readonly twigs: number;
  /** Trunk height kept, and the girth of all wood. */
  readonly leader: number;
  readonly girth: number;
  /** Mean sRGB of the drained bark; absent keeps the living bark. */
  readonly wood?: readonly [number, number, number];
}

export const treeConditions: Readonly<Record<TreeCondition, IConditionRule>> = {
  winter: { breakage: 0, twigs: 0, leader: 1, girth: 1 },
  dead: { breakage: 0.51, twigs: 0.45, leader: 1, girth: 1, wood: [0x5e, 0x5a, 0x53] },
  charred: { breakage: 0.75, twigs: 0.85, leader: 0.85, girth: 0.91, wood: [0x34, 0x2e, 0x2b] },
};

/** The trees a `condition` fits: one trunk with a crown of limbs, so no palm, cactus, yucca or bamboo. */
export function conditionedTrees(): string[] {
  return Object.values(Arbor.PRESETS)
    .filter(
      ({ kind, levels, stems }) =>
        kind === "tree" && stems === undefined && Number(levels?.[0]?.kids ?? 0) > 3,
    )
    .map(({ id }) => id);
}

const notice = procThreeTreeNotice("Tree condition");

/** A stream per branch, so breaking one limb more never moves the others. */
function hash(seed: number, branch: number, salt: number): number {
  let h =
    Math.imul(seed ^ Math.imul(branch + 1, 0x9e3779b1), 0x85ebca6b) ^ Math.imul(salt, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** The last point a branch cut at `keep` of its length still has. */
const cutAt = (branch: IArborBranch, keep: number): number =>
  Math.max(1, Math.round((branch.n - 1) * keep));

/** The branch cut at `keep` of its length, closed by a short splintered point. */
function snap(branch: IArborBranch, keep: number, seed: number, index: number): IArborBranch {
  const last = cutAt(branch, keep);
  const n = last + 2;
  const pts = new Float32Array(n * 3);
  pts.set(branch.pts.subarray(0, (last + 1) * 3));
  const radius = branch.rr[last] as number;
  const along = [0, 1, 2].map(
    (k) => (branch.pts[last * 3 + k] as number) - (branch.pts[last * 3 - 3 + k] as number),
  );
  const length = Math.hypot(...along) || 1;
  for (let k = 0; k < 3; k++)
    pts[(last + 1) * 3 + k] =
      (branch.pts[last * 3 + k] as number) +
      ((along[k] as number) / length) * radius * 1.6 +
      (hash(seed, index, 10 + k) - 0.5) * radius;
  const rr = new Float32Array(n);
  rr.set(branch.rr.subarray(0, last + 1));
  rr[last + 1] = radius * 0.12;
  const wb = new Float32Array(n);
  wb.set(branch.wb.subarray(0, last + 1));
  wb[last + 1] = branch.wb[last] as number;
  return { ...branch, n, pts, rr, wb };
}

/** Strips, snaps and thins the skeleton `Arbor.grow` returned. */
export function applyCondition(
  skeleton: IArborSkeleton,
  condition: TreeCondition,
  breakage: number | undefined,
): IArborSkeleton {
  const rule = treeConditions[condition];
  const broken = breakage ?? rule.breakage;
  const { seed } = skeleton;
  const gone = new Set<number>();
  const branches: IArborBranch[] = [];
  /** A limb that grew above the point where a shortened trunk is cut. */
  const aboveLeader = (branch: IArborBranch): boolean => {
    const trunk = skeleton.branches[branch.parent];
    if (rule.leader === 1 || trunk?.lvl !== 0) return false;
    return (branch.pts[1] as number) > (trunk.pts[cutAt(trunk, rule.leader) * 3 + 1] as number);
  };
  skeleton.branches.forEach((branch, index) => {
    const lostTwig = branch.lvl >= 2 && hash(seed, index, 1) < rule.twigs;
    if (gone.has(branch.parent) || lostTwig || aboveLeader(branch)) {
      gone.add(index);
      return;
    }
    const thin = {
      ...branch,
      rad: branch.rad * rule.girth,
      rr: branch.rr.map((r) => r * rule.girth),
    };
    if (branch.lvl === 1 && hash(seed, index, 2) < broken) {
      gone.add(index); // the stub stays, everything that grew on it goes
      branches.push(snap(thin, 0.12 + 0.4 * hash(seed, index, 3), seed, index));
    } else
      branches.push(
        branch.lvl === 0 && rule.leader < 1 ? snap(thin, rule.leader, seed, index) : thin,
      );
  });
  return { ...skeleton, branches, leaves: [] };
}

/** Darkens the wood's COLOR_0 in long uneven streaks. */
function scorch(wood: IArborPart): void {
  for (let i = 0; i < wood.color.length; i += 3) {
    const u = wood.uv[(i / 3) * 2] as number;
    const v = wood.uv[(i / 3) * 2 + 1] as number;
    const k = 0.59 + 0.31 * Math.cos(u * 50 + v * 7) + 0.1 * Math.sin(v * 23);
    for (let c = 0; c < 3; c++) wood.color[i + c] = (wood.color[i + c] as number) * k;
  }
}

/** One level of a tree in a condition. `stockBark` false leaves a game's own bark as it was drawn. */
export function conditionedTree(
  preset: IArborPreset,
  options: {
    breakage: number | undefined;
    condition: TreeCondition;
    lod: number;
    seed: number;
    stockBark: boolean;
  },
): IArborTree {
  const { breakage, condition, lod, seed, stockBark } = options;
  const skeleton = applyCondition(Arbor.grow(preset, { seed }), condition, breakage);
  const tree = Arbor.mesh(skeleton, { bare: true, lod });
  if (condition === "charred" && stockBark) scorch(tree.bark);
  return { ...tree, notice };
}

/** The bark image drained of its colour and moved to the condition's own wood tone. */
export async function conditionBark(
  bark: Uint8Array | undefined,
  condition: TreeCondition | undefined,
): Promise<Uint8Array | undefined> {
  const wood = condition && treeConditions[condition].wood;
  if (bark === undefined || wood === undefined) return bark;
  const grey = await sharp(bark).removeAlpha().greyscale().toColourspace("srgb").toBuffer();
  const mean = (await sharp(grey).stats()).channels[0]?.mean || 1;
  return sharp(grey)
    .linear(
      wood.map((tone) => tone / mean),
      [0, 0, 0],
    )
    .webp({ effort: 4, quality: 80 })
    .toBuffer();
}
