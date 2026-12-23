// Ported from FireyJS src/exhaust.js, src/fire.js and src/propulsion.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors). GLSL transliterated to TSL.
import { BoxGeometry, DoubleSide, Mesh, PointLight, Vector2, Vector3 } from "three";
import {
  Break,
  Continue,
  Fn,
  If,
  Loop,
  float,
  modelWorldMatrix,
  positionGeometry,
  select,
  smoothstep,
  step,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import {
  type IFirePalette,
  type IVolumeOverrides,
  Ignition,
  VolumeEffect,
  type VolumeQuality,
  tinted,
} from "./effect.js";
import {
  type ExhaustKernel,
  type IExhaustScope,
  hallDischarge,
  supersonic,
  vacuumFan,
} from "./exhaust-kernels.js";
import {
  acquireFlow,
  choice,
  column,
  finite,
  localEye,
  random,
  smooth,
  typed,
  volumeSampler,
} from "./flow.js";
import { FIRE_PALETTES } from "./palettes.js";

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

export interface IExhaustOverrides extends IVolumeOverrides {
  /** Colour set of the plume. Default: the palette of the effect. See `FIRE_PALETTES`. */
  readonly palette?: IFirePalette;
  /** Ambient pressure from 0 (vacuum) to 1 (sea level). It sets the width and the shock pattern. */
  readonly pressure?: number;
  /** World height of a floor. The plume stops there. Default: no floor. */
  readonly groundY?: number;
  readonly quality?: VolumeQuality;
  /** Add a `PointLight` at the exit plane. Default: true. */
  readonly light?: boolean;
  /** Start dark and light up at time zero. Default: false (already running). */
  readonly coldStart?: boolean;
}

export interface IExhaustSettings {
  readonly amount?: number;
  readonly palette?: IFirePalette;
  readonly pressure?: number;
}

interface IExhaustProfile {
  readonly kernel: ExhaustKernel;
  readonly width: number;
  readonly height: number;
  readonly speed: number;
  readonly light: number;
  /** Radius of the exit plane, which places the light. */
  readonly radius: number;
  readonly palette: IFirePalette;
  readonly pressure: number;
  readonly buildup: number;
  /** How much a pressure pulse and a relight change the brightness. */
  readonly pulse: number;
  readonly surge: number;
  readonly steps: Readonly<Record<VolumeQuality, number>>;
}

const NARROW = { low: 22, medium: 38, high: 64 } as const;
const WIDE = { low: 29, medium: 46, high: 64 } as const;

/**
 * A jet of exhaust gas along the local +Y axis, integrated along each view ray inside one box.
 * @situation throttle a jet or rocket exhaust, change its back pressure, or read its residual heat
 * @constraint Make one with `createAfterburner`, `createMethaloxExhaust`, `createVacuumPlume` or `createHallThruster`.
 * @example const jet = ctx.add(createAfterburner()); jet.set({ amount: throttle }); nozzle.emissiveIntensity = jet.residualHeat;
 */
export class ExhaustEffect extends VolumeEffect {
  /** The light at the exit plane, or undefined with `light: false`. */
  readonly light: PointLight | undefined;
  /** Relative brightness of this frame, for a nozzle, a sound or a camera shake of the game. */
  radiance = 1;
  /** Throttle of this frame: `amount` times the ignition envelope. */
  power = 0;
  /** Heat that stays in the nozzle after a cut, 0 to 2. */
  residualHeat = 0;
  readonly #profile: IExhaustProfile;
  readonly #mesh: Mesh;
  readonly #material: MeshBasicNodeMaterial;
  readonly #flow: ReturnType<typeof acquireFlow>;
  readonly #ignition: Ignition;
  readonly #clock = uniform(0);
  readonly #throttle = uniform(0);
  readonly #pressure = uniform(1);
  readonly #natural = uniform(1);
  readonly #chamber = uniform(new Vector2());
  readonly #edge = uniform(new Vector3());
  readonly #body = uniform(new Vector3());
  readonly #core = uniform(new Vector3());
  #amount: number;
  #palette: IFirePalette;
  #cut = 0;

  constructor(name: string, profile: IExhaustProfile, overrides: IExhaustOverrides) {
    super(name, overrides);
    this.#profile = profile;
    this.#amount = finite(overrides.amount ?? 1, "amount", 0, 2);
    this.#pressure.value = finite(overrides.pressure ?? profile.pressure, "pressure", 0, 1);
    this.#palette = overrides.palette ?? profile.palette;
    this.#ignition = new Ignition(0.35, profile.buildup, 0, overrides.coldStart === true);
    const steps = profile.steps[choice(overrides.quality ?? "medium", profile.steps, "quality")];
    const ground =
      overrides.groundY === undefined ? undefined : finite(overrides.groundY, "groundY");
    // After the checks above, so a rejected option holds no shared map.
    this.#flow = acquireFlow();
    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    material.name = name;
    material.fog = false;
    material.forceSinglePass = true;
    this.#material = material;
    this.#shade(profile.kernel, steps, ground);
    const mesh = new Mesh(new BoxGeometry(), material);
    mesh.name = name;
    mesh.renderOrder = 5;
    mesh.scale.set(profile.width, profile.height, profile.width).multiplyScalar(this.size);
    mesh.position.y = mesh.scale.y / 2;
    this.#mesh = mesh;
    this.add(mesh);
    if (overrides.light !== false) {
      const radius = profile.radius * this.size;
      this.light = new PointLight(0xffffff, 0, radius * 8.6, 2);
      this.light.position.y = 0.87 * radius;
      this.add(this.light);
    }
    this.#paint();
    this.update(0);
  }

  get reach(): number {
    return this.#mesh.scale.y;
  }

  /** Change the throttle, the palette or the ambient pressure while the effect runs. */
  set(settings: IExhaustSettings): this {
    const amount = finite(settings.amount ?? this.#amount, "amount", 0, 2);
    this.#pressure.value = finite(settings.pressure ?? this.#pressure.value, "pressure", 0, 1);
    this.#amount = amount;
    if (settings.palette !== undefined) {
      this.#palette = settings.palette;
      this.#paint();
    }
    return this;
  }

  protected advance(t: number): void {
    const { speed, buildup, pulse, surge, light } = this.#profile;
    const ignition = this.#ignition;
    this.power = this.#amount * ignition.level(t, this.lit);
    const clock = t * speed;
    const beat = clock + this.seed * 0.016;
    // Chamber pressure travels through the shear layer. Lighting a cold nozzle sends one expansion
    // downstream.
    const swell =
      Math.sin(beat * 6.38 + 0.71 * Math.sin(1.412 * beat)) * 0.459 +
      Math.sin(beat * 15.353 + 0.938 * Math.sin(2.46 * beat)) * 0.317 +
      Math.cos(22.116 * beat) * 0.224;
    const relit = t - ignition.onAt;
    const kick =
      this.lit && ignition.from < 1
        ? (1 - ignition.from) *
          smooth(0.08, buildup, relit) *
          (1 - smooth(buildup, 1.53 * buildup, relit))
        : 0;
    const since = t - ignition.offAt;
    this.radiance = 1 + swell * pulse + kick * surge;
    this.residualHeat = this.lit
      ? 0
      : this.#cut * smooth(0, 0.36, since) * (1 - smooth(0.36, 2.04, since));
    this.#clock.value = clock;
    this.#throttle.value = this.power;
    this.#chamber.value.set(swell, kick);
    this.#mesh.visible = this.power > 0;
    if (this.light)
      this.light.intensity =
        this.power * this.radiance * light * (this.#profile.radius * this.size) ** 2;
  }

  protected switched(lit: boolean, t: number): void {
    const residual = this.#ignition.switch(lit, t);
    this.#cut = lit ? 0 : residual * this.#amount;
  }

  protected restart(): void {
    this.#ignition.restart();
    this.#cut = 0;
  }

  protected release(): void {
    this.#flow.release();
    this.#mesh.geometry.dispose();
    this.#material.dispose();
    this.light?.dispose();
  }

  #paint(): void {
    const { edge, body, core, light } = this.#palette;
    this.#edge.value.fromArray(tinted(edge, this.tint));
    this.#body.value.fromArray(tinted(body, this.tint));
    this.#core.value.fromArray(tinted(core, this.tint));
    this.#natural.value = this.#palette === this.#profile.palette ? 1 : 0;
    this.light?.color.set(light).multiply(this.tint);
  }

  #shade(kernel: ExhaustKernel, steps: number, groundY: number | undefined): void {
    const v = typed<V3>(positionGeometry);
    const eye = localEye();
    const toPoint = v.mul(eye.w).sub(eye.xyz);
    const from = v.sub(toPoint).abs();
    const inside = from.x.max(from.y).max(from.z).lessThan(0.5).and(eye.w.greaterThan(0.5));
    // With the eye inside, only the far faces draw. Move them forward on the same rays, so an opaque
    // faceplate does not hide all the gas in front of it.
    this.#material.positionNode = select(inside, v.mul(0.19).add(eye.xyz.mul(0.81)), v) as never;
    const point = typed<V3>(varying(v.add(vec3(0, 0.5, 0))));
    const ray = typed<V4>(varying(vec4(toPoint, eye.w)));
    // Signed world height of a sample above the floor: dot(ground.xyz, sample) + ground.w.
    const rows = [0, 1, 2, 3].map((i) => column(modelWorldMatrix, i).y);
    const [gx, gy, gz, gw] = rows as [F, F, F, F];
    const ground =
      groundY === undefined
        ? undefined
        : typed<V4>(varying(vec4(gx, gy, gz, gw.sub(gy.mul(0.5)).sub(groundY))));
    this.#material.fragmentNode = this.#march(kernel, steps, point, ray, ground) as never;
  }

  #march(kernel: ExhaustKernel, steps: number, point: V3, detail: V4, ground?: V4): V4 {
    const flowAt = volumeSampler(this.#flow.map);
    const phase = float(random(this.seed)() * 37 * 0.034);
    return typed<V4>(
      Fn(() => {
        const ray = detail.xyz.normalize().toVar();
        const origin = point.toVar();
        const eye = origin.sub(detail.xyz).toVar();
        const reach = eye
          .sub(vec3(0, 0.5, 0))
          .abs()
          .toVar();
        If(detail.w.greaterThan(0.5).and(reach.x.max(reach.y).max(reach.z).lessThan(0.5)), () => {
          origin.assign(eye);
        });
        const b = vec3(0.5, 1, 0.5).sub(origin).toVar();
        const d = step(vec3(0), ray).toVar();
        const hit = d
          .mul(b)
          .add(d.oneMinus().mul(b.oneMinus()))
          .div(ray.abs().max(0.0000001))
          .toVar();
        const span = hit.x.min(hit.y).min(hit.z).max(0).toVar();
        if (ground) clipToGround(origin, ray, span, ground);
        const throttle = this.#throttle.clamp(0, 1.35).toVar();
        const pressure = this.#pressure;
        const stretch = throttle.sqrt().mul(0.865).add(0.135).toVar();
        clipToJet(origin, ray, span, stretch, typed<F>(pressure));
        const integral = vec3(0).toVar();
        const transmit = float(1).toVar();
        If(span.greaterThan(0.00003), () => {
          const alive = smoothstep(0, 0.11, throttle);
          const flicker = this.#chamber.x.mul(0.056).add(0.964).add(this.#chamber.y.mul(0.172));
          // Samples move towards the hot exit, where the mean free path is shortest. The Jacobian keeps
          // the total optical path intact from every side.
          const nearExit = origin.y.min(origin.y.add(span.mul(ray.y)));
          const skew = ray.y
            .mul(1.34)
            .mul(span)
            .div(stretch)
            .clamp(-0.78, 0.78)
            .mul(smoothstep(0, 0.32, nearExit.div(stretch)).oneMinus())
            .toVar();
          const absorption = alive.mul(5.6).mul(throttle.mul(0.8).add(0.31)).toVar();
          Loop(steps, ({ i }) => {
            const node = float(typed<Node<"int">>(i)).add(0.5).div(steps).toVar();
            const segment = span
              .div(steps)
              .mul(skew.mul(node.mul(2).sub(1)).add(1))
              .toVar();
            const at = origin
              .add(ray.mul(node.mul(skew.mul(node.oneMinus()).oneMinus()).mul(span)))
              .toVar();
            const y = at.y.div(stretch).toVar();
            const p = at.xz.mul(2).toVar();
            const radius = p.length().toVar();
            If(y.greaterThanEqual(1).or(radius.greaterThanEqual(1)), () => {
              Continue();
            });
            const gate = smoothstep(0.61, 1, y)
              .oneMinus()
              .mul(smoothstep(0.78, 0.999, radius).oneMinus())
              .toVar();
            if (ground)
              gate.mulAssign(smoothstep(0, 0.164 * this.size, ground.xyz.dot(at).add(ground.w)));
            const coord = vec3(
              p.x.mul(0.62).add(phase),
              y.mul(1.24).sub(this.#clock.mul(0.814)),
              p.y.mul(0.62),
            ).toVar();
            const shear = flowAt(coord.mul(0.71)).sub(0.5).toVar();
            const vortices = flowAt(coord.mul(1.94).add(shear.zxy.mul(0.26)))
              .sub(0.5)
              .toVar();
            const detailEddy = flowAt(coord.mul(4.43).add(vortices.xyz.mul(0.128)))
              .sub(0.5)
              .toVar();
            const scope = typed<IExhaustScope>({
              p,
              radius,
              y,
              ray,
              segment,
              stretch,
              throttle,
              phase,
              t: this.#clock,
              shear,
              vortices,
              detailEddy,
              noise: shear.y
                .mul(0.62)
                .add(vortices.z.mul(0.32))
                .add(detailEddy.y.mul(0.19))
                .toVar(),
              gate,
              pressure,
              natural: this.#natural,
              swell: this.#chamber.x,
              surge: this.#chamber.y,
              edge: this.#edge,
              body: this.#body,
              core: this.#core,
              density: float(0).toVar(),
              energy: float(0).toVar(),
              shock: float(0).toVar(),
              skirt: float(0).toVar(),
              aperture: float(0).toVar(),
              tint: vec3(0).toVar(),
              flowAt,
            });
            kernel(scope);
            const alpha = absorption
              .mul(segment)
              .negate()
              .mul(scope.density)
              .exp()
              .oneMinus()
              .toVar();
            const color = scope.tint.mul(throttle.mul(0.71).add(0.33)).mul(flicker);
            integral.addAssign(color.mul(transmit.mul(alpha)));
            transmit.mulAssign(alpha.oneMinus());
            If(transmit.lessThan(0.004), () => {
              Break();
            });
          });
        });
        const opacity = transmit.oneMinus();
        return vec4(integral.div(opacity.max(0.0001)), opacity);
      })(),
    );
  }
}

/** Keep only the part of the interval above the floor plane. */
function clipToGround(origin: V3, ray: V3, span: F, ground: V4): void {
  const entry = ground.xyz.dot(origin).add(ground.w).toVar();
  const slope = ground.xyz.dot(ray).toVar();
  If(entry.lessThan(0), () => {
    const skip = select(slope.lessThan(0.000001), float(1e9), entry.negate().div(slope)).toVar();
    origin.addAssign(ray.mul(skip.min(4)));
    span.assign(span.sub(skip).max(0));
  }).ElseIf(slope.lessThan(-0.000001), () => {
    span.assign(span.min(entry.negate().div(slope)));
  });
}

/** Clip to a conservative cylinder: near the exit, the box is three times wider than the jet. */
function clipToJet(origin: V3, ray: V3, span: F, stretch: F, pressure: F): void {
  const a = ray.xz.dot(ray.xz).toVar();
  If(a.greaterThan(0.000001), () => {
    const farY = origin.y.max(origin.y.add(span.mul(ray.y))).div(stretch);
    const cutoff = farY.mul(pressure.oneMinus().mul(0.411).add(0.362)).add(0.217).min(0.5).toVar();
    const projection = origin.xz.dot(ray.xz).toVar();
    const discriminant = projection
      .mul(projection)
      .sub(a.mul(origin.xz.dot(origin.xz).sub(cutoff.mul(cutoff))))
      .toVar();
    const reach = discriminant.max(0).sqrt().toVar();
    const first = projection.negate().sub(reach).div(a).max(0).toVar();
    span.assign(
      select(
        discriminant.lessThanEqual(0),
        float(0),
        span.min(reach.sub(projection).div(a)).sub(first).max(0),
      ),
    );
    origin.addAssign(ray.mul(first));
  });
}

/**
 * A jet engine afterburner: a shock diamond train inside a violet-blue shear layer that opens into
 * the wake, along the local +Y axis.
 * @situation a fighter jet afterburner or a turbine exhaust with visible shock diamonds
 * @situation a hover engine, a jet pack or a boost flame behind a vehicle
 * @constraint The stock plume is 6.7 m long and 3.1 m wide. Use `size` to fit the nozzle.
 * @constraint It blends over the scene behind it. Geometry inside the plume does not cut into the gas.
 * @constraint `ctx.add(jet)` drives the clock. Without `ctx`, call `jet.update(seconds)` each frame.
 * @override palette, color, amount, size, lifetime, seed, pressure, groundY, quality, light, coldStart
 * @example const jet = createAfterburner({ size: 0.6 }); jet.rotation.x = Math.PI / 2; ship.add(jet);
 */
export function createAfterburner(overrides: IExhaustOverrides = {}): ExhaustEffect {
  return new ExhaustEffect(
    "afterburner",
    {
      kernel: supersonic(false),
      width: 3.08,
      height: 6.7,
      speed: 1.15,
      light: 9.25,
      radius: 0.514,
      palette: FIRE_PALETTES.afterburner,
      pressure: 1,
      buildup: 0.78,
      pulse: 0.057,
      surge: 0.26,
      steps: NARROW,
    },
    overrides,
  );
}

/**
 * A methane and oxygen rocket exhaust: a long cyan core with short hot knots. `pressure` widens the
 * jet from sea level to altitude, and `groundY` stops it at a launch pad.
 * @situation a rocket engine exhaust plume at launch, a booster landing burn or a lander engine
 * @situation a blue rocket flame that widens while the ship climbs
 * @constraint The stock plume is 7.6 m long. Use `size` to fit the nozzle. Rotate the object to aim it.
 * @constraint `ctx.add(jet)` drives the clock. Without `ctx`, call `jet.update(seconds)` each frame.
 * @override palette, color, amount, size, lifetime, seed, pressure, groundY, quality, light, coldStart
 * @example const engine = ctx.add(createMethaloxExhaust({ groundY: 0 })); engine.rotation.x = Math.PI; engine.set({ pressure: 0.3 });
 */
export function createMethaloxExhaust(overrides: IExhaustOverrides = {}): ExhaustEffect {
  return new ExhaustEffect(
    "methalox exhaust",
    {
      kernel: supersonic(true),
      width: 2.89,
      height: 7.6,
      speed: 1.45,
      light: 9.25,
      radius: 0.411,
      palette: FIRE_PALETTES.methane,
      pressure: 1,
      buildup: 0.48,
      pulse: 0.073,
      surge: 0.26,
      steps: NARROW,
    },
    overrides,
  );
}

/**
 * An upper stage exhaust in vacuum: thin fans of gas that open at once from the bell and fade.
 * @situation a rocket or a spaceship engine burn in space
 * @situation a wide, faint engine plume with no shock diamonds
 * @constraint The stock plume is 9.7 m long. Use `size` to fit the nozzle.
 * @constraint `ctx.add(plume)` drives the clock. Without `ctx`, call `plume.update(seconds)` each frame.
 * @override palette, color, amount, size, lifetime, seed, pressure, groundY, quality, light, coldStart
 * @example const burn = createVacuumPlume({ coldStart: true }); ship.add(burn); burn.extinguish();
 */
export function createVacuumPlume(overrides: IExhaustOverrides = {}): ExhaustEffect {
  return new ExhaustEffect(
    "vacuum plume",
    {
      kernel: vacuumFan,
      width: 5.62,
      height: 9.7,
      speed: 0.61,
      light: 9.25,
      radius: 0.787,
      palette: FIRE_PALETTES.vacuum,
      pressure: 0,
      buildup: 0.51,
      pulse: 0.057,
      surge: 0.26,
      steps: WIDE,
    },
    overrides,
  );
}

/**
 * A Hall effect ion thruster: a rotating ring discharge, a thin blue beam and a small cathode jet.
 * @situation an ion drive, an electric thruster or a satellite engine
 * @situation a quiet blue ring glow for a sci-fi engine
 * @constraint The stock plume is 2.7 m long for a 48 cm thruster. Use `size` for another scale.
 * @constraint `ctx.add(thruster)` drives the clock. Without `ctx`, call `thruster.update(seconds)` each frame.
 * @override palette, color, amount, size, lifetime, seed, pressure, groundY, quality, light, coldStart
 * @example const ion = createHallThruster({ amount: 0.8 }); satellite.add(ion);
 */
export function createHallThruster(overrides: IExhaustOverrides = {}): ExhaustEffect {
  return new ExhaustEffect(
    "hall thruster",
    {
      kernel: hallDischarge,
      width: 1.66,
      height: 2.68,
      speed: 0.47,
      light: 1.1,
      radius: 0.239,
      palette: FIRE_PALETTES.xenon,
      pressure: 0,
      buildup: 0.774,
      pulse: 0.029,
      surge: 0.09,
      steps: WIDE,
    },
    overrides,
  );
}
