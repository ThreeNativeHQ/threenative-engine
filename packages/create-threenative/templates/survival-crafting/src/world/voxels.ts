// The voxel grid: blocks as cells, the ray that picks one, and the body that stands on them.
//
// A block is one metre cube. Cell (i, j, k) spans x in [i - HALF, i + 1 - HALF], y in [j, j + 1] and
// z in [k - HALF, k + 1 - HALF]; y is up. Collision is a swept box against cells, not a physics
// engine: a dug or placed block changes one byte and the next step already collides with it.
import { BLOCKS, type BlockKind } from "./items.js";

export const SIZE_X = 24;
export const SIZE_Y = 12;
export const SIZE_Z = 24;
/** Cells from the world origin to the west and north edges. */
export const HALF = 12;
/** The surface height of the plain: blocks at y 0 to 2, so the top face is at y = 3. */
export const GROUND = 3;

export const KINDS = Object.keys(BLOCKS) as BlockKind[];

export interface ICell {
  readonly i: number;
  readonly j: number;
  readonly k: number;
}
export interface IRayHit extends ICell {
  readonly kind: BlockKind;
  /** The empty cell the ray crossed just before it: where a placed block goes. */
  readonly before: ICell | undefined;
  readonly distance: number;
}

/** A body: a box standing on `feet`, `width` across and `height` tall. */
export interface IBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  readonly width: number;
  readonly height: number;
}

export class VoxelWorld {
  readonly #cells = new Uint8Array(SIZE_X * SIZE_Y * SIZE_Z);
  /** Bumped by every change; the renderer rebuilds when it moves. */
  version = 0;

  #index(i: number, j: number, k: number): number {
    return (j * SIZE_Z + k) * SIZE_X + i;
  }

  #inside(i: number, j: number, k: number): boolean {
    return i >= 0 && i < SIZE_X && j >= 0 && j < SIZE_Y && k >= 0 && k < SIZE_Z;
  }

  get(i: number, j: number, k: number): BlockKind | undefined {
    if (!this.#inside(i, j, k)) return undefined;
    const value = this.#cells[this.#index(i, j, k)] ?? 0;
    return value === 0 ? undefined : KINDS[value - 1];
  }

  set(i: number, j: number, k: number, kind: BlockKind | undefined): boolean {
    if (!this.#inside(i, j, k)) return false;
    this.#cells[this.#index(i, j, k)] = kind === undefined ? 0 : KINDS.indexOf(kind) + 1;
    this.version += 1;
    return true;
  }

  /** A body is stopped by it: any block that is not a fluid, and the edge of the world on four sides and below. */
  solid(i: number, j: number, k: number): boolean {
    if (j >= SIZE_Y) return false;
    if (!this.#inside(i, j, k)) return true;
    const kind = this.get(i, j, k);
    return kind !== undefined && BLOCKS[kind].fluid !== true;
  }

  /** The cell holding a world point. */
  cellAt(x: number, y: number, z: number): ICell {
    return { i: Math.floor(x + HALF), j: Math.floor(y), k: Math.floor(z + HALF) };
  }

  kindAt(x: number, y: number, z: number): BlockKind | undefined {
    const { i, j, k } = this.cellAt(x, y, z);
    return this.get(i, j, k);
  }

  /** The height of the top face of the highest block in a column. */
  topY(i: number, k: number): number {
    for (let j = SIZE_Y - 1; j >= 0; j -= 1) if (this.get(i, j, k) !== undefined) return j + 1;
    return 0;
  }

  /** The first block along a ray, by stepping cell to cell (Amanatides and Woo). */
  raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    reach: number,
  ): IRayHit | undefined {
    let { i, j, k } = this.cellAt(ox, oy, oz);
    const stepX = Math.sign(dx);
    const stepY = Math.sign(dy);
    const stepZ = Math.sign(dz);
    const next = (origin: number, d: number, cell: number, shift: number): number =>
      d === 0 ? Number.POSITIVE_INFINITY : ((d > 0 ? cell + 1 : cell) - shift - origin) / d;
    let tx = next(ox, dx, i, HALF);
    let ty = next(oy, dy, j, 0);
    let tz = next(oz, dz, k, HALF);
    const deltaX = dx === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / dx);
    const deltaY = dy === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / dy);
    const deltaZ = dz === 0 ? Number.POSITIVE_INFINITY : Math.abs(1 / dz);
    let before: ICell | undefined;
    let distance = 0;
    while (distance <= reach) {
      const kind = this.get(i, j, k);
      if (kind !== undefined && BLOCKS[kind].fluid !== true)
        return { before, distance, i, j, k, kind };
      before = { i, j, k };
      if (tx <= ty && tx <= tz) {
        distance = tx;
        tx += deltaX;
        i += stepX;
      } else if (ty <= tz) {
        distance = ty;
        ty += deltaY;
        j += stepY;
      } else {
        distance = tz;
        tz += deltaZ;
        k += stepZ;
      }
      if (j < 0 || j >= SIZE_Y + 4) return undefined;
    }
    return undefined;
  }

  /** True when a box at `feet` overlaps a solid cell. */
  overlaps(x: number, y: number, z: number, width: number, height: number): boolean {
    const half = width / 2;
    const eps = 1e-4;
    for (let i = Math.floor(x - half + HALF + eps); i <= Math.floor(x + half + HALF - eps); i += 1)
      for (let j = Math.floor(y + eps); j <= Math.floor(y + height - eps); j += 1)
        for (
          let k = Math.floor(z - half + HALF + eps);
          k <= Math.floor(z + half + HALF - eps);
          k += 1
        )
          if (this.solid(i, j, k)) return true;
    return false;
  }

  /**
   * Move a body by its velocity, one axis at a time, stopping at solid cells. Returns whether it
   * stands on something. A hit zeroes the velocity on that axis.
   */
  move(body: IBody, dt: number): { grounded: boolean } {
    let grounded = false;
    // Each axis: move, then walk the box back to the last free position by halving.
    const axis = (key: "x" | "y" | "z", velocity: "vx" | "vy" | "vz"): void => {
      const from = body[key];
      body[key] += body[velocity] * dt;
      if (!this.overlaps(body.x, body.y, body.z, body.width, body.height)) return;
      let lo = from;
      let hi = body[key];
      for (let step = 0; step < 14; step += 1) {
        const mid = (lo + hi) / 2;
        body[key] = mid;
        if (this.overlaps(body.x, body.y, body.z, body.width, body.height)) hi = mid;
        else lo = mid;
      }
      body[key] = lo;
      if (key === "y" && body.vy < 0) grounded = true;
      body[velocity] = 0;
    };
    axis("x", "vx");
    axis("z", "vz");
    axis("y", "vy");
    // A body at rest on a floor reports it even when gravity did not push it this step.
    if (!grounded && body.vy <= 0 && this.overlaps(body.x, body.y - 0.01, body.z, body.width, 0.01))
      grounded = true;
    return { grounded };
  }
}

