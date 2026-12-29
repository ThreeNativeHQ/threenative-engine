// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified for indexed, pressure-settled leaves and trodden wet soil.
import { mossBed, mossRise, mossClimate, mossTuft, shoots, growthGLSL } from './moss.js'
import {
  InstancedMesh,
  Matrix4,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  Color,
} from 'three'
import { clamp, smooth, swellNoise } from './surfaces/base.js'
import { cell } from './surfaces/bake.js'
import { hash4 } from './hash.js'
import { form } from './litter/forms.js'
import { grain } from './litter/grain.js'

const value = (v, x, z) => clamp(typeof v === 'function' ? v(x, z) : v)

// R moisture, G growth, B retained sediment and litter, A standing water.
export function weatherField(w, info, wear, height, size, centre) {
  const [dx, dz] = w.wind ?? [1, 0],
    k = 0.15 / (Math.hypot(dx, dz) || 1)
  const distance =
    w.edge ?? ((x, z) => Math.min(size[0] / 2 - Math.abs(x - centre[0]), size[1] / 2 - Math.abs(z - centre[1])))
  const shelter = (x, z) => Math.max(info.get(x, z, 2), Math.exp(-Math.abs(distance(x, z)) * 6))
  return (x, z) => {
    const a = height(x - 0.12, z),
      b = height(x + 0.12, z),
      c = height(x, z - 0.12),
      d = height(x, z + 0.12)
    const slope = value(w.slope ?? Math.hypot(a - b, c - d) * 4, x, z)
    const edge = shelter(x, z),
      lee = shelter(x - dx * k, z - dz * k)
    const shade = Math.max(edge * 0.55, value(w.shade ?? 0.3, x, z))
    const quiet = 1 - value(w.wear ?? wear, x, z),
      age = value(w.age ?? 0.8, x, z)
    const patch = w.growth ? mossClimate(x, z, w.seed) : 0.65 * swellNoise(x * 1.6, z * 1.6, 105) + 0.35 * swellNoise(x * 9, z * 9, 107)
    const basin = clamp(0.35 + (a + b + c + d - 4 * height(x, z)) * 12 + (0.5 - patch) * 1.5 - slope)
    const wet = clamp(
      value(w.moisture ?? 0.55, x, z) +
        0.24 * shade +
        0.36 * basin -
        0.38 * value(w.drainage ?? 0.4, x, z) -
        0.35 * slope,
    )
    const growth = clamp(age * quiet * wet * (shade + 0.45) * (patch + edge + 0.55))
    // A second wall catches material even where the closest edge stays unchanged.
    const corner = Math.min(shelter(x + 0.16, z), shelter(x - 0.16, z), shelter(x, z + 0.16), shelter(x, z - 0.16))
    const drift = clamp(
      (0.09 + 0.31 * edge + 0.38 * corner + 0.75 * lee + 0.52 * basin) * (0.35 + patch) * (0.28 + quiet),
    )
    return [wet, growth, drift, clamp(wet * basin * 1.45)]
  }
}

// The lower-frequency climate drives a finer map of retained material.
// Alpha stores actual rise in metres, shared by mesh, footsteps and scatter.

