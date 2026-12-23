// Ported from FireyJS src/volume.js and src/flame-field.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors). GLSL transliterated to TSL.
import {
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import {
  Continue,
  Fn,
  If,
  Loop,
  attribute,
  float,
  floor,
  mix,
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
import type { Rgb } from "./effect.js";
import { type FlameKernel, type IFlameScope, flameTransfer } from "./flame-kernels.js";
import { acquireFlow, localEye, typed, volumeSampler } from "./flow.js";
import type { FuelField } from "./fuel-field.js";

type F = Node<"float">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

export interface IPortSlot {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  phase: number;
  gain: number;
  tiltX: number;
  tiltZ: number;
}

export interface IFlameVolumeOptions {
  readonly kernel: FlameKernel;
  /** Integrates the reaction sheet between consecutive samples instead of at each one. */
  readonly integrate: boolean;
  readonly slices: number;
  readonly samples: number;
  readonly capacity: number;
  readonly extinction: number;
  /** The wick flame mixes its own blue foot. */
  readonly wick?: boolean;
  /** Bends the sheet inside the port as a gust passes. */
  readonly bends?: boolean;
  readonly fuel?: FuelField;
}

/**
 * Emission integrated in depth-tested slices that face the eye. An opaque log hides the rear of a
 * tongue while the near half stays in front, with no copy of the scene colour or depth, and one
 * draw holds every port of a bank.
 */
export class FlameVolume {
  readonly mesh: Mesh;
  readonly clock = uniform(0);
  readonly power = uniform(0);
  readonly style = uniform(1);
  readonly stock = uniform(1);
  readonly base = uniform(-1);
  readonly tip = uniform(2);
  readonly wind = uniform(new Vector2());
  readonly bend = uniform(new Vector2());
  readonly feed = uniform(new Vector4(1, 1, 1, 1));
  readonly #edge = uniform(new Vector3());
  readonly #body = uniform(new Vector3());
  readonly #core = uniform(new Vector3());
  readonly #port: InstancedBufferAttribute;
  readonly #extent: InstancedBufferAttribute;
  readonly #lean: InstancedBufferAttribute;
  readonly #geometry: InstancedBufferGeometry;
  readonly #material: MeshBasicNodeMaterial;
  readonly #flow = acquireFlow();
  readonly #fuel: FuelField | undefined;
  #count = 0;

  constructor(name: string, options: IFlameVolumeOptions) {
    this.#fuel = options.fuel;
    const geometry = sliceGeometry(options.slices);
    const instanced = (key: string) => {
      const data = new InstancedBufferAttribute(new Float32Array(options.capacity * 4), 4);
      data.setUsage(DynamicDrawUsage);
      geometry.setAttribute(key, data);
      return data;
    };
    this.#port = instanced("port");
    this.#extent = instanced("extent");
    this.#lean = instanced("lean");
    this.#geometry = geometry;
    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    material.name = name;
    material.fog = false;
    material.forceSinglePass = true;
    this.#material = material;
    this.#shade(options);
    this.mesh = new Mesh(geometry, material);
    this.mesh.name = name;
    this.mesh.renderOrder = 5;
    // ponytail: the unit-quad bounds say nothing about the ports, and a vertex-only cost is small.
    this.mesh.frustumCulled = false;
  }

  palette(edge: Rgb, body: Rgb, core: Rgb): void {
    this.#edge.value.fromArray(edge);
    this.#body.value.fromArray(body);
    this.#core.value.fromArray(core);
  }

  write(i: number, port: IPortSlot): void {
    let phase = port.phase;
    const layers = this.#fuel?.layers ?? 1;
    // The integer part of a bounded phase carries the fuel layer of this port.
    if (layers > 1) phase = (i % layers) * 128 + (((phase % 128) + 128) % 128);
    this.#port.setXYZW(i, port.x, port.y, port.z, phase);
    this.#extent.setXYZW(i, port.width, port.height, port.depth, port.gain);
    this.#lean.setXYZW(i, port.tiltX, port.tiltZ, 0, 0);
  }

  gain(i: number, value: number): void {
    this.#extent.setW(i, value);
    this.#extent.needsUpdate = true;
  }

  commit(count: number): void {
    this.#count = count;
    this.#geometry.instanceCount = count;
    this.#port.needsUpdate = this.#extent.needsUpdate = this.#lean.needsUpdate = true;
  }

  /** Bend by at most a sixth of the width at mid-height, so the sheet stays inside its port. */
  sway(dx: number, dz: number): void {
    const h = this.#extent.getY(0) * 1.84;
    this.bend.value.set(
      Math.tanh((h * dx) / Math.max(1e-5, this.#extent.getX(0))) * 1.32,
      Math.tanh((h * dz) / Math.max(1e-5, this.#extent.getZ(0))) * 1.32,
    );
  }

  /** Show the frame at `clock`. Returns the relative light output of the fuel. */
  show(clock: number, power: number): number {
    this.clock.value = clock;
    this.power.value = power;
    this.mesh.visible = this.#count > 0 && power > 0;
    return this.mesh.visible && this.#fuel ? this.#fuel.update(clock) : 1;
  }

  dispose(): void {
    this.#fuel?.dispose();
    this.#flow.release();
    this.#geometry.dispose();
    this.#material.dispose();
  }

  #shade(options: IFlameVolumeOptions): void {
    const port = typed<V4>(attribute("port", "vec4"));
    const extent = typed<V4>(attribute("extent", "vec4"));
    const lean = typed<V4>(attribute("lean", "vec4"));
    // The eye in the unit cube of each port, with the wind shear undone. Ports of one draw can be
    // seen from different sides, as in a street or a gas ring.
    const eye = localEye();
    const shift = vec3(lean.x.add(this.wind.x), 0, lean.y.add(this.wind.y));
    const middle = port.xyz.add(shift.add(vec3(0, 1, 0)).mul(extent.y.mul(0.5)));
    const toEye = eye.xyz.sub(middle.mul(eye.w));
    const local = toEye.sub(shift.mul(toEye.y)).div(extent.xyz);
    const { p, ray: step1 } = facingSlices(local, eye.w);
    this.#material.positionNode = port.xyz
      .add(p.mul(extent.xyz))
      .add(shift.mul(p.y.mul(extent.y))) as never;
    const point = typed<V4>(varying(vec4(p, step1.x)));
    const detail = typed<V4>(varying(vec4(port.w, extent.w, step1.y, step1.z)));
    const tilt = typed<Node<"vec2">>(varying(lean.xy));
    this.#material.fragmentNode = this.#march(options, point, detail, tilt) as never;
  }

  #march(options: IFlameVolumeOptions, point: V4, detail: V4, tilt: Node<"vec2">): V4 {
    const { integrate, samples, slices, kernel } = options;
    const flowAt = volumeSampler(this.#flow.map);
    const fuelAt = this.#fuel ? volumeSampler(this.#fuel.texture) : flowAt;
    const layers = float(this.#fuel?.layers ?? 1);
    const margin = float(this.#fuel?.margin ?? 0);
    const optical = options.extinction / (slices * samples);
    const blueTint = options.wick
      ? (tint: V3, heat: F, blue: F) =>
          typed<V3>(
            mix(
              tint.mul(mix(vec3(1), vec3(0.978, 1.067, 1.23), this.stock.mul(heat))),
              vec3(0.027, 0.37, 2.79),
              blue,
            ),
          )
      : (tint: V3, _heat: F, blue: F) => typed<V3>(mix(tint, vec3(0.051, 0.22, 1.76), blue));
    return typed<V4>(
      Fn(() => {
        const ray = vec3(point.w, detail.zw).toVar();
        const opticalStep = ray.length().min(1.73).mul(optical).toVar();
        const direction = ray.div(slices).toVar();
        const integrated = vec3(0).toVar();
        const opacity = float(0).toVar();
        const previous = vec4(0).toVar();
        Loop(integrate ? samples + 1 : samples, ({ i }) => {
          const index = typed<Node<"int">>(i);
          const along = float(index)
            .add(integrate ? 0 : 0.5)
            .div(samples)
            .sub(0.5);
          const cell = point.xyz.add(direction.mul(along)).toVar();
          if (!integrate)
            If(
              cell.y
                .lessThan(0)
                .or(cell.y.greaterThan(1))
                .or(cell.xz.dot(cell.xz).greaterThan(0.272)),
              () => {
                Continue();
              },
            );
          const h = cell.y.toVar();
          const xz = cell.xz.mul(2).toVar();
          if (options.bends) xz.subAssign(this.bend.mul(h.mul(h.oneMinus())));
          const history = floor(detail.x.div(128)).mul(step(1.5, layers)).toVar();
          const phase = detail.x.sub(history.mul(128)).toVar();
          const power = detail.y.mul(this.power).clamp(0, 2).toVar();
          const lift = h.div(power.sqrt().mul(0.68).add(0.32)).clamp(0, 1.3).toVar();
          const scope = typed<IFlameScope>({
            h,
            xz,
            phase,
            power,
            t: this.clock.add(phase).toVar(),
            v: lift,
            offset: phase.mul(0.061).toVar(),
            history,
            heat: float(0).toVar(),
            density: float(0).toVar(),
            flow: float(0).toVar(),
            blue: float(0).toVar(),
            veil: float(0).toVar(),
            shell: float(0).toVar(),
            clock: this.clock,
            style: this.style,
            wind: this.wind,
            feed: this.feed,
            layers,
            margin,
            base: this.base,
            tip: this.tip,
            edge: this.#edge,
            body: this.#body,
            core: this.#core,
            tilt: vec2(tilt),
            ray,
            opticalStep,
            previous,
            index,
            flowAt,
            fuelAt,
          });
          kernel(scope);
          const { alpha, radiance } = flameTransfer(scope, blueTint);
          integrated.assign(mix(integrated, radiance, alpha));
          opacity.addAssign(opacity.oneMinus().mul(alpha));
        });
        return vec4(integrated.div(opacity.max(0.00001)), opacity);
      })(),
    );
  }
}

/**
 * Turn the slices of a unit cube so that they stack along the axis that faces the eye most. `eye` is
 * the eye from the cube centre. `p` runs -0.5 to 0.5 in x and z and 0 to 1 in y; `ray` is the view
 * step between two slices.
 */
export function facingSlices(eye: V3, w: F): { readonly p: V3; readonly ray: V3 } {
  const v = typed<V3>(positionGeometry);
  const a = eye.abs();
  const major = a.x.max(a.y).max(a.z);
  const q = select(
    a.x.greaterThanEqual(major),
    vec3(v.z.mul(eye.x.sign()), v.y, v.x),
    select(
      a.y.greaterThanEqual(a.z),
      vec3(v.x, v.z.mul(eye.y.sign()), v.y),
      vec3(v.x, v.y, v.z.mul(eye.z.sign())),
    ),
  );
  const ray = eye
    .sub(q.mul(w))
    .div(major.sub(v.z.mul(w)).abs().max(0.0001))
    .clamp(-2, 2);
  return { p: typed<V3>(q.add(vec3(0, 0.5, 0))), ray: typed<V3>(ray) };
}

export function sliceGeometry(count: number): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    const z = (i + 0.5) / count - 0.5;
    positions.push(-0.5, -0.5, z, 0.5, -0.5, z, 0.5, 0.5, z, -0.5, 0.5, z);
    const j = i * 4;
    indices.push(j, j + 1, j + 2, j, j + 2, j + 3);
  }
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.instanceCount = 0;
  return geometry;
}
