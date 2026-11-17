import type {
  ExaCallOutcome,
  ExaPersonEntity,
  ExaSourcingRunSearchRow,
  SourcingCompanyLookupCompany,
  SourcingRunSearchErrorCode,
} from "@provena/application";
import {
  boundSourcingCompanyDescription,
  unknownExaCallMetadata,
  zodIssuesToFailureIssues,
} from "@provena/application";
import { z } from "zod";
import { normalizePublicSourceUrl } from "@provena/domain";

/**
 * Pure wire contract for Exa `POST /search`, shared with the testkit fakes, so
 * it carries no `server-only` import, transport or credential access.
 *
 * Shapes follow owner-authorised live calls (`category: "people"` and
 * `category: "company"`): each result carries `id`, `title`, `url`, `image` and
 * a one-element `entities`, whose entity holds `id`, `type` and `version` with
 * every attribute under `properties`. A result with no `entities` is still a
 * row with `entity: null`, never a failed call. A people request also asks for
 * `contents.text`, which adds a markdown `text` to each result (a heading with
 * the person's name, then sections such as About, Experience and Education) at
 * no reported extra charge and leaves `entities` as it was; a company request
 * asks for no contents, since the entity already carries `description`.
 */

export const exaSearchUrl = "https://api.exa.ai/search" as const;

/** A people search of 100 rows with full work history is well under this. */
export const exaSearchResponseByteLimit = 8 * 1024 * 1024;

export const exaPeopleSearchResultsMaximum = 100;
export const exaCompanySearchResultsMaximum = 10;

/** The most profile text one people result may carry, in characters. */
export const exaPeopleSearchTextMaximumCharacters = 12_000;

/**
 * Only these four keys are ever sent: no `type` or filters, and `contents`
 * holds exactly the text bound below and nothing else (no highlights, summary,
 * crawl or subpage option).
 */
