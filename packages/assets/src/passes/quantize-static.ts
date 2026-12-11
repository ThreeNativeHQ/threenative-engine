import type { Document } from "@gltf-transform/core";
import { PropertyType } from "@gltf-transform/core";
import { dedup, prune } from "@gltf-transform/functions";
import { deformingMesh, skinnedMeshes } from "../lod/eligibility.js";
import { TN_VIRTUAL_GEOMETRY } from "../virtual/extension.js";

/** Keeps rig vertices, sidecar indices and baked cluster bounds in their authored space. */
export async function quantizeStaticGeometry(
  document: Document,
  quantize: () => Promise<void>,
): Promise<void> {
  const root = document.getRoot();
  const skinned = skinnedMeshes(document);
  const meshes = root.listMeshes();
  const held = new Set(
    meshes.filter(
      (mesh) =>
        deformingMesh(mesh, skinned) ||
        mesh.listPrimitives().some((primitive) => primitive.getExtension(TN_VIRTUAL_GEOMETRY)),
    ),
  );
  const staticMeshes = meshes.filter((mesh) => !held.has(mesh));
  const heldIndices = new Set(
    [...held].flatMap((mesh) => mesh.listPrimitives().map((primitive) => primitive.getIndices())),
  );
  for (const mesh of staticMeshes) {
    for (const primitive of mesh.listPrimitives()) {
      const indices = primitive.getIndices();
      // The transform can narrow an index accessor in place, including a shared accessor.
      if (indices !== null && heldIndices.has(indices)) primitive.setIndices(indices.clone());
    }
  }

  // quantize walks root meshes even when detached from their nodes, and rejects meshes with no
  // primitives. Limit its enumeration so it cannot compact or compensate the held geometry.
  const listMeshes = root.listMeshes;
  root.listMeshes = () => staticMeshes;
  try {
    await quantize();
  } finally {
    root.listMeshes = listMeshes;
  }

  // Run quantize's deferred cleanup with every reference visible again.
  await document.transform(
    prune({
      propertyTypes: [PropertyType.ACCESSOR, PropertyType.SKIN, PropertyType.MATERIAL],
      keepAttributes: true,
      keepIndices: true,
      keepLeaves: true,
      keepSolidTextures: true,
    }),
    dedup({
      propertyTypes: [PropertyType.ACCESSOR, PropertyType.MATERIAL, PropertyType.SKIN],
      keepUniqueNames: true,
    }),
  );
}
