/**
 * Split one requested batch across retrieval routes. Every route receives at
 * least the minimum and at most its own maximum, when it has one; the rest
 * follows the shares by largest remainder, with ties broken by route order,
 * so the same inputs always give the same limits. A route whose share would
 * exceed its maximum is pinned at that maximum first, and one whose share
 * would fall below the minimum is pinned at the minimum next. Returns null
 * when the batch cannot give every route its minimum or cannot be placed
 * within the maximums.
 */
export function allocateStrategyRouteLimits(
  input: Readonly<{
    batchSize: number;
    minimumLimit: number;
    shares: readonly number[];
    /** One entry per route; null means the route has no maximum. */
    maximumLimits?: readonly (number | null)[];
  }>,
): readonly number[] | null {
  const { batchSize, minimumLimit, shares } = input;
  const maximumLimits = input.maximumLimits ?? shares.map(() => null);
  if (
    !Number.isSafeInteger(batchSize) ||
    !Number.isSafeInteger(minimumLimit) ||
    minimumLimit < 1 ||
    shares.length < 1 ||
    shares.some((share) => !Number.isSafeInteger(share) || share < 1) ||
    maximumLimits.length !== shares.length ||
    maximumLimits.some(
      (maximum) =>
        maximum !== null &&
        (!Number.isSafeInteger(maximum) || maximum < minimumLimit),
    ) ||
    batchSize < minimumLimit * shares.length
  ) {
    return null;
  }
  const pinned = new Map<number, number>();
  for (;;) {
    const free = shares
      .map((share, index) => ({ index, share }))
      .filter((route) => !pinned.has(route.index));
    let pinnedTotal = 0;
    for (const limit of pinned.values()) pinnedTotal += limit;
    const budget = batchSize - pinnedTotal;
    if (free.length === 0) {
      if (budget !== 0) return null;
      return Object.freeze(shares.map((_share, index) => pinned.get(index)!));
    }
    const shareTotal = free.reduce((total, route) => total + route.share, 0);
    const aboveMaximum = free.filter((route) => {
      const maximum = maximumLimits[route.index];
      return (
        maximum !== null &&
        maximum !== undefined &&
        budget * route.share > maximum * shareTotal
      );
    });
    if (aboveMaximum.length > 0) {
      for (const route of aboveMaximum)
        pinned.set(route.index, maximumLimits[route.index]!);
      continue;
    }
    const belowMinimum = free.filter(
      (route) => budget * route.share < minimumLimit * shareTotal,
    );
    if (belowMinimum.length > 0) {
      for (const route of belowMinimum) pinned.set(route.index, minimumLimit);
      continue;
    }
    const limits = shares.map((_share, index) => pinned.get(index) ?? 0);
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

/**
 * Whether a batch's route limits follow the shares: the limits under the
 * minimum and maximums equal the largest-remainder split of the batch by share
 * alone. `limits` is null when the batch cannot be placed at all.
 */
export function strategyRouteSharesAreHonoured(
  input: Parameters<typeof allocateStrategyRouteLimits>[0],
): Readonly<{
  honoured: boolean;
  limits: readonly number[] | null;
  proportional: readonly number[] | null;
}> {
  const limits = allocateStrategyRouteLimits(input);
  const proportional = allocateStrategyRouteLimits({
    batchSize: input.batchSize,
    minimumLimit: 1,
    shares: input.shares,
  });
  return Object.freeze({
    honoured:
      limits !== null &&
      proportional !== null &&
      limits.every((limit, index) => limit === proportional[index]),
    limits,
    proportional,
  });
}
