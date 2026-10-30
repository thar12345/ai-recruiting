import type {
  ExaCallOutcome,
  ExaPersonEntity,
  ExaSourcingRunSearchRow,
  SourcingCompanyLookupCompany,
  SourcingRunSearchErrorCode,
} from "@provena/application";
import { unknownExaCallMetadata } from "@provena/application";
import { z } from "zod";

/**
 * Pure wire contract for Exa `POST /search`, shared with the testkit fakes, so
 * it carries no `server-only` import, transport or credential access.
 *
 * Shapes follow three owner-authorised planning probes on 2026-10-30
 * (`category: "people"` and `category: "company"`). The skill text does not
 * say whether `entities` arrive without `contents`, so a result with no
 * entity is a row with `entity: null`, never a failed call.
 */

export const exaSearchUrl = "https://api.exa.ai/search" as const;

/** A people search of 100 rows with full work history is well under this. */
export const exaSearchResponseByteLimit = 8 * 1024 * 1024;

export const exaPeopleSearchResultsMaximum = 100;
export const exaCompanySearchResultsMaximum = 10;

/** Only these three keys are ever sent: no `type`, `contents` or filters. */
export const exaPeopleSearchRequestSchema = z
  .object({
    query: z.string().min(1).max(500),
    category: z.literal("people"),
    numResults: z.number().int().min(1).max(exaPeopleSearchResultsMaximum),
  })
  .strict();
export type ExaPeopleSearchRequest = z.output<
  typeof exaPeopleSearchRequestSchema
>;

export const exaCompanySearchRequestSchema = z
  .object({
    query: z.string().min(1).max(200),
    category: z.literal("company"),
    numResults: z.number().int().min(1).max(exaCompanySearchResultsMaximum),
  })
  .strict();
export type ExaCompanySearchRequest = z.output<
  typeof exaCompanySearchRequestSchema
>;

const nullableString = z.string().nullable().optional();
const nullableNumber = z.number().nullable().optional();

const dateRangeSchema = z
  .object({ from: nullableString, to: nullableString })
  .passthrough()
  .nullable()
  .optional();

const idNameSchema = z
  .object({ id: nullableString, name: nullableString })
  .passthrough()
  .nullable()
  .optional();

export const exaPersonEntitySchema = z
  .object({
    type: z.literal("person"),
    id: nullableString,
    name: nullableString,
    firstName: nullableString,
    lastName: nullableString,
    location: nullableString,
    workHistory: z
      .array(
        z
          .object({
            title: nullableString,
            location: nullableString,
            dates: dateRangeSchema,
            company: idNameSchema,
          })
          .passthrough(),
      )
      .nullable()
      .optional(),
    educationHistory: z
      .array(
        z
          .object({
            degree: nullableString,
            dates: dateRangeSchema,
            institution: idNameSchema,
          })
          .passthrough(),
      )
      .nullable()
      .optional(),
  })
  .passthrough();

