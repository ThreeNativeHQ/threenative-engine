// Generated for you: every colour the race uses, in one place. ThreeNative does not read this file.
//
// A handful of named roles, and only one of them is saturated. That is the whole rule: a track read at
// speed is a grey circuit, a grey sky and one colour that means *this is the thing you are here
// for* — the player's car, the boost chevrons, the finish banner. Every other surface is a value
// on the same neutral ramp, so the eye goes to the racing, not to the paint job.
//
// `horizon` is the sky's fog colour and the loading screen's backdrop (`sky.ts` and `loading.ts`
// read it by name).
import { MeshStandardMaterial } from "three";

export const palette = {
  /** The sky's fog colour and the loading screen's backdrop. */
  horizon: 0xb8bcc2,
  /** Light grid: the run-off apron and the infield, so the ground reads as a measured surface. */
  floor: 0x84827f,
  /** Dark grid: the road, grandstands, hoardings, gantries. */
  structure: 0x747578,
  /** Mid grid: the paved run-off beside the road. */
  runoff: 0x94918e,
  /** The metre line every grid is drawn in. */
  gridLine: 0x3a3a3c,
  /** The one saturated colour: the player's car, the boost, the finish banner, a held touch control. */
  accent: 0x2a6cf0,
} as const;

const materials = new Map<string, MeshStandardMaterial>();

export function toon(color: number, roughness = 0.72): MeshStandardMaterial {
  const key = `${color}:${roughness}`;
  const cached = materials.get(key);
  if (cached !== undefined) return cached;
  const material = new MeshStandardMaterial({ color, roughness, metalness: 0.05 });
  materials.set(key, material);
  return material;
}
