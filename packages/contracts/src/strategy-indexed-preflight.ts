import { z } from "zod";

/** Reviewed autocomplete allowlist, separate from the Search wire mapping. */
export const strategyAutocompleteFields = Object.freeze({
  current_company_domain:
    "experience.employment_details.current.company_website_domain",
  current_company_industry:
    "experience.employment_details.current.company_industries",
  current_company_name: "experience.employment_details.current.name",
  current_company_type: "experience.employment_details.current.company_type",
  current_title: "experience.employment_details.current.title",
  past_company_name: "experience.employment_details.past.name",
  past_title: "experience.employment_details.past.title",
  person_city: "basic_profile.location.city",
  person_country: "basic_profile.location.country",
  person_region: "basic_profile.location.state",
} as const);
const boundedLiteral = z
  .string()
  .refine(
    (value) =>
      value.length > 0 &&
      [...value].length <= 200 &&
      value === value.trim().normalize("NFC") &&
      !/[\p{Cc}\p{Cs}]/u.test(value),
  );
export const strategyIndexedValueCheckSchema = z
  .object({
    field: z.enum(
      Object.keys(strategyAutocompleteFields) as [
        keyof typeof strategyAutocompleteFields,
        ...(keyof typeof strategyAutocompleteFields)[],
      ],
    ),
    filterId: boundedLiteral,
    requestedValue: boundedLiteral,
    status: z.enum(["exact", "mismatch", "unverified"]),
    suggestions: z.array(boundedLiteral).max(10),
  })
  .strict();
export const strategyIndexedPreflightRequestSchema = z
  .object({
    actorAuthUserId: z.uuid(),
    actorMemberId: z.uuid(),
    roleId: z.uuid(),
    strategyVersionId: z.uuid(),
    correlationId: z.uuid(),
  })
  .strict();
export type StrategyIndexedPreflightRequest = z.output<
  typeof strategyIndexedPreflightRequestSchema
>;
/**
 * One explicit Member action checks at most five free values. A provider
 * cooldown is waited out only while it ends inside the action budget; values
 * left unchecked stay durable because a fresh check row is what marks a value
 * done, so the next action continues with the remainder.
 */
export const strategyIndexedPreflightPolicyV1 = Object.freeze({
  maximumCalls: 5,
  spacingMilliseconds: 1_334,
  actionBudgetMilliseconds: 150_000,
  cooldownSlackMilliseconds: 500,
  maximumWaits: 8,
} as const);
const remainingValues = z.number().int().min(0).max(2048);
export const strategyIndexedPreflightResponseSchema = z
  .object({
    outcome: z.enum([
      "checked",
      "waiting",
      "complete",
      "forbidden",
      "stale",
      "unavailable",
    ]),
    checkedCount: z.number().int().min(0).max(5),
    /** Values still without a fresh check, when the action measured them. */
    remainingCount: remainingValues.nullable(),
    /** Whole seconds until the provider cooldown ends, when one stopped the action. */
    retryAfterSeconds: z.number().int().min(1).max(86_401).nullable(),
  })
  .strict();
export type StrategyIndexedPreflightResponse = z.output<
  typeof strategyIndexedPreflightResponseSchema
>;
export const strategyIndexedPreflightAdmissionSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        outcome: z.literal("admitted"),
        checkId: z.uuid(),
        claimToken: z.uuid(),
        field: strategyIndexedValueCheckSchema.shape.field,
        requestedValue: boundedLiteral,
        /** Values without a fresh check, including this admitted one. */
        remainingCount: remainingValues.min(1),
      })
      .strict(),
    z
      .object({
        outcome: z.literal("waiting"),
        remainingCount: remainingValues.min(1),
        /** Time until the autocomplete permit, token gate or live claim frees. */
        retryAfterMs: z.number().int().min(0).max(86_400_250),
      })
      .strict(),
    z
      .object({
        outcome: z.enum(["complete", "forbidden", "stale", "unavailable"]),
      })
      .strict(),
  ],
);
export type StrategyIndexedPreflightAdmission = z.output<
  typeof strategyIndexedPreflightAdmissionSchema
>;
export const strategyAutocompleteObservationSchema = z
  .object({
    outcome: z.enum(["answered", "unverified"]),
    suggestions: z.array(boundedLiteral).max(10),
    creditsUsedMilli: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable(),
    retryAfterMs: z.number().int().min(0).max(86_400_250).nullable(),
  })
  .strict();
export type StrategyAutocompleteObservation = z.output<
  typeof strategyAutocompleteObservationSchema
>;
