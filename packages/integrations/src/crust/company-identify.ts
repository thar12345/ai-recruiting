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
 * F8 (PRO-258). `POST /company/identify`, the free half of the agent's
 * `resolve` tool. An owner-authorised, bounded, free probe against the real
 * account on 2026-09-19 (Ramp, Robinhood and a nonsense name; credits
 * unchanged 103.84 -> 103.84) pinned the wire shape this adapter parses,
 * correcting two assumptions the plan carried in from the deleted lane:
 *
 *   * the response is a **bare JSON array**, one entry per input name in
 *     request order -- `{matched_on, match_type, matches}` -- never an
 *     object envelope with a `results`/`identities` key;
 *   * the provider never reports an explicit "no match": even a garbage
 *     query name returned twenty-five fuzzy candidates, the best one at
 *     `confidence_score` 0.6. "No match" is therefore this adapter's own
 *     decision -- a confidence floor -- not a shape the wire ever carries.
 *     Ramp and Robinhood both matched at confidence 1.0; a nonsense name's
 *     best fuzzy candidate sat at 0.6, so a floor of 0.8 is the bound this
 *     adapter enforces before a match ever reaches the model as groundable.
 *
 * `fields` is sent as `null` (the default `basic_info` bundle the probe
 * observed) rather than a narrower explicit dot-path list: only the
 * default-bundle shape is proven against the real account, so this adapter
 * does not guess at unverified field paths.
 */

export const crustCompanyIdentifyUrl =
  "https://api.crustdata.com/company/identify" as const;

const crustCompanyIdentifyNamesMaximum = 25;
// The default basic_info bundle carries a full company description per
// match, and the probe returned twenty-five matches per name even for one
// bad query; twenty-five names at that width could be large.
const crustCompanyIdentifyResponseByteLimit = 8 * 1024 * 1024;
const crustCompanyIdentifyTimeoutMaximumMs = 10_000;
/** Below this, a fuzzy candidate is not offered to the model as groundable --
 * see the module comment for the probed evidence behind this bound. */
export const crustCompanyIdentifyConfidenceFloor = 0.8;
const crustCompanyIdentifyMatchesPerQuery = 3;

export const crustCompanyIdentifyRequestSchema = z
  .object({
    fields: z.null(),
    names: z
      .array(z.string().refine(isCanonicalWireLiteral))
      .min(1)
      .max(crustCompanyIdentifyNamesMaximum),
  })
  .strict();
export type CrustCompanyIdentifyRequest = z.output<
  typeof crustCompanyIdentifyRequestSchema
>;

// A live response carried one match (of fifty, across two queries) whose
// `basic_info.name` was `null`; the field is otherwise always a populated
// string. Accepting null/absent here, and dropping that match during
// projection below, keeps one nameless match from failing the whole
// response for every requested name.
const identifyMatchSchema = z
  .object({
    company_data: z
      .object({
        basic_info: z
          .object({
            crustdata_company_id: z.number().int().positive(),
            industries: z.array(z.string()).nullable().optional(),
            name: z.string().nullable().optional(),
            primary_domain: z.string().nullable().optional(),
          })
          .passthrough(),
        crustdata_company_id: z.number().int().positive(),
      })
      .passthrough(),
    confidence_score: z.number().min(0).max(1),
  })
  .passthrough();
type IdentifyMatch = z.infer<typeof identifyMatchSchema>;

/** A nameless match can never ground a company -- F8 overwrites the filter
 * value with the provider's own canonical name -- so it is dropped here
 * regardless of its confidence score, before the floor and top-three rules
 * ever see it, and it is never counted in `droppedCount` (a provider data
 * gap, never an offerable row the tool boundary is turning away). A named
 * match that fails the filter-value literal rule is a separate, counted
 * drop applied after the top-three slice below -- see
 * `packages/application/src/sourcing-chat-tools.ts`'s
 * `withoutUngroundableNames` for the shared rationale (PRO-299). */
function usableMatchName(match: IdentifyMatch): string | null {
  const name = match.company_data.basic_info.name;
  return typeof name === "string" && name.length > 0 ? name : null;
}

const identifyEntrySchema = z
  .object({
    matched_on: z.string(),
    match_type: z.string().optional(),
    matches: z.array(identifyMatchSchema).max(100),
  })
  .passthrough();

/** A bare JSON array -- see the module comment. */
const identifyResponseSchema = z.array(identifyEntrySchema).max(25);

export type CrustCompanyIdentifyMatch = Readonly<{
  companyId: number;
  confidence: number;
  domain: string | null;
  name: string;
}>;

export type CrustCompanyIdentifyResult = Readonly<{
  /** How many of the top-three-by-confidence candidates this query's own
   * result dropped for failing the filter-value literal rule (PRO-299),
   * counted here and never promoted from a fourth-ranked candidate -- the
   * answer is the same minus the offending row, never a weaker one. A
   * nameless match (see `usableMatchName`) is dropped earlier and stays
   * uncounted. */
  droppedCount: number;
  matches: readonly CrustCompanyIdentifyMatch[];
  query: string;
}>;

type Projection =
  | Readonly<{ ok: true; value: readonly CrustCompanyIdentifyResult[] }>
  | Readonly<{ ok: false; errorCode: "provider_response_malformed" }>;

/**
 * Projects the raw envelope to the closed, top-three-by-confidence shape a
 * resolve tool result carries. A name that failed
 * `crustCompanyIdentifyRequestSchema`'s literal check never reached the
 * request, so every entry here answers a name the request actually sent.
 * The probe confirmed the provider echoes entries positionally, one per
 * requested name in request order; a response whose length disagrees with
 * the request is malformed rather than guessed at.
 */
