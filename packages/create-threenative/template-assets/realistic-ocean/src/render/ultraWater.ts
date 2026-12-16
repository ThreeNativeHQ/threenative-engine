import {
  Color,
  DataTexture,
  DataUtils,
  FogExp2,
  HalfFloatType,
  InstancedBufferAttribute,
  LinearFilter,
  MathUtils,
  RGBAFormat,
  type Scene,
  Sprite,
  Vector3,
} from "three";
import {
  float,
  instancedBufferAttribute,
  max,
  mix,
  mx_noise_float,
  oneMinus,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type Node, SpriteNodeMaterial } from "three/webgpu";
import { foamTexture } from "./ultraFoam.js";
// Adapted from IanCadle/Ultra-Water 30ea65e (shoreMap.js, OceanSurface.js and main.js).
// MIT, see ULTRA-WATER-LICENSE.txt.
import { bakeShoreMap } from "./ultraShore.js";

export interface IWaterOptics {
  readonly absorption: readonly [number, number, number];
  readonly scatter: readonly [number, number, number];
  readonly foam: readonly [number, number, number];
  readonly turbidity: number;
}
export const WATER_PRESETS = {
  sierra: {
    absorption: [0.298, 0.058, 0.044],
    scatter: [0.0015, 0.0098, 0.0068],
    foam: [0.82, 0.91, 0.96],
    turbidity: 0.22,
  },
  clear: {
    absorption: [0.4, 0.062, 0.032],
    scatter: [0.0, 0.05, 0.08],
    foam: [0.62, 0.78, 0.82],
    turbidity: 0.03,
  },
  tropical: {
    absorption: [0.36, 0.045, 0.06],
    scatter: [0.0, 0.085, 0.085],
    foam: [0.66, 0.86, 0.84],
    turbidity: 0.02,
  },
  "toxic green": {
    absorption: [0.45, 0.1, 1.1],
    scatter: [0.05, 0.1, 0.004],
    foam: [0.74, 0.84, 0.42],
    turbidity: 0.08,
  },
  purple: {
    absorption: [0.22, 0.85, 0.1],
    scatter: [0.05, 0.0, 0.09],
    foam: [0.8, 0.66, 0.88],
    turbidity: 0.04,
  },
  "rust orange": {
    absorption: [0.1, 0.34, 1.2],
    scatter: [0.11, 0.035, 0.004],
    foam: [0.9, 0.72, 0.55],
    turbidity: 0.1,
  },
  "murky brown": {
    absorption: [0.55, 0.62, 0.9],
    scatter: [0.045, 0.045, 0.022],
    foam: [0.78, 0.74, 0.6],
    turbidity: 0.25,
  },
} as const satisfies Record<string, IWaterOptics>;

export function waterControls(initial: IWaterOptics) {
  const submerged = uniform(0);
  const light: { at?: (point: Node<"vec3">, depth: Node<"float">) => Node<"float"> } = {};
  const sunlight = uniform(new Vector3(0.4, 0.8, 0.3).normalize());
  const absorption = uniform(new Vector3(...initial.absorption));
  const scatter = uniform(new Vector3(...initial.scatter));
  const foam = uniform(new Vector3(...initial.foam));
  const turbidity = uniform(initial.turbidity);
  const fog = new FogExp2(
    new Color(...initial.scatter).multiplyScalar(1.85),
    0.095 + initial.turbidity,
  );
  return {
    submerged,
    light,
    sunlight,
    absorption,
    scatter,
    foam,
    turbidity,
    fog,
    set(next: IWaterOptics) {
      absorption.value.set(...next.absorption);
      scatter.value.set(...next.scatter);
      foam.value.set(...next.foam);
      turbidity.value = next.turbidity;
      fog.color.setRGB(...next.scatter).multiplyScalar(1.85);
      fog.density = 0.095 + next.turbidity;
    },
  };
}

