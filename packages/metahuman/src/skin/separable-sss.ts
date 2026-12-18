/**
 * Copyright (C) 2012 Jorge Jimenez (jorge@iryoku.com)
 * Copyright (C) 2012 Diego Gutierrez (diegog@unizar.es)
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 *    1. Redistributions of source code must retain the above copyright notice,
 *       this list of conditions and the following disclaimer.
 *
 *    2. Redistributions in binary form must reproduce the following disclaimer
 *       in the documentation and/or other materials provided with the
 *       distribution:
 *
 *       "Uses Separable SSS. Copyright (C) 2012 by Jorge Jimenez and Diego
 *        Gutierrez."
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS ``AS
 * IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL COPYRIGHT HOLDERS OR CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
 * POSSIBILITY OF SUCH DAMAGE.
 *
 * The views and conclusions contained in the software and documentation are
 * those of the authors and should not be interpreted as representing official
 * policies, either expressed or implied, of the copyright holders.
 *
 * Copyright (C) 2011 Jorge Jimenez (jorge@iryoku.com)
 * Copyright (C) 2011 Diego Gutierrez (diegog@unizar.es)
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are met:
 *
 *   1. Redistributions of source code must retain the above copyright notice,
 *      this list of conditions and the following disclaimer.
 *
 *   2. Redistributions in binary form must reproduce the following disclaimer
 *      in the documentation and/or other materials provided with the
 *      distribution:
 *
 *      "Uses Separable SSS. Copyright (C) 2011 by Jorge Jimenez and Diego
 *       Gutierrez."
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS ``AS
 * IS'' AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL COPYRIGHT HOLDERS OR CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
 * POSSIBILITY OF SUCH DAMAGE.
 */
