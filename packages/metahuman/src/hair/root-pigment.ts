import { Color, MathUtils } from "three";
import { defaultAccent } from "./curves.js";
import type { IHairRecipe } from "./types.js";

export const rootDefaults = {
  rootColor: "#302522",
  rootLength: 0,
  rootFeather: 14,
} as const;

// Brush deltas and the global slider are millimetres. Rest lengths are metres.
export function rootLength(groom: IHairRecipe, guide: number): number {
  return (
    MathUtils.clamp((groom.rootLength ?? 0) + (groom.rootOffsets?.[guide] ?? 0), 0, 120) * 0.001
  );
}

export function guideRootLengths(groom: IHairRecipe): Float32Array | undefined {
  if (groom.strandDetail !== true || !groom.rootOffsets?.some(Boolean)) return undefined;
  return Float32Array.from(groom.rootOffsets, (_, i) => rootLength(groom, i));
}

// A coverage card represents several fibers. Clamp each guide first so
// a negative brush stroke cannot cancel regrowth on a different guide.
export function lockRootLengths(
  { fiberLocks, rig }: { fiberLocks: ArrayLike<number>; rig: { parent: ArrayLike<number> } },
  fibers: { ids: ArrayLike<number> },
  roots: Float32Array | undefined,
): Float64Array | undefined {
  if (!roots) return undefined;
  const sum = new Float64Array(rig.parent.length);
  const counts = new Uint32Array(sum.length);
  for (let i = 0; i < fiberLocks.length; i += 1) {
    const lock = fiberLocks[i] ?? 0;
    sum[lock] = (sum[lock] ?? 0) + (roots[fibers.ids[i] ?? 0] ?? 0);
    counts[lock] = (counts[lock] ?? 0) + 1;
  }
  for (let i = 0; i < sum.length; i += 1) sum[i] = (sum[i] ?? 0) / (counts[i] || 1);
  return sum;
}

// Only painted lengths need the second field. A negative integer in the
// existing float channel carries two 12-bit values, with <0.015 mm error
// in the regrowth length. Ordinary weights in [0,1] retain full precision.
export function packDye(weight: number, length?: number): number {
  if (length === undefined) return weight;
  return -1 - Math.round(length * (4095 / 0.12)) * 4096 - Math.round(weight * 4095);
}

// Both game packet formats store linear color and lengths in metres.
export function rootMaterial(
  groom: IHairRecipe,
): { rootDye: [number, number, number]; rootSpan: [number, number] } | undefined {
  if (groom.strandDetail !== true) return undefined;
  const dye = new Color(groom.rootColor ?? rootDefaults.rootColor).toArray();
  return {
    rootDye: [dye[0] ?? 0, dye[1] ?? 0, dye[2] ?? 0],
    rootSpan: [
      (groom.rootLength ?? 0) * 0.001,
      (groom.rootFeather ?? rootDefaults.rootFeather) * 0.001,
    ],
  };
}

// Grow out the same physical distance on a short fringe and a long lock.
// Coordinates are metres along the rest curve. Use a stable offset for
// each lock and a little extra feathering from one fiber to the next.
export const rootPigmentGLSL = `
// Pass rootSpan and the rest distance in metres. Cards use seed .5,
// fine fibers use a stable seed in [0,1]. All colors are linear RGB.
// In a Runtime archive with guideRootLengths, use the linked guide's
// length for lengths.x. Cards use the mean of their lock's fibers.
float hairGrowth(vec2 lengths,float arc,float id,float seed){
  float start=lengths.x*(.77+.32*fract(id*.618034)+.15*seed);
  return lengths.x<=0.?1.:smoothstep(start,start+lengths.y,arc);
}
vec3 hairPigment(vec3 tint,vec3 accent,float weight,vec3 rootDye,float grow){
  vec3 color=mix(tint,accent,weight);
  // Mix optical densities to hold the dark tones through the transition.
  if(grow>=1.)return color;
  if(grow<=0.)return rootDye;
  return exp(mix(log(max(rootDye,vec3(.0001))),log(max(color,vec3(.0001))),grow));
}
`;

function blend(root: number, end: number, grow: number): number {
  return Math.exp(
    MathUtils.lerp(Math.log(Math.max(root, 0.0001)), Math.log(Math.max(end, 0.0001)), grow),
  );
}

// CPU counterpart for vertex colors and Alembic samples. The returned
// Color is shared scratch storage, so callers can sample without allocation.
export function pigmentSampler(
  groom: IHairRecipe,
  tint: Color,
): (weight: number, t: number, arc?: number, id?: number, length?: number) => Color {
  const accent = new Color(groom.accent ?? defaultAccent);
  const color = new Color();
  if (groom.strandDetail !== true)
    return (weight: number, t: number) =>
      color.copy(tint).lerp(accent, weight * MathUtils.smoothstep(t, 0.14, 0.44));
  const root = new Color(groom.rootColor ?? rootDefaults.rootColor);
  const base = (groom.rootLength ?? 0) * 0.001;
  const feather = (groom.rootFeather ?? rootDefaults.rootFeather) * 0.001;
  return (
    weight: number,
    _t: number,
    arc = 0,
    id = 0,
    length: number = groom.rootOffsets ? rootLength(groom, id) : base,
  ) => {
    color.copy(tint).lerp(accent, weight);
    if (!length) return color;
    const start = length * (0.845 + 0.32 * ((id * 0.618034) % 1));
    const grow = MathUtils.smoothstep(arc, start, start + feather);
    if (grow === 1) return color;
    if (!grow) return color.copy(root);
    return color.setRGB(
      blend(root.r, color.r, grow),
      blend(root.g, color.g, grow),
      blend(root.b, color.b, grow),
    );
  };
}
