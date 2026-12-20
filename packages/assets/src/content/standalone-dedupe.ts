import { createHash } from "node:crypto";

/**
 * Standalone textures and sounds that are identical under different names ship once.
 *
 * A sound copied into two levels keeps both logical names but pays one encode and one physical
 * file. Grouping is exact source bytes plus identical effective processing: a candidate is keyed
 * on its kind, input format, target, ordered passes and resolved policy by the caller, so a
 * normal-map name or an override glob that changes the output keeps the two apart.
 *
 * Candidates are bucketed by size before any bytes are read, so a project with no duplicates pays
 * a stat per standalone file and no whole-file read for grouping. Only a bucket with at least two
 * candidates of the same size and policy key is read, hashed and byte-compared.
 */

export interface IStandaloneDedupeSummary {
  /** Logical entries the bake considered, textures and sounds alike. */
  readonly sources: number;
  /** Distinct physical outputs those entries reference. */
  readonly outputs: number;
  /** Jobs skipped because an equivalent source already cooked the bytes. */
  readonly skippedJobs: number;
  /** Sum of every logical entry's output size, duplicates counted per name. */
  readonly logicalBytes: number;
  /** Physical bytes shipped, each shared output counted once. */
  readonly physicalBytes: number;
  /** Why grouping did not run: `none` when it did. */
  readonly bypassReason: string;
}

export interface IStandaloneCandidate {
  readonly logical: string;
  /** Everything that decides the output bytes for this path, serialized by the caller. */
  readonly policyKey: string;
}

/**
 * Groups standalone candidates whose bytes and effective processing are identical, mapping every
 * duplicate to the lexicographically smallest path in its group. Sorted before bucketing, so the
 * representative never depends on walk or processing order.
 */
export async function groupStandaloneSources(options: {
  readonly candidates: readonly IStandaloneCandidate[];
  readonly sizeOf: (logical: string) => Promise<number>;
  readonly read: (logical: string) => Promise<Buffer>;
}): Promise<ReadonlyMap<string, string>> {
  const sorted = [...options.candidates].sort((left, right) =>
    left.logical < right.logical ? -1 : left.logical > right.logical ? 1 : 0,
  );
  const buckets = new Map<string, IStandaloneCandidate[]>();
  for (const candidate of sorted) {
    let size: number;
    try {
      size = await options.sizeOf(candidate.logical);
    } catch {
      // A source that vanished or cannot be measured is the cook's error to name; grouping skips.
      continue;
    }
    const key = `${String(size)}\u0000${candidate.policyKey}`;
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, [candidate]);
    else bucket.push(candidate);
  }
  const canonicalOf = new Map<string, string>();
  for (const bucket of buckets.values()) {
    // A unique size and policy cannot have identical bytes anywhere else: never read it here.
    if (bucket.length < 2) continue;
    const byDigest = new Map<string, { readonly bytes: Buffer; readonly logical: string }[]>();
    for (const candidate of bucket) {
      let bytes: Buffer;
      try {
        bytes = await options.read(candidate.logical);
      } catch {
        continue;
      }
      const digest = createHash("sha256").update(bytes).digest("hex");
      let groups = byDigest.get(digest);
      if (groups === undefined) {
        groups = [];
        byDigest.set(digest, groups);
      }
      const existing = groups.find((group) => group.bytes.equals(bytes));
      if (existing === undefined) groups.push({ bytes, logical: candidate.logical });
      else canonicalOf.set(candidate.logical, existing.logical);
    }
  }
  return canonicalOf;
}

/** The cook's one line for standalone reuse, printed beside the size reports. */
export function formatStandaloneDedupe(summary: IStandaloneDedupeSummary): string {
  return `TN_ASSETS_STANDALONE_DEDUPE sources=${String(summary.sources)} outputs=${String(summary.outputs)} skipped=${String(summary.skippedJobs)} logical=${String(summary.logicalBytes)} physical=${String(summary.physicalBytes)} saved=${String(summary.logicalBytes - summary.physicalBytes)} bypass=${summary.bypassReason}`;
}
