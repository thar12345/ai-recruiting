import {
  strategyAutocompleteObservationSchema,
  strategyIndexedValueCheckSchema,
  strategyIndexedPreflightAdmissionSchema,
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

/** Explicit free preflight: five calls at most, private literals remain inside this operation. */
export async function checkStrategyIndexedValues(
  input: StrategyIndexedPreflightRequest,
  ports: Readonly<{
    store: StrategyIndexedPreflightStore;
    provider: StrategyAutocompletePort;
    newClaimToken: () => string;
    wait: (milliseconds: number) => Promise<void>;
  }>,
): Promise<StrategyIndexedPreflightResponse> {
  if (!strategyIndexedPreflightRequestSchema.safeParse(input).success)
    return { outcome: "unavailable", checkedCount: 0 };
  let checkedCount = 0;
  for (let index = 0; index < 5; index += 1) {
    const admission = await ports.store.admitStrategyIndexedPreflight({
      ...input,
      claimToken: ports.newClaimToken(),
    });
    if (admission.outcome !== "admitted")
      return { outcome: admission.outcome, checkedCount };
    let observation: StrategyAutocompleteObservation;
    try {
      observation = strategyAutocompleteObservationSchema.parse(
        await ports.provider.check({
          field: admission.field,
          requestedValue: admission.requestedValue,
        }),
      );
    } catch {
      observation = {
        outcome: "unverified",
        suggestions: [],
        creditsUsedMilli: null,
        retryAfterMs: null,
      };
    }
    const settled = await ports.store.settleStrategyIndexedPreflight({
      checkId: admission.checkId,
      claimToken: admission.claimToken,
      observation,
    });
    if (settled !== "recorded") return { outcome: "stale", checkedCount };
    checkedCount += 1;
    if (
      observation.outcome !== "answered" ||
      (observation.creditsUsedMilli ?? 0) > 0 ||
      observation.retryAfterMs !== null
    )
      return { outcome: "unavailable", checkedCount };
    if (index < 4) await ports.wait(1_334);
  }
  return { outcome: "checked", checkedCount };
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