export function parseCrustCompanyIdentifyResponse(
  body: unknown,
  requestedNames: readonly string[],
): Projection {
  const parsed = identifyResponseSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, errorCode: "provider_response_malformed" };
  }
  if (parsed.data.length !== requestedNames.length) {
    return { ok: false, errorCode: "provider_response_malformed" };
  }

  const results: CrustCompanyIdentifyResult[] = [];
  for (const [index, name] of requestedNames.entries()) {
    const entry = parsed.data[index];
    if (entry === undefined) {
      return { ok: false, errorCode: "provider_response_malformed" };
    }
    const candidates = entry.matches
      .flatMap((match) => {
        const matchName = usableMatchName(match);
        return matchName === null ? [] : [{ match, matchName }];
      })
      .filter(
        ({ match }) =>
          match.confidence_score >= crustCompanyIdentifyConfidenceFloor,
      )
      .sort(
        (left, right) =>
          right.match.confidence_score - left.match.confidence_score,
      )
      .slice(0, crustCompanyIdentifyMatchesPerQuery);
    // PRO-299: a top-three candidate whose canonical name fails the
    // filter-value literal rule is dropped and counted here, never rewritten
    // and never promoted from a fourth-ranked candidate -- see
    // `usableMatchName`'s comment and
    // `packages/application/src/sourcing-chat-tools.ts`'s
    // `withoutUngroundableNames` for the shared rationale.
    let droppedCount = 0;
    const groundable = candidates.filter(({ matchName }) => {
      if (isCanonicalWireLiteral(matchName)) return true;
      droppedCount += 1;
      return false;
    });
    results.push(
      Object.freeze({
        droppedCount,
        matches: Object.freeze(
          groundable.map(({ match, matchName }) =>
            Object.freeze({
              companyId: match.company_data.crustdata_company_id,
              confidence: match.confidence_score,
              domain: match.company_data.basic_info.primary_domain ?? null,
              name: matchName,
            }),
          ),
        ),
        query: name,
      }),
    );
  }
  return { ok: true, value: results };
}

/**
 * What a caller may learn about a named candidate beyond the chat projection
 * above, which drops `industries`: the manual company-history probe reads only
 * their count, and the market headcount backfill stores the names. A candidate
 * never carries its own name.
 */
export type CrustCompanyIdentifyCandidateShape = Readonly<{
  companyId: number;
  confidence: number;
  /** `basic_info.primary_domain` as reported, for an in-process comparison. */
  domain: string | null;
  /** `basic_info.industries` as reported, untrimmed; null when absent. */
  industries: readonly string[] | null;
  industryCount: number | null;
}>;

function candidateShapes(
  body: unknown,
): readonly CrustCompanyIdentifyCandidateShape[] {
  const parsed = identifyResponseSchema.safeParse(body);
  if (!parsed.success) return [];
  return parsed.data.flatMap((entry) =>
    entry.matches.flatMap((match) =>
      usableMatchName(match) === null
        ? []
        : [
            {
              companyId: match.company_data.crustdata_company_id,
              confidence: match.confidence_score,
              domain: match.company_data.basic_info.primary_domain ?? null,
              industries: match.company_data.basic_info.industries ?? null,
              industryCount:
                match.company_data.basic_info.industries?.length ?? null,
            },
          ],
    ),
  );
}

export type CrustCompanyIdentifyOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  /** Called once with every named candidate of an accepted answer. A throw
   * here never changes the outcome. */
  observeCandidates?: (
    shapes: readonly CrustCompanyIdentifyCandidateShape[],
  ) => void;
}>;

export type CrustCompanyIdentifyOutcome =
  | Readonly<{
      outcome: "accepted";
      value: readonly CrustCompanyIdentifyResult[];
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

export interface CrustCompanyIdentifyPort {
  readonly provider: "crust";
  readonly identify: (
    names: readonly string[],
    context: ProfessionalSearchCallContext,
  ) => Promise<CrustCompanyIdentifyOutcome>;
}

const unknownMetadata: ProfessionalSearchMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableCompanyIdentify: CrustCompanyIdentifyPort =
  Object.freeze({
    provider: "crust",
    identify: async (): Promise<CrustCompanyIdentifyOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: unknownMetadata,
    }),
  });

/**
 * Fixed-origin `/company/identify` for one frozen name list. Never retries,
 * pages or widens the request; the caller owns durable admission and the
 * per-turn cap on how many resolve calls a chat turn may make.
 */
export function createCrustCompanyIdentify(
  options: CrustCompanyIdentifyOptions,
): CrustCompanyIdentifyPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableCompanyIdentify;
  const port: CrustCompanyIdentifyPort = {
    provider: "crust",
    async identify(names, context): Promise<CrustCompanyIdentifyOutcome> {
      const canonicalNames = names.filter((name) =>
        isCanonicalWireLiteral(name),
      );
      const parsedRequest = crustCompanyIdentifyRequestSchema.safeParse({
        fields: null,
        names: canonicalNames,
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
          startedAt + crustCompanyIdentifyTimeoutMaximumMs,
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
          options.fetchApi(crustCompanyIdentifyUrl, {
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
                crustCompanyIdentifyResponseByteLimit,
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
        const projected = parseCrustCompanyIdentifyResponse(
          body,
          canonicalNames,
        );
        if (!projected.ok) {
          return {
            outcome: "failed",
            errorCode: projected.errorCode,
            dispatched: true,
            metadata: receiptMetadata,
          };
        }
        try {
          options.observeCandidates?.(candidateShapes(body));
        } catch {
          // Observation cannot turn an accepted answer into a failure.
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
