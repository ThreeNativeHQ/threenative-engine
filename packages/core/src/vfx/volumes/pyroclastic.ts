// Ported from FireyJS src/ash-flow.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import { DoubleSide, Mesh, Sphere, Vector2, Vector3 } from "three";
import { Continue, Fn, If, Loop, float, mix, uniform, varying, vec3, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";
import { AshField, ashRelief } from "./ash-field.js";
import { ashCloud } from "./ash-kernel.js";
import { type IVolumeOverrides, VolumeEffect, type VolumeQuality, tinted } from "./effect.js";
import { facingSlices, sliceGeometry } from "./flame-volume.js";
import {
  type Vec2,
  type Vec3,
  WindHistory,
  choice,
  clamp,
  finite,
  localEye,
  random,
  smooth,
  typed,
  vector,
  volumeSampler,
} from "./flow.js";

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

export interface IPyroclasticOverrides extends IVolumeOverrides {
  /** Points of the path down the slope, in metres. Default: a 34 m descent along +Z. */
  readonly path?: readonly Vec3[];
  /** Width of the head in metres. Default: 9. */
  readonly width?: number;
  /** Seconds from the vent to the end of the path. Default: 8. */
  readonly duration?: number;
  /** Wind in metres per second along x and z. It bends the risen ash. */
  readonly wind?: Vec2;
  /** Terrain height at a point, so that the head hugs the ground beside the path. */
  readonly ground?: (x: number, z: number) => number;
  readonly quality?: VolumeQuality;
}

export interface IPyroclasticSettings {
  readonly amount?: number;
  readonly wind?: Vec2;
}

const SLICES = { low: 30, medium: 54, high: 83 } as const;
const SAMPLES = 2;
const GRAY = {
  edge: [0.006, 0.007, 0.012],
  body: [0.136, 0.129, 0.143],
  core: [0.642, 0.492, 0.326],
} as const;

/** A route with an arc-length parameter. */
class Route {
  readonly nodes: readonly Vector3[];
  readonly length: number;
  readonly #at: readonly number[];

  constructor(points: readonly Vec3[]) {
    if (points.length < 2) throw new RangeError("TN_VFX_VOLUME: path needs at least two points.");
    this.nodes = points.map((point) => new Vector3(...vector(point, 3, "path point")));
    let sum = 0;
    this.#at = this.nodes.map((node, i) => {
      const step = i === 0 ? 0 : node.distanceTo(this.nodes[i - 1] as Vector3);
      if (i > 0 && step < 1e-6)
        throw new RangeError(`TN_VFX_VOLUME: path point ${i} repeats the point before it.`);
      sum += step;
      return sum;
    });
    this.length = sum;
  }

  at(distance: number, out: Vector3): Vector3 {
    const d = clamp(distance, 0, this.length);
    let i = 1;
    while (i < this.nodes.length - 1 && (this.#at[i] as number) < d) i++;
    const start = this.#at[i - 1] as number;
    return out.lerpVectors(
      this.nodes[i - 1] as Vector3,
      this.nodes[i] as Vector3,
      (d - start) / ((this.#at[i] as number) - start),
    );
  }
}

/**
 * Dense lobes that stay on the terrain, and fines that lift off and take the wind.
 * @situation read where the head of an ash avalanche is, or how dark the ground under it is
 * @constraint Make one with `createPyroclasticFlow`.
 * @example if (flow.front.distanceTo(player.position) < 6) player.engulf(); sun.intensity = 3 * (1 - flow.shadowAt(x, y, z));
 */
export class PyroclasticEffect extends VolumeEffect {
  /** Position of the head, in the frame of the effect. */
  readonly front = new Vector3();
  /** Share of the path that the head has covered, 0 to 1. */
  progress = 0;
  /** Density of this frame, 0 to `amount`. */
  power = 0;
  readonly #route: Route;
  readonly #field: AshField;
  readonly #mesh: Mesh;
  readonly #material: MeshBasicNodeMaterial;
  readonly #width: number;
  readonly #duration: number;
  readonly #ground: ((x: number, z: number) => number) | undefined;
  readonly #random: readonly number[];
  readonly #air = new WindHistory();
  readonly #uniforms = {
    clock: uniform(0),
    power: uniform(1),
    span: uniform(new Vector3()),
    head: uniform(new Vector3()),
    offset: uniform(new Vector3()),
    heading: uniform(new Vector2(0, 1)),
  };
  // A finite chord smooths the heading through a corner of the path.
  readonly #behind = new Vector3();
  readonly #ahead = new Vector3();
  readonly #point = new Vector3();
  #tx = 0;
  #tz = 1;
  #amount: number;
  #wind: Vec2 = [0, 0];
  /** Seconds when the flow left the vent, moved on by each pause in the supply, and of the last cut. */
  #start = 0;
  #stopped = Number.POSITIVE_INFINITY;
  #relit = 0;
  #clock = 0;
  #travel = 0;
  #stale = false;

  constructor(name: string, overrides: IPyroclasticOverrides) {
    super(name, overrides);
    this.#amount = finite(overrides.amount ?? 1, "amount", 0, 2);
    this.#width = finite(overrides.width ?? 9, "width", 0.001, 1e5) * this.size;
    this.#duration = finite(overrides.duration ?? 8, "duration", 0.01, 3600);
    this.#ground = overrides.ground;
    this.#setWind(overrides.wind ?? [1.6, 0.1]);
    this.#route = new Route(
      overrides.path ?? [
        [0, 10, -16],
        [-1, 6, -9],
        [1, 1.3, 1],
        [0, 0, 13],
      ],
    );
    const quality = choice(overrides.quality ?? "medium", SLICES, "quality");
    this.#field = new AshField(this.#route.nodes, this.#width, quality);
    this.#random = Array.from({ length: 34 * 5 }, random(this.seed));
    const slices = SLICES[quality];
    const geometry = sliceGeometry(slices);
    geometry.instanceCount = 1;
    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    material.name = name;
    material.fog = false;
    material.forceSinglePass = true;
    this.#material = material;
    this.#shade(slices);
    this.#mesh = new Mesh(geometry, material);
    this.#mesh.name = name;
    this.#mesh.renderOrder = 5;
    this.#mesh.frustumCulled = false;
    this.#mesh.scale.copy(this.#field.size);
    this.#uniforms.span.value.copy(this.#field.size).divideScalar(this.#width);
    this.add(this.#mesh);
    // The density window of a long path reaches less than 5 widths from the path.
    this.drawBounds = new Sphere().setFromPoints([...this.#route.nodes]);
    this.drawBounds.radius += 5 * this.#width;
    this.update(0);
  }

  get reach(): number {
    return this.#route.length + this.#width;
  }

  /** Change the density or the wind while the flow runs. */
  set(settings: IPyroclasticSettings): this {
    const amount = finite(settings.amount ?? this.#amount, "amount", 0, 2);
    if (settings.wind !== undefined) this.#setWind(settings.wind);
    this.#amount = amount;
    return this;
  }

  /** Shade that the cloud throws on a point of the ground, 0 to 1. */
  shadowAt(x: number, y: number, z: number): number {
    this.paint();
    return this.power > 0 ? clamp(this.power, 0, 1) * this.#field.shadowAt(x, y, z) : 0;
  }

  protected advance(seconds: number): void {
    // A relight moved the start. Before it, the flow shows its first run again.
    if (seconds < this.#relit) this.restart();
    this.#air.begin(seconds, ...this.#wind);
    this.#clock = this.#ran(seconds);
    const t = this.#clock / this.#duration;
    const travel = this.#route.length * clamp(0.426 * t + 0.631 * smooth(-0.02, 1.145, t), 0, 1);
    this.#route.at(travel, this.front);
    this.#travel = travel;
    this.progress = travel / this.#route.length;
    const fade = 1 - smooth(0, 2.4, Math.max(0, seconds - this.#stopped));
    this.power = this.#amount * fade * (1 - smooth(0.91, 1.66, t));
    this.#mesh.visible = this.power > 0;
    this.#uniforms.clock.value = seconds;
    this.#stale = this.#mesh.visible;
  }

  protected override paint(): void {
    if (!this.#stale) return;
    this.#stale = false;
    const t = this.#clock / this.#duration;
    const travel = this.#travel;
    const pressure = clamp(this.#amount * 0.84, 0.04, 1.18);
    this.#field.begin(this.#route.at(Math.max(0, travel - this.#width * 1.0902), this.#point));
    this.#turn(travel);
    const { power, head, offset, heading } = this.#uniforms;
    power.value = this.power;
    head.value.copy(this.front).sub(this.#field.origin).divideScalar(this.#width);
    offset.value.copy(this.#field.origin).divideScalar(this.#width);
    heading.value.set(this.#tx, this.#tz);
    this.#head(travel, t, pressure);
    this.#wake(travel, t, pressure);
    this.#column(t, pressure);
    this.#field.illuminate();
    const { origin, size } = this.#field;
    this.#mesh.position.set(origin.x + size.x / 2, origin.y, origin.z + size.z / 2);
  }

  protected switched(lit: boolean, seconds: number): void {
    // A finished flow starts again from the vent.
    const ran = this.#ran(seconds);
    if (lit) {
      this.#start = seconds - (ran < this.#duration ? ran : 0);
      this.#relit = seconds;
    }
    this.#stopped = lit ? Number.POSITIVE_INFINITY : seconds;
  }

  #ran(seconds: number): number {
    return Math.max(0, Math.min(seconds, this.#stopped) - this.#start);
  }

  protected restart(): void {
    this.#start = this.#relit = 0;
    if (this.lit) this.#stopped = Number.POSITIVE_INFINITY;
  }

  protected release(): void {
    this.#field.texture.dispose();
    this.#mesh.geometry.dispose();
    this.#material.dispose();
  }

  #setWind(wind: Vec2): void {
    vector(wind, 2, "wind");
    this.#wind = [clamp(wind[0], -12, 12), clamp(wind[1], -12, 12)];
  }

  #turn(distance: number): void {
    const step = Math.min(this.#route.length * 0.18, this.#width * 0.31);
    this.#route.at(distance - step, this.#behind);
    this.#route.at(distance + step, this.#ahead);
    const dx = this.#ahead.x - this.#behind.x;
    const dz = this.#ahead.z - this.#behind.z;
    const length = Math.hypot(dx, dz);
    this.#tx = length > 1e-8 ? dx / length : 0;
    this.#tz = length > 1e-8 ? dz / length : 1;
  }

  #roll(i: number, k: number): number {
    return this.#random[i * 5 + k] as number;
  }

  /** The head and its shoulders stay low. Smaller fingers overtake each other, and the crown tips back. */
  #head(travel: number, t: number, pressure: number): void {
    const width = this.#width;
    const field = this.#field;
    const runout = smooth(0.875, 1.51, t);
    const span = width * (0.545 + 0.746 * this.progress + 0.141 * runout);
    const reach = width * (2.583 + 0.478 * this.progress);
    const fan = [0, -0.331, 0.318, -0.566, 0.582];
    const point = this.#point;
    for (let i = 0; i < 34; i++) {
      const u = i < 5 ? 0 : (i - 4) / 29;
      const advance = travel - u * reach * (0.639 + 0.361 * u);
      if (advance < 0) continue;
      const nose = 1 - smooth(0.043, 0.417, u);
      this.#route.at(advance, point);
      this.#turn(advance);
      const [tx, tz] = [this.#tx, this.#tz];
      const spin = this.#clock * (1.09 + 0.421 * this.#roll(i, 2)) + this.#roll(i, 1) * 17.24;
      const radius = span * (0.28 + 0.127 * this.#roll(i, 1)) * (1 + 0.069 * Math.sin(spin));
      const side = fan[i] ?? (this.#roll(i, 0) - 0.5) * (0.736 + 0.559 * nose);
      const lateral = span * (side + 0.069 * Math.sin(spin * 0.84));
      const along =
        span *
        ((this.#roll(i, 3) - 0.5) * 0.148 + nose * (0.153 * Math.cos(spin) - 0.296 * side * side));
      const x = point.x + tz * lateral + tx * along;
      const z = point.z - tx * lateral + tz * along;
      const y = this.#ground ? finite(this.#ground(x, z), "ground height") : point.y;
      const r = radius * (i < 3 ? 1.098 : i < 5 ? 0.743 : 1);
      const h =
        r *
        (0.582 +
          0.58 * this.#roll(i, 4) +
          u * 0.277 -
          0.216 * nose +
          0.133 * Math.sin(spin + 0.66)) *
        (1 - 0.18 * runout);
      const mass =
        pressure *
        (u === 0 ? 1 : smooth(0, width * 0.32, advance)) *
        (1 - 0.529 * smooth(0.28, 1, u));
      const rise = this.#ahead.y - this.#behind.y;
      const tilt = clamp(
        rise / Math.max(0.00001, this.#ahead.distanceTo(this.#behind)),
        -0.794,
        0.49,
      );
      field.lobe({
        x,
        y: y + h * 0.392,
        z,
        rx: r,
        ry: h,
        rz: r * 1.13,
        gain: mass,
        basal: 0.97,
        tx,
        tz,
        tilt: tilt * 0.831,
      });
      // The leading edge drags a cooler fringe of dust across the rocks.
      if (i < 10)
        field.lobe({
          x: x + tx * 0.67 * r,
          y: y + h * 0.089,
          z: z + tz * 0.67 * r,
          rx: r * 0.965,
          ry: h * 0.438,
          rz: r * 0.998,
          gain: mass * 0.789,
          basal: 0.633,
          tx,
          tz,
          tilt,
        });
      if (i % 3 === 0)
        field.lobe({
          x: x - tx * 0.31 * r,
          y: y + h * 0.914,
          z: z - tz * 0.31 * r,
          rx: r * 0.868,
          ry: r * 0.96,
          rz: r * 0.929,
          gain: mass * 0.847,
          basal: 0.171,
          tx,
          tz,
          tilt: tilt * 0.131,
        });
    }
  }

  /** Shed material hangs over the track. Each parcel rises on its own clock. */
  #wake(travel: number, t: number, pressure: number): void {
    const width = this.#width;
    const point = this.#point;
    for (let i = 0; i < 24; i++) {
      const s = ((i + this.#roll(i, 0) * 0.793) / 24) * this.#route.length;
      const age = (travel - s) / width + Math.max(0, t - 1) * 1.62;
      if (age <= 0 || age > 3.86) continue;
      const growth = smooth(0, 0.63, age);
      const rise = smooth(0, 2.88, age);
      const drift = this.#air.over(age * 1.39);
      this.#route.at(s + width * 0.224 * growth, point);
      this.#turn(s);
      const side = (this.#roll(i, 2) - 0.5) * width * (0.79 + 0.296 * growth);
      const radius = width * (0.208 + 0.148 * growth + 0.153 * this.#roll(i, 1));
      this.#field.lobe({
        x: point.x + this.#tz * side + width * 0.138 * rise * clamp(drift.x, -4, 4),
        y:
          point.y +
          radius * 0.67 +
          width * (0.267 * growth + 0.32 * rise) * (0.65 + 0.57 * this.#roll(i, 4)),
        z: point.z - this.#tx * side + width * 0.138 * rise * clamp(drift.z, -4, 4),
        rx: radius,
        ry: radius * 1.268,
        rz: radius * 1.119,
        gain: pressure * smooth(0, 0.437, age) * (1 - smooth(1.13, 3.83, age)),
        basal: 0.072,
        tx: this.#tx,
        tz: this.#tz,
      });
    }
  }

  /** A continuous column keeps the source distinct from the moving front. */
  #column(t: number, pressure: number): void {
    const width = this.#width;
    const point = this.#route.at(0, this.#point);
    for (let i = 0; i < 6; i++) {
      const age = (this.#clock * 0.187 + i / 6) % 1;
      const drift = this.#air.over(age * 4.179);
      const r = width * (0.236 + 0.271 * age);
      const weight =
        smooth(0, 0.18, age) * (1 - smooth(0.537, 0.925, age)) * (1 - smooth(0.78, 1.189, t));
      this.#field.lobe({
        x: point.x + width * age * (0.142 * clamp(drift.x, -4, 4) + 0.097 * Math.sin(16 * age + i)),
        y: point.y + age * width * 1.86,
        z: point.z + width * age * (0.142 * clamp(drift.z, -4, 4) + 0.11 * Math.cos(11 * age + i)),
        rx: r,
        ry: r * 1.483,
        rz: r,
        gain: pressure * weight * 0.593,
        basal: 0,
        tx: 0,
        tz: 1,
      });
    }
  }

  #shade(slices: number): void {
    const eye = localEye();
    const middle = vec3(0, 0.5, 0).mul(eye.w);
    const { p, ray: step } = facingSlices(typed<V3>(eye.xyz.sub(middle)), typed<F>(eye.w));
    this.#material.positionNode = p as never;
    const point = typed<V3>(varying(p));
    const view = typed<V3>(varying(step));
    const flowAt = volumeSampler(ashRelief());
    const fuelAt = volumeSampler(this.#field.texture);
    const rgb = (value: readonly [number, number, number]) =>
      typed<V3>(vec3(...tinted(value, this.tint)));
    const { clock, power, span, head, offset, heading } = this.#uniforms;
    this.#material.fragmentNode = typed<V4>(
      Fn(() => {
        const ray = view.toVar();
        const opticalStep = ray
          .length()
          .min(1.73)
          .mul(7 / (slices * SAMPLES))
          .toVar();
        const integrated = vec3(0).toVar();
        const opacity = float(0).toVar();
        Loop(SAMPLES, ({ i }) => {
          const along = float(typed<Node<"int">>(i)).add(0.5).div(SAMPLES).sub(0.5);
          const cell = point.add(ray.div(slices).mul(along)).toVar();
          If(
            cell.y
              .lessThan(0)
              .or(cell.y.greaterThan(1))
              .or(cell.xz.dot(cell.xz).greaterThan(0.512)),
            () => {
              Continue();
            },
          );
          const { pigment, alpha } = ashCloud(
            typed<Parameters<typeof ashCloud>[0]>({
              cell,
              span,
              head,
              offset,
              heading,
              ray,
              opticalStep,
              clock,
              power,
              edge: rgb(GRAY.edge),
              body: rgb(GRAY.body),
              core: rgb(GRAY.core),
              flowAt,
              fuelAt,
            }),
          );
          integrated.assign(mix(integrated, pigment, alpha));
          opacity.addAssign(opacity.oneMinus().mul(alpha));
        });
        return vec4(integrated.div(opacity.max(0.00001)), opacity);
      })(),
    ) as never;
  }
}

/**
 * A pyroclastic flow: a dense, ground-hugging ash front that runs down a path, billows over a hot base
 * and leaves a rising wake that the wind takes.
 * @situation a volcanic eruption that sends an ash avalanche down the slope
 * @situation a giant dust front, a collapse cloud or a sandstorm wall
 * @constraint Give `path` in metres in the frame of the effect. `size` scales the cloud, not the path.
 * @constraint It builds its density field on the CPU each frame. Use one per view, and `quality: "low"` on a phone.
 * @constraint `ctx.add(flow)` drives the clock. Without `ctx`, call `flow.update(seconds)` each frame.
 * @constraint It draws the dense current only. Add `createDustCloud` layers at `flow.front` for loose dust.
 * @override path, width, duration, wind, ground, amount, color, size, lifetime, seed, quality
 * @example const flow = ctx.add(createPyroclasticFlow({ path: slope, width: 14, ground: (x, z) => terrain.heightAt(x, z) }));
 */
export function createPyroclasticFlow(overrides: IPyroclasticOverrides = {}): PyroclasticEffect {
  return new PyroclasticEffect("pyroclastic flow", overrides);
}
