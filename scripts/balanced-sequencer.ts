import { BaseSequencer } from "vitest/node";

// PRD-987: `--shard` dealt files by a path hash, so the heavy specs (`gltf-valid` alone was
// 407.5 s, with `city`, `terrain-mcp` and the two template asset-compile recipes) all landed in
// shard 3/4: 13.3 min against 7.5. This sequencer keeps the default shard sizes and partition,
// but deals files into shards by known weight so every shard gets a comparable share. A weight
// missing here falls back to 1, so a new heavy spec only skews until its weight is listed.
//
// The measured table below comes from the per-file durations printed by a full board run
// (49635518676): weight ≈ observed seconds / 2.5, the cost of an ordinary spec. File discovery
// order varies between Vitest processes, so every tie is broken by module id — otherwise two
// shards can both claim the same file and another file never runs at all.
const MEASURED_WEIGHTS: readonly (readonly [string, number])[] = [
  ["packages/terrain/__tests__/terrain-mcp.spec.ts", 232],
  ["packages/procedural-environment/__tests__/gltf-valid.spec.ts", 133],
  ["packages/assets/__tests__/compile.spec.ts", 130],
  ["examples/strata-terrain-preview/__tests__/bake-golden.spec.ts", 119],
  ["packages/create-threenative/__tests__/scaffold.spec.ts", 115],
  ["packages/terrain/__tests__/kit-bake.spec.ts", 113],
  ["packages/assets/__tests__/audio-pass.spec.ts", 76],
  ["packages/create-threenative/__tests__/template-assets-compile-2.spec.ts", 65],
  ["packages/create-threenative/__tests__/build.spec.ts", 62],
  ["packages/create-threenative/__tests__/template-assets-compile-1.spec.ts", 56],
  ["packages/playtest/__tests__/e2e-runner.spec.ts", 51],
  ["packages/procedural-environment/__tests__/city.spec.ts", 50],
  ["scripts/__tests__/unreal-look-gi-cache.spec.ts", 49],
  ["packages/create-threenative/__tests__/terrain-kit.spec.ts", 48],
  ["packages/create-threenative/__tests__/template-runtime-cost.spec.ts", 47],
  ["packages/assets/__tests__/model-texture-pass.spec.ts", 46],
  ["examples/strata-terrain-preview/__tests__/cooked-world.spec.ts", 46],
  ["packages/create-threenative/__tests__/publication.spec.ts", 39],
  ["packages/runtime-native/__tests__/scriptw-desktop.spec.ts", 39],
  ["packages/assets/__tests__/watch.spec.ts", 38],
  ["packages/procedural-environment/__tests__/bake.spec.ts", 37],
  ["scripts/__tests__/budgets.spec.ts", 37],
  ["packages/procedural-environment/__tests__/narva.spec.ts", 37],
  ["packages/assets/__tests__/cook-cache.spec.ts", 37],
  ["packages/assets/__tests__/texture-pass.spec.ts", 35],
  ["packages/create-threenative/__tests__/native-ktx2.spec.ts", 34],
  ["packages/create-threenative/__tests__/rts-sim.spec.ts", 33],
  ["packages/assets/__tests__/shared-images.spec.ts", 32],
  ["scripts/__tests__/check-core-boundary.spec.ts", 32],
  ["packages/assets/__tests__/lightmap-large-unwrap.spec.ts", 31],
  ["scripts/__tests__/seed-cf-procedural-catalog.spec.ts", 31],
  ["packages/create-threenative/__tests__/shared-assets.spec.ts", 30],
  ["packages/create-threenative/__tests__/asset-library-browser.spec.ts", 27],
  ["scripts/__tests__/release.spec.ts", 26],
  ["packages/create-threenative/__tests__/quality-rules.spec.ts", 26],
  ["packages/assets/__tests__/ktx2-tiled-encode.spec.ts", 25],
  ["packages/create-threenative/__tests__/scaffold-manifest-imports.spec.ts", 25],
  ["packages/procedural-environment/__tests__/narva-sandbags.spec.ts", 24],
  ["scripts/__tests__/capability-manifest.spec.ts", 24],
  ["packages/core/__tests__/texture-streaming.spec.ts", 23],
  ["packages/procedural-environment/__tests__/village.spec.ts", 22],
  ["scripts/__tests__/verify-golden-path.spec.ts", 22],
  ["scripts/__tests__/guide-snippets.spec.ts", 21],
  ["scripts/__tests__/ci-queue-reuse.spec.ts", 20],
  ["packages/core/__tests__/packaging.spec.ts", 20],
  ["packages/procedural-environment/__tests__/texture-health.spec.ts", 19],
  ["packages/assets/__tests__/bake-receipt.spec.ts", 19],
  ["packages/create-threenative/__tests__/scaffold-mcp.spec.ts", 18],
  ["scripts/__tests__/ci-native-qualification.spec.ts", 18],
  ["packages/core/__tests__/world-terrain-tiles.spec.ts", 18],
  ["packages/assets/__tests__/budget.spec.ts", 17],
  ["scripts/__tests__/ci-efficiency.spec.ts", 16],
  ["scripts/__tests__/cpu-bench-cli.spec.ts", 15],
  ["packages/assets/__tests__/native-package.spec.ts", 14],
  ["packages/core/__tests__/world-impostors.spec.ts", 14],
  ["scripts/__tests__/check-capability-docs.spec.ts", 14],
  ["packages/assets/__tests__/terrain-world.spec.ts", 13],
  ["packages/terrain/__tests__/alpine-world.spec.ts", 13],
  ["packages/playtest/__tests__/negative-fixtures.spec.ts", 13],
  ["packages/terrain/__tests__/kit-assets.spec.ts", 13],
  ["scripts/__tests__/cpu-bench-report.spec.ts", 12],
  ["packages/procedural-environment/__tests__/toybox.spec.ts", 12],
  ["packages/create-threenative/__tests__/config.spec.ts", 12],
  ["scripts/__tests__/ci-needs.spec.ts", 12],
  ["packages/assets/__tests__/health.spec.ts", 11],
  ["packages/terrain/__tests__/arbor-species.spec.ts", 11],
  ["packages/assets/__tests__/lightmap-gi.spec.ts", 11],
  ["packages/create-threenative/__tests__/templates-native.spec.ts", 11],
  ["packages/procedural-environment/__tests__/cargo-ship.spec.ts", 10],
  ["packages/runtime-native/__tests__/starter-post-bundle.spec.ts", 10],
  ["examples/strata-terrain-preview/__tests__/prop-package.spec.ts", 10],
  ["packages/procedural-environment/__tests__/dungeon.spec.ts", 10],
  ["packages/core/__tests__/world-gpu-scene.spec.ts", 10],
  ["scripts/__tests__/ci-structure.spec.ts", 10],
  ["scripts/__tests__/capability-operation-search.spec.ts", 10],
  ["packages/assets/__tests__/hlod.spec.ts", 10],
  ["packages/create-threenative/__tests__/template-quality.spec.ts", 9],
  ["scripts/__tests__/verify-registry-install.spec.ts", 9],
  ["packages/create-threenative/__tests__/css-sourcemap.spec.ts", 9],
  ["packages/core/__tests__/build.spec.ts", 9],
  ["scripts/__tests__/make-sandbox.spec.ts", 8],
  ["scripts/__tests__/quarry-instrument.spec.ts", 8],
];

type ShardInput = Parameters<BaseSequencer["shard"]>[0];

function weightOf(moduleId: string): number {
  const normalized = moduleId.replaceAll("\\", "/");
  let weight = 1;
  for (const [path, measured] of MEASURED_WEIGHTS) {
    if (normalized.endsWith(path) && measured > weight) weight = measured;
  }
  return weight;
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
    .map((spec) => ({
      spec,
      weight: weightOf(spec.moduleId),
      key: spec.moduleId.replaceAll("\\", "/"),
    }))
    .sort((left, right) => right.weight - left.weight || left.key.localeCompare(right.key));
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
