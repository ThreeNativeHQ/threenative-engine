// The control arm: `kernels/flock.cpp` line for line, on typed arrays, with no allocation per tick.
export interface IFlock {
  /** x, z, vx, vz per agent. */
  readonly agents: Float32Array;
  /** One column-major matrix per agent. */
  readonly matrices: Float32Array;
  tick(count: number, side: number, dt: number): void;
}

const MAX_AGENTS = 16384;
const CELL = 2;
const agents = new Float32Array(4 * MAX_AGENTS);
const matrices = new Float32Array(16 * MAX_AGENTS);
const start = new Int32Array(65536 + 1);
const order = new Int32Array(MAX_AGENTS);
const cellOf = new Int32Array(MAX_AGENTS);
const steer = new Float32Array(2 * MAX_AGENTS);
const clamp = (value: number, low: number, high: number) =>
  value < low ? low : value > high ? high : value;
const at = (array: Float32Array | Int32Array, index: number) => array[index] as number;

function tick(count: number, side: number, dt: number): void {
  const columns = Math.min(256, Math.max(1, Math.trunc(side / CELL)));
  const scale = columns / side;
  start.fill(0, 0, columns * columns + 1);
  for (let i = 0; i < count; i++) {
    const cx = clamp(Math.trunc(at(agents, i * 4) * scale), 0, columns - 1);
    const cz = clamp(Math.trunc(at(agents, i * 4 + 1) * scale), 0, columns - 1);
    const cell = cz * columns + cx;
    cellOf[i] = cell;
    start[cell + 1] = at(start, cell + 1) + 1;
  }
  for (let c = 0; c < columns * columns; c++) start[c + 1] = at(start, c + 1) + at(start, c);
  for (let i = count - 1; i >= 0; i--) {
    const cell = at(cellOf, i) + 1;
    const slot = at(start, cell) - 1;
    start[cell] = slot;
    order[slot] = i;
  }

  for (let i = 0; i < count; i++) {
    const x = at(agents, i * 4);
    const z = at(agents, i * 4 + 1);
    const cx = at(cellOf, i) % columns;
    const cz = Math.trunc(at(cellOf, i) / columns);
    let apartX = 0;
    let apartZ = 0;
    let meanVx = 0;
    let meanVz = 0;
    let meanX = 0;
    let meanZ = 0;
    let near = 0;
    for (let gz = Math.max(0, cz - 1); gz <= Math.min(columns - 1, cz + 1); gz++) {
      for (let gx = Math.max(0, cx - 1); gx <= Math.min(columns - 1, cx + 1); gx++) {
        const cell = gz * columns + gx;
        const end = cell + 1 === columns * columns ? count : at(start, cell + 2);
        for (let k = at(start, cell + 1); k < end; k++) {
          const j = at(order, k);
          if (j === i) continue;
          const dx = x - at(agents, j * 4);
          const dz = z - at(agents, j * 4 + 1);
          const d2 = dx * dx + dz * dz;
          if (d2 > CELL * CELL || d2 === 0) continue;
          apartX += dx / d2;
          apartZ += dz / d2;
          meanX += at(agents, j * 4);
          meanZ += at(agents, j * 4 + 1);
          meanVx += at(agents, j * 4 + 2);
          meanVz += at(agents, j * 4 + 3);
          near++;
        }
      }
    }
    let ax = apartX * 2;
    let az = apartZ * 2;
    if (near > 0) {
      ax += (meanVx / near - at(agents, i * 4 + 2)) * 1.5 + (meanX / near - x) * 0.6;
      az += (meanVz / near - at(agents, i * 4 + 3)) * 1.5 + (meanZ / near - z) * 0.6;
    }
    steer[i * 2] = ax;
    steer[i * 2 + 1] = az;
  }

  for (let i = 0; i < count; i++) {
    let vx = at(agents, i * 4 + 2) + at(steer, i * 2) * dt;
    let vz = at(agents, i * 4 + 3) + at(steer, i * 2 + 1) * dt;
    const speed = Math.max(1e-6, Math.sqrt(vx * vx + vz * vz));
    const wanted = clamp(speed, 2, 5) / speed;
    vx *= wanted;
    vz *= wanted;
    let x = at(agents, i * 4) + vx * dt;
    let z = at(agents, i * 4 + 1) + vz * dt;
    if (x < 0 || x > side) vx = x < 0 ? Math.abs(vx) : -Math.abs(vx);
    if (z < 0 || z > side) vz = z < 0 ? Math.abs(vz) : -Math.abs(vz);
    x = clamp(x, 0, side);
    z = clamp(z, 0, side);
    agents[i * 4] = x;
    agents[i * 4 + 1] = z;
    agents[i * 4 + 2] = vx;
    agents[i * 4 + 3] = vz;
    const inverse = 1 / Math.sqrt(vx * vx + vz * vz);
    const sx = vx * inverse;
    const sz = vz * inverse;
    const m = i * 16;
    matrices[m] = sz;
    matrices[m + 1] = 0;
    matrices[m + 2] = -sx;
    matrices[m + 3] = 0;
    matrices[m + 4] = 0;
    matrices[m + 5] = 1;
    matrices[m + 6] = 0;
    matrices[m + 7] = 0;
    matrices[m + 8] = sx;
    matrices[m + 9] = 0;
    matrices[m + 10] = sz;
    matrices[m + 11] = 0;
    matrices[m + 12] = x - side / 2;
    matrices[m + 13] = 0;
    matrices[m + 14] = z - side / 2;
    matrices[m + 15] = 1;
  }
}

/** The same start for both arms: a golden-ratio scatter at one agent per four square metres. */
export function seed(flock: IFlock, count: number): number {
  const side = Math.sqrt(count * 4);
  for (let i = 0; i < count; i++) {
    const angle = i * 2.399963;
    flock.agents.set(
      [
        ((i * 0.618034) % 1) * side,
        ((i + 0.5) / count) * side,
        3 * Math.cos(angle),
        3 * Math.sin(angle),
      ],
      i * 4,
    );
  }
  return side;
}

export const flockJs: IFlock = { agents, matrices, tick };
