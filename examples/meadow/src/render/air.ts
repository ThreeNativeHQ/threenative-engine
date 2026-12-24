import type { MeadowSurroundings } from "@threenative/procedural-environment/meadow";
import { Color, Vector4 } from "three";
import { uniform, vec4, wgslFn } from "three/tsl";
import type { Kernel } from "../terrain.js";

/** Haze colour, and its density per metre in w. */
export const HAZE = new Vector4(0.515, 0.5635, 0.622, 0.0021);
export const SMOKE = new Color(0.085, 0.092, 0.1);

/** Haze toward the sun, a filmic curve and a display encode, undone for the engine's sRGB output. */
const graded = wgslFn(`
fn airFinish(c: vec3f, world: vec4f, haze: vec4f, sun: vec3f) -> vec3f {
  let l = length(world.xyz);
  let s = pow(clamp(dot(world.xyz / max(l, 0.0001), sun), 0.0, 1.0), 6.0);
  let fogged = mix(haze.rgb * mix(vec3f(1.0), vec3f(1.35, 1.2, 1.0), s), c, exp(-l * haze.w * world.w));
  let x = fogged * 0.95;
  let y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  let g = dot(y, vec3f(0.3, 0.59, 0.11));
  let shown = pow(clamp(mix(vec3f(g), y, 0.92), vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
  return select(pow((shown + 0.055) / 1.055, vec3f(2.4)), shown / 12.92, shown <= vec3f(0.04045));
}`) as unknown as (...values: unknown[]) => Kernel;

export interface IAir {
  readonly haze: Kernel;
  /** A lit colour at a world point as it leaves for the screen. `fog` 0 keeps the sky clear of haze. */
  finish(color: Kernel, world: Kernel, eye: Kernel, fog?: number): Kernel;
}

export function createAir(world: MeadowSurroundings): IAir {
  const haze = uniform(HAZE) as unknown as Kernel;
  return {
    haze,
    finish: (color, at, eye, fog = 1) =>
      graded(color, vec4(at.sub(eye) as never, fog), haze, world.nodes.sunDirection),
  };
}
