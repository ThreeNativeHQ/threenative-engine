import { Group, Vector4 } from "three";
import type { Node } from "three/src/nodes/Nodes.js";
import {
  Fn,
  Loop,
  clamp,
  compute,
  cross,
  float,
  instanceIndex,
  instancedArray,
  ivec3,
  length,
  max,
  mix,
  select,
  storage,
  uint,
  uniform,
  uniformArray,
  vec3,
  vec4,
} from "three/tsl";
import type { IRendererLike } from "./renderer.js";

export interface IFluidFieldVector3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface IFluidField3DOptions {
  readonly resolution: number;
  readonly pressureIterations?: number;
  readonly maxSplats?: number;
  readonly timeStep?: number;
  readonly vorticity?: number;
  readonly splatRadius?: number;
  readonly gravity?: number;
  readonly thermalBuoyancy?: number;
  readonly densityBuoyancy?: number;
}

type Grid = ReturnType<typeof volume>;
type Cell = Node<"ivec3">;

function volume(count: number) {
  return instancedArray(count, "vec4");
}

function scalar(count: number) {
  return instancedArray(count, "float");
}

function checked(name: string, value: number, valid: boolean): number {
  if (!Number.isFinite(value) || !valid) throw new Error(`FluidField3D.${name} is invalid.`);
  return value;
}

function kernel(name: string, count: number, body: () => void) {
  return compute(Fn(body)(), count).setName(`fluid3d.${name}`);
}

/**
 * Advance a closed box of gas on a regular GPU grid. Coordinates and velocities are in
 * box widths (per second for velocity). Density and temperature are relative to ambient.
 */
export class FluidField3D extends Group {
  readonly resolution: number;
  readonly timeStep: number;
  readonly processCadence = "fixed" as const;
  readonly warmupNodes: readonly ReturnType<typeof kernel>[];
  readonly velocity;
  readonly density;
  readonly temperature;

  #buffers: readonly (Grid | ReturnType<typeof scalar>)[];
  #velocity: Grid;
  #scalars: Grid;
  #renderer: IRendererLike | undefined;
  #released = false;
  #steps = 0;
  #splatsApplied = 0;
  #queuedSplats = 0;
  #maxSplats: number;
  #pressureIterations: number;
  #positions;
  #impulses;
  #splatCount = uniform(0, "uint");
  #inject;
  #curl;
  #force;
  #divergence;
  #relaxRed;
  #relaxBlack;
  #project;
  #advect;

