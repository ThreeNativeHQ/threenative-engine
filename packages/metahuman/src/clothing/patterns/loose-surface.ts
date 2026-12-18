/**
 * 4× sharp-crease display subdivision (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/loose-surface.js` (MIT): the simulation mesh is deliberately
 * coarser than skin, so the display surface is subdivided one level (four display faces per triangle)
 * with added midpoint samples projected clear of the body, and vertices across a pleat crease are
 * split so shading normals stay sharp on both sides. The simulation mesh is never changed here.
 */
import { type ISurfaceQuery, createSurfaceQuery } from "./fit.js";
import type { IClothFieldState, IPatternMesh } from "./mesh-types.js";

/** The subdivided display surface and its per-frame sampling entry points. */
export interface IDisplaySurface {
  readonly attrs: {
    readonly position: Float32Array;
    readonly normal: Float32Array;
    readonly edgeDistance?: Float32Array;
    readonly strain: Float32Array;
    readonly damage: Float32Array;
    readonly contact: Float32Array;
  };
  readonly uv: Float32Array;
  readonly grain: Float32Array | null;
  readonly indices: Uint32Array;
  /** The four-face-per-triangle simulation topology before crease vertex splitting. */
  readonly topology: Uint32Array;
  sync(tree?: ISurfaceQuery, layers?: readonly IClothFieldState[]): void;
  collisionTree(): ISurfaceQuery;
}

const surfaces = new WeakMap<
  object,
  { readonly surface: IDisplaySurface; readonly positions: Float32Array }
>();

// Make independent shading normals on opposite sides of a fold. Union
// triangle corners around each vertex through their non-crease edges only.
// The resulting copies share positions and UVs but never solver state.
function splitFolds(
  triangles: Uint32Array,
  count: number,
  creases: readonly (readonly [number, number])[] | undefined,
  mid: (i: number, j: number) => number | undefined,
): { indices: Uint32Array; copies: number[] } {
  const copies: number[] = [];
  if (!creases?.length) return { indices: triangles, copies };
  const key = (a: number, b: number): number => Math.min(a, b) * count + Math.max(a, b);
  const cuts = new Set<number>();
  for (const [a, b] of creases) {
    const h = mid(a, b);
    if (h == null) continue;
    cuts.add(key(a, h));
    cuts.add(key(h, b));
  }
  const parent = Uint32Array.from(triangles, (_, i) => i);
  function root(index: number): number {
    let cursor = index;
    while (parent[cursor] !== cursor) {
      parent[cursor] = parent[parent[cursor] as number] as number;
      cursor = parent[cursor] as number;
    }
    return cursor;
  }
  const edge = new Map<number, [number, number]>();
  for (let k = 0; k < triangles.length; k += 3) {
    for (let j = 0; j < 3; j += 1) {
      const i = k + j;
      const h = k + ((j + 1) % 3);
      const a = triangles[i] as number;
      const b = triangles[h] as number;
      const id = key(a, b);
      if (cuts.has(id)) continue;
      const first = a < b ? i : h;
      const second = a < b ? h : i;
      const other = edge.get(id);
      if (other) {
        parent[root(first)] = root(other[0]);
        parent[root(second)] = root(other[1]);
        edge.delete(id);
      } else edge.set(id, [first, second]);
    }
  }
  const used = new Uint8Array(count);
  const corner = new Int32Array(triangles.length).fill(-1);
  const indices = new Uint32Array(triangles.length);
  for (let i = 0; i < indices.length; i += 1) {
    const a = triangles[i] as number;
    const r = root(i);
    if ((corner[r] as number) < 0) {
      corner[r] = used[a] ? count + copies.length : a;
      if (used[a]) copies.push(a);
      used[a] = 1;
    }
    indices[i] = corner[r] as number;
  }
  return { indices, copies };
}

