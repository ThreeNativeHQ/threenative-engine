/**
 * Water that flows over the ground. `RippleField` carries rings across a surface that never
 * moves; this solver moves the water itself: it runs down a slope, floods a pit, piles against a
 * ridge and comes to rest at one level. It owns no Three.js object, no material and no colour:
 * it reports height, depth and velocity per cell, and the game decides what those look like.
 *
 * The scheme follows the Niagara Fluids shallow-water stage order (`UE 5.8.3:
 * Engine/Plugins/FX/NiagaraFluids/Content/Modules/Grid2D/ShallowWater/`: `Grid2D_SW_Source`,
 * `Grid2D_SW_UpdateVelocity`, `Grid2D_SW_UpdateDepthGrid`) on the same staggered layout: x velocity
 * on each cell's right face, z velocity on its far face, depth and bottom contour at the centre.
 * Two guards differ on purpose. The depth step limits each cell's outflow to the water it holds, so
 * total volume is conserved exactly and depth never goes negative, where Niagara clamps depth and
 * filters the overshoot (`Grid2D_SW_FilterOvershoot`). And a body's volume is held as a separate
 * occupancy that raises the surface the water feels, so the water it pushes aside is moved, not
 * created (`Grid2D_SW_DistributeOverlapVolume` adds depth).
 *
 * Momentum is carried with the flow by the momentum-conserving upwind advection of Stelling and
 * Duinmeijer (2003, "A staggered conservative scheme for every Froude number in rapidly varied
 * shallow water flows", Int. J. Numer. Meth. Fluids 43:1329), as Swash solves its surf
 * (`github.com/Zicore/swash` `src/sim/water.wgsl` `momentum`, MIT, see THIRD_PARTY_NOTICES.md).
 * Each face takes velocity only from the upwind side and weighs it by the volume flux that carries
 * it, so a dry neighbour, whose flux is zero, adds nothing: a bore keeps its speed and a basin at
 * rest stays at rest, where a semi-Lagrangian pass pumped energy in at the wet/dry front.
 *
 * The domain edge is a wall: water reaches it and stays. `drain` is the named sink.
 * The solve runs on the CPU at the fixed step, so a physics body reads the very step the water
 * took, on web and on the native host alike.
 */

const GRAVITY = 9.81;
/** Depth in metres under which a cell is dry: it holds water but none flows out of it. */
const DRY = 1e-4;
/** Courant number each substep keeps under, measured on the fastest wave the last step carried. */
const COURANT = 0.4;
/** Depth in metres the advected momentum is divided by at least, Swash's guard for a thin film. */
const ADVECT_FLOOR = 0.004;

const finite = (value: number, label: string): number => {
  if (!Number.isFinite(value)) throw new TypeError(`ShallowWaterField.${label} must be finite.`);
  return value;
};

/** The ground the water lies on. `Heightfield` from this subpath satisfies it. */
export interface IShallowWaterGround {
  heightAt(x: number, z: number): number;
}

/** A flow in m/s along x and z; the caller may pass one to reuse instead of allocating. */
export interface IShallowWaterVelocity {
  x: number;
  z: number;
}

/** One body's volume in the water, as `displace` wrote it. */
export interface IShallowWaterDisplacement {
  /** Take back exactly what this displacement wrote and still holds; a second call does nothing. */
  release(): void;
}

/** The water at one world point. `height` is the surface a body floats on, bodies included. */
export interface IShallowWaterSample {
  height: number;
  depth: number;
  readonly velocity: IShallowWaterVelocity;
}

