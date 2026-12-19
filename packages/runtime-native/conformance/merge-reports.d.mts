/**
 * Declarations for the plain-ESM conformance shard report merger imported by the TypeScript
 * test suite.
 */

export function mergeConformanceReports(
  reports: readonly unknown[],
  registry: unknown,
): {
  results: Array<{ id: string; status: string; blockedReason?: string }>;
  summary: Record<string, number>;
};