/** Build the one-level 4× display subdivision for a cloth state and its pleated pattern. */
export function displayMesh(cloth: IClothFieldState, pattern: IPatternMesh): IDisplaySurface {
  const { indices, positions } = cloth;
  const base = positions.length / 3;
  const edges: number[] = [];
  const ids = new Map<number, number>();
  const refined = new Uint32Array(indices.length * 4);
  function mid(i: number, j: number): number {
    const key = Math.min(i, j) * base + Math.max(i, j);
    const existing = ids.get(key);
    if (existing !== undefined) return existing;
    const id = base + edges.length / 2;
    edges.push(i, j);
    ids.set(key, id);
    return id;
  }
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k] as number;
    const b = indices[k + 1] as number;
    const c = indices[k + 2] as number;
    const ab = mid(a, b);
    const bc = mid(b, c);
    const ca = mid(c, a);
    refined.set([a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca], 4 * k);
  }
  const shared = base + edges.length / 2;
  const folds = splitFolds(refined, shared, pattern.creases, (i, j) =>
    ids.get(Math.min(i, j) * base + Math.max(i, j)),
  );
  const count = shared + folds.copies.length;
  const rendered = new Float32Array(3 * count);
  const output = rendered.subarray(0, 3 * shared);
  function expand(out: Float32Array, n: number): void {
    for (let i = 0, k = shared * n; i < folds.copies.length; i += 1) {
      const a = (folds.copies[i] as number) * n;
      for (let j = 0; j < n; j += 1) {
        out[k] = out[a + j] as number;
        k += 1;
      }
    }
  }
  function sample(
    src: Float32Array,
    n: number,
    out: Float32Array = new Float32Array(n * count),
  ): Float32Array {
    out.set(src);
    for (let i = 0, k = base * n; i < edges.length; i += 2) {
      const a = (edges[i] as number) * n;
      const b = (edges[i + 1] as number) * n;
      for (let j = 0; j < n; j += 1) {
        out[k] = ((src[a + j] as number) + (src[b + j] as number)) * 0.5;
        k += 1;
      }
    }
    if (out !== output) expand(out, n);
    return out;
  }
  const uv = sample(pattern.uv, 2);
  const attrs: IDisplaySurface["attrs"] = {
    position: rendered,
    normal: new Float32Array(rendered.length),
    strain: new Float32Array(count),
    damage: new Float32Array(count),
    contact: new Float32Array(count),
  };
  // Keep the waist binding parallel to the cut even with a scalloped hem.
  if (pattern.pleats) {
    const depth = Float32Array.from({ length: base }, (_, i) =>
      Math.abs(pattern.rest2d[2 * i + 1] as number),
    );
    const edgeDistance = sample(depth, 1);
    (attrs as { edgeDistance?: Float32Array }).edgeDistance = edgeDistance;
  }
  const shell: IClothFieldState = { positions: output, indices: refined };
  const layerNormals = new Float32Array(output.length);
  let cached: ISurfaceQuery | undefined;
  function collisionTree(): ISurfaceQuery {
    cached ??= createSurfaceQuery(refined, output);
    return cached;
  }
  function clearBody(tree: ISurfaceQuery): void {
    for (let i = 0, k = 3 * base; i < edges.length; i += 2, k += 3) {
      const a = (edges[i] as number) * 3;
      const b = (edges[i + 1] as number) * 3;
      const x = (positions[a] as number) - (positions[b] as number);
      const y = (positions[a + 1] as number) - (positions[b + 1] as number);
      const z = (positions[a + 2] as number) - (positions[b + 2] as number);
      const chord = Math.min(0.005, (x * x + y * y + z * z) * 1.1);
      const margin = (cloth.thickness ?? 0) + chord;
      if (
        !tree.closest(
          output[k] as number,
          output[k + 1] as number,
          output[k + 2] as number,
          Math.max(0.015, margin),
        )
      )
        continue;
      const { dx, dy, dz, nx, ny, nz } = tree;
      const gap = dx * nx + dy * ny + dz * nz;
      if (gap >= margin) continue;
      const depth = margin - gap;
      output[k] = (output[k] as number) + depth * nx;
      output[k + 1] = (output[k + 1] as number) + depth * ny;
      output[k + 2] = (output[k + 2] as number) + depth * nz;
    }
  }
  function sync(tree?: ISurfaceQuery, layers: readonly IClothFieldState[] = []): void {
    sample(positions, 3, output);
    for (const key of ["strain", "damage", "contact"] as const) {
      const source = cloth[key] ?? new Float32Array(base);
      sample(source, 1, attrs[key]);
    }
    if (tree) clearBody(tree);
    clearInnerLayers(layers, output, cloth.thickness ?? 0, refined, layerNormals);
    expand(rendered, 3);
    shell.positions = output;
    updateNormals();
  }
  function updateNormals(): void {
    const normal = attrs.normal;
    normal.fill(0);
    const renderedIndices = folds.indices;
    for (let k = 0; k < renderedIndices.length; k += 3) {
      const a = (renderedIndices[k] as number) * 3;
      const b = (renderedIndices[k + 1] as number) * 3;
      const c = (renderedIndices[k + 2] as number) * 3;
      const abx = (rendered[b] as number) - (rendered[a] as number);
      const aby = (rendered[b + 1] as number) - (rendered[a + 1] as number);
      const abz = (rendered[b + 2] as number) - (rendered[a + 2] as number);
      const acx = (rendered[c] as number) - (rendered[a] as number);
      const acy = (rendered[c + 1] as number) - (rendered[a + 1] as number);
      const acz = (rendered[c + 2] as number) - (rendered[a + 2] as number);
      // Area-weighted face normal: cross product length carries the triangle area.
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      normal[a] = (normal[a] as number) + nx;
      normal[a + 1] = (normal[a + 1] as number) + ny;
      normal[a + 2] = (normal[a + 2] as number) + nz;
      normal[b] = (normal[b] as number) + nx;
      normal[b + 1] = (normal[b + 1] as number) + ny;
      normal[b + 2] = (normal[b + 2] as number) + nz;
      normal[c] = (normal[c] as number) + nx;
      normal[c + 1] = (normal[c + 1] as number) + ny;
      normal[c + 2] = (normal[c + 2] as number) + nz;
    }
    for (let i = 0; i < normal.length; i += 3) {
      const length = Math.hypot(
        normal[i] as number,
        normal[i + 1] as number,
        normal[i + 2] as number,
      );
      if (length > 1e-12) {
        normal[i] = (normal[i] as number) / length;
        normal[i + 1] = (normal[i + 1] as number) / length;
        normal[i + 2] = (normal[i + 2] as number) / length;
      } else {
        normal[i] = 0;
        normal[i + 1] = 1;
        normal[i + 2] = 0;
      }
    }
  }
  const grain = pattern.grain ? sample(pattern.grain, 3) : null;
  const surface: IDisplaySurface = {
    attrs,
    uv,
    grain,
    indices: folds.indices,
    topology: refined,
    sync,
    collisionTree,
  };
  surfaces.set(cloth, { surface, positions: output });
  return surface;
}