export function accumulation(w, climate, depth, substrate, heath = false, river = false, packed = false, washed = false, forest = false, ledge = false) {
  // Orient the cushion field independently for each woodland.
  // Thick litter restricts the spread of young colonies.
  const turn=(w.seed ?? 0)*2.39996323
  const ux=Math.cos(turn), uz=Math.sin(turn)
  const pitch=.44-.29*clamp(w.litter ?? 0)
  const sediment = (w.soil ?? 0) + (w.sand ?? 0) + (w.mud ?? 0)
  return (x, z) => {
    const low = Math.max(0, -depth(x, z))
    const joint = smooth(0.004, 0.016, low)
    const damp = climate.sample(x, z, 0),
      growth = climate.sample(x, z, 1)
    const drift = climate.sample(x, z, 2),
      pool = climate.sample(x, z, 3)
    const patch = swellNoise(x * 3, z * 2, 131),
      tufts = swellNoise(x * 22 + z * 13, z * 22 - x * 13, 132)
    const grit = swellNoise(x * 28 - z * 26, z * 28 + x * 26, 133)
    const wash = 0.36 * drift + 0.31 * pool + 0.24 * damp + 0.58 * patch + 0.21 * tufts + 0.18 * grit
    const mud = w.mud ?? 0
    // Compaction follows the supplied wear field. Uniform rain adds no tracks.
    const rut = mud * value(w.wear ?? 0, x, z)
    const crust = smooth(0.56, 0.84, mud)
    let soil = smooth(
      0.56 + 0.11 * crust,
      0.94,
      sediment * (wash + 0.58 * joint) + 0.59 * rut + crust * (0.24 * joint - 0.07 + 0.29 * tufts),
    )
    if (packed) {
      // Long runs of flush crowns survive between broad deposits.
      const sheet = swellNoise(0.84 * x, 0.79 * z, 172)
      soil = smooth(0.41, 0.72, 0.66 * sheet + 0.26 * patch + 0.56 * rut + 0.58 * joint - 0.046)
    }
    const colony = smooth(0.29, 0.73, 0.66 * patch + 0.23 * tufts + 0.11 * grit)
    const margin = w.edge ? Math.exp(-Math.abs(w.edge(x, z)) * 9) : 0
    // Separate colonies on a continuous low mound. Disturb the centres
    // and vary their diameters from ten to forty centimetres.
    let dome = 0
    if (heath) {
      const site = cell(x + 0.026 * tufts, z + 0.023 * grit, 0.219, 0.96)
      const radius = 0.07 + 0.13 * site.h[2]
      const cap = Math.sqrt(Math.max(0, 1 - ((site.r * 0.219) / radius) ** 2))
      const hummock = smooth(0.19, 0.74, swellNoise(6 * x, 6 * z, 607))
      dome = 0.62 * cap * (0.62 + 0.38 * smooth(0, 0.033, site.edge)) + 0.38 * hummock
    }
    let refuge = heath ? 0.26 + 0.86 * dome : clamp(0.06 + joint * 0.97 + margin * 0.74 + pool * 0.41 * colony)
    const support = substrate && w.moss ? substrate(x, z) : 1
    const tuft = w.growth && w.moss ? mossTuft(x, z, patch, tufts, grit) : smooth(0.47, 0.88, swellNoise(x * 12, z * 12, 140))
    if (w.growth) {
      refuge = mossBed(w.growth, x, z, refuge, patch, tuft, grit, tufts)
      if (washed && w.growth === 'carpet') {
        // Water migrates over the cement independently of course edges.
        // Fine joints shelter the youngest tufts without defining the mat.
        const seep = swellNoise(2.6*x + 1.7*z + .71*patch, 3.8*z - x + .32*tuft, 895)
        const buds = smooth(.34,.69,.47*seep + .27*tuft + .19*patch + .12*tufts)
        const fingers = swellNoise(14*x-6*z+patch, 8*z+3*x+.72*tuft, 898)
        const mat = .38 + .79*smooth(.16,.71,fingers+.15*(grit-.5))
        // A connected basal mat survives in damp cement beneath
        // the raised buds. It recedes on worn, free-draining crowns.
        const felt = smooth(.28,.61,.57*damp+.26*seep+.17*tufts)
        refuge = .09*joint + .29*felt + (.12*seep + buds*(.48 + .32*tuft))*mat
      }
      if (w.growth === 'joints' && w.edge) {
        refuge = Math.max(refuge, margin * (.38 + .72 * tuft + .33 * patch))
      }
      if (w.growth === 'lava') {
        // Old cushions remain above the gravel after the tips die back.
        // Broad underlying banks survive across the colour boundary.
        dome = (.53 * swellNoise(2*x+patch,2*z,639) + .47 * dome) * (.63 + .05 * refuge)
      }
    }
    const moss = clamp(
      (w.moss ?? 0) * growth * support * refuge * (0.63 + 0.58 * colony + 0.32 * tuft) * (1 - 0.78 * soil),
    )
    let cushion = smooth(0.15, 0.89, moss) * (0.006 + 0.009 * tufts + 0.002 * grit + 0.023 * tuft)
    if (river) {
      const pad = smooth(0.19, 0.81, swellNoise(10 * x + tufts * 0.3, 10 * z + grit * 0.27, 627))
      cushion = smooth(0.1, 0.78, moss) * (0.003 + 0.026 * pad + 0.006 * tufts)
    }
    if (w.growth && river) {
      // Crowns shed water into a broken skirt around the shoulders.
      const skirt = 4 * joint * (1 - joint) * smooth(.14, .62, moss)
      cushion = .57 * cushion + skirt * (.003 + .007 * tuft + .005 * grit)
      // Carry a thin bed under partly buried stones to avoid empty pits.
      const bank = smooth(.32,.68,.59*patch + .26*tuft + .15*grit)
      const exposed = smooth(.58,.92,1-joint)
      // Water drains off the polished centre even under the deepest
      // mat. Retain the collar of shoots around its lower shoulder.
      cushion *= 1-.64*exposed
      cushion += (.002+.009*bank) * smooth(.08,.51,moss) * (1-.76*joint)
      if (w.edge) {
        const pocket = smooth(.35,.76,patch*.51 + colony*.29 + margin*.37)
        cushion += .008*pocket*smooth(.28,.72,moss)*(1-.69*bank)
      }
    }
    if (w.growth && !river) cushion = mossRise(w.growth, moss, tuft, grit, washed)
    if (ledge && w.growth==='carpet' && moss>.07) {
      // Distinct lobes roll down from the damp interior to the bare lip.
      const pad=cell(x+.026*patch,z*1.14+.022*tuft,.215,.98)
      const span=.34+.32*pad.h[3]
      const bulge=Math.sqrt(Math.max(0,1-(pad.r/span)**2))
      const neck=smooth(0,.045,pad.edge)
      cushion+=smooth(.07,.62,moss)*(.016*tuft+(.022+.044*pad.h[0])*bulge*neck)
    }
    if (washed && w.growth === 'carpet' && moss>.13) {
      // Neighbouring buds merge into elongated bolsters across the cement.
      // Fade both sides of each bisector so the height stays continuous.
      const pad=cell(.8*x+.6*z+.037*patch,1.3*(.8*z-.6*x)+.021*tuft,.154,.96)
      const span=.29+.38*pad.h[2]
      const cap=Math.sqrt(Math.max(0,1-(pad.r/span)**2))*smooth(0,.026,pad.edge)
      const plump=smooth(.13,.62,moss)*smooth(.28,.65,.63*damp+.37*patch)
      cushion+=cap*plump*(.005+.009*pad.h[1])
    }
    if (forest && w.growth === 'carpet' && moss > .12) {
      // Split deep peat into contiguous pads. Collapse the extra rise at
      // bisectors so changing the nearest colony never introduces a step.
      const along=x*ux+z*uz
      const across=z*ux-x*uz
      const site = cell(along + .072*patch, across*1.23 + .039*tuft, pitch, .97)
      const span = .36 + .39 * site.h[2]
      const radial = (site.u ** 2 + site.v ** 2 * (.66 + site.h[3])) / (span * span)
      const cap = Math.sqrt(Math.max(0, 1 - radial)) * smooth(0, .046, site.edge)
      // Old colonies coalesce into banks. Younger colonies split into
      // lower thumb-sized lobes, strongest along the sheltered margin.
      const age = swellNoise(1.46*along-.48*across,1.22*across+.58*along,901)
      const shared = smooth(.32,.68,age+.14*(patch-.5)+.37*(damp-.58)-.23*(w.litter ?? 0))
      const broad = smooth(.26,.82,swellNoise(2.9*x+patch,2.1*z-.51*x,902))
      const young = smooth(.28,.78,swellNoise(9*x+3*z+.46*tuft,13*z-4*x,903))
      const adult = cap*pitch*(.082+.146*site.h[2])
      const rise = adult*(1-.59*shared)+.065*broad*shared+.021*young*(1-shared)
      cushion += smooth(.12,.68,moss)*rise
    }
    if (!river && w.growth === 'joints') {
      const bud = smooth(.44,.8,tuft) * smooth(.3,.72,moss)
      cushion += .017 * bud * joint
    }
    if (heath && w.growth === 'lava') {
      const fibre = smooth(.04, .42, moss)
      // A low dark base supports a thicker curled edge. Collapse the
      // exposed lip before the dry centre so bare rock stays visible.
      const shelf = smooth(.14,.46,moss+.07*(tufts-.5))
      const roll = 4*shelf*(1-shelf)
      // The bleached lower branches remain in place under a dead
      // patch. Only an uncolonised, drained channel opens to basalt.
      const skeleton = smooth(0,.45,w.moss ?? 0)*smooth(.19,.62,growth)*smooth(.21,.56,.67*patch+.33*tufts)
      const base = Math.max(skeleton,fibre)
      cushion = .23*cushion + base*(.012+.006*patch)
        + shelf*(.003+.005*tuft) + roll*(.002+.003*patch)
    }
    // The peat under a dry patch persists across small climate minima.
    // Only the broad drainage channels lose the entire hummock.
    let supportHeight = heath ? smooth(.17,.95,growth) : 0
    if(heath && w.growth==='lava'){
      const bank=swellNoise(1.34*x+.29*patch,.93*z-.47*x,642)
      const peat=smooth(.19,.62,.56*bank+.27*damp+.17*patch)
      supportHeight=.31*supportHeight+.69*peat*smooth(0,.15,growth)
    }
    const mound = heath ? (.042+.068*dome)*supportHeight*smooth(0,.45,w.moss ?? 0) : 0
    const lip = crust * joint * (1 - joint) * 0.028 * (1 - rut)
    const fill = packed
      ? 0.003 * joint + soil * (0.001 + 0.004 * patch + 0.002 * tufts) - 0.009 * rut
      : soil *
        (lip +
          0.002 +
          0.003 * tufts +
          mud * (0.012 + 0.009 * patch - 0.014 * rut + crust * (0.017 + 0.021 * tufts - 0.019 * rut)) +
          Math.min(0.016, low * 0.58) * (1 - 0.86 * crust))
    // A few loose pieces escape the drift. The remainder accumulate in broken windrows.
    let mat = value(w.litterBed ?? 0, x, z)
    if (forest && w.growth === 'carpet') {
      // Low channels catch drifting litter. Wind clears the tops.
      const channel = smooth(.18, .67, drift + .32 * tuft)
      // Forks snag in the lower leaves of a pad even above the channel.
      const snag=4*moss*(1-moss)*smooth(.32,.68,patch)
      mat = clamp(mat * (1 + .91 * channel)) * (1 - (.95-.62*snag) * smooth(.008, .041, cushion))
    }
    // Wind-moved litter also slips off a bare root or a raised shoot.
    const retained = forest && w.growth === 'carpet'
      ? (.28+.72*smooth(.06,.41,mat))*(1-.83*smooth(.002,.021,cushion))
      : 1
    const pile = clamp(
      (w.litter ?? 0) * (mat + (1 - mat) * drift * drift * retained) * (0.28 + patch + 0.54 * tufts) * (1 - 0.76 * pool),
    )
    const snow = smooth(0.35, 0.8, (w.snow ?? 0) * (0.69 * drift + 0.29 * tufts + 0.77 * pool + 0.08))
    return [moss, soil, pile, fill + cushion + mound + snow * (0.007 + 0.012 * patch)]
  }
}

