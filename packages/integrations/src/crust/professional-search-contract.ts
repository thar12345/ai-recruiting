import {
  sourcingCrustAnySearchTransportRequestSchema,
  sourcingCrustSearchResponseEnvelopeSchema,
  sourcingProfileSchemaVersionForSearchRequest,
  type SourcingCrustAnySearchRequest,
} from "@provena/contracts";
import type {
  ProfessionalSearchErrorCode,
  ProfessionalSearchReceipt,
} from "@provena/application";

export const crustProfessionalSearchUrl =
  "https://api.crustdata.com/person/search" as const;
export const crustProfessionalSearchApiVersion = "2025-11-01" as const;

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
): ProfessionalSearchContractResult<SourcingCrustAnySearchRequest> {
  const parsed = sourcingCrustAnySearchTransportRequestSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, errorCode: "provider_invalid_request" };
  if ("search" in parsed.data && !options.rankedRoutesEnabled)
    return { ok: false, errorCode: "provider_not_configured" };
  if (sourcingProfileSchemaVersionForSearchRequest(parsed.data) === null)
    return { ok: false, errorCode: "provider_invalid_request" };
  return { ok: true, value: parsed.data };
}

/**
 * Retains only the reviewed envelope. Profile rows remain opaque until the
 * application normalizer independently accepts or quarantines each one.
 */
export function parseCrustProfessionalSearchResponse(
  input: unknown,
  requestedLimit: number,
): ProfessionalSearchContractResult<
  Omit<ProfessionalSearchReceipt, "responseChecksum" | "responseBytes">
> {
  if (!structurallyBounded(input))
    return { ok: false, errorCode: "provider_response_malformed" };
  const parsed = sourcingCrustSearchResponseEnvelopeSchema.safeParse(input);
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
