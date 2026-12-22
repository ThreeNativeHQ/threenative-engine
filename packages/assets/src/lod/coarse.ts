// The coarse companion of a model with a `TN_discrete_lod` chain (PRD-860 Phase 3): every chained
// primitive draws one reduced level over its own compacted vertices. A chain's levels share
// the base level's vertex buffers, so the chain itself cannot arrive coarse first; this file can,
// and a streaming loader draws it while the full model downloads.

import { type Accessor, type Document, type Primitive, PropertyType } from "@gltf-transform/core";
import { cloneDocument, compactPrimitive, prune } from "@gltf-transform/functions";

import { type DiscreteLod, TN_DISCRETE_LOD } from "./extension.js";

const COARSE_MAX_NORMALIZED_ERROR = 0.006;
const COARSE_MAX_ADDED_FLIPPED_AREA = 0.0005;

function flippedAreaFraction(primitive: Primitive, indexAccessor: Accessor | null): number {
  const position = primitive.getAttribute("POSITION");
  const normal = primitive.getAttribute("NORMAL");
  if (position === null || normal === null) return 0;
  const indices = indexAccessor?.getArray();
  const count = indices?.length ?? position.getCount();
  const a: [number, number, number] = [0, 0, 0];
  const b: typeof a = [0, 0, 0];
  const c: typeof a = [0, 0, 0];
  const na: typeof a = [0, 0, 0];
  const nb: typeof a = [0, 0, 0];
  const nc: typeof a = [0, 0, 0];
  let area = 0;
  let flipped = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    const ia = indices?.[i] ?? i;
    const ib = indices?.[i + 1] ?? i + 1;
    const ic = indices?.[i + 2] ?? i + 2;
    position.getElement(ia, a);
    position.getElement(ib, b);
    position.getElement(ic, c);
    normal.getElement(ia, na);
    normal.getElement(ib, nb);
    normal.getElement(ic, nc);
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    const x = aby * acz - abz * acy;
    const y = abz * acx - abx * acz;
    const z = abx * acy - aby * acx;
    const faceArea = Math.hypot(x, y, z);
    const alignment =
      x * (na[0] + nb[0] + nc[0]) + y * (na[1] + nb[1] + nc[1]) + z * (na[2] + nb[2] + nc[2]);
    area += faceArea;
    if (alignment < 0) flipped += faceArea;
  }
  return area > 0 ? flipped / area : 0;
}

function coarseIndices(primitive: Primitive, chain: DiscreteLod): Accessor | undefined {
  const errors = chain.getErrors();
  const levels = chain.getIndices();
  const allowed =
    flippedAreaFraction(primitive, primitive.getIndices()) + COARSE_MAX_ADDED_FLIPPED_AREA;
  // The terminal level can fold thin curved details even when its reported simplification error is small.
  for (let level = levels.length - 1; level >= 0; level -= 1) {
    const indices = levels[level];
    if (
      indices !== undefined &&
      (errors[level] ?? Number.POSITIVE_INFINITY) <= COARSE_MAX_NORMALIZED_ERROR &&
      flippedAreaFraction(primitive, indices) <= allowed
    )
      return indices;
  }
  return undefined;
}

/**
 * The coarse copy, or undefined when no primitive carries a chain. Textures keep their order. A rig
 * gets none: a player binds clips, attachments and bone edits to the nodes that arrive first.
 */
export async function coarseDocument(document: Document): Promise<Document | undefined> {
  if (document.getRoot().listSkins().length > 0) return undefined;
  const coarse = cloneDocument(document);
  let chained = 0;
  for (const mesh of coarse.getRoot().listMeshes())
    for (const primitive of mesh.listPrimitives()) {
      const chain = primitive.getExtension<DiscreteLod>(TN_DISCRETE_LOD);
      if (chain === null) continue;
      const selected = coarseIndices(primitive, chain);
      primitive.setExtension(TN_DISCRETE_LOD, null);
      // Full-detail primitives can still arrive with only the resident texture mips.
      chained += 1;
      if (selected === undefined) continue;
      primitive.setIndices(selected);
      compactPrimitive(primitive);
    }
  if (chained === 0) return undefined;
  for (const extension of coarse.getRoot().listExtensionsUsed())
    if (extension.extensionName === TN_DISCRETE_LOD) extension.dispose();
  // Accessors only: the shared-image writer maps textures to their stored files by index.
  await coarse.transform(prune({ propertyTypes: [PropertyType.ACCESSOR] }));
  return coarse;
}
