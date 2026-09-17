import { z } from "zod";

import type { CrustReceiptMetadata } from "./metadata.ts";

export const crustProfessionalSearchUrl =
  "https://api.crustdata.com/person/search" as const;
export const crustProfessionalSearchApiVersion = "2025-11-01" as const;

export type ProfessionalSearchErrorCode =
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_invalid_request"
  | "provider_not_configured"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_response_malformed"
  | "provider_response_over_cardinality"
  | "provider_response_oversized"
  | "provider_timeout"
  | "provider_unavailable";

export type ProfessionalSearchReceipt = Readonly<{
  cursorState: "more_available" | "provider_exhausted" | "unreported";
  nextCursor: string | null;
  profiles: readonly unknown[];
  responseBytes: number;
  responseChecksum: string;
  totalCount: number | null;
}>;

export type ProfessionalSearchCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type ProfessionalSearchOutcome =
  | Readonly<{
      dispatched: true;
      metadata: CrustReceiptMetadata;
      outcome: "accepted";
      value: ProfessionalSearchReceipt;
    }>
  | Readonly<{
      dispatched: boolean;
      errorCode: ProfessionalSearchErrorCode;
      metadata: CrustReceiptMetadata;
      outcome: "ambiguous" | "failed";
    }>;

export type ProfessionalSearchPort = Readonly<{
  provider: "crust";
  search: (
    input: unknown,
    context: ProfessionalSearchCallContext,
  ) => Promise<ProfessionalSearchOutcome>;
}>;

const unavailableMetadata: CrustReceiptMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableProfessionalSearch: ProfessionalSearchPort =
  Object.freeze({
    provider: "crust",
    search: async () =>
      Object.freeze({
        dispatched: false,
        errorCode: "provider_not_configured",
        metadata: unavailableMetadata,
        outcome: "failed",
      }),
  });

/**
 * The recursive condition tree Crustdata's `/person/search` accepts on the
 * wire: a leaf names one field, comparison type and value, and a group
 * combines child conditions with `and`/`or`. This is the provider's own
 * transport grammar, independent of whatever compiles a request into it, so
 * it is kept alongside the adapter for a future caller to target directly.
 */
type CrustFilterCondition =
  | Readonly<{ field: string; type: string; value: unknown }>
  | Readonly<{ conditions: readonly CrustFilterCondition[]; op: "and" | "or" }>;

const crustFilterConditionSchema: z.ZodType<CrustFilterCondition> = z.lazy(() =>
  z.union([
    z
      .object({
        field: z.string().min(1).max(200),
        type: z.string().min(1).max(20),
        value: z.unknown(),
      })
      .strict(),
    z
      .object({
        conditions: z.array(crustFilterConditionSchema).min(1).max(64),
        op: z.enum(["and", "or"]),
      })
      .strict(),
  ]),
);

const crustSearchSortSchema = z
  .object({ field: z.string().min(1).max(200), order: z.enum(["asc", "desc"]) })
  .strict();

/**
 * The only response fields this adapter ever requests: never contact
 * details, photos beyond the permalink, or anything profile-enrichment-only.
 * V2 is V1 plus three additive fields the account returns at no extra cost.
 */
export const crustProfessionalSearchProjectionV1 = Object.freeze([
  "crustdata_person_id",
  "basic_profile.name",
  "basic_profile.headline",
  "basic_profile.current_title",
  "basic_profile.location",
  "professional_network.profile_picture_permalink",
  "social_handles.professional_network_identifier.profile_url",
  "experience.employment_details.current",
  "experience.employment_details.past",
  "education.schools",
] as const);

export const crustProfessionalSearchProjectionV2 = Object.freeze([
  ...crustProfessionalSearchProjectionV1,
  "metadata.updated_at",
  "profile_ranking",
  "basic_profile.normalized_title",
] as const);

const rankedSearchFitField = "fit" as const;

function isClosedProjection(fields: readonly string[]): boolean {
  const requested = fields.at(-1) === rankedSearchFitField
    ? fields.slice(0, -1)
    : fields;
  const matches = (projection: readonly string[]) =>
    requested.length === projection.length &&
    requested.every((field, index) => field === projection[index]);
  return (
    matches(crustProfessionalSearchProjectionV1) ||
    matches(crustProfessionalSearchProjectionV2)
  );
}

const crustSearchProjectionSchema = z
  .array(z.string().min(1).max(200))
  .min(1)
  .refine(isClosedProjection, {
    message: "Search may request only the reviewed professional projection.",
  });

const crustSearchExclusionSchema = z
  .object({
    exclude_profiles: z.array(z.string().min(1).max(2_048)).max(5_000),
  })
  .strict()
  .optional();

/** The indexed-and-sorted `/person/search` request shape. */
const crustProfessionalSearchIndexedRequestSchema = z
  .object({
    fields: crustSearchProjectionSchema,
    filters: crustFilterConditionSchema,
    limit: z.number().int().min(1).max(500),
    post_processing: crustSearchExclusionSchema,
    sorts: z.array(crustSearchSortSchema).min(1),
  })
  .strict();

