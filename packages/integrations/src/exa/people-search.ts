import "server-only";

import type {
  ExaSourcingRunSearchPort,
  ExaSourcingRunSearchRequest,
  SourcingRunSearchCallContext,
} from "@provena/application";
import {
  unavailableExaSourcingRunSearch,
  unknownExaCallMetadata,
} from "@provena/application";

import {
  exaPeopleSearchRequestSchema,
  exaPeopleSearchTextMaximumCharacters,
  interpretExaPeopleSearchResponse,
} from "./contract.ts";
import { runExaSearch } from "./http.ts";

export type ExaPeopleSearchOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
}>;

/** A frozen port that fails closed with `provider_not_configured`. */
export const unavailableExaPeopleSearch: ExaSourcingRunSearchPort =
  unavailableExaSourcingRunSearch;

/**
 * Fixed-origin Exa people search. The port exposes no URL, header, filter,
 * `contents`, `type` or retry control: the caller supplies `{query,
 * numResults}`, and the request always adds `category: "people"` and the one
 * fixed `contents.text` bound, so each result carries its markdown profile.
 */
export function createExaPeopleSearchFromFetch(
  options: ExaPeopleSearchOptions,
): ExaSourcingRunSearchPort {
  const apiKey = options.apiKey?.trim();
  if (!apiKey) return unavailableExaPeopleSearch;
  const transport = {
    apiKey,
    fetchApi: options.fetchApi,
    now: options.now ?? Date.now,
  };
  return Object.freeze({
    provider: "exa",
    search: async (
      request: ExaSourcingRunSearchRequest,
      context: SourcingRunSearchCallContext,
    ) => {
      const parsed = exaPeopleSearchRequestSchema.safeParse({
        query: request.query,
        category: "people",
        numResults: request.numResults,
        contents: {
          text: { maxCharacters: exaPeopleSearchTextMaximumCharacters },
        },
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
        interpretExaPeopleSearchResponse,
      );
    },
  });
}

/** The real client: the composition root passes the key, this file never reads env. */
export function createExaPeopleSearch(
  apiKey: string | null,
): ExaSourcingRunSearchPort {
  return createExaPeopleSearchFromFetch({ apiKey, fetchApi: fetch });
}