import { Fn, convertToTexture, float, mix, smoothstep, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";

/**
 * Required attribution string for any product that uses Separable SSS (Jimenez & Gutierrez
 * 2-Clause BSD). Display it in credits alongside the `THIRD_PARTY_NOTICES.md` entry.
 */
export const SEPARABLE_SSS_NOTICE =
  "Uses Separable SSS. Copyright (C) 2012 by Jorge Jimenez and Diego Gutierrez.";

/** Number of taps in one separable direction: one centre plus sixteen offsets. */
export const SEPARABLE_SSS_TAPS = 17;

/**
 * Medium-quality Jimenez & Gutierrez separable SSS kernel: one row per tap as
 * `[redWeight, greenWeight, blueWeight, offset]`, the centre tap at offset 0 and eight mirrored
 * pairs out to ±2 texels of the blur radius.
 */
export const SEPARABLE_SSS_PROFILE: readonly (readonly [number, number, number, number])[] = [
  [0.536343, 0.624624, 0.748867, 0],
  [0.00317394, 0.000134823, 3.77269e-5, -2],
  [0.0100386, 0.000914679, 0.000275702, -1.53125],
  [0.0144609, 0.00317269, 0.00106399, -1.125],
  [0.0216301, 0.00794618, 0.00376991, -0.78125],
  [0.0347317, 0.0151085, 0.00871983, -0.5],
  [0.0571056, 0.0287432, 0.0172844, -0.28125],
  [0.0582416, 0.0659959, 0.0411329, -0.125],
  [0.0324462, 0.0656718, 0.0532821, -0.03125],
  [0.0324462, 0.0656718, 0.0532821, 0.03125],
  [0.0582416, 0.0659959, 0.0411329, 0.125],
  [0.0571056, 0.0287432, 0.0172844, 0.28125],
  [0.0347317, 0.0151085, 0.00871983, 0.5],
  [0.0216301, 0.00794618, 0.00376991, 0.78125],
  [0.0144609, 0.00317269, 0.00106399, 1.125],
  [0.0100386, 0.000914679, 0.000275702, 1.53125],
  [0.00317394, 0.000134823, 3.77269e-5, 2],
];

/** One directional pass of the separable filter. */
export interface ISeparableSSSDiffuseOptions {
  /** UV advance per unit kernel offset, e.g. `vec2(4.8 / width, 0)` for the horizontal pass. */
  readonly filterStep: Node<"vec2"> | { readonly x: number; readonly y: number };
  /** Sample coordinate of the centre pixel. Default `uv()`. */
  readonly uvNode?: Node<"vec2">;
  /** Depth difference at which the filter stops mixing. Default 0.003. */
  readonly depthLimit?: number;
  /** Extra depth allowance per unit kernel offset. Default 0.004. */
  readonly depthSlope?: number;
}

/** Options for the opt-in two-pass screen-space Separable SSS node. */
export interface ISeparableSSSNodeOptions {
  /** UV size of one screen pixel, `(1 / width, 1 / height)`. */
  readonly pixelSize: Node<"vec2"> | { readonly x: number; readonly y: number };
  /** Blur radius in pixels for an offset of one. Default 4.8, matching the 9.6 px portrait span. */
  readonly radius?: number;
  /** Sample coordinate of the centre pixel. Default `uv()`. */
  readonly uvNode?: Node<"vec2">;
  /** Depth difference at which the filter stops mixing. Default 0.003. */
  readonly depthLimit?: number;
  /** Extra depth allowance per unit kernel offset. Default 0.004. */
  readonly depthSlope?: number;
}

function toVector2(value: Node<"vec2"> | { readonly x: number; readonly y: number }): Node<"vec2"> {
  return "isNode" in value ? value : vec2(value.x, value.y);
}

/**
 * One directional 17-tap diffuse pass returning `vec4(rgb, centre depth)` so a materialised
 * intermediate keeps the depth channel the second pass compares against.
 *
 * @situation materialise one directional Separable SSS pass into a texture that still carries depth
 * @constraint returns RGB in xyz and the sampled centre depth in alpha; the caller supplies the UV step
 * @requires npm i @threenative/metahuman
 * @example const horizontal = separableSSSDiffusePass(diffuseTexture, { filterStep: vec2(4.8 / width, 0) });
 */
export function separableSSSDiffusePass(
  input: TextureNode,
  options: ISeparableSSSDiffuseOptions,
): Node<"vec4"> {
  const step = toVector2(options.filterStep);
  const centerUv = options.uvNode ?? uv();
  const depthLimit = options.depthLimit ?? 0.003;
  const depthSlope = options.depthSlope ?? 0.004;
  return Fn(() => {
    const center = input.sample(centerUv) as Node<"vec4">;
    const centerWeight = SEPARABLE_SSS_PROFILE[0] ?? [1, 1, 1, 0];
    const sum = center.rgb.mul(vec3(centerWeight[0], centerWeight[1], centerWeight[2])).toVar();
    for (let tap = 1; tap < SEPARABLE_SSS_PROFILE.length; tap += 1) {
      const [r, g, b, offset] = SEPARABLE_SSS_PROFILE[tap] ?? [0, 0, 0, 0];
      const neighbour = input.sample(centerUv.add(step.mul(offset))) as Node<"vec4">;
      const delta = center.a.sub(neighbour.a).abs();
      const limit = float(depthLimit).add(float(depthSlope).mul(Math.abs(offset)));
      const keep = float(1).sub(smoothstep(limit, limit.mul(2), delta));
      sum.addAssign(mix(center.rgb, neighbour.rgb, keep).mul(vec3(r, g, b)));
    }
    // The centre depth rides along in alpha so a materialising pass keeps the vertical pass
    // depth-aware instead of every texel defaulting to alpha 1.0.
    return vec4(sum, center.a);
  })() as Node<"vec4">;
}

/**
 * One directional 17-tap bilateral diffusion pass from Jimenez & Gutierrez: each tap mixes the
 * neighbour's diffuse RGB toward the centre in proportion to how closely its depth matches,
 * keeping the original specular, groom, eyes and transparency out of the blur.
 *
 * @situation add close-up screen-space skin diffusion to an orthographic portrait post chain
 * @constraint the filter is one axis of the 17-tap separable kernel; the caller supplies the UV step and owns the pass
 * @requires npm i @threenative/metahuman
 * @example const horizontal = createSeparableSSSDiffuseNode(diffuseTexture, { filterStep: vec2(4.8 / width, 0) });
 */
export function createSeparableSSSDiffuseNode(
  input: TextureNode,
  options: ISeparableSSSDiffuseOptions,
): Node<"vec3"> {
  return separableSSSDiffusePass(input, options).rgb as Node<"vec3">;
}

/**
 * Opt-in screen-space Separable SSS for close portrait framing: the diffuse channel is blurred
 * horizontally, materialised, then blurred vertically with the same 17-tap depth-aware kernel.
 * Accumulate diffuse only — the material's specular, hair, eyes, MSAA and overlays stay untouched.
 *
 * @situation blur only the diffuse light of a close-up portrait through 9.6 px of skin thickness
 * @constraint two separable 17-tap passes, not a 17×17 kernel; the materialised first pass is owned by the node graph
 * @requires npm i @threenative/metahuman
 * @example const spread = createSeparableSSSNode(diffuseTexture, { pixelSize: vec2(1 / width, 1 / height) });
 */
export function createSeparableSSSNode(
  input: TextureNode,
  options: ISeparableSSSNodeOptions,
): Node<"vec3"> {
  const pixel = toVector2(options.pixelSize);
  const radius = options.radius ?? 4.8;
  const shared = {
    uvNode: options.uvNode,
    depthLimit: options.depthLimit,
    depthSlope: options.depthSlope,
  };
  const horizontal = separableSSSDiffusePass(input, {
    ...shared,
    filterStep: vec2(pixel.x.mul(radius), float(0)),
  });
  const intermediate = convertToTexture(horizontal) as unknown as TextureNode;
  return separableSSSDiffusePass(intermediate, {
    ...shared,
    filterStep: vec2(float(0), pixel.y.mul(radius)),
  }).rgb as Node<"vec3">;
}