  constructor(options: IFluidField3DOptions) {
    super();
    const n = options.resolution;
    this.resolution = checked(
      "resolution (even integer, 2–128)",
      n,
      n % 2 === 0 && n >= 2 && n <= 128,
    );
    const iterations = options.pressureIterations ?? 8;
    this.#pressureIterations = checked(
      "pressureIterations",
      iterations,
      Number.isInteger(iterations) && iterations >= 0,
    );
    const maxSplats = options.maxSplats ?? 8;
    this.#maxSplats = checked(
      "maxSplats",
      maxSplats,
      Number.isInteger(maxSplats) && maxSplats >= 1 && maxSplats <= 128,
    );
    const dt = options.timeStep ?? 1 / 60;
    this.timeStep = checked("timeStep", dt, dt > 0);
    const radius = options.splatRadius ?? 0.08;
    checked("splatRadius", radius, radius > 0);
    const vorticity = options.vorticity ?? 0.2;
    checked("vorticity", vorticity, vorticity >= 0);
    const gravity = options.gravity ?? 1;
    checked("gravity", gravity, gravity >= 0);
    const thermalBuoyancy = options.thermalBuoyancy ?? 1;
    checked("thermalBuoyancy", thermalBuoyancy, thermalBuoyancy >= 0);
    const densityBuoyancy = options.densityBuoyancy ?? 0.05;
    checked("densityBuoyancy", densityBuoyancy, densityBuoyancy >= 0);

    this.#positions = uniformArray<"vec4">(
      Array.from({ length: maxSplats }, () => new Vector4()),
      "vec4",
    );
    this.#impulses = uniformArray<"vec4">(
      Array.from({ length: maxSplats }, () => new Vector4()),
      "vec4",
    );
    const count = n ** 3;
    const velocity = volume(count);
    const scalars = volume(count);
    const forced = volume(count);
    const projected = volume(count);
    const curl = volume(count);
    const divergence = scalar(count);
    const red = scalar(count / 2);
    const black = scalar(count / 2);
    this.#velocity = velocity;
    this.#scalars = scalars;
    this.#buffers = [velocity, scalars, forced, projected, curl, divergence, red, black];

    const decode = (i: Node<"uint">) =>
      ivec3(i.mod(n).toInt(), i.div(n).mod(n).toInt(), i.div(n * n).toInt());
    const index = (p: Cell) => uint(p.x.add(p.y.mul(n)).add(p.z.mul(n * n)));
    const read = (grid: Grid) => storage(grid.value, "vec4").toReadOnly();
    const velocityRead = read(velocity);
    const scalarRead = read(scalars);
    // Native TSL treats a one-argument ivec3 constructor as a scalar splat.
    const integerCell = (p: Node<"vec3">): Cell => ivec3(p.x.toInt(), p.y.toInt(), p.z.toInt());
    const sampleIndex = (p: Node<"vec3">) => index(integerCell(clamp(p.mul(n), 0, n - 1)));
    this.velocity = { sample: (p: Node<"vec3">) => velocityRead.element(sampleIndex(p)).xyz };
    this.density = { sample: (p: Node<"vec3">) => scalarRead.element(sampleIndex(p)).x };
    this.temperature = { sample: (p: Node<"vec3">) => scalarRead.element(sampleIndex(p)).y };

    const strides = [1, n, n * n] as const;
    const shift = (i: Node<"uint">, open: Node<"bool">, offset: number) =>
      offset > 0
        ? i.add(select(open, uint(offset), uint(0)))
        : i.sub(select(open, uint(-offset), uint(0)));
    const neighbor = (grid: Grid, coordinate: Node<"int">, offset: number) =>
      grid.element(
        shift(
          instanceIndex,
          offset > 0 ? coordinate.lessThan(n - 1) : coordinate.greaterThan(0),
          offset,
        ),
      );
    const pass = (name: string, run: (p: Cell) => void) =>
      kernel(name, count, () => run(decode(instanceIndex).toVar()));

    // Each velocity component lives on its cell's positive face. Lower outer faces are
    // implicit zeros. The divergence and pressure gradient then use the same face fluxes.
    const closeWalls = (p: Cell, v: Node<"vec3">) =>
      vec3(
        select(p.x.lessThan(n - 1), v.x, 0),
        select(p.y.lessThan(n - 1), v.y, 0),
        select(p.z.lessThan(n - 1), v.z, 0),
      );
    const centered = (grid: Grid, p: Cell) => {
      const current = grid.element(instanceIndex).xyz;
      return current
        .add(
          vec3(
            select(p.x.greaterThan(0), neighbor(grid, p.x, -1).x, 0),
            select(p.y.greaterThan(0), neighbor(grid, p.y, -n).y, 0),
            select(p.z.greaterThan(0), neighbor(grid, p.z, -(n * n)).z, 0),
          ),
        )
        .mul(0.5);
    };

    this.#inject = pass("splat", (p) => {
      const position = vec3(p).add(0.5).div(n);
      const flow = velocity.element(instanceIndex);
      const gas = scalars.element(instanceIndex);
      const v = flow.xyz.toVar();
      const s = gas.xy.toVar();
      Loop({ type: "uint", start: 0, end: this.#splatCount }, ({ i }) => {
        const source = this.#positions.element(i);
        const impulse = this.#impulses.element(i);
        const weight = max(float(1).sub(length(position.sub(source.xyz)).div(radius)), 0);
        v.addAssign(impulse.xyz.mul(source.w).mul(weight));
        s.x.addAssign(source.w.mul(weight));
        s.y.addAssign(impulse.w.mul(weight));
      });
      flow.assign(vec4(closeWalls(p, v), 0));
      gas.assign(vec4(s, 0, 0));
    });

    this.#curl = pass("curl", (p) => {
      const dx = neighbor(velocity, p.x, 1)
        .xyz.sub(neighbor(velocity, p.x, -1).xyz)
        .toVar();
      const dy = neighbor(velocity, p.y, n)
        .xyz.sub(neighbor(velocity, p.y, -n).xyz)
        .toVar();
      const dz = neighbor(velocity, p.z, n * n)
        .xyz.sub(neighbor(velocity, p.z, -(n * n)).xyz)
        .toVar();
      const spin = vec3(dy.z.sub(dz.y), dz.x.sub(dx.z), dx.y.sub(dy.x)).mul(0.5).toVar();
      curl.element(instanceIndex).assign(vec4(spin, length(spin)));
    });

    this.#force = pass("forces", (p) => {
      const spin = curl.element(instanceIndex);
      const gradient = vec3(
        neighbor(curl, p.x, 1).w.sub(neighbor(curl, p.x, -1).w),
        neighbor(curl, p.y, n).w.sub(neighbor(curl, p.y, -n).w),
        neighbor(curl, p.z, n * n).w.sub(neighbor(curl, p.z, -(n * n)).w),
      ).toVar();
      const swivel = cross(gradient.div(max(length(gradient), 0.0001)), spin.xyz);
      const gas = scalars.element(instanceIndex);
      const above = neighbor(scalars, p.y, n);
      const lift = gas.y
        .add(above.y)
        .mul(thermalBuoyancy)
        .sub(gas.x.add(above.x).mul(densityBuoyancy))
        .mul(gravity * 0.5);
      const v = velocity
        .element(instanceIndex)
        .xyz.add(swivel.mul(vorticity * dt))
        .add(vec3(0, lift.mul(dt), 0));
      forced.element(instanceIndex).assign(vec4(closeWalls(p, v), 0));
    });

    this.#divergence = pass("divergence", (p) => {
      const v = forced.element(instanceIndex);
      const flux = v.x
        .add(v.y)
        .add(v.z)
        .sub(select(p.x.greaterThan(0), neighbor(forced, p.x, -1).x, 0))
        .sub(select(p.y.greaterThan(0), neighbor(forced, p.y, -n).y, 0))
        .sub(select(p.z.greaterThan(0), neighbor(forced, p.z, -(n * n)).z, 0));
      divergence.element(instanceIndex).assign(flux);
    });

    const relax = (
      parity: number,
      current: ReturnType<typeof scalar>,
      other: ReturnType<typeof scalar>,
    ) =>
      kernel(`pressure.${parity}`, count / 2, () => {
        const base = decode(instanceIndex.mul(2));
        const offset = base.y.add(base.z).add(parity).mod(2);
        const p = base.add(ivec3(offset, 0, 0)).toVar();
        const previous = current.element(instanceIndex);
        const total = float(0).toVar();
        const faces = float(0).toVar();
        const id = instanceIndex.mul(2).add(uint(offset)).toVar();
        const coordinates = [p.x, p.y, p.z] as const;
        for (const [axis, stride] of strides.entries()) {
          const coordinate = coordinates[axis] as Node<"int">;
          for (const direction of [-1, 1]) {
            const open = (
              direction < 0 ? coordinate.greaterThan(0) : coordinate.lessThan(n - 1)
            ).toVar();
            total.addAssign(
              select(open, other.element(shift(id, open, direction * stride).div(2)), 0),
            );
            faces.addAssign(select(open, 1, 0));
          }
        }
        // Red-black SOR with an impermeable box: only fluid neighbours enter the stencil.
        const estimate = total.sub(divergence.element(id)).div(faces);
        previous.assign(mix(previous, estimate, 1.7));
      });
    this.#relaxRed = relax(0, red, black);
    this.#relaxBlack = relax(1, black, red);

    this.#project = pass("project", (p) => {
      const even = p.x.add(p.y).add(p.z).mod(2).equal(0);
      const pressure = (cell: Node<"uint">, redCell: Node<"bool">) => {
        const i = cell.div(2);
        return select(redCell, red.element(i), black.element(i));
      };
      const here = pressure(instanceIndex, even);
      const gradient = vec3(
        pressure(shift(instanceIndex, p.x.lessThan(n - 1), 1), even.not()).sub(here),
        pressure(shift(instanceIndex, p.y.lessThan(n - 1), n), even.not()).sub(here),
        pressure(shift(instanceIndex, p.z.lessThan(n - 1), n * n), even.not()).sub(here),
      );
      const v = forced.element(instanceIndex).xyz.sub(gradient);
      projected.element(instanceIndex).assign(vec4(closeWalls(p, v), 0));
    });

    this.#advect = pass("advect", (p) => {
      // Backtrace inside the room and interpolate so subcell velocities can transport gas.
      const point = clamp(vec3(p).sub(centered(projected, p).mul(dt * n)), 0, n - 1).toVar();
      const low = integerCell(point).toVar();
      const weight = point.sub(vec3(low)).toVar();
      const first = index(low).toVar();
      const dx = select(low.x.lessThan(n - 1), uint(1), uint(0)).toVar();
      const dy = select(low.y.lessThan(n - 1), uint(n), uint(0)).toVar();
      const dz = select(low.z.lessThan(n - 1), uint(n * n), uint(0)).toVar();
      const interpolate = (grid: Grid) => {
        const line = (i: Node<"uint">) => mix(grid.element(i), grid.element(i.add(dx)), weight.x);
        const slice = (i: Node<"uint">) => mix(line(i), line(i.add(dy)), weight.y);
        return mix(slice(first), slice(first.add(dz)), weight.z);
      };
      const gas = interpolate(scalars);
      const flow = interpolate(projected);
      // Queue scalar advection separately: reads must never alias a neighbour's output.
      velocity.element(instanceIndex).assign(vec4(closeWalls(p, flow.xyz), 0));
      forced.element(instanceIndex).assign(gas);
    });
    const publish = pass("publish", () => {
      scalars.element(instanceIndex).assign(forced.element(instanceIndex));
    });
    this.warmupNodes = [
      this.#inject,
      ...(vorticity > 0 ? [this.#curl] : []),
      this.#force,
      this.#divergence,
      this.#relaxRed,
      this.#relaxBlack,
      this.#project,
      this.#advect,
      publish,
    ];
    this.addEventListener("removed", () => this.detach());
  }

  get steps(): number {
    return this.#steps;
  }
  get splatsApplied(): number {
    return this.#splatsApplied;
  }
  get released(): boolean {
    return this.#released;
  }

  attachRenderer(renderer: IRendererLike): void {
    if (this.#released) throw new Error("FluidField3D cannot attach after release.");
    if (this.#renderer === renderer) return;
    if (this.#renderer !== undefined) throw new Error("FluidField3D is already attached.");
    if (renderer.kind !== "webgpu") throw new Error("FluidField3D requires WebGPU compute.");
    this.#renderer = renderer;
  }

  splat(
    position: IFluidFieldVector3,
    velocity: IFluidFieldVector3,
    density: number,
    temperature: number,
  ): void {
    if (this.#released) throw new Error("FluidField3D cannot splat after release.");
    const { x, y, z } = position;
    if (![x, y, z, velocity.x, velocity.y, velocity.z, density, temperature].every(Number.isFinite))
      throw new Error("FluidField3D splat arguments must be finite.");
    if (density < 0) throw new Error("FluidField3D splat density must be non-negative.");
    if ((density === 0 && temperature === 0) || this.#queuedSplats === this.#maxSplats) return;
    const unit = (v: number) => Math.min(1, Math.max(0, v));
    ((this.#positions.array as Vector4[])[this.#queuedSplats] as Vector4).set(
      unit(x),
      unit(y),
      unit(z),
      density,
    );
    ((this.#impulses.array as Vector4[])[this.#queuedSplats] as Vector4).set(
      velocity.x,
      velocity.y,
      velocity.z,
      temperature,
    );
    this.#queuedSplats += 1;
  }

  process(): void {
    if (this.#released) return;
    const renderer = this.#renderer;
    if (renderer === undefined) throw new Error("FluidField3D is not attached to a renderer.");
    this.#splatCount.value = this.#queuedSplats;
    for (const node of this.warmupNodes) {
      if (node === this.#inject && this.#queuedSplats === 0) continue;
      if (node === this.#relaxRed) {
        for (let iteration = 0; iteration < this.#pressureIterations; iteration += 1) {
          renderer.compute(this.#relaxRed);
          renderer.compute(this.#relaxBlack);
        }
      } else if (node !== this.#relaxBlack) {
        renderer.compute(node);
      }
    }
    this.#splatsApplied += this.#queuedSplats;
    this.#queuedSplats = 0;
    this.#steps += 1;
  }

  /**
   * Copy the GPU state for conformance. Each cell is four floats, ordered x-fastest, then y, z.
   * Velocity is positive-face x/y/z and padding. Gas is density, temperature and two padding lanes.
   */
  async readback(): Promise<{ readonly velocity: Float32Array; readonly gas: Float32Array }> {
    const renderer = this.#renderer;
    if (renderer === undefined || this.#steps === 0)
      throw new Error("FluidField3D readback requires an attached, stepped field.");
    const [velocity, gas] = await Promise.all([
      renderer.readback(this.#velocity.value),
      renderer.readback(this.#scalars.value),
    ]);
    const expected = this.resolution ** 3 * 16;
    if (velocity.byteLength !== expected || gas.byteLength !== expected)
      throw new Error("FluidField3D readback has an unexpected volume size.");
    return { velocity: new Float32Array(velocity), gas: new Float32Array(gas) };
  }

  detach(): void {
    if (this.#released) return;
    this.#renderer = undefined;
    this.#released = true;
    for (const node of this.warmupNodes) node.dispose();
    for (const buffer of this.#buffers) buffer.value.dispose();
  }
}
