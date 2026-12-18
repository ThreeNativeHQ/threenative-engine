import type { IWrapGeometry, IWrapPhysics } from "./shawl-solve.js";

// The wrapped layers are in frictional contact. Give nearby folds a shared
// displacement field, just as in the gravity solve. Unlike a radial slide,
// these degrees of freedom allow a loose edge to swing in all three axes.
// Positions are measured from the moving, gravity-loaded equilibrium.
const { min, max, hypot, exp, sqrt, floor, ceil } = Math;
const pitch = 0.033;
const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`;
export function wrapInertia(
  points: Float32Array,
  geometry: Pick<IWrapGeometry, "start" | "end" | "mobility">,
) {
  const { start, end, mobility } = geometry;
  const cells = new Map<string, number>();
  const representative: number[] = [];
  const distance: number[] = [];
  const connections: number[] = [];
  const influence = new Float32Array(end - start);
  const indices = new Uint32Array(8 * influence.length);
  const weights = new Float32Array(indices.length);
  // Bind in material space so a cell never switches folds during a pull.
  for (let i = start; i < end; i++) {
    const k = i * 3;
    const x = points[k] as number;
    const y = points[k + 1] as number;
    const z = points[k + 2] as number;
    const free = mobility(y, z / max(0.01, hypot(x, z)));
    if (!free) continue;
    influence[i - start] = min(1, 3 * free);
    const X = (x * 0.001) / pitch;
    const Y = (y * 0.001) / pitch;
    const Z = (z * 0.001) / pitch;
    const a = floor(X);
    const b = floor(Y);
    const c = floor(Z);
    for (let m = 0; m < 8; m++) {
      const u = a + (m & 1);
      const v = b + ((m >> 1) & 1);
      const w = c + (m >> 2);
      const key = cellKey(u, v, w);
      let j = cells.get(key);
      if (j === undefined) {
        j = cells.size;
        cells.set(key, j);
        distance.push(Number.POSITIVE_INFINITY);
        representative.push(k);
      }
      const dx = Math.abs(X - u);
      const dy = Math.abs(Y - v);
      const dz = Math.abs(Z - w);
      const r = dx * dx + dy * dy + dz * dz;
      if (r < (distance[j] as number)) {
        representative[j] = k;
        distance[j] = r;
      }
      const l = (i - start) * 8 + m;
      indices[l] = j * 3;
      weights[l] = (1 - dx) * (1 - dy) * (1 - dz);
    }
  }
  for (const [key, j] of cells) {
    const [x, y, z] = key.split(",").map(Number);
    for (const neighbor of [
      cellKey((x as number) + 1, y as number, z as number),
      cellKey(x as number, (y as number) + 1, z as number),
      cellKey(x as number, y as number, (z as number) + 1),
    ]) {
      const i = cells.get(neighbor);
      if (i !== undefined) connections.push(3 * i, 3 * j);
    }
  }
  const nodes = Uint32Array.from(representative);
  const edges = Uint32Array.from(connections);
  const buffer = () => new Float32Array(nodes.length * 3);
  const pos = buffer();
  const speed = buffer();
  const last = buffer();
  const moving = buffer();
  const force = buffer();
  const before = buffer();
  const freedom = Float32Array.from(nodes, (k) => influence[k / 3 - start] as number);
  let ready = false;
  let awake = false;
  let quiet = 0;
  function reset() {
    ready = awake = false;
    quiet = 0;
    pos.fill(0);
    speed.fill(0);
  }
  function displacement(i: number, d: number) {
    let t = 0;
    for (let j = i * 8; j < i * 8 + 8; j++)
      t += (weights[j] as number) * (pos[(indices[j] as number) + d] as number);
    return t * (influence[i] as number);
  }

  function step(out: Float32Array, physical: IWrapPhysics, dt: number, scale: number) {
    let fresh = !ready || !(dt > 0 && dt <= 0.15);
    if (fresh) reset();
    let travel = 0;
    for (let i = 0; i < nodes.length; i++) {
      const k = nodes[i] as number;
      for (let j = 0; j < 3; j++) {
        const q = 3 * i + j;
        const v = out[k + j] as number;
        const change = fresh ? 0 : v - (last[q] as number);
        travel = max(travel, Math.abs(change));
        moving[q] = fresh ? 0 : change / dt;
        last[q] = v;
      }
    }
    if (travel > 0.15 * scale) {
      reset();
      fresh = true;
      travel = 0;
      moving.fill(0);
    }
    const movingSupport = travel > 0.00012;
    ready = true;
    if (!awake && !movingSupport) return;
    before.set(pos);
    const { warp, weft, shear, damping, bend, weight } = physical;
    const length = pitch * scale;
    const wave = (0.4 + (warp + weft) * 0.0038 + 0.002 * shear) * sqrt(92 / weight);
    const interval = fresh ? 0.16 : dt;
    const steps = ceil(interval * max(120, (2.5 * wave) / length));
    const h = interval / steps;
    const loss = exp(-h * (4.6 + 0.18 * damping));
    const rate = (wave / length) ** 2;
    for (let r = 0; r < steps; r++) {
      force.fill(0);
      // The neighbouring cells carry changes in tension through the folds.
      for (let e = 0; e < edges.length; e += 2) {
        const a = edges[e] as number;
        const b = edges[e + 1] as number;
        for (let c = 0; c < 3; c++) {
          const f = (pos[b + c] as number) - (pos[a + c] as number);
          force[a + c] = (force[a + c] as number) + f;
          force[b + c] = (force[b + c] as number) - f;
        }
      }
      for (let n = 0; n < nodes.length; n++) {
        const free = freedom[n] as number;
        const suspension = 9.81 / ((0.065 + 0.204 * free) * scale);
        const binding = (1 - free) * (800 + 6 * bend);
        for (let c = 0; c < 3; c++) {
          const i = 3 * n + c;
          // Lifting slack removes tension, allowing gravity to bring it
          // back down. Below equilibrium the hanging yarns take up load.
          const load =
            c !== 1
              ? suspension * (pos[i] as number)
              : (pos[i] as number) > 0
                ? 9.81 * Math.tanh((pos[i] as number) / (0.04 * scale))
                : (pos[i] as number) * (240 + weft * 3);
          const acc = (force[i] as number) * rate - load - binding * (pos[i] as number);
          speed[i] =
            (moving[i] as number) + ((speed[i] as number) - (moving[i] as number)) * loss + acc * h;
          pos[i] =
            (pos[i] as number) +
            h * ((speed[i] as number as number) - (moving[i] as number as number));
        }
      }
      // Keep the displacement continuous across a loaded crease.
      const span = length * (0.81 - 0.0022 * shear);
      for (let e = 0; e < edges.length; e += 2) {
        const a = edges[e] as number;
        const b = edges[e + 1] as number;
        const x = (pos[b] as number) - (pos[a] as number);
        const y = (pos[b + 1] as number) - (pos[a + 1] as number);
        const z = (pos[b + 2] as number) - (pos[a + 2] as number);
        const d = x * x + y * y + z * z;
        if (d <= span * span) continue;
        const f = 0.5 * (1 - span / sqrt(d));
        pos[a] = (pos[a] as number) + x * f;
        pos[a + 1] = (pos[a + 1] as number) + y * f;
        pos[a + 2] = (pos[a + 2] as number) + z * f;
        pos[b] = (pos[b] as number) - x * f;
        pos[b + 1] = (pos[b + 1] as number) - y * f;
        pos[b + 2] = (pos[b + 2] as number) - z * f;
      }
    }
    // A pinned panel can come to rest away from its hanging shape.
    // Keep animating the neighbouring folds until they too are still.
    let peak = 0;
    for (let i = 0; i < pos.length; i++) {
      peak = max(peak, Math.abs((pos[i] as number) - (before[i] as number)) / interval);
      peak = max(peak, Math.abs(pos[i] as number) * 9);
    }
    quiet = movingSupport || peak > 0.004 ? 0 : quiet + interval;
    awake = quiet < 0.1;
    if (!awake && !movingSupport) {
      pos.fill(0);
      speed.fill(0);
      return;
    }
    for (let i = 0; i < influence.length; i++)
      if (influence[i] as number) {
        const k = 3 * (i + start);
        out[k] = (out[k] as number) + displacement(i, 0);
        out[k + 1] = (out[k + 1] as number) + displacement(i, 1);
        out[k + 2] = (out[k + 2] as number) + displacement(i, 2);
      }
  }
  return { step, reset };
}