/** The relevance-ranked `/person/search` request shape: a query, no sorts. */
const crustProfessionalSearchRankedRequestSchema = z
  .object({
    fields: crustSearchProjectionSchema,
    filters: crustFilterConditionSchema,
    limit: z.number().int().min(1).max(100),
    mode: z.literal("exact"),
    post_processing: crustSearchExclusionSchema,
    search: z
      .object({ mode: z.literal("hybrid"), query: z.string().min(1).max(200) })
      .strict(),
  })
  .strict();

const crustProfessionalSearchAnyRequestSchema = z.union([
  crustProfessionalSearchIndexedRequestSchema,
  crustProfessionalSearchRankedRequestSchema,
]);

export type CrustProfessionalSearchAnyRequest = z.output<
  typeof crustProfessionalSearchAnyRequestSchema
>;

const crustProfessionalSearchResponseEnvelopeSchema = z
  .object({
    next_cursor: z.string().min(1).max(16_384).nullable().optional(),
    profiles: z.array(z.unknown()).max(500),
    total_count: z.number().int().min(0).optional(),
  })
  .passthrough();

export type ProfessionalSearchContractResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false; errorCode: ProfessionalSearchErrorCode }>;

function structurallyBounded(value: unknown): boolean {
  const seen = new WeakSet<object>();
  const pending: Array<readonly [unknown, number]> = [[value, 0]];
  let nodes = 0;
  while (pending.length > 0) {
    const [current, depth] = pending.pop() ?? [null, 0];
    nodes += 1;
    if (nodes > 250_000 || depth > 64) return false;
    if (current === null || typeof current !== "object") continue;
    if (seen.has(current)) return false;
    seen.add(current);
    const children = Array.isArray(current)
      ? current
      : Object.values(current as Record<string, unknown>);
    for (const child of children) pending.push([child, depth + 1]);
  }
  return true;
}

/**
 * Rejects cloned objects carrying even one unreviewed request control. A
 * ranked request is refused before any dispatch unless its gate selected it.
 */
export function parseCrustProfessionalSearchRequest(
  input: unknown,
  options: Readonly<{ rankedRoutesEnabled: boolean }> = {
    rankedRoutesEnabled: false,
  },
): ProfessionalSearchContractResult<CrustProfessionalSearchAnyRequest> {
  const parsed = crustProfessionalSearchAnyRequestSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_invalid_request" };
  if ("search" in parsed.data && !options.rankedRoutesEnabled)
    return { ok: false, errorCode: "provider_not_configured" };
  return { ok: true, value: parsed.data };
}

/**
 * Retains only the reviewed envelope. Profile rows remain opaque until a
 * caller independently accepts or quarantines each one.
 */
export function parseCrustProfessionalSearchResponse(
  input: unknown,
  requestedLimit: number,
): ProfessionalSearchContractResult<
  Omit<ProfessionalSearchReceipt, "responseChecksum" | "responseBytes">
> {
  if (!structurallyBounded(input))
    return { ok: false, errorCode: "provider_response_malformed" };
  const parsed = crustProfessionalSearchResponseEnvelopeSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_response_malformed" };
  if (parsed.data.profiles.length > requestedLimit)
    return { ok: false, errorCode: "provider_response_over_cardinality" };
  if (
    parsed.data.total_count !== undefined &&
    parsed.data.total_count < parsed.data.profiles.length
  )
    return { ok: false, errorCode: "provider_response_malformed" };
  const cursorWasReported =
    typeof input === "object" &&
    input !== null &&
    Object.prototype.hasOwnProperty.call(input, "next_cursor");
  return {
    ok: true,
    value: Object.freeze({
      profiles: Object.freeze([...parsed.data.profiles]),
      totalCount: parsed.data.total_count ?? null,
      nextCursor: parsed.data.next_cursor ?? null,
      cursorState:
        parsed.data.next_cursor !== null &&
        parsed.data.next_cursor !== undefined
          ? "more_available"
          : cursorWasReported
            ? "provider_exhausted"
            : "unreported",
    }),
  };
}

const insufficientCredits = (body: unknown): boolean => {
  if (typeof body !== "object" || body === null || !("error" in body))
    return false;
  const error = body.error;
  return (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "insufficient_credits"
  );
};

/** Status/type only: provider prose is neither logged nor reflected. */
export function crustProfessionalSearchHttpFailure(
  status: number,
  body: unknown,
): ProfessionalSearchErrorCode | null {
  if (!Number.isInteger(status) || status < 100 || status > 599)
    return "provider_response_malformed";
  if (status >= 200 && status < 300) return null;
  switch (status) {
    case 400:
    case 422:
      return "provider_invalid_request";
    case 401:
      return "provider_authentication_failed";
    case 402:
      return "provider_credits_exhausted";
    case 403:
      return insufficientCredits(body)
        ? "provider_credits_exhausted"
        : "provider_not_entitled";
    case 429:
      return "provider_rate_limited";
    default:
      return status >= 500
        ? "provider_unavailable"
        : "provider_response_malformed";
  }
}