export interface IShallowWaterFieldOptions {
  /** The canonical terrain. Water lies on it; there is no second terrain representation. */
  readonly ground: IShallowWaterGround;
  /** Cells per side. Cost is quadratic in this. */
  readonly resolution: number;
  /** Width of the square domain in metres. */
  readonly size: number;
  /** Domain centre in world metres; snapped to a whole cell by `recenter` afterwards. Default 0, 0. */
  readonly centerX?: number;
  readonly centerZ?: number;
  /** Fixed step in seconds. Each step splits itself further when the water moves fast. Default 1/60. */
  readonly step?: number;
  /** Fixed steps one `advance` runs before it drops the rest of the frame's time. Default 4. */
  readonly maxSteps?: number;
  /** Bed friction in 1/s: how fast flow forgets its speed. Default 0.2. */
  readonly friction?: number;
  /**
   * Bed drag in m/s, divided by the depth: a thin film loses its speed far faster than a deep
   * channel, as a Manning bed term does. Without it a film a tenth of a millimetre deep races down
   * every slope and never stops. Default 0.01.
   */
  readonly bedDrag?: number;
  /** Flow speed clamp in m/s, after Niagara's `MaxVelocity`. Default 20. */
  readonly maxVelocity?: number;
  /**
   * Carry momentum with the flow, so a dam break runs a bore at its true speed and a fast flow
   * meeting slow water makes a hydraulic jump. Default true; false keeps only gravity and friction
   * on each face, the cheaper scheme whose fronts run slow: a quarter on a wet bed, half on a dry one.
   */
  readonly advection?: boolean;
  readonly gravity?: number;
}

/**
 * Shallow water over the game's terrain, solved at a fixed step on the CPU.
 * @situation flood a valley when a dam breaks and let the water find its own level
 * @situation pour a river or spring into a pit, crater or basin and fill it up
 * @situation let water run downhill over a heightfield and pool in the low ground
 * @situation carry a floating crate, boat or debris along with flowing flood water
 * @situation make a boat push a bow wave and leave a trough in water that flows
 * @constraint it draws nothing; the game supplies the mesh, the material and every colour
 * @constraint the domain edge is a wall; drain is the only sink and recenter drops what scrolls out
 * @situation a dam break or flash flood runs down a valley as a bore at its true speed
 * @situation fast flow meets slow water and piles up in a hydraulic jump
 * @constraint volume is conserved to float rounding; momentum is advected conservatively, so bores keep their speed
 * @override friction, bedDrag, maxVelocity, step and maxSteps tune the solve; each fixed step
 * splits itself by the CFL limit of the fastest wave it carried
 * @override advection: false drops the momentum transport for a cheaper solve whose fronts run slow
 * @requires @threenative/core/world Heightfield, or any ground with heightAt(x, z)
 * @example import { ShallowWaterField } from "@threenative/core/world";
 * const flood = new ShallowWaterField({ ground: terrain, resolution: 128, size: 128 });
 * flood.source(reservoir.x, reservoir.z, 12, 4_000);
 * flood.advance(dt);
 * const water = flood.sample(crate.x, crate.z);
 */
export class ShallowWaterField {
  readonly resolution: number;
  readonly size: number;
  /** Cell width in metres. */
  readonly dx: number;
  readonly step: number;
  readonly maxSteps: number;
  readonly gravity: number;
  friction: number;
  bedDrag: number;
  maxVelocity: number;
  /** Momentum moves with the flow (Stelling and Duinmeijer). Off, fronts run slow. */
  readonly advection: boolean;

  /** Ground height per cell centre, row-major from the domain's -x/-z corner. */
  readonly bottom: Float32Array;
  /** Water depth per cell in metres. Read-only to the game. */
  readonly depth: Float32Array;
  /** Height the bodies inside a cell add to its surface, in metres. */
  readonly occupied: Float32Array;
  /** x velocity on each cell's -x face: (resolution + 1) per row. */
  readonly velocityX: Float32Array;
  /** z velocity on each cell's -z face: resolution per row, resolution + 1 rows. */
  readonly velocityZ: Float32Array;

  /** Domain centre in world metres. */
  centerX: number;
  centerZ: number;
  /** Simulated seconds elapsed. */
  time = 0;
  /** Bumped whenever a cell changes, so a texture upload can skip an unchanged frame. */
  version = 0;