export const weatherGLSL = `
uniform sampler2D gWeather, gDeposit;
#ifdef NEEDLES
uniform sampler2D gNeedles;
#endif
uniform vec4 gGrowth, gCold, gWash;
${growthGLSL}
void weather(vec2 p, vec3 grain, inout Surface s, inout float wet){
  vec4 f = texture2D(gWeather,(p-gBox.xy)/gBox.zw);
  float joint = smoothstep(.002,.009,-s.depth);
  float trap = clamp(f.b + joint*.55 + (grain.b-.5)*.54,0.,1.);
  vec4 deposit = texture2D(gDeposit,(p-gBox.xy)/gBox.zw);
  vec3 fleck = gTex(p*32.1+grain.rb*.25,32.1);
  float crust=smoothstep(.56,.84,gWash.b);
  float soil=smoothstep(.44,.71,deposit.g*(.78+.44*fleck.g)+.24*joint+crust*(.36*(grain.b-.5)+.2*(fleck.g-.5)));

  vec3 fines = (gWash.r*vec3(.16,.085,.042)+gWash.g*vec3(.51,.38,.22)+gWash.b*vec3(.205,.159,.119))/max(.001,dot(gWash.rgb,vec3(1.)));
  fines=mix(fines,vec3(.221,.178,.134),crust);
#ifdef PACKED_GRIT
  vec3 sand=gTex(mat2(.3846,.9231,-.9231,.3846)*p*13.8+deposit.gg*.038,13.8);
  float gritAA=.18*smoothstep(.006,.039,gFp);
  soil=smoothstep(.42-gritAA,.64+gritAA,.63*deposit.g+.64*joint+.19*(sand.g-.5)+.095*(grain.r-.5));
  s.colour=mix(s.colour,vec3(.373,.362,.347),.38);
  s.slope*=.17;
  fines=vec3(.181,.166,.146)*(.72+.56*sand.r);
  grain.g=.5+.24*(grain.g-.5);
#endif
  s.colour = mix(s.colour,fines*(.29+.76*grain.g+.59*fleck.g),soil);
  float moss=smoothstep(.15,.64,deposit.r*(.75+.43*grain.g+.28*fleck.r)+.12*(fleck.g-.5));
#ifdef MOSS_JOINTS
  // Erode thin bridges and leave the compacted centres of blocks exposed.
  float shelter=smoothstep(.001,.008,-s.depth);
  moss*=smoothstep(.09,.49,deposit.r+.22*(grain.r-.5))*(.21+.79*max(shelter,smoothstep(.33,.69,deposit.r)));
  s.ao*=1.-.33*shelter*(1.-moss);
#endif
#ifdef WASHED_MOSS
  float gapGrowth=smoothstep(.0011,.0026,-s.depth+.0009*(grain.r-.5));
  float overhang=smoothstep(.42,.81,deposit.r+.22*(grain.g-.5));
  float bridge=overhang*smoothstep(.008,.028,deposit.a);
  // Silt trapped against the wet lip gives creeping shoots a bed.
  // Leave the upper stones exposed and the scoured seams open.
  float seam=smoothstep(.003,.009,-s.depth);
  float silt=seam*smoothstep(.28,.61,.41*f.r+.36*deposit.r+.23*grain.b+.11*(fleck.r-.5));
  s.colour=mix(s.colour,vec3(.18,.137,.085)*(.58+fleck.g),silt);
  s.ao=mix(s.ao,.83,silt);
  s.lit=mix(s.lit,.94,silt);
  s.slope=mix(s.slope,(fleck.rg-.5)*.49,silt);
  float exposed=(1.-gapGrowth)*(1.-bridge);
  s.colour*=1.+.58*exposed;
  float fine=smoothstep(.22,.51,deposit.r+.23*(fleck.b-.5));
  float web=fine*smoothstep(.00035,.0016,-s.depth+.0007*(grain.b-.5));
  float runner=smoothstep(.16,.47,deposit.r+.27*(grain.g-.5));
  moss=max(max(web*.53,silt*runner),moss*mix(gapGrowth,1.,bridge*.54));
#endif
#ifdef RIVERBED
  moss*=joint;
#ifdef GROWTH
  s.ao=mix(s.ao,.69,joint*.68);
  // Expose the pale cement matrix where the moss has worn away.
  float cement=joint*(1.-smoothstep(.06,.32,deposit.r));
  s.colour=mix(s.colour,vec3(.236,.215,.187)*(.38+grain.r+.32*fleck.g),cement*.84);
  float edge=smoothstep(.12,.48,deposit.r+.19*(grain.g-.5));
  moss=max(moss,edge*smoothstep(.12,.63,deposit.r+.25*(fleck.g-.5)));
  s.ao*=1.-.17*edge*(1.-moss);
  moss=max(moss,joint*smoothstep(.04,.26,deposit.r*(.64+.72*grain.g)));
  float burial=smoothstep(.006,.021,deposit.a+.004*(grain.r-.5));
  moss=max(moss,burial*smoothstep(.07,.34,deposit.r));
  // Pale crusts persist on exposed crowns above the wet seams.
  vec3 spot=gTex(p*1.28+grain.gb*.11,1.28);
  float crusts=smoothstep(.65,.75,.66*spot.r+.21*grain.b+.13*fleck.g);
  s.colour=mix(s.colour,vec3(.39,.46,.41)*(.46+fleck.g),crusts*f.g*(1.-joint));
#else
  moss=max(moss,smoothstep(.0,.13,deposit.r)*joint);
#endif
#endif
#if LEVEL > 0 && (defined(MOSS_JOINTS) || defined(WASHED_MOSS))
  // Trace a short tongue from a damp neighbouring bed onto exposed stone.
  // Read only the original deposit so growth cannot feed back on itself.
  vec2 source=p+vec2(.014,-.009)+.026*(grain.rb-.5);
  vec4 donor=texture2D(gDeposit,(source-gBox.xy)/gBox.zw);
  float tongue=smoothstep(.22,.62,donor.r)*smoothstep(.41,.69,.6*grain.b+.4*fleck.g);
  tongue*=smoothstep(.12,.43,deposit.r+.57*donor.r)*(1.-smoothstep(.001,.012,s.depth));
  s.ao*=1.-.29*tongue*(1.-moss);
  moss=max(moss,tongue);
#endif
#ifdef MOSS_JOINTS
  // Project runoff onto the actual face before modifying stone relief.
  // Wider veins fork into short fingers as seepage tapers off.
  vec3 wallN=abs(normalize(cross(dFdx(gWp),dFdy(gWp))));
  vec2 riser=wallN.x>wallN.z ? gWp.zy : gWp.xy;
  vec3 fork=texture2D(gNoise,riser*vec2(4.2,2.4)).rgb;
  vec3 vein=texture2D(gNoise,riser*vec2(1.6,.59)+.12*fork.gb).rgb;
  float drip=.58*vein.g+.28*fork.r+.14*fork.b;
  float film=smoothstep(.48,.65,drip+.14*(deposit.r-.65));
  float upright=1.-smoothstep(.21,.76,wallN.y);
  s.colour*=1.-.28*upright*moss*(1.-film);
  moss*=mix(1.,film,upright);
#endif
  s.colour*=1.-.44*soil*crust*joint*(1.-deposit.g);
  s.ao=mix(s.ao,.86,max(soil,moss))*(1.-.39*moss*(1.-smoothstep(.001,.021,deposit.a)));
  s.lit=mix(s.lit,.97,max(soil,moss));
  s.depth*=1.-max(soil,moss);
  float algae = gGrowth.g*f.r*trap;
#ifdef ALGAE_FILM
  algae*=f.g*.43;
#endif
  s.colour *= 1.-.33*f.r*(.4+trap);
  s.colour = mix(s.colour,vec3(.046,.068,.025),algae);
  float tip=smoothstep(.22,.84,fleck.g*.68+grain.g*.32);
  vec3 tuft=mix(vec3(.023,.055,.021),vec3(.095,.112,.043),smoothstep(.28,.65,gTex(p*.53,.53).r));
  if(gGrowth.w>.5){
    // Anchor the fine growth to the non-repeating cushion field. Changing the
    // sampling direction across scales breaks up the lattice of the noise map.
    vec2 bed=p+vec2(.073,-.049)*deposit.r+vec2(.31,.44)*deposit.a;
    vec3 colony=gTex(mat2(.6,.8,-.8,.6)*bed*.143,.143);
    vec3 shoots=gTex(mat2(.3846,-.9231,.9231,.3846)*bed*2.35+colony.rg*.18,2.35);
    float species=.55*colony.r+.26*colony.g+.19*shoots.r;
    tip=smoothstep(.15,.83,.35*shoots.g+.22*shoots.b+.26*grain.r+.17*fleck.g);
    // Keep broad colonies when individual tips shrink below a pixel.
    float distant=smoothstep(.005,.032,gFp);
    tip=mix(tip,.5,.75*distant);
    fleck.rg=mix(mix(fleck.rg,shoots.rb,moss*.81),vec2(.5),.64*distant);
    tuft=mix(vec3(.092,.115,.043),vec3(.196,.168,.062),smoothstep(.16,.61,species));
    tuft=mix(tuft,vec3(.176,.197,.133),smoothstep(.48,.86,species));
    tuft*=.67+.46*smoothstep(.03,.11,deposit.a);
  }
#ifdef RIVERBED
  float crown=smoothstep(.003,.026,deposit.a);
  tuft=mix(vec3(.026,.05,.016),mix(vec3(.068,.135,.041),vec3(.17,.157,.058),smoothstep(.26,.69,grain.g)),.35+.65*crown);
  s.ao*=1.-.33*moss*(1.-crown);
#endif
  s.colour=mix(s.colour,tuft*(.47+1.06*tip)*(.66+.51*smoothstep(.0,.018,deposit.a)),moss);
#ifdef GROWTH
  vec2 substrateSlope=s.slope;
  groundGrowth(p,f,deposit,grain,fleck,moss,s);
  // Preserve growth relief separately from the buried substrate.
  vec2 leafSlope=s.slope-substrateSlope;
#endif
#ifdef GROWTH
  // Use elevation derivatives for fine normals after coating as well.
  vec3 plane=abs(normalize(cross(dFdx(gWp),dFdy(gWp))));
  float bankFace=1.-smoothstep(.39,.89,min(mossUp,plane.y));
  vec2 onWall=plane.x>plane.z ? gWp.zy : gWp.xy;
  fleck=mix(fleck,texture2D(gNoise,onWall*13.).rgb,bankFace);
  s.slope=mix(s.slope,(fleck.rg-.5)*.51,bankFace);
#ifdef MOSS_JOINTS
  s.ao*=1.-.56*bankFace*shelter*(1.-moss);
#endif
#endif
  float mulch = smoothstep(.18,.93,deposit.b+.25*(fleck.r-.5));
#ifdef GROWTH
  mulch*=1.-bankFace;
#endif
#if defined(FOREST_BED) && defined(GROWTH)
  mulch*=smoothstep(.42,.93,mossUp)*(1.-.81*moss);
#endif
#if defined(GRASS_MARGIN) || defined(ROOT_GRAVEL)
  // Isolated leaves on turf already cast their own shadows.
  mulch*=.065;
#endif
#ifdef TRACKBED
  mulch*=.58;
  s.colour*=1.25;
#endif
  s.colour = mix(s.colour,mix(vec3(.048,.025,.014),vec3(.39,.226,.103),fleck.g*grain.g),mulch*.81);
#ifdef NEEDLES
  if(mulch>.04){
    const mat2 spin=mat2(.8,.6,-.6,.8);
    vec4 fibre=textureGrad(gNeedles,spin*p*2.7+.13*f.rg,spin*gDx*2.7,spin*gDy*2.7);
    s.colour=mix(s.colour,vec3(.58,.36,.225)*fibre.r*fibre.r,mulch*.93);
    s.slope=mix(s.slope,(fibre.gb-.5)*spin,mulch*fibre.a);
    s.ao*=1.-.46*mulch;
  }
#endif
#ifdef FOREST_BED
#ifdef GROWTH
  s.colour*=mix(vec3(1.42,1.45,1.12),vec3(1.69,1.81,1.97),moss);
#else
  s.colour*=vec3(1.69,1.81,1.97);
#endif
  s.ao=mix(s.ao,1.,.51);
#endif
  float pool = smoothstep(.45,.72,(f.a+.23*joint+.18*(grain.r-.5))*gGrowth.b);
  pool*=1.-crust*soil;
  s.colour = mix(s.colour,s.colour*.64+vec3(.029,.044,.055),pool);
  wet = max(wet,max(pool,.5*f.r+.18*trap));
  float ice = gCold.g*smoothstep(.15,.72,f.a+.35*joint);
  float frost = gCold.r*f.r*smoothstep(.32,.68,grain.r);
  float snow = smoothstep(.35,.8,gCold.b*(trap*.69+.29*grain.g+.77*f.a+.08));
  s.colour = mix(s.colour,vec3(.32,.43,.48),ice*.72);
  s.colour = mix(s.colour,vec3(.71,.76,.8)*(.74+.43*grain.b),max(frost,snow));
  float coat = max(max(moss,soil),snow);
  s.metal *= 1.-max(max(coat,frost),ice);
  s.rough = mix(mix(s.rough,.34,ice),.96,max(coat,frost));
  s.slope = mix(s.slope,(fleck.rg-.5)*(.32+.45*moss),coat)*(1.-.94*max(pool,ice));
#ifdef GROWTH
  s.slope+=leafSlope*moss*(1.-bankFace)*(1.-max(soil,mulch))
    *(1.-max(snow,max(pool,ice)));
#endif
  float compressed=crust*soil*smoothstep(.35,.91,gWear);
  s.colour*=1.-.32*compressed;
  s.slope*=1.-.56*compressed;
  // Use the baked deposit gradient for the short, steep wall against a crown.
#ifdef PACKED_GRIT
  // A thin meniscus around the stone and a smoother wet wheel bed.
  float wheel=smoothstep(.09,.69,gWear+.11*(sand.r-.5));
  s.ao=mix(.96,.81,4.*soil*(1.-soil));
  s.colour*=1.-.21*wheel;
  s.slope*=.65-.51*wheel;
  s.rough=mix(mix(.49,.87,soil),.21,wheel);
  s.pores*=.42;
  wet=mix(.47,.87,wheel);
#else
  if(crust>0.){
    vec2 uv=(p-gBox.xy)/gBox.zw;
    vec2 stepUV=1./vec2(textureSize(gDeposit,0));
    vec2 wall=vec2(texture2D(gDeposit,uv+vec2(stepUV.x,0.)).g,texture2D(gDeposit,uv+vec2(0.,stepUV.y)).g)-deposit.g;
    float rim=4.*deposit.g*(1.-deposit.g);
    s.slope+=crust*clamp(wall*1.7,-.93,.93);
    s.ao*=1.-crust*.47*rim;
    float flake=smoothstep(.57,.72,grain.g*.7+fleck.g*.3);
    s.colour*=1.+crust*soil*(.27*flake-.14*rim);
    float sheen=smoothstep(.09,.39,compressed+.22*(f.a-.5)+.31*(grain.g-.5))*min(1.,1.5*gGrowth.b);
    s.rough=mix(s.rough,.12,sheen);
    s.pores*=1.-.83*sheen;
    s.slope*=1.-.94*sheen;
    wet=mix(wet,.26,crust*soil);
  }
  wet *= (1.-.61*crust*soil)*(1.-.56*moss)*(1.-.9*max(snow,frost))*(1.-.64*ice);
  wet=max(wet,gGrowth.b*smoothstep(.11,.42,compressed));
#ifdef LEAF_MUD
  // The footprint and basin heights in the damp field locate the wet
  // hollows. The top of each displaced ridge dries before its foot.
  wet=clamp(gI.g+.08*(grain.g-.5)+.72*gWet,0.,1.);
  s.pores*=.57;
#endif
#ifdef ALGAE_FILM
  wet*=1.-.69*stranded*(1.-max(ice,snow));
#endif
#endif
}`

