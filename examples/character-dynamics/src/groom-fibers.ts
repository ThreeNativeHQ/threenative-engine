/**
 * A layered groom generated in code, so the scene commits no binary asset: a long back layer,
 * shorter side layers, a forward fringe and a few silhouette flyaways, each fiber 24 points from
 * root to tip, combed by marching from the scalp normal toward its layer's fall direction while a
 * shell offset keeps every point outside the head sphere. Fibers then gather toward clump guides
 * along their length, so each layer reads as separate tapered locks instead of one sheet.
 */
const STATIONS = 24;

export interface IGroomHead {
  readonly center: readonly [number, number, number];
  readonly radius: number;
}

export interface ILayeredGroom {
  readonly fibers: Float32Array;
  /** One hard-seam key per fiber: layer and part side, so locks never bridge two layers. */
  readonly seams: Uint16Array;
  readonly layers: Readonly<Record<"back" | "side" | "fringe" | "flyaway", number>>;
}

/** Mulberry32: the same groom on every run and every runtime. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function layeredGroom(head: IGroomHead, count = 6000, seed = 1013): ILayeredGroom {
  const rand = random(seed);
  const share = { back: 0.46, side: 0.3, fringe: 0.2, flyaway: 0.04 } as const;
  const layers = {
    back: Math.round(count * share.back),
    side: Math.round(count * share.side),
    fringe: Math.round(count * share.fringe),
    flyaway: 0,
  };
  layers.flyaway = count - layers.back - layers.side - layers.fringe;
  const fibers = new Float32Array(count * STATIONS * 3);
  const seams = new Uint16Array(count);
  const [cx, cy, cz] = head.center;
  const shell = head.radius * 1.04;
  let fiber = 0;
  // Scalp regions in polar angle from the crown and azimuth from the face (+z): they tile the
  // scalp with no bald patch, and each layer combs toward its own fall direction.
  const regions = {
    back: (polar: number, azimuth: number) =>
      (Math.abs(azimuth) >= Math.PI * 0.55 && polar <= 1.75) ||
      (Math.abs(azimuth) >= Math.PI * 0.42 && polar < 0.4),
    // The side hairline climbs toward the temples, so no side lock falls across the face; the
    // part between side and fringe shows the hair-coloured scalp, not crossed lock roots.
    side: (polar: number, azimuth: number) =>
      Math.abs(azimuth) > Math.PI * 0.4 &&
      Math.abs(azimuth) < Math.PI * 0.62 &&
      polar <= (Math.abs(azimuth) < Math.PI * 0.5 ? 0.95 : 1.35),
    // The fringe hairline dips over the temples, so it covers the side roots there.
    fringe: (polar: number, azimuth: number) =>
      Math.abs(azimuth) < Math.PI * 0.42 &&
      polar <= (Math.abs(azimuth) > Math.PI * 0.26 ? 0.85 : 0.6),
    flyaway: (polar: number, azimuth: number) =>
      Math.abs(azimuth) > Math.PI * 0.4 && polar > 0.3 && polar <= 1.5,
  } as const;
  const lowest = Math.cos(1.75);
  const grow = (
    layer: number,
    total: number,
    region: (polar: number, azimuth: number) => boolean,
    length: [number, number],
    fall: (nx: number, nz: number) => [number, number, number],
    stiffness: number,
    wander: number,
  ) => {
    for (let i = 0; i < total; i++, fiber++) {
      // An area-uniform root on the scalp cap, kept when it lies in this layer's region.
      let polar = 0;
      let azimuth = 0;
      do {
        polar = Math.acos(1 - rand() * (1 - lowest));
        azimuth = (rand() * 2 - 1) * Math.PI;
      } while (!region(polar, azimuth));
      const nx = Math.sin(polar) * Math.sin(azimuth);
      const ny = Math.cos(polar);
      const nz = Math.sin(polar) * Math.cos(azimuth);
      let x = cx + nx * head.radius;
      let y = cy + ny * head.radius;
      let z = cz + nz * head.radius;
      let dx = nx;
      let dy = ny;
      let dz = nz;
      const [fx, fy, fz] = fall(nx, nz);
      const step = (length[0] + (length[1] - length[0]) * rand()) / (STATIONS - 1);
      const phase = rand() * Math.PI * 2;
      seams[fiber] = layer * 2 + (nx < 0 ? 1 : 0);
      for (let s = 0; s < STATIONS; s++) {
        const o = (fiber * STATIONS + s) * 3;
        fibers[o] = x;
        fibers[o + 1] = y;
        fibers[o + 2] = z;
        // Turn from the scalp normal toward the fall direction, plus a small per-fiber wave.
        const k = Math.min(1, stiffness * (s + 1));
        const wave = wander * Math.sin(phase + s * 0.7);
        dx += (fx - dx) * k + wave * Math.cos(phase);
        dy += (fy - dy) * k;
        dz += (fz - dz) * k + wave * Math.sin(phase);
        const d = Math.hypot(dx, dy, dz) || 1;
        dx /= d;
        dy /= d;
        dz /= d;
        x += dx * step;
        y += dy * step;
        z += dz * step;
        // Shell offset: push a point that entered the head back onto the hair shell.
        const rx = x - cx;
        const ry = y - cy;
        const rz = z - cz;
        const r = Math.hypot(rx, ry, rz);
        if (r < shell) {
          x = cx + (rx / r) * shell;
          y = cy + (ry / r) * shell;
          z = cz + (rz / r) * shell;
        }
      }
    }
  };
  // Back: the crown to the nape, falling straight down past the neck.
  grow(0, layers.back, regions.back, [0.26, 0.34], (nx) => [nx * 0.1, -1, -0.35], 0.09, 0.012);
  // Sides: over the temples and ears, shorter, combed back behind the ear.
  grow(1, layers.side, regions.side, [0.16, 0.24], (nx) => [nx * 0.15, -1, -0.4], 0.1, 0.014);
  // Fringe: the front hairline, combed forward and down over the forehead.
  grow(2, layers.fringe, regions.fringe, [0.075, 0.11], (nx) => [nx * 0.3, -0.7, 0.7], 0.14, 0.01);
  // Flyaways: fine silhouette hairs on the sides and back that lift off the shell before falling.
  grow(
    3,
    layers.flyaway,
    regions.flyaway,
    [0.14, 0.26],
    (nx, nz) => [nx * 0.35, -0.8, nz * 0.35 - 0.1],
    0.05,
    0.04,
  );
  // Clumping: each fiber bends toward the nearest guide fiber of its layer, more toward the tip,
  // which tapers every lock to a point and opens gaps between locks.
  const at = (f: number, s: number, axis: number) =>
    fibers[(f * STATIONS + s) * 3 + axis] as number;
  const clump = (start: number, total: number, perGuide: number, strength: number) => {
    const guides = Array.from({ length: Math.max(1, Math.round(total / perGuide)) }, () =>
      Math.min(start + total - 1, start + Math.floor(rand() * total)),
    );
    const guidePaths = guides.map((g) => fibers.slice(g * STATIONS * 3, (g + 1) * STATIONS * 3));
    for (let f = start; f < start + total; f++) {
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      guides.forEach((g, index) => {
        // A guide across the part would drag the lock over the seam.
        if (seams[g] !== seams[f]) return;
        const d = Math.hypot(
          at(f, 0, 0) - at(g, 0, 0),
          at(f, 0, 1) - at(g, 0, 1),
          at(f, 0, 2) - at(g, 0, 2),
        );
        if (d < bestDistance) {
          bestDistance = d;
          best = index;
        }
      });
      const guide = guidePaths[best] as Float32Array;
      for (let s = 1; s < STATIONS; s++) {
        const c = strength * (s / (STATIONS - 1)) ** 0.5;
        const o = (f * STATIONS + s) * 3;
        for (let axis = 0; axis < 3; axis++) {
          const own = fibers[o + axis] as number;
          fibers[o + axis] = own + c * ((guide[s * 3 + axis] as number) - own);
        }
        const rx = (fibers[o] as number) - cx;
        const ry = (fibers[o + 1] as number) - cy;
        const rz = (fibers[o + 2] as number) - cz;
        const r = Math.hypot(rx, ry, rz);
        if (r < shell) {
          fibers[o] = cx + (rx / r) * shell;
          fibers[o + 1] = cy + (ry / r) * shell;
          fibers[o + 2] = cz + (rz / r) * shell;
        }
      }
    }
  };
  clump(0, layers.back, 120, 0.95);
  clump(layers.back, layers.side, 110, 0.95);
  clump(layers.back + layers.side, layers.fringe, 45, 0.7);
  return { fibers, seams, layers };
}
