import "server-only";

import { z } from "zod";

import { isCanonicalWireLiteral } from "@provena/contracts";

import { crustCompanyApiVersion } from "./company-facts.ts";
import {
  crustProfessionalSearchHttpFailure,
  type ProfessionalSearchCallContext,
  type ProfessionalSearchErrorCode,
  type ProfessionalSearchMetadata,
} from "./professional-search-contract.ts";
import {
  BodySizeLimitError,
  DeadlineError,
  MalformedBodyError,
  readJson,
} from "./http.ts";
import { crustEnforcedCooldownMs, readCrustMetadata } from "./metadata.ts";

/**
 * F8 (PRO-258). `POST /person/search/autocomplete` and
 * `POST /company/search/autocomplete`, the second half of the `resolve`
 * tool: every non-company kind. Re-cut from the deleted lane's
 * `git show 29ff025d^1:packages/integrations/src/crust/strategy-autocomplete.ts`
 * without its `@provena/application`/`@provena/contracts` strategy imports.
 *
 * The 2026-09-19 owner-authorised probe that pinned this response's shape ran
 * through the vendor's MCP wrapper, which reshapes what it returns; it was
 * read as a **bare JSON array of strings**. A direct HTTP call against the
 * raw API (2026-09-21, free, `x-credits-used: 0`) shows the wrapper was
 * wrong: the real response is the envelope `{ suggestions: [{ value:
 * string }, ...] }`, confirmed for a person-endpoint city field and a
 * person-endpoint title field. This adapter parses that envelope; see
 * `parseCrustSearchAutocompleteResponse`. The one field the plan named for
 * `investor`, `funding.investors`, answered empty for both a real query and
 * an empty one on the company endpoint under the wrapper; this account may
 * not index it for autocomplete, so `investor` is wired correctly but is
 * expected to degrade to an honest empty result rather than ever being
 * assumed to work. The company endpoint's own envelope shape has not been
 * re-confirmed against the raw API and is assumed identical.
 *
 * F10 (PRO-260) adds `explore`, the `explore_values` tool's one call: the same
 * endpoint accepts an empty `query` and returns the field's most common
 * values by frequency, confirmed by a second owner-authorised, bounded, free
 * probe (2026-09-19, via the vendor's MCP wrapper, 0 credits). Unlike
 * `suggest`, `explore` takes the wire field path directly rather than the
 * closed `resolve`-kind vocabulary -- the caller
 * (`apps/workflows/src/lib/sourcing-chat-explore.ts`) maps the field catalog's
 * own `providerPath` before calling in, because the explorable field set (18
 * catalog keys) is wider than and differently shaped from the seven
 * `resolve` kinds. `suggest`'s own behaviour, request shape and tests are
 * unchanged; both functions now share one private dispatch helper.
 */

export const crustPersonSearchAutocompleteUrl =
  "https://api.crustdata.com/person/search/autocomplete" as const;
export const crustCompanySearchAutocompleteUrl =
  "https://api.crustdata.com/company/search/autocomplete" as const;

/** The closed field labels the `resolve` tool's kinds map onto. `location`
 * fans out to the three `person_*` labels; every other kind is exactly one
 * of these. `investor` is the sole company-scoped label -- see the module
 * comment for why it is expected to answer empty on this account. */
export const crustSearchAutocompleteFields = Object.freeze([
  "title",
  "industry",
  "school",
  "skill",
  "investor",
  "person_city",
  "person_region",
  "person_country",
] as const);
export type CrustSearchAutocompleteField =
  (typeof crustSearchAutocompleteFields)[number];

const wirePathByField: Readonly<Record<CrustSearchAutocompleteField, string>> =
  Object.freeze({
    industry: "experience.employment_details.current.company_industries",
    investor: "funding.investors",
    person_city: "basic_profile.location.city",
    person_country: "basic_profile.location.country",
    person_region: "basic_profile.location.state",
    school: "education.schools.school",
    skill: "skills.professional_network_skills",
    title: "experience.employment_details.current.title",
  });

const companyScopedFields: ReadonlySet<CrustSearchAutocompleteField> = new Set([
  "investor",
]);

const crustSearchAutocompleteLimit = 10;
const crustSearchAutocompleteResponseByteLimit = 65_536;
const crustSearchAutocompleteTimeoutMaximumMs = 10_000;

export const crustSearchAutocompleteRequestSchema = z
  .object({
    field: z.string().min(1),
    limit: z.literal(crustSearchAutocompleteLimit),
    query: z.string().refine(isCanonicalWireLiteral),
  })
  .strict();
export type CrustSearchAutocompleteRequest = z.output<
  typeof crustSearchAutocompleteRequestSchema
>;

/** F10 (PRO-260). `explore_values`'s own request shape: a higher limit (the
 * tool reads a field's most common values, not a short suggestion list) and,
 * unlike `suggest`, an empty `query` is legal -- it is what asks for the
 * unscoped most-common-values answer. */
