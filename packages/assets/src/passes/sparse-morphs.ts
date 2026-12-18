import { Accessor, type Document, NodeIO, PropertyType, VertexLayout } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptEncoder } from "meshoptimizer";
import type { IAssetPass, IAssetPassOutput } from "../compile-types.js";
import { EXTTextureAstc, createGltfReader, readGltfDocument } from "../gltf-io.js";
import { TNDiscreteLod } from "../lod/extension.js";
import { TNVirtualGeometry } from "../virtual/extension.js";
import { withoutSpecDefaults } from "./glb-spec-defaults.js";

/**
 * Compacts skeletal model data before it is written: sparse `VEC3` morph targets and deduplicated
 * animation clocks (PRD-1017).
 *
 * A 51-ARKit MetaHuman head morph moves one eyelid while storing a delta for every vertex. glTF
 * 2.0 sparse accessors store only the nonzero vertices, so the compaction keeps the exact
 * values a reader reconstructs while dropping millions of zeroes. Tracks of one clip commonly
 * share their time samples as separate accessors; identical clocks collapse to one accessor.
 * Animation samples are never resampled and only byte-identical clocks are aliased.
 */

export interface ISparseMorphSummary {
  /** Morph target accessors marked sparse. */
  readonly sparseAccessors: number;
  /** Animation sampler input accessors replaced by an already-present identical clock. */
  readonly dedupedClocks: number;
  /** True when the document changed and needs rewriting. */
  readonly changed: boolean;
}

const FLOAT = Accessor.ComponentType.FLOAT;
const VEC3 = "VEC3";

function sparseIndexBytes(maxIndex: number): number {
  return maxIndex <= 255 ? 1 : maxIndex <= 65535 ? 2 : 4;
}

function markSparseTargets(document: Document): number {
  const seen = new Set<Accessor>();
  let marked = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      for (const target of primitive.listTargets()) {
        for (const semantic of target.listSemantics()) {
          const accessor = target.getAttribute(semantic);
          if (
            accessor === null ||
            seen.has(accessor) ||
            accessor.getSparse() ||
            accessor.getType() !== VEC3 ||
            accessor.getComponentType() !== FLOAT
          )
            continue;
          seen.add(accessor);
          const array = accessor.getArray();
          if (array === null) continue;
          const count = accessor.getCount();
          let active = 0;
          let maxIndex = 0;
          for (let i = 0; i < count; i += 1) {
            const at = i * 3;
            if (array[at] !== 0 || array[at + 1] !== 0 || array[at + 2] !== 0) {
              active += 1;
              maxIndex = i;
            }
          }
          if (active === 0) continue;
          const denseBytes = count * 12;
          const sparseBytes = active * (12 + sparseIndexBytes(maxIndex));
          if (sparseBytes >= denseBytes) continue;
          accessor.setSparse(true);
          marked += 1;
        }
      }
    }
  }
  return marked;
}

function sameClock(left: Accessor, right: Accessor): boolean {
  if (
    left.getCount() !== right.getCount() ||
    left.getComponentType() !== right.getComponentType() ||
    left.getType() !== right.getType() ||
    left.getNormalized() !== right.getNormalized()
  )
    return false;
  const a = left.getArray();
  const b = right.getArray();
  if (a === null || b === null || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function dedupeClocks(document: Document): number {
  const clocks = new Map<string, Accessor>();
  const duplicates = new Set<Accessor>();
  let deduped = 0;
  for (const animation of document.getRoot().listAnimations()) {
    for (const sampler of animation.listSamplers()) {
      const input = sampler.getInput();
      if (input === null) continue;
      const min = input.getMin([])[0];
      const max = input.getMax([])[0];
      const key = `${String(input.getCount())}/${String(min)}/${String(max)}/${String(input.getComponentType())}`;
      const earlier = clocks.get(key);
      if (earlier === undefined) {
        clocks.set(key, input);
        continue;
      }
      if (earlier === input || !sameClock(input, earlier)) continue;
      sampler.setInput(earlier);
      duplicates.add(input);
      deduped += 1;
    }
  }
  for (const duplicate of duplicates) {
    const stillUsed = duplicate
      .listParents()
      .some(
        (parent) =>
          parent.propertyType !== PropertyType.ROOT && parent.propertyType !== PropertyType.BUFFER,
      );
    if (!stillUsed) duplicate.dispose();
  }
  return deduped;
}

/**
 * Marks sparse `VEC3` morph target accessors and aliases identical animation clocks.
 * @situation compact morph targets and shared animation clocks on a model document before cooking
 * @constraint only accessors whose sparse encoding is smaller are marked, and only byte-identical clocks are aliased
 * @example const summary = compactSparseMorphs(document);
 */
export function compactSparseMorphs(document: Document): ISparseMorphSummary {
  const sparseAccessors = markSparseTargets(document);
  const dedupedClocks = dedupeClocks(document);
  return {
    sparseAccessors,
    dedupedClocks,
    changed: sparseAccessors > 0 || dedupedClocks > 0,
  };
}

async function readModel(input: Buffer, logicalPath: string): Promise<Document> {
  try {
    return await readGltfDocument(await createGltfReader(input), input);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `TN_ASSETS_MODEL_UNREADABLE: could not parse '${logicalPath}' for the sparse-morphs pass: ${detail}. External buffer or image URIs are not supported; use a self-contained .glb.`,
    );
  }
}

async function writeModel(document: Document, logicalPath: string): Promise<Buffer> {
  await MeshoptEncoder.ready;
  const io = new NodeIO()
    .registerDependencies({ "meshopt.encoder": MeshoptEncoder })
    .setVertexLayout(VertexLayout.SEPARATE)
    .registerExtensions([...ALL_EXTENSIONS, EXTTextureAstc, TNVirtualGeometry, TNDiscreteLod]);
  try {
    return withoutSpecDefaults(Buffer.from(await io.writeBinary(document)));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`TN_ASSETS_MODEL_WRITE_FAILED: could not write '${logicalPath}': ${detail}`);
  }
}

/**
 * Model pass that compacts sparse `VEC3` morph targets and deduplicates identical animation
 * clocks, leaving a file with neither unchanged.
 * @situation shrink a skinned model's morph targets and repeated animation clocks in the asset cook
 * @constraint a model with nothing to compact returns its original bytes untouched; an unreadable model throws TN_ASSETS_MODEL_UNREADABLE
 * @example const pass = sparseMorphsPass();
 */
export function sparseMorphsPass(): IAssetPass {
  return {
    name: "sparse-morphs",
    appliesTo: ["model"],
    apply: async (input: Buffer, logicalPath: string): Promise<Buffer | IAssetPassOutput> => {
      const head = input.subarray(0, 4).toString("ascii");
      if (head !== "glTF") return input;
      const document = await readModel(input, logicalPath);
      const summary = compactSparseMorphs(document);
      if (!summary.changed) return input;
      return await writeModel(document, logicalPath);
    },
  };
}
