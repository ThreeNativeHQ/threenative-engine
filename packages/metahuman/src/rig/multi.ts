import { BufferAttribute } from "three";
import type { WeightInfluence } from "./reduce.js";

/**
 * Multi-weight skin layout for a unified body + facial rig exported as `JOINTS_0..N` /
 * `WEIGHTS_0..N`.
 *
 * Ported from Humanoit's `src/rig/multi.js` (MIT, see THIRD_PARTY_NOTICES.md). Each facial joint
 * sits below exactly one shared body bone; that ancestor's body weight is the budget for the
 * entire face branch, so body deformation survives the neck seam even on deep bends while the
 * facial joints keep their full extra weight sets.
 */

/** Minimal geometry surface the layout writes its attribute sets onto. */
export interface IMultiWeightGeometry {
  setAttribute(name: string, attribute: BufferAttribute): unknown;
}

/** First-four-influence source the body rows are read from, matching `mesh.skin`. */
export interface IMultiWeightSkinSource {
  readonly offsets: ArrayLike<number>;
  readonly weights: ArrayLike<number>;
  readonly jointIds: ArrayLike<number>;
}

/** Everything needed to lay out body and facial rows for one rig. */
export interface IMultiWeightLayoutInput {
  /** Parent bone index per bone; `-1` marks a root. Facial bones must appear after their parent. */
  readonly parents: ArrayLike<number>;
  /** Number of shared body bones at the front of the bone list. */
  readonly bodyBoneCount: number;
  readonly skin: IMultiWeightSkinSource;
  /** Full influence row per anchor vertex. */
  readonly full: readonly (readonly WeightInfluence[] | undefined)[];
  /** Number of anchor vertices; one row is cached per anchor. */
  readonly anchorVertexCount: number;
  /** Anchor vertices at or above this index are pure head vertices. */
  readonly headVertexCount: number;
}

/** A built multi-weight layout: cached rows plus attribute-set writer. */
export interface IMultiWeightLayout {
  body(vertex: number): readonly WeightInfluence[];
  face(vertex: number): readonly WeightInfluence[];
  apply(
    geometry: IMultiWeightGeometry,
    ids: ArrayLike<number>,
    baseIndex?: ArrayLike<number>,
  ): void;
  readonly maximum: number;
  readonly sets: number;
}

/**
 * Builds the multi-weight layout for one body + face rig.
 * @situation export a character rig with more than four skin influences per vertex
 * @constraint every facial branch must stay within its body ancestor's weight budget; an empty or non-finite vertex row throws
 * @example const layout = multiWeightLayout({ parents, bodyBoneCount, skin, full, anchorVertexCount, headVertexCount });
 */
