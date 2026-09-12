import {
  strategyAutocompleteObservationSchema,
  strategyIndexedValueCheckSchema,
  strategyIndexedPreflightAdmissionSchema,
  strategyIndexedPreflightPolicyV1,
  strategyIndexedPreflightRequestSchema,
  type StrategyAutocompleteObservation,
  type StrategyIndexedPreflightAdmission,
  type StrategyIndexedPreflightRequest,
  type StrategyIndexedPreflightResponse,
  strategyAutocompleteFields,
} from "@provena/contracts";

export interface StrategyIndexedPreflightStore {
  readonly admitStrategyIndexedPreflight: (
    input: StrategyIndexedPreflightRequest & Readonly<{ claimToken: string }>,
  ) => Promise<StrategyIndexedPreflightAdmission>;
  readonly settleStrategyIndexedPreflight: (
    input: Readonly<{
      checkId: string;
      claimToken: string;
      observation: StrategyAutocompleteObservation;
    }>,
  ) => Promise<"recorded" | "stale">;
}
export interface StrategyAutocompletePort {
  readonly check: (
    input: Readonly<{
      field: keyof typeof strategyAutocompleteFields;
      requestedValue: string;
    }>,
  ) => Promise<StrategyAutocompleteObservation>;
}
export const unavailableStrategyAutocomplete: StrategyAutocompletePort =
  Object.freeze({
    check: async () => ({
      outcome: "unverified" as const,
      suggestions: [],
      creditsUsedMilli: null,
      retryAfterMs: null,
    }),
  });

const unverifiedObservation: StrategyAutocompleteObservation = Object.freeze({
  outcome: "unverified",
  suggestions: [],
  creditsUsedMilli: null,
  retryAfterMs: null,
});

/**
 * Explicit free preflight: at most five calls, and private literals remain
 * inside this operation. A provider cooldown that ends inside the action
 * budget is waited out; one that does not ends the action as `waiting` with
 * the remaining count, and the next action continues from the durable checks.
 */
export async function checkStrategyIndexedValues(
  input: StrategyIndexedPreflightRequest,
  ports: Readonly<{
    store: StrategyIndexedPreflightStore;
    provider: StrategyAutocompletePort;
    newClaimToken: () => string;
    /** Monotonic milliseconds; bounds every wait by the action budget. */
    now: () => number;
    wait: (milliseconds: number) => Promise<void>;
  }>,
): Promise<StrategyIndexedPreflightResponse> {
  const policy = strategyIndexedPreflightPolicyV1;
  let checkedCount = 0;
  let remainingCount: number | null = null;
  const respond = (
    outcome: StrategyIndexedPreflightResponse["outcome"],
    retryAfterMs: number | null = null,
  ): StrategyIndexedPreflightResponse =>
    Object.freeze({
      outcome,
      checkedCount,
      remainingCount,
      retryAfterSeconds:
        retryAfterMs === null
          ? null
          : Math.max(1, Math.ceil(retryAfterMs / 1000)),
    });
  if (!strategyIndexedPreflightRequestSchema.safeParse(input).success)
    return respond("unavailable");
  const deadline = ports.now() + policy.actionBudgetMilliseconds;
  let waits = 0;
  /** Waits out a cooldown when it ends inside the budget; false otherwise. */
  const waitOut = async (cooldownMs: number): Promise<boolean> => {
    const pause = cooldownMs + policy.cooldownSlackMilliseconds;
    if (waits >= policy.maximumWaits || ports.now() + pause > deadline)
      return false;
    waits += 1;
    await ports.wait(pause);
    return true;
  };

  let calls = 0;
  while (calls < policy.maximumCalls) {
    const admission = await ports.store.admitStrategyIndexedPreflight({
      ...input,
      claimToken: ports.newClaimToken(),
    });
    if (admission.outcome === "waiting") {
      remainingCount = admission.remainingCount;
      if (await waitOut(admission.retryAfterMs)) continue;
      return respond("waiting", admission.retryAfterMs);
    }
    if (admission.outcome !== "admitted") {
      if (admission.outcome === "complete") remainingCount = 0;
      return respond(admission.outcome);
    }
    calls += 1;
    remainingCount = admission.remainingCount;
    let observation: StrategyAutocompleteObservation;
    try {
      observation = strategyAutocompleteObservationSchema.parse(
        await ports.provider.check({
          field: admission.field,
          requestedValue: admission.requestedValue,
        }),
      );
    } catch {
      observation = unverifiedObservation;
    }
    const settled = await ports.store.settleStrategyIndexedPreflight({
      checkId: admission.checkId,
      claimToken: admission.claimToken,
      observation,
    });
    if (settled !== "recorded") return respond("stale");
    checkedCount += 1;
    remainingCount = admission.remainingCount - 1;
    if (
      observation.outcome !== "answered" ||
      (observation.creditsUsedMilli ?? 0) > 0
    )
      return respond("unavailable");
    if (remainingCount === 0) return respond("complete");
    if (calls >= policy.maximumCalls) break;
    const cooldown = observation.retryAfterMs;
    if (cooldown !== null && cooldown > 0) {
      if (await waitOut(cooldown)) continue;
      return respond("waiting", cooldown);
    }
    await ports.wait(policy.spacingMilliseconds);
  }
  return respond("checked");
}

/** Validate protected database evidence at the application contract boundary. */
export function parseStrategyIndexedPreflightAdmission(
  value: unknown,
): StrategyIndexedPreflightAdmission {
  return strategyIndexedPreflightAdmissionSchema.parse(value);
}
export function parseStrategyIndexedValueChecks(value: unknown) {
  const parsed = strategyIndexedValueCheckSchema
    .array()
    .max(2048)
    .safeParse(value);
  return parsed.success ? Object.freeze(parsed.data) : null;
}
