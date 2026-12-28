import { Object3D, type PlaneGeometry } from "three";
import {
  SIGHT_BOXES_HOOK,
  SIGHT_CLEAR_HOOK,
  SIGHT_GROUND_HOOK,
  SIGHT_GROUPS_HOOK,
  engineHook,
} from "./engine-hooks.js";
import { planeGrid } from "./plane-grid.js";

export interface ISightArea {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** A plane grid that gives the height inside its area. */
export interface ISightGround extends ISightArea {
  grid: PlaneGeometry;
}

export interface ISightBox {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  /** Metres above the ground at the box center. `Infinity` blocks every height. */
  top: number;
  yaw?: number;
  /** Named set of boxes that `show` turns on and off. */
  group?: string;
}

export interface ISightFieldOptions {
  /** Metres between two samples of the ground. */
  step?: number;
  /** Lowest height that blocks, for a water surface. */
  floor?: number;
}

type HeightAt = (x: number, z: number) => number;

interface IBox extends ISightBox {
  sin: number;
  cos: number;
  set: number;
}

interface ISightHooks {
  [SIGHT_BOXES_HOOK](rows: readonly number[]): void;
  [SIGHT_GROUPS_HOOK](shown: readonly number[]): void;
  [SIGHT_GROUND_HOOK](
    positions: readonly object[],
    grounds: readonly number[],
    special: readonly number[],
    floor: number,
  ): void;
  /** 0 blocked, 1 clear, 2 when only `heightAt` can answer a part of the line. */
  [SIGHT_CLEAR_HOOK](
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    steps: number,
  ): number;
}

const holds = (area: ISightArea, x: number, z: number) =>
  x >= area.minX && x <= area.maxX && z >= area.minZ && z <= area.maxZ;
/** Metres of Z in one row of the plain three.js index. */
const ROW = 10;

/** Line of sight over live terrain and static boxes. */
export class SightField {
  readonly #step: number;
  readonly #floor: number;
  readonly #boxes: IBox[] = [];
  readonly #rows = new Map<number, IBox[]>();
  // Set 0 holds the boxes without a group.
  readonly #sets = new Map<string, number>();
  readonly #shown: boolean[] = [true];
  readonly #hooks: ISightHooks | undefined;
  #stale = false;
  #height: HeightAt | undefined;

  constructor({ step = 0.25, floor = Number.NEGATIVE_INFINITY }: ISightFieldOptions = {}) {
    if (!(step > 0)) throw new Error("SightField needs a step above 0.");
    this.#step = step;
    this.#floor = floor;
    const carrier = new Object3D() as unknown as ISightHooks;
    if (engineHook(carrier, SIGHT_CLEAR_HOOK) !== undefined) this.#hooks = carrier;
  }

  add(box: ISightBox): void {
    const { x, z, halfX, halfZ, top, yaw = 0, group } = box;
    if (![x, z, halfX, halfZ, yaw].every(Number.isFinite) || Number.isNaN(top))
      throw new Error("SightField boxes need finite numbers; only `top` can be Infinity.");
    const set = group === undefined ? 0 : this.#set(group);
    const own: IBox = { ...box, sin: Math.sin(yaw), cos: Math.cos(yaw), set };
    this.#boxes.push(own);
    this.#stale = true;
    const reach = halfX + halfZ;
    for (let i = Math.floor((z - reach) / ROW); i <= Math.floor((z + reach) / ROW); i++) {
      const row = this.#rows.get(i);
      if (row) row.push(own);
      else this.#rows.set(i, [own]);
    }
  }

  /** Turns a group of boxes on or off. Each group starts visible. */
  show(group: string, visible: boolean): void {
    const set = this.#set(group);
    if (this.#shown[set] === visible) return;
    this.#shown[set] = visible;
    this.#hooks?.[SIGHT_GROUPS_HOOK](this.#shown.map(Number));
  }

  /**
   * The first ground whose area holds a point gives its height, read live from the grid. `heightAt` answers inside the
   * `special` areas and outside every ground. Without this call the ground is flat at 0.
   */
  setGround(
    grounds: readonly ISightGround[],
    heightAt: HeightAt,
    special: readonly ISightArea[] = [],
  ): void {
    const surfaces = grounds.map((ground) => ({ ground, grid: planeGrid(ground.grid) }));
    this.#height = (x, z) => {
      if (!special.some((area) => holds(area, x, z)))
        for (const { ground, grid } of surfaces)
          if (holds(ground, x, z)) return grid.surfaceAt(x, z);
      return heightAt(x, z);
    };
    this.#hooks?.[SIGHT_GROUND_HOOK](
      grounds.map((ground) => ground.grid.getAttribute("position")),
      grounds.flatMap(({ grid, minX, maxX, minZ, maxZ }) => [
        Math.floor(grid.parameters.widthSegments),
        Math.floor(grid.parameters.heightSegments),
        minX,
        maxX,
        minZ,
        maxZ,
      ]),
      special.flatMap(({ minX, maxX, minZ, maxZ }) => [minX, maxX, minZ, maxZ]),
      this.#floor,
    );
  }

  /** Whether nothing stands between two points. The heights are world heights. */
  clear(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / this.#step);
    const hooks = this.#hooks;
    if (hooks) {
      if (this.#stale) {
        this.#stale = false;
        hooks[SIGHT_BOXES_HOOK](
          this.#boxes.flatMap((b) => [b.x, b.z, b.halfX, b.halfZ, b.sin, b.cos, b.top, b.set]),
        );
      }
      const answer = hooks[SIGHT_CLEAR_HOOK](ax, ay, az, bx, by, bz, steps);
      if (answer !== 2) return answer === 1;
    }
    return this.#scan(ax, ay, az, bx, by, bz, steps);
  }

  #set(group: string): number {
    let set = this.#sets.get(group);
    if (set === undefined) {
      set = this.#shown.push(true) - 1;
      this.#sets.set(group, set);
    }
    return set;
  }

  /** The twin of sight_field.cpp, with the caller's own heights. */
  #scan(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    steps: number,
  ): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    const height = this.#height;
    const last = Math.floor(Math.max(az, bz) / ROW);
    for (let i = Math.floor(Math.min(az, bz) / ROW); i <= last; i++)
      for (const { x, z, halfX: w, halfZ: h, sin, cos, top, set } of this.#rows.get(i) ?? []) {
        if (!this.#shown[set] || x + w + h < minX || x - w - h > maxX) continue;
        const u = (x - ax) * cos - (z - az) * sin;
        const v = (x - ax) * sin + (z - az) * cos;
        const du = dx * cos - dz * sin || 1e-10;
        const dv = dx * sin + dz * cos || 1e-10;
        const near = Math.max(0, u / du - w / Math.abs(du), v / dv - h / Math.abs(dv));
        const far = Math.min(1, u / du + w / Math.abs(du), v / dv + h / Math.abs(dv));
        if (near <= far && ay + dy * (dy < 0 ? far : near) <= (height?.(x, z) ?? 0) + top)
          return false;
      }
    if (height)
      for (let i = 1; i < steps; i++) {
        const f = i / steps;
        if (ay + dy * f <= Math.max(this.#floor, height(ax + dx * f, az + dz * f))) return false;
      }
    return true;
  }
}
