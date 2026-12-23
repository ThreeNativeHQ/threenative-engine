// Ported from FireyJS src/channel.js and src/lava-field.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors). GLSL transliterated to TSL.
import { dFdx, dFdy, distance, float, mix, smoothstep, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** What a lava surface reads for one pixel. */
export interface ILavaScope {
  /** Position in the frame of the bed. */
  readonly point: V3;
  /** Plate thickness on the flow, or minus the open sky on the banks. */
  readonly skin: F;
  /** Signed distance into the flow; negative on rock. */
  readonly stream: F;
  /** Across the channel, or the open sky on the shore of a pool. */
  readonly across: F;
  readonly slope: Node<"vec2">;
  readonly clock: F;
  readonly warmth: F;
  readonly liquid: F;
  readonly crust: F;
  readonly salt: F;
  readonly scale: F;
  readonly eye: V3;
  readonly tint: V3;
  /** Phase of the three upwellings, and their summed pressure. */
  readonly jets: V4;
  flowAt(p: V3): V4;
}

export type LavaKernel = (k: ILavaScope) => V3;

/** The hot bed, the floating skin and the bank are parts of one opaque surface. */
export const channelSurface: LavaKernel = (k) => {
  const p = k.point.toVar();
  const thick = k.skin.max(0).toVar();
  const sky = mix(k.skin.negate().max(0), 0.81, smoothstep(-0.24, 0.017, k.stream)).toVar();
  const stream = k.stream.toVar();
  const v = k.across.toVar();
  const flow = k.clock.toVar();
  const heat = k.warmth.toVar();
  const liquid = k.liquid.toVar();
  const crust = k.crust.toVar();
  const salt = k.salt.toVar();
  const scale = k.scale.toVar();
  const world = p.div(scale).toVar();
  const vx = dFdx(world).toVar();
  const vy = dFdy(world).toVar();
  const footprint = vx.length().max(vy.length()).max(0.0001).toVar();
  const sharp = smoothstep(0.002, 0.021, footprint).oneMinus().toVar();
  const bands = smoothstep(0.014, 0.071, footprint).oneMinus().toVar();
  const z = world.z.toVar();
  const transit = z
    .add(z.mul(0.96).sin().mul(0.17))
    .sub(z.mul(1.72).cos().mul(0.1))
    .sub(smoothstep(-3.78, -1.81, z).mul(0.46))
    .sub(smoothstep(0.31, 2.14, z).mul(0.492))
    .toVar();
  const chute = smoothstep(-3.52, -2.62, z)
    .mul(smoothstep(-2.61, -1.68, z).oneMinus())
    .add(smoothstep(0.44, 1.31, z).mul(smoothstep(1.34, 2.34, z).oneMinus()))
    .toVar();
  const along = transit.sub(flow.mul(1.837)).toVar();
  const lag = transit.sub(flow.mul(0.723)).toVar();
  const drag = smoothstep(0.48, 0.91, v.abs()).toVar();
  const center = vec3(v.mul(0.317), along.mul(0.155), salt).toVar();
  const margin = vec3(v.mul(0.412), lag.mul(0.184), salt.add(2.67)).toVar();
  const a = k.flowAt(center).sub(0.5).toVar();
  const b = k.flowAt(margin).sub(0.5).toVar();
  const curl = mix(a, b, drag).toVar();
  const warp = curl.xzy.mul(vec3(0.094, 0.166, 0.094)).toVar();
  const plates = k.flowAt(center.mul(2.52).add(warp)).sub(0.5).toVar();
  const clinker = k.flowAt(margin.mul(2.87).add(warp)).sub(0.5).toVar();
  const folds = mix(plates, clinker, drag).toVar();
  const frame = vec3(v.mul(2.83), along.mul(0.817), salt).toVar();
  const wall = vec3(v.mul(2.84), lag.mul(0.843), salt).toVar();
  const ridge = mix(
    k.flowAt(frame.add(folds.xyz.mul(0.48))),
    k.flowAt(wall.add(folds.xyz.mul(0.51))),
    drag,
  )
    .sub(0.5)
    .toVar();
  const grit = mix(
    k.flowAt(frame.mul(4.29).add(ridge.xyz.mul(0.46))),
    k.flowAt(wall.mul(4.26).add(ridge.zxy.mul(0.67))),
    drag,
  )
    .sub(0.5)
    .toVar();
  // A stiff lobe buckles into compressed ropes. The stretched mantle
  // is thinnest at a drop, in the slip lane and at a plate's leading rim.
  const bend = v
    .mul(0.597)
    .mul(v)
    .add(curl.x.mul(0.514))
    .add(folds.b.mul(0.136))
    .add(ridge.w.mul(0.025).mul(bands))
    .toVar();
  const crease = mix(
    along.add(bend).mul(30.43).sin(),
    lag.add(bend).mul(34.87).sin(),
    drag,
  ).toVar();
  const rope = crease
    .mul(0.5)
    .add(0.5)
    .max(0)
    .pow(2)
    .mul(bands)
    .mul(float(0.72).sub(chute.mul(0.421)))
    .mul(smoothstep(-0.285, 0.176, folds.z.add(ridge.g)))
    .toVar();
  const split = mix(plates.r, clinker.r, drag)
    .add(curl.g.mul(0.41))
    .add(ridge.x.mul(0.136))
    .abs()
    .toVar();
  const shear = smoothstep(0.017, 0.117, split).oneMinus().toVar();
  const bank = smoothstep(0.53, 1.017, v.abs()).toVar();
  const slip = smoothstep(0.016, 0.145, v.add(curl.z.mul(0.168)).abs().sub(0.70701).abs())
    .oneMinus()
    .toVar();
  const torn = curl.b
    .mul(0.629)
    .add(folds.x.mul(0.517))
    .add(ridge.b.mul(0.24).mul(bands))
    .add(grit.y.mul(0.071).mul(sharp))
    .abs()
    .toVar();
  const vein = smoothstep(0.003, footprint.mul(0.171).add(0.026), torn)
    .oneMinus()
    .mul(bands)
    .toVar();
  const thread = smoothstep(0, 0.035, ridge.b.add(folds.w.mul(0.39)).add(grit.x.mul(0.274)).abs())
    .oneMinus()
    .toVar();
  const wet = smoothstep(
    -0.046,
    0.237,
    stream.add(clinker.a.mul(0.052)).add(ridge.g.mul(0.047)),
  ).toVar();
  const freshFold = smoothstep(
    0.04,
    0.331,
    folds.b.mul(0.894).add(curl.g.mul(0.68)).add(ridge.x.mul(0.362)),
  ).toVar();
  const furrow = ridge.g
    .mul(0.745)
    .sub(ridge.w.mul(0.33))
    .add(grit.g.mul(0.144))
    .sub(folds.b.mul(0.36))
    .abs()
    .toVar();
  const skinChip = smoothstep(0.01, 0.17, furrow).mul(freshFold.mul(0.56).add(0.44)).toVar();
  const temp = thick
    .mul(0.476)
    .add(0.056)
    .add(curl.r.mul(0.248))
    .add(folds.g.mul(0.337))
    .add(ridge.r.mul(0.202).mul(bands))
    .add(grit.g.mul(0.104).mul(sharp))
    .add(bank.mul(0.091))
    .add(rope.mul(0.073))
    .add(skinChip.mul(0.198))
    .toVar();
  const rim = smoothstep(0, 0.139, temp.sub(0.34).abs()).oneMinus().toVar();
  const openSkin = smoothstep(0.14, 0.686, temp).toVar();
  const ragged = vein.mul(thread.mul(0.27).add(0.73)).add(thread.mul(0.178).mul(sharp)).toVar();
  const weakness = chute
    .mul(0.039)
    .add(slip.mul(0.149))
    .add(rim.mul(0.104).mul(ragged))
    .add(shear.mul(0.069))
    .toVar();
  const riverGlass = smoothstep(
    -0.046,
    0.204,
    curl.a
      .mul(0.628)
      .add(folds.a.mul(0.645))
      .add(ridge.w.mul(0.531).mul(bands))
      .add(grit.b.mul(0.201).mul(sharp)),
  ).toVar();
  const creaseHeat = smoothstep(
    0.004,
    footprint.mul(0.214).add(0.069),
    curl.a.mul(0.73).add(folds.a.mul(0.575)).add(ridge.r.mul(0.147)).abs(),
  )
    .oneMinus()
    .toVar();
  const cap = temp
    .sub(weakness)
    .add(crust.mul(0.273))
    .add(liquid.oneMinus().mul(0.175))
    .add(riverGlass.mul(0.121))
    .toVar();
  const breach = smoothstep(0.073, 0.428, cap).oneMinus().toVar();
  const under = openSkin
    .oneMinus()
    .mul(0.967)
    .add(0.19)
    .add(ridge.b.mul(0.139))
    .clamp(0.146, 1)
    .toVar();
  const crack = ragged
    .mul(0.465)
    .add(shear.mul(0.124))
    .add(creaseHeat.mul(0.34))
    .mul(smoothstep(0.25, 0.637, temp))
    .toVar();
  const fresh = breach
    .mul(0.776)
    .add(crack.mul(0.887))
    .add(shear.mul(0.186).add(creaseHeat.mul(0.191)).mul(under))
    .clamp(0, 1)
    .toVar();
  // A broken, opaque film rides on the exposed melt. Parallel tears
  // open at each shoulder, then close as the velocities converge.
  const skinEdge = grit.y
    .mul(0.214)
    .add(ridge.y.mul(0.482))
    .add(folds.r.mul(0.783))
    .sub(curl.b.mul(0.172))
    .abs()
    .toVar();
  const peel = smoothstep(0.011, 0.09, skinEdge)
    .mul(
      smoothstep(
        0,
        0.251,
        curl.z.mul(0.49).add(ridge.x.mul(0.858)).add(folds.a.mul(0.629)).add(grit.z.mul(0.283)),
      ),
    )
    .toVar();
  const flake = smoothstep(
    0.031,
    0.153,
    grit.x
      .mul(0.49)
      .add(folds.z.mul(0.376))
      .add(ridge.y.mul(0.856))
      .add(curl.g.mul(0.531))
      .sub(0.059),
  ).toVar();
  const foil = peel
    .mul(0.948)
    .add(flake.mul(0.477))
    .clamp(0, 1)
    .mul(bands)
    .mul(float(0.85).sub(chute.mul(0.24)))
    .toVar();
  const m = fresh
    .mul(0.912)
    .add(0.057)
    .add(slip.mul(0.218))
    .add(rim.mul(0.084))
    .mul(foil.mul(0.565).oneMinus())
    .add(creaseHeat.mul(0.107).mul(under))
    .clamp(0, 1)
    .toVar();
  const energy = wet
    .mul(m)
    .mul(smoothstep(0.09, 0.753, heat))
    .mul(crust.mul(0.235).oneMinus())
    .toVar();
  const skinCut = ridge.z
    .mul(0.628)
    .mul(bands)
    .add(0.854)
    .add(grit.r.mul(0.491).mul(sharp))
    .sub(rope.mul(0.443))
    .toVar();
  const radiance = energy.mul(skinCut.mul(0.184).add(0.816)).toVar();
  const hot = chute
    .mul(0.039)
    .add(0.379)
    .add(slip.mul(0.124))
    .sub(temp.mul(0.297))
    .add(curl.z.mul(0.523))
    .add(folds.b.mul(0.499))
    .add(ridge.y.mul(0.416).mul(bands))
    .add(grit.r.mul(0.223).mul(sharp))
    .add(shear.mul(0.182))
    .sub(rope.mul(0.113))
    .sub(skinChip.mul(0.148))
    .sub(foil.mul(0.227))
    .add(fresh.mul(0.176))
    .add(creaseHeat.mul(0.198))
    .clamp(0, 1)
    .toVar();
  const mantle = mix(
    vec3(1.134, 0.009, 0.0015),
    vec3(3.16, 0.192, 0.007),
    smoothstep(0.087, 0.635, hot),
  ).toVar();
  mantle.assign(mix(mantle, vec3(7.13, 1.893, 0.122), smoothstep(0.441, 0.984, hot).pow(1.71)));
  mantle.mulAssign(vec3(1, smoothstep(0.36, 0.976, heat).mul(energy.mul(0.73).add(0.27)), liquid));
  const emit = mantle
    .mul(radiance)
    .mul(radiance)
    .mul(fresh.mul(0.186).add(0.814))
    .mul(k.tint)
    .toVar();
  // Fixed, glassy basalt on the ledges. The relief on the mobile skin
  // uses different coordinates so surface fragments follow their raft.
  const rockPos = world
    .mul(vec3(0.147, 0.179, 0.146))
    .add(vec3(1.4, salt, 0.19))
    .toVar();
  const cliff = k.flowAt(rockPos).sub(0.5).toVar();
  const scoria = k
    .flowAt(rockPos.mul(3.79).add(cliff.xyz.mul(0.16)))
    .sub(0.5)
    .toVar();
  const chip = k
    .flowAt(rockPos.mul(13.364).add(scoria.xyz.mul(0.24)))
    .sub(0.5)
    .toVar();
  const ash = k
    .flowAt(rockPos.mul(48.22).add(scoria.xzy.mul(0.38)))
    .sub(0.5)
    .toVar();
  const breaks = cliff.y
    .add(scoria.x.mul(0.48))
    .add(chip.z.mul(0.189).mul(bands))
    .add(ash.x.mul(0.039).mul(sharp))
    .abs()
    .toVar();
  const block = smoothstep(0.017, 0.194, breaks).toVar();
  const cinder = cliff.w
    .mul(0.037)
    .add(scoria.z.mul(0.043))
    .add(chip.y.mul(0.009).mul(bands))
    .add(ash.z.mul(0.0025).mul(sharp))
    .add(block.mul(0.019))
    .toVar();
  const skin = curl.g
    .mul(0.027)
    .add(folds.g.mul(0.058))
    .add(ridge.r.mul(0.013).mul(bands))
    .add(rope.mul(0.009))
    .sub(vein.mul(0.002))
    .mul(openSkin.mul(0.654).add(0.482))
    .toVar();
  const elevation = mix(cinder, skin, wet).toVar();
  const dx = dFdx(elevation).toVar();
  const dy = dFdy(elevation).toVar();
  const normal = vec3(k.slope.x, 1, k.slope.y).normalize().toVar();
  const bx = vy.cross(normal).toVar();
  const by = normal.cross(vx).toVar();
  const det = vx.dot(bx).toVar();
  const gradient = bx
    .mul(dx)
    .add(by.mul(dy))
    .mul(det.sign().div(det.abs().max(1e-11)))
    .toVar();
  // Crinkled basalt flashes along the flow. Carry the finer tilt with
  // its plate instead of taking screen derivatives of broken seams.
  const tilt = vec3(
    ridge.y.mul(1.184).add(grit.y.mul(0.748).mul(sharp)),
    0,
    ridge.w.mul(1.046).add(grit.w.mul(0.695).mul(sharp)),
  ).toVar();
  const n = normal
    .sub(gradient.mul(mix(sharp.mul(0.203).add(0.527), sharp.mul(0.21).add(0.174), wet)))
    .add(tilt.mul(wet).mul(bands))
    .normalize()
    .toVar();
  const eye = k.eye.sub(p).normalize().toVar();
  const sun = vec3(-0.69, 0.314, -0.548).normalize().toVar();
  const diffuse = n.dot(sun).max(0).toVar();
  const glint = n.dot(sun.add(eye).normalize()).max(0).pow(16).mul(0.694).toVar();
  const charcoal = cliff.g
    .mul(0.73)
    .add(0.526)
    .add(scoria.r.mul(0.39))
    .add(chip.x.mul(0.369).mul(bands))
    .add(ash.y.mul(0.268).mul(sharp))
    .max(0.16)
    .toVar();
  const ashColor = mix(
    charcoal.mul(block.mul(0.59).add(0.41)),
    openSkin.mul(0.44).add(0.312).add(ridge.g.mul(0.46)).add(grit.x.mul(0.49).mul(sharp)),
    wet,
  ).toVar();
  const rock = vec3(0.011, 0.013, 0.024)
    .add(vec3(0.063, 0.074, 0.102).mul(diffuse))
    .mul(ashColor)
    .toVar();
  rock.addAssign(vec3(0.095, 0.106, 0.157).mul(glint).mul(wet.mul(0.647).add(0.264)).mul(ashColor));
  const pulse = z
    .mul(1.73)
    .sub(flow.mul(3.186))
    .add(cliff.y.mul(0.99))
    .sin()
    .mul(0.129)
    .add(0.823)
    .add(curl.w.mul(0.26))
    .toVar();
  const warmth = smoothstep(-1.39, 0.113, stream)
    .mul(heat)
    .mul(crust.mul(0.886).oneMinus())
    .mul(pulse)
    .toVar();
  const face = float(0.191)
    .sub(
      v
        .sign()
        .mul(0.743)
        .mul(mix(normal.x, n.x, 0.48)),
    )
    .add(n.y.mul(0.097))
    .clamp(0, 1)
    .toVar();
  const scatter = mix(
    face
      .mul(0.95)
      .add(0.143)
      .mul(block.mul(0.581).add(0.419).add(chip.z.mul(0.347).mul(bands)))
      .mul(sky.mul(0.761).add(0.239)),
    rim.mul(0.54).add(0.173).add(ragged.mul(0.239)).mul(n.z.abs().mul(0.354).add(0.48)),
    wet,
  ).toVar();
  rock.addAssign(vec3(0.316, 0.038, 0.007).mul(warmth).mul(scatter));
  const average = normal.add(n.mul(0.463)).normalize().toVar();
  const grazing = average.dot(eye).clamp(0, 1).oneMinus().toVar();
  const reflectSky = grazing.pow(3.98).mul(average.y.max(0).mul(0.79).add(0.21)).toVar();
  const sheen = vec3(0.082, 0.097, 0.113)
    .mul(reflectSky)
    .mul(wet)
    .mul(openSkin.mul(0.817).add(0.183).add(foil.mul(0.52)))
    .toVar();
  const color = rock.mul(energy.mul(0.757).oneMinus()).add(emit).add(sheen).toVar();
  const haze = smoothstep(9, 36, distance(k.eye, p).div(scale)).toVar();
  color.assign(mix(color, vec3(0.069, 0.049, 0.062), haze.mul(0.914)));
  return color;
};

/** One advected fracture field opens the glowing seams, bends the normal and sets the roughness. */
export const poolSurface: LavaKernel = (k) => {
  const p = k.point.toVar();
  const stream = k.stream.toVar();
  const flow = k.clock.toVar();
  const heat = k.warmth.toVar();
  const liquid = k.liquid.toVar();
  const crust = k.crust.toVar();
  const salt = k.salt.toVar();
  const siteScale = k.scale.toVar();
  const ground = p.xz.div(siteScale).toVar();
  const cracked = float(0).toVar();
  const crown = float(0).toVar();
  const sink = float(0).toVar();
  // Trace backwards through the rising cell, turn into a returning
  // eddy, then tear a hole in the plate as the cap collapses.
  const convection = ground
    .add(
      vec2(
        flow.mul(0.726).add(ground.y.mul(0.91)).sin(),
        flow.mul(0.59).add(ground.x.mul(1.24)).cos(),
      ).mul(0.247),
    )
    .toVar();
  for (const [i, jet] of [k.jets.x, k.jets.y, k.jets.z].entries()) {
    const vent = float(i);
    const turn = vent.mul(2.0943951).add(0.48).toVar();
    const fromVent = ground.sub(vec2(turn.cos().mul(1.42), turn.sin().mul(1.27))).toVar();
    const u = jet.toVar();
    const radius = fromVent.length().toVar();
    const r2 = fromVent.dot(fromVent).toVar();
    const rise = smoothstep(0.04, 0.44, u)
      .mul(smoothstep(0.46, 0.79, u).oneMinus())
      .toVar();
    const wash = smoothstep(0.431, 0.521, u)
      .mul(smoothstep(0.55, 0.938, u).oneMinus())
      .toVar();
    const drift = radius.sub(u.sub(0.442).mul(2.39)).toVar();
    const hoop = drift.mul(-19).mul(drift).exp().mul(wash).toVar();
    const bulge = r2.negate().mul(1.31).exp().mul(rise).toVar();
    const twist = vec2(fromVent.y.negate(), fromVent.x).toVar();
    const roll = u.mul(6.2831853).add(turn.mul(0.47)).sin().mul(0.34).toVar();
    convection.assign(
      convection
        .sub(fromVent.mul(bulge.mul(0.593).add(hoop.mul(0.326))))
        .add(twist.mul(r2.negate().mul(0.75).exp()).mul(roll)),
    );
    cracked.assign(cracked.add(hoop.mul(0.697)).add(bulge.mul(0.384)));
    crown.addAssign(r2.negate().mul(3.67).exp().mul(wash));
    sink.addAssign(
      r2
        .negate()
        .mul(9.16)
        .exp()
        .mul(smoothstep(0.504, 0.59, u))
        .mul(smoothstep(0.597, 0.761, u).oneMinus()),
    );
  }
  // A slow circulating skin is pulled apart locally by the three vents.
  // Advect coarse and fine channels with that skin, including its glints.
  const turnSkin = flow.mul(0.158).toVar();
  const sheet = vec2(
    convection.dot(vec2(turnSkin.cos(), turnSkin.sin())),
    convection.dot(vec2(turnSkin.sin().negate(), turnSkin.cos())),
  ).toVar();
  const coord = vec3(sheet.mul(vec2(0.121, 0.108)), salt.add(flow.mul(0.019))).toVar();
  const curl = k.flowAt(coord).sub(0.5).toVar();
  const foldCoord = coord.mul(1.94).add(curl.zxy.mul(0.213)).toVar();
  const plates = k.flowAt(foldCoord).sub(0.5).toVar();
  const ridges = k
    .flowAt(foldCoord.mul(2.35).add(plates.yzx.mul(0.167)))
    .sub(0.5)
    .toVar();
  const fine = k
    .flowAt(foldCoord.mul(7.42).add(ridges.xwz.mul(0.368)))
    .sub(0.5)
    .toVar();
  const ash = k
    .flowAt(foldCoord.mul(25.8).add(fine.xyz.mul(0.28)))
    .sub(0.5)
    .toVar();
  const vx = dFdx(p).toVar();
  const vy = dFdy(p).toVar();
  const footprint = vx.length().max(vy.length()).div(siteScale).max(0.0001).toVar();
  const sharp = smoothstep(0.002, 0.021, footprint).oneMinus().toVar();
  const bands = smoothstep(0.011, 0.074, footprint).oneMinus().toVar();
  const waterline = stream
    .add(ridges.g.mul(0.051))
    .add(plates.r.mul(0.073))
    .add(fine.z.mul(0.032).mul(bands))
    .toVar();
  const shape = smoothstep(0.091, 0.314, waterline).toVar();
  const coast = smoothstep(0.147, 0.827, waterline).oneMinus().toVar();
  const contact = smoothstep(0.048, 0.19, waterline.sub(0.139).abs()).oneMinus().toVar();
  const rise = crown.mul(0.801).add(cracked.mul(0.575)).sub(sink.mul(0.374)).clamp(0, 1).toVar();
  const slips = curl.b
    .mul(0.978)
    .sub(plates.g.mul(0.81))
    .add(ridges.b.mul(0.317))
    .add(fine.y.mul(0.209).mul(bands))
    .add(ash.r.mul(0.045).mul(sharp))
    .abs()
    .toVar();
  const split = smoothstep(0.014, 0.106, slips).oneMinus().toVar();
  const fold = plates.r
    .mul(0.74)
    .add(curl.r.mul(0.48))
    .sub(ridges.g.mul(0.268))
    .sub(fine.z.mul(0.119).mul(bands))
    .sub(ash.z.mul(0.037).mul(sharp))
    .abs()
    .toVar();
  const trace = smoothstep(0.002, footprint.mul(0.157).add(0.036), fold).oneMinus().toVar();
  const ripple = ridges.x
    .mul(0.69)
    .add(fine.y.mul(0.713))
    .add(ash.w.mul(0.19).mul(sharp))
    .abs()
    .toVar();
  const fineLine = smoothstep(0, 0.049, ripple).oneMinus().toVar();
  const weak = split
    .mul(
      smoothstep(-0.17, 0.23, plates.w.add(ridges.w.mul(0.33)))
        .mul(0.399)
        .add(0.601),
    )
    .toVar();
  // Thin, torn film over a glowing liquid base. Thicker rafts survive
  // a pressure pulse. Their tips close earlier than their channels.
  const mass = curl.g
    .mul(0.992)
    .add(0.057)
    .add(plates.z.mul(0.765))
    .add(ridges.w.mul(0.328))
    .add(fine.r.mul(0.139).mul(bands))
    .add(ash.w.mul(0.057).mul(sharp))
    .toVar();
  const shelf = mass.sub(split.mul(0.097)).sub(rise.mul(0.217)).add(coast.mul(0.144)).toVar();
  const rough = smoothstep(
    0.041,
    0.2,
    plates.a
      .mul(0.533)
      .add(ridges.b.mul(0.678))
      .add(fine.y.mul(0.419).mul(bands))
      .add(ash.x.mul(0.166).mul(sharp))
      .abs(),
  ).toVar();
  const scum = smoothstep(
    -0.021,
    0.116,
    curl.x
      .mul(0.374)
      .sub(plates.g.mul(0.521))
      .add(ridges.g.mul(0.432))
      .add(fine.z.mul(0.581).mul(bands))
      .add(ash.r.mul(0.252).mul(sharp)),
  ).toVar();
  const islands = rough
    .mul(0.796)
    .mul(scum)
    .add(fineLine.mul(0.223).mul(rough))
    .clamp(0, 1)
    .mul(bands)
    .toVar();
  const freeze = crust.mul(0.287).add(liquid.oneMinus().mul(0.178)).toVar();
  const cap = smoothstep(-0.243, 0.167, shelf.add(freeze).add(islands.mul(0.118))).toVar();
  const torn = trace.mul(0.465).add(fineLine.mul(0.216).mul(bands)).add(weak.mul(0.513)).toVar();
  const shear = torn.mul(0.828).add(contact.mul(0.233)).clamp(0, 1).toVar();
  const peel = islands
    .mul(0.591)
    .add(cap.mul(0.367).mul(rough))
    .add(scum.mul(0.11))
    .clamp(0, 0.946)
    .toVar();
  const lead = smoothstep(
    -0.082,
    0.041,
    plates.g
      .mul(0.832)
      .add(curl.b.mul(0.691))
      .sub(ridges.w.mul(0.433))
      .add(fine.x.mul(0.169).mul(bands)),
  ).toVar();
  const scar = plates.y
    .mul(0.932)
    .add(curl.b.mul(0.82))
    .sub(ridges.w.mul(0.463))
    .add(fine.x.mul(0.059).mul(bands))
    .abs()
    .toVar();
  const seam = smoothstep(0.008, footprint.mul(0.141).add(0.045), scar).oneMinus().toVar();
  const flake = smoothstep(0.029, 0.193, scar).mul(lead).toVar();
  const cracks = shear
    .mul(liquid.mul(0.36).add(0.41))
    .add(rise.mul(liquid).mul(0.38))
    .add(seam.mul(0.397))
    .clamp(0, 1)
    .toVar();
  const fresh = cap
    .oneMinus()
    .add(rise.mul(0.601).mul(liquid))
    .add(weak.mul(0.193))
    .add(contact.mul(0.131))
    .clamp(0, 1)
    .toVar();
  const fluid = fresh
    .mul(0.919)
    .add(0.032)
    .add(cracks.mul(0.616))
    .clamp(0, 1)
    .mul(peel.mul(0.539).oneMinus())
    .mul(flake.mul(0.43).oneMinus())
    .toVar();
  const red = smoothstep(0.087, 0.684, heat).toVar();
  const ochre = smoothstep(0.29, 0.963, heat).toVar();
  const glow = shape.mul(fluid).mul(red).mul(crust.mul(0.247).oneMinus()).toVar();
  const bright = fresh
    .mul(0.279)
    .add(0.192)
    .add(curl.b.mul(0.473))
    .sub(plates.a.mul(0.511))
    .add(ridges.b.mul(0.64))
    .add(fine.y.mul(0.331).mul(bands))
    .add(ash.x.mul(0.263).mul(sharp))
    .add(weak.mul(0.268))
    .add(trace.mul(0.163))
    .add(seam.mul(0.235))
    .add(rise.mul(0.489))
    .sub(peel.mul(0.416))
    .sub(sink.mul(0.151))
    .clamp(0, 1)
    .toVar();
  const molten = mix(
    vec3(1.337, 0.011, 0.0008),
    vec3(3.683, 0.209, 0.009),
    smoothstep(0.085, 0.629, bright),
  ).toVar();
  molten.assign(mix(molten, vec3(7.29, 1.976, 0.139), smoothstep(0.44, 0.983, bright).pow(1.82)));
  const warmth = glow.mul(glow).toVar();
  const emission = molten
    .mul(vec3(1, ochre.mul(glow.mul(0.713).add(0.287)), liquid))
    .mul(warmth)
    .mul(k.tint)
    .toVar();
  // Rock stays fixed in world space. A dark contact undercut separates
  // the glass on the lip from its softly lit faces higher on the shore.
  const wallPos = p
    .div(siteScale)
    .mul(vec3(0.143, 0.174, 0.141))
    .add(vec3(1.4, salt, 0.19))
    .toVar();
  const cliff = k.flowAt(wallPos).sub(0.5).toVar();
  const scoria = k
    .flowAt(wallPos.mul(3.727).add(cliff.xyz.mul(0.16)))
    .sub(0.5)
    .toVar();
  const chip = k
    .flowAt(wallPos.mul(12.297).add(scoria.xyz.mul(0.217)))
    .sub(0.5)
    .toVar();
  const cinder = k
    .flowAt(wallPos.mul(44.84).add(scoria.xzy.mul(0.38)))
    .sub(0.5)
    .toVar();
  const fault = cliff.y
    .add(scoria.x.mul(0.521))
    .add(chip.z.mul(0.167).mul(bands))
    .add(cinder.x.mul(0.045).mul(sharp))
    .abs()
    .toVar();
  const block = smoothstep(0.021, 0.182, fault).toVar();
  const stone = cliff.w
    .mul(0.044)
    .add(scoria.z.mul(0.061))
    .add(chip.y.mul(0.012).mul(bands))
    .add(cinder.z.mul(0.0025).mul(sharp))
    .add(block.mul(0.021))
    .toVar();
  const skin = curl.z
    .mul(0.021)
    .add(plates.z.mul(0.037))
    .add(ridges.w.mul(0.012))
    .add(fine.r.mul(0.003).mul(bands))
    .toVar();
  const relief = mix(stone, skin, shape).toVar();
  const dx = dFdx(relief).toVar();
  const dy = dFdy(relief).toVar();
  const baseN = vec3(k.slope.x, 1, k.slope.y).normalize().toVar();
  const bx = vy.cross(baseN).toVar();
  const by = baseN.cross(vx).toVar();
  const det = vx.dot(bx).toVar();
  const grad = bx
    .mul(dx)
    .add(by.mul(dy))
    .mul(det.sign().mul(siteScale).div(det.abs().max(1e-11)))
    .toVar();
  const tilt = vec3(
    ridges.y.add(fine.y.mul(0.729).mul(bands)),
    0,
    ridges.w.add(fine.w.mul(0.746).mul(bands)),
  ).toVar();
  const n = baseN
    .sub(grad.mul(mix(sharp.mul(0.152).add(0.591), 0.324, shape)))
    .add(
      tilt
        .mul(shape)
        .mul(mix(float(0.45), 1.06, cap))
        .mul(bands),
    )
    .normalize()
    .toVar();
  const eye = k.eye.sub(p).normalize().toVar();
  const sun = vec3(-0.72, 0.383, -0.41).normalize().toVar();
  const diffuse = n.dot(sun).max(0).toVar();
  const glint = n.dot(sun.add(eye).normalize()).max(0).pow(17).toVar();
  const soot = cliff.g
    .mul(0.766)
    .add(0.55)
    .add(scoria.r.mul(0.411))
    .add(chip.x.mul(0.337).mul(bands))
    .add(cinder.y.mul(0.251).mul(sharp))
    .max(0.12)
    .toVar();
  const ashColor = mix(
    soot.mul(block.mul(0.584).add(0.416)),
    cap
      .mul(0.236)
      .add(0.239)
      .sub(flake.mul(0.113))
      .add(ridges.y.mul(0.498))
      .add(fine.w.mul(0.411).mul(bands)),
    shape,
  ).toVar();
  const rock = vec3(0.009, 0.011, 0.022)
    .add(vec3(0.056, 0.067, 0.097).mul(diffuse))
    .mul(ashColor)
    .toVar();
  rock.addAssign(
    vec3(0.099, 0.112, 0.156).mul(glint).mul(shape.mul(0.558).add(0.246)).mul(ashColor),
  );
  const aim = vec3(0.12, 0.49, -0.138).sub(p.div(siteScale)).normalize().toVar();
  const facing = aim
    .dot(mix(baseN, n, 0.384).normalize())
    .max(0)
    .toVar();
  const shade = k.across
    .mul(0.921)
    .add(0.079)
    .mul(block.mul(0.37).add(0.63).add(chip.x.mul(0.322).mul(bands)))
    .toVar();
  const edge = smoothstep(-2.01, 0.31, stream).toVar();
  const flicker = cliff.w
    .mul(0.162)
    .add(0.76)
    .add(curl.y.mul(0.213))
    .add(flow.mul(2.35).add(ground.y).add(ground.x.mul(1.656)).sin().mul(0.116))
    .add(k.jets.w.sub(0.29).mul(0.57))
    .toVar();
  const spill = edge.mul(red).mul(crust.mul(0.914).oneMinus()).mul(flicker).toVar();
  const scatter = mix(
    facing.mul(0.873).add(0.091).mul(shade),
    cracks.mul(0.292).add(0.044).add(rise.mul(0.191)).mul(rough.mul(0.44).add(0.65)),
    shape,
  ).toVar();
  const spec = n.dot(aim.add(eye).normalize()).max(0).pow(13.1).toVar();
  rock.addAssign(
    vec3(0.367, 0.042, 0.006)
      .mul(spill)
      .mul(scatter.add(spec.mul(0.41).mul(shade))),
  );
  const average = baseN.add(n.mul(0.428)).normalize().toVar();
  const grazing = average.dot(eye).clamp(0, 1).oneMinus().toVar();
  const sheen = vec3(0.052, 0.064, 0.079)
    .mul(grazing.pow(3.8))
    .mul(shape)
    .mul(cap.mul(0.591).add(0.236).add(islands.mul(0.294)).add(flake.mul(0.477)))
    .toVar();
  const color = rock.mul(glow.mul(0.743).oneMinus()).add(emission).add(sheen).toVar();
  const haze = smoothstep(8, 24, distance(k.eye, p).div(siteScale)).toVar();
  color.assign(
    mix(color, vec3(0.014, 0.012, 0.02).add(vec3(0.081, 0.017, 0.007).mul(red)), haze.mul(0.31)),
  );
  return color;
};
