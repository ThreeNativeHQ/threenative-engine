import type { IMomentumArchive } from "./archive.js";
import { smooth } from "./regions.js";

/** The two crease operations: jaw-driven lip separation and the articulated Laplacian fairing. */
export interface IMomentumFairing {
  /** Separate the lips along the jaw's open amount before any pose is solved. */
  alignLips(shape: Float32Array): void;
  /** Smooth the shoulder, collar, hip, knee and crease bands over the welded topology. */
  fair(vertices: Float32Array, params: Float32Array, passes?: number): void;
}

// The high-resolution MHR scan has compressible creases on its canonical
// mesh. A fairing pass works on the welded topology before any UV seams are
// reintroduced, to avoid little folds when an arm rotates towards the ribs.
export function makeFairing(
  data: Pick<IMomentumArchive, "base" | "weights" | "jointIds">,
  triangles: Uint32Array,
): IMomentumFairing {
  const { base, weights, jointIds } = data;
  const n = base.length / 3;
  const mask = new Float32Array(n);
  const fold = new Float32Array(n);
  const active: number[] = [];
  const lipShift: [number, number][] = [];
  const bell = (v: number, r: number): number => smooth(1, 0.38, Math.abs(v) / r);
  for (let i = 0; i < n; i += 1) {
    const x = Math.abs(base[3 * i] as number);
    const y = base[3 * i + 1] as number;
    const z = base[3 * i + 2] as number;
    const shoulder = bell(x - 19.7, 7.4) * bell(y - 130.4, 9.5) * bell(z + 3, 12.4);
    const collar = bell(x - 7.85, 5.8) * bell(y - 148.8, 5.4) * bell(z + 0.75, 9.2);
    const hip = bell(x, 5) * bell(y - 81, 8.5) * bell(z - 1.4, 13.6);
    const knee = bell(x - 13.8, 7.6) * bell(y - 51.2, 8.4) * bell(z + 10.25, 5.4);
    const crease = bell(x - 10, 9.4) * bell(y - 88.4, 9.3) * bell(z - 12.4, 6.1);
    const lip = bell(x, 3.8) * bell(y - 155.68, 0.52) * smooth(10.8, 12.5, z);
    const corner = bell(x - 2.3, 0.89) * bell(y - 155.6, 0.43) * smooth(10.8, 12.5, z);
    if (lip > 0) {
      let jaw = 0;
      for (let j = i * 8; j < i * 8 + 8; j += 1)
        if (jointIds[j] === 114) jaw += weights[j] as number;
      lipShift.push([3 * i + 1, Math.tanh((0.5 - jaw) * 24) * 0.086 * lip]);
    }
    const w = Math.max(
      0.75 * shoulder,
      0.48 * hip,
      0.36 * corner,
      0.57 * knee,
      0.42 * crease,
      0.61 * collar,
    );
    if (w < 0.001) continue;
    if (knee > 0) fold[i] = (base[3 * i] as number) > 0 ? 62 : 53;
    if (crease > 0 && hip < 0.001) fold[i] = (base[3 * i] as number) > 0 ? 61 : 52;
    if (collar > 0) fold[i] = (base[3 * i] as number) > 0 ? 45 : 35;
    mask[i] = w;
    active.push(i);
  }
  const links: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < triangles.length; i += 3) {
    for (let j = 0; j < 3; j += 1) {
      const a = triangles[i + j] as number;
      if (mask[a]) links[a]?.push((triangles[i + ((j + 1) % 3)] as number) * 3);
    }
  }
  const indices = Int32Array.from(active, (i) => 3 * i);
  const coords = Int32Array.from(active.flatMap((i) => links[i] ?? []));
  const offsets = new Int32Array(active.length + 1);
  const blends = Float32Array.from(active, (i) => mask[i] as number);
  const articulated = active.flatMap((v, i) => (fold[v] ? [[i, fold[v] as number] as const] : []));
  for (let i = 0; i < active.length; i += 1)
    offsets[i + 1] = (offsets[i] as number) + (links[active[i] as number]?.length ?? 0);
  const temp = new Float32Array(3 * active.length);

  function alignLips(shape: Float32Array): void {
    for (const [i, v] of lipShift) shape[i] = (shape[i] as number) + v;
  }

  function fair(vertices: Float32Array, params: Float32Array, passes = 18): void {
    // Compression starts at the hip and popliteal folds only under flexion.
    for (const [i, k] of articulated) {
      const value = params[k] as number;
      const flex =
        k === 53 || k === 62
          ? smooth(0.45, 1.1, value)
          : k === 35 || k === 45
            ? smooth(0.85, 1.65, value)
            : smooth(0.3, 0.91, -value);
      blends[i] = (mask[active[i] as number] as number) * flex;
    }
    for (let pass = 0; pass < passes; pass += 1) {
      for (let i = 0; i < indices.length; i += 1) {
        const start = offsets[i] as number;
        const end = offsets[i + 1] as number;
        const j = indices[i] as number;
        let x = 0;
        let y = 0;
        let z = 0;
        for (let k = start; k < end; k += 1) {
          const a = coords[k] as number;
          x += vertices[a] as number;
          y += vertices[a + 1] as number;
          z += vertices[a + 2] as number;
        }
        const w = blends[i] as number;
        const count = end - start;
        const r = count > 0 ? w / count : 0;
        temp[3 * i] = (vertices[j] as number) * (1 - w) + x * r;
        temp[3 * i + 1] = (vertices[j + 1] as number) * (1 - w) + y * r;
        temp[3 * i + 2] = (vertices[j + 2] as number) * (1 - w) + z * r;
      }
      for (let i = 0; i < indices.length; i += 1) {
        const j = indices[i] as number;
        vertices[j] = temp[3 * i] as number;
        vertices[j + 1] = temp[3 * i + 1] as number;
        vertices[j + 2] = temp[3 * i + 2] as number;
      }
    }
  }
  return { alignLips, fair };
}