  readonly #ground: IShallowWaterGround;
  readonly #scratchX: Float32Array;
  readonly #scratchZ: Float32Array;
  readonly #scratch: Float32Array;
  readonly #outflow: Float32Array;
  /** Volume flux per unit width through each face, m²/s, for the advection pass. */
  readonly #fluxX: Float32Array;
  readonly #fluxZ: Float32Array;
  #remainder = 0;
  /** Whole cells the window has moved since construction, so a written cell keeps its address. */
  #shiftI = 0;
  #shiftJ = 0;
  /** Each live displacement's cells (absolute column, row pairs) and the share each holds. */
  readonly #displacements = new Set<{ cells: number[]; share: number }>();
  /** Fastest wave (|u| + sqrt(g·h)) the last substep carried; sets the next substep count. */
  #wave = 0;

  constructor(options: IShallowWaterFieldOptions) {
    const { resolution, size } = options;
    if (!Number.isInteger(resolution) || resolution < 2 || resolution > 1024)
      throw new RangeError("ShallowWaterField.resolution must be an integer in 2..1024.");
    if (!Number.isFinite(size) || size <= 0)
      throw new RangeError("ShallowWaterField.size must be a positive length.");
    if (typeof options.ground?.heightAt !== "function")
      throw new TypeError("ShallowWaterField.ground must have heightAt(x, z).");
    this.resolution = resolution;
    this.size = size;
    this.dx = size / resolution;
    this.step = finite(options.step ?? 1 / 60, "step");
    this.maxSteps = options.maxSteps ?? 4;
    this.gravity = finite(options.gravity ?? GRAVITY, "gravity");
    this.friction = finite(options.friction ?? 0.2, "friction");
    this.bedDrag = finite(options.bedDrag ?? 0.01, "bedDrag");
    this.maxVelocity = finite(options.maxVelocity ?? 20, "maxVelocity");
    this.advection = options.advection ?? true;
    if (this.step <= 0) throw new RangeError("ShallowWaterField.step must be positive.");
    if (!Number.isInteger(this.maxSteps) || this.maxSteps < 1)
      throw new RangeError("ShallowWaterField.maxSteps must be a positive integer.");
    if (this.gravity <= 0 || this.friction < 0 || this.bedDrag < 0 || this.maxVelocity <= 0)
      throw new RangeError(
        "ShallowWaterField gravity and maxVelocity must be positive, friction and bedDrag non-negative.",
      );
    this.centerX = finite(options.centerX ?? 0, "centerX");
    this.centerZ = finite(options.centerZ ?? 0, "centerZ");
    this.#ground = options.ground;

    const n = resolution;
    this.bottom = new Float32Array(n * n);
    this.depth = new Float32Array(n * n);
    this.occupied = new Float32Array(n * n);
    this.velocityX = new Float32Array((n + 1) * n);
    this.velocityZ = new Float32Array(n * (n + 1));
    this.#scratchX = new Float32Array((n + 1) * n);
    this.#scratchZ = new Float32Array(n * (n + 1));
    this.#scratch = new Float32Array(n * n);
    this.#outflow = new Float32Array(n * n);
    this.#fluxX = new Float32Array((n + 1) * n);
    this.#fluxZ = new Float32Array(n * (n + 1));
    this.#captureBottom();
  }

  /** World x of cell column `i`'s centre. */
  cellX(i: number): number {
    return this.centerX + (i + 0.5 - this.resolution / 2) * this.dx;
  }

  /** World z of cell row `j`'s centre. */
  cellZ(j: number): number {
    return this.centerZ + (j + 0.5 - this.resolution / 2) * this.dx;
  }

  /** True while the point is inside the domain. */
  contains(x: number, z: number): boolean {
    const half = this.size / 2;
    return Math.abs(x - this.centerX) < half && Math.abs(z - this.centerZ) < half;
  }

  /** Total water in cubic metres. Changes only through `source`, `drain` and `recenter`. */
  volume(): number {
    let total = 0;
    for (const d of this.depth) total += d;
    return total * this.dx * this.dx;
  }

  /**
   * Pour `volume` cubic metres evenly into every cell whose centre lies within `radius` of the
   * point (the cell under it at least). A dam break is one large source; a spring is a small one
   * every step. Returns false when the point is outside the domain.
   */
  source(x: number, z: number, radius: number, volume: number): boolean {
    const cells = this.#disc(x, z, radius, volume, "source");
    if (cells === undefined) return false;
    const add = volume / (cells.length * this.dx * this.dx);
    for (const k of cells) this.depth[k] = (this.depth[k] as number) + add;
    if (volume > 0) this.version++;
    return true;
  }

