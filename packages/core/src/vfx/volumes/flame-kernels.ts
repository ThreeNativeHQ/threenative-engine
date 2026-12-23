// Ported from FireyJS src/flame-field.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors). GLSL transliterated to TSL.
//
// Coordinates belong to a port, not to the camera. Local height drives entrainment and cooling. The
// warped fuel boundary emits the thin bright reaction sheet; its folds and the interior share one flow.
import { Continue, If, float, inverseSqrt, mix, smoothstep, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** What a kernel reads and writes for one sample. The fields without a comment are its outputs. */
export interface IFlameScope {
  /** Height in the port, 0 to 1. */
  readonly h: F;
  /** Horizontal position, -1 to 1. A kernel may contract it. */
  readonly xz: V2;
  readonly phase: F;
  readonly power: F;
  /** Port-local clock. */
  readonly t: F;
  /** Height after a weak flame shortens. */
  readonly v: F;
  readonly offset: F;
  /** Fuel layer of this port (wood). */
  readonly history: F;
  readonly heat: F;
  readonly density: F;
  readonly flow: F;
  readonly blue: F;
  readonly veil: F;
  readonly shell: F;
  readonly clock: F;
  readonly style: F;
  readonly wind: V2;
  /** Fuel supply at the mouth and at three earlier times (jet), or flare and intake (wick). */
  readonly feed: V4;
  readonly layers: F;
  readonly margin: F;
  readonly base: F;
  readonly tip: F;
  readonly edge: V3;
  readonly body: V3;
  readonly core: V3;
  /** Direction that a gas jet leaves its burner. */
  readonly tilt: V2;
  readonly ray: V3;
  readonly opticalStep: F;
  /** The scalars of the previous sample, for the kernels that integrate between samples. */
  readonly previous: V4;
  readonly index: Node<"int">;
  flowAt(p: V3): V4;
  fuelAt(p: V3): V4;
}

export type FlameKernel = (k: IFlameScope) => void;

export const wickFlame: FlameKernel = (k) => {
  const { xz, phase, power, t, v, heat, density, flow, blue, veil, shell, offset } = k;
  // A dark fuel-rich core and a hot sheath above the wick. The short
  // blue skirt travels with the foot. A gust can tear the tip of a match
  // whilst the chimney of a lamp keeps the lower contour almost still.
  xz.assign(xz.div(power.min(1).sqrt().mul(0.61).add(0.39)));
  const rush = k.style.toVar();
  const matchHead = smoothstep(0.86, 1.28, rush).toVar();
  const shield = smoothstep(0.22, 0.31, rush).oneMinus().toVar();
  const lighter = smoothstep(0.52, 0.74, rush).mul(matchHead.oneMinus()).toVar();
  const draft = k.wind.length().toVar();
  // A match gives off a brief hot cloud as its head catches. After
  // ignition only a thin moving layer remains on the char line.
  const catchUp = k.feed.x.toVar();
  const flare = catchUp.mul(matchHead.mul(0.842).add(0.158)).toVar();
  const intake = k.feed.y.toVar();
  const wrinkle = t
    .mul(14.07)
    .sub(v.mul(11.82))
    .add(phase)
    .sin()
    .mul(matchHead.mul(0.72).add(0.28))
    .toVar();
  const slip = matchHead.mul(smoothstep(0.04, 0.39, v).oneMinus()).toVar();
  xz.x.assign(xz.x.sub(slip.mul(0.158)));
  xz.assign(xz.div(flare.mul(0.187).add(1).add(slip.mul(0.034)).add(intake.mul(0.056))));
  const center = vec3(
    offset.add(v.mul(0.061)),
    v.mul(0.29).sub(t.mul(0.38)),
    offset.mul(0.76).add(t.mul(0.056)),
  ).toVar();
  const surge = k
    .flowAt(vec3(offset.mul(0.51), t.mul(0.169), offset.mul(0.32)))
    .sub(0.5)
    .toVar();
  const rushes = k
    .flowAt(center.add(vec3(xz.x.mul(0.093), 0, xz.y.mul(0.093))))
    .sub(0.5)
    .toVar();
  const fold = k
    .flowAt(
      center
        .mul(1.95)
        .add(vec3(xz.x.mul(0.266), 0, xz.y.mul(0.266)))
        .add(rushes.yzx.mul(0.13)),
    )
    .sub(0.5)
    .toVar();
  const head = v.clamp(0, 1).toVar();
  const pull = smoothstep(0.12, 0.42, surge.z.abs()).toVar();
  const flutter = rush
    .mul(0.731)
    .add(0.192)
    .add(draft.mul(0.577))
    .mul(pull.mul(0.529).add(0.72).add(flare.mul(0.279)))
    .toVar();
  // A rising perturbation narrows the waist before lifting the tip. It
  // passes the sheltered blue foot of the flame with almost no lateral pull.
  const strain = fold.x
    .mul(0.28)
    .add(rushes.z.mul(0.84))
    .add(surge.w.mul(0.61))
    .mul(flutter)
    .toVar();
  const lean = surge.xy
    .mul(1.75)
    .add(vec2(t.mul(3.83).sin().mul(0.17), t.mul(4.79).sin().mul(0.096)))
    .mul(head)
    .mul(head)
    .mul(rush.mul(1.12).add(0.22))
    .toVar();
  const pulse = t.mul(5.31).sub(v.mul(6.66)).add(surge.w.mul(1.4)).sin().toVar();
  lean.assign(
    lean
      .add(rushes.yx.mul(flutter).mul(head).mul(1.672))
      .add(fold.xy.mul(0.381).mul(head).mul(matchHead)),
  );
  lean.addAssign(vec2(strain.mul(0.39), strain.mul(0.119)).mul(head).mul(head));
  lean.x.addAssign(
    intake.mul(0.139).add(wrinkle.mul(0.043)).sub(slip.mul(0.167)).mul(head).mul(head),
  );
  lean.x.assign(
    lean.x.add(rush.mul(0.214).add(0.057).mul(pulse).mul(head).mul(head)).add(
      rush
        .mul(0.036)
        .mul(t.mul(11.31).sub(v.mul(15.46)).sin())
        .mul(head),
    ),
  );
  const stretch = vec2(
    shield.mul(0.138).oneMinus(),
    shield.mul(0.45).add(1).add(matchHead.mul(0.11)),
  ).toVar();
  const r = xz.sub(lean).mul(stretch).length().toVar();
  const y = v
    .mul(
      t
        .mul(10.43)
        .sin()
        .mul(0.016)
        .add(1.098)
        .add(surge.w.mul(0.119))
        .add(strain.mul(0.466))
        .add(pull.mul(0.102).mul(matchHead))
        .sub(intake.mul(0.061))
        .sub(flare.mul(0.139)),
    )
    .toVar();
  const cap = y.oneMinus().clamp(0, 1).toVar();
  const radius = y.div(0.336).clamp(0, 1).oneMinus().pow(2).oneMinus().max(0).sqrt().toVar();
  const foot = radius
    .mul(matchHead.mul(0.027).add(0.84).add(shield.mul(0.096)).sub(lighter.mul(0.131)))
    .toVar();
  const curl = fold.z
    .mul(0.52)
    .add(rushes.w.mul(1.17))
    .mul(flutter)
    .mul(y.mul(0.25).add(0.038))
    .toVar();
  const undulation = y
    .mul(7.39)
    .sub(0.497)
    .sin()
    .mul(0.115)
    .add(t.mul(7.639).sub(y.mul(8.14)).sin().mul(0.031))
    .toVar();
  const width = foot
    .mul(cap.pow(shield.mul(0.164).add(1.43)))
    .add(undulation.mul(cap))
    .add(curl)
    .toVar();
  width.mulAssign(
    strain
      .mul(0.68)
      .mul(smoothstep(0.04, 0.37, y))
      .add(1),
  );
  width.addAssign(
    matchHead
      .mul(wrinkle.mul(0.047).add(fold.y.mul(0.195)).add(rushes.z.mul(0.122)).add(slip.mul(0.043)))
      .mul(smoothstep(0, 0.139, y))
      .mul(cap),
  );
  width.addAssign(shield.mul(0.057).mul(smoothstep(0.24, 0.51, y).oneMinus()));
  width.mulAssign(
    matchHead
      .mul(0.223)
      .add(0.033)
      .mul(t.mul(12.98).sub(y.mul(14.19)).add(surge.w.mul(1.714)).sin())
      .mul(smoothstep(0.21, 0.89, y))
      .add(1),
  );
  const skin = width.sub(r).toVar();
  const mantle = smoothstep(0.012, 0.097, y)
    .mul(smoothstep(0.76, 1, y).oneMinus())
    .mul(smoothstep(0.77, 1, xz.length()).oneMinus())
    .toVar();
  const rich = lighter.mul(0.073).add(0.164).sub(matchHead.mul(0.047)).toVar();
  const pocket = smoothstep(0.015, 0.24, y)
    .mul(smoothstep(0.247, 0.534, y.add(r.mul(0.316)).add(strain.mul(0.083))).oneMinus())
    .toVar();
  const soot = matchHead.mul(0.142).add(shield.mul(0.103)).add(lighter.mul(0.368)).toVar();
  const dark = pocket.mul(smoothstep(0.148, 0.381, r.add(fold.z.mul(0.069))).oneMinus()).toVar();
  const root = y
    .add(r.mul(0.238))
    .sub(0.156)
    .add(flutter.mul(0.147).mul(fold.y))
    .add(rushes.x.mul(0.064))
    .toVar();
  const footShape = root.sub(rich).add(r.mul(0.171)).add(y.mul(0.149).mul(y)).toVar();
  const opening = smoothstep(0, 0.267, r).oneMinus().toVar();
  const unburnt = opening.mul(matchHead.oneMinus().mul(0.069).add(0.062)).toVar();
  const oxygen = smoothstep(
    -0.032,
    0.084,
    footShape.sub(unburnt).sub(0.021).add(flare.mul(0.117)),
  ).toVar();
  const hot = smoothstep(0, 0.176, skin)
    .mul(smoothstep(0.068, 0.34, root.add(r.mul(0.24))))
    .toVar();
  const boundary = skin.sub(0.051).sub(rushes.y.mul(0.079)).sub(strain.mul(0.037)).toVar();
  shell.assign(smoothstep(0.003, 0.084, boundary.abs()).oneMinus());
  const film = smoothstep(-0.021, 0.096, skin).toVar();
  const bright = skin.sub(0.116).abs().mul(4.84).oneMinus().clamp(0, 1).pow(2).toVar();
  const core = oxygen.mul(0.113).add(0.009).add(bright.mul(0.186)).toVar();
  const crown = surge.x.mul(0.186).add(0.887).add(pull.mul(0.11).mul(matchHead)).toVar();
  const blueJet = smoothstep(0.018, 0.157, skin.sub(0.077).abs()).oneMinus().toVar();
  const gap = smoothstep(
    0.151,
    soot.mul(0.187).add(0.418),
    y.add(r.mul(0.318)).add(flare.mul(0.051)),
  )
    .oneMinus()
    .toVar();
  const gas = smoothstep(-0.035, 0.037, footShape.sub(0.037).sub(opening.mul(0.148)))
    .oneMinus()
    .toVar();
  const contact = smoothstep(0.007, 0.094, footShape.add(0.086).abs())
    .oneMinus()
    .mul(shell)
    .toVar();
  const edge = smoothstep(-0.021, 0.18, skin).toVar();
  const tear = matchHead
    .mul(smoothstep(0.267, 0.695, y))
    .mul(smoothstep(0.098, 0.371, fold.x.add(rushes.z.mul(2.25)).sub(0.085)))
    .oneMinus()
    .toVar();
  const burning = film
    .mul(core)
    .add(shell.mul(oxygen.mul(0.558).add(0.112)))
    .add(bright.mul(0.154))
    .mul(oxygen.mul(0.981).add(0.019))
    .mul(crown)
    .toVar();
  const oxygenBand = smoothstep(
    0.071,
    0.386,
    y.add(rushes.z.mul(0.26)).add(strain.mul(0.092)),
  ).toVar();
  density.assign(
    mantle.mul(tear).mul(
      burning
        .mul(oxygenBand.mul(0.47).add(0.42))
        .add(
          blueJet
            .mul(gas)
            .mul(lighter.mul(0.209).add(0.159).add(shield.mul(0.024)))
            .mul(gap.mul(0.81).add(0.56)),
        )
        .add(contact.mul(0.077)),
    ),
  );
  density.assign(density.mul(dark.mul(0.878).oneMinus()).mul(flare.mul(0.448).add(1)));
  density.addAssign(
    mantle
      .mul(tear)
      .mul(lighter.mul(0.108).add(0.029))
      .mul(blueJet)
      .mul(smoothstep(0.08, 0.286, y).oneMinus()),
  );
  const taper = smoothstep(0.559, 0.936, y).mul(0.116).toVar();
  heat.assign(
    hot
      .mul(0.151)
      .add(0.035)
      .add(bright.mul(0.192))
      .add(edge.mul(0.092))
      .add(oxygen.mul(0.286))
      .add(shell.mul(0.095))
      .add(oxygenBand.mul(0.111))
      .sub(taper)
      .add(fold.z.mul(0.158).mul(rush))
      .add(rushes.x.mul(0.114))
      .add(surge.y.mul(0.137))
      .clamp(0, 1),
  );
  // A near-tangential path passes through a much longer length of
  // luminous gas. The view along the axis sees a short path instead.
  // Resolve this thin, fuel-rich opening even below the slice spacing.
  const sinView = k.ray.xz.length().toVar();
  const edgeAxis = vec2(k.ray.z, k.ray.x.negate()).div(sinView.max(0.0001)).toVar();
  const span = xz.sub(lean).mul(stretch).dot(edgeAxis).abs().toVar();
  const notch = matchHead
    .mul(0.046)
    .add(0.36)
    .add(shield.mul(0.021))
    .mul(
      smoothstep(
        0.066,
        shield.mul(0.027).add(0.396),
        y.add(strain.mul(0.102)).add(fold.z.mul(0.053)),
      ).oneMinus(),
    )
    .max(0)
    .toVar();
  const oxygenGap = smoothstep(notch.mul(0.089), notch.add(0.136), span)
    .oneMinus()
    .mul(smoothstep(0.067, 0.186, y))
    .mul(smoothstep(0.38, 0.487, y).oneMinus())
    .mul(smoothstep(0.22, 0.96, sinView))
    .toVar();
  const waist = smoothstep(0.223, 0.45, y).toVar();
  heat.assign(
    heat
      .add(shell.mul(0.053))
      .add(oxygen.mul(0.035))
      .add(flare.mul(0.1))
      .sub(dark.mul(0.166))
      .sub(float(0.219).sub(matchHead.mul(0.083)).mul(oxygenGap))
      .clamp(0, 1)
      .mul(gap.mul(0.945).oneMinus()),
  );
  density.assign(
    density
      .mul(gap.mul(0.347).oneMinus())
      .mul(float(0.764).sub(matchHead.mul(0.272)).mul(oxygenGap).oneMinus())
      .mul(waist.mul(0.102).add(0.88)),
  );
  blue.assign(gas.mul(lighter.mul(0.011).add(0.988)));
  flow.assign(r.oneMinus());
  veil.assign(r.negate().mul(5.49).exp().mul(mantle).mul(0.007));
};

export const gasJet: FlameKernel = (k) => {
  const { xz, phase, t, v, heat, density, flow, blue, shell, offset } = k;
  // Pressure first drives the jet out of the side of the burner. It
  // rounds the lip and turns upwards as the surrounding air is entrained.
  const flowGas = k
    .flowAt(vec3(offset, v.mul(0.44).sub(t.mul(0.276)), offset.mul(0.831).add(t.mul(0.046))))
    .sub(0.5)
    .toVar();
  const jetRipple = k
    .flowAt(
      vec3(
        phase.mul(0.142).add(xz.x.mul(0.2)),
        v.mul(0.87).sub(t.mul(0.525)),
        offset.add(xz.y.mul(0.2)),
      ),
    )
    .sub(0.5)
    .toVar();
  const surge = t
    .mul(7.77)
    .sub(v.mul(6.67))
    .sin()
    .mul(0.035)
    .add(flowGas.z.mul(0.227))
    .add(jetRipple.y.mul(0.114))
    .add(k.clock.mul(5.13).sin().mul(0.026))
    .toVar();
  const y = v.mul(surge.add(1.027).add(phase.mul(6.419).sin().mul(0.041))).toVar();
  const lip = k.tilt
    .mul(v.mul(-14.17).exp().oneMinus().mul(0.751).mul(v.oneMinus().max(0)))
    .toVar();
  const lean = lip
    .add(flowGas.xy.mul(v).mul(v.mul(0.712).add(0.284)))
    .add(jetRipple.zw.mul(0.369).mul(v).mul(v))
    .toVar();
  const crossJet = xz.sub(lean).toVar();
  const opening = crossJet.dot(k.tilt).toVar();
  const r = crossJet.dot(crossJet).add(opening.mul(0.86).mul(opening)).sqrt().toVar();
  const base = smoothstep(0.003, 0.051, y.sub(r.sub(0.225).abs().mul(0.019)))
    .mul(smoothstep(0.57, 0.991, y).oneMinus())
    .toVar();
  // A rounded fuel-rich interior and a blue edge. The aperture has
  // little motion. Most of the flutter lives outside the primary cone.
  const neck = smoothstep(0.007, 0.147, y).toVar();
  const cone = neck
    .mul(0.097)
    .add(0.309)
    .sub(y.mul(0.955))
    .add(flowGas.x.mul(0.032))
    .add(jetRipple.x.mul(0.047))
    .max(0)
    .toVar();
  const diff = r.sub(cone).abs().toVar();
  shell.assign(
    smoothstep(0.003, 0.128, diff)
      .oneMinus()
      .mul(smoothstep(0.312, 0.449, y).oneMinus()),
  );
  const envelope = y
    .oneMinus()
    .max(0)
    .mul(0.523)
    .add(0.091)
    .add(flowGas.w.mul(0.089))
    .add(jetRipple.x.mul(0.173).mul(y))
    .toVar();
  const rim = smoothstep(0.013, 0.158, r.sub(envelope.mul(0.741)).abs())
    .oneMinus()
    .toVar();
  const sheath = smoothstep(-0.068, 0.217, envelope.sub(r))
    .mul(smoothstep(0.46, 0.961, y).oneMinus())
    .toVar();
  const blueCore = smoothstep(0.017, 0.341, y)
    .mul(smoothstep(0.343, 0.696, y).oneMinus())
    .toVar();
  const sinView = k.ray.xz.length().toVar();
  const edgeAxis = vec2(k.ray.z, k.ray.x.negate()).div(sinView.max(0.0001)).toVar();
  const path = crossJet.dot(edgeAxis).abs().toVar();
  const grazing = smoothstep(0.29, 1.02, sinView)
    .mul(smoothstep(0.087, 0.994, path.div(cone.add(0.046))))
    .toVar();
  const feather = smoothstep(-0.129, 0.226, flowGas.x.add(0.117).sub(jetRipple.z))
    .mul(0.5)
    .add(0.5)
    .toVar();
  const edge = shell.mul(grazing.mul(0.886).add(0.861)).mul(neck.mul(0.31).add(0.69)).toVar();
  density.assign(
    base.mul(
      edge
        .add(sheath.mul(blueCore.mul(0.173).add(0.039)))
        .add(rim.mul(jetRipple.z.mul(0.111).add(0.114)).mul(feather)),
    ),
  );
  heat.assign(
    shell
      .mul(0.672)
      .mul(grazing.mul(0.312).add(0.661))
      .add(0.104)
      .add(blueCore.mul(0.29))
      .sub(y.mul(0.19))
      .add(flowGas.x.mul(0.198))
      .add(jetRipple.w.mul(0.163))
      .clamp(0, 1),
  );
  flow.assign(sheath);
};

export const woodFire: FlameKernel = (k) => {
  const { xz, phase, t, v, heat, density, flow, blue, veil, shell, offset } = k;
  // Convect the fine folds with the same travel time as the fuel. The
  // two transverse coordinates mix faster than the long axis. Keep the
  // smallest eddies out of the vertical displacement at the tips.
  const age = v.max(0).mul(5).add(0.5329).sqrt().sub(0.73).mul(0.4).toVar();
  const advect = vec3(xz.x.mul(0.391), age.sub(t).mul(0.582), xz.y.mul(0.391)).toVar();
  advect.addAssign(vec3(offset, offset.mul(0.253), offset.mul(0.831)));
  const roll = k
    .flowAt(advect.add(vec3(t.mul(0.031), 0, t.negate().mul(0.023))))
    .sub(0.5)
    .toVar();
  const curl = k
    .flowAt(advect.mul(vec3(2.417, 1.72, 2.417)).add(roll.zwy.mul(0.255)))
    .sub(0.5)
    .toVar();
  const folds = k
    .flowAt(
      advect
        .mul(vec3(4.67, 2.487, 4.67))
        .add(curl.zyx.mul(0.149))
        .add(roll.xyz.mul(0.28)),
    )
    .sub(0.5)
    .toVar();
  // Radiative losses overtake fresh fuel near the top. Cooler pockets
  // open in the sheet before the last hot strands separate.
  const chimney = smoothstep(0.204, 0.872, v).toVar();
  const shear = smoothstep(0.022, 0.49, v).mul(1.049).add(0.428).toVar();
  const q = vec3(xz.x.mul(0.5).add(0.5), v, xz.y.mul(0.5).add(0.5)).toVar();
  const warp = roll.xyz
    .mul(0.341)
    .add(curl.zxy.mul(0.139))
    .add(folds.zxy.mul(0.041))
    .mul(shear)
    .toVar();
  q.addAssign(warp.mul(vec3(1, 0.613, 1)));
  q.x.addAssign(phase.mul(3.1).add(age.mul(7.61)).sub(t.mul(7.61)).sin().mul(v).mul(0.042));
  q.z.addAssign(phase.mul(1.72).add(age.mul(6.37)).sub(t.mul(6.37)).cos().mul(v).mul(0.043));
  q.y.assign(q.y.max(0.008));
  q.z.assign(k.history.add(q.z.clamp(k.margin, k.margin.oneMinus())).div(k.layers));
  const parcel = k.fuelAt(q).rg.toVar();
  const mixture = parcel.r
    .mul(curl.w.mul(0.937).add(1).add(folds.w.mul(0.519)).add(roll.w.mul(0.47)))
    .toVar();
  const oxygen = parcel.g
    .add(roll.w.mul(0.257))
    .add(curl.y.mul(0.126))
    .add(folds.x.mul(0.071))
    .toVar();
  const bottom = smoothstep(0, 0.072, v.add(curl.x.mul(0.027))).toVar();
  const gate = bottom
    .mul(smoothstep(0.786, 0.985, v).oneMinus())
    .mul(smoothstep(0.729, 0.989, xz.length()).oneMinus())
    .toVar();
  // Integrate a narrow reaction layer between consecutive scalar
  // samples. The difference of the antiderivatives also covers crossings
  // entirely between samples. No jitter, staircase or camera history.
  const gas = mixture.toVar();
  const shallow = smoothstep(
    -0.19,
    0.25,
    curl.w.mul(0.78).add(folds.w.mul(0.31)).sub(roll.y.mul(0.74)),
  ).toVar();
  const surface = v
    .mul(0.093)
    .add(0.155)
    .add(roll.z.mul(0.059))
    .add(chimney.mul(float(0.071).sub(shallow.mul(0.054))))
    .toVar();
  const front = gas.sub(surface).toVar();
  const band = smoothstep(0.076, 0.65, v).mul(0.007).add(0.019).toVar();
  const here = front.mul(inverseSqrt(front.mul(front).add(band.mul(band)))).toVar();
  const old = k.previous.x.toVar();
  const last = k.previous.toVar();
  k.previous.assign(vec4(front, here, gas, oxygen));
  If(k.index.equal(0), () => {
    Continue();
  });
  const diff = front.sub(old).abs().toVar();
  const sheet = band.mul(here.sub(last.y).abs()).div(diff.max(0.00001)).toVar();
  const tangent = float(1)
    .div(front.mul(front).div(band.mul(band)).add(1))
    .toVar();
  sheet.assign(mix(tangent.mul(tangent.sqrt()), sheet, smoothstep(0, 0.002, diff)));
  // Suppress the small analytic tail in empty voxels. Without this
  // gate the integral colours the whole bounding box behind a flame.
  sheet.mulAssign(smoothstep(0.002, 0.059, gas.max(last.z)));
  const localGas = gas.add(last.z).mul(0.5).toVar();
  const fresh = oxygen.add(last.w).mul(0.5).toVar();
  const flash = smoothstep(
    0.478,
    0.957,
    fresh
      .add(curl.x.mul(0.582))
      .add(roll.w.mul(0.47))
      .add(folds.x.mul(0.097))
      .sub(v.mul(0.064))
      .sub(chimney.mul(0.092)),
  ).toVar();
  const reactive = smoothstep(0.023, 0.224, localGas.sub(v.mul(0.11))).toVar();
  const rich = smoothstep(0.25, 0.579, localGas).toVar();
  const corona = smoothstep(0.013, 0.133, localGas.sub(0.39).sub(roll.y.mul(0.11)).abs())
    .oneMinus()
    .toVar();
  const oxygenDebt = smoothstep(0.541, 0.749, localGas).toVar();
  const mantle = reactive.mul(oxygenDebt.mul(0.71).oneMinus()).toVar();
  shell.assign(sheet);
  const bright = mantle
    .mul(flash.mul(0.107).add(0.011))
    .add(corona.mul(flash.mul(0.078).add(0.043)))
    .toVar();
  density.assign(
    gate
      .mul(sheet.mul(flash.mul(4.76).add(1.29)).add(bright))
      .mul(chimney.mul(float(0.719).sub(shallow.mul(0.339))).oneMinus()),
  );
  heat.assign(
    reactive
      .mul(0.153)
      .add(0.063)
      .add(rich.mul(0.171))
      .add(sheet.mul(0.215))
      .add(corona.mul(0.187))
      .add(flash.mul(0.589))
      .sub(v.mul(0.229))
      .add(curl.z.mul(0.371))
      .sub(chimney.mul(0.115))
      .clamp(0, 1),
  );
  flow.assign(mixture);
  veil.assign(gate.mul(reactive).mul(0.004));
  blue.assign(
    smoothstep(0.016, 0.099, v)
      .oneMinus()
      .mul(rich.oneMinus())
      .mul(smoothstep(0, 0.24, roll.w.add(0.172)))
      .mul(0.37),
  );
};

// At city-block scale a crown and its lee-side plume must read as one
// advancing front. Share the low-frequency gust across cells and reserve
// fine folds for close-range wood. The wider reaction band is deliberate.
export const fireFront: FlameKernel = (k) => {
  const { xz, phase, power, t, v, heat, density, flow, veil, shell, offset } = k;
  // Contract the footprint of a weak, short-lived tongue with its
  // height. This keeps small ignitions attached to one opening or limb.
  xz.assign(xz.div(power.min(1).sqrt().mul(0.554).add(0.446)));
  const lag = v.max(0).mul(3.976).add(0.4225).sqrt().sub(0.65).mul(0.697).toVar();
  const gust = k.clock.mul(2.081).sub(lag.mul(3.59)).toVar();
  const loft = smoothstep(0.058, 0.746, v).toVar();
  // A pair of lobes competes for the same fuel. Bend the contact sheet
  // around the hotter one and let the next pulse break through elsewhere.
  const release = t.sub(lag).toVar();
  const q = vec3(xz.x.mul(0.297), release.negate().mul(0.592), xz.y.mul(0.297))
    .add(vec3(offset, 0, offset.mul(0.66)))
    .toVar();
  const a = k
    .flowAt(q.mul(0.565).add(vec3(t.mul(0.039), 0, t.mul(0.026))))
    .sub(0.5)
    .toVar();
  const b = k
    .flowAt(q.mul(vec3(1.34, 1.05, 1.34)).add(a.zxy.mul(0.213)))
    .sub(0.5)
    .toVar();
  const c = k
    .flowAt(
      q
        .mul(vec3(2.94, 1.88, 2.94))
        .add(a.wyx.mul(0.251))
        .add(b.xyz.mul(0.166)),
    )
    .sub(0.5)
    .toVar();
  const deflect = vec2(gust.sin(), gust.mul(0.861).cos())
    .mul(v)
    .mul(0.22)
    .add(a.xy.mul(v.mul(1.398).add(0.421)))
    .add(b.xz.mul(loft.mul(0.348).add(0.244)))
    .toVar();
  const u = xz.add(deflect).add(c.zw.mul(0.138)).toVar();
  const axis = vec2(phase.cos(), phase.sin()).toVar();
  const p = vec2(u.dot(axis), u.dot(vec2(axis.y.negate(), axis.x))).toVar();
  const swell = phase
    .mul(1.38)
    .add(release.mul(5.011))
    .sin()
    .mul(0.489)
    .add(phase.add(release.mul(9.13)).sin().mul(0.354))
    .add(a.z.mul(1.146))
    .toVar();
  const thick = phase.mul(0.927).fract().mul(0.997).add(0.837).toVar();
  const span = float(0.279).sub(v.mul(0.091)).add(a.z.mul(0.15)).toVar();
  const billow = swell.mul(0.147).add(b.z.mul(0.163)).toVar();
  const core = float(0.347)
    .sub(p.add(vec2(span, 0.081)).mul(vec2(0.746, thick)).length())
    .sub(v.mul(0.452))
    .add(billow)
    .toVar();
  const wing = float(0.316)
    .sub(p.sub(vec2(span, 0.047)).mul(vec2(0.793, 1.027)).length())
    .sub(v.mul(0.49))
    .sub(billow.mul(0.814))
    .toVar();
  const seam = float(0.271)
    .sub(
      p.y
        .add(p.x.mul(5.8).add(release.mul(4.17)).add(phase).sin().mul(0.181))
        .sub(a.x.mul(0.33))
        .abs(),
    )
    .sub(p.x.abs().mul(0.529))
    .sub(v.mul(0.443))
    .toVar();
  // A crest rolls out and pinches off as the air between gusts rises.
  // Leave quiet gaps on the lee side instead of a forest of sharp peaks.
  const pulse = phase
    .mul(3.746)
    .add(release.mul(8.381))
    .sin()
    .mul(0.51)
    .add(release.mul(3.43).add(phase).cos().mul(0.36))
    .sub(a.x)
    .toVar();
  const neck = loft
    .mul(pulse.mul(0.135).add(b.w.mul(0.421)).sub(v.sub(0.33).max(0).mul(0.169)))
    .toVar();
  const body = seam
    .max(core.max(wing))
    .add(a.w.mul(0.361))
    .add(b.y.mul(0.384))
    .add(c.x.mul(0.219))
    .add(neck)
    .toVar();
  const base = smoothstep(0.001, 0.131, v.add(b.w.mul(0.054))).toVar();
  const mask = smoothstep(0.667, 0.992, xz.length())
    .oneMinus()
    .mul(smoothstep(0.694, 0.99, v).oneMinus())
    .mul(base)
    .toVar();
  const tongue = smoothstep(-0.041, 0.103, body).toVar();
  shell.assign(smoothstep(0.006, 0.057, body.sub(0.027).add(b.w.mul(0.136)).abs()).oneMinus());
  const luminance = smoothstep(
    -0.125,
    0.214,
    a.z.add(b.w.mul(0.84)).add(c.y.mul(0.57)).sub(v.mul(0.044)),
  ).toVar();
  const foldLight = smoothstep(0.009, 0.058, body.sub(0.129).add(c.z.mul(0.239)).abs())
    .oneMinus()
    .toVar();
  const rich = smoothstep(0.138, 0.336, body).toVar();
  density.assign(
    mask.mul(
      tongue
        .mul(luminance.mul(0.149).add(0.049))
        .mul(rich.mul(0.71).oneMinus())
        .add(shell.mul(luminance.mul(1.021).add(0.226)))
        .add(foldLight.mul(0.466)),
    ),
  );
  heat.assign(
    smoothstep(-0.09, 0.24, body)
      .mul(0.528)
      .add(0.065)
      .add(shell.mul(0.177))
      .add(foldLight.mul(0.171))
      .add(luminance.mul(0.222))
      .add(a.z.mul(0.387))
      .add(c.y.mul(0.171))
      .sub(v.mul(0.221))
      .clamp(0, 1),
  );
  flow.assign(body.add(0.5));
  veil.assign(mask.mul(tongue).mul(0.022));
};

export const fireJet: FlameKernel = (k) => {
  const { h, xz, power, t, v, heat, density, flow, blue, veil, shell, offset } = k;
  // A pair of relatively steady burner jets and a much larger,
  // intermittent breath. A faster centre entrains cooler air along
  // its boundary. Torn sheets lag behind the pressure pulse.
  const blast = k.style.toVar();
  const radius = xz.length().toVar();
  const shear = blast
    .mul(0.37)
    .add(0.63)
    .mul(smoothstep(0.06, 0.68, radius))
    .toVar();
  // Reconstruct the fuel column from four successive valve readings.
  // The leading flame curls back at the rim. At cutoff the detached
  // sleeve travels onward even after the inlet is dark.
  const transit = h
    .mul(h.mul(0.301).add(0.783).add(shear.mul(0.357)))
    .clamp(0, 1)
    .mul(3)
    .toVar();
  const supply = mix(k.feed.x, k.feed.y, smoothstep(0, 1, transit)).toVar();
  supply.assign(mix(supply, k.feed.z, smoothstep(1, 2, transit)));
  supply.assign(mix(supply, k.feed.w, smoothstep(2, 3, transit)));
  const pilot = blast
    .oneMinus()
    .mul(smoothstep(0.096, 0.548, power.mul(supply)).oneMinus())
    .toVar();
  v.assign(v.div(power.sqrt().mul(0.31).add(0.69).mul(pilot.mul(0.842).oneMinus())));
  power.mulAssign(supply.add(pilot.mul(0.086)));
  const delay = v.mul(0.681).add(v.mul(0.27).mul(v)).mul(shear.mul(0.61).add(1)).toVar();
  const convect = t.sub(delay).toVar();
  const pulse = convect
    .mul(7.31)
    .add(convect.mul(4.316).sin().mul(0.53))
    .sin()
    .add(convect.mul(12.74).add(offset).sin().mul(0.437))
    .toVar();
  const knot = convect
    .mul(11.13)
    .add(convect.mul(2.71).sin())
    .sin()
    .mul(0.34)
    .add(0.48)
    .add(convect.mul(5.36).sin().mul(0.18))
    .toVar();
  const q = vec3(xz.x.mul(0.625), delay.sub(t.mul(0.84)), xz.y.mul(0.624))
    .add(vec3(offset))
    .toVar();
  const eddy = k.flowAt(q.mul(0.56)).sub(0.5).toVar();
  const tendril = k
    .flowAt(q.mul(1.182).add(eddy.yzx.mul(0.391)))
    .sub(0.5)
    .toVar();
  const detailJet = k
    .flowAt(
      q
        .mul(vec3(3.84, 2.38, 3.84))
        .add(tendril.xzy.mul(0.16))
        .add(eddy.zyx.mul(0.41)),
    )
    .sub(0.5)
    .toVar();
  const micro = detailJet.g.toVar();
  const section = xz
    .add(eddy.xy.mul(v).mul(0.83))
    .add(tendril.zy.mul(0.26).mul(v))
    .add(vec2(blast.mul(v).mul(v).mul(0.394), 0))
    .toVar();
  section.addAssign(
    vec2(convect.mul(7.13).sin().mul(0.107), convect.mul(4.73).cos().mul(0.076)).mul(blast).mul(v),
  );
  const d = section.length().toVar();
  const mouth = mix(float(0.161), 0.122, blast)
    .add(smoothstep(0.001, 0.69, v).mul(blast.mul(0.154).add(0.33)))
    .add(pulse.mul(v.mul(0.113).add(0.012)).mul(blast))
    .toVar();
  mouth.assign(mouth.mul(knot.mul(0.242).add(0.869)).mul(supply.mul(0.286).add(0.72)));
  const noise = eddy.w.add(tendril.z.mul(0.581)).add(micro.mul(0.232)).toVar();
  const f = mouth.sub(d).add(v.mul(1.49).add(0.079).mul(noise)).toVar();
  f.addAssign(
    blast
      .mul(v.mul(0.291).add(0.056))
      .mul(tendril.x.add(detailJet.w.mul(0.53)))
      .mul(knot),
  );
  const tail = smoothstep(0.355, 1.04, v.add(noise.mul(0.145)))
    .oneMinus()
    .toVar();
  const base = smoothstep(0.681, 0.991, radius)
    .oneMinus()
    .mul(smoothstep(0, 0.027, v))
    .toVar();
  const layer = f.sub(0.029).toVar();
  const primitive = layer.mul(inverseSqrt(layer.mul(layer).add(0.001764))).toVar();
  const last = k.previous.toVar();
  k.previous.assign(vec4(layer, primitive, 0, 0));
  If(k.index.equal(0), () => {
    Continue();
  });
  const diff = layer.sub(last.x).abs().toVar();
  const area = primitive.sub(last.y).abs().mul(0.042).div(diff.max(0.00001)).toVar();
  const tangent = float(1).div(layer.mul(566.89).mul(layer).add(1)).toVar();
  shell.assign(
    mix(tangent.mul(tangent.sqrt()), area, smoothstep(0, 0.002, diff)).mul(
      smoothstep(-0.097, -0.02, f),
    ),
  );
  const seam = smoothstep(0.008, 0.127, f.sub(0.193).abs()).oneMinus().toVar();
  const ignition = eddy.w
    .add(tendril.y.mul(0.78))
    .add(micro.mul(0.482))
    .add(detailJet.w.mul(0.26))
    .toVar();
  const entrainment = smoothstep(-0.184, 0.257, ignition.add(pulse.mul(0.076))).toVar();
  const lean = smoothstep(0.011, 0.214, f)
    .mul(smoothstep(0.21, 0.57, f).mul(0.84).oneMinus())
    .toVar();
  const core = smoothstep(0.04, 0.19, d)
    .oneMinus()
    .mul(smoothstep(0.091, 0.54, v).oneMinus())
    .toVar();
  density.assign(
    lean
      .mul(entrainment.mul(0.437).add(0.294))
      .add(shell.mul(knot.mul(0.66).add(1.421)))
      .add(seam.mul(0.441))
      .add(core.mul(0.386)),
  );
  density.assign(
    density
      .mul(tail)
      .mul(base)
      .mul(
        blast
          .mul(0.951)
          .mul(entrainment.oneMinus())
          .mul(smoothstep(0.021, 0.186, v))
          .oneMinus(),
      ),
  );
  heat.assign(
    knot
      .mul(0.11)
      .add(0.128)
      .add(core.mul(0.427))
      .add(shell.mul(0.251))
      .add(tail.mul(0.413))
      .add(micro.mul(0.24))
      .add(tendril.y.mul(0.49))
      .add(entrainment.mul(0.221))
      .sub(v.mul(0.644))
      .sub(blast.mul(0.16))
      .clamp(0, 1),
  );
  blue.assign(
    smoothstep(0.022, float(0.294).sub(blast.mul(0.18)).add(eddy.w.mul(0.081)), v)
      .oneMinus()
      .mul(float(0.968).sub(blast.mul(0.749))),
  );
  density.assign(
    density.mul(mix(float(1), 2.4, pilot)).mul(pilot.mul(smoothstep(0.039, 0.213, d)).oneMinus()),
  );
  blue.assign(mix(blue, 0.98, pilot));
  veil.assign(core.mul(base).mul(0.008));
  flow.assign(eddy.w.add(0.5));
};

export const witchfire: FlameKernel = (k) => {
  const { xz, t, v, heat, density, flow, veil, shell, offset } = k;
  // A crest travels up each braid from the lens. One arm narrows as
  // the other opens. Both share the timing of the turning armillary.
  const born = k.clock.sub(v.mul(v.mul(0.213).add(0.624))).toVar();
  const crest = born.mul(4.673).add(born.mul(1.389).sin().mul(0.783)).sin().toVar();
  const charge = crest.mul(0.5).add(0.5).toVar();
  const angle = t
    .mul(3.86)
    .sub(v.mul(10.51))
    .add(v.mul(5.3).sub(t.mul(2.7)).sin().mul(0.65))
    .add(crest.mul(0.573))
    .toVar();
  const arm = v
    .mul(Math.PI)
    .sin()
    .mul(crest.mul(0.102).add(0.332))
    .add(0.096)
    .mul(v.mul(0.72).oneMinus())
    .toVar();
  const orbit = vec2(angle.cos(), angle.sin()).mul(arm).toVar();
  const q = vec3(xz.x.mul(0.423), v.mul(0.75).sub(t.mul(0.419)), xz.y.mul(0.427))
    .add(vec3(offset))
    .toVar();
  const curl = k.flowAt(q).sub(0.5).toVar();
  const fil = k
    .flowAt(q.mul(2.62).add(curl.xyz.mul(0.291)))
    .sub(0.5)
    .toVar();
  const p = xz.add(curl.xz.mul(0.529)).add(fil.zy.mul(0.142)).toVar();
  const sideA = p.sub(orbit).length().add(crest.mul(0.046)).toVar();
  const sideB = p.add(orbit).length().sub(crest.mul(0.046)).toVar();
  const dist = sideA.min(sideB).toVar();
  const radius = p.length().toVar();
  const f = dist.add(v.mul(0.214)).sub(0.256).add(curl.w.mul(0.241)).add(fil.y.mul(0.094)).toVar();
  const fade = smoothstep(0, 0.136, v)
    .mul(smoothstep(0.69, 0.999, v).oneMinus())
    .mul(smoothstep(0.762, 0.989, xz.length()).oneMinus())
    .toVar();
  const primitive = f.mul(inverseSqrt(f.mul(f).add(0.001089))).toVar();
  const last = k.previous.toVar();
  k.previous.assign(vec4(f, primitive, 0, 0));
  If(k.index.equal(0), () => {
    Continue();
  });
  const diff = f.sub(last.x).abs().toVar();
  const area = primitive.sub(last.y).abs().mul(0.033).div(diff.max(0.00001)).toVar();
  const tangent = float(1).div(f.mul(918.27).mul(f).add(1)).toVar();
  shell.assign(mix(tangent.mul(tangent.sqrt()), area, smoothstep(0, 0.002, diff)).mul(fade));
  const spark = smoothstep(-0.214, 0.192, curl.x.add(fil.z.mul(0.76))).toVar();
  const filament = smoothstep(0.02, 0.076, f.add(0.063).abs()).oneMinus().toVar();
  density.assign(
    shell
      .mul(spark.mul(0.71).add(0.52).add(charge.mul(0.259)))
      .add(smoothstep(-0.166, 0.021, f).oneMinus().mul(0.118).mul(fade)),
  );
  density.addAssign(filament.mul(fade).mul(charge.pow(3)).mul(0.463));
  heat.assign(
    shell
      .mul(0.378)
      .add(0.006)
      .add(curl.y.mul(0.69))
      .add(radius.oneMinus().mul(0.528))
      .sub(v.mul(0.48))
      .add(spark.mul(0.297))
      .add(charge.mul(0.151))
      .clamp(0, 1),
  );
  veil.assign(radius.negate().mul(4.32).exp().mul(fade).mul(0.068));
  flow.assign(curl.y.add(0.5));
};

export const weldingArc: FlameKernel = (k) => {
  const { h, xz, t, heat, density, flow, blue, shell } = k;
  // The white point of contact is at the surface. The surrounding
  // violet-blue lobe is wider and runs only part way to the nozzle.
  const pulse = t.mul(16.19).sin().mul(0.057).add(0.93).add(t.mul(9.21).cos().mul(0.047)).toVar();
  const p = xz.add(vec2(float(0.062).sub(h.mul(0.336)), t.mul(21.27).sin().mul(0.016))).toVar();
  const r = vec3(p.x, h.sub(0.079).mul(2.87), p.y).length().toVar();
  const pool = r.negate().mul(r).mul(16.7).exp().toVar();
  const discharge = r.negate().mul(5.49).exp().toVar();
  const haze = r
    .negate()
    .mul(2.98)
    .exp()
    .mul(smoothstep(0.57, 0.981, xz.length()).oneMinus())
    .toVar();
  density.assign(pool.mul(3.47).add(discharge.mul(1.54)).add(haze.mul(0.47)).mul(pulse));
  heat.assign(smoothstep(0.012, 0.769, discharge.add(pool.mul(0.739))).mul(pulse));
  shell.assign(haze);
  flow.assign(density);
};

/** Palette, ignition mask and extinction shared by every flame kernel. */
export function flameTransfer(
  k: IFlameScope,
  blueTint: (tint: V3, heat: F, blue: F) => V3,
): { readonly alpha: F; readonly radiance: V3 } {
  const { h, power, heat, density, flow, blue, veil } = k;
  const influence = smoothstep(0, 0.36, power).mul(power.mul(0.31).add(0.69)).toVar();
  If(k.base.greaterThan(-0.2).or(k.tip.lessThan(1.09)), () => {
    const roll = h.add(flow.sub(0.4).mul(0.061)).add(heat.sub(0.51).mul(0.036)).toVar();
    influence.assign(
      influence
        .mul(smoothstep(k.base.sub(0.09), k.base.add(0.105), roll))
        .mul(smoothstep(k.tip.sub(0.15), k.tip.add(0.09), roll).oneMinus()),
    );
  });
  const tint = mix(k.edge, k.body, smoothstep(0, 0.55, heat)).toVar();
  tint.assign(mix(tint, k.core, smoothstep(0.47, 1, heat).pow(1.6)));
  tint.assign(blueTint(tint, heat, blue));
  const alpha = k.opticalStep
    .negate()
    .mul(density.add(veil))
    .mul(influence)
    .exp()
    .oneMinus()
    .toVar();
  const radiance = tint.mul(heat.mul(0.77).add(0.58)).mul(power.mul(0.3).add(0.7)).toVar();
  return { alpha, radiance };
}