export interface IShore {
  /** Square centred at world origin. Signed bed elevation in metres relative to still water. */
  readonly heightAt: (x: number, z: number) => number;
  readonly obstacle?: (x: number, z: number) => number;
  readonly extent: number;
  readonly resolution?: number;
  readonly amplitude?: number;
  readonly wavelength?: number;
  readonly speed?: number;
  readonly steepness?: number;
}

export function bakeShore(input: IShore) {
  const {
    extent,
    resolution: n = 256,
    amplitude = 0.55,
    wavelength = 30,
    speed = 1,
    steepness = 1,
  } = input;
  if (
    !Number.isInteger(n) ||
    n < 4 ||
    n > 2048 ||
    ![extent, wavelength].every((v) => Number.isFinite(v) && v > 0) ||
    ![amplitude, speed, steepness].every((v) => Number.isFinite(v) && v >= 0)
  )
    throw new RangeError("Invalid Ultra Water shore dimensions or wave parameters");
  const checked = (fn: IShore["heightAt"]) => (x: number, z: number) => {
    const h = fn(x, z);
    if (!Number.isFinite(h)) throw new RangeError("Shore height must be finite");
    return MathUtils.clamp(h, -64, 64);
  };
  const { data, travelData, surf } = bakeShoreMap(
    checked(input.heightAt),
    extent,
    n,
    input.obstacle && checked(input.obstacle),
  );
  const pixels = new Uint16Array(n * n * 4);
  const limits = new Uint16Array(pixels.length);
  // OceanSurface.shoreWaves: bake the static refraction, bar shelter and dissipation terms once.
  for (let i = 0; i < n * n; i++) {
    const o = 4 * i;
    const d = -(data[o] as number);
    const shelter = surf[i] as number;
    const gain = travelData[o + 3] as number;
    const tau = travelData[o] as number;
    if (!Number.isFinite(tau + gain + shelter)) throw new RangeError("Invalid shore travel field");
    pixels[o] = DataUtils.toHalfFloat(d);
    pixels[o + 1] = DataUtils.toHalfFloat(MathUtils.clamp(tau, -60000, 60000));
    pixels[o + 2] = DataUtils.toHalfFloat(travelData[o + 1] as number);
    pixels[o + 3] = DataUtils.toHalfFloat(travelData[o + 2] as number);
    const x = (((i % n) + 0.5) / n - 0.5) * extent;
    const z = ((Math.floor(i / n) + 0.5) / n - 0.5) * extent;
    const group =
      0.74 + 0.16 * Math.sin(x * 0.117 + z * 0.081) + 0.1 * Math.cos(z * 0.213 - x * 0.07);
    const cap =
      0.42 * Math.min(Math.max(d, 0), shelter) +
      0.14 * MathUtils.smoothstep(shelter, 0.5, 2) +
      0.02;
    const power = amplitude * gain * group;
    limits[o] = DataUtils.toHalfFloat(Math.min(power, cap));
    limits[o + 1] = DataUtils.toHalfFloat(Math.min(power * 0.45, cap * 0.5));
    limits[o + 2] = DataUtils.toHalfFloat(
      1 - MathUtils.smoothstep(d / Math.max(shelter, 0.05), 1.05, 1.4),
    );
    limits[o + 3] = DataUtils.toHalfFloat(
      0.78 * Math.sin(z * 0.16 + x * 0.08) + 0.37 * Math.sin(z * 0.33 - x * 0.17),
    );
  }
  const waves = new DataTexture(limits, n, n, RGBAFormat, HalfFloatType);
  waves.minFilter = waves.magFilter = LinearFilter;
  waves.needsUpdate = true;
  const map = new DataTexture(pixels, n, n, RGBAFormat, HalfFloatType);
  map.minFilter = map.magFilter = LinearFilter;
  map.needsUpdate = true;
  const omega = Math.sqrt((9.81 * 2 * Math.PI) / wavelength) * speed;
  // Bilinear sampling of the same half floats as the vertex stage. The FFT copy still carries its age.
  function sample(x: number, z: number, seconds: number) {
    const edge = Math.max(Math.abs(x), Math.abs(z)) / extent;
    if (edge >= 0.5) return { attenuation: 1, height: 0, velocity: 0 };
    const u = MathUtils.clamp((x / extent + 0.5) * n - 0.5, 0, n - 1);
    const v = MathUtils.clamp((z / extent + 0.5) * n - 0.5, 0, n - 1);
    const i = Math.min(n - 2, Math.floor(u));
    const j = Math.min(n - 2, Math.floor(v));
    const read = (channel: number, buffer = pixels) => {
      const row = (y: number) => {
        const k = (y * n + i) * 4 + channel;
        return MathUtils.lerp(
          DataUtils.fromHalfFloat(buffer[k] as number),
          DataUtils.fromHalfFloat(buffer[k + 4] as number),
          u - i,
        );
      };
      return MathUtils.lerp(row(j), row(j + 1), v - j);
    };
    const bed = read(0);
    const d = Math.max(0, bed);
    const envelope =
      (1 - MathUtils.smoothstep(edge, 0.46, 0.5)) * (1 - MathUtils.smoothstep(d, 4, 14));
    const time = seconds + read(1);
    const noise = read(3, limits);
    const fade = envelope * MathUtils.smoothstep(bed, -amplitude - 0.001, 0);
    let height = 0;
    let velocity = 0;
    for (let i = 0; i < 2; i++) {
      const w = i === 0 ? omega : omega / Math.sqrt(0.61);
      const ph = time * w + (i === 0 ? noise : noise * 1.37 + 2.1);
      const a = read(i, limits) * fade;
      const c = 0.5 + 0.5 * Math.cos(ph);
      const cp = c ** 0.6;
      height += a * (2 * cp * c - 0.78);
      velocity -= w * a * 1.6 * cp * Math.sin(ph);
    }
    return { attenuation: 1 - envelope * (1 - MathUtils.smoothstep(d, 0, 6)), height, velocity };
  }
  return { texture: map, waves, foam: foamTexture(), extent, amplitude, omega, steepness, sample };
}

