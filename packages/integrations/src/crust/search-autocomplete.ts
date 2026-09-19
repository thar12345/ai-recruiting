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
 * The same owner-authorised probe (2026-09-19, credits unchanged) corrected
 * the deleted lane's own assumption about this response: it is a **bare JSON
 * array of strings**, confirmed for title, industry, city, region, country,
 * school and skill fields on the person endpoint and for an industries field
 * on the company endpoint -- never `{suggestions: [{value}]}`. The one field
 * the plan named for `investor`, `funding.investors`, answered empty for both
 * a real query and an empty one on the company endpoint; this account may not
 * index it for autocomplete, so `investor` is wired correctly but is expected
 * to degrade to an honest empty result rather than ever being assumed to work.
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

/** A bare JSON array of strings -- see the module comment. */
const autocompleteResponseSchema = z.array(z.string()).max(100);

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
    value: Object.freeze([...new Set(parsed.data)]),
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
}

const unknownMetadata: ProfessionalSearchMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableSearchAutocomplete: CrustSearchAutocompletePort =
  Object.freeze({
    provider: "crust",
    suggest: async (): Promise<CrustSearchAutocompleteOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: unknownMetadata,
    }),
  });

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
      const now = options.now ?? Date.now;
      const startedAt = now();
      const suppliedDeadline =
        context.deadline instanceof Date
          ? context.deadline.valueOf()
          : Number.NaN;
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
        const url = companyScopedFields.has(field)
          ? crustCompanySearchAutocompleteUrl
          : crustPersonSearchAutocompleteUrl;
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
            body: JSON.stringify(parsedRequest.data),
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
              readJson(
                response,
                controller.signal,
                crustSearchAutocompleteResponseByteLimit,
              ),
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
        // A free endpoint that reports nonzero credits invalidates the
        // answer rather than being trusted as a successful free call.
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
    },
  };
  return Object.freeze(port);
}