export function multiWeightLayout(input: IMultiWeightLayoutInput): IMultiWeightLayout {
  const { parents, bodyBoneCount, skin, full, anchorVertexCount, headVertexCount } = input;
  if (bodyBoneCount < 1 || bodyBoneCount > parents.length)
    throw new Error(`Invalid body bone count ${bodyBoneCount} for ${parents.length} bones.`);
  if (skin.offsets.length < anchorVertexCount + 1)
    throw new Error(
      `Skin offsets cover ${skin.offsets.length - 1} vertices, need ${anchorVertexCount}.`,
    );
  const family = new Uint16Array(parents.length);
  for (let i = 0; i < parents.length; i += 1) {
    if (i < bodyBoneCount) {
      family[i] = i;
      continue;
    }
    const parent = parents[i] as number;
    if (!Number.isInteger(parent) || parent < 0 || parent >= i)
      throw new Error(`Facial bone ${i} has an invalid parent ${String(parent)}.`);
    const root = family[parent] as number;
    if (root >= bodyBoneCount) throw new Error(`Facial bone ${i} has no shared body ancestor.`);
    family[i] = root;
  }
  const rows = new Array<readonly WeightInfluence[] | undefined>(anchorVertexCount);
  const faceRows = new Array<readonly WeightInfluence[] | undefined>(anchorVertexCount);
  const budget = new Float64Array(bodyBoneCount);
  const used = new Float64Array(bodyBoneCount);
  let maximum = 0;
  let sets = 1;
  function store(list: [number, number][]): readonly WeightInfluence[] {
    const sum = list.reduce((total, entry) => total + entry[1], 0);
    if (!Number.isFinite(sum) || sum <= 0) throw new Error("Invalid multi-weight vertex.");
    for (const entry of list) {
      if (
        !Number.isInteger(entry[0]) ||
        entry[0] < 0 ||
        entry[0] >= parents.length ||
        !Number.isFinite(entry[1]) ||
        entry[1] < 0
      )
        throw new Error("Invalid multi-weight vertex.");
      entry[1] /= sum;
    }
    maximum = Math.max(maximum, list.length);
    return list.sort((left, right) => right[1] - left[1] || left[0] - right[0]);
  }
  function body(vertex: number): readonly WeightInfluence[] {
    const cached = rows[vertex];
    if (cached !== undefined) return cached;
    if (vertex < 0 || vertex >= anchorVertexCount)
      throw new Error(`Body vertex ${vertex} is outside the anchor mesh.`);
    const list: [number, number][] = [];
    const start = skin.offsets[vertex] as number;
    const end = skin.offsets[vertex + 1] as number;
    for (let j = start; j < end; j += 1) {
      const weight = skin.weights[j] as number;
      if (weight > 0) list.push([skin.jointIds[j] as number, weight]);
    }
    const stored = store(list);
    rows[vertex] = stored;
    return stored;
  }
  function face(vertex: number): readonly WeightInfluence[] {
    const cached = faceRows[vertex];
    if (cached !== undefined) return cached;
    if (vertex < 0 || vertex >= anchorVertexCount)
      throw new Error(`Face vertex ${vertex} is outside the anchor mesh.`);
    const all = full[vertex];
    if (all === undefined) throw new Error("Invalid multi-weight vertex.");
    if (vertex >= headVertexCount) {
      const stored = store(all.map(([bone, weight]) => [bone, weight]));
      faceRows[vertex] = stored;
      return stored;
    }
    const source = body(vertex);
    const list: [number, number][] = [];
    used.fill(0);
    budget.fill(0);
    for (const [bone, weight] of source) if (bone < bodyBoneCount) budget[bone] = weight;
    for (const [bone, weight] of all) {
      if (bone >= bodyBoneCount)
        used[family[bone] as number] = (used[family[bone] as number] as number) + weight;
    }
    for (const [bone, weight] of all) {
      if (bone < bodyBoneCount) continue;
      const root = family[bone] as number;
      const available = budget[root] as number;
      if (available > 0)
        list.push([bone, weight * Math.min(1, available / (used[root] as number))]);
    }
    for (const [bone, weight] of source) {
      const spent = bone < bodyBoneCount ? (used[bone] as number) : 0;
      if (weight - spent > 1e-8) list.push([bone, weight - spent]);
    }
    const stored = store(list);
    faceRows[vertex] = stored;
    return stored;
  }
  function apply(
    geometry: IMultiWeightGeometry,
    ids: ArrayLike<number>,
    baseIndex?: ArrayLike<number>,
  ): void {
    const count = ids.length;
    const selected = new Array<readonly WeightInfluence[]>(count);
    let setCount = 1;
    for (let i = 0; i < count; i += 1) {
      const id = ids[i] as number;
      let row: readonly WeightInfluence[];
      if (id < 0) {
        const base = baseIndex?.[i];
        if (base === undefined) throw new Error("Body row mapping requires baseIndex.");
        row = body(base);
      } else row = face(id);
      selected[i] = row;
      setCount = Math.max(setCount, Math.ceil(row.length / 4));
    }
    sets = Math.max(sets, setCount);
    for (let set = 0; set < setCount; set += 1) {
      const indices = new Uint16Array(4 * count);
      const values = new Float32Array(4 * count);
      for (let i = 0; i < count; i += 1) {
        const row = selected[i] as readonly WeightInfluence[];
        for (let j = 0; j < 4 && j + 4 * set < row.length; j += 1) {
          const item = row[j + 4 * set];
          if (item === undefined) continue;
          indices[4 * i + j] = item[0];
          values[4 * i + j] = item[1];
        }
      }
      geometry.setAttribute(
        set === 0 ? "skinIndex" : `joints_${set}`,
        new BufferAttribute(indices, 4),
      );
      geometry.setAttribute(
        set === 0 ? "skinWeight" : `weights_${set}`,
        new BufferAttribute(values, 4),
      );
    }
  }
  return {
    apply,
    body,
    face,
    get maximum() {
      return maximum;
    },
    get sets() {
      return sets;
    },
  };
}
