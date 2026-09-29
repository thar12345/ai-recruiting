/**
 * The nearest-rank percentile of a sample, or null for an empty one. Nearest
 * rank rather than an interpolation because a latency sample of a few dozen
 * observations has no meaningful value between two of them. Shared by the
 * eval comparison and the sourcing latency report so both quote the same
 * figure for "p95".
 */
export function percentile(
  values: readonly number[],
  fraction: number,
): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[Math.min(sorted.length, rank) - 1] ?? null;
}
