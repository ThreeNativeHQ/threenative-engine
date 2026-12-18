/**
 * Recompute the 4-LOD body normals (54,412 + 13,575 + 4,597 + 1,239 = 73,823 vertices) stored by
 * Creator `.face` state records. Lower LODs transfer from LOD 0 and normals come from the
 * polygon topology, never from the current sculpt.
 */
import { MetaHumanAssetError } from "../../errors.js";
import { type IDnaLodTransfer, polygonNormals, transferLod } from "../geometry.js";
import { BODY_VERTEX_COUNT, STATE_LOD_COUNTS } from "./binary.js";

export interface INormalLodSource {
  readonly counts: readonly [number, number, number, number];
  readonly faces: readonly [Int32Array, Int32Array, Int32Array, Int32Array];
  readonly transfers: readonly [null, IDnaLodTransfer, IDnaLodTransfer, IDnaLodTransfer];
}

/** Compute all four LOD normal layers from welded LOD 0 positions in centimetres. */
export function bodyNormals(
  positionsCm: Float32Array,
  source: INormalLodSource,
): { readonly normals: Float32Array; readonly lods: readonly number[] } {
  if (
    source.counts.length !== STATE_LOD_COUNTS.length ||
    source.counts.some((count, index) => count !== STATE_LOD_COUNTS[index])
  ) {
    throw new MetaHumanAssetError(
      "TN_MH_STATE_DIMENSION",
      "Creator body normals require the pinned 4-LOD counts.",
    );
  }
  if (positionsCm.length !== 3 * BODY_VERTEX_COUNT) {
    throw new MetaHumanAssetError(
      "TN_MH_STATE_DIMENSION",
      `Creator body normals expect ${BODY_VERTEX_COUNT} welded points.`,
    );
  }
  const total = STATE_LOD_COUNTS.reduce((sum, count) => sum + count, 0);
  const normals = new Float32Array(total * 3);
  let offset = 0;
  for (let lod = 0; lod < STATE_LOD_COUNTS.length; lod += 1) {
    const positions =
      lod === 0 ? positionsCm : transferLod(source.transfers[lod] as IDnaLodTransfer, positionsCm);
    if (positions.length !== 3 * (STATE_LOD_COUNTS[lod] as 54412 | 13575 | 4597 | 1239)) {
      throw new MetaHumanAssetError(
        "TN_MH_STATE_DIMENSION",
        `Creator body LOD ${lod} positions have the wrong count.`,
      );
    }
    const layer = polygonNormals(positions, source.faces[lod] as Int32Array<ArrayBufferLike>);
    normals.set(layer, offset);
    offset += layer.length;
  }
  return { normals, lods: [...STATE_LOD_COUNTS] };
}