export function shoreNodes(
  field: ReturnType<typeof bakeShore>,
  xz: Node<"vec2">,
  seconds: Node<"float">,
) {
  const uv = xz.div(field.extent).add(0.5);
  const sample = texture(field.texture, uv).level(float(0));
  const boundary = max(uv.x.sub(0.5).abs(), uv.y.sub(0.5).abs());
  const inside = oneMinus(smoothstep(float(0.46), float(0.5), boundary));
  const depth = sample.x.max(0);
  const envelope = inside.mul(oneMinus(smoothstep(float(4), float(14), depth)));
  const omega = field.omega;
  const limits = texture(field.waves, uv).level(float(0));
  const fade = envelope.mul(smoothstep(float(-field.amplitude - 0.001), float(0), sample.x));
  const cel = depth.clamp(0.3, 14).mul(9.81).sqrt();
  let pinch: Node<"float"> = float(0.58);
  let lift: Node<"float"> = float(0);
  let shift: Node<"float"> = float(0);
  let tilt: Node<"float"> = float(0);
  let breaking: Node<"float"> = float(0);
  // OceanSurface.js shoreWaves. Both trains spend the same horizontal compression budget.
  for (let i = 0; i < 2; i++) {
    const w = i === 0 ? omega : omega / Math.sqrt(0.61);
    const k = float(w).div(cel).max(0.0001);
    const a = (i === 0 ? limits.x : limits.y).mul(fade);
    const ph = sample.y
      .add(seconds)
      .mul(w)
      .add(i === 0 ? limits.w : limits.w.mul(1.37).add(2.1));
    const c = ph.cos().mul(0.5).add(0.5);
    const s = ph.sin();
    const cp = c.max(0).pow(0.6);
    const rel = a.div(depth.max(0.05));
    const cycle = ph
      .add(Math.PI)
      .div(2 * Math.PI)
      .floor();
    const early = mx_noise_float(
      xz.mul(0.096).add(vec2(cycle.mul(7.3), cycle.mul(3.1).add(i * 31))),
    )
      .add(0.5)
      .clamp();
    const energy = smoothstep(float(0.03), float(0.2), a);
    const spill = smoothstep(early.mul(0.14).add(0.12), early.mul(0.2).add(0.3), rel)
      .mul(limits.z)
      .mul(energy);
    const pitch =
      i === 0
        ? a
            .mul(2 * field.steepness)
            .mul(smoothstep(float(0.16), float(0.28), rel))
            .mul(oneMinus(smoothstep(float(0.4), float(0.6), rel)))
            .mul(limits.z)
            .min(float(0.18 / 1.08).div(k))
        : float(0);
    pinch = pinch.sub(pitch.mul(k).mul(1.08));
    const qak = pinch.min(a.mul(k).mul(field.steepness * 1.8));
    pinch = pinch.sub(qak);
    const c5 = c.pow(5);
    lift = lift.add(a.mul(cp.mul(c).mul(2).sub(0.78)));
    shift = shift.add(qak.div(k).mul(s).add(pitch.mul(c5).mul(c)));
    tilt = tilt.add(
      a
        .mul(k)
        .mul(1.6)
        .mul(cp)
        .mul(s)
        .div(oneMinus(qak.mul(ph.cos())).add(pitch.mul(3).mul(k).mul(c5).mul(s)).max(0.2)),
    );
    const psi = ph.sub(cycle.mul(2 * Math.PI));
    const big = smoothstep(float(0.2), float(0.5), a);
    const tail = max(
      psi
        .max(0)
        .mul(mix(float(-0.45), float(-1), big))
        .exp(),
      smoothstep(float(0.3), float(0.55), rel)
        .mul(0.65)
        .mul(oneMinus(smoothstep(float(0.3), float(2.4), psi))),
    );
    breaking = breaking.add(
      spill
        .mul(smoothstep(mix(float(-0.7), float(-0.35), big), float(0), psi))
        .mul(tail)
        .mul(big.mul(0.45).add(0.55)),
    );
  }
  const push = sample.zw.mul(shift);
  const slope = sample.zw.mul(tilt);
  const attenuation = float(1).sub(envelope.mul(oneMinus(smoothstep(float(0), float(6), depth))));
  return {
    foam: field.foam,
    flow: varying(sample.zw.mul(cel)),
    offset: vec3(push.x, lift, push.y),
    attenuation,
    surf: varying(vec4(slope, breaking, attenuation)),
    depth: varying(sample.x.add(lift).add(oneMinus(inside).mul(64)).max(0)),
  };
}

