/**
 * Split one requested batch across retrieval routes. Every route receives at
 * least the minimum; the rest follows the shares by largest remainder, with
 * ties broken by route order, so the same inputs always give the same limits.
 * Returns null when the batch cannot give every route its minimum.
 */
export function allocateStrategyRouteLimits(
  input: Readonly<{
    batchSize: number;
    minimumLimit: number;
    shares: readonly number[];
  }>,
): readonly number[] | null {
  const { batchSize, minimumLimit, shares } = input;
  if (
    !Number.isSafeInteger(batchSize) ||
    !Number.isSafeInteger(minimumLimit) ||
    minimumLimit < 1 ||
    shares.length < 1 ||
    shares.some((share) => !Number.isSafeInteger(share) || share < 1) ||
    batchSize < minimumLimit * shares.length
  ) {
    return null;
  }
  const pinned = new Set<number>();
  for (;;) {
    const free = shares
      .map((share, index) => ({ index, share }))
      .filter((route) => !pinned.has(route.index));
    const budget = batchSize - minimumLimit * pinned.size;
    const shareTotal = free.reduce((total, route) => total + route.share, 0);
    const belowMinimum = free.filter(
      (route) => budget * route.share < minimumLimit * shareTotal,
    );
    if (belowMinimum.length > 0) {
      for (const route of belowMinimum) pinned.add(route.index);
      continue;
    }
    const limits = shares.map(() => minimumLimit);
    const remainders: { index: number; remainder: number }[] = [];
    let assigned = 0;
    for (const route of free) {
      const scaled = budget * route.share;
      const limit = Math.floor(scaled / shareTotal);
      limits[route.index] = limit;
      assigned += limit;
      remainders.push({ index: route.index, remainder: scaled % shareTotal });
    }
    remainders.sort(
      (left, right) =>
        right.remainder - left.remainder || left.index - right.index,
    );
    for (let extra = 0; extra < budget - assigned; extra += 1) {
      const target = remainders[extra % remainders.length]!;
      limits[target.index] = (limits[target.index] ?? 0) + 1;
    }
    return Object.freeze(limits);
  }
}
