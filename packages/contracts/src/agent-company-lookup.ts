import { z } from "zod";

import { sourcingProviderCompanyIdMaximumLength } from "./sourcing-checklist.ts";
import { companyLookupToolArgumentsSchema } from "./sourcing-chat-tools.ts";
import { wireLiteralSchema } from "./sourcing-search-spec.ts";

/**
 * The request and response of the workflows app's internal company-lookup route:
 * the one way the web app's agent reaches the company search, because the web
 * holds no provider key. The request names the turn and the tool call it is for,
 * so the worker can admit it once, count it against the turn's lookups and record
 * what it cost. The response carries companies or a closed failure code, never
 * the provider's own error text.
 */

export const agentCompanyLookupMaximumResults = 10;
export const agentCompanyLookupMaximumPerTurn = 10;
/**
 * How long one lookup may take from the moment the route starts it: gate waits
 * and the provider call together, so the route always answers, and records the
 * cost, within this budget. The web client waits longer than the budget and the
 * route's platform limit (`maxDuration` in the route file) is longer still.
 */
export const agentCompanyLookupBudgetMilliseconds = 20_000;
export const agentCompanyLookupWebTimeoutMilliseconds = 22_000;
export const agentCompanyLookupMaxDurationSeconds = 25;
const maximumTextLength = 100;
const maximumDescriptionLength = 300;
/**
 * Shorter than a hostname may be (253) so ten companies still fit the model's
 * 4 KiB view of a lookup; a longer host reads as no domain, never a cut one.
 */
export const agentCompanyLookupMaximumDomainLength = 100;

export const agentCompanyLookupRequestSchema = z.strictObject({
  numResults: companyLookupToolArgumentsSchema.shape.numResults,
  query: companyLookupToolArgumentsSchema.shape.query,
  toolCallId: z.uuid(),
  turnId: z.uuid(),
});
export type AgentCompanyLookupRequest = z.infer<
  typeof agentCompanyLookupRequestSchema
>;

/**
 * Why a lookup returned nothing. `stale` is a turn that is no longer running, a
 * call already settled or one that was already sent: the provider has no
 * idempotency key, so a call that may have been served is never sent again.
 */
export const agentCompanyLookupFailureCodes = Object.freeze([
  "query_protected_attribute",
  "cap_reached",
  "provider_rate_limited",
  "stale",
  "unavailable",
] as const);
export type AgentCompanyLookupFailureCode =
  (typeof agentCompanyLookupFailureCodes)[number];

const boundedText = z.string().min(1).max(maximumTextLength);

export const agentCompanyLookupCompanySchema = z.strictObject({
  description: z.string().min(1).max(maximumDescriptionLength).nullable(),
  /**
   * The company's own website host, bare and lower case; null when the
   * provider named none or named an aggregator. Optional so a stored lookup
   * result from before this field still parses.
   */
  domain: z
    .string()
    .min(4)
    .max(agentCompanyLookupMaximumDomainLength)
    .nullable()
    .optional(),
  foundedYear: z.int().min(1000).max(3000).nullable(),
  fundingTotalUsd: z.number().min(0).max(1e13).nullable(),
  headcount: z.int().min(0).max(10_000_000).nullable(),
  headquarters: z
    .strictObject({
      city: boundedText.nullable(),
      country: boundedText.nullable(),
    })
    .nullable(),
  latestRound: z
    .strictObject({
      amountUsd: z.number().min(0).max(1e13).nullable(),
      date: z.string().min(1).max(40).nullable(),
      name: boundedText.nullable(),
    })
    .nullable(),
  name: wireLiteralSchema,
  providerCompanyId: z
    .string()
    .min(1)
    .max(sourcingProviderCompanyIdMaximumLength),
});
export type AgentCompanyLookupCompany = z.infer<
  typeof agentCompanyLookupCompanySchema
>;

export const agentCompanyLookupResponseSchema = z.discriminatedUnion(
  "outcome",
  [
    z.strictObject({
      companies: z
        .array(agentCompanyLookupCompanySchema)
        .max(agentCompanyLookupMaximumResults),
      droppedCount: z.int().min(0).max(agentCompanyLookupMaximumResults),
      outcome: z.literal("found"),
    }),
    z.strictObject({
      code: z.enum(agentCompanyLookupFailureCodes),
      outcome: z.literal("failed"),
    }),
  ],
);
export type AgentCompanyLookupResponse = z.infer<
  typeof agentCompanyLookupResponseSchema
>;