/** Linear RGB multiplier for a submerged receiver. Dry surfaces keep their own colour. */
export function receiverLight(
  controls: ReturnType<typeof waterControls>,
  strength: number,
  point: Node<"vec3">,
) {
  const depth = point.y.negate().max(0);
  const caustics = controls.light.at?.(point, depth) ?? float(0);
  const light = controls.absorption
    .add(controls.turbidity)
    .mul(depth.mul(-1.4))
    .exp()
    .mul(caustics.mul(strength).add(1).max(0));
  return light.sub(1).mul(controls.submerged).add(1);
}

export function diveFog(scene: Scene, fog: FogExp2) {
  let previous: { fog: Scene["fog"]; background: Scene["background"] } | undefined;
  function restore() {
    if (!previous) return;
    if (scene.fog === fog) scene.fog = previous.fog;
    if (scene.background === fog.color) scene.background = previous.background;
    previous = undefined;
  }
  return {
    restore,
    update(height: number) {
      if (height > 0.12) restore();
      else if (height < -0.12 && !previous) {
        previous = { fog: scene.fog, background: scene.background };
        scene.fog = fog;
        scene.background = fog.color;
      }
    },
  };
}

// Static launch sites, one draw. The breaking crest is the clock for each ballistic arc.
export function breakerSpray(shore: ReturnType<typeof bakeShore>, amount: number, size: number) {
  const { width: n, data } = shore.texture.image;
  if (!data || !shore.waves.image.data) throw new Error("Missing spray launch field");
  const sites: number[] = [];
  for (let i = 0; i < n * n; i++) {
    const d = DataUtils.fromHalfFloat(data[4 * i] as number);
    if (d > 0.55 && d < Math.min(3, shore.amplitude * 3.2)) sites.push(i);
  }
  if (!sites.length || !shore.omega) return;
  const seeds = new Float32Array(amount * 4);
  for (let i = 0; i < amount; i++) {
    const site = sites[Math.floor(((i * 0.61803398875) % 1) * sites.length)] as number;
    seeds[4 * i] = (((site % n) + ((i * 0.75487766) % 1)) / n - 0.5) * shore.extent;
    seeds[4 * i + 1] = ((Math.floor(site / n) + ((i * 0.56984029) % 1)) / n - 0.5) * shore.extent;
    seeds[4 * i + 2] =
      DataUtils.fromHalfFloat(data[4 * site + 1] as number) +
      DataUtils.fromHalfFloat(shore.waves.image.data[4 * site + 3] as number) / shore.omega;
    seeds[4 * i + 3] = (i * 0.41421356) % 1;
  }
  const seed = instancedBufferAttribute<"vec4">(new InstancedBufferAttribute(seeds, 4));
  const seconds = uniform(0);
  const phase = seconds.add(seed.z).mul(shore.omega).sub(seed.w.mul(0.7)).add(0.25);
  const age = phase
    .div(2 * Math.PI)
    .fract()
    .mul((2 * Math.PI) / shore.omega);
  const v = seed.w.mul(1.65).add(1.7);
  const y = v.mul(age).sub(age.mul(age).mul(4.905));
  const material = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = vec3(
    seed.x.add(age.mul(seed.w.sub(0.5))),
    y.add(shore.amplitude * 0.86),
    seed.y,
  );
  material.scaleNode = vec2(smoothstep(float(0), float(0.16), y).mul(size).mul(seed.w.add(0.5)));
  return sprayCloud(material, amount, seconds);
}