const crustExploreValuesLimit = 25;

export const crustExploreValuesRequestSchema = z
  .object({
    field: z.string().min(1),
    limit: z.literal(crustExploreValuesLimit),
    query: z
      .string()
      .refine((value) => value === "" || isCanonicalWireLiteral(value)),
  })
  .strict();
export type CrustExploreValuesRequest = z.output<
  typeof crustExploreValuesRequestSchema
>;

/** The `{ suggestions: [{ value }, ...] }` envelope -- see the module
 * comment. A bare array is refused rather than accepted alongside it: no
 * raw-API evidence has ever shown one, and silently tolerating both shapes
 * would hide a future real shape change behind an accepted-but-wrong parse. */
const autocompleteEntrySchema = z.object({ value: z.string() }).passthrough();
const autocompleteResponseSchema = z
  .object({ suggestions: z.array(autocompleteEntrySchema).max(100) })
  .passthrough();

type Projection =
  | Readonly<{ ok: true; value: readonly string[] }>
  | Readonly<{ ok: false; errorCode: "provider_response_malformed" }>;

export function parseCrustSearchAutocompleteResponse(
  body: unknown,
): Projection {
  const parsed = autocompleteResponseSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, errorCode: "provider_response_malformed" };
  }
  return {
    ok: true,
    value: Object.freeze([
      ...new Set(parsed.data.suggestions.map((entry) => entry.value)),
    ]),
  };
}

export type CrustSearchAutocompleteOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
}>;

