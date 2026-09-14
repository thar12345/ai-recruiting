import { z } from "zod";

/**
 * Adapter-local wire schemas for every Instantly response the adapter reads.
 *
 * The SDK's types are compile-time only, so these are the runtime contract.
 * Objects are loose so a field Instantly adds never breaks a parse; a field
 * the mapping reads is required so a field Instantly removes fails the parse
 * instead of producing a DTO with a hole in it. Fields the mapping never
 * reads — prices, card details, checkout URLs, passwords — are not named
 * here, and the DTO builders copy named fields only, so they are dropped.
 */

const instant = z.iso.datetime({ offset: true });

/** Instantly writes an empty string where a cursor or timestamp is absent. */
const optionalInstant = z
  .union([instant, z.literal(""), z.null()])
  .optional()
  .transform((value) => (value === undefined || value === "" ? null : value));

export const planDetailsSchema = z.looseObject({
  subscriptions: z.looseObject({
    outreach: z.looseObject({
      plan_name: z.string().nullable(),
      product_id: z.string().nullable(),
    }),
  }),
});

export const domainCheckSchema = z.looseObject({
  results: z.array(
    z.looseObject({
      available: z.boolean(),
      domain: z.string(),
      unavailable_reason: z.string().nullable().optional(),
    }),
  ),
});

export const similarDomainsSchema = z.looseObject({
  domains: z.array(z.string()),
});

export const dfyOrderResponseSchema = z.looseObject({
  checkout_required: z.boolean().nullable().optional(),
  invalid_accounts: z.array(
    z.looseObject({
      email: z.string(),
      reason: z.string(),
    }),
  ),
  number_of_accounts_ordered: z.number().int().nonnegative(),
  number_of_domains_ordered: z.number().int().nonnegative(),
  order_error: z.string().nullable().optional(),
  order_is_valid: z.boolean(),
  order_placed: z.boolean(),
  simulation: z.boolean(),
});

export type DfyOrderResponse = z.infer<typeof dfyOrderResponseSchema>;

export const orderedDomainsPageSchema = z.looseObject({
  items: z.array(
    z.looseObject({
      domain: z.string(),
      forwarding_domain: z.string().nullable().optional(),
      is_pre_warmed_up: z.boolean().nullable().optional(),
      timestamp_cancelled: optionalInstant,
      timestamp_created: instant,
    }),
  ),
  next_starting_after: z.string().nullable().optional(),
});

export type OrderedDomainRow = z.infer<
  typeof orderedDomainsPageSchema
>["items"][number];

export const orderedAccountsPageSchema = z.looseObject({
  items: z.array(
    z.looseObject({
      domain: z.string(),
      email: z.string(),
      email_provider: z.number().int(),
      first_name: z.string(),
      is_pre_warmed_up: z.boolean(),
      last_name: z.string(),
      timestamp_cancelled: optionalInstant,
      timestamp_created: instant,
    }),
  ),
  next_starting_after: z.string().nullable().optional(),
});

export type OrderedAccountRow = z.infer<
  typeof orderedAccountsPageSchema
>["items"][number];

export const accountSchema = z.looseObject({
  daily_limit: z
    .number()
    .int()
    .nullable()
    .optional()
    .transform((value) => value ?? null),
  email: z.string(),
  enable_slow_ramp: z.boolean().nullable().optional(),
  first_name: z.string(),
  last_name: z.string(),
  setup_pending: z.boolean(),
  stat_warmup_score: z.number().nullable().optional(),
  status: z.number().int(),
  timestamp_warmup_start: optionalInstant,
  warmup_status: z.number().int(),
});

export type AccountResponse = z.infer<typeof accountSchema>;

/** A count Instantly omits is a count of zero; the fixtures show it omitting them. */
const omittedCount = z.number().int().nonnegative().optional();

export const warmupAnalyticsSchema = z.looseObject({
  aggregate_data: z
    .record(
      z.string(),
      z.looseObject({
        health_score: z.number().nullable().optional(),
        landed_inbox: omittedCount,
        landed_spam: omittedCount,
        received: omittedCount,
        sent: omittedCount,
      }),
    )
    .optional(),
});

export type WarmupAnalyticsAggregate = NonNullable<
  z.infer<typeof warmupAnalyticsSchema>["aggregate_data"]
>[string];

export const backgroundJobSchema = z.looseObject({
  id: z.string().min(1),
  progress: z.number().min(0).max(100),
  status: z.string(),
});

export type BackgroundJobResponse = z.infer<typeof backgroundJobSchema>;
