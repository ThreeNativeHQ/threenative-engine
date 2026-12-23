// Ported from FireyJS src/fire.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import { Color, PointLight } from "three";
import {
  type IFirePalette,
  type IVolumeOverrides,
  Ignition,
  QUALITY,
  VolumeEffect,
  type VolumeQuality,
  paletteOf,
  tinted,
} from "./effect.js";
import type { FlameKernel } from "./flame-kernels.js";
import { FlameVolume, type IPortSlot } from "./flame-volume.js";
import {
  TAU,
  type Vec2,
  type Vec3,
  WindHistory,
  choice,
  clamp,
  finite,
  gust,
  random,
  smooth,
  vector,
} from "./flow.js";
import { FuelField, type IFuelShape } from "./fuel-field.js";

/** One mouth of a fire: where the gas leaves the fuel. Lengths are metres, local to the effect. */
export interface IFirePort {
  readonly position?: Vec3;
  /** Horizontal lean per metre of height. */
  readonly tilt?: Vec2;
  readonly width?: number;
  readonly height?: number;
  readonly depth?: number;
  /** Strength of this port, 0 to 2. */
  readonly gain?: number;
  readonly phase?: number;
}

export interface IFlameOverrides extends IVolumeOverrides {
  /** Colour set of the flame. Default: the palette of the preset. See `FIRE_PALETTES`. */
  readonly palette?: IFirePalette;
  /** Ports that share one draw. Default: the layout of the preset. */
  readonly ports?: readonly IFirePort[];
  /** Ports that `setPorts` can use later. Default: the number of `ports`. */
  readonly capacity?: number;
  /** Wind in metres per second along x and z. Default: still air. */
  readonly wind?: Vec2;
  readonly quality?: VolumeQuality;
  /** Add a `PointLight` that follows the flame. Default: true. */
  readonly light?: boolean;
  /** Start dark and catch fire at time zero. Default: false (already burning). */
  readonly coldStart?: boolean;
}

export interface IFlameSettings {
  readonly amount?: number;
  readonly palette?: IFirePalette;
  readonly wind?: Vec2;
}

export interface IFlameProfile {
  readonly kernel: FlameKernel;
  readonly family: "wood" | "wick" | "gas" | "jet" | "magic" | "arc" | "front";
  readonly width: number;
  readonly height: number;
  readonly speed: number;
  readonly light: number;
  readonly palette: IFirePalette;
  /** Fraction of the wind that bends this flame. */
  readonly exposure: number;
  /** Seconds to die down, and to reach full height. */
  readonly decay: number;
  readonly buildup: number;
  readonly preheat?: number;
  /** Kernel variant: how sheltered a wick is, or how violent a jet is. */
  readonly style?: number;
  readonly fuel?: IFuelShape;
  /** Smallest light reach, so a centimetre-size flame still lights its surroundings. */
  readonly near?: number;
  readonly lightReach?: number;
  readonly lightHeight?: number;
  readonly ports?: readonly IFirePort[];
  /** Seconds between two readings of the valve that travel up a jet. */
  readonly valveStep?: number;
  readonly valve?: (seconds: number) => number;
  /** Ignition runs along the ports: the delay of each one. */
  readonly chase?: (port: IPortSlot, index: number, count: number) => number;
  readonly catchTime?: number;
  readonly flare?: number;
  readonly lightAt?: Vec3;
}

interface IPort extends IPortSlot {
  delay: number;
  residual: number;
}

const slot = (): IPort => ({
  x: 0,
  y: 0,
  z: 0,
  width: 1,
  height: 1,
  depth: 1,
  phase: 0,
  gain: 0,
  tiltX: 0,
  tiltZ: 0,
  delay: 0,
  residual: 0,
});

/**
 * A bank of volumetric flames with one clock, one palette and one optional light.
 * @situation move, add or remove flames of a running fire, or change its strength, palette or wind
 * @constraint Make one with a flame factory, such as `createWoodFire`. `setPorts` accepts up to `capacity` ports.
 * @example const fire = ctx.add(createWoodFire({ capacity: 8 })); fire.setPorts([{ position: [1, 0, 0] }]).set({ wind: [2, 0] });
 */
