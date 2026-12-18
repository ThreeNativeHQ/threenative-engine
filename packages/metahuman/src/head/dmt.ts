import { Quaternion, Vector3 } from "three";
import { HEAD, type IFaceArchive, JOINTS } from "./archive.js";
import type { HeadPatchEdit, IHeadPatchTransform } from "./identity.js";
import { headIndex, headValue } from "./indexed.js";
import { blendPatch } from "./operations.js";
import { addRotation, principalQuaternion } from "./rotation-moment.js";
import { ridgeCholesky } from "./sculpt.js";

export interface IHeadMarker {
  readonly vertex: number;
  /** Index of the symmetric marker, or this index for a midline marker. */
  readonly mirror: number;
}
export interface IHeadGesture {
  readonly marker: number;
  readonly delta: readonly [number, number, number];
  readonly symmetric?: boolean;
}
export interface IHeadMarkerOptions {
  readonly pins?: readonly number[];
  readonly regularization?: number;
  readonly threshold?: number;
}
export type HeadEdit =
  | {
      readonly kind: "sculpt";
      readonly markers: readonly IHeadMarker[];
      readonly gestures: readonly IHeadGesture[];
      readonly options?: IHeadMarkerOptions;
    }
  | {
      readonly kind: "blend";
      readonly patch: string;
      readonly target: IHeadPatchTransform;
      readonly amount: number;
    };

type PatchState = Record<string, IHeadPatchTransform>;

/**
 * Create a ridge-Cholesky landmark sculpt tool with ordered edit replay.
 * @requires npm i @threenative/metahuman
 * @situation drag paired head landmarks or blend sculpted identities in gesture order
 * @example const edits = createHeadDmt(archive).sculpt({}, markers, gestures);
 */