  /**
   * Take up to `volume` cubic metres from the cells within `radius` of the point, each in
   * proportion to the water it holds. Returns the volume actually removed.
   */
  drain(x: number, z: number, radius: number, volume: number): number {
    const cells = this.#disc(x, z, radius, volume, "drain");
    if (cells === undefined) return 0;
    let held = 0;
    for (const k of cells) held += this.depth[k] as number;
    const area = this.dx * this.dx;
    if (held === 0 || volume === 0) return 0;
    const keep = Math.max(0, 1 - volume / (held * area));
    for (const k of cells) this.depth[k] = (this.depth[k] as number) * keep;
    this.version++;
    return held * area * (1 - keep);
  }

  /**
   * Add `volume` cubic metres of body to the cells within `radius` of the point. The water there
   * feels a surface that much higher and flows out from under it, so a hull pushes a bow wave and
   * leaves a trough; the water's own volume does not change. A body that moves releases its old
   * displacement and writes a new one. Each cell of the whole footprint carries the same share,
   * inside the domain or not, and the record keeps only the cells it wrote that the window still
   * holds, so `release` takes back exactly that, whatever `recenter` or other bodies did since.
   * `undefined` means no cell of the footprint is inside.
   */
  displace(
    x: number,
    z: number,
    radius: number,
    volume: number,
  ): IShallowWaterDisplacement | undefined {
    finite(x, "displace x");
    finite(z, "displace z");
    if (!Number.isFinite(radius) || radius <= 0)
      throw new RangeError("ShallowWaterField.displace radius must be a positive length.");
    if (!Number.isFinite(volume) || volume < 0)
      throw new RangeError("ShallowWaterField.displace volume must be finite and non-negative.");
    const n = this.resolution;
    const fi = (x - this.centerX) / this.dx + n / 2 - 0.5;
    const fj = (z - this.centerZ) / this.dx + n / 2 - 0.5;
    const r = radius / this.dx;
    const cells: number[] = [];
    let footprint = 0;
    const visit = (i: number, j: number): void => {
      footprint++;
      if (i >= 0 && i < n && j >= 0 && j < n) cells.push(i + this.#shiftI, j + this.#shiftJ);
    };
    for (let j = Math.ceil(fj - r); j <= Math.floor(fj + r); j++)
      for (let i = Math.ceil(fi - r); i <= Math.floor(fi + r); i++)
        if ((i - fi) ** 2 + (j - fj) ** 2 <= r * r) visit(i, j);
    if (footprint === 0) visit(Math.round(fi), Math.round(fj));
    if (cells.length === 0) return undefined;
    const record = { cells, share: volume / (footprint * this.dx * this.dx) };
    this.#write(record, 1);
    this.#displacements.add(record);
    return {
      release: () => {
        if (this.#displacements.delete(record)) this.#write(record, -1);
      },
    };
  }

  #write(record: { cells: number[]; share: number }, sign: 1 | -1): void {
    const n = this.resolution;
    for (let c = 0; c < record.cells.length; c += 2) {
      const k =
        ((record.cells[c + 1] as number) - this.#shiftJ) * n +
        (record.cells[c] as number) -
        this.#shiftI;
      this.occupied[k] = Math.max(0, (this.occupied[k] as number) + sign * record.share);
    }
    if (record.share !== 0) this.version++;
  }

  #disc(x: number, z: number, radius: number, volume: number, label: string): number[] | undefined {
    finite(x, `${label} x`);
    finite(z, `${label} z`);
    if (!Number.isFinite(radius) || radius <= 0)
      throw new RangeError(`ShallowWaterField.${label} radius must be a positive length.`);
    if (!Number.isFinite(volume) || volume < 0)
      throw new RangeError(`ShallowWaterField.${label} volume must be finite and non-negative.`);
    if (!this.contains(x, z)) return undefined;
    const n = this.resolution;
    const fi = (x - this.centerX) / this.dx + n / 2 - 0.5;
    const fj = (z - this.centerZ) / this.dx + n / 2 - 0.5;
    const r = radius / this.dx;
    const cells: number[] = [];
    for (let j = Math.max(0, Math.ceil(fj - r)); j <= Math.min(n - 1, Math.floor(fj + r)); j++)
      for (let i = Math.max(0, Math.ceil(fi - r)); i <= Math.min(n - 1, Math.floor(fi + r)); i++)
        if ((i - fi) ** 2 + (j - fj) ** 2 <= r * r) cells.push(j * n + i);
    if (cells.length === 0) {
      const i = Math.min(n - 1, Math.max(0, Math.round(fi)));
      const j = Math.min(n - 1, Math.max(0, Math.round(fj)));
      cells.push(j * n + i);
    }
    return cells;
  }

  /**
   * Move the domain so it covers the action (`Grid2D_SW_MovingWindow_ShiftWaterGrid`). The grids
   * shift by whole cells, the exposed band arrives dry, water carried past the edge leaves, and
   * the bottom is read again from the ground.
   */
  recenter(x: number, z: number): void {
    finite(x, "recenter x");
    finite(z, "recenter z");
    const di = Math.round((x - this.centerX) / this.dx);
    const dj = Math.round((z - this.centerZ) / this.dx);
    if (di === 0 && dj === 0) return;
    const n = this.resolution;
    this.centerX += di * this.dx;
    this.centerZ += dj * this.dx;
    shift(this.depth, n, n, di, dj, this.#scratch);
    shift(this.occupied, n, n, di, dj, this.#scratch);
    this.#shiftI += di;
    this.#shiftJ += dj;
    // A cell that left the window took its share with it, so no record may take it back later.
    for (const record of this.#displacements)
      record.cells = record.cells.filter((_, c, all) => {
        const pair = c - (c % 2);
        const i = (all[pair] as number) - this.#shiftI;
        const j = (all[pair + 1] as number) - this.#shiftJ;
        return i >= 0 && i < n && j >= 0 && j < n;
      });
    shift(this.velocityX, n + 1, n, di, dj, this.#scratchX);
    shift(this.velocityZ, n, n + 1, di, dj, this.#scratchZ);
    this.#wall();
    this.#captureBottom();
    this.version++;
  }

  #captureBottom(): void {
    const n = this.resolution;
    for (let j = 0; j < n; j++) {
      const z = this.cellZ(j);
      for (let i = 0; i < n; i++)
        this.bottom[j * n + i] = finite(this.#ground.heightAt(this.cellX(i), z), "ground height");
    }
  }

  /** Run whole fixed steps to consume `dt`, and report how many ran. */
  advance(dt: number): number {
    if (!Number.isFinite(dt) || dt < 0)
      throw new RangeError("ShallowWaterField.advance dt must be finite and non-negative.");
    this.#remainder += Math.min(dt, this.step * this.maxSteps);
    let steps = 0;
    while (this.#remainder + 1e-10 >= this.step && steps < this.maxSteps) {
      this.#remainder -= this.step;
      const substeps = Math.min(
        16,
        Math.max(1, Math.ceil((this.#wave * this.step) / (COURANT * this.dx))),
      );
      for (let s = 0; s < substeps; s++) this.#integrate(this.step / substeps);
      this.time += this.step;
      steps++;
    }
    this.#remainder = Math.max(0, this.#remainder);
    if (steps > 0) this.version++;
    return steps;
  }

  #integrate(dt: number): void {
    if (this.advection) this.#advect(dt);
    this.#updateVelocity(dt);
    this.#updateDepth(dt);
  }

  /**
   * Momentum-conserving upwind advection (Stelling and Duinmeijer 2003; Swash `water.wgsl`
   * `momentum`). A face's velocity changes by the upwind velocity difference along and across it,
   * each weighted by the volume flux through the cell centre on that side and divided by the depth
   * at the face. The flux picks the same upwind cell the depth step moves water from. Every face
   * reads the velocities before this pass.
   */
  #advect(dt: number): void {
    const n = this.resolution;
    const h = this.depth;
    const vx = this.velocityX;
    const vz = this.velocityZ;
    const ux = this.#scratchX;
    const uz = this.#scratchZ;
    const qx = this.#fluxX;
    const qz = this.#fluxZ;
    ux.set(vx);
    uz.set(vz);
    // Flux through every interior face; the wall faces keep zero, they are never written.
    for (let j = 0; j < n; j++)
      for (let i = 1; i < n; i++) {
        const k = j * (n + 1) + i;
        const v = ux[k] as number;
        qx[k] = v * (h[v > 0 ? j * n + i - 1 : j * n + i] as number);
      }
    for (let j = 1; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const v = uz[k] as number;
        qz[k] = v * (h[v > 0 ? k - n : k] as number);
      }
    const c = dt / this.dx;
    // x faces: the low and high cells' centre flux along x, and their -z and +z face fluxes across.
    for (let j = 0; j < n; j++)
      for (let i = 1; i < n; i++) {
        const cell = j * n + i;
        const depth = 0.5 * ((h[cell - 1] as number) + (h[cell] as number));
        if (depth <= DRY) continue;
        const k = j * (n + 1) + i;
        const v = ux[k] as number;
        const along0 = (qx[k - 1] as number) + (qx[k] as number);
        const along1 = (qx[k] as number) + (qx[k + 1] as number);
        const across0 = (qz[cell - 1] as number) + (qz[cell] as number);
        const across1 = (qz[cell + n - 1] as number) + (qz[cell + n] as number);
        const side0 = j > 0 ? (ux[k - n - 1] as number) : v;
        const side1 = j < n - 1 ? (ux[k + n + 1] as number) : v;
        const transport =
          Math.max(along0, 0) * (v - (ux[k - 1] as number)) +
          Math.min(along1, 0) * ((ux[k + 1] as number) - v) +
          Math.max(across0, 0) * (v - side0) +
          Math.min(across1, 0) * (side1 - v);
        // The sums above are twice the centre fluxes.
        vx[k] = v - (0.5 * c * transport) / Math.max(depth, ADVECT_FLOOR);
      }
    // z faces: the same with the axes swapped.
    for (let j = 1; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const depth = 0.5 * ((h[k - n] as number) + (h[k] as number));
        if (depth <= DRY) continue;
        const v = uz[k] as number;
        const f = j * (n + 1) + i;
        const along0 = (qz[k - n] as number) + (qz[k] as number);
        const along1 = (qz[k] as number) + (qz[k + n] as number);
        const across0 = (qx[f - n - 1] as number) + (qx[f] as number);
        const across1 = (qx[f - n] as number) + (qx[f + 1] as number);
        const side0 = i > 0 ? (uz[k - 1] as number) : v;
        const side1 = i < n - 1 ? (uz[k + 1] as number) : v;
        const transport =
          Math.max(along0, 0) * (v - (uz[k - n] as number)) +
          Math.min(along1, 0) * ((uz[k + n] as number) - v) +
          Math.max(across0, 0) * (v - side0) +
          Math.min(across1, 0) * (side1 - v);
        vz[k] = v - (0.5 * c * transport) / Math.max(depth, ADVECT_FLOOR);
      }
  }

  /**
   * Each face accelerates down the surface slope across it (`Grid2D_SW_UpdateVelocity`: `dt/dx ·
   * Gravity` times the height difference), loses `friction` and `bedDrag`, and clamps at `maxVelocity`. A face whose upwind
   * cell is dry carries nothing, so water never flows out of a cell that has none.
   *
   * This and `#updateDepth` walk every face in place, x faces then z faces: one callback for each
   * face was most of the step.
   */
  #updateVelocity(dt: number): void {
    const n = this.resolution;
    const h = this.depth;
    const b = this.bottom;
    const o = this.occupied;
    const gravity = this.gravity;
    const scale = (gravity * dt) / this.dx;
    const friction = this.friction * dt;
    const bed = this.bedDrag * dt;
    const cap = this.maxVelocity;
    let fastest = 0;
    for (let axis = 0; axis < 2; axis++) {
      const x = axis === 0;
      const velocity = x ? this.velocityX : this.velocityZ;
      // A face's - side cell is one back along x, or one row back along z.
      const back = x ? 1 : n;
      const stride = x ? n + 1 : n;
      for (let j = x ? 0 : 1; j < n; j++)
        for (let i = x ? 1 : 0; i < n; i++) {
          const k = j * stride + i;
          const high = j * n + i;
          const low = high - back;
          const hl = h[low] as number;
          const hh = h[high] as number;
          if (hl <= DRY && hh <= DRY) {
            velocity[k] = 0;
            continue;
          }
          const damp = 1 + friction + bed / Math.max(DRY, 0.5 * (hl + hh));
          const slope =
            (b[high] as number) +
            hh +
            (o[high] as number) -
            ((b[low] as number) + hl + (o[low] as number));
          let next = ((velocity[k] as number) - scale * slope) / damp;
          if ((next > 0 && hl <= DRY) || (next < 0 && hh <= DRY)) next = 0;
          next = Math.max(-cap, Math.min(cap, next));
          velocity[k] = next;
          const speed = Math.abs(next) + Math.sqrt(gravity * Math.max(hl, hh));
          if (speed > fastest) fastest = speed;
        }
    }
    this.#wave = fastest;
  }

  /**
   * Depth changes by the divergence of the upwind depth times the face velocity
   * (`Grid2D_SW_UpdateDepthGrid`). Every cell's outflow is first scaled down to the water it holds,
   * and each face moves one amount out of one cell and into the other, so volume is conserved to
   * rounding and no depth goes negative.
   */
  #updateDepth(dt: number): void {
    const n = this.resolution;
    const h = this.depth;
    const out = this.#outflow;
    const scale = this.#scratch;
    const c = dt / this.dx;
    // Pass 1: what each face would carry, charged to the cell it leaves.
    out.fill(0);
    for (let axis = 0; axis < 2; axis++) {
      const x = axis === 0;
      const velocity = x ? this.velocityX : this.velocityZ;
      const back = x ? 1 : n;
      const stride = x ? n + 1 : n;
      for (let j = x ? 0 : 1; j < n; j++)
        for (let i = x ? 1 : 0; i < n; i++) {
          const high = j * n + i;
          const flow = (velocity[j * stride + i] as number) * c;
          const from = flow > 0 ? high - back : high;
          out[from] = (out[from] as number) + Math.abs(flow) * (h[from] as number);
        }
    }
    for (let k = 0; k < h.length; k++) {
      const leaving = out[k] as number;
      const held = h[k] as number;
      scale[k] = leaving > held ? held / leaving : 1;
    }
    // Pass 2: move the limited amounts. Each face reads the depths before this pass began, held in
    // `out` once pass 1 is done with it.
    out.set(h);
    for (let axis = 0; axis < 2; axis++) {
      const x = axis === 0;
      const velocity = x ? this.velocityX : this.velocityZ;
      const back = x ? 1 : n;
      const stride = x ? n + 1 : n;
      for (let j = x ? 0 : 1; j < n; j++)
        for (let i = x ? 1 : 0; i < n; i++) {
          const flow = (velocity[j * stride + i] as number) * c;
          if (flow === 0) continue;
          const high = j * n + i;
          const from = flow > 0 ? high - back : high;
          const to = flow > 0 ? high : high - back;
          const moved = Math.abs(flow) * (out[from] as number) * (scale[from] as number);
          h[from] = Math.max(0, (h[from] as number) - moved);
          h[to] = (h[to] as number) + moved;
        }
    }
  }

  /** The domain edge is a wall: its faces carry nothing. */
  #wall(): void {
    const n = this.resolution;
    for (let j = 0; j < n; j++) {
      this.velocityX[j * (n + 1)] = 0;
      this.velocityX[j * (n + 1) + n] = 0;
    }
    for (let i = 0; i < n; i++) {
      this.velocityZ[i] = 0;
      this.velocityZ[n * n + i] = 0;
    }
  }

  /**
   * Height, depth and velocity at a world point, bilinear between cell centres; `undefined`
   * outside the domain. `height` is the ground plus the water plus any body's occupancy: the level
   * a hull's pressure meets. Shaped for `FluidForce3D` and `Buoyancy3D`.
   */
  sample(
    x: number,
    z: number,
    out: IShallowWaterSample = { height: 0, depth: 0, velocity: { x: 0, z: 0 } },
  ): IShallowWaterSample | undefined {
    if (!this.contains(x, z)) return undefined;
    const n = this.resolution;
    const fi = Math.min(n - 1, Math.max(0, (x - this.centerX) / this.dx + n / 2 - 0.5));
    const fj = Math.min(n - 1, Math.max(0, (z - this.centerZ) / this.dx + n / 2 - 0.5));
    const i0 = Math.min(n - 2, Math.floor(fi));
    const j0 = Math.min(n - 2, Math.floor(fj));
    const a = fi - i0;
    const c = fj - j0;
    // The ground blends all four corners; the surface and the flow blend only the wet ones, so a
    // dry bank beside a pool neither lifts the pool's level nor reads as water itself.
    let ground = 0;
    let surface = 0;
    let body = 0;
    let wet = 0;
    let vx = 0;
    let vz = 0;
    for (let q = 0; q < 4; q++) {
      const i = i0 + (q & 1);
      const j = j0 + (q >> 1);
      const w = (q & 1 ? a : 1 - a) * (q >> 1 ? c : 1 - c);
      if (w === 0) continue;
      const k = j * n + i;
      const d = this.depth[k] as number;
      ground += w * (this.bottom[k] as number);
      if (d <= DRY) continue;
      wet += w;
      surface += w * ((this.bottom[k] as number) + d);
      body += w * (this.occupied[k] as number);
      vx +=
        w *
        0.5 *
        ((this.velocityX[j * (n + 1) + i] as number) +
          (this.velocityX[j * (n + 1) + i + 1] as number));
      vz +=
        w *
        0.5 *
        ((this.velocityZ[j * n + i] as number) + (this.velocityZ[(j + 1) * n + i] as number));
    }
    // `depth` is water only; `height` is the surface a body floats on, bodies included.
    const depth = wet === 0 ? 0 : Math.max(0, surface / wet - ground);
    out.height = depth === 0 ? ground : (surface + body) / wet;
    out.depth = depth;
    out.velocity.x = depth === 0 ? 0 : vx / wet;
    out.velocity.z = depth === 0 ? 0 : vz / wet;
    return out;
  }

  /** Water surface at a point, or `undefined` where it is dry or outside: `WaterBodies.surfaceAt`. */
  surfaceAt(x: number, z: number): number | undefined {
    const s = this.sample(x, z);
    return s !== undefined && s.depth > DRY ? s.height : undefined;
  }

  /** Flow at a point, or `undefined` where it is dry or outside: `WaterBodies.currentAt`. */
  currentAt(
    x: number,
    z: number,
    out: IShallowWaterVelocity = { x: 0, z: 0 },
  ): IShallowWaterVelocity | undefined {
    const s = this.sample(x, z);
    if (s === undefined || s.depth <= DRY) return undefined;
    out.x = s.velocity.x;
    out.z = s.velocity.z;
    return out;
  }

  /** Drain every cell and stop every flow. Ground, position and time survive. */
  reset(): void {
    this.depth.fill(0);
    this.occupied.fill(0);
    this.#displacements.clear();
    this.velocityX.fill(0);
    this.velocityZ.fill(0);
    this.#remainder = 0;
    this.#wave = 0;
    this.version++;
  }
}

/** Shift a row-major grid by whole cells; exposed cells arrive zero. */
function shift(
  data: Float32Array,
  width: number,
  height: number,
  di: number,
  dj: number,
  scratch: Float32Array,
): void {
  scratch.fill(0);
  const i0 = Math.max(0, -di);
  const i1 = Math.min(width, width - di);
  for (let j = Math.max(0, -dj); j < Math.min(height, height - dj); j++) {
    if (i1 <= i0) break;
    const from = (j + dj) * width + i0 + di;
    scratch.set(data.subarray(from, from + (i1 - i0)), j * width + i0);
  }
  data.set(scratch.subarray(0, data.length));
}
