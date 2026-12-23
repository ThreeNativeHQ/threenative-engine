import { Fn, If, abs, float, max, mix, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

/**
 * `mix(a, b, weight)` that evaluates `a` only where `weight < 1` and `b` only where `weight > 0`.
 *
 * A plain `mix` pays for both sides at every pixel. On the Strata forest's ground the far mountains
 * and the playable meadow were two complete surfaces, blended by a weight that is exactly 0 or 1
 * nearly everywhere, so each pixel threw one of them away.
 *
 * The result is the same colour. Where the weight leaves 0 or 1 a texture inside the branch may pick
 * another mip in the one 2 x 2 quad that straddles the edge, and that side's share there is near 0.
 *
 * @situation a material blends two expensive surfaces and pays for both at every pixel
 * @situation a terrain or ground shader costs too much GPU time per pixel
 * @constraint the weight must reach exactly 0 or 1 over large areas (a smoothstep does); otherwise a branch only adds cost
 * @constraint a node both sides read is computed once only if the material also reads it before the mix
 * @example const surface = branchedMix(vec4(meadow, 0), vec4(mountain, 0), distance).rgb;
 */
export function branchedMix(a: Node<"vec4">, b: Node<"vec4">, weight: Node<"float">): Node<"vec4"> {
  return Fn(() => {
    const share = float(weight).toVar();
    const out = vec4(0).toVar();
    If(share.lessThan(1), () => {
      out.assign(a);
    });
    If(share.greaterThan(0), () => {
      out.assign(mix(out, b, share));
    });
    return out;
  })() as unknown as Node<"vec4">;
}

/** A projection that adds less than this share is not read: half a step of an 8-bit screen at most. */
const LEAST_SHARE = 0.002;

/**
 * Three world-axis projections of a surface (`x` seen along X, `y` from above, `z` along Z), blended
 * by `|normal|^4`, reading only the projections that show.
 *
 * Ground flatter than about 12 degrees is its top projection alone, yet a plain triplanar blend reads
 * all three at every pixel. The shares fall to 0 continuously, so no edge appears where one stops.
 *
 * @situation triplanar mapping on terrain or rock costs three times the texture reads
 * @constraint pass each projection as its own node; a node shared by two projections is read once per branch
 * @example const albedo = triplanarMix(texture(map, positionWorld.zy), texture(map, positionWorld.xz), texture(map, positionWorld.xy), normalWorldGeometry);
 */
export function triplanarMix(
  x: Node<"vec4">,
  y: Node<"vec4">,
  z: Node<"vec4">,
  normal: Node<"vec3">,
): Node<"vec4"> {
  return Fn(() => {
    const axis = abs(normal).pow(4).toVar();
    const kept = max(axis.div(axis.x.add(axis.y).add(axis.z)).sub(LEAST_SHARE), 0).toVar();
    const share = kept.div(kept.x.add(kept.y).add(kept.z)).toVar();
    const out = vec4(0).toVar();
    If(share.x.greaterThan(0), () => {
      out.addAssign(x.mul(share.x));
    });
    If(share.y.greaterThan(0), () => {
      out.addAssign(y.mul(share.y));
    });
    If(share.z.greaterThan(0), () => {
      out.addAssign(z.mul(share.z));
    });
    return out;
  })() as unknown as Node<"vec4">;
}