export function createHeadDmt(data: IFaceArchive) {
  const regions = data.patches.map((patch) => {
    const rows = new Map<number, number>();
    for (const [i, id] of patch.ids.entries())
      if (id >= JOINTS && id < JOINTS + HEAD) rows.set(id - JOINTS, i);
    return { patch, rows, cache: new Map<string, ReturnType<typeof ridgeCholesky>>() };
  });
  const strongest = new Float32Array(HEAD);
  for (const { patch, rows } of regions)
    for (const [id, row] of rows)
      strongest[id] = Math.max(headIndex(strongest, id), headIndex(patch.weights, row));
  function initial(state: Readonly<Record<string, HeadPatchEdit>>): PatchState {
    return Object.fromEntries(
      data.patches.map((p) => {
        const edit = state[p.id];
        const value: IHeadPatchTransform =
          edit && "length" in edit ? { weights: edit } : (edit ?? {});
        if (
          (value.weights &&
            (value.weights.length !== p.modes ||
              !Array.from(value.weights).every(Number.isFinite))) ||
          (value.scale !== undefined && (!Number.isFinite(value.scale) || value.scale <= 0)) ||
          (value.rotation &&
            (!value.rotation.every(Number.isFinite) || Math.hypot(...value.rotation) < 1e-8)) ||
          (value.translation && !value.translation.every(Number.isFinite))
        )
          throw new Error("Invalid FACE sculpt state");
        return [
          p.id,
          { ...value, weights: Float32Array.from(value.weights ?? new Float32Array(p.modes)) },
        ];
      }),
    );
  }

  function apply(
    state: PatchState,
    markers: readonly IHeadMarker[],
    gestures: readonly IHeadGesture[],
    options: IHeadMarkerOptions = {},
  ): void {
    if (
      !markers.length ||
      markers.length > 512 ||
      gestures.length > 2048 ||
      markers.some(
        ({ vertex, mirror }, i) =>
          !Number.isInteger(vertex) ||
          vertex < 0 ||
          vertex >= HEAD ||
          markers[mirror]?.mirror !== i,
      ) ||
      new Set(markers.map((m) => m.vertex)).size !== markers.length
    )
      throw new Error("Invalid FACE markers");
    const regularization = Math.max(0.00001, Math.min(1, options.regularization ?? 0.03));
    const limit = Math.max(0.1, Math.min(10, options.threshold ?? 3));
    if (!Number.isFinite(regularization + limit)) throw new Error("Invalid FACE sculpt options");
    for (const { marker, delta, symmetric } of gestures) {
      const mark = headIndex(markers, marker);
      if (!mark || delta.length !== 3 || !delta.every(Number.isFinite))
        throw new Error("Invalid FACE gesture");
      const pins = new Set(options.pins);
      if (symmetric)
        for (const m of markers)
          if (pins.has(m.vertex)) pins.add(headIndex(markers, m.mirror).vertex);
      const edits = new Map([[mark.vertex, delta]]);
      if (symmetric && mark.mirror !== marker)
        edits.set(headIndex(markers, mark.mirror).vertex, [-delta[0], delta[1], delta[2]]);
      const targets = new Map<number, Vector3>();
      for (const [vertex, offset] of edits) {
        if (pins.has(vertex)) continue;
        const moment = new Float64Array(16);
        let scale = 0;
        for (const { patch, rows } of regions) {
          const row = rows.get(vertex);
          if (row === undefined) continue;
          const transform = headValue(state[patch.id]);
          const weight = headIndex(patch.weights, row);
          addRotation(
            moment,
            new Quaternion().fromArray(transform.rotation ?? [0, 0, 0, 1]).normalize(),
            weight,
          );
          scale += weight * (transform.scale ?? 1);
        }
        const local = new Vector3(...offset).applyQuaternion(
          principalQuaternion(moment).conjugate(),
        );
        if (symmetric && mark.mirror === marker) local.x = 0;
        if (scale > 1e-8) targets.set(vertex, local.multiplyScalar(0.1 / scale));
      }

      for (const { patch, rows, cache } of regions) {
        const ids = markers
          .map((m) => m.vertex)
          .filter((id) => {
            const row = rows.get(id);
            return row !== undefined && headIndex(patch.weights, row) === headIndex(strongest, id);
          });
        if (!ids.some((id) => targets.has(id))) continue;
        const cols = patch.modes;
        const count = ids.length * 3;
        const key = `${regularization}:${ids.map((id) => (pins.has(id) ? -id - 1 : id)).join(",")}`;
        const a = new Float64Array(count * cols);
        const weights = new Float64Array(count);
        const target = new Float64Array(count);
        for (const [i, id] of ids.entries()) {
          const row = headValue(rows.get(id));
          const offset = targets.get(id);
          if (offset) offset.toArray(target, i * 3);
          for (let axis = 0; axis < 3; axis++) {
            const r = i * 3 + axis;
            weights[r] = pins.has(id) ? 2e4 : 1;
            for (let j = 0; j < cols; j++)
              a[r * cols + j] =
                headIndex(patch.pca, 3 * (j * patch.ids.length + row) + axis) *
                headIndex(patch.quant, j);
          }
        }
        let solve = cache.get(key);
        if (!solve) {
          solve = ridgeCholesky(a, count, cols, weights, regularization);
          const oldest = cache.keys().next().value;
          if (cache.size >= 8 && oldest !== undefined) cache.delete(oldest);
          cache.set(key, solve);
        }
        const coeff = new Float64Array(cols);
        solve(target, coeff);
        for (let i = 0; i < count; i++) {
          const id = headIndex(ids, Math.floor(i / 3));
          if (targets.has(id) || pins.has(id)) continue;
          let residual = 0;
          for (let j = 0; j < cols; j++)
            residual += headIndex(a, i * cols + j) * headIndex(coeff, j);
          target[i] = -residual;
        }
        solve(target, coeff);
        const transform = headValue(state[patch.id]);
        state[patch.id] = {
          ...transform,
          weights: Float32Array.from(headValue(transform.weights), (v, i) => {
            const extent = Math.max(limit, Math.abs(v));
            return Math.max(-extent, Math.min(extent, v + headIndex(coeff, i)));
          }),
        };
      }
    }
  }
  return {
    sculpt(
      state: Readonly<Record<string, HeadPatchEdit>>,
      markers: readonly IHeadMarker[],
      gestures: readonly IHeadGesture[],
      options?: IHeadMarkerOptions,
    ): PatchState {
      const result = initial(state);
      apply(result, markers, gestures, options);
      return result;
    },
    pack(state: Readonly<Record<string, HeadPatchEdit>>): Float32Array {
      const result = initial(state);
      const packed = new Float32Array(1374);
      let offset = 0;
      for (const { id, modes } of data.patches) {
        const local = headValue(result[id]);
        packed.set(
          [
            local.scale ?? 1,
            ...(local.translation ?? [0, 0, 0]),
            ...(local.rotation ?? [0, 0, 0, 1]),
          ],
          offset,
        );
        packed.set(headValue(local.weights), offset + 8);
        offset += modes + 8;
      }
      if (offset !== packed.length || data.patches.length !== 22)
        throw new Error("Invalid FACE DMT layout");
      return packed;
    },
    solve(
      pairs: Int32Array,
      parameters: Float32Array,
      operations: Float32Array,
      options?: IHeadMarkerOptions,
    ): Float32Array {
      if (
        !pairs.length ||
        pairs.length % 2 ||
        pairs.length > 1024 ||
        operations.length % 5 ||
        operations.length > 5 * 2048 ||
        parameters.length !== 1374 ||
        !parameters.every(Number.isFinite) ||
        !operations.every(Number.isFinite) ||
        data.patches.length !== 22
      ) {
        throw new Error("Invalid FACE DMT command");
      }
      let offset = 0;
      const entries = data.patches.map(({ id, modes }): [string, IHeadPatchTransform] => {
        const edit: IHeadPatchTransform = {
          scale: headIndex(parameters, offset),
          translation: [
            headIndex(parameters, offset + 1),
            headIndex(parameters, offset + 2),
            headIndex(parameters, offset + 3),
          ],
          rotation: new Quaternion().fromArray(parameters, offset + 4).toArray(),
          weights: parameters.subarray(offset + 8, offset + 8 + modes),
        };
        offset += modes + 8;
        return [id, edit];
      });
      if (offset !== parameters.length) throw new Error("Invalid FACE DMT layout");
      const state = initial(Object.fromEntries(entries));
      const markers = Array.from({ length: pairs.length / 2 }, (_, i) => ({
        vertex: headIndex(pairs, 2 * i),
        mirror: headIndex(pairs, 2 * i + 1),
      }));
      const gestures = Array.from(
        { length: operations.length / 5 },
        (_, i): IHeadGesture => ({
          marker: headIndex(operations, 5 * i),
          delta: [
            headIndex(operations, 5 * i + 1),
            headIndex(operations, 5 * i + 2),
            headIndex(operations, 5 * i + 3),
          ],
          symmetric: headIndex(operations, 5 * i + 4) !== 0,
        }),
      );
      apply(state, markers, gestures, options);
      const out = parameters.slice();
      offset = 0;
      for (const { id, modes } of data.patches) {
        out.set(headValue(headValue(state[id]).weights), offset + 8);
        offset += modes + 8;
      }
      return out;
    },
    replay(
      state: Readonly<Record<string, HeadPatchEdit>>,
      history: readonly HeadEdit[],
    ): PatchState {
      if (history.length > 512) throw new Error("Too many FACE edits");
      const result = initial(state);
      for (const edit of history) {
        if (edit.kind === "sculpt") apply(result, edit.markers, edit.gestures, edit.options);
        else {
          const base = result[edit.patch];
          if (!Object.hasOwn(result, edit.patch) || !base) throw new Error("Unknown FACE patch");
          result[edit.patch] = blendPatch(
            base,
            { ...edit.target, weights: edit.target.weights ?? base.weights },
            edit.amount,
          );
        }
      }
      return result;
    },
  };
}
