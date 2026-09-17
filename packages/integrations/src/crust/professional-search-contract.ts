import { z } from "zod";

/**
 * Crust's `/person/search` field projection, exactly as the reviewed A5
 * mapping contract pinned it. V2 adds three additive response fields the
 * account returns at no extra cost; a caller may request either version.
 * These are Crust API wire facts, not product business logic, so they stay
 * here rather than resurrecting the deleted Sourcing contract module.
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

function projectionVersion(fields: readonly string[]): 1 | 2 | null {
  const same = (projection: readonly string[]) =>
    fields.length === projection.length &&
    fields.every((field, index) => field === projection[index]);
  if (same(crustProfessionalSearchProjectionV1)) return 1;
  if (same(crustProfessionalSearchProjectionV2)) return 2;
  return null;
}

const indexedProjectionSchema = z
  .array(z.enum(crustProfessionalSearchProjectionV2))
  .superRefine((fields, context) => {
    if (projectionVersion(fields) === null)
      context.addIssue({
        code: "custom",
        message:
          "Search fields must use an exact version-1 or version-2 projection.",
        path: [],
      });
  });

const rankedFitField = "fit" as const;
/** Ranked Search's relevance window: the provider's top-100 result cap. */
export const crustRankedSearchRowMaximum = 100 as const;

const rankedProjectionSchema = z
  .array(z.enum([...crustProfessionalSearchProjectionV2, rankedFitField]))
  .superRefine((fields, context) => {
    if (
      fields.at(-1) !== rankedFitField ||
      projectionVersion(fields.slice(0, -1)) === null
    )
      context.addIssue({
        code: "custom",
        message:
          "A ranked Search requests an exact version-1 or version-2 projection followed by fit.",
        path: [],
      });
  });

const providerIdentitySort = z
  .object({
    field: z.literal("crustdata_person_id"),
    order: z.literal("asc"),
  })
  .strict();

function leadingSort<Field extends string, Order extends "asc" | "desc">(
  field: Field,
  order: Order,
) {
  return z.tuple([
    z.object({ field: z.literal(field), order: z.literal(order) }).strict(),
    providerIdentitySort,
  ]);
}

/** The closed sort set the account accepts for an indexed Search. */
const indexedSearchSortsSchema = z.union([
  z.tuple([providerIdentitySort]),
  leadingSort("metadata.updated_at", "desc"),
  leadingSort("recently_changed_jobs", "desc"),
  leadingSort("experience.employment_details.start_date", "desc"),
  leadingSort("experience.employment_details.years_at_company_raw", "desc"),
]);

/** An opaque, bounded filter tree. This adapter forwards it unvalidated: the
 * caller is responsible for the filter semantics the provider accepts. */
const opaqueFilterTreeSchema = z.record(z.string(), z.unknown());

export const crustIndexedSearchRequestSchema = z
  .object({
    filters: opaqueFilterTreeSchema,
    fields: indexedProjectionSchema,
    limit: z.number().int().min(1).max(500),
    sorts: indexedSearchSortsSchema,
  })
  .strict();

const rankedSearchRequestSchema = z
  .object({
    filters: opaqueFilterTreeSchema,
    fields: rankedProjectionSchema,
    limit: z.number().int().min(1).max(crustRankedSearchRowMaximum),
    mode: z.literal("exact"),
    search: z
      .object({
        mode: z.literal("hybrid"),
        query: z.string().trim().min(1).max(200),
      })
      .strict(),
  })
  .strict();

/** Either reviewed Search request shape: indexed with a sort, or ranked. */
export const crustAnySearchRequestSchema = z.union([
  crustIndexedSearchRequestSchema,
  rankedSearchRequestSchema,
]);

export type CrustAnySearchRequest = z.output<typeof crustAnySearchRequestSchema>;

/** The snapshot schema a Search request produces; `fit` is not a profile field. */
export function crustProfileSchemaVersionForSearchRequest(
  request: Readonly<{ fields: readonly string[]; search?: unknown }>,
): 1 | 2 | null {
  if (request.search === undefined)
    return projectionVersion(request.fields);
  return request.fields.at(-1) === rankedFitField
    ? projectionVersion(request.fields.slice(0, -1))
    : null;
}

export const crustSearchResponseEnvelopeSchema = z
  .object({
    profiles: z.array(z.unknown()).max(500),
    total_count: z.number().int().min(0).optional(),
    next_cursor: z.string().min(1).max(16_384).nullable().optional(),
  })
  .passthrough();

export const crustProfessionalSearchUrl =
  "https://api.crustdata.com/person/search" as const;
export const crustProfessionalSearchApiVersion = "2025-11-01" as const;

export type ProfessionalSearchErrorCode =
  | "provider_not_configured"
  | "provider_invalid_request"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_timeout"
  | "provider_response_malformed"
  | "provider_response_oversized"
  | "provider_response_over_cardinality";

export type ProfessionalSearchReceipt = Readonly<{
  profiles: readonly unknown[];
  totalCount: number | null;
  nextCursor: string | null;
  cursorState: "more_available" | "provider_exhausted" | "unreported";
  responseBytes: number;
  /** The checksum covers the validated provider envelope, before normalization. */
  responseChecksum: string;
}>;

export type ProfessionalSearchCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type ProfessionalSearchMetadata = Readonly<{
  /** Unknown cost is null. This value crosses only into durable settlement. */
  creditsUsedMilli: number | null;
  /** Provider reconciliation evidence. Never return this from a workflow step. */
  privateRequestId: string | null;
  retryAfterMs: number | null;
  rateRemaining: number | null;
}>;

export type ProfessionalSearchOutcome =
  | Readonly<{
      outcome: "accepted";
      value: ProfessionalSearchReceipt;
      metadata: ProfessionalSearchMetadata;
      dispatched: true;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: ProfessionalSearchErrorCode;
      metadata: ProfessionalSearchMetadata;
      dispatched: boolean;
    }>
  | Readonly<{
      outcome: "ambiguous";
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: ProfessionalSearchMetadata;
      dispatched: true;
    }>;

export interface ProfessionalSearchPort {
  readonly provider: "crust";
  /** Exactly one indexed or ranked Search dispatch. Paging, retries and enrichment are absent. */
  readonly search: (
    request: CrustAnySearchRequest,
    context: ProfessionalSearchCallContext,
  ) => Promise<ProfessionalSearchOutcome>;
}

const unavailableMetadata: ProfessionalSearchMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableProfessionalSearch: ProfessionalSearchPort =
  Object.freeze({
    provider: "crust",
    search: async (): Promise<ProfessionalSearchOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: unavailableMetadata,
    }),
  });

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
): ProfessionalSearchContractResult<CrustAnySearchRequest> {
  const parsed = crustAnySearchRequestSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_invalid_request" };
  if ("search" in parsed.data && !options.rankedRoutesEnabled)
    return { ok: false, errorCode: "provider_not_configured" };
  if (crustProfileSchemaVersionForSearchRequest(parsed.data) === null)
    return { ok: false, errorCode: "provider_invalid_request" };
  return { ok: true, value: parsed.data };
}

/**
 * Retains only the reviewed envelope. Profile rows remain opaque until an
 * application-layer normalizer independently accepts or quarantines each one.
 */
export function parseCrustProfessionalSearchResponse(
  input: unknown,
  requestedLimit: number,
): ProfessionalSearchContractResult<
  Omit<ProfessionalSearchReceipt, "responseChecksum" | "responseBytes">
> {
  if (!structurallyBounded(input))
    return { ok: false, errorCode: "provider_response_malformed" };
  const parsed = crustSearchResponseEnvelopeSchema.safeParse(input);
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
