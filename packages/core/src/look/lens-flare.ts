import { type Camera, Color, type ColorRepresentation, type Vector3 } from "three";
import { dot, float, mix, screenSize, smoothstep, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";

/** One reflection between the glass elements. Every number is the game's. */
export interface ILensFlareGhost {
  /** Place on the line from the light through the picture centre: 0 at the light, 1 at the centre, 2 mirrored. */
  readonly at: number;
  /** Radius, as a fraction of the picture height. */
  readonly size: number;
  readonly color: ColorRepresentation;
  /** 0 is an even disc, 1 is a ring that is dark in the middle. Default 0. */
  readonly hollow?: number;
}

/**
 * A flare that starts at a light and not at bright pixels. Unreal scatters each pixel above a threshold
 * (UE 5.8.3: Engine/Source/Runtime/Renderer/Private/PostProcess/PostProcessLensFlares.cpp:164-200), so a sun behind
 * thin cloud, with no bright disc in the picture, makes no flare there. A part that is left out is not drawn.
 */
export interface ILensFlare {
  /** From the scene toward the light. Change it in place: a sun that moves takes its flare along. */
  readonly direction: Vector3;
  readonly color: ColorRepresentation;
  /** Light scattered in the glass around the source: strength, core radius in picture heights, and how fast it falls off. */
  readonly glow?: {
    readonly strength: number;
    readonly size: number;
    readonly falloff: number;
    /** Share that also lies over things in front of the light, 0 to 1. The rest stays behind them, as the light does. */
    readonly veil: number;
  };
  /** The horizontal line of an anamorphic lens: strength, half length and half width in picture heights. */
  readonly streak?: { readonly strength: number; readonly length: number; readonly width: number };
  readonly ghosts?: readonly ILensFlareGhost[];
  /** Radius of the light that things in front of it hide bit by bit, in picture heights. */
  readonly sourceSize: number;
  /** Luminance of the scene at the light in clear air. Smoke that is darker weakens the flare by the same share. */
  readonly clearLuminance?: number;
}

/** The centre of the light, then two rings around it. */
const TAPS = [
  [0, 0],
  ...[0.5, 1].flatMap((ring) =>
    [0, 1, 2, 3, 4, 5].map((i) => {
      const angle = ((i + ring) * Math.PI) / 3;
      return [Math.cos(angle) * ring, Math.sin(angle) * ring] as const;
    }),
  ),
] as const;

/** The light that the lens adds to the linear picture. The sky must leave the cleared depth, as a background does. */
export function lensFlareLight(
  flare: ILensFlare,
  camera: Camera,
  sceneDepth: TextureNode,
  sceneColour: TextureNode,
  reversedDepth: boolean,
): Node<"vec3"> {
  const numbers = [
    flare.sourceSize,
    flare.clearLuminance ?? 1,
    ...Object.values(flare.glow ?? {}),
    ...Object.values(flare.streak ?? {}),
    ...(flare.ghosts ?? []).flatMap((ghost) => [ghost.size, ghost.at, ghost.hollow ?? 0]),
  ];
  if (!numbers.every(Number.isFinite) || flare.sourceSize <= 0 || (flare.clearLuminance ?? 1) <= 0)
    throw new Error("lensFlare needs finite numbers, and sourceSize and clearLuminance above 0.");

  // The shader reads the camera and the direction from their own memory, so no callback runs per frame.
  // The light is infinitely far away: w = 0 leaves only the rotation of the camera.
  const seenFrom = uniform(camera.matrixWorldInverse)
    .mul(vec4(uniform(flare.direction), 0))
    .toVar();
  const clip = uniform(camera.projectionMatrix).mul(vec4(seenFrom.xyz, 1)).toVar();
  const ahead = seenFrom.z.lessThan(-1e-4).select(float(1), float(0));
  const light = clip.xy.div(clip.w.max(1e-4)).mul(vec2(0.5, -0.5)).add(0.5).toVar();
  const tint = (color: ColorRepresentation) => {
    const { r, g, b } = new Color(color);
    return vec3(r, g, b);
  };
  const wide = vec2(screenSize.x.div(screenSize.y), 1);
  const source = light.sub(0.5).mul(wide).toVar();
  const here = uv().sub(0.5).mul(wide).toVar();

  /** How much of the light comes past the scene at this place of the picture. */
  const clear = (at: Node<"vec2">): Node<"float"> => {
    const depth = sceneDepth.sample(at).r;
    const sky = (reversedDepth ? depth.lessThanEqual(0) : depth.greaterThanEqual(1)).select(
      float(1),
      float(0),
    );
    if (flare.clearLuminance === undefined) return sky;
    const luminance = dot(sceneColour.sample(at).rgb, vec3(0.2126, 0.7152, 0.0722));
    return sky.mul(luminance.div(flare.clearLuminance).saturate());
  };

  let open: Node<"float"> = float(0);
  for (const [x, y] of TAPS) {
    const at = light.add(vec2(x, y).mul(flare.sourceSize).div(wide));
    // Outside the picture nothing is known, so the flare fades as the light crosses the edge.
    const inside = at.x
      .greaterThan(0)
      .and(at.x.lessThan(1))
      .and(at.y.greaterThan(0))
      .and(at.y.lessThan(1));
    const seen = inside.select(clear(at), float(0));
    open = open.add(seen);
  }

  const away = here.sub(source).toVar();
  let sum: Node<"vec3"> = vec3(0);
  if (flare.glow) {
    const size2 = flare.glow.size ** 2;
    sum = sum.add(
      float(size2)
        .div(dot(away, away).add(size2))
        .pow(flare.glow.falloff)
        .mul(flare.glow.strength)
        .mul(mix(flare.glow.veil, 1, clear(uv()))),
    );
  }
  if (flare.streak) {
    const { strength, length, width } = flare.streak;
    const across = away.y.div(width);
    sum = sum.add(
      away.x.abs().div(-length).exp().mul(across.mul(across).negate().exp()).mul(strength),
    );
  }
  for (const { at, size, color, hollow = 0 } of flare.ghosts ?? []) {
    const reach = here
      .sub(source.mul(1 - at))
      .length()
      .div(size)
      .toVar();
    sum = sum.add(
      tint(color)
        .mul(smoothstep(1, 0.86, reach))
        .mul(
          reach
            .mul(reach)
            .mul(hollow)
            .add(1 - hollow),
        ),
    );
  }
  return sum.mul(tint(flare.color)).mul(open.div(TAPS.length)).mul(ahead) as Node<"vec3">;
}
