// Ported from FireyJS src/lava.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import {
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Mesh,
  Object3D,
  Vector3,
} from "three";
import { Fn, attribute, positionGeometry, select, uniform, varying, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import { type IVolumeOverrides, QUALITY, VolumeEffect, type VolumeQuality } from "./effect.js";
import {
  choice,
  clamp,
  finite,
  flowMap,
  localEye,
  random,
  smooth,
  typed,
  volumeSampler,
} from "./flow.js";
import { ChannelBed, type IBedPoint, type IVent, type LavaBed, PoolBed } from "./lava-beds.js";
import { type LavaKernel, channelSurface, poolSurface } from "./lava-kernels.js";
import { ThermalBody } from "./thermal.js";

export interface ILavaOverrides extends IVolumeOverrides {
  /** Heat at time zero, 0 to 1. Below about 0.7 the lava starts solid. Default: 0.95. */
  readonly heat?: number;
  /** Active cooling such as rain or water, 0 to 1. It grows the crust. Default: 0. */
  readonly cooling?: number;
  /** Amount of thrown fragments, 0 to 2. Default: 0.57. */
  readonly spatter?: number;
  readonly quality?: VolumeQuality;
}

export interface ILavaSettings {
  readonly amount?: number;
  readonly cooling?: number;
  readonly spatter?: number;
}

/** What the surface is like under one point. */
export interface ILavaContact {
  /** Surface height in the frame of the effect. */
  readonly y: number;
  /** Signed distance into the lava: above 0 is lava, below 0 is rock. */
  readonly stream: number;
  /** 0 to 1. */
  readonly heat: number;
  readonly liquid: number;
}

interface ILavaProfile {
  readonly kernel: LavaKernel;
  readonly bed: LavaBed;
  /** Flow seconds per second at full heat. */
  readonly pace: number;
  readonly spray: (bed: LavaBed, scale: number, count: number, rand: () => number) => ISpray;
  readonly drops: number;
  readonly radiance: (flow: number, upwelling: number) => number;
}

interface ISpray {
  readonly mesh: InstancedMesh;
  update(flow: number, energy: number, amount: number, seconds: number): void;
}

/**
 * A lava surface with its rock, its crust and its spatter, driven by one basalt heat state.
 * @situation ask how hot and how high the lava is under the player, or freeze a lava surface
 * @constraint Make one with `createLavaFlow` or `createMagmaPool`.
 * @example const { stream, heat, y } = lava.sample(player.x, player.z); if (stream > 0) player.hurt(heat);
 */
export class LavaEffect extends VolumeEffect {
  /** Heat, crust and liquid share of the lava. Read it for damage, sound or light. */
  readonly state: ThermalBody;
  /** Relative brightness of this frame. */
  radiance = 1;
  /** Pressure of the upwellings this frame, 0 to about 3. A flow has none. */
  upwelling = 0;
  readonly #profile: ILavaProfile;
  readonly #mesh: Mesh;
  readonly #material: MeshBasicNodeMaterial;
  readonly #spray: ISpray;
  readonly #clock = uniform(0);
  readonly #warmth = uniform(1);
  readonly #liquid = uniform(1);
  readonly #crust = uniform(0);
  #amount: number;
  #cooling: number;
  #spatter: number;
  #quench = 1;
  #at = 0;
  /** Seconds of the last cut, so a seek back replays the heat before it. */
  #stopped = Number.POSITIVE_INFINITY;
  #flow = 0;
  #energy = 0;
  #stale = true;

  constructor(
    name: string,
    profile: (seed: number, size: number, quality: VolumeQuality) => ILavaProfile,
    overrides: ILavaOverrides,
  ) {
    super(name, overrides);
    this.#amount = finite(overrides.amount ?? 1, "amount", 0, 2);
    this.#cooling = finite(overrides.cooling ?? 0, "cooling", 0, 1);
    this.#spatter = finite(overrides.spatter ?? 0.57, "spatter", 0, 2);
    this.state = new ThermalBody({
      material: "basalt",
      seed: this.seed,
      heat: overrides.heat ?? 0.95,
    });
    const quality = choice(overrides.quality ?? "medium", QUALITY, "quality");
    this.#profile = profile(this.seed, this.size, quality);
    const { bed, kernel, spray, drops } = this.#profile;
    const rand = random(this.seed);
    const material = new MeshBasicNodeMaterial({ side: DoubleSide });
    material.name = name;
    material.fog = false;
    this.#material = material;
    this.#shade(kernel, bed, rand() * 17);
    this.#mesh = new Mesh(bed.geometry, material);
    this.#mesh.name = name;
    this.#spray = spray(bed, this.size, quality === "low" ? Math.ceil(drops * 0.4) : drops, rand);
    this.#spray.mesh.name = `${name} spatter`;
    this.#spray.mesh.frustumCulled = false;
    this.add(this.#mesh, this.#spray.mesh);
    this.drawBounds = bed.geometry.boundingSphere?.clone();
    // The upwellings and the spatter rise above the resting surface.
    if (this.drawBounds) this.drawBounds.radius += 2 * this.size;
    this.update(0);
  }

  get reach(): number {
    return 8 * this.size;
  }

  /** Change the heat input, the cooling or the spatter while the lava moves. */
  set(settings: ILavaSettings): this {
    const amount = finite(settings.amount ?? this.#amount, "amount", 0, 2);
    const cooling = finite(settings.cooling ?? this.#cooling, "cooling", 0, 1);
    this.#spatter = finite(settings.spatter ?? this.#spatter, "spatter", 0, 2);
    this.#amount = amount;
    this.#cooling = cooling;
    return this;
  }

  /** Cut the heat. `quench` is the active cooling: 1 freezes it fast, 0 lets it cool by itself. */
  override extinguish(quench = 1): this {
    this.#quench = finite(quench, "quench", 0, 1);
    return super.extinguish();
  }

  /** The surface under a point in the frame of the effect: for a contact, a footstep or damage. */
  sample(x: number, z: number): ILavaContact {
    const point: IBedPoint = { y: 0, stream: 0 };
    this.paint();
    this.#profile.bed.sample(finite(x, "x"), finite(z, "z"), point);
    return {
      ...point,
      heat: this.state.heat * smooth(-0.21, 0.83, point.stream),
      liquid: this.state.liquid * smooth(0.04, 0.82, point.stream),
    };
  }

  protected advance(t: number): void {
    const { bed, pace, radiance } = this.#profile;
    if (t < this.#at) this.restart();
    const from = this.#at;
    const elapsed = t - from;
    this.#at = t;
    const hot = { power: clamp(this.#amount, 0, 1), cooling: this.#cooling };
    const cut = { power: 0, cooling: this.#quench };
    const state = this.state;
    // A long seek uses longer steps, so its cost stays bounded.
    const steps = Math.min(1200, Math.ceil(elapsed * 15));
    for (let i = 0; i < steps; i++) {
      state.step(elapsed / steps, from + (i * elapsed) / steps < this.#stopped ? hot : cut);
      this.#flow += (elapsed / steps) * state.liquid ** 1.5 * pace * smooth(0.28, 0.79, state.heat);
    }
    const energy = smooth(0.26, 0.9, state.heat) * state.liquid;
    this.#clock.value = this.#flow;
    this.#warmth.value = state.heat;
    this.#liquid.value = state.liquid;
    this.#crust.value = state.crust;
    bed.pulse(this.#flow);
    this.upwelling = bed.jets.w * energy;
    this.radiance = radiance(this.#flow, this.upwelling);
    this.#energy = energy;
    this.#stale = true;
  }

  protected override paint(): void {
    if (!this.#stale) return;
    this.#stale = false;
    this.#profile.bed.move(this.#flow);
    this.#spray.update(this.#flow, this.#energy, this.#spatter, this.#at);
  }

  protected switched(lit: boolean, t: number): void {
    this.#stopped = lit ? Number.POSITIVE_INFINITY : t;
  }

  protected restart(): void {
    this.state.reset();
    this.#at = this.#flow = 0;
    if (this.lit) this.#stopped = Number.POSITIVE_INFINITY;
  }

  protected release(): void {
    this.#material.dispose();
    this.#profile.bed.geometry.dispose();
    const { mesh } = this.#spray;
    mesh.geometry.dispose();
    (mesh.material as MeshBasicNodeMaterial).dispose();
    mesh.dispose();
  }

  #shade(kernel: LavaKernel, bed: LavaBed, salt: number): void {
    type F = Node<"float">;
    type V3 = Node<"vec3">;
    type V4 = Node<"vec4">;
    const point = typed<V4>(varying(vec4(positionGeometry, attribute("lavaSkin", "float"))));
    const band = typed<V4>(varying(attribute("lavaBand", "vec4")));
    const eye = localEye();
    const flowAt = volumeSampler(flowMap());
    this.#material.fragmentNode = Fn(() =>
      vec4(
        kernel({
          point: typed<V3>(point.xyz),
          skin: point.w,
          stream: band.x,
          across: band.y,
          slope: typed<Node<"vec2">>(band.zw),
          clock: typed<F>(this.#clock),
          warmth: typed<F>(this.#warmth),
          liquid: typed<F>(this.#liquid),
          crust: typed<F>(this.#crust),
          salt: typed<F>(uniform(salt)),
          scale: typed<F>(uniform(this.size)),
          eye: typed<V3>(
            select(
              eye.w.greaterThan(0.5),
              eye.xyz,
              point.xyz.add(eye.xyz.normalize().mul(20 * this.size)),
            ),
          ),
          tint: typed<V3>(uniform(this.tint)),
          jets: typed<V4>(uniform(bed.jets)),
          flowAt,
        }),
        1,
      ),
    )() as never;
  }
}

const UP = /* @__PURE__ */ new Vector3(0, 1, 0);

// The film stretches into a short neck as a vent opens. The fragments share its phase, fly in a fan
// and cool on the way.
function poolSpray(bed: LavaBed, scale: number, count: number, rand: () => number): ISpray {
  const geometry = new IcosahedronGeometry(1, 2);
  const position = geometry.getAttribute("position");
  const shade = new Float32BufferAttribute(new Float32Array(position.count * 3), 3);
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const crust = smooth(-0.59, 1, y + 0.31 * x + 0.17 * z + 0.12 * Math.sin(5.3 * z + 2.2 * x));
    shade.setXYZ(i, 1 - 0.873 * crust, 1 - 0.985 * crust, 1 - 0.925 * crust);
    position.setXYZ(i, x * (0.963 + 0.296 * y) + 0.16 * y * y, y, z * (0.941 + 0.28 * y));
  }
  geometry.setAttribute("color", shade);
  const mesh = new InstancedMesh(
    geometry,
    new MeshBasicNodeMaterial({ vertexColors: true }),
    count,
  );
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  const color = new Color();
  for (let i = 0; i < count; i++) mesh.setColorAt(i, color);
  mesh.instanceColor?.setUsage(DynamicDrawUsage);
  const grains = Array.from({ length: count }, (_, i) => ({
    vent: bed.vents[i % 3] as IVent,
    lag: 0.429 + rand() * 0.099,
    angle: i * 2.39996 + rand() * 0.74,
    reach: 0.42 + rand() * 1.33,
    life: 0.324 + rand() * 0.32,
    radius: 0.0054 + 0.0179 * rand() ** 2,
  }));
  const body = new Object3D();
  const direction = new Vector3();
  const hit: IBedPoint = { y: 0, stream: 0 };
  return {
    mesh,
    update(flow, energy, amount) {
      mesh.visible = energy > 0.03 && amount > 0;
      if (!mesh.visible) return;
      let shown = 0;
      for (const { vent, lag, angle, reach, life, radius } of grains) {
        const release = flow * vent.rate + vent.offset - lag;
        const beat = Math.floor(release);
        const age = (release - beat) / (0.37 * vent.rate);
        if (age >= life) continue;
        const f = age / life;
        const turn = angle + beat * 2.414;
        const dx = Math.cos(turn) * reach;
        const dz = Math.sin(turn) * reach;
        const x = (vent.x + dx * (0.124 + age * 0.751)) * scale;
        const z = (vent.z + dz * (0.124 + age * 0.751)) * scale;
        const size =
          scale *
          radius *
          energy *
          Math.min(1, amount * 2) *
          smooth(0, 0.104, f) *
          (1 - smooth(0.849, 1, f));
        const neck = 1 - smooth(0.056, 0.274, f);
        const speed = 4.28 * (life - 2 * age);
        body.position.set(
          x,
          bed.sample(x, z, hit).y + 4.28 * age * (life - age) * scale * energy,
          z,
        );
        body.quaternion.setFromUnitVectors(
          UP,
          direction.set(dx * 0.751, speed, dz * 0.751).normalize(),
        );
        body.scale.set(size, size * (1.147 + 3.74 * neck + 0.433 * Math.abs(speed)), size * 0.937);
        body.updateMatrix();
        mesh.setMatrixAt(shown, body.matrix);
        const heat = energy * (1 - 0.854 * f);
        mesh.setColorAt(shown, color.setRGB(5.16 * heat, 1.053 * heat * heat, 0.055 * heat ** 3));
        shown++;
      }
      mesh.count = shown;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}

// Small drops jump at the two rapids of the channel.
function channelSpray(bed: LavaBed, scale: number, count: number, rand: () => number): ISpray {
  const material = new MeshBasicNodeMaterial();
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 1), material, count);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  const hot = new Color(0xff8127);
  const drops = Array.from(
    { length: count },
    () => [rand(), rand(), rand(), rand(), rand()] as const,
  );
  const body = new Object3D();
  const hit: IBedPoint = { y: 0, stream: 0 };
  return {
    mesh,
    update(_flow, energy, amount, seconds) {
      mesh.visible = energy > 0.03 && amount > 0;
      if (!mesh.visible) return;
      material.color.copy(hot).multiplyScalar(energy * 4.26);
      for (const [i, [a, b, c, d, e]] of drops.entries()) {
        const phase = ((seconds * (0.474 + 0.28 * b) + a) % 1) * 3.46;
        const z = (i % 2 === 0 ? 1.69 : -2.06) + 0.97 * (d - 0.5);
        const x = bed.path(z) + (c - 0.5) * 1.84;
        const height = 0.093 + 0.245 * e;
        const radius =
          (0.006 + 0.013 * e * e) * smooth(0.01, 0.069, phase) * (1 - smooth(0.6, 0.81, phase));
        const u = Math.min(phase, 0.76);
        const half = Math.max(0.000001, scale * radius * energy * Math.min(1, amount * 2));
        const y = bed.sample(x * scale, z * scale, hit).y;
        body.position.set(
          (x + 0.53 * u * (b - 0.5)) * scale,
          y + height * (3.1 * u - 4.1 * u * u) * scale * energy,
          (z + u * 0.63) * scale,
        );
        body.scale.set(half, half * (1 + 0.79 * Math.abs(0.5 - u)), half);
        body.rotation.set(phase * 6, i, 0);
        body.updateMatrix();
        mesh.setMatrixAt(i, body.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

/**
 * A lava stream in a rocky channel: plates of skin that tear along the banks, two rapids, broken basalt
 * levees, and one heat state that glows, crusts over and freezes. It flows along local Z.
 * @situation a lava river or a lava flow down a volcano slope
 * @situation lava that cools into rock after rain or a quench, and melts again
 * @constraint The stock bed is about 80 m long and 60 m wide, with a stream 3 m wide. Use `size` to scale it.
 * @constraint The surface lights itself. Scene lights do not change it, and it adds no light. Read `radiance` for a light.
 * @constraint The bed moves on the CPU. Use one `medium` bed per view, or `quality: "low"` for a distant one.
 * @constraint `ctx.add(lava)` drives the clock. Without `ctx`, call `lava.update(seconds)` each frame.
 * @override amount, color, size, lifetime, seed, heat, cooling, spatter, quality
 * @example const lava = ctx.add(createLavaFlow()); if (lava.sample(x, z).stream > 0) player.burn();
 */
export function createLavaFlow(overrides: ILavaOverrides = {}): LavaEffect {
  return new LavaEffect(
    "lava flow",
    (seed, size, quality) => ({
      kernel: channelSurface,
      bed: new ChannelBed(seed, size, quality),
      pace: 0.69,
      spray: channelSpray,
      drops: 26,
      radiance: (flow) => 0.982 + 0.067 * Math.sin(flow * 3.1) + 0.036 * Math.sin(flow * 7.61),
    }),
    overrides,
  );
}

/**
 * A magma pool inside a basalt shore: three upwellings that swell, burst and throw spatter, with a
 * cracked crust that circulates between them.
 * @situation a volcano crater, a lava lake or a magma pit in a cave or a boss arena
 * @situation bubbling lava that spits drops
 * @constraint The stock pool is about 7 m wide inside a 40 m bed. Use `size` to scale it.
 * @constraint The surface lights itself. Scene lights do not change it, and it adds no light. Read `radiance` for a light.
 * @constraint The bed moves on the CPU. Use one `medium` bed per view, or `quality: "low"` for a distant one.
 * @constraint `ctx.add(pool)` drives the clock. Without `ctx`, call `pool.update(seconds)` each frame.
 * @override amount, color, size, lifetime, seed, heat, cooling, spatter, quality
 * @example const pool = ctx.add(createMagmaPool({ size: 2 })); pool.extinguish(0.4);
 */
export function createMagmaPool(overrides: ILavaOverrides = {}): LavaEffect {
  return new LavaEffect(
    "magma pool",
    (seed, size, quality) => ({
      kernel: poolSurface,
      bed: new PoolBed(seed, size, quality),
      pace: 0.37,
      spray: poolSpray,
      drops: 54,
      radiance: (_flow, upwelling) => 0.884 + 0.352 * upwelling,
    }),
    overrides,
  );
}