// Check against the layer that will be drawn, including the extra curvature
// between its particles. A loose hem has a finite edge. Never project points
// that only cross its plane outside the garment.
function clearInnerLayers(
  layers: readonly IClothFieldState[],
  positions: Float32Array,
  thickness: number,
  indices: Uint32Array,
  near: Float32Array,
): void {
  for (const layer of layers) {
    const surface = surfaces.get(layer)?.surface;
    if (!surface || !layer.outward) continue;
    const tree = surface.collisionTree();
    // Two faceted surfaces need room for folds between samples.
    const margin = Math.max(0.002, (layer.thickness ?? 0) + thickness) + 0.0015;
    near.fill(0);
    for (let k = 0; k < positions.length; k += 3) {
      for (let pass = 0; pass < 3; pass += 1) {
        if (
          !tree.closest(
            positions[k] as number,
            positions[k + 1] as number,
            positions[k + 2] as number,
            0.04,
          )
        )
          break;
        const { nx, ny, nz, dx, dy, dz } = tree;
        const gap = nx * dx + ny * dy + nz * dz;
        const lateral = dx * dx + dy * dy + dz * dz - gap * gap;
        if (lateral > margin * margin || gap > margin + 0.006) break;
        near[k] = nx;
        near[k + 1] = ny;
        near[k + 2] = nz;
        if (gap > margin - 0.00001) break;
        const depth = margin - gap;
        positions[k] = (positions[k] as number) + nx * depth;
        positions[k + 1] = (positions[k + 1] as number) + ny * depth;
        positions[k + 2] = (positions[k + 2] as number) + nz * depth;
      }
    }
    clearCreases(tree, positions, indices, near);
  }
}

// A triangle can straddle a sharp fold even when all three points clear it.
// Only probe centroids where the nearby inner normals diverge significantly.
function clearCreases(
  tree: ISurfaceQuery,
  p: Float32Array,
  indices: Uint32Array,
  near: Float32Array,
): void {
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * (indices[i] as number);
    const b = 3 * (indices[i + 1] as number);
    const c = 3 * (indices[i + 2] as number);
    const x = (near[a] as number) + (near[b] as number) + (near[c] as number);
    const y = (near[a + 1] as number) + (near[b + 1] as number) + (near[c + 1] as number);
    const z = (near[a + 2] as number) + (near[b + 2] as number) + (near[c + 2] as number);
    const length2 = x * x + y * y + z * z;
    if (length2 < 0.5 || length2 > 8.5) continue;
    if (
      !tree.closest(
        ((p[a] as number) + (p[b] as number) + (p[c] as number)) / 3,
        ((p[a + 1] as number) + (p[b + 1] as number) + (p[c + 1] as number)) / 3,
        ((p[a + 2] as number) + (p[b + 2] as number) + (p[c + 2] as number)) / 3,
        0.004,
      )
    )
      continue;
    const { dx, dy, dz, nx, ny, nz } = tree;
    const gap = nx * dx + ny * dy + nz * dz;
    const along = x * nx + y * ny + z * nz;
    if (gap >= 0.0006 || along <= 0.5) continue;
    const amount = Math.min(0.0015, (0.0006 - gap) / along);
    for (const k of [a, b, c]) {
      p[k] = (p[k] as number) + amount * x;
      p[k + 1] = (p[k + 1] as number) + amount * y;
      p[k + 2] = (p[k + 2] as number) + amount * z;
    }
  }
}
