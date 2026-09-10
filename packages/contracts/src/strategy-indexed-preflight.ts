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
      })
      .strict(),
    z
      .object({
        outcome: z.enum([
          "waiting",
          "complete",
          "forbidden",
          "stale",
          "unavailable",
        ]),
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
