// Ported from FireyJS src/exhaust.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors). GLSL transliterated to TSL.
import { If, atan, float, inverseSqrt, mix, smoothstep, step, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** What an exhaust kernel reads and writes for one sample along the view ray. */
export interface IExhaustScope {
  /** Transverse position, -1 to 1, and its length. */
  readonly p: Node<"vec2">;
  readonly radius: F;
  /** Distance from the exit plane, 0 to 1. */
  readonly y: F;
  readonly ray: V3;
  /** Length of the ray interval that this sample stands for. */
  readonly segment: F;
  readonly stretch: F;
  readonly throttle: F;
  readonly phase: F;
  readonly t: F;
  readonly shear: V4;
  readonly vortices: V4;
  readonly detailEddy: V4;
  readonly noise: F;
  readonly gate: F;
  /** Ambient pressure, 0 in vacuum to 1 at sea level. */
  readonly pressure: F;
  readonly natural: F;
  readonly swell: F;
  readonly surge: F;
  readonly edge: V3;
  readonly body: V3;
  readonly core: V3;
  /** Outputs. */
  readonly density: F;
  readonly energy: F;
  readonly shock: F;
  readonly skirt: F;
  readonly aperture: F;
  readonly tint: V3;
  flowAt(p: V3): V4;
}

export type ExhaustKernel = (k: IExhaustScope) => void;

export const supersonic =
  (methane: boolean): ExhaustKernel =>
  (k) => {
    const fuel = float(methane ? 1 : 0);
    const {
      p,
      radius,
      y,
      ray,
      segment,
      stretch,
      throttle,
      phase,
      t,
      shear,
      vortices,
      detailEddy,
      noise,
      gate,
      pressure,
      density,
      energy,
      shock,
      skirt,
      aperture,
      tint,
    } = k;
    // A pressure train fixed to the lip, inside a faster moving shear
    // layer. The two sides of a compression occupy different fractions
    // of the cell. Smearing each fold by its projected sample length
    // avoids a rippled moire at low angles and at reduced quality.
    const expansion = pressure.oneMinus().toVar();
    const unstable = y.mul(y.mul(0.73).add(0.27)).toVar();
    const cell = mix(float(0.174), 0.216, fuel)
      .mul(throttle.mul(0.24).add(0.81))
      .add(expansion.mul(0.108))
      .toVar();
    // The leading compression stays attached. Weak pressure waves
    // are convected through the rest of the jet, pulling the outer
    // sheet with them. High-frequency fluctuations are exposure averaged.
    const convected = t.sub(radius.mul(0.217).add(0.286).mul(y)).toVar();
    const wavelet = convected
      .mul(13.41)
      .add(convected.mul(4.77).sin().mul(1.18))
      .add(phase.mul(31.37))
      .sin()
      .toVar();
    const eddy = wavelet
      .mul(0.62)
      .add(convected.mul(21.37).sub(phase.mul(14.23)).sin().mul(0.38))
      .toVar();
    const shearPulse = eddy.mul(0.73).add(k.swell.mul(0.27)).toVar();
    const station = y.div(cell).toVar();
    const travel = station
      .mul(station.mul(0.034).add(1).sub(shearPulse.mul(0.036)).sub(k.surge.mul(0.081)))
      .add(0.03)
      .add(shear.y.mul(0.032))
      .add(unstable.mul(noise).mul(0.352))
      .toVar();
    const place = travel.fract().toVar();
    const wave = float(0.5).sub(place.mul(6.28318).cos().mul(0.5)).toVar();
    const decay = y
      .negate()
      .mul(float(2.29).sub(fuel.mul(0.39)))
      .exp()
      .toVar();
    const bell = mix(float(0.332), 0.282, fuel)
      .mul(float(0.34).sub(wave).mul(0.138).mul(decay).mul(pressure).add(1))
      .add(y.mul(mix(float(-0.121), 0.031, fuel).add(expansion.mul(0.442))))
      .toVar();
    bell.mulAssign(unstable.mul(0.092).add(0.013).mul(shearPulse).add(1).add(k.surge.mul(0.049)));
    aperture.assign(bell);
    const u = p
      .add(
        unstable
          .mul(0.185)
          .add(0.012)
          .mul(shear.xw.add(vortices.xy.mul(0.47))),
      )
      .toVar();
    const normalized = u.length().div(bell).toVar();
    const mantle = normalized
      .add(noise.mul(unstable.mul(1.41).add(0.043)))
      .add(detailEddy.y.mul(unstable.mul(0.39).add(0.018)))
      .toVar();
    const spine = normalized.negate().mul(normalized).mul(4.67).exp().toVar();
    const core = smoothstep(0.35, 1, mantle).oneMinus().mul(y.negate().mul(2.39).exp()).toVar();
    const outer = smoothstep(0.86, unstable.mul(0.52).add(1.1), mantle).oneMinus().toVar();
    const lean = place.sub(0.584).toVar();
    const axial = lean
      .abs()
      .mul(mix(float(1.712), 2.404, step(0, lean)))
      .toVar();
    const blur = segment
      .mul(
        ray.xz
          .length()
          .div(bell)
          .add(ray.y.abs().div(cell.mul(stretch))),
      )
      .toVar();
    const spread = y.mul(0.189).add(0.049).add(blur.mul(0.39)).toVar();
    const foldAt = normalized.sub(axial).add(noise.mul(0.047)).div(spread).toVar();
    const fold = foldAt.negate().mul(foldAt).exp().mul(y.mul(0.16).add(0.089)).div(spread).toVar();
    const falloff = lean
      .add(0.046)
      .abs()
      .mul(mix(float(1.66), 1.31, fuel))
      .add(normalized.mul(mix(float(1.09), 1.32, fuel)))
      .toVar();
    const throat = smoothstep(0.054, blur.mul(0.12).add(0.68), falloff.add(noise.mul(0.079)))
      .oneMinus()
      .toVar();
    const disk = lean
      .sub(0.046)
      .add(normalized.mul(0.134))
      .abs()
      .negate()
      .mul(12)
      .exp()
      .mul(normalized.negate().mul(normalized).mul(1.35).exp())
      .toVar();
    const lift = mix(float(0.29), 0.262, fuel).toVar();
    shock.assign(
      fold
        .mul(lift)
        .add(throat.mul(mix(float(0.493), 0.926, fuel)))
        .add(disk.mul(mix(float(0.337), 0.104, fuel)))
        .mul(decay)
        .mul(pressure)
        .mul(smoothstep(0.63, 0.98, normalized).oneMinus()),
    );
    const layer = mantle.sub(0.909).div(unstable.mul(0.214).add(0.091)).toVar();
    const rim = layer.negate().mul(layer).exp().toVar();
    // Filaments trace individual nozzle sectors and are carried away
    // as surrounding air mixes in. No 2-D noise is attached to camera.
    const threads = k
      .flowAt(
        vec3(u.mul(3.31), phase.mul(0.83).add(y.mul(1.04)).sub(t.mul(0.527))).add(
          vortices.wxy.mul(0.081),
        ),
      )
      .sub(0.5)
      .toVar();
    const grain = threads.x.add(threads.y.mul(0.438)).mul(0.802).toVar();
    const fuelAir = grain
      .mul(0.93)
      .add(0.441)
      .add(noise.mul(0.917))
      .add(vortices.w.mul(0.56))
      .add(detailEddy.w.mul(0.29))
      .clamp(0.04, 1)
      .toVar();
    skirt.assign(
      rim.mul(
        grain
          .mul(1.76)
          .add(0.669)
          .add(noise.mul(0.77))
          .add(shearPulse.mul(0.188))
          .clamp(0.08, 1.31),
      ),
    );
    // The tight combustion wave packet is strongest in the first
    // few diameters. Afterburner light lives along the shear boundary,
    // a methalox jet has a long cyan core and shorter hot knots.
    const induction = smoothstep(0.26, 0.86, y).oneMinus().toVar();
    const natural = k.natural.toVar();
    const burning = vortices.x
      .mul(0.57)
      .add(0.37)
      .add(noise.mul(1.52))
      .add(detailEddy.y.mul(0.43))
      .clamp(0.02, 1)
      .toVar();
    const blend = smoothstep(0.081, 0.57, y).mul(outer).mul(burning).toVar();
    const stem = y
      .negate()
      .mul(15.61)
      .exp()
      .mul(smoothstep(0.73, 0.982, mantle).oneMinus())
      .toVar();
    const lip = smoothstep(0.04, 0.143, y)
      .oneMinus()
      .mul(normalized.sub(0.756).abs().negate().mul(6.26).exp())
      .toVar();
    const stream = fuelAir
      .mul(0.574)
      .add(0.373)
      .add(grain.mul(0.752))
      .add(unstable.mul(0.176).add(0.103).mul(shearPulse))
      .toVar();
    const turbulent = mix(
      float(1),
      noise.mul(1.663).add(0.827).add(detailEddy.y.mul(0.86)).clamp(0.08, 1.4),
      smoothstep(0.211, 0.78, y),
    ).toVar();
    const contact = mix(float(0.763), 0.389, fuel).toVar();
    const layerHeat = skirt
      .mul(contact)
      .add(core.mul(mix(float(0.221), 0.097, fuel)))
      .add(outer.mul(0.046))
      .toVar();
    density.assign(
      layerHeat
        .add(stem.mul(0.751))
        .add(lip.mul(grain.mul(0.59).add(0.271)))
        .mul(stream.max(0.23))
        .add(shock.mul(eddy.mul(0.118).add(0.95)))
        .add(blend.mul(mix(float(0.184), 0.439, fuel)).mul(shearPulse.mul(0.327).add(1))),
    );
    density.assign(
      density
        .mul(gate)
        .mul(mix(float(0.38), 1, induction))
        .mul(turbulent),
    );
    energy.assign(
      core
        .mul(0.12)
        .add(shock.mul(0.852))
        .add(spine.mul(0.05))
        .add(stem.mul(0.148))
        .add(fuelAir.mul(0.114))
        .add(lip.mul(0.117))
        .clamp(0, 1),
    );
    const inside = mix(k.body, k.core, smoothstep(0.17, 0.761, energy)).toVar();
    const film = mix(k.edge, k.body, skirt.mul(0.65).add(0.19)).toVar();
    tint.assign(
      mix(
        film,
        inside,
        core.mul(0.27).add(0.18).add(shock.mul(1.78)).add(spine.mul(0.28)).clamp(0, 1),
      ),
    );
    const hot = mix(vec3(6.7, 2.12, 0.667), vec3(3.43, 0.57, 0.291), fuel).toVar();
    const chem = smoothstep(0.04, 0.413, shock.add(core.mul(0.179)))
      .mul(skirt.mul(0.61).oneMinus())
      .mul(induction)
      .toVar();
    const mixHeat = fuelAir
      .mul(0.39)
      .add(0.59)
      .mul(chem)
      .mul(fuel.oneMinus())
      .add(
        smoothstep(0.12, 0.77, y.add(noise.mul(0.43)))
          .mul(burning.mul(0.58).add(0.19))
          .mul(fuel)
          .mul(skirt.mul(0.51).oneMinus()),
      )
      .clamp(0, 0.73)
      .toVar();
    tint.assign(mix(tint, hot, natural.mul(mixHeat)));
    tint.mulAssign(
      energy
        .mul(0.394)
        .add(0.501)
        .add(shock.mul(0.92))
        .add(fuelAir.mul(0.47))
        .add(grain.mul(0.32))
        .add(stem.mul(0.31))
        .add(shearPulse.mul(0.061)),
    );
  };

export const vacuumFan: ExhaustKernel = (k) => {
  const {
    p,
    radius,
    y,
    ray,
    segment,
    stretch,
    phase,
    t,
    shear,
    vortices,
    noise,
    gate,
    pressure,
    density,
    energy,
    shock,
    skirt,
    aperture,
    tint,
  } = k;
  // Geometry at the nozzle exit defines the fans. In vacuum they open
  // immediately. Weak inner and outer sheets spread apart, gas density
  // falls off and the only flicker is carried downstream from the bell.
  const fan = pressure.oneMinus().toVar();
  const release = k.surge.mul(smoothstep(0.22, 0.96, y).oneMinus()).toVar();
  const gradient = fan.mul(0.518).add(0.29).add(release.mul(0.11)).toVar();
  aperture.assign(y.mul(gradient).add(0.28));
  const u = p.add(shear.xy.mul(0.076).mul(y)).div(aperture).toVar();
  const d = u.length().toVar();
  const angle = atan(p.y, p.x.add(0.00001)).toVar();
  const age = t.sub(y.mul(0.62)).toVar();
  const shove = age
    .mul(17.82)
    .add(age.mul(7.86).sin())
    .sin()
    .mul(0.52)
    .add(k.swell.mul(0.48))
    .toVar();
  const ribbons = k
    .flowAt(vec3(u.mul(0.861), phase.mul(0.83).sub(age.mul(0.28))).add(shear.zxy.mul(0.035)))
    .sub(0.5)
    .toVar();
  const filament = ribbons.x.mul(0.652).add(ribbons.y.mul(0.661)).add(vortices.x.mul(0.18)).toVar();
  const mottling = filament.mul(1.24).add(0.65).add(noise.mul(0.65)).clamp(0.064, 1.3).toVar();
  // Match the footprint of a ray interval, especially when looking
  // into the bell. Sampling a sheet thinner than the interval produces
  // false compression rings. Preserve the integrated light of each fan.
  const normalFan = u.div(d.max(0.0001)).toVar();
  const arc = vec2(normalFan.y.negate(), normalFan.x)
    .dot(ray.xz)
    .mul(segment)
    .div(radius.max(0.015))
    .toVar();
  const modulation = arc.mul(-87).mul(arc).exp().toVar();
  const sections = angle
    .mul(17)
    .add(age.mul(1.96).sin().mul(0.84))
    .add(noise.mul(0.746))
    .cos()
    .mul(0.153)
    .add(angle.mul(29).cos().mul(0.074))
    .mul(modulation)
    .add(1)
    .toVar();
  const slopeFan = normalFan
    .dot(ray.xz)
    .mul(2)
    .sub(d.mul(gradient).mul(ray.y).div(stretch))
    .div(aperture)
    .toVar();
  const deltaFan = slopeFan.mul(segment).toVar();
  const variance = deltaFan.mul(deltaFan).mul(0.316).toVar();
  const off = d
    .add(noise.mul(0.17).add(filament.mul(0.057)).sub(shove.mul(0.038)).mul(y.add(0.137)))
    .toVar();
  const width0 = y.mul(0.233).add(0.061).toVar();
  const width1 = y.mul(0.191).add(0.132).toVar();
  const peak0 = inverseSqrt(width0.mul(width0).add(variance)).toVar();
  const peak1 = inverseSqrt(width1.mul(width1).add(variance)).toVar();
  const wall = off.sub(0.925).mul(peak0).toVar();
  const shoulder = off.sub(0.583).mul(peak1).toVar();
  skirt.assign(wall.negate().mul(wall).exp().mul(sections).mul(width0).mul(peak0));
  const plenum = shoulder.negate().mul(shoulder).exp().mul(width1).mul(peak1).toVar();
  const primary = off.negate().mul(off).mul(3.48).exp().toVar();
  const fringe = d.negate().mul(d).mul(0.93).exp().mul(mottling).mul(sections).toVar();
  const taper = y
    .negate()
    .mul(4.86)
    .exp()
    .mul(smoothstep(0.724, 1, radius).oneMinus())
    .toVar();
  const lip = smoothstep(0.31, 1, off).oneMinus().mul(y.negate().mul(25.4).exp()).toVar();
  shock.assign(
    pressure
      .mul(y.negate().mul(4.31).exp())
      .mul(smoothstep(0, 0.91, y.mul(39).cos().mul(0.5).add(0.5)))
      .mul(primary),
  );
  density.assign(
    primary
      .mul(0.281)
      .add(skirt.mul(0.473))
      .add(fringe.mul(0.157))
      .add(plenum.mul(0.367))
      .add(lip.mul(0.952))
      .add(shock)
      .mul(taper)
      .mul(gate),
  );
  density.mulAssign(mottling.mul(0.48).add(0.67).add(shove.mul(0.09)).clamp(0.4, 1.41));
  energy.assign(
    primary
      .mul(0.348)
      .add(plenum.mul(0.376))
      .add(y.negate().mul(9.72).exp().mul(0.51))
      .add(skirt.mul(0.199))
      .add(filament.mul(0.228))
      .clamp(0, 1),
  );
  tint.assign(mix(k.edge, k.body, smoothstep(0.068, 0.738, energy)));
  tint.assign(mix(tint, k.core, smoothstep(0.353, 0.982, energy.add(lip.mul(0.264))).pow(1.87)));
  tint.mulAssign(
    mottling.mul(0.362).add(0.414).add(plenum.mul(0.297)).add(lip.mul(0.362)).add(skirt.mul(0.147)),
  );
};

export const hallDischarge: ExhaustKernel = (k) => {
  const {
    p,
    y,
    ray,
    segment,
    stretch,
    phase,
    t,
    shear,
    vortices,
    noise,
    gate,
    density,
    energy,
    skirt,
    aperture,
    tint,
  } = k;
  // Rotating, diffuse excitation in the annular channel. The cathode
  // is mounted above the outer ring. Its thin jet bends towards the
  // main discharge while the axial core remains almost stationary.
  const turn = atan(p.y, p.x.add(0.00001)).toVar();
  const rotation = turn
    .mul(3)
    .sub(t.mul(6.64))
    .add(turn.add(t.mul(3.99)).sin().mul(1.17))
    .add(phase.mul(4.7))
    .toVar();
  const spokes = rotation
    .sub(y.mul(13))
    .sin()
    .mul(0.139)
    .add(0.83)
    .add(turn.mul(13).add(rotation.mul(1.36)).cos().mul(0.037))
    .toVar();
  const vent = vec2(-0.373, 0.101).mul(y.mul(-9.43).exp()).toVar();
  const plume = p
    .sub(vent)
    .add(shear.zw.mul(y).mul(0.096))
    .length()
    .div(y.mul(0.307).add(0.017))
    .toVar();
  const neutral = plume
    .negate()
    .mul(plume)
    .mul(1.072)
    .exp()
    .mul(y.mul(-11.89).exp())
    .mul(smoothstep(0.013, 0.029, y))
    .toVar();
  const d = p
    .add(shear.xw.mul(0.091).add(vortices.zy.mul(0.043)).mul(y))
    .length()
    .toVar();
  const nearRing = float(0.282)
    .sub(smoothstep(0, 0.32, y).mul(0.253))
    .toVar();
  const thickness = y.mul(0.486).add(0.032).toVar();
  const stepSize = segment
    .mul(ray.xz.length().mul(2).add(ray.y.abs().mul(0.61).div(stretch)))
    .toVar();
  const filtered = inverseSqrt(
    thickness.mul(thickness).add(stepSize.mul(stepSize).mul(0.278)),
  ).toVar();
  const x = d.sub(nearRing).add(noise.mul(0.061).mul(y)).mul(filtered).toVar();
  const annulus = x.negate().mul(x).mul(1.37).exp().mul(thickness).mul(filtered).toVar();
  const halo = x.negate().mul(x).mul(0.35).exp().toVar();
  const jet = d.sub(0.276).abs().negate().mul(14.31).exp().mul(y.negate().mul(12.7).exp()).toVar();
  aperture.assign(y.mul(0.249).add(0.028));
  const center = d
    .mul(inverseSqrt(aperture.mul(aperture).add(stepSize.mul(stepSize).mul(0.16))))
    .toVar();
  const beam = center.negate().mul(center).exp().toVar();
  const glow = d.negate().mul(d).mul(8.46).exp().toVar();
  skirt.assign(annulus.mul(spokes.add(noise.mul(0.278))));
  density.assign(
    skirt
      .mul(0.69)
      .add(halo.mul(0.146))
      .add(glow.mul(0.097))
      .add(jet.mul(0.211))
      .mul(y.negate().mul(12.47).exp())
      .add(beam.mul(0.855).add(glow.mul(0.083)).mul(y.negate().mul(7.61).exp()))
      .add(neutral.mul(1.86))
      .mul(gate)
      .mul(smoothstep(0.71, 0.95, d).oneMinus()),
  );
  density.mulAssign(noise.mul(0.313).add(0.964).add(vortices.z.mul(0.179)).clamp(0.54, 1.25));
  energy.assign(
    annulus
      .mul(0.62)
      .add(jet.mul(0.64))
      .add(beam.mul(0.93))
      .add(noise.mul(0.059))
      .add(neutral)
      .clamp(0, 1),
  );
  tint.assign(mix(k.edge, k.body, energy.add(beam.mul(0.43)).clamp(0, 1)));
  tint.assign(
    mix(
      tint,
      k.core,
      smoothstep(0.59, 1.14, energy.add(jet.mul(0.3))).mul(y.negate().mul(10.61).exp()),
    ),
  );
  tint.mulAssign(
    skirt.mul(0.93).add(0.48).add(jet.mul(0.63)).add(beam.mul(0.94)).add(neutral.mul(0.72)),
  );
};