export const exaCompanyEntitySchema = z
  .object({
    id: nullableString,
    name: nullableString,
    foundedYear: nullableNumber,
    workforce: z
      .object({ total: nullableNumber })
      .passthrough()
      .nullable()
      .optional(),
    headquarters: z
      .object({
        address: nullableString,
        city: nullableString,
        postalCode: nullableString,
        country: nullableString,
      })
      .passthrough()
      .nullable()
      .optional(),
    financials: z
      .object({
        fundingTotal: nullableNumber,
        fundingLatestRound: z
          .object({
            name: nullableString,
            date: nullableString,
            amount: nullableNumber,
          })
          .passthrough()
          .nullable()
          .optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

function envelopeSchema(maximum: number) {
  return z
    .object({
      requestId: z.unknown().optional(),
      costDollars: z
        .object({ total: z.unknown().optional() })
        .passthrough()
        .nullable()
        .optional(),
      results: z
        .array(
          z
            .object({
              url: nullableString,
              title: nullableString,
              publishedDate: nullableString,
              entities: z.array(z.unknown()).nullable().optional(),
            })
            .passthrough(),
        )
        .max(maximum),
    })
    .passthrough();
}

const peopleEnvelopeSchema = envelopeSchema(exaPeopleSearchResultsMaximum);
const companyEnvelopeSchema = envelopeSchema(exaCompanySearchResultsMaximum);

type ExaFailure = Readonly<{
  errorCode: SourcingRunSearchErrorCode;
  retryable: boolean;
}>;

/** Status only: provider prose is neither logged nor reflected. Null is success. */
export function exaHttpFailure(status: number): ExaFailure | null {
  if (!Number.isInteger(status) || status < 100 || status > 599)
    return { errorCode: "provider_response_malformed", retryable: false };
  if (status >= 200 && status < 300) return null;
  switch (status) {
    case 400:
      return { errorCode: "provider_invalid_request", retryable: false };
    case 401:
      return { errorCode: "provider_authentication_failed", retryable: false };
    case 402:
      return { errorCode: "provider_credits_exhausted", retryable: false };
    case 403:
      return { errorCode: "provider_not_entitled", retryable: false };
    case 429:
      return { errorCode: "provider_rate_limited", retryable: true };
    default:
      return status >= 500
        ? { errorCode: "provider_unavailable", retryable: true }
        : { errorCode: "provider_response_malformed", retryable: false };
  }
}

/**
 * `Retry-After` in whole seconds (at most a day) as exact milliseconds. An
 * HTTP-date or any other form is unknown; the pacing gate, not this adapter,
 * owns spacing, so no jitter is added.
 */
export function readExaRetryAfterMs(headers: Headers): number | null {
  const raw = headers.get("retry-after");
  if (raw === null || !/^\d{1,6}$/u.test(raw)) return null;
  const seconds = Number(raw);
  return seconds <= 86_400 ? seconds * 1000 : null;
}

export function readExaRequestId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/u.test(value)
    ? value
    : null;
}

export function exaCostMicroUsd(total: unknown): number | null {
  return typeof total === "number" && Number.isFinite(total) && total >= 0
    ? Math.round(total * 1_000_000)
    : null;
}

export type ExaInterpretedResponse<Value> =
  | Readonly<{
      ok: true;
      value: Value;
      costMicroUsd: number | null;
      requestId: string | null;
    }>
  | Readonly<{
      ok: false;
      errorCode:
        "provider_response_malformed" | "provider_response_over_cardinality";
    }>;

function rangeOf(
  dates:
    | Readonly<{
        from?: string | null | undefined;
        to?: string | null | undefined;
      }>
    | null
    | undefined,
) {
  return dates === null || dates === undefined
    ? null
    : Object.freeze({ from: dates.from ?? null, to: dates.to ?? null });
}

function idNameOf(
  value:
    | Readonly<{
        id?: string | null | undefined;
        name?: string | null | undefined;
      }>
    | null
    | undefined,
) {
  return value === null || value === undefined
    ? null
    : Object.freeze({ id: value.id ?? null, name: value.name ?? null });
}

function personEntityOf(candidate: unknown): ExaPersonEntity | null {
  const parsed = exaPersonEntitySchema.safeParse(candidate);
  if (!parsed.success) return null;
  const entity = parsed.data;
  return Object.freeze({
    id: entity.id ?? null,
    name: entity.name ?? null,
    firstName: entity.firstName ?? null,
    lastName: entity.lastName ?? null,
    location: entity.location ?? null,
    workHistory: Object.freeze(
      (entity.workHistory ?? []).map((entry) =>
        Object.freeze({
          title: entry.title ?? null,
          location: entry.location ?? null,
          dates: rangeOf(entry.dates),
          company: idNameOf(entry.company),
        }),
      ),
    ),
    educationHistory: Object.freeze(
      (entity.educationHistory ?? []).map((entry) =>
        Object.freeze({
          degree: entry.degree ?? null,
          dates: rangeOf(entry.dates),
          institution: idNameOf(entry.institution),
        }),
      ),
    ),
  });
}

function companyOf(candidate: unknown): SourcingCompanyLookupCompany | null {
  const parsed = exaCompanyEntitySchema.safeParse(candidate);
  if (!parsed.success) return null;
  const entity = parsed.data;
  const round = entity.financials?.fundingLatestRound;
  const headquarters = entity.headquarters;
  return Object.freeze({
    providerCompanyId: entity.id ?? null,
    name: entity.name ?? null,
    foundedYear: entity.foundedYear ?? null,
    headcount: entity.workforce?.total ?? null,
    fundingTotalUsd: entity.financials?.fundingTotal ?? null,
    latestRound:
      round === null || round === undefined
        ? null
        : Object.freeze({
            name: round.name ?? null,
            date: round.date ?? null,
            amountUsd: round.amount ?? null,
          }),
    headquarters:
      headquarters === null || headquarters === undefined
        ? null
        : Object.freeze({
            address: headquarters.address ?? null,
            city: headquarters.city ?? null,
            postalCode: headquarters.postalCode ?? null,
            country: headquarters.country ?? null,
          }),
  });
}

function envelopeFailure(
  error: z.ZodError,
): "provider_response_malformed" | "provider_response_over_cardinality" {
  return error.issues.some(
    (issue) => issue.code === "too_big" && issue.path[0] === "results",
  )
    ? "provider_response_over_cardinality"
    : "provider_response_malformed";
}

/**
 * A result whose first entity is absent or fails the person schema yields
 * `entity: null` and the call still succeeds: the normalizer, not the
 * adapter, decides to quarantine it.
 */
export function interpretExaPeopleSearchResponse(
  body: unknown,
): ExaInterpretedResponse<readonly ExaSourcingRunSearchRow[]> {
  const parsed = peopleEnvelopeSchema.safeParse(body);
  if (!parsed.success)
    return { ok: false, errorCode: envelopeFailure(parsed.error) };
  const envelope = parsed.data;
  return {
    ok: true,
    value: Object.freeze(
      envelope.results.map((result) =>
        Object.freeze({
          url: result.url ?? null,
          title: result.title ?? null,
          publishedDate: result.publishedDate ?? null,
          entity: personEntityOf(result.entities?.[0]),
        }),
      ),
    ),
    costMicroUsd: exaCostMicroUsd(envelope.costDollars?.total),
    requestId: readExaRequestId(envelope.requestId),
  };
}

/** Results with no usable company entity are dropped: a lookup row is the entity. */
export function interpretExaCompanySearchResponse(
  body: unknown,
): ExaInterpretedResponse<readonly SourcingCompanyLookupCompany[]> {
  const parsed = companyEnvelopeSchema.safeParse(body);
  if (!parsed.success)
    return { ok: false, errorCode: envelopeFailure(parsed.error) };
  const envelope = parsed.data;
  return {
    ok: true,
    value: Object.freeze(
      envelope.results.flatMap((result) => {
        const company = companyOf(result.entities?.[0]);
        return company === null ? [] : [company];
      }),
    ),
    costMicroUsd: exaCostMicroUsd(envelope.costDollars?.total),
    requestId: readExaRequestId(envelope.requestId),
  };
}

/** Accepts a parsed 2xx answer, or fails one the contract could not read. */
export function exaOutcomeFromInterpreted<Value>(
  interpreted: ExaInterpretedResponse<Value>,
): ExaCallOutcome<Value> {
  if (!interpreted.ok)
    return {
      outcome: "failed",
      errorCode: interpreted.errorCode,
      retryable: false,
      dispatched: true,
      metadata: unknownExaCallMetadata,
    };
  return {
    outcome: "accepted",
    value: interpreted.value,
    metadata: {
      costMicroUsd: interpreted.costMicroUsd,
      requestId: interpreted.requestId,
      retryAfterMs: null,
    },
    dispatched: true,
  };
}

/** The failed outcome for a non-2xx status; null when the status is a success. */
export function exaOutcomeFromStatus(
  status: number,
  headers: Headers,
): ExaCallOutcome<never> | null {
  const failure = exaHttpFailure(status);
  if (failure === null) return null;
  return {
    outcome: "failed",
    ...failure,
    dispatched: true,
    metadata: {
      ...unknownExaCallMetadata,
      retryAfterMs: readExaRetryAfterMs(headers),
    },
  };
}