export function impactSpray(size: number) {
  const amount = 240;
  const seeds = new Float32Array(amount * 4);
  for (let i = 0; i < amount; i++) {
    const a = i * 2.39996;
    seeds.set([Math.sin(a), Math.cos(a), (i * 0.41421356) % 1, (i * 0.75487766) % 1], 4 * i);
  }
  const seed = instancedBufferAttribute<"vec4">(new InstancedBufferAttribute(seeds, 4));
  const origin = uniform(new Vector3());
  const speed = uniform(0);
  const radius = uniform(0);
  const seconds = uniform(1);
  const age = seconds.sub(seed.w.mul(0.09)).max(0);
  const y = age.mul(speed.mul(seed.z.mul(0.45).add(0.38)).sub(age.mul(4.905)));
  const ring = radius
    .mul(seed.w.mul(0.5).add(0.6))
    .add(age.mul(speed).mul(seed.z.oneMinus().mul(0.37).add(0.12)));
  const material = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
  material.positionNode = origin.add(vec3(seed.x.mul(ring), y, seed.y.mul(ring)));
  material.scaleNode = vec2(smoothstep(float(0), float(0.1), y).mul(size).mul(seed.w.add(0.6)));
  const spray = sprayCloud(material, amount, seconds);
  spray.cloud.visible = false;
  return {
    ...spray,
    launch(x: number, y: number, z: number, v: number, r: number) {
      origin.value.set(x, y, z);
      speed.value = Math.min(6, v);
      radius.value = r;
      seconds.value = 0;
      spray.cloud.visible = true;
    },
  };
}

function sprayCloud(material: SpriteNodeMaterial, amount: number, seconds: { value: number }) {
  material.opacityNode = oneMinus(smoothstep(float(0.03), float(0.5), uv().sub(0.5).length())).mul(
    0.68,
  );
  const cloud = new Sprite(material);
  cloud.frustumCulled = false;
  cloud.count = amount;
  cloud.renderOrder = 2;
  return {
    cloud,
    seconds,
    dispose() {
      cloud.removeFromParent();
      material.dispose();
    },
  };
}