export const exaPeopleSearchRequestSchema = z
  .object({
    query: z.string().min(1).max(500),
    category: z.literal("people"),
    numResults: z.number().int().min(1).max(exaPeopleSearchResultsMaximum),
    contents: z
      .object({
        text: z
          .object({
            maxCharacters: z.literal(exaPeopleSearchTextMaximumCharacters),
          })
          .strict(),
      })
      .strict(),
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

/**
 * Exa nests every entity attribute under `entities[0].properties`; only `id`,
 * `type` and `version` sit at the top. There is deliberately no fallback to a
 * flat entity: a response without `properties` is a shape change and fails the
 * call rather than yielding empty rows.
 */
const personPropertiesSchema = z
  .object({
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

export const exaPersonEntitySchema = z
  .object({
    type: z.literal("person"),
    id: nullableString,
    properties: personPropertiesSchema,
  })
  .passthrough();

const companyPropertiesSchema = z
  .object({
    name: nullableString,
    // Read leniently: a description of another type is absent, never a failed
    // lookup.
    description: z.unknown().optional(),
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

export const exaCompanyEntitySchema = z
  .object({
    type: z.literal("company"),
    id: nullableString,
    properties: companyPropertiesSchema,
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
              // Read leniently: an image or text of another type is none,
              // never a failed search.
              image: z.unknown().optional(),
              text: z.unknown().optional(),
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

/**
 * One schema failure in a response body: the zod issue code and the field path
 * (keys from the schema and array indices), first ten only. Never a value,
 * since a body holds provider data, so it can be logged.
 */
export type ExaResponseIssue = Readonly<{ code: string; path: string }>;

export type ExaInterpretedResponse<Value> =
  | Readonly<{
      ok: true;
      value: Value;
      costMicroUsd: number | null;
      requestId: string | null;
      /** Results left out because their entity failed its schema. */
      droppedCount: number;
      /** Why those results were left out; empty when none were. */
      issues: readonly ExaResponseIssue[];
    }>
  | Readonly<{
      ok: false;
      errorCode:
        "provider_response_malformed" | "provider_response_over_cardinality";
      issues: readonly ExaResponseIssue[];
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

function personEntityOf(
  entity: z.output<typeof exaPersonEntitySchema>,
): ExaPersonEntity {
  const properties = entity.properties;
  return Object.freeze({
    id: entity.id ?? null,
    name: properties.name ?? null,
    firstName: properties.firstName ?? null,
    lastName: properties.lastName ?? null,
    location: properties.location ?? null,
    workHistory: Object.freeze(
      (properties.workHistory ?? []).map((entry) =>
        Object.freeze({
          title: entry.title ?? null,
          location: entry.location ?? null,
          dates: rangeOf(entry.dates),
          company: idNameOf(entry.company),
        }),
      ),
    ),
    educationHistory: Object.freeze(
      (properties.educationHistory ?? []).map((entry) =>
        Object.freeze({
          degree: entry.degree ?? null,
          dates: rangeOf(entry.dates),
          institution: idNameOf(entry.institution),
        }),
      ),
    ),
  });
}

function companyOf(
  entity: z.output<typeof exaCompanyEntitySchema>,
): SourcingCompanyLookupCompany {
  const properties = entity.properties;
  const round = properties.financials?.fundingLatestRound;
  const headquarters = properties.headquarters;
  return Object.freeze({
    providerCompanyId: entity.id ?? null,
    name: properties.name ?? null,
    description: boundSourcingCompanyDescription(
      typeof properties.description === "string"
        ? properties.description
        : null,
    ),
    foundedYear: properties.foundedYear ?? null,
    headcount: properties.workforce?.total ?? null,
    fundingTotalUsd: properties.financials?.fundingTotal ?? null,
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

function envelopeFailure(error: z.ZodError): ExaInterpretedResponse<never> {
  return Object.freeze({
    ok: false,
    errorCode: error.issues.some(
      (issue) => issue.code === "too_big" && issue.path[0] === "results",
    )
      ? "provider_response_over_cardinality"
      : "provider_response_malformed",
    issues: zodIssuesToFailureIssues(error.issues),
  });
}

type IssueAtPath = Readonly<{ code: string; path: readonly PropertyKey[] }>;

/** An entity's issues with the path of the result that holds it. */
function entityIssues(
  resultIndex: number,
  error: z.ZodError,
): readonly IssueAtPath[] {
  return error.issues.map((issue) => ({
    code: issue.code,
    path: ["results", resultIndex, "entities", 0, ...issue.path],
  }));
}

function malformed(
  issues: readonly IssueAtPath[],
): ExaInterpretedResponse<never> {
  return Object.freeze({
    ok: false,
    errorCode: "provider_response_malformed",
    issues: zodIssuesToFailureIssues(issues),
  });
}

/**
 * A result with no `entities` yields `entity: null` and the call still
 * succeeds: the normalizer, not the adapter, decides to quarantine it. A
 * result whose first entity is present but fails the person schema (a flat
 * entity, a wrong `type`, a wrongly typed field) fails the whole call as
 * malformed, so a shape change is never read as empty rows.
 */
export function interpretExaPeopleSearchResponse(
  body: unknown,
): ExaInterpretedResponse<readonly ExaSourcingRunSearchRow[]> {
  const parsed = peopleEnvelopeSchema.safeParse(body);
  if (!parsed.success) return envelopeFailure(parsed.error);
  const envelope = parsed.data;
  const rows: ExaSourcingRunSearchRow[] = [];
  for (const [index, result] of envelope.results.entries()) {
    const candidate = result.entities?.[0];
    let entity: ExaPersonEntity | null = null;
    if (candidate !== undefined && candidate !== null) {
      const entityParsed = exaPersonEntitySchema.safeParse(candidate);
      if (!entityParsed.success)
        return malformed(entityIssues(index, entityParsed.error));
      entity = personEntityOf(entityParsed.data);
    }
    rows.push(
      Object.freeze({
        url: result.url ?? null,
        title: result.title ?? null,
        publishedDate: result.publishedDate ?? null,
        entity,
        image: typeof result.image === "string" ? result.image : null,
        text: typeof result.text === "string" ? result.text : null,
      }),
    );
  }
  return {
    ok: true,
    value: Object.freeze(rows),
    costMicroUsd: exaCostMicroUsd(envelope.costDollars?.total),
    requestId: readExaRequestId(envelope.requestId),
    droppedCount: 0,
    issues: [],
  };
}

/**
 * A result with no `entities` is skipped, since a lookup row is the entity. A
 * present entity that fails the company schema drops its result alone, never
 * partly read, and is counted in `droppedCount`, so one odd company does not
 * discard the rest of a paid answer. When entities were present and none
 * parsed, the call fails as malformed: that is a shape change, never an empty
 * answer.
 */
export function interpretExaCompanySearchResponse(
  body: unknown,
): ExaInterpretedResponse<readonly SourcingCompanyLookupCompany[]> {
  const parsed = companyEnvelopeSchema.safeParse(body);
  if (!parsed.success) return envelopeFailure(parsed.error);
  const envelope = parsed.data;
  const companies: SourcingCompanyLookupCompany[] = [];
  const droppedIssues: IssueAtPath[] = [];
  let droppedCount = 0;
  for (const [index, result] of envelope.results.entries()) {
    const candidate = result.entities?.[0];
    if (candidate === undefined || candidate === null) continue;
    const entityParsed = exaCompanyEntitySchema.safeParse(candidate);
    if (!entityParsed.success) {
      droppedCount += 1;
      droppedIssues.push(...entityIssues(index, entityParsed.error));
      continue;
    }
    const logoUrl =
      typeof result.image === "string"
        ? normalizePublicSourceUrl(result.image)
        : null;
    companies.push(
      Object.freeze({
        ...companyOf(entityParsed.data),
        ...(logoUrl === null ? {} : { logoUrl }),
        website: result.url ?? null,
      }),
    );
  }
  if (droppedCount > 0 && companies.length === 0)
    return malformed(droppedIssues);
  return {
    ok: true,
    value: Object.freeze(companies),
    costMicroUsd: exaCostMicroUsd(envelope.costDollars?.total),
    requestId: readExaRequestId(envelope.requestId),
    droppedCount,
    issues: zodIssuesToFailureIssues(droppedIssues),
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
    ...(interpreted.droppedCount > 0
      ? { droppedCount: interpreted.droppedCount }
      : {}),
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
