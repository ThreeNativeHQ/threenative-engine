import { type Document, NodeIO, Primitive, type Root } from "@gltf-transform/core";
import { weldPrimitive } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import { deforming, skinnedMeshes } from "../lod/eligibility.js";
import { TN_DISCRETE_LOD } from "../lod/extension.js";
import { TN_VIRTUAL_GEOMETRY } from "../virtual/extension.js";

// TRIANGLES may rotate corners. Keep the first cook's exact order, including the provoking vertex.
export class OrderedIndexIO extends NodeIO {
  constructor() {
    super();
    this.registerDependencies({
      "meshopt.encoder": {
        ...MeshoptEncoder,
        encodeGltfBuffer(source: Uint8Array, count: number, size: number, mode: string) {
          return MeshoptEncoder.encodeGltfBuffer(
            source,
            count,
            size,
            mode === "TRIANGLES" ? "INDICES" : mode,
          );
        },
      },
    });
  }

  override async writeJSON(...args: Parameters<NodeIO["writeJSON"]>) {
    const result = await super.writeJSON(...args);
    for (const view of result.json.bufferViews ?? []) {
      const meshopt = view.extensions?.EXT_meshopt_compression as { mode: string } | undefined;
      if (meshopt?.mode === "TRIANGLES") meshopt.mode = "INDICES";
    }
    return result;
  }
}

export function weldStatic(document: Document, baseline: Root): boolean {
  const root = document.getRoot();
  if (
    root
      .listExtensionsUsed()
      .some(
        (ext) => ext.extensionName === TN_VIRTUAL_GEOMETRY || ext.extensionName === TN_DISCRETE_LOD,
      )
  )
    return false;
  const skinned = skinnedMeshes(document);
  const meshes = baseline.listMeshes();
  let changed = false;
  for (const [i, mesh] of root.listMeshes().entries()) {
    const decoded = meshes[i]?.listPrimitives();
    for (const [j, primitive] of mesh.listPrimitives().entries()) {
      const indices = primitive.getIndices();
      const order = decoded?.[j]?.getIndices()?.getArray();
      if (!indices || !order) continue;
      indices.setArray(order.slice());
      if (
        primitive.getMode() !== Primitive.Mode.TRIANGLES ||
        deforming(primitive, skinned.has(mesh)) ||
        !primitive.getAttribute("NORMAL") ||
        primitive.listExtensions().length ||
        indices.listParents().length !== 2
      )
        continue;
      const count = primitive.getAttribute("POSITION")?.getCount();
      weldPrimitive(primitive, { overwrite: true });
      if (primitive.getAttribute("POSITION")?.getCount() !== count) changed = true;
    }
  }
  return changed;
}

function sameCorners(left: Primitive, right: Primitive): boolean {
  const a = left.getIndices()?.getArray();
  const b = right.getIndices()?.getArray();
  if (
    left.getMode() !== right.getMode() ||
    a?.length !== b?.length ||
    left.listSemantics().length !== right.listSemantics().length
  )
    return false;
  return left.listSemantics().every((semantic) => {
    const x = left.getAttribute(semantic);
    const y = right.getAttribute(semantic);
    if (
      !x ||
      !y ||
      x.getType() !== y.getType() ||
      x.getComponentType() !== y.getComponentType() ||
      x.getNormalized() !== y.getNormalized()
    )
      return false;
    const data = x.getArray();
    const other = y.getArray();
    const width = x.getElementSize();
    if (!a || !b) return x.equals(y);
    return sameElements(a, b, data, other, width);
  });
}

function sameElements(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  data: ArrayLike<number>,
  other: ArrayLike<number>,
  width: number,
) {
  for (let i = 0; i < a.length; i++) {
    const from = (a[i] ?? -1) * width;
    const to = (b[i] ?? -1) * width;
    if (from < 0 || to < 0 || from >= data.length || to >= other.length) return false;
    for (let k = 0; k < width; k++) if (!Object.is(data[from + k], other[to + k])) return false;
  }
  return true;
}

export function sameGeometry(before: Root, after: Root): boolean {
  const primitives = (root: Root) => root.listMeshes().flatMap((mesh) => mesh.listPrimitives());
  const a = primitives(before);
  const b = primitives(after);
  return (
    a.length === b.length &&
    a.every((p, i) => {
      const q = b[i];
      return q !== undefined && sameCorners(p, q);
    })
  );
}
