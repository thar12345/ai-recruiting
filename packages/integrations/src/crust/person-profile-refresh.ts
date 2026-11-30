import "server-only";

import type {
  PersonProfileRefreshCallContext,
  PersonProfileRefreshFetchOutcome,
  PersonProfileRefreshProviderPort,
} from "@provena/application";

import {
  createCrustPersonEnrich,
  type CrustPersonEnrichErrorCode,
} from "./person-enrich.ts";

export type CrustPersonProfileRefreshOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
}>;

/** Fails closed: nothing is sent, so nothing is charged and the request is released to try again. */
export const unavailableCrustPersonProfileRefresh: PersonProfileRefreshProviderPort =
  Object.freeze({
    refresh: async (): Promise<PersonProfileRefreshFetchOutcome> =>
      Object.freeze({
        errorCode: "provider_not_configured" as const,
        outcome: "refused" as const,
        retryAfterMs: null,
      }),
  });

/**
 * Answers that arrive with a body Crustdata made but this adapter cannot read, or that name more than one
 * person. They were charged, whatever the headers say.
 */
const chargedCodes: ReadonlySet<CrustPersonEnrichErrorCode> = new Set([
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
  "provider_identity_ambiguous",
]);

/**
 * One person looked up again by canonical LinkedIn URL through the Crustdata person enrich, at the
 * reviewed `profile` projection the search stores. The caller settles each answer differently, so they are
 * kept apart:
 *
 *   * `matched`: one person, confidence 1, with the object Crustdata answered and the credits it reported.
 *   * `not_found` and `redacted`: no profile for the URL.
 *   * `refused`: nothing was sent, or the provider answered with an error that reported no charge, with the
 *     cooldown the answer carried. The request is released to be tried again.
 *   * `failed`: an error that reported a charge, an answer this adapter cannot read, or several people.
 *   * `ambiguous`: a call that may have been charged and whose answer nobody could read.
 *
 * It never retries, and the profile it returns is read by the sourcing normaliser alone.
 */
export function createCrustPersonProfileRefresh(
  options: CrustPersonProfileRefreshOptions,
): PersonProfileRefreshProviderPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableCrustPersonProfileRefresh;
  const enrich = createCrustPersonEnrich({
    apiKey,
    fetchApi: options.fetchApi,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.random === undefined ? {} : { random: options.random }),
  });
  return Object.freeze({
    async refresh(
      linkedinUrl: string,
      context: PersonProfileRefreshCallContext,
    ): Promise<PersonProfileRefreshFetchOutcome> {
      const answer = await enrich.enrich(
        { phase: "profile", profileUrl: linkedinUrl },
        context,
      );
      switch (answer.outcome) {
        case "accepted": {
          const creditsUsedMilli = answer.metadata.creditsUsedMilli;
          if (answer.value.matchStatus === "matched") {
            return Object.freeze({
              creditsUsedMilli,
              outcome: "matched" as const,
              personData: answer.value.personData,
            });
          }
          return Object.freeze({
            creditsUsedMilli,
            outcome: answer.value.matchStatus,
          });
        }
        case "ambiguous":
          return Object.freeze({
            creditsUsedMilli: answer.metadata.creditsUsedMilli,
            errorCode: answer.errorCode,
            outcome: "ambiguous" as const,
          });
        case "failed": {
          const credits = answer.metadata.creditsUsedMilli;
          if (
            answer.dispatched &&
            (chargedCodes.has(answer.errorCode) ||
              (credits !== null && credits > 0))
          ) {
            return Object.freeze({
              creditsUsedMilli: credits,
              errorCode: answer.errorCode,
              outcome: "failed" as const,
            });
          }
          return Object.freeze({
            errorCode: answer.errorCode,
            outcome: "refused" as const,
            retryAfterMs: answer.metadata.retryAfterMs,
          });
        }
      }
    },
  });
}