/**
 * The map. A plain of two blocks of soil on one of rock, with a pond, two stacks of trunk blocks, a rock outcrop
 * holding the one ore, and a tower for the fall test. Hand-built so the playtest stations stand on
 * known cells.
 */
export function buildTerrain(world: VoxelWorld): void {
  for (let i = 0; i < SIZE_X; i += 1)
    for (let k = 0; k < SIZE_Z; k += 1) {
      world.set(i, 0, k, "rock");
      world.set(i, 1, k, "soil");
      world.set(i, 2, k, "soil");
    }
  // The pond: two deep, flush with the plain. Its floor is the rock at y = 0, so a swimmer stands at y = 1.
  for (let i = 15; i <= 19; i += 1)
    for (let k = 5; k <= 9; k += 1) for (let j = 1; j <= 2; j += 1) world.set(i, j, k, "pool");
  // The tower: rock to y = 8, soil on top, so the top face is at y = 10, seven metres up.
  for (let i = 3; i <= 5; i += 1)
    for (let k = 3; k <= 5; k += 1) {
      for (let j = 3; j <= 8; j += 1) world.set(i, j, k, "rock");
      world.set(i, 9, k, "soil");
    }
  // A two-block step beside it: a short drop that must cost nothing.
  for (const k of [7, 8])
    for (const i of [3, 4]) for (let j = 3; j <= 4; j += 1) world.set(i, j, k, "rock");
  // Two stacks of trunk blocks.
  for (const [i, k] of [
    [8, 7],
    [8, 14],
  ] as const)
    for (let j = 3; j <= 6; j += 1) world.set(i, j, k, "trunk");
  // The outcrop: a rock block high, with the ore on its south face.
  for (let i = 10; i <= 13; i += 1) for (let k = 4; k <= 6; k += 1) world.set(i, 3, k, "rock");
  world.set(11, 3, 6, "ore");
}
