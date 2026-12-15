import { BaseSequencer } from "vitest/node";

// PRD-987: `--shard` dealt files by a path hash, so the heavy specs (`gltf-valid` alone was
// 407.5 s, with `city`, `terrain-mcp` and the two template asset-compile recipes) all landed in
// shard 3/4: 13.3 min against 7.5. This sequencer keeps the default shard sizes and partition,
// but deals files into shards by known weight so every shard gets a comparable share. A weight
// missing here falls back to 1, so a new heavy spec only skews until its weight is listed.
const WEIGHTS: readonly (readonly [RegExp, number])[] = [
  [/packages\/procedural-environment\/__tests__\/gltf-valid\.spec\.ts$/u, 7],
  [/packages\/procedural-environment\/__tests__\/city\.spec\.ts$/u, 3],
  [/packages\/terrain\/__tests__\/terrain-mcp\.spec\.ts$/u, 3],
  [/packages\/create-threenative\/__tests__\/template-assets-compile-\d+\.spec\.ts$/u, 2],
];

type ShardInput = Parameters<BaseSequencer["shard"]>[0];

function weightOf(moduleId: string): number {
  for (const [pattern, weight] of WEIGHTS) if (pattern.test(moduleId)) return weight;
  return 1;
}

/** One `--shard` slice: the same sizes the default hash partition uses, dealt by weight. */
export function partitionByWeight<T extends { readonly moduleId: string }>(
  files: readonly T[],
  index: number,
  count: number,
): T[] {
  const base = Math.floor(files.length / count);
  const remainder = files.length % count;
  const sizes = Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
  const ordered = files
    .map((spec, order) => ({ spec, order, weight: weightOf(spec.moduleId) }))
    .sort((left, right) => right.weight - left.weight || left.order - right.order);
  const buckets = sizes.map(() => ({ weight: 0, specs: [] as T[] }));
  for (const entry of ordered) {
    let target = -1;
    for (let i = 0; i < count; i += 1) {
      const bucket = buckets[i];
      if (bucket === undefined || bucket.specs.length >= (sizes[i] ?? 0)) continue;
      const best = buckets[target];
      if (best === undefined || bucket.weight < best.weight) target = i;
    }
    const chosen = buckets[target];
    if (chosen === undefined) throw new Error("TN_SHARD_BUCKET_MISSING");
    chosen.specs.push(entry.spec);
    chosen.weight += entry.weight;
  }
  const slice = buckets[index - 1];
  if (slice === undefined) throw new Error("TN_SHARD_INDEX_OUT_OF_RANGE");
  return slice.specs;
}

export default class BalancedSequencer extends BaseSequencer {
  override async shard(files: ShardInput): Promise<ShardInput> {
    const shard = this.ctx.config.shard;
    if (shard === undefined) return files;
    return partitionByWeight(files, shard.index, shard.count);
  }
}
