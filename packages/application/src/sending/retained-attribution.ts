export interface RetainedSendingAttributionPort {
  listRetryableSendingAttribution(
    request: Readonly<{ limit: number; now: Date }>,
  ): Promise<readonly string[]>;
  retryRetainedSendingAttribution(
    request: Readonly<{ evidenceId: string; now: Date }>,
  ): Promise<"attributed" | "fulfilled" | "unresolved" | "ineligible">;
}

/** Each resource is its own atomic database transaction; no message content leaves the store. */
export async function retryRetainedSendingAttribution(
  store: RetainedSendingAttributionPort,
  now: () => Date,
  deadlineAt: Date,
) {
  const counts = {
    examined: 0,
    attributed: 0,
    fulfilled: 0,
    unresolved: 0,
    ineligible: 0,
    failures: 0,
    deferred: false,
  };
  if (now().valueOf() >= deadlineAt.valueOf())
    return Object.freeze({ ...counts, deferred: true });
  let evidenceIds: readonly string[];
  try {
    evidenceIds = await store.listRetryableSendingAttribution({
      limit: 50,
      now: now(),
    });
  } catch {
    return Object.freeze({ ...counts, failures: 1 });
  }
  for (const evidenceId of evidenceIds) {
    if (now().valueOf() >= deadlineAt.valueOf()) {
      counts.deferred = true;
      break;
    }
    counts.examined += 1;
    try {
      const outcome = await store.retryRetainedSendingAttribution({
        evidenceId,
        now: now(),
      });
      counts[outcome] += 1;
    } catch {
      // A rolled-back resource stays due. Report the failure and let unrelated
      // evidence and sending controls continue on the normal reconciler cadence.
      counts.failures += 1;
    }
  }
  return Object.freeze(counts);
}