export class FlameEffect extends VolumeEffect {
  /** The light that the flame casts, or undefined with `light: false`. */
  readonly light: PointLight | undefined;
  /** Relative brightness of this frame, for a lamp, a sound or a heat shimmer of the game. */
  radiance = 1;
  /** Fuel power of this frame: `amount` times the ignition envelope. */
  power = 0;
  readonly #profile: IFlameProfile;
  readonly #volume: FlameVolume;
  readonly #banks: IPort[];
  readonly #column: WindHistory | undefined;
  readonly #ignition: Ignition;
  readonly #wind = { x: 0, z: 0 };
  #count = 0;
  #amount: number;
  #palette: IFirePalette;
  #staggered = false;
  #lightSize = 0;
  #lightGain = 0;

  constructor(name: string, profile: IFlameProfile, overrides: IFlameOverrides) {
    super(name, overrides);
    this.#profile = profile;
    const ports = overrides.ports ?? profile.ports ?? [{}];
    const capacity = overrides.capacity ?? Math.max(1, ports.length);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 4096 || ports.length > capacity)
      throw new RangeError(
        `TN_VFX_VOLUME: capacity must be an integer from ${Math.max(1, ports.length)} to 4096, got ${capacity}.`,
      );
    const tier = QUALITY[choice(overrides.quality ?? "medium", QUALITY, "quality")];
    const family = profile.family;
    this.#amount = finite(overrides.amount ?? 1, "amount", 0, 2);
    this.#palette = paletteOf(overrides.palette ?? profile.palette);
    this.#setWind(overrides.wind ?? [0, 0]);
    this.#ignition = new Ignition(
      profile.decay,
      profile.buildup,
      profile.preheat ?? 0,
      overrides.coldStart === true && family !== "arc",
    );
    this.#banks = Array.from({ length: capacity }, slot);
    for (const [i, port] of ports.entries()) this.#read(port, i, slot());
    const slices = capacity > 12 && family !== "gas" ? Math.max(12, Math.round(tier * 0.69)) : tier;
    const samples =
      family === "arc" ||
      (capacity > 12 && family === "wood") ||
      (family === "front" && slices <= 12)
        ? 1
        : family === "front" || slices < 20
          ? 2
          : 3;
    this.#volume = new FlameVolume(name, {
      kernel: profile.kernel,
      integrate: family === "wood" || family === "jet" || family === "magic",
      slices,
      samples,
      capacity,
      extinction: family === "wood" ? 6.37 : family === "gas" ? 4.78 : family === "arc" ? 13 : 7,
      wick: family === "wick",
      bends: family === "wood" || family === "wick" || family === "front",
      ...(profile.fuel ? { fuel: new FuelField(this.seed, profile.fuel, slices, capacity) } : {}),
    });
    this.#column =
      family === "wood" || family === "wick" || family === "front" ? new WindHistory() : undefined;
    this.add(this.#volume.mesh);
    if (overrides.light !== false && profile.light > 0) {
      this.light = new PointLight(0xffffff, 0, 1, 2);
      this.add(this.light);
    }
    this.#paint();
    this.setPorts(ports);
    this.update(0);
  }

  get reach(): number {
    let reach = 0;
    for (const { x, y, z, height } of this.#banks.slice(0, this.#count))
      reach = Math.max(reach, height + Math.hypot(x, y, z));
    return reach;
  }

  get portCount(): number {
    return this.#count;
  }

  /** Change the strength, the palette or the wind while the effect runs. */
  set(settings: IFlameSettings): this {
    const amount = finite(settings.amount ?? this.#amount, "amount", 0, 2);
    if (settings.palette !== undefined) paletteOf(settings.palette);
    if (settings.wind !== undefined) this.#setWind(settings.wind);
    this.#amount = amount;
    if (settings.palette !== undefined) {
      this.#palette = settings.palette;
      this.#paint();
    }
    return this;
  }

  /** Move, add or remove ports, up to `capacity`. */
  setPorts(ports: readonly IFirePort[]): this {
    if (this.released) return this;
    if (ports.length > this.#banks.length)
      throw new RangeError(
        `TN_VFX_VOLUME: ${ports.length} ports exceed the capacity of ${this.#banks.length}. Pass a larger capacity.`,
      );
    // Read every port first, so one bad value leaves the running bank intact.
    const staged = ports.map((port, i) => this.#read(port, i, slot()));
    this.#count = staged.length;
    this.#lightSize = this.#lightGain = 0;
    const { chase, lightReach = 5.8, lightHeight = 0.28, lightAt } = this.#profile;
    for (const [i, next] of staged.entries()) {
      const port = this.#banks[i] as IPort;
      Object.assign(port, next, { residual: port.residual });
      if (chase) port.delay = chase(port, i, staged.length);
      this.#volume.write(i, port);
      if (this.light && port.gain * port.height > this.#lightGain) {
        this.#lightGain = port.gain * port.height;
        this.#lightSize = port.height;
        this.light.position.set(
          port.x + port.tiltX * port.height * 0.27,
          port.y + port.height * lightHeight,
          port.z + port.tiltZ * port.height * 0.27,
        );
        this.light.distance = port.height * lightReach;
      }
    }
    if (this.light && lightAt && staged.length > 1)
      this.light.position.fromArray(lightAt).multiplyScalar(this.size);
    this.#volume.commit(staged.length);
    return this;
  }

  protected advance(t: number): void {
    const profile = this.#profile;
    const { family, speed } = profile;
    const volume = this.#volume;
    const energy = this.#amount * this.#ignition.level(t, this.lit);
    this.power = energy;
    const seed = this.seed;
    const clock = t * speed;
    if (family === "jet") {
      const step = profile.valveStep ?? 0;
      const valve = profile.valve ?? (() => 1);
      const supply = [0, 1, 2, 3].map((i) => valve(t - i * step)) as [
        number,
        number,
        number,
        number,
      ];
      volume.feed.value.set(...supply);
      this.power =
        energy * (0.413 * supply[0] + 0.327 * supply[1] + 0.183 * supply[2] + 0.077 * supply[3]);
    }
    const since = t - this.#ignition.offAt;
    const relit = t - this.#ignition.onAt;
    const pressure = profile.chase ? this.#chase(t) : 1;
    // Ignition climbs from the supply. A cut releases the last tongue instead of fading the whole.
    const fuelled = family === "wood" || family === "front";
    volume.base.value = this.lit
      ? -1
      : smooth(0, profile.decay, since) * (fuelled ? 0.67 : 0.47) - 0.13;
    volume.tip.value =
      this.lit && relit < profile.buildup
        ? 0.058 +
          1.12 *
            (this.#ignition.from + (1 - this.#ignition.from) * smooth(0, profile.buildup, relit))
        : 2;
    const style = profile.style ?? 1;
    volume.style.value = style;
    let tiltX = this.#wind.x;
    let tiltZ = this.#wind.z;
    if (this.#column) {
      // The port leans with the older gas; the sheet inside bends with the newer gas at its root.
      const flight = (family === "wick" ? 0.173 : 0.528) / speed;
      this.#column.begin(t, this.#wind.x, this.#wind.z);
      const upper = this.#column.over(flight);
      const drift = gust(t, flight, seed * 0.017);
      tiltX = upper.x * drift;
      tiltZ = upper.z * drift;
      const root = this.#column.over(flight * 0.218);
      const start = gust(t, flight * 0.218, seed * 0.017);
      volume.sway(start * root.x - tiltX, start * root.z - tiltZ);
    }
    volume.wind.value.set(tiltX, tiltZ);
    this.radiance =
      volume.show(clock, this.power > 0 ? energy : 0) * this.#glow(t, clock, relit, style);
    this.radiance *= pressure;
    if (this.light) this.#shine(clock, pressure);
  }

  protected switched(lit: boolean, t: number): void {
    if (lit === this.lit) return;
    const age = this.#chaseAge(t);
    const residual = this.#ignition.switch(lit, t);
    if (lit && this.#profile.chase)
      for (const port of this.#banks) port.residual = residual * this.#reach(port, age);
  }

  protected restart(): void {
    for (const port of this.#banks) port.residual = 0;
    this.#ignition.restart();
  }

  protected release(): void {
    this.#volume.dispose();
    this.light?.dispose();
  }

  #chaseAge(t: number): number {
    return Math.max(0, (this.lit ? t : Math.min(t, this.#ignition.offAt)) - this.#ignition.onAt);
  }

  #reach(port: IPort, age: number): number {
    return (
      port.residual +
      (1 - port.residual) * smooth(0, this.#profile.catchTime ?? 0.228, age - port.delay)
    );
  }

  /** Light the ports one after the other. Returns their mean strength. */
  #chase(t: number): number {
    const age = Math.min(1, this.#chaseAge(t));
    if (this.#count === 0 || (!this.#staggered && age >= 0.851)) return 1;
    const puffs = this.#profile.family === "gas";
    let sum = 0;
    for (let i = 0; i < this.#count; i++) {
      const port = this.#banks[i] as IPort;
      const local = age - port.delay;
      const open = this.#reach(port, age);
      const puff = puffs ? 0.27 * smooth(0, 0.07, local) * (1 - smooth(0.067, 0.18, local)) : 0;
      this.#volume.gain(i, port.gain * (open + puff * (1 - port.residual)));
      sum += open;
    }
    this.#staggered = age < 0.851;
    return sum / this.#count;
  }

  /** The brightness that a slow pulse adds, per flame family. */
  #glow(t: number, clock: number, relit: number, style: number): number {
    const family = this.#profile.family;
    if (family === "wick") {
      // A slow intake changes the light, the diameter and the tip together.
      const beat = clock + this.seed * 0.013;
      const breath =
        0.57 * Math.sin(5.41 * beat + 0.83 * Math.sin(2.07 * beat)) +
        0.32 * Math.sin(11.57 * beat + 0.47) +
        0.126 * Math.cos(21.3 * beat);
      const intake = breath * (0.291 + 0.523 * style);
      const flare =
        this.#ignition.from === 1 || !this.lit
          ? 0
          : (1 - this.#ignition.from) *
            smooth(0.032, 0.16, relit) *
            (1 - smooth(0.22, 0.91, relit));
      this.#volume.feed.value.set(flare, intake, 0, 0);
      return 1 + intake * 0.142 + flare * (this.#profile.flare ?? 0.16);
    }
    if (family === "magic")
      return 0.99 + 0.157 * Math.sin(clock * 4.673 + 0.783 * Math.sin(1.389 * clock));
    if (family === "jet") {
      const beat = clock + this.seed * 0.016;
      return (
        0.979 +
        0.087 * Math.sin(7.31 * beat + 0.53 * Math.sin(4.316 * beat)) +
        0.062 * Math.cos(12.74 * beat)
      );
    }
    if (family === "arc") return 0.48 + 0.52 * Math.abs(Math.sin(t * 37));
    return 1;
  }

  #shine(clock: number, pressure: number): void {
    const { family, light, near = 0.008 } = this.#profile;
    const phase = clock + this.seed * 0.001;
    const wobble =
      Math.sin(phase * 7) * 0.078 + Math.sin(phase * 13.4) * 0.052 + Math.sin(phase * 23.1) * 0.041;
    const pulse = family === "gas" ? pressure * (1 + wobble * 0.1) : this.radiance;
    (this.light as PointLight).intensity =
      light *
      Math.max(near, this.#lightSize * this.#lightSize) *
      (this.#lightGain / Math.max(1e-6, this.#lightSize)) *
      this.power *
      pulse;
  }

  #paint(): void {
    const { edge, body, core, light } = this.#palette;
    this.#volume.palette(tinted(edge, this.tint), tinted(body, this.tint), tinted(core, this.tint));
    this.#volume.stock.value = this.#palette === this.#profile.palette ? 1 : 0;
    this.light?.color.copy(new Color(light).multiply(this.tint));
  }

  #setWind(wind: Vec2): void {
    vector(wind, 2, "wind");
    this.#wind.x = clamp(wind[0] * this.#profile.exposure, -1.1, 1.1);
    this.#wind.z = clamp(wind[1] * this.#profile.exposure, -1.1, 1.1);
  }

  #read(port: IFirePort, i: number, out: IPort): IPort {
    const size = this.size;
    const position = vector(port.position ?? [0, 0, 0], 3, "port position");
    const tilt = vector(port.tilt ?? [0, 0], 2, "port tilt");
    const width = finite(port.width ?? this.#profile.width, "port width", 1e-5, 1e5);
    out.x = position[0] * size;
    out.y = position[1] * size;
    out.z = position[2] * size;
    out.tiltX = tilt[0];
    out.tiltZ = tilt[1];
    out.width = width * size;
    out.height = finite(port.height ?? this.#profile.height, "port height", 1e-5, 1e5) * size;
    out.depth = finite(port.depth ?? width, "port depth", 1e-5, 1e5) * size;
    out.gain = finite(port.gain ?? 1, "port gain", 0, 2);
    out.phase = finite(port.phase ?? random(this.seed + i * 173)() * 37, "port phase");
    return out;
  }
}

/** The 28 outward jets of a kitchen burner. */
export const gasRing = (): readonly IFirePort[] =>
  Array.from({ length: 28 }, (_, i) => {
    const x = Math.cos((i * TAU) / 28);
    const z = Math.sin((i * TAU) / 28);
    return {
      position: [x * 0.042, 0, z * 0.042],
      tilt: [x * 0.564, z * 0.564],
      gain: 0.97 + 0.047 * Math.sin(5.638 * i),
    };
  });
