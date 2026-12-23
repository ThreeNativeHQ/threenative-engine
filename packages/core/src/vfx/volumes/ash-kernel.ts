// Ported from FireyJS src/flame-field.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors). GLSL transliterated to TSL.
import { If, float, mix, smoothstep, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { typed } from "./flow.js";

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** What the ash cloud reads for one sample. Lengths are in units of the flow width. */
export interface IAshScope {
  readonly cell: V3;
  readonly span: V3;
  readonly head: V3;
  readonly offset: V3;
  readonly heading: Node<"vec2">;
  readonly ray: V3;
  readonly opticalStep: F;
  readonly clock: F;
  readonly power: F;
  readonly edge: V3;
  readonly body: V3;
  readonly core: V3;
  flowAt(p: V3): V4;
  /** Density, light, basal heat and suspended share. */
  fuelAt(p: V3): V4;
}

/** One lit, eroded density. Overlapping puffs share one shadow and one edge from every camera. */
export function ashCloud(k: IAshScope): { readonly pigment: V3; readonly alpha: F } {
  const voxel = k.cell.add(vec3(0.5, 0, 0.5)).toVar();
  const field = k.fuelAt(voxel).toVar();
  const pos = voxel.mul(k.span).toVar();
  const source = k.head.toVar();
  const offset = k.offset.toVar();
  const heading = k.heading.toVar();
  const viewDir = k.ray.mul(k.span).normalize().toVar();
  const thickness = k.opticalStep.mul(k.ray.normalize().mul(k.span).length()).toVar();
  const t = k.clock.toVar();
  const pigment = k.edge.toVar();
  const dust = float(0).toVar();
  const light = float(0).toVar();
  const base = float(0).toVar();
  const billows = vec4(0).toVar();
  If(field.r.greaterThan(0.005), () => {
    // Curl backwards at the top of the head. Lower material is moving
    // with the path. Entrained ash rises through the slower wake.
    const delta = pos.sub(source).toVar();
    const along = delta.xz.dot(heading).toVar();
    const nose = smoothstep(-1.21, 0.08, along).toVar();
    const roll = delta.xz.dot(delta.xz).mul(-4.38).exp().toVar();
    const lift = field.a.div(field.r.max(0.144)).toVar();
    const loft = lift.mul(0.546).add(nose.oneMinus().mul(0.68)).clamp(0, 1).toVar();
    const scoop = along.mul(5.62).add(t.mul(0.72)).sin().mul(0.061).mul(nose).toVar();
    const moving = pos.add(offset).sub(source.add(offset).mul(0.623)).toVar();
    const shift = heading
      .mul(
        delta.y
          .mul(0.292)
          .sub(roll.mul(0.107))
          .add(t.mul(1.41).add(delta.y.mul(4.3)).sin().mul(0.049)),
      )
      .mul(nose)
      .toVar();
    const wake = pos
      .add(offset)
      .sub(vec3(t.mul(0.039), t.mul(0.139), 0))
      .toVar();
    const coord = moving.add(vec3(shift.x, scoop.sub(t.mul(0.106)), shift.y)).toVar();
    const dry = k.flowAt(wake.mul(0.544)).sub(0.5).toVar();
    const wet = k.flowAt(coord.mul(0.579)).sub(0.5).toVar();
    billows.assign(mix(wet, dry, loft));
    const swirl = billows.xxy.mul(vec3(0.154, -0.118, 0.039)).toVar();
    const folds = mix(
      k.flowAt(coord.mul(1.498).add(swirl)),
      k.flowAt(wake.mul(1.635).add(swirl)),
      loft,
    )
      .sub(0.5)
      .toVar();
    const grit = k
      .flowAt(
        pos
          .add(offset)
          .mul(2.7181)
          .add(folds.zxy.mul(0.091))
          .add(vec3(0, t.negate().mul(0.217), 0)),
      )
      .sub(0.5)
      .toVar();
    const foldOffset = billows.xyx
      .mul(0.258)
      .add(folds.yzx.mul(0.119))
      .add(grit.yxz.mul(0.043))
      .div(k.span)
      .toVar();
    const folded = voxel.add(foldOffset).toVar();
    const lobe = k.fuelAt(folded).toVar();
    const erosion = billows.r.mul(1.018).add(folds.r.mul(0.694)).add(grit.r.mul(0.251)).toVar();
    const media = mix(field.r, lobe.r, 0.556).sub(0.393).add(erosion).toVar();
    dust.assign(smoothstep(-0.042, 0.142, media).mul(smoothstep(0, 0.251, field.r)));
    const depth = media.max(0).toVar();
    const rim = smoothstep(0.04, 0.561, depth).oneMinus().toVar();
    const sun = vec3(-0.571, 0.774, -0.266).toVar();
    const occluder = k.fuelAt(folded.add(sun.mul(0.163).div(k.span))).toVar();
    const facets = billows.gba.mul(1.237).add(folds.gba.mul(1.31)).add(grit.gba.mul(0.606)).toVar();
    const gradient = lobe.r
      .sub(occluder.r)
      .mul(1.738)
      .add(0.267)
      .add(facets.dot(sun).mul(0.97))
      .clamp(0, 1)
      .toVar();
    const direct = field.g
      .mul(0.213)
      .add(lobe.g.mul(0.602))
      .add(occluder.g.mul(0.185))
      .clamp(0, 1)
      .toVar();
    const phase = viewDir.dot(sun).negate().max(0).pow(3).toVar();
    const scatter = direct
      .mul(gradient.mul(0.513).add(0.11).add(phase.mul(0.18)).add(rim.mul(0.05)))
      .toVar();
    const diffuse = direct
      .sqrt()
      .mul(0.238)
      .add(0.06)
      .add(loft.mul(0.052))
      .sub(field.b.mul(0.082))
      .toVar();
    light.assign(
      diffuse
        .add(scatter)
        .add(billows.r.mul(0.072))
        .add(folds.r.mul(0.18))
        .add(grit.r.mul(0.099))
        .clamp(0, 1),
    );
    pigment.assign(mix(k.edge, k.body, smoothstep(0.056, 0.657, light)));
    pigment.assign(mix(pigment, k.core, smoothstep(0.49, 1, light).mul(0.971)));
    base.assign(
      smoothstep(0.116, 0.522, field.b).mul(
        smoothstep(
          -0.032,
          0.384,
          folds.x.mul(0.691).add(grit.r.mul(0.397)).add(billows.r.mul(0.391)),
        ),
      ),
    );
    pigment.addAssign(
      vec3(0.531, 0.069, 0.009).mul(base).mul(k.power).mul(direct.mul(0.846).oneMinus()),
    );
  });
  const alpha = dust.negate().mul(thickness).mul(1.74).mul(k.power).exp().oneMinus();
  return { pigment, alpha: typed<F>(alpha) };
}
