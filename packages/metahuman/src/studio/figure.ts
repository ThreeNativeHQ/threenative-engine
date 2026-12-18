import { BufferAttribute, BufferGeometry, type TypedArray } from "three";

/**
 * Lazily creates a UV-split geometry that keeps each vertex's welded source attributes.
 * @situation switch from welded character simulation geometry to UV baking topology
 * @requires npm i @threenative/metahuman
 * @example const figure = studioFigure(welded, baseIndex, splitUvs, splitIndices);
 */
export function studioFigure(
  welded: BufferGeometry,
  baseIndex: Uint32Array,
  uvs: Float32Array,
  indices: Uint32Array,
) {
  if (
    baseIndex.length * 2 !== uvs.length ||
    indices.length % 3 !== 0 ||
    indices.some((i) => i >= baseIndex.length) ||
    uvs.some((n) => !Number.isFinite(n))
  ) {
    throw new Error("Invalid UV-split figure topology");
  }
  const map = baseIndex.slice();
  const uv = new BufferAttribute(uvs.slice(), 2);
  const index = new BufferAttribute(indices.slice(), 1);
  let split: BufferGeometry | undefined;
  return {
    welded,
    get uvSplit() {
      split ??= new BufferGeometry().setAttribute("uv", uv).setIndex(index);
      const live = new Set(["uv"]);
      for (const [name, attr] of Object.entries(welded.attributes)) {
        if (name === "uv") continue;
        live.add(name);
        if (map.some((i) => i >= attr.count)) throw new Error("Invalid welded studio vertex index");
        const ArrayType = attr.array.constructor as new (length: number) => TypedArray;
        const previous = split.getAttribute(name);
        const expanded =
          previous instanceof BufferAttribute &&
          previous.itemSize === attr.itemSize &&
          previous.normalized === attr.normalized &&
          previous.array instanceof ArrayType
            ? previous
            : new BufferAttribute(
                new ArrayType(map.length * attr.itemSize),
                attr.itemSize,
                attr.normalized,
              );
        if (attr instanceof BufferAttribute) expanded.gpuType = attr.gpuType;
        for (const [target, source] of map.entries()) {
          for (let c = 0; c < attr.itemSize; c++)
            expanded.setComponent(target, c, attr.getComponent(source, c));
        }
        expanded.needsUpdate = true;
        if (expanded !== previous) split.setAttribute(name, expanded);
      }
      for (const name of Object.keys(split.attributes)) {
        if (!live.has(name)) split.deleteAttribute(name);
      }
      split.clearGroups();
      for (const group of welded.groups)
        split.addGroup(group.start, group.count, group.materialIndex);
      split.boundingBox = null;
      split.boundingSphere = null;
      return split;
    },
    dispose() {
      split?.dispose();
      split = undefined;
    },
  };
}
