import "server-only";

import type {
  SourcingCompanyLookupPort,
  SourcingCompanyLookupRequest,
  SourcingRunSearchCallContext,
} from "@provena/application";
import {
  unavailableSourcingCompanyLookup,
  unknownExaCallMetadata,
} from "@provena/application";

import {
  exaCompanySearchRequestSchema,
  interpretExaCompanySearchResponse,
} from "./contract.ts";
import { runExaSearch } from "./http.ts";

export type ExaCompanySearchOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
}>;

/** A frozen port that fails closed with `provider_not_configured`. */
export const unavailableExaCompanySearch: SourcingCompanyLookupPort =
  unavailableSourcingCompanyLookup;

/**
 * Fixed-origin Exa company lookup. Only `{query, category, numResults}` is
 * ever sent, and the port exposes no other control.
 */
export function createExaCompanySearchFromFetch(
  options: ExaCompanySearchOptions,
): SourcingCompanyLookupPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableExaCompanySearch;
  const transport = {
    apiKey,
    fetchApi: options.fetchApi,
    now: options.now ?? Date.now,
  };
  return Object.freeze({
    provider: "exa",
    lookup: async (
      request: SourcingCompanyLookupRequest,
      context: SourcingRunSearchCallContext,
    ) => {
      const parsed = exaCompanySearchRequestSchema.safeParse({
        query: request.query,
        category: "company",
        numResults: request.numResults,
      });
      if (!parsed.success)
        return {
          outcome: "failed" as const,
          errorCode: "provider_invalid_request" as const,
          retryable: false,
          dispatched: false,
          metadata: unknownExaCallMetadata,
        };
      return runExaSearch(
        transport,
        parsed.data,
        context,
        interpretExaCompanySearchResponse,
      );
    },
  });
}

/** The real client: the composition root passes the key, this file never reads env. */
export function createExaCompanySearch(
  apiKey: string | null,
): SourcingCompanyLookupPort {
  return createExaCompanySearchFromFetch({ apiKey, fetchApi: fetch });
}