export type CrustSearchAutocompleteOutcome =
  | Readonly<{
      outcome: "accepted";
      value: readonly string[];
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

export interface CrustSearchAutocompletePort {
  readonly provider: "crust";
  /** One fixed-origin request for one field and one query. */
  readonly suggest: (
    field: CrustSearchAutocompleteField,
    query: string,
    context: ProfessionalSearchCallContext,
  ) => Promise<CrustSearchAutocompleteOutcome>;
  /** F10 (PRO-260). One fixed-origin request against the person endpoint for
   * an already-resolved wire field path and an empty-or-real query; the
   * caller (`sourcing-chat-explore.ts`) maps the field catalog's own
   * `providerPath` before calling in, so no closed field vocabulary lives
   * here the way `suggest`'s `wirePathByField` does for `resolve`. */
  readonly explore: (
    request: Readonly<{ fieldPath: string; query: string }>,
    context: ProfessionalSearchCallContext,
  ) => Promise<CrustSearchAutocompleteOutcome>;
}

const unknownMetadata: ProfessionalSearchMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

const notConfigured: CrustSearchAutocompleteOutcome = Object.freeze({
  outcome: "failed",
  errorCode: "provider_not_configured",
  dispatched: false,
  metadata: unknownMetadata,
});

export const unavailableSearchAutocomplete: CrustSearchAutocompletePort =
  Object.freeze({
    provider: "crust",
    suggest: async (): Promise<CrustSearchAutocompleteOutcome> => notConfigured,
    explore: async (): Promise<CrustSearchAutocompleteOutcome> => notConfigured,
  });

/**
 * The HTTP mechanics shared by `suggest` and `explore`: fixed-origin,
 * fixed-deadline, never retries, pages or widens the request. A 400 the
 * account returns for an unproven field or query is reported through the
 * ordinary `provider_invalid_request` failure path rather than thrown, so a
 * caller sees one more failed outcome instead of a turn crash.
 */
async function dispatchAutocompleteRequest(
  options: CrustSearchAutocompleteOptions,
  apiKey: string,
  url: string,
  requestBody: Readonly<{ field: string; limit: number; query: string }>,
  context: ProfessionalSearchCallContext,
  responseByteLimit: number,
): Promise<CrustSearchAutocompleteOutcome> {
  const now = options.now ?? Date.now;
  const startedAt = now();
  const suppliedDeadline =
    context.deadline instanceof Date ? context.deadline.valueOf() : Number.NaN;
  const duration =
    Math.min(
      startedAt + crustSearchAutocompleteTimeoutMaximumMs,
      suppliedDeadline,
    ) - startedAt;
  if (
    !Number.isFinite(startedAt) ||
    !Number.isFinite(duration) ||
    duration <= 0
  ) {
    return {
      outcome: "failed",
      errorCode: "provider_timeout",
      dispatched: false,
      metadata: unknownMetadata,
    };
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DeadlineError());
    }, duration);
  });
  let receiptMetadata: ProfessionalSearchMetadata = unknownMetadata;
  try {
    const response = await Promise.race([
      options.fetchApi(url, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-api-version": crustCompanyApiVersion,
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      }),
      timeout,
    ]);
    const observed = readCrustMetadata(response.headers, 0);
    const creditsUsedMilli =
      observed.creditsUsed === null
        ? null
        : Math.ceil(observed.creditsUsed * 1_000);
    receiptMetadata = {
      creditsUsedMilli:
        creditsUsedMilli !== null && Number.isSafeInteger(creditsUsedMilli)
          ? creditsUsedMilli
          : null,
      privateRequestId: null,
      rateRemaining: observed.rateRemaining,
      retryAfterMs: crustEnforcedCooldownMs(observed, response.status),
    };
    let body: unknown = undefined;
    const contentType = response.headers.get("content-type");
    if (response.ok || response.status === 403) {
      if (
        response.ok &&
        (contentType === null ||
          !/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/iu.test(
            contentType,
          ))
      ) {
        void response.body?.cancel().catch(() => undefined);
        return {
          outcome: "failed",
          errorCode: "provider_response_malformed",
          dispatched: true,
          metadata: receiptMetadata,
        };
      }
      try {
        body = await Promise.race([
          readJson(response, controller.signal, responseByteLimit),
          timeout,
        ]);
      } catch (error) {
        if (!response.ok) body = undefined;
        else throw error;
      }
    } else {
      void response.body?.cancel().catch(() => undefined);
    }
    const httpFailure = crustProfessionalSearchHttpFailure(
      response.status,
      body,
    );
    if (httpFailure) {
      return {
        outcome: "failed",
        errorCode: httpFailure,
        dispatched: true,
        metadata: receiptMetadata,
      };
    }
    // A free endpoint that reports nonzero credits invalidates the answer
    // rather than being trusted as a successful free call.
    if ((receiptMetadata.creditsUsedMilli ?? 0) > 0) {
      return {
        outcome: "failed",
        errorCode: "provider_response_malformed",
        dispatched: true,
        metadata: receiptMetadata,
      };
    }
    const projected = parseCrustSearchAutocompleteResponse(body);
    if (!projected.ok) {
      return {
        outcome: "failed",
        errorCode: projected.errorCode,
        dispatched: true,
        metadata: receiptMetadata,
      };
    }
    return {
      outcome: "accepted",
      dispatched: true,
      metadata: receiptMetadata,
      value: projected.value,
    };
  } catch (error) {
    if (error instanceof BodySizeLimitError) {
      return {
        outcome: "failed",
        errorCode: "provider_response_oversized",
        dispatched: true,
        metadata: receiptMetadata,
      };
    }
    if (error instanceof MalformedBodyError) {
      return {
        outcome: "failed",
        errorCode: "provider_response_malformed",
        dispatched: true,
        metadata: receiptMetadata,
      };
    }
    return {
      outcome: "ambiguous",
      errorCode:
        controller.signal.aborted || error instanceof DeadlineError
          ? "provider_timeout"
          : "provider_unavailable",
      dispatched: true,
      metadata: receiptMetadata,
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * Fixed-origin autocomplete for one field and one query. Never retries,
 * pages or widens the request; the caller owns durable admission and the
 * per-turn cap on how many resolve calls a chat turn may make. A 400 the
 * account returns for an unproven field is reported through the ordinary
 * `provider_invalid_request` failure path rather than thrown, so the tool
 * executor sees it as one more `unavailable` result instead of a turn crash.
 */
export function createCrustSearchAutocomplete(
  options: CrustSearchAutocompleteOptions,
): CrustSearchAutocompletePort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableSearchAutocomplete;
  const port: CrustSearchAutocompletePort = {
    provider: "crust",
    async suggest(
      field,
      query,
      context,
    ): Promise<CrustSearchAutocompleteOutcome> {
      const parsedRequest = crustSearchAutocompleteRequestSchema.safeParse({
        field: wirePathByField[field],
        limit: crustSearchAutocompleteLimit,
        query,
      });
      if (!parsedRequest.success) {
        return {
          outcome: "failed",
          errorCode: "provider_invalid_request",
          dispatched: false,
          metadata: unknownMetadata,
        };
      }
      const url = companyScopedFields.has(field)
        ? crustCompanySearchAutocompleteUrl
        : crustPersonSearchAutocompleteUrl;
      return dispatchAutocompleteRequest(
        options,
        apiKey,
        url,
        parsedRequest.data,
        context,
        crustSearchAutocompleteResponseByteLimit,
      );
    },
    async explore(request, context): Promise<CrustSearchAutocompleteOutcome> {
      const parsedRequest = crustExploreValuesRequestSchema.safeParse({
        field: request.fieldPath,
        limit: crustExploreValuesLimit,
        query: request.query,
      });
      if (!parsedRequest.success) {
        return {
          outcome: "failed",
          errorCode: "provider_invalid_request",
          dispatched: false,
          metadata: unknownMetadata,
        };
      }
      // Every explorable field is a person-scoped catalog row -- see
      // `sourcingExplorableFieldKeys`'s own doc comment -- so `explore` never
      // needs `suggest`'s company-scoped routing.
      return dispatchAutocompleteRequest(
        options,
        apiKey,
        crustPersonSearchAutocompleteUrl,
        parsedRequest.data,
        context,
        crustSearchAutocompleteResponseByteLimit,
      );
    },
  };
  return Object.freeze(port);
}