// A small cushion carries a spiral of stems. Each stem opens into three tips.
// Instances share the template. Limit the fine silhouette to nearby tiles.
function mossTips(group, material, map, top, size, centre, seed, surface) {
  const river = surface === 'pebbles'
  const heath = surface === 'volcanic'
  const pos = [],
    rgb = []
  for (let n = 0; n < 6; n++) {
    const [a, b, c] = hash4(n, 17, 374)
    const angle = n * 2.39996,
      radius = 0.012 * Math.sqrt(n / 6)
    const x = radius * Math.cos(angle),
      z = radius * Math.sin(angle)
    const h = 0.003 + 0.0045 * a + 0.0025 * (1 - radius / 0.012)
    for (let i = 0; i < 3; i++) {
      const axis = angle + i * 2.094 + b,
        dx = Math.cos(axis),
        dz = Math.sin(axis)
      const width = (river ? 0.00121 : 0.00068) + 0.00041 * c,
        reach = 0.0033 + i * 0.0008
      pos.push(
        x - width * dz,
        -0.002,
        z + width * dx,
        x + width * dz,
        h * 0.48,
        z - width * dx,
        x + dx * reach,
        h * (1 - i * 0.11),
        z + dz * reach,
      )
      rgb.push(0.25, 0.32, 0.13, 0.69, 0.79, 0.42, 1.24, 1.28, 1.05)
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(pos, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(rgb, 3))
  geometry.computeVertexNormals()
  const transform = new Matrix4(),
    colour = new Color()
  const x0 = centre[0] - size[0] / 2,
    z0 = centre[1] - size[1] / 2
  for (let i = Math.floor(x0); i < x0 + size[0]; i++)
    for (let j = Math.floor(z0); j < z0 + size[1]; j++) {
      const samples = []
      for (let n = 0; n < 2300; n++) {
        const [a, b, c, d] = hash4(i, j, seed + 29104 + n)
        const x = i + a,
          z = j + b
        if (x < x0 || z < z0 || x > x0 + size[0] || z > z0 + size[1]) continue
        const cover = map.sample(x, z, 0)
        if (c >= smooth(0.23, 0.89, cover)) continue
        samples.push(x, z, d, cover)
      }
      if (!samples.length) continue
      const mesh = new InstancedMesh(geometry, material, samples.length / 4)
      for (let k = 0; k < samples.length; k += 4) {
        const x = samples[k],
          z = samples[k + 1],
          d = samples[k + 2],
          cover = samples[k + 3]
        transform.makeRotationY(d * 6.283)
        transform.elements[5] = (river ? 1.39 : 0.58) + 0.5 * cover + 0.34 * d
        transform.setPosition(x, top(x, z), z)
        mesh.setMatrixAt(k / 4, transform)
        mesh.setColorAt(
          k / 4,
          colour.setHex(
            heath
              ? d > 0.6
                ? 0x888355
                : 0x757447
              : river
                ? d > 0.6
                  ? 0x72784b
                  : 0x566738
                : d > 0.73
                  ? 0x61693a
                  : d > 0.26
                    ? 0x455b30
                    : 0x2d4326,
          ),
        )
      }
      mesh.name = 'grounds-moss'
      mesh.userData.fullCount = mesh.count
      mesh.computeBoundingSphere()
      mesh.castShadow = mesh.receiveShadow = true
      group.add(mesh)
    }
  return geometry
}

// Budget changes must end between complete pieces, including their stalks.
export function setLitterRange(geometry, count) {
  const ends = geometry.userData.pieceEnds
  if (!ends) return geometry.setDrawRange(0, 3 * Math.floor(count / 3))
  let lo = 0, hi = ends.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (ends[mid] <= count) lo = mid + 1
    else hi = mid
  }
  geometry.setDrawRange(0, lo ? ends[lo - 1] : 0)
}

// Batch small folded leaves, splinters and shoots into one shadow caster per tile.
export function deposits(w, map, deposit, size, centre, top, joint, surface, exposed, leafContact) {
  const camp = surface === 'campSoil'
  const forest = surface === 'forestFloor'
  const press = w.leafPressure != null
  const shapes = new Map()
  const group = new Group(),
    material = new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: 1 })
  // UV.x below two marks a leaf. Sticks and shoots share a bark grain.
  material.customProgramCacheKey = () => press ? 'grounds-deposits-pressed' : 'grounds-deposits-v1'
  material.onBeforeCompile = (shader) => {
    if (press) return grain(shader, true)
    shader.vertexShader =
      'varying vec2 litterUV; varying vec3 localPoint;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nlitterUV=uv; localPoint=position;',
      )
    shader.fragmentShader =
      'varying vec2 litterUV; varying vec3 localPoint;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
      #ifndef USE_INSTANCING
        float pore=fract(52.982*fract(dot(floor(localPoint.xz*1540.),vec2(.06711,.00584))));
        diffuseColor.rgb*=.49+1.14*pore;
        if(litterUV.x>=4.){
          float t=litterUV.x-4.;
          float crack=sin(21.*litterUV.y+3.*sin(18.*t)+pore*1.9);
          diffuseColor.rgb*=.57+.56*smoothstep(-.85,.3,crack)+.57*step(.95,t);
        }else if(litterUV.x<2.){
          float rib=abs(litterUV.y);
          float vein=abs(fract(6.*litterUV.x-1.6*rib)-.5);
          diffuseColor.rgb*=.82+.41*(1.-smoothstep(.0,.08,vein))+.68*(1.-smoothstep(.0,.062,rib));
        }
      #endif`,
      )
  }
  const colour = new Color()
  const mix = w.litterMix ?? [0.46, 0.14, 0.12, 0.28]
  const total = mix.reduce((a, b) => a + b, 0)
  if (mix.length !== 4 || !mix.every((v) => Number.isFinite(v) && v >= 0) || total <= 0)
    throw new RangeError('Expected four litter weights with positive sum')
  const x0 = centre[0] - size[0] / 2,
    z0 = centre[1] - size[1] / 2
  // Reuse a staging buffer across patches. Only the occupied prefix survives
  // in each mesh, even in a deep windrow with many overlapping leaves.
  const buffer = (size) => new Float32Array(size)
  let positions = buffer(24576),
    colours = buffer(24576),
    coords = buffer(16384),
    states = press ? buffer(24576) : null
  function grow(a) {
    const out = buffer(a.length * 2)
    out.set(a)
    return out
  }
  for (let i = Math.floor(x0 / 3); i * 3 < x0 + size[0]; i++)
    for (let j = Math.floor(z0 / 3); j * 3 < z0 + size[1]; j++) {
      let used = 0
      const indices = press ? [] : null
      const ends = press ? [] : null
      function point(x, y, z, t, u, v, load = 0, blade = 0, margin = null) {
        if (used * 3 === positions.length) {
          positions = grow(positions)
          colours = grow(colours)
          coords = grow(coords)
          if (states) states = grow(states)
        }
        const offset = used * 3
        positions[offset] = x
        positions[offset + 1] = y
        positions[offset + 2] = z
        colours[offset] = colour.r * t
        colours[offset + 1] = colour.g * t
        colours[offset + 2] = colour.b * t
        coords[2 * used] = u
        coords[2 * used + 1] = v
        if (states) {
          states[offset] = load
          states[offset + 1] = blade
          states[offset + 2] = margin ?? 0
          if (margin == null) indices.push(used)
        }
        used++
      }
      const attempts =
        w.litter || w.weeds
          ? Math.max(1080, Math.min(2700, (mix[3] > mix[0] ? 14500 : 21000) / Math.sqrt(size[0] * size[1])))
          : 0
      for (let n = 0; n < attempts; n++) {
        const [a, b, r, h] = hash4(i, j, n + 300 + (w.seed ?? 0)),
          x = (i + a) * 3,
          z = (j + b) * 3
        if (x < x0 || z < z0 || x > x0 + size[0] || z > z0 + size[1]) continue
        const [u, v, q, l] = hash4(i, j, n + 4000 + (w.seed ?? 0)),
          growth = map.get(x, z, 1) * (1 - 0.86 * clamp((w.snow ?? 0) + 0.5 * (w.frost ?? 0))),
          pile = deposit.sample(x, z, 2)
        const seam = smooth(0.0035, 0.007, -joint(x, z)),
          y = top(x, z)
        const edge = w.edge ? Math.exp(-Math.abs(w.edge(x, z)) * 16) : 0
        const green = q < (w.weeds ?? 0) * growth * ((forest ? 0.32 : 0.003) + seam * 2.7 + 0.55 * edge)
        let chance = (w.litter ?? 0) * (0.018 + 0.08 * seam) + 1.85 * pile
        if (press) chance *= .23 + .51 * smooth(.05, .52, value(w.litterBed ?? 1, x, z))
        if (!green && l > chance) continue
        if (press && indices.length && ends.at(-1) !== indices.length) ends.push(indices.length)
        const species = h * total
        const needle = species < mix[0],
          twig = species < mix[0] + mix[1],
          bark = species < total - mix[3]
        const cone = forest && bark && !twig && !green && u < 0.48
        const broad = press && !green && !bark
        const count = cone || broad ? 1 : green ? 6 : 1 + Math.floor(pile * (needle ? (forest ? 15 : 23) : 3))
        for (let m = 0; m < count; m++) {
          const [k, f, g, jitter] = hash4(n, m, 926 + i * 13 + j)
          const angle = green ? 6.28 * v + m * 2.4 : 6.28 * (v + 0.62 * (k - 0.5))
          const dx = Math.cos(angle),
            dz = Math.sin(angle)
          const length = green
            ? 0.012 + (forest ? 0.049 : 0.032) * r
            : needle
              ? camp ? 0.048 + 0.11 * g : 0.027 + 0.058 * g
              : twig
                ? 0.048 + (forest ? 0.21 : 0.148) * g * g
                : bark
                  ? 0.011 + 0.027 * g
                  : broad ? .076 + .112 * g : 0.021 + 0.042 * g
          const width = green
            ? forest
              ? 0.006
              : 0.003
            : needle
              ? camp ? 0.0014 + 0.0015 * f : 0.0008 + 0.001 * f
              : twig
                ? 0.0014 + (forest ? 0.014 : 0.0065) * g * f
                : bark
                  ? 0.003 + 0.005 * f
                  : length * (0.17 + 0.19 * f)
          const sx = x + (green ? 0 : (f - 0.5) * 0.11),
            sz = z + (green ? 0 : (jitter - 0.5) * 0.11)
          if (exposed && exposed(sx, sz)[2] > 0.008) continue
          if (broad) {
            const load = value(w.leafPressure, sx, sz)
            const kind = u < .40 ? 'leaf' : u < .62 ? 'lime' : 'beech'
            const variant = Math.floor((kind === 'leaf' ? 6 : 3) * f)
            const key = kind + variant
            if (!shapes.has(key)) shapes.set(key, form(kind, true, variant, true))
            const shape = shapes.get(key)
            const { position, color, blade, uv } = shape.attributes
            const width = length * (.82 + .36 * jitter)
            colour.setHex(q < .32 ? 0xb48a54 : q < .6 ? 0x9e5936 : q < .91 ? 0x684632 : 0x90904e)
            colour.multiplyScalar(.73 + .47 * jitter)
            // UVs keep the original blade coordinates as the tissue folds
            // onto the triangles. Mud reaches up through the low margins.
            function lay(a, h, b, tone, edge = null, across = b) {
              const px = sx + length * a * dx - width * b * dz
              const pz = sz + length * a * dz + width * b * dx
              const grit = swellNoise(px * 34, pz * 34, 753)
              const sink = .0025 + .0021 * (k - .5) + .0018 * (grit - .5)
                - .0046 * edge * smooth(.47, .83, grit)
              const lift = (.001 + pile * .003 * k) * (1 - load) + load * sink
              const y = top(px, pz) + lift + h * length * (.024 + .65 * (1 - load) ** 2)
              point(px, y, pz, tone * (.79 + .38 * grit), a, across, load, blade.getX(0), edge)
            }
            // Share the normals and the bed sample across adjacent faces.
            const start = used
            for (let id = 0; id < position.count; id++)
              lay(position.getX(id), position.getY(id), position.getZ(id), color.getX(id), uv.getX(id), uv.getY(id))
            for (const id of shape.index.array) indices.push(start + id)
            if (leafContact && load < .86) {
              const rim = shape.userData.printRim
              let a = 3 * (start + rim.at(-1))
              for (const id of rim) {
                const b = 3 * (start + id)
                const dx = positions[b] - positions[a], dz = positions[b + 2] - positions[a + 2]
                const steps = Math.ceil(Math.hypot(dx, dz) / .004)
                const turn = position.getY(id) * length * (1 - load)
                for (let j = 0; j < steps; j++)
                  leafContact.stamp(positions[a] + dx * j / steps, positions[a + 2] + dz * j / steps,
                    .005 + turn * .22, (.95 - .51 * load) / (1 + turn * 28))
                a = b
              }
            }
            const heel = kind === 'leaf' ? -.16 : -.5
            lay(heel - .24, .017, .021, .61)
            lay(heel + .08, .023, -.012, 1.32)
            lay(heel + .08, .023, .012, .78)
            continue
          }
          const base = green ? y : top(sx, sz) + pile * 0.025 * k - (bark ? 0 : 0.004 * f)
          const end = green
            ? y + 0.031 + (forest ? 0.095 : 0.071) * u * (1 - m * 0.1)
            : top(sx + dx * length, sz + dz * length) + 0.002 + pile * 0.018 * f
          // A stick bridging a step would stand upright or cut through its wall.
          if (!green && Math.abs(end - base) > length * 0.52 + 0.012) continue
          colour
            .set(
              green
                ? k > 0.5
                  ? 0x608334
                  : 0x849b48
                : needle
                  ? k > 0.45
                    ? 0x977153
                    : 0x685142
                  : twig
                    ? g > 0.56
                      ? 0x775944
                      : 0x584641
                    : bark
                      ? 0x835134
                      : [0x94613a, 0x68452d, 0x866246, 0xa27b49, 0x665437, 0x856445, k > 0.975 ? 0xd5a648 : 0x91603e][
                          Math.floor(k * 7)
                        ],
            )
            .multiplyScalar((0.52 + jitter) * (forest ? 1.31 : 1))
          if (camp && !green) colour.setHex(needle ? (f>.42 ? 0xc3a766 : 0x9d8042) : (k>.5 ? 0x92704b : 0xb39873)).multiplyScalar(.62+.61*jitter)
          function vertex(t, bend, fold) {
            point(
              sx + length * t * dx - width * bend * dz,
              base + 0.002 + (end - base - 0.002) * t + fold,
              sz + length * t * dz + width * bend * dx,
              0.74 + 0.19 * Math.max(-1, Math.min(1, bend)) + 0.22 * t,
              twig && !needle && !green ? 4 + t : green || bark ? 3 : t,
              bend,
              0, twig && !needle && !green ? 6 : 0,
            )
          }
          if (cone) {
            // Short fallen cones with overlapping spiral scales.
            colour.setHex(0x644733)
            const span = 0.043 + 0.03 * k
            for (let a = 0; a < 36; a++) {
              const t = a / 36,
                phi = a * 2.4
              const scale = (offset, turn, gain) => {
                const r = (0.008 + 0.009 * Math.sin(Math.PI * t)) * (offset > 0 ? 1.18 : 0.82)
                const side = r * Math.cos(phi + turn)
                point(
                  sx + dx * span * (t + offset) - dz * side,
                  base + 0.013 + r * Math.sin(phi + turn),
                  sz + dz * span * (t + offset) + dx * side,
                  gain,
                  3,
                  turn,
                )
              }
              scale(-0.09, -0.86, 0.42)
              scale(-0.09, 0.86, 0.54)
              scale(0.18, 0, 1.81)
            }
            continue
          }
          if (green) {
            vertex(0, -0.55, 0)
            vertex(0, 0.55, 0)
            vertex(0.29, 0.48, 0.017)
            vertex(0, -0.55, 0)
            vertex(0.29, 0.48, 0.017)
            vertex(0.29, -0.48, 0.017)
            vertex(0.29, -0.48, 0.017)
            vertex(0.29, 0.48, 0.017)
            vertex(1, 0, 0)
            continue
          }
          if (needle) {
            vertex(0, -1, 0)
            vertex(0, 1, 0)
            vertex(1, 0, 0.001)
            if(forest && w.growth==='carpet' && m===0 && k<.66){
              // Taper paired leaflets along a fallen evergreen spray.
              const pairs=3+Math.floor(g*5)
              for(let n=0;n<pairs;n++){
                const t=.14+.69*n/pairs
                for(const sign of [-1,1]){
                  const root=t+.031*sign
                  const span=sign*(.013-.008*t)*(.68+.56*jitter)/width
                  vertex(root,-.32*sign,.001)
                  vertex(root+.085,.41*sign,.0015)
                  vertex(root+.19,span,.003+.004*f)
                }
              }
            }
            continue
          }
          if (twig) {
            // Tapered ridges turn along the twig. The low flanks are in shade.
            const crook = (2 * f - 1) * 1.8
            function twigPoint(t, side) {
              const arc = Math.sin(t * Math.PI)
              const radius = (1 - 0.78 * t) * (1 + 0.21 * Math.sin(t * 23 + f * 10))
              vertex(t, crook * arc + radius * side, 0.007 * arc + (side === 0 ? width * radius : 0))
              const gain = (side === 0 ? 1.42 : 0.52) * (0.74 + 0.49 * Math.abs(Math.sin(t * 21 + k * 6)))
              for (let i = used * 3 - 3; i < used * 3; i++) colours[i] *= gain
            }
            const steps = g > 0.6 ? 5 : 3
            for (let j = 0; j < steps; j++) {
              const t = j / steps,
                u = (j + 1) / steps
              for (const side of [-1, 1]) {
                twigPoint(t, side)
                twigPoint(t, 0)
                twigPoint(u, side)
                twigPoint(u, side)
                twigPoint(t, 0)
                twigPoint(u, 0)
              }
            }
            if (f > 0.31) {
              const branch = crook + ((k > 0.5 ? 1 : -1) * length * 0.21) / width
              for (const side of [-1, 1]) {
                twigPoint(0.41, side)
                twigPoint(0.5, 0)
                vertex(0.72, branch, 0.009)
                twigPoint(0.5, 0)
                vertex(0.72, branch, 0.009)
                vertex(0.72, branch + 0.34 * side, 0.008 + 0.31 * width)
                vertex(0.72, branch, 0.009)
                vertex(0.72, branch + 0.34 * side, 0.008 + 0.31 * width)
                vertex(0.9, branch * 1.25, 0.006)
              }
            }
            continue
          }
          if (bark) {
            vertex(0, -1, 0)
            vertex(0.12, 1, 0.003)
            vertex(0.82, 0.72, 0.005)
            vertex(0, -1, 0)
            vertex(0.82, 0.72, 0.005)
            vertex(1, -0.38, 0.001)
            continue
          }
          // A curled blade with a continuous midrib, ragged margins and petiole.
          function leaf(t, side) {
            const ridge = 0.003 * Math.sin(t * 3.14) + 0.008 * (f - 0.4) * t * t
            const margin = Math.sin(t * 3.14) * side * (0.83 + 0.18 * Math.sin(t * 23 + g * 6 + side))
            vertex(t, margin, ridge + width * margin * margin * (jitter - 0.44) + 0.002 * margin * Math.sin(10 * t))
          }
          vertex(-0.18, 0, 0)
          vertex(0.08, -0.042, 0.001)
          vertex(0.08, 0.042, 0.001)
          for (const side of [-1, 1]) {
            for (let step = 0; step < 6; step++) {
              const t = step / 6,
                next = (step + 1) / 6
              if (step) {
                leaf(t, side)
                leaf(t, 0)
                leaf(next, side)
              }
              if (step < 5) {
                leaf(t, 0)
                leaf(next, 0)
                leaf(next, side)
              }
            }
          }
        }
      }
      if (!used) continue
      const g = new BufferGeometry()
      g.setAttribute('uv', new Float32BufferAttribute(coords.subarray(0, 2 * used), 2))
      g.setAttribute('position', new Float32BufferAttribute(positions.subarray(0, 3 * used), 3))
      g.setAttribute('color', new Float32BufferAttribute(colours.subarray(0, 3 * used), 3))
      if (states) {
        g.setAttribute('leafState', new Float32BufferAttribute(states.subarray(0, 3 * used), 3))
        ends.push(indices.length)
        g.userData.pieceEnds = new Uint32Array(ends)
        g.setIndex(indices)
      }
      g.computeVertexNormals()
      g.computeBoundingSphere()
      const mesh = new Mesh(g, material)
      mesh.name = 'grounds-litter'
      mesh.castShadow = mesh.receiveShadow = true
      group.add(mesh)
    }

  for (const shape of shapes.values()) shape.dispose()
  const tips = !w.moss ? null : w.growth
    ? shoots(group, material, deposit, top, size, centre, w, surface)
    : mossTips(group, material, deposit, top, size, centre, w.seed ?? 0, surface)
  return {
    group,
    update(view, range) {
      for (let i = 0; i < group.children.length; i++) {
        const m = group.children[i],
          s = m.isInstancedMesh ? m.boundingSphere : m.geometry.boundingSphere
        const distance = view.distanceTo(s.center) - s.radius
        if (m.isInstancedMesh) {
          const fade = w.growth ? 1 - smooth(.16, w.growth==='joints' ? 4.65 : w.growth==='cups' ? 3.23 : 2.45, distance) : 1 - smooth(0.02, Math.min(0.89, range * 0.15), distance)
          m.count = Math.ceil(Math.min(850, m.userData.fullCount) * fade * fade)
          m.visible = m.count > 0
        } else {
          m.visible = distance < range
          const fraction = 1 - smooth(0.6, range, distance)
          setLitterRange(m.geometry, (m.geometry.index?.count ?? m.geometry.attributes.position.count) * fraction)
        }
      }
    },
    dispose() {
      for (const m of group.children) {
        if (m.isInstancedMesh) m.dispose()
        else m.geometry.dispose()
      }
      tips?.dispose()
      material.dispose()
    },
  }
}
